// Dispatch only after the owner-scoped journal grants a fresh claim. The proof
// is produced by the server-side wallet verifier and kept inside the service.
import { CARD_LIMITS } from "../../web/cards-order.js";
import { base64Bytes, isAddress, isSignature } from "../../web/sol/plain/guard.js";
import { LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from "./laso-card-quotes.js";
import { readLasoIssuanceAcknowledgement } from "./laso-card-summary.js";

const ENDPOINT = "https://laso.finance/get-card";
const MAX_BODY_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 7_500;
const SIGNATURE_BYTES = 64;
const UNKNOWN = Object.freeze({ status: "unknown" });
const REF = /^[a-z0-9:_-]{1,160}$/i;
const reference = (value) => typeof value === "string" && REF.test(value);

function readHeader(value) {
  const bytes = base64Bytes(value);
  return bytes ? JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) : null;
}

function matchesMessage(encoded, message) {
  const transaction = base64Bytes(encoded);
  // The exact Solana payment has two signatures. Its one-byte signature
  // count precedes the empty sponsor slot, the payer's signature, and the message.
  const messageOffset = 1 + 2 * SIGNATURE_BYTES;
  return transaction?.[0] === 2 && transaction.length === messageOffset + message.length
    && message.every((byte, index) => transaction[messageOffset + index] === byte);
}

function paymentUrl(order, proof, at) {
  const { faceCents, payer, dispatchId, challenge, paymentUsdcAtomic } = order ?? {};
  if (order?.state !== "dispatching" || !reference(order.id) || !reference(dispatchId)
    || !reference(challenge?.id) || !isAddress(payer) || !isAddress(challenge.payee)
    || !isAddress(challenge.feePayer) || payer === challenge.feePayer || payer === challenge.payee
    || !Number.isSafeInteger(at) || at < 0 || !Number.isSafeInteger(challenge.validUntil)
    || at >= challenge.validUntil || !Number.isSafeInteger(faceCents)
    || faceCents < CARD_LIMITS.minCents || faceCents > CARD_LIMITS.maxCents
    || order.providerFeeUsdcAtomic !== "0" || paymentUsdcAtomic !== String(BigInt(faceCents) * 10_000n)
    || challenge.amountUsdcAtomic !== paymentUsdcAtomic || proof?.dispatchId !== dispatchId
    || proof.challengeId !== challenge.id || proof.payer !== payer
    || !(proof.transactionMessage instanceof Uint8Array) || proof.transactionMessage.length === 0) return null;

  const whole = Math.floor(faceCents / 100);
  const fraction = String(faceCents % 100).padStart(2, "0").replace(/0+$/, "");
  const url = ENDPOINT + "?amount=" + whole + (fraction ? "." + fraction : "");
  const payload = readHeader(proof.paymentSignature);
  const accepted = payload?.accepted;
  if (proof.resourceUrl !== url || payload?.resource?.url !== url || payload.x402Version !== 2
    || accepted?.scheme !== "exact" || accepted.network !== LASO_SOLANA_NETWORK
    || accepted.asset !== LASO_SOLANA_USDC || accepted.amount !== paymentUsdcAtomic
    || accepted.payTo !== challenge.payee || accepted.extra?.feePayer !== challenge.feePayer
    || !matchesMessage(payload.payload?.transaction, proof.transactionMessage)) return null;
  return url;
}

function discardBody(response) {
  if (response.body) void response.body.cancel().catch(() => {});
}

async function readBody(response) {
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const length = response.headers.get("content-length");
  if (type !== "application/json" || !response.body
    || (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES))) {
    discardBody(response);
    return null;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  let done = false;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) {
        done = true;
        return JSON.parse(text + decoder.decode());
      }
      size += part.value.byteLength;
      if (size > MAX_BODY_BYTES) return null;
      text += decoder.decode(part.value, { stream: true });
    }
  } finally {
    if (!done) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function createLasoCardPurchase({ recordReceipt, verifyFinalizedPayment, fetchFn = fetch, now = Date.now } = {}) {
  if (![recordReceipt, verifyFinalizedPayment, fetchFn, now].every((call) => typeof call === "function")) {
    throw new Error("A Laso card purchase requires independent payment verification.");
  }

  return Object.freeze({
    async sendPayment({ order, proof } = {}) {
      try {
        const url = paymentUrl(order, proof, now());
        if (!url) return UNKNOWN;
        const response = await fetchFn(url, {
          method: "GET",
          redirect: "error",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          cache: "no-store",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: { accept: "application/json", "PAYMENT-SIGNATURE": proof.paymentSignature },
        });
        const age = response.headers.get("age");
        if (response.redirected || (response.url && response.url !== url) || response.status !== 200
          || (age !== null && !/^0+$/.test(age))) {
          discardBody(response);
          return UNKNOWN;
        }
        let receipt;
        try {
          receipt = readHeader(response.headers.get("payment-response"));
        } catch {
          discardBody(response);
          return UNKNOWN;
        }
        if (receipt?.success !== true || receipt.network !== LASO_SOLANA_NETWORK
          || !isSignature(receipt.transaction)
          || (receipt.payer !== undefined && receipt.payer !== order.payer)) {
          discardBody(response);
          return UNKNOWN;
        }
        // The authenticated response to this one paid request binds the card type
        // through Laso's product-specific URL and the card ID and amount in the body.
        const card = readLasoIssuanceAcknowledgement(await readBody(response), { faceCents: order.faceCents });
        // Stage only the acknowledgement and the message needed for a read-only
        // reconciliation if the transaction has not finalized when Laso replies.
        const signature = receipt.transaction;
        await recordReceipt({ signature, issuerCardId: card.id, order, proof });
        if (await verifyFinalizedPayment({ signature, order, proof }) !== true) return UNKNOWN;
        return Object.freeze({
          status: "settled",
          dispatchId: order.dispatchId,
          challengeId: order.challenge.id,
          payee: order.challenge.payee,
          amountUsdcAtomic: order.paymentUsdcAtomic,
          settlementRef: signature,
          issuerCardId: card.id,
        });
      } catch {
        // A lost response is ambiguous. A caller may reconcile by reading evidence
        // through another service but must never make a second paid request here.
        return UNKNOWN;
      }
    },
  });
}
