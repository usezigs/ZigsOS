import { hexOf } from "./intent.js";
import { labelOf } from "./wallet.js";

const ID = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const HASH = /^[0-9a-f]{64}$/;
const READ_ERROR = "The saved payment submission could not be verified.";
const SAVE_ERROR = "The payment submission could not be saved. Nothing new was submitted.";

/** A duplicate session can share the approval digest. Its receipt must still be independent. */
export async function executionContext(c, ss) {
  const cluster = c.wallet?.cluster ?? "devnet";
  const { gid } = c;
  const digest = c.W.sol_approval_digest(labelOf(c), ss.account, ss.body);
  if (!HASH.test(digest) || digest !== ss.digest) throw new Error(READ_ERROR);
  const terms = [ss.id, ss.signature, ss.intent, String(ss.expiry ?? ""), ss.swap];
  const exactTerms = new TextEncoder().encode(JSON.stringify(terms));
  const fingerprint = hexOf(new Uint8Array(await crypto.subtle.digest("SHA-256", exactTerms)));
  return { scope: { gid, cluster, digest }, fingerprint, store: c.host.solExecutionStore };
}

function valid(entry) {
  return ID.test(entry.txId) && HASH.test(entry.fingerprint) &&
    Number.isInteger(entry.seat) && entry.seat >= 1 && entry.seat <= 7;
}

export function readExecution(ctx) {
  try {
    const entry = ctx.store.load(ctx.scope);
    if (entry === null || valid(entry)) return entry;
  } catch {
    // Unreadable storage never establishes that no claim exists.
  }
  throw new Error(READ_ERROR);
}

/** Call only under the per-approval lock, immediately before dispatch. */
export function recordExecution(ctx, txId, seat) {
  const entry = { txId, seat, fingerprint: ctx.fingerprint };
  if (!valid(entry) || readExecution(ctx)) throw new Error(SAVE_ERROR);
  try { ctx.store.save(ctx.scope, entry); }
  catch { throw new Error(SAVE_ERROR); }
  return entry;
}

export const sameExecution = (entry, saved) =>
  entry?.txId === saved.txId && entry.fingerprint === saved.fingerprint &&
  entry.seat === saved.seat;

/** Finalized failure is the sole authorization to release an already-recorded dispatch. */
export function releaseFinalizedFailure(ctx, original, status, isCurrent) {
  if (status.status !== "failed" || status.failureCommitment !== "finalized") return;
  return ctx.store.run(ctx.scope, () => {
    const entry = readExecution(ctx);
    if (isCurrent() && original.fingerprint === ctx.fingerprint && sameExecution(entry, original)) {
      ctx.store.clear(ctx.scope);
      return true;
    }
  });
}
