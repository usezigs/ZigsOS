// The proposal of a Solana intent (ZOLANA.md 5, steps 1 and 2, and 7.2). The fee key of the
// proposing seat pays (fee.js).
//
// A private payment (`pay`) and a withdrawal to a public address (`withdraw`, SOL-32) are payments
// of the program design: the Worker proves it once (the first proof holds the outputs, the
// ciphertexts and the leg that the commitment binds), the checker of this device accepts it as an
// approver would and gives its commitment, body and proposal account, and the fee key signs the
// create message of that account, after the checker accepted it. The account is created on chain
// first, then the seat publishes the proposal part. The group then approves its digest once, with
// no nonce.
//
// The move of the beta funds to the PDA (`migrate`, and `createNonce` when the nonce account is
// missing) is the one nonce payment left: the message is compiled from the fixed template with the
// nonce, signed by the fee key, run once without the group signature, and then proposed.
import { pruneAdded } from "./addsol.js";
import { usdcMintForCluster } from "../solana-asset-mints.js";
import { usdcPoolCluster } from "./wallet.js";
import { attestationRefusal } from "./spr-attestation.js";
import { agreement } from "./ceremony.js";
import { base58, keyOfBase58 } from "./docs.js";
import { poorText } from "./execute.js";
import { readyFee } from "./fee.js";
import { privateApprover, payerSeat, settledBlock, signingBlock } from "./gate.js";
import { poolNote } from "./localprove.js";
import {
  bytesOf,
  chainHex,
  hexOf,
  intentHex,
  isAddress,
  lamportsOf,
  nonceAccountHex,
  paymentHex,
  pinsHex,
  planHex,
  readVerdict,
  snapshotHex,
  supportsUsdcWithdrawal,
  usdcAtomicOf,
  wireBase64,
  ZERO_KEY,
} from "./intent.js";
import {
  feeSignature,
  recipientRead,
  refusalText,
  reviewOf,
  rolesOf,
  signAsFee,
} from "./approve.js";
import { netOf } from "./net.js";
import { ensureWorker } from "./session.js";
import { openInputs, writePart } from "./sessions.js";
import { CREATE_PENDING, completeCreate, savedCreate } from "./proposal-create.js";
import { pairsBefore } from "./spend.js";
import { checkPoolSwap, poolSwapOf } from "./swap.js";

/** A proof binds an expiry: 23 hours, inside the 24 hour window of the checker and its skew. */
const EXPIRY_SECS = 23 * 3600;
const CONFIRMED = new Set(["confirmed", "finalized"]);
// Bound foreground checking. An elapsed wall-clock window does not establish failure.
const LAND_WINDOW_MS = 150_000;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const newId = () => hexOf(crypto.getRandomValues(new Uint8Array(16)));

/** The lifetime that a message of the beta needs, read from the chain. */
async function lifetimeOf(worker, kind, groupKey) {
  const owner = base58(groupKey);
  const account = base58(await nonceAccountHex(groupKey));
  if (kind === "createNonce") {
    const held = await worker.call("balance", { account });
    if (held.lamports !== "0") throw new Error("The nonce account exists already.");
    return { blockhash: (await worker.call("blockhash")).blockhashHex };
  }
  const found = await worker.call("readNonce", { account }).catch(() => null);
  if (found === null) throw new Error("Create the nonce account first.");
  if (found.authority !== owner) throw new Error("The nonce account is not owned by the group.");
  return { nonce: found.nonceHex };
}

/** What the network said to a test run, as a text, with the poor-fee text first. */
function refusalOf(c, run, seat) {
  const why = attestationRefusal(run);
  if (why) return why;
  const logs = run.logs.join(" | ").slice(0, 300);
  const refused = "The network refused this in a test run: " + run.err + " " + logs;
  return poorText(c, run, seat) ?? refused;
}

/** The network runs the message once, with no signature. Nothing is charged. */
async function preflight(c, worker, messageHex, seat) {
  const message = bytesOf(messageHex);
  const tx = wireBase64(message, new Uint8Array(64 * message[1]));
  const run = await worker.call("preflight", { tx });
  if (run.err !== null) throw new Error(refusalOf(c, run, seat));
}

/** The tree fee and the inputs of a draft spend: the snapshot for the check of the proposer. */
async function draftSpend(c, worker, prepared) {
  const fees = await worker.call("treeFees", { tree: prepared.inputs[0].tree });
  return {
    fee: fees.feePerTree,
    inputs: prepared.inputs.map(({ mint, amount, blinding }) => ({ mint, amount, blinding })),
    salts: await pairsBefore(c, worker, "new"),
  };
}

// A shielded address names no network, so the page writes one before it (view.js). A payee of
// another network is refused before any proof: SOL paid to it could never move.
const NETWORK = /^solana-(devnet|mainnet):/;
// The network that a payee may name on each cluster ("" is no prefix). Mainnet needs its own.
const PAYEE_NETWORKS = { devnet: ["", "devnet"], mainnet: ["mainnet"] };
const NO_NETWORK =
  "This payee names no network, so it can be the address of a Solana Devnet wallet. Copy the " +
  "payee from the Solana tab of a mainnet wallet: it starts with solana-mainnet:. Nothing was " +
  "sent.";

/** Refuses a payee that names another network than `cluster`. `named` is "" with no prefix. */
function sameNetwork(named, cluster) {
  if (PAYEE_NETWORKS[cluster].includes(named)) return;
  if (!named) throw new Error(NO_NETWORK);
  const name = (net) => "Solana " + netOf(net).badge;
  throw new Error(
    `This payee is an address of a ${name(named)} wallet, and this wallet pays on ` +
      `${name(cluster)}. Nothing was sent.`,
  );
}

function parsedPaymentAmount(args, usdc) {
  const amount = usdc ? usdcAtomicOf(args.amount) : lamportsOf(args.amount);
  if (amount !== null) return amount;
  throw new Error(
    usdc
      ? "Enter an amount of USDC, for example 12.50."
      : "Enter an amount of SOL, for example 0.005.",
  );
}

/** The payee (the bare hex, with its network checked), amount, and mint that a person typed. */
function typedPayment(c, args) {
  const typed = String(args.recipient ?? "")
    .trim()
    .toLowerCase();
  const payee = typed.replace(NETWORK, "");
  if (!isAddress(payee)) throw new Error("Enter the full shielded address of the payee.");
  const cluster = c.wallet?.cluster ?? "devnet";
  sameNetwork(NETWORK.exec(typed)?.[1] ?? "", cluster);
  const usdc = args.asset === "usdc";
  const amount = parsedPaymentAmount(args, usdc);
  const mint = usdc ? keyOfBase58(usdcMintForCluster(cluster)) : ZERO_KEY;
  return { payee, amount, mint };
}

// Ed25519 (RFC 8032): the field prime, and the curve constant d = -121665 / 121666.
const P = 2n ** 255n - 19n;

/** `base` to the power `exp`, mod P. */
function power(base, exp) {
  let out = 1n;
  let b = base % P;
  for (let e = exp; e > 0n; e >>= 1n) {
    if (e & 1n) out = (out * b) % P;
    b = (b * b) % P;
  }
  return out;
}
const D = ((P - 121665n) * power(121666n, P - 2n)) % P;

/**
 * True when a key (hex) decompresses to an Ed25519 point, as `is_on_curve` of the wasm (pda.rs):
 * y is the key with its sign bit cleared, mod P, and x² = (y² - 1) / (d·y² + 1) has a root.
 */
function onCurve(key) {
  const y = (BigInt("0x" + key.match(/../g).reverse().join("")) % 2n ** 255n) % P;
  const y2 = (y * y) % P;
  const x2 = (((y2 - 1n + P) % P) * power((D * y2 + 1n) % P, P - 2n)) % P;
  return x2 === 0n || power(x2, (P - 1n) / 2n) === 1n;
}

const PROGRAM_ADDRESS =
  "This address is a program address, not a wallet: no key can move SOL from it. Nothing was " +
  "sent.";

/**
 * The public recipient (a Solana address) and the amount of a withdrawal, checked. On mainnet a
 * program address (off the curve) is refused: the checker of the pool has no rule for it yet.
 */
function typedWithdrawal(c, args) {
  const payee = keyOfBase58(String(args.recipient ?? "").trim());
  const amount = lamportsOf(args.amount);
  if (payee === null) throw new Error("Enter the Solana address of the recipient.");
  if (c.wallet?.cluster === "mainnet" && !onCurve(payee)) throw new Error(PROGRAM_ADDRESS);
  if (amount === null) throw new Error("Enter an amount of SOL, for example 0.005.");
  return { payee, amount };
}

function validUsdcWithdrawal(recipient, tokenAccount, args) {
  return !!recipient && !!tokenAccount && recipient !== tokenAccount && onCurve(recipient)
    && typeof args.amountUsdcAtomic === "string"
    && /^[1-9][0-9]{0,19}$/.test(args.amountUsdcAtomic);
}

function typedUsdcWithdrawal(c, args) {
  const recipient = keyOfBase58(args.recipient), tokenAccount = keyOfBase58(args.tokenAccount);
  if (!supportsUsdcWithdrawal(c)) {
    throw new Error("Shielded USDC withdrawals are unavailable for this wallet.");
  }
  const mint = keyOfBase58(usdcMintForCluster(usdcPoolCluster(c)));
  if (!validUsdcWithdrawal(recipient, tokenAccount, args)) {
    throw new Error("Review the card wallet’s exact USDC amount and receiving account.");
  }
  const amount = BigInt(args.amountUsdcAtomic);
  if (amount > 0xffff_ffff_ffff_ffffn) throw new Error("The shielded USDC amount is too large.");
  return { payee: recipient, amount, mint, tokenAccount: args.tokenAccount };
}

/** Read-only validation for the unified composer; proposal creation repeats these same checks. */
export function checkSendPayment(c, args) {
  const address = String(args.recipient ?? "").trim();
  const shielded = /^solana-/i.test(address) || /^[a-f0-9]{90,}$/i.test(address);
  if (args.asset === "usdc") {
    if (!shielded) {
      throw new Error(
        "Private USDC can only be sent to a shielded Solana address " +
          "(starts with solana-mainnet: or solana-devnet:).",
      );
    }
    return { kind: "pay", ...typedPayment(c, args) };
  }
  return { kind: shielded ? "pay" : "withdraw",
    ...(shielded ? typedPayment(c, args) : typedWithdrawal(c, args)) };
}

// The payments of the program design: the session intent, the intent of its create message, and
// the check of what a person typed. The Worker kind is the key.
const PAYMENTS = {
  pay: { session: "approve", create: "propose", typed: typedPayment },
  withdraw: { session: "withdraw", create: "proposeWithdraw", typed: typedWithdrawal },
  withdrawUsdc: { session: "withdrawUsdc", create: "proposeWithdrawUsdc",
    typed: typedUsdcWithdrawal },
};

const prepareMintOf = (kind, mint) =>
  kind === "pay" && mint && mint !== ZERO_KEY ? { mint } : {};

/** The Worker proves the spend; the fields of the proposal part that every kind of spend has. */
async function proved(c, worker, kind, { payee, amount, swap, mint, tokenAccount }, fee) {
  const ordinaryExpiry = Math.floor(Date.now() / 1000) + EXPIRY_SECS;
  const cutoff = swap === undefined ? ordinaryExpiry : Math.floor(poolSwapOf({
     swap }).cutoff / 1000);
  const expiry = BigInt(Math.min(ordinaryExpiry, cutoff));
  const request = { recipient: payee, amount: String(amount), expiry: String(expiry) };
  request.payer = base58(fee.key);
  request.avoid = openInputs(c.sessions); // a payment over them could never execute
  const payMint = prepareMintOf(kind, mint);
  const prepared = kind === "withdrawUsdc"
    ? await worker.call("prepareUsdc", { ...request, mint, tokenAccount })
    : await worker.call("prepare", { ...request, kind, ...payMint });
  if (kind !== "migrate" && kind !== "withdrawUsdc" && !payMint.mint) {
    pruneAdded(c, prepared.inputs.map(({ id, amount }) => ({ hash: id, amount })));
  }
  const counts = { inputs: prepared.inputs.length, outputs: prepared.outputs.length };
  const fields = {
    plan: planHex(prepared),
    inputIds: prepared.inputs.map((input) => input.id),
    salt: prepared.salt,
    expiry: prepared.expiry,
  };
  return { prepared, fields, terms: { expiry, ...counts, payee, amount, mint } };
}

/** The status of a sent transaction once it landed or failed, or at the end of its blockhash. */
async function settled(worker, txId, assertWallet) {
  const end = Date.now() + LAND_WINDOW_MS;
  let seen = await worker.call("confirm", { signature: txId });
  while (!CONFIRMED.has(seen.status) && seen.status !== "failed" && Date.now() < end) {
    await sleep(3000);
    assertWallet();
    seen = await worker.call("status", { signature: txId });
  }
  return seen;
}

/**
 * A payment (`kind` "pay") or a withdrawal ("withdraw") of the program design: the first proof,
 * the check of this device (for a withdrawal with the recipient account that it read), then the
 * create message of the proposal account. Resolves with the fields of the proposal part.
 */
async function payDraft(c, worker, seat, fee, { kind, args, assertWallet }) {
  const how = PAYMENTS[kind];
  const typed = how.typed(c, args);
  await checkSwapDraft(c, seat, kind, args, typed);
  const { prepared, fields, terms } = await proved(c, worker, kind, { ...typed,
     swap: args.swap }, fee);
  if (args.swap !== undefined) fields.swap = args.swap;
  const named = { ...terms, recipient: typed.payee };
  Object.assign(fields, { intent: intentHex(how.session, named), transact: prepared.data });
  const spend = await draftSpend(c, worker, prepared);
  const inputs = {
    pins: bytesOf(pinsHex(agreement(c).done, fee.key, c.genesis)),
    snapshot: bytesOf(snapshotHex(rolesOf(c, seat, how.session), spend)),
  };
  const read = kind === "withdraw" ? await recipientRead(worker, typed.payee) : null;
  const now = BigInt(Math.floor(Date.now() / 1000));
  const proposal = bytesOf(paymentHex(fields.intent, fields));
  const chain = bytesOf(chainHex(null, read));
  const verdict = c.W.check_payment(proposal, inputs.pins, inputs.snapshot, chain, now);
  if (!verdict.startsWith("accepted")) throw new Error(refusalText(c.W, verdict));
  const said = readVerdict(verdict);
  await checkPoolSwap(c, { ...fields, by: seat });
  const { blockhashHex } = await worker.call("blockhash");
  const lifetime = { commitment: said.commitment, blockhash: blockhashHex };
  const create = intentHex(how.create, { ...named, ...lifetime });
  const createProposal = bytesOf(paymentHex(create, fields));
  const message = c.W.compile_message(createProposal, inputs.pins, new Uint8Array(0));
  assertWallet();
  const signature = signAsFee(c, seat, message, createProposal, inputs);
  return {
    tx: wireBase64(message, bytesOf(signature)),
    fields: { ...fields, account: said.proposal, body: said.body, createTx: base58(signature) },
  };
}

async function checkSwapDraft(c, seat, kind, args, typed) {
  if (args.swap !== undefined) {
    const mark = poolSwapOf({ swap: args.swap });
    if (kind !== "withdraw" || !mark) throw new Error("Invalid private SOL swap withdrawal.");
    if (c.sessions.some((ss) => poolSwapOf(ss)?.deposit === mark.deposit)) {
      throw new Error("This deposit already has a withdrawal proposal. Resume its swap instead.");
    }
    const expiry = Math.floor(Math.min(Date.now() + EXPIRY_SECS * 1000, mark.cutoff) / 1000);
    const intent = intentHex("withdraw", { ...typed, recipient: typed.payee, expiry,
       inputs: 1, outputs: 1 });
    await checkPoolSwap(c, { swap: args.swap, intent, expiry: String(expiry), by: seat });
  }
}

/** The nonce account of the beta: no plan, a recent blockhash. */
async function nonceDraft(c, worker) {
  const done = agreement(c).done;
  const when = await lifetimeOf(worker, "createNonce", done.groupKey);
  return { fields: { intent: intentHex("createNonce", when) } };
}

/**
 * The move of the beta funds: the whole balance of the group key to the PDA address of the group,
 * with no change. The nonce is read after the proof, so the message names it as late as possible.
 */
async function migrationDraft(c, worker, seat, fee) {
  const done = agreement(c).done;
  const old = await worker.call("syncOld");
  const amount = BigInt(old.balance);
  if (amount <= 0n) throw new Error("The group key holds no private SOL to move.");
  const typed = { payee: done.pdaAddress, amount };
  const { prepared, fields, terms } = await proved(c, worker, "migrate", typed, fee);
  // One move takes as many whole UTXOs as one proof can: the intent names what this one moves.
  terms.amount = BigInt(prepared.outputs.find((o) => o.role === "payee").amount);
  const { nonce } = await lifetimeOf(worker, "transfer", done.groupKey);
  fields.intent = intentHex("transfer", { ...terms, nonce });
  const spend = await draftSpend(c, worker, prepared);
  return { fields, spend, transact: bytesOf(prepared.data) };
}

/** A message of the beta, signed by the fee key and run once, as the proposal part holds it. */
async function betaFields(c, worker, seat, fee, draft) {
  const pins = bytesOf(pinsHex(agreement(c).done, fee.key, c.genesis));
  const proposal = bytesOf(draft.fields.intent + (draft.fields.plan ?? ""));
  const compiled = c.W.compile_message(proposal, pins, draft.transact ?? new Uint8Array(0));
  const unsigned = { id: "new", status: "collecting", by: seat, ...draft.fields };
  unsigned.message = hexOf(compiled);
  const feeSig = feeSignature(c, unsigned, seat, draft.spend);
  const own = reviewOf(c, { ...unsigned, feeSig }, seat, draft.spend);
  if (!own.ok) throw new Error(own.why);
  await preflight(c, worker, unsigned.message, seat).catch(async (e) => {
    throw new Error(await poolNote(c, worker, e.message));
  });
  return { ...draft.fields, message: unsigned.message, feeSig };
}

const BETA = {
  createNonce: (c, worker) => nonceDraft(c, worker),
  migrate: migrationDraft,
};

function checkBusinessWallet(c, kind, business) {
  const network = business.network ?? "mainnet";
  const valid = [kind === "pay", /^[0-9a-f]{32}$/.test(business.proposalId),
    c.gid === business.walletId, c.host.state.gid === c.gid,
    ["mainnet", "devnet"].includes(network),
    c.wallet?.cluster === network];
  if (!valid.every(Boolean)) {
    throw new Error("Reopen the original wallet and check its private proposal status.");
  }
}

function createContext(c, kind, business) {
  const { gid, opened, base } = c;
  const cluster = c.wallet?.cluster ?? "devnet";
  const sameWallet = () => c.gid === gid && c.host.state.gid === gid &&
    c.opened === opened && c.base === base && (c.wallet?.cluster ?? "devnet") === cluster;
  const assertWallet = () => {
    if (!sameWallet()) {
      throw new Error("The wallet changed. Return to the original wallet to check the proposal.");
    }
    if (globalThis.zigsPrivateSession && !globalThis.zigsPrivateSession.payments)
      throw new Error("Sending is unavailable in this read-only session.");
    if (privateApprover(c))
      throw new Error("Device 1 proposes payments. Both devices approve them.");
    if (business) checkBusinessWallet(c, kind, business);
  };
  return { scope: { gid, cluster }, assertWallet };
}

async function createPayment(c, kind, args, id, context) {
  const { scope, assertWallet } = context;
  assertWallet();
  c.createPending = !!savedCreate(c, scope);
  if (c.createPending) throw new Error(CREATE_PENDING);
  const { worker, seat, fee } = await prepareProposal(c, assertWallet);
  const { tx, fields } = await payDraft(c, worker, seat, fee, { kind, args, assertWallet });
  const sim = await worker.call("simulate", { tx });
  if (sim.err !== null) throw new Error(refusalOf(c, sim, seat));
  assertWallet();
  const why = signingBlock(c);
  if (why) throw new Error(why);
  const record = { id, seat, fields: { ...fields, createdAt: Date.now() } };
  try {
    c.host.solCreateStore.reserve(scope, record);
  } catch {
    throw new Error("The proposal could not be saved before submission. No create was sent.");
  }
  c.createPending = true;
  // A disconnected send can still land. The local transaction ID is fixed before dispatch.
  await worker.call("send", { tx }).catch(() => {});
  assertWallet();
  const seen = await settled(worker, fields.createTx, assertWallet)
    .catch(() => ({ status: "unknown" }));
  return completeCreate(c, record, worker, seen, context);
}

/** Recheck the recorded creation. This path never sends a transaction. */
export function resumeCreate(c) {
  const context = createContext(c);
  const { scope, assertWallet } = context;
  return c.host.solCreateStore.run(scope, async () => {
    assertWallet();
    const record = savedCreate(c, scope);
    c.createPending = record !== null;
    if (!record) return null;
    const worker = await ensureWorker(c);
    assertWallet();
    const seen = await worker.call("status", {
      signature: record.fields.createTx, searchTransactionHistory: true,
    })
      .catch(() => ({ status: "unknown" }));
    return completeCreate(c, record, worker, seen, context);
  });
}

async function prepareProposal(c, assertWallet) {
  assertWallet();
  const block = await settledBlock(c);
  if (block) throw new Error(block);
  const seat = payerSeat(c), fee = readyFee(c, seat);
  const worker = await ensureWorker(c);
  assertWallet();
  return { worker, seat, fee };
}

/**
 * The first ready seat of this browser proposes `kind`: "pay" (a private payment, with
 * `args.recipient` a full shielded address and `args.amount`), "withdraw" (to a public Solana
 * address `args.recipient`), or "createNonce" and "migrate" (the move of the beta funds to the
 * PDA). Its fee key pays. Resolves with the session id.
 */
export async function propose(c, kind, args = {}, business) {
  const context = createContext(c, kind, business);
  const { scope, assertWallet } = context;
  const id = business?.proposalId ?? newId();
  if (Object.hasOwn(PAYMENTS, kind)) {
    return c.host.solCreateStore.run(scope, () => createPayment(c, kind, args, id, context));
  }
  if (!Object.hasOwn(BETA, kind)) throw new Error("Unknown proposal: " + kind);
  const { worker, seat, fee } = await prepareProposal(c, assertWallet);
  const fields = await betaFields(c, worker, seat, fee, await BETA[kind](c, worker, seat, fee));
  assertWallet();
  await writePart(c, id, "proposal", { ...fields, createdAt: Date.now() }, { seat, create: true });
  c.host.log("device " + seat + ": proposed " + kind);
  return id;
}
