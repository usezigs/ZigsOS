// A swap funded by a withdrawal from the private pool. The proposal author signs the mark;
// the checked withdrawal binds the deposit, exact amount and an on-chain expiry before the
// provider deadline. Every approving device also checks the provider's destination and refund.
import { base58, keyOfBase58 } from "./docs.js";
import { payerOf } from "./fee.js";
import { decodeIntent } from "./intent.js";
import { nearExecutionMode } from "../near-swap-policy.js";

export const POOL_SWAP_MARGIN_MS = 30 * 60_000;
const MARK = new RegExp('^near-private-sol-zec ([1-9A-HJ-NP-Za-km-z]{32,44}) '
  + '(\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z)(?: (public|basic|advanced))?$');
const USDC_MARK = new RegExp(String.raw`^near-private-sol-usdc (\S{32,44}) (\S{24}) ` +
  String.raw`public (\S{32,44}) ([1-9]\d{0,19}) ([1-9]\d{0,19})$`);
const NON_RECIPIENTS = new Set([
  "11111111111111111111111111111111", // System Program
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", // Token Program and NEAR dry-quote sample
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", // Associated Token Program
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC mint
]);
const U64_MAX = (1n << 64n) - 1n;
const POSITIVE_U64_TEXT = /^[1-9]\d{0,19}$/;

export const poolSwapMark = (deposit, deadline, confidentiality) =>
  `near-private-sol-zec ${deposit} ${deadline} ${confidentiality}`;

export const poolUsdcAddress = (address) => !!keyOfBase58(address) && !NON_RECIPIENTS.has(address);

export function poolUsdcAmounts(amountOut, minAmountOut) {
  return [amountOut, minAmountOut].every((amount) => typeof amount === "string"
    && POSITIVE_U64_TEXT.test(amount) && BigInt(amount) <= U64_MAX)
    && BigInt(minAmountOut) <= BigInt(amountOut);
}

export function poolUsdcSwapMark({ depositAddress, deadline, confidentiality, recipient,
  amountOut, minAmountOut }) {
  const mark = `near-private-sol-usdc ${depositAddress} ${deadline} ${confidentiality} ` +
    `${recipient} ${amountOut} ${minAmountOut}`;
  if (!poolSwapOf({ swap: mark })) throw new Error(
    "The SOL to USDC quote has invalid payout terms.");
  return mark;
}

function withdrawalMismatch(ss, swap, intent) {
  if (!swap) return "swap reference";
  if (intent?.kind !== "withdraw") return "withdrawal type";
  if (base58(intent.recipient) !== swap.deposit) return "deposit address";
  const expiry = Number(intent.expiry);
  if (expiry * 1000 <= swap.cutoff && Number(ss.expiry) === expiry) return null;
  return "withdrawal expiry";
}
const supportsSwap = (swap) => swap.explicit && nearExecutionMode(swap.confidentiality);

function validPoolUsdcTerms(deposit, recipient, amountOut, minAmountOut) {
  return poolUsdcAddress(deposit) && poolUsdcAddress(recipient) && recipient !== deposit
    && poolUsdcAmounts(amountOut, minAmountOut);
}

function poolSwapCutoff(deadline) {
  const at = Date.parse(deadline);
  if (!Number.isFinite(at) || new Date(at).toISOString() !== deadline) return null;
  return at - POOL_SWAP_MARGIN_MS;
}

function poolSwapMatch(ss) {
  if (typeof ss?.swap !== "string") return null;
  const usdc = USDC_MARK.exec(ss.swap), match = usdc ?? MARK.exec(ss.swap);
  return match ? { usdc, match } : null;
}

export function poolSwapOf(ss) {
  const parsed = poolSwapMatch(ss);
  if (!parsed) return null;
  const { usdc, match } = parsed;
  const [, deposit, deadline, third, amountOut, minAmountOut] = match;
  const cutoff = poolSwapCutoff(deadline);
  if (cutoff === null) return null;
  if (!usdc) return { deposit, deadline, confidentiality: third || 'public', explicit: !!third,
    cutoff };
  const recipient = third;
  if (!validPoolUsdcTerms(deposit, recipient, amountOut, minAmountOut)) return null;
  return { deposit, deadline, confidentiality: "public", explicit: true, cutoff,
    to: "usdc", recipient, amountOut, minAmountOut };
}

/** Undefined means an ordinary payment. Any supplied, malformed mark fails closed. */
export function poolSwapProblem(ss, now = Date.now()) {
  if (ss?.swap === undefined) return null;
  const swap = poolSwapOf(ss), intent = decodeIntent(ss.intent);
  const field = withdrawalMismatch(ss, swap, intent);
  if (field) {
    return "The " + field + " does not match the reviewed swap. Check the existing "
      + "withdrawal and deposit in Swap before proposing another payment.";
  }
  if (!supportsSwap(swap)) {
    return "This proposal does not pin a supported routing mode. Review a new swap.";
  }
  if (now >= swap.cutoff) {
    return "The swap approval window closed. Do not send to this deposit address.";
  }
  return null;
}

/** Must run before any nonce is made and again before an execute is signed. */
export async function checkPoolSwap(c, ss) {
  if (ss.swap === undefined) return;
  const why = poolSwapProblem(ss);
  if (why) throw new Error(why);
  const result = await c.host.swapCheck(poolSwapAsk(c, ss));
  checkSwapResult(result);
  // The network read can cross the deadline. Recheck immediately before returning to signing.
  const late = poolSwapProblem(ss);
  if (late) throw new Error(late);
  return result;
}

function requireDistinctUsdcRefund(refundTo, swap) {
  if (!poolUsdcAddress(refundTo) || refundTo === swap.recipient || refundTo === swap.deposit) {
    throw new Error("The SOL refund, deposit and USDC payout must use different addresses.");
  }
}

function poolSwapAsk(c, ss) {
  if (c.wallet?.cluster !== "mainnet") {
    throw new Error("Live swaps require Solana mainnet. No test SOL was sent.");
  }
  const swap = poolSwapOf(ss), intent = decodeIntent(ss.intent), payer = payerOf(c, ss);
  if (!payer || !c.host.swapCheck) {
    throw new Error("This device cannot verify the swap. Nothing was approved.");
  }
  const refundTo = base58(payer);
  const ask = { mode: "private", deposit: swap.deposit, lamports: String(intent.amount),
    deadline: swap.deadline, refundTo, confidentiality: swap.confidentiality };
  if (swap.to === "usdc") {
    requireDistinctUsdcRefund(refundTo, swap);
    Object.assign(ask, { to: swap.to, recipient: swap.recipient,
      amountOut: swap.amountOut, minAmountOut: swap.minAmountOut });
  }
  return ask;
}

function checkSwapResult(result) {
  if (!result || result.why || !Array.isArray(result.lines) || !result.lines.length) {
    throw new Error(result?.why || "The swap could not be verified.");
  }
}
