// The execute of an approved payment (ZOLANA.md 7.2). Once the approval signature of the group
// exists, a seat of this browser with a ready fee key proves the payment again (the Worker rebuilds
// the same proof inputs and checks the commitment), the wasm compiles the execute message (the
// Ed25519 instruction with the approval, then the program) and checks that the approval verifies
// over the digest of the new proof, and only then does the fee key of that seat sign it. The seat
// pays the fee of the execute; the rent of the proposal account goes back to the proposing seat.
// The proposing seat executes when this browser holds it; any other ready seat may. A seat
// executes only when its fee address can pay. A browser with no funded seat sends nothing and
// counts no try: it reads the proposal account for availability
// and waits for a funded seat. Its card says why: a failed read, or no seat that can pay.
//
// A sealed browser record keeps a submitted transaction identifiable after reload.
// Only finalized failure of that exact transaction can release it for another try.
// A missing or changed proposal account does not establish the outcome of an approved payment.
import { attestationRefusal } from "./spr-attestation.js";
import { agreement } from "./ceremony.js";
import { base58 } from "./docs.js";
import { feeOf, feeProblem, poorFeeText, readyFee } from "./fee.js";
import { privateApprover, signingBlock, writerSeats } from "./gate.js";
import { executionContext, readExecution, recordExecution,
  releaseFinalizedFailure, sameExecution } from "./execution-journal.js";
import { executionRelayFields, executionRelayPath,
  solSessionCoordinationPath } from "./execution-relay-protocol.js";
import { poolNote } from "./localprove.js";
import {
  bytesOf,
  decodeIntent,
  intentHex,
  pinsHex,
  snapshotHex,
  supportsUsdcWithdrawal,
  wireBase64,
} from "./intent.js";
import { rolesOf, signAsFee } from "./approve.js";
import { netOf } from "./net.js";
import { ensureWorker, solText, stillOpen } from "./session.js";
import { isPayment, SESSIONS, writePart } from "./sessions.js";
import { checkPoolSwap, poolSwapProblem } from "./swap.js";

/** Tries of the execute in this tab before the card asks for a click (actions.execute). */
export const EXECUTE_TRIES = 3;
const STALE_ROOT = /\b7008\b/;
const HOLDER = crypto.randomUUID();
// The server keeps a lease 60 s at most (cf/src/index.js), so a try takes it again before send.
const LEASE_MS = 60_000;
// The fee address of the executor keeps the rent-exempt minimum of a System account (890,880
// lamports) after the fee of the execute (10,000) and up to two tree fees (10,000 each).
const EXECUTE_MIN = 1_000_000n;
// A browser with no funded seat, and the end check of a payment whose tries ran out, look again
// after this time. A balance read holds BALANCE_MS.
const LOOK_AGAIN_MS = 15_000;
const BALANCE_MS = 30_000;
// The lamports of each fee address (base58) and when they were read: { lamports, at }.
const balances = new Map();
// A tab with no funded seat reads the proposal account of a payment at most once a minute: a
// funded device usually executes in seconds, and each read is a Helius call. { at, error }.
const LOOK_MS = 60_000;
const looks = new Map();
/** Forgets the balances and the account reads so far: the next pass reads them again. */
export function forgetBalances() {
  balances.clear();
  looks.clear();
}
const CONFIRMED = new Set(["confirmed", "finalized"]);
const FAILED = "The execution failed on chain and the result is finalized. " +
  "The approval is still valid.";
export const PAYMENT_EXPIRED = "This payment expired before it was executed. Propose it again.";
export const OUTCOME_UNVERIFIED = "Outcome unverified";
/** Why no seat of this browser executes: none can pay. `coin` is the SOL of the network. */
const noFundedSeat = (coin) =>
  "No device of this browser can pay the execute. A fee address needs " +
  solText(EXECUTE_MIN) +
  ": the fees of the execute, and the minimum balance that the address must keep. A browser " +
  `with a funded device can execute this payment. To execute it in this browser, send ${coin} ` +
  'to a fee address in "Fund the fee address".';

// fee.js is in the plain closure. Its text names Devnet SOL and the faucet link of the fund card,
// and a mainnet wallet has neither.
const POOR_MAINNET = (seat) =>
  "The fee address of device " +
  seat +
  ' has too little SOL. Send SOL to it (see "Fund the fee address"), then try again.';

/** The poor-fee text of fee.js for the network of the wallet, or null when the payer has SOL. */
export function poorText(c, run, seat) {
  const text = poorFeeText(run, seat);
  return text !== null && c.wallet?.cluster === "mainnet" ? POOR_MAINNET(seat) : text;
}
// A margin for the clock of this device: the program judges the expiry by the chain clock.
const CLOCK_MARGIN_S = 600;

/** True when the expiry of the body of `ss` passed, with the clock margin. */
export const pastExpiry = (ss) =>
  !(Math.floor(Date.now() / 1000) < Number(ss.expiry) + CLOCK_MARGIN_S);
export const outcomeUncertain = (c, ss) =>
  ss.status === "signed" && isPayment(ss) && (c.execUncertain?.[ss.id] || pastExpiry(ss));
/** When the page ends a payment that did not execute (Unix seconds): its expiry and the margin. */
export const endsAt = (expiry) => BigInt(expiry) + BigInt(CLOCK_MARGIN_S);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const errorText = (e) => String(e?.message ?? e).slice(0, 300);

const le64Of = (hex) => BigInt("0x" + (hex.match(/../g) ?? []).reverse().join(""));

/** The fields of a proposal body (hex, wasm-sol/src/program.rs): what the execute repeats. */
export function bodyOf(hex) {
  return {
    commitment: hex.slice(0, 64),
    group: hex.slice(64, 128),
    expiry: le64Of(hex.slice(128, 144)),
    rentRecipient: hex.slice(144, 208),
  };
}

/** The seats of this browser that may execute `ss`, with a ready fee key: the proposer first. */
export function executorsOf(c, ss) {
  const ready = writerSeats(c).filter((i) => feeProblem(c, i) === null);
  return ready.includes(ss.by) ? [ss.by, ...ready.filter((i) => i !== ss.by)] : ready;
}

/** The lamports of a fee address, read at most once in BALANCE_MS. A failed read throws. */
async function feeBalance(worker, account) {
  const held = balances.get(account);
  if (held && Date.now() - held.at < BALANCE_MS) return held.lamports;
  const lamports = BigInt((await worker.call("balance", { account })).lamports);
  balances.set(account, { lamports, at: Date.now() });
  return lamports;
}

/**
 * The first seat of `seats` whose fee address can pay an execute: { seat }. With none, { failed }
 * holds the text of a failed balance read, which is no empty seat.
 */
async function fundedSeat(c, worker, seats) {
  let failed;
  for (const seat of seats) {
    try {
      if ((await feeBalance(worker, base58(feeOf(c, seat).key))) >= EXECUTE_MIN) return { seat };
    } catch (e) {
      failed = errorText(e);
    }
  }
  return { failed };
}

/**
 * The payee of the session intent as the Worker `reprove` takes it: the shielded payee of a
 * payment ("0" withdrawn), or the public recipient and the amount of a withdrawal.
 */
function payeeOf(ss) {
  const intent = decodeIntent(ss.intent);
  if (intent.kind === "withdrawUsdc") {
    return { recipient: intent.recipient, withdraw: String(intent.amount),
      to: intent.recipient, mint: intent.mint, tokenWithdrawal: true };
  }
  if (intent.kind !== "withdraw") {
    return {
      recipient: intent.payee,
      withdraw: "0",
      ...(intent.mint ? { mint: intent.mint } : {}),
    };
  }
  return { recipient: intent.recipient, withdraw: String(intent.amount), to: intent.recipient };
}

async function verifyWithdrawal(c) {
  if (!supportsUsdcWithdrawal(c) || !await c.verifyUsdcWithdrawal?.()) {
    throw new Error("Shielded USDC withdrawals are unavailable for this wallet.");
  }
}

/** The message of the execute with a fresh proof, signed by the fee key of `seat`, as a tx. */
async function signedExecute(c, worker, ss, { seat, isCurrent }) {
  const body = bodyOf(String(ss.body));
  const fee = readyFee(c, seat);
  const { to, tokenWithdrawal = false, ...payee } = payeeOf(ss);
  if (tokenWithdrawal) await verifyWithdrawal(c);
  if (!isCurrent()) return null;
  const { data } = await worker.call(tokenWithdrawal ? "reproveUsdc" : "reprove", {
    ...payee,
    payer: base58(fee.key),
    plan: ss.plan,
    inputIds: ss.inputIds,
    transact: ss.transact,
    commitment: body.commitment,
  });
  const { blockhashHex } = await worker.call("blockhash");
  if (!isCurrent()) return null;
  const fields = { expiry: body.expiry, rentRecipient: body.rentRecipient, recipient: to,
    mint: payee.mint };
  const intent = bytesOf(
    intentHex(tokenWithdrawal ? "executeWithdrawUsdc" : "execute",
      { ...fields, signature: ss.signature, blockhash: blockhashHex }),
  );
  const inputs = {
    pins: bytesOf(pinsHex(agreement(c).done, fee.key, c.genesis)),
    snapshot: bytesOf(snapshotHex(rolesOf(c, seat, "execute"))),
  };
  const message = c.W.compile_message(intent, inputs.pins, bytesOf(data));
  const signature = signAsFee(c, seat, message, intent, inputs);
  return { tx: wireBase64(message, bytesOf(signature)), txId: base58(signature) };
}

/** Why a test run of the execute failed, as a text for the page. */
function refusalOf(c, sim, seat, tokenWithdrawal) {
  const why = attestationRefusal(sim);
  if (why) return why;
  if (STALE_ROOT.test(sim.err)) {
    if (tokenWithdrawal) return "The pool could not verify the rebuilt USDC proof. "
      + "The approval is still saved.";
    return "The new proof went stale before it was sent. The approval is still valid.";
  }
  return poorText(c, sim, seat) ?? "The network refused the execute: " + sim.err;
}

/** True when the account holds the proposal of `ss`: kind 1, a bump, then its body. */
const holdsBody = (account, ss) =>
  account?.exists === true &&
  typeof account.data === "string" &&
  /^01[0-9a-f]{2}/.test(account.data) &&
  account.data.slice(4) === String(ss.body);

const APPROVAL_TERMS = [
  "account", "body", "digest", "signature", "intent", "swap", "expiry", "by", "plan", "transact",
];
const CONTROLLER_FIELDS = ["rpcUrl", "W", "gid", "base"];
const WALLET_FIELDS = ["cluster", "label", "program", "mode"];

function sameInputs(first, second) {
  if (first === second) return true;
  return Array.isArray(first) && Array.isArray(second) && first.length === second.length &&
    first.every((id, index) => id === second[index]);
}

const sameApproval = (first, second) =>
  APPROVAL_TERMS.every((field) => first[field] === second[field]) &&
  sameInputs(first.inputIds, second.inputIds);

function currentApproval(c, ss) {
  const current = c.sessions.find((item) => item.id === ss.id);
  return current?.status === "signed" && sameApproval(current, ss);
}

function executionGuard(c, ss) {
  const opened = c.opened;
  const controller = CONTROLLER_FIELDS.map((field) => c[field]);
  const wallet = WALLET_FIELDS.map((field) => c.wallet?.[field]);
  return () => stillOpen(c, opened) && c.gid === c.host.state.gid && currentApproval(c, ss) &&
    CONTROLLER_FIELDS.every((field, index) => c[field] === controller[index]) &&
    WALLET_FIELDS.every((field, index) => c.wallet?.[field] === wallet[index]);
}

function markSent(c, ss, seat, { txId, seen, inScope }) {
  const isCurrent = () => inScope() && !signingBlock(c) &&
    writerSeats(c).includes(seat);
  if (!isCurrent()) return;
  const mark = { txId, slot: seen.slot, outcome: seen.status };
  return writePart(c, ss.id, "sent", mark, { seat, isCurrent });
}

const leased = async (ref) => (await ref.acquire({ holder: HOLDER, ttlMs: LEASE_MS })).acquired;

async function recheckSubmission(c, worker, ss, { ctx, saved, isCurrent, seen }) {
  if (!isCurrent()) return;
  if (saved.fingerprint !== ctx.fingerprint) {
    c.sending[ss.id] = { ...saved, sharedApproval: true };
    showOnCard(c, "execUncertain", ss, true);
    return sleep(LOOK_AGAIN_MS);
  }
  c.sending[ss.id] = saved;
  seen ??= await readSubmissionStatus(worker, saved.txId);
  if (!isCurrent()) return;
  if (CONFIRMED.has(seen.status)) {
    await publishExecution(c, ss, { ctx, saved, seen, isCurrent });
    // Keep the compact marker. A stale tab can still see the approval as executable.
    return sleep(LOOK_AGAIN_MS);
  }
  if (await releaseFinalizedFailure(ctx, saved, seen, isCurrent)) {
    if (!isCurrent()) return;
    delete c.sending[ss.id];
    showOnCard(c, "execUncertain", ss, undefined);
    throw new Error(FAILED);
  }
  showOnCard(c, "execUncertain", ss, true);
  return sleep(LOOK_AGAIN_MS);
}

function readSubmissionStatus(worker, txId) {
  return worker.call("status", { signature: txId, searchTransactionHistory: true })
    .catch(() => ({ status: "unknown" }));
}

async function publishExecution(c, ss, { ctx, saved, seen, isCurrent }) {
  try {
    const ref = c.host.sdb.doc(c.base + "/" + SESSIONS + "/" + ss.id);
    if (!(await leased(ref))) return;
    await ctx.store.run(ctx.scope, async () => {
      if (!isCurrent() || !sameExecution(readExecution(ctx), saved)) return;
      const writers = writerSeats(c);
      const seat = writers.includes(saved.seat) ? saved.seat : writers[0];
      if (seat !== undefined) {
        await markSent(c, ss, seat, { txId: saved.txId, seen, inScope: isCurrent });
      }
    });
  } catch {
    if (isCurrent()) showOnCard(c, "execUncertain", ss, true);
  }
}

function validRelayEntry(entry) {
  return !!entry && typeof entry.txId === "string"
    && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(entry.txId)
    && typeof entry.fingerprint === "string" && /^[a-f0-9]{64}$/.test(entry.fingerprint)
    && Number.isSafeInteger(entry.revision) && entry.revision >= 1
    && ["prepared", "dispatching", "submitted", "confirmed", "finalized", "failed"]
      .includes(entry.state);
}

async function readRelayOutcome(c, ctx, seat, isCurrent) {
  const { scope } = ctx;
  const challenge = crypto.randomUUID();
  const validUntil = Math.floor(Date.now() / 1000) + 20;
  const request = { action: "read", cluster: scope.cluster, digest: scope.digest, challenge,
    validUntil };
  const proof = await c.host.signedDoc(scope.gid, executionRelayPath("read", scope.digest,
    challenge), seat,
    executionRelayFields(request));
  if (!isCurrent()) return null;
  const reply = await c.host.sdb.solExecution(scope.gid, { ...request, by: proof.by,
    sig: proof.sig });
  if (!isCurrent()) return null;
  const { entry, seen } = reply ?? {};
  if (!seen || (entry !== null && !validRelayEntry(entry))) {
    throw new Error("The payment recovery record is unavailable.");
  }
  return reply;
}

function ownConfirmedEntry(entry, seen, fingerprint) {
  return entry?.fingerprint === fingerprint && seen.txId === entry.txId
    && CONFIRMED.has(seen.status) && typeof seen.slot === "string"
    && /^[1-9][0-9]*$/.test(seen.slot);
}

async function showRelayOutcome(c, ss, ctx, reply, isCurrent) {
  const { entry, seen } = reply;
  if (entry) c.sending[ss.id] = { ...entry, sharedApproval: entry.fingerprint !== ctx.fingerprint };
  if (ownConfirmedEntry(entry, seen, ctx.fingerprint)) {
    const ref = c.host.sdb.doc(solSessionCoordinationPath(c.base + "/" + SESSIONS + "/" + ss.id));
    if (await leased(ref) && isCurrent()) {
      const writers = writerSeats(c);
      const seat = writers.includes(entry.seat) ? entry.seat : writers[0];
      if (seat !== undefined) await markSent(c, ss, seat, { txId: entry.txId, seen,
        inScope: isCurrent });
    }
    return;
  }
  showOnCard(c, "execUncertain", ss, true);
}

async function attempt(c, worker, ss, { seat, ctx, isCurrent }) {
  const ref = c.host.sdb.doc(c.base + "/" + SESSIONS + "/" + ss.id);
  if (!(await leased(ref))) return sleep(3000);
  if (!isCurrent()) return;
  const observation = await observeProposal(c, worker, ss, isCurrent);
  if (observation === "uncertain") return sleep(LOOK_AGAIN_MS);
  if (observation !== "open") return;
  if (decodeIntent(ss.intent)?.kind === "withdrawUsdc" && !supportsUsdcWithdrawal(c)) {
    showOnCard(c, "execWait", ss, "Shielded USDC withdrawals are unavailable.");
    return sleep(LOOK_AGAIN_MS);
  }
  return submitExecution(c, worker, ss, { seat, ref, ctx, isCurrent });
}

async function observeProposal(c, worker, ss, isCurrent) {
  const account = await worker.call("account", { account: base58(ss.account) });
  if (!isCurrent()) return "closed";
  const uncertain = !holdsBody(account, ss) || pastExpiry(ss);
  showOnCard(c, "execUncertain", ss, uncertain ? true : undefined);
  return uncertain ? "uncertain" : "open";
}

async function simulateExecution(c, worker, ss, { seat, isCurrent }) {
  await checkPoolSwap(c, ss);
  if (!isCurrent()) return;
  const signed = await signedExecute(c, worker, ss, { seat, isCurrent });
  if (!signed || !isCurrent()) return;
  const sim = await worker.call("simulate", { tx: signed.tx });
  if (!isCurrent()) return;
  if (sim.err !== null) throw new Error(await poolNote(c, worker,
    refusalOf(c, sim, seat, decodeIntent(ss.intent)?.kind === "withdrawUsdc")));
  return signed;
}

async function submitExecution(c, worker, ss, { seat, ref, ctx, isCurrent }) {
  const signed = await simulateExecution(c, worker, ss, { seat, isCurrent });
  if (!signed || !isCurrent()) return;
  const { tx, txId } = signed;
  const saved = await ctx.store.run(ctx.scope, async () => {
    const claimed = readExecution(ctx);
    if (claimed) return { entry: claimed };
    await checkPoolSwap(c, ss);
    const deadline = await freshLease(ref);
    if (deadline === null || await c.host.sdb.solExecutionMode?.(ctx.scope.gid)) return null;
    if (!canDispatchCurrent(c, ss, seat, isCurrent)) return null;
    const why = poolSwapProblem(ss);
    if (why) throw new Error(why);
    const entry = recordExecution(ctx, txId, seat);
    if (performance.now() >= deadline) {
      // This process still owns the lock and has not called send.
      ctx.store.clear(ctx.scope);
      return null;
    }
    c.sending[ss.id] = entry;
    // A lost response still leaves this exact transaction as the only possible dispatch.
    const sending = worker.call("send", { tx }).catch(() => {});
    showOnCard(c, "execErrors", ss, undefined);
    showOnCard(c, "execUncertain", ss, true);
    return { entry, sending };
  });
  if (!isCurrent()) return;
  if (!saved) return sleep(3000);
  const inputs = { ctx, saved: saved.entry, isCurrent };
  if (!saved.sending) return recheckSubmission(c, worker, ss, inputs);
  await saved.sending;
  if (!isCurrent()) return;
  const seen = await worker.call("confirm", { signature: txId }).catch(() => null);
  rememberConfirmation(inputs, seen);
  return recheckSubmission(c, worker, ss, inputs);
}

function canDispatchCurrent(c, ss, seat, isCurrent) {
  return isCurrent() && canDispatch(c, ss, seat);
}

function rememberConfirmation(inputs, seen) {
  if (CONFIRMED.has(seen?.status)) inputs.seen = seen;
}

function withdrawalDispatchAllowed(c, ss) {
  return decodeIntent(ss.intent)?.kind !== "withdrawUsdc" || supportsUsdcWithdrawal(c);
}

function canDispatch(c, ss, seat) {
  const readOnly = globalThis.zigsPrivateSession && !globalThis.zigsPrivateSession.payments;
  return !signingBlock(c) &&
    !readOnly && !privateApprover(c) && !pastExpiry(ss) &&
    withdrawalDispatchAllowed(c, ss) &&
    executorsOf(c, ss).includes(seat);
}

async function freshLease(ref) {
  const started = performance.now();
  const deadline = started + LEASE_MS;
  return (await leased(ref)) && performance.now() < deadline ? deadline : null;
}

/**
 * The button after the last try: the tries of this tab start again. `once` ends with a pass of
 * the reactor, which runs the execute; a redraw alone would not.
 */
export function tryAgain(c, ss) {
  delete c.tries[ss.id];
  c.host.once("sol:retry:" + ss.id, async () => {});
}

/**
 * Puts `text` in `c[field]` for the card of `ss` (no text clears it), and draws the card now.
 * `execErrors` holds a red error; `execWait` holds the neutral line of a browser that cannot pay.
 */
function showOnCard(c, field, ss, text) {
  if (c[field][ss.id] === text) return;
  if (text === undefined) delete c[field][ss.id];
  else c[field][ss.id] = text;
  c.host.render();
}

/**
 * A tab with no funded seat checks the proposal account without taking a lease.
 * A failed read shows its text and counts no try.
 */
async function unfunded(c, worker, ss, { failed, isCurrent }) {
  const { opened } = c;
  const last = looks.get(ss.id);
  if (last && last.opened === opened && Date.now() - last.at < LOOK_MS) {
    showLook(c, ss, failed ?? last.error);
    return sleep(LOOK_AGAIN_MS);
  }
  const look = { opened, at: Date.now(), error: undefined };
  looks.set(ss.id, look);
  try {
    await observeProposal(c, worker, ss, isCurrent);
  } catch (e) {
    look.error = errorText(e);
  }
  if (!isCurrent()) return;
  showLook(c, ss, failed ?? look.error);
  return sleep(LOOK_AGAIN_MS);
}

/** A failed read shows its red text; with every read good, the neutral line says none can pay. */
function showLook(c, ss, error) {
  showOnCard(c, "execErrors", ss, error);
  const wait = noFundedSeat(netOf(c.wallet?.cluster).coin);
  showOnCard(c, "execWait", ss, error === undefined ? wait : undefined);
}

/**
 * The reactor step of a signed payment. A failed try is counted (a wait for an execute that may
 * still land is no try); after EXECUTE_TRIES the card shows the last error and a button that
 * tries again. The approval stays valid until the expiry.
 */
// A payment whose tries ran out ends at its expiry and the margin. A quiet tab gets one pass of
// the reactor then, so the end does not wait for another event.
const endWakes = new Set();
function wakeAtEnd(c, ss) {
  if (endWakes.has(ss.id)) return;
  endWakes.add(ss.id);
  const ms = Number(endsAt(ss.expiry)) * 1000 - Date.now() + 1000;
  setTimeout(() => c.host.refilter(), Math.min(Math.max(ms, 0), 2 ** 31 - 1));
}

async function recoverRelayExecution(c, ss, { ctx, saved, isCurrent }) {
  // A wallet with a historical relay journal keeps its recovery fence, even if an
  // older Worker version reports eligibility or its receipt is still unresolved.
  if (saved) {
    // A W05 marker may represent a submission predating the relay journal.
    showOnCard(c, "execUncertain", ss, true);
    return sleep(LOOK_AGAIN_MS);
  }
  try {
    const seat = writerSeats(c)[0];
    if (seat === undefined) return;
    const reply = await readRelayOutcome(c, ctx, seat, isCurrent);
    if (reply) await showRelayOutcome(c, ss, ctx, reply, isCurrent);
  } catch (error) {
    if (isCurrent()) showOnCard(c, "execUncertain", ss, true);
    throw error;
  }
  return sleep(LOOK_AGAIN_MS);
}

async function executeStep(c, worker, ss, { out, isCurrent }) {
  if (!isCurrent()) return;
  const ctx = await executionContext(c, ss);
  if (!isCurrent()) return;
  const saved = readExecution(ctx);
  const coordinated = await c.host.sdb.solExecutionMode?.(ctx.scope.gid);
  if (!isCurrent()) return;
  if (coordinated) return recoverRelayExecution(c, ss, { ctx, saved, isCurrent });
  if (saved) return recheckSubmission(c, worker, ss, { ctx, saved, isCurrent });
  return startUnsubmitted(c, worker, ss, { ctx, out, isCurrent });
}

async function startUnsubmitted(c, worker, ss, { ctx, out, isCurrent }) {
  delete c.sending[ss.id];
  if (pastExpiry(ss)) {
    showOnCard(c, "execUncertain", ss, true);
    return sleep(LOOK_AGAIN_MS);
  }
  if (out) {
    wakeAtEnd(c, ss);
    return sleep(LOOK_AGAIN_MS);
  }
  const { seat, failed } = await fundedSeat(c, worker, executorsOf(c, ss));
  if (!isCurrent()) return;
  if (seat === undefined) return unfunded(c, worker, ss, { failed, isCurrent });
  showOnCard(c, "execWait", ss, undefined);
  await attempt(c, worker, ss, { seat, ctx, isCurrent });
  if (isCurrent()) delete c.execErrors[ss.id];
}

export function maybeExecute(c, session, { launch }) {
  const { inputIds } = session;
  const ss = { ...session, inputIds: Array.isArray(inputIds) ? [...inputIds] : inputIds };
  const startIsCurrent = executionGuard(c, ss);
  const out = (c.tries[ss.id] ?? 0) >= EXECUTE_TRIES;
  if (!c.rpcUrl || !writerSeats(c).length) return;
  launch(c, "exec:" + ss.id, async () => {
    if (!startIsCurrent()) return;
    let isCurrent = startIsCurrent;
    try {
      const worker = await ensureWorker(c);
      const { genesis } = c;
      isCurrent = () => startIsCurrent() && worker === c.worker && genesis === c.genesis;
      await executeStep(c, worker, ss, { out, isCurrent });
    } catch (e) {
      if (!isCurrent()) return;
      if (out) {
        showOnCard(c, "execErrors", ss, errorText(e));
        return sleep(LOOK_AGAIN_MS);
      }
      c.tries[ss.id] = (c.tries[ss.id] ?? 0) + 1;
      c.execErrors[ss.id] = errorText(e);
      throw e;
    }
  });
}
