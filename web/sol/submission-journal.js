// Locally stored, browser-scoped record of a signed execute that may have been
// submitted. A storage error fails closed before another transaction can be sent.
// This is not a cross-device journal and is not a replacement for chain evidence.
import { labelOf } from './wallet.js';

const ID = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const SAVE_ERROR = 'Could not safely save the payment submission in this browser. No new submission was sent.';
const READ_ERROR = 'Could not safely read the payment submission in this browser.';
const MEMORY_ERROR = 'This browser cannot save payment recovery information. Enable persistent storage before submitting.';
const LOCK_ERROR = 'This browser cannot coordinate payment recovery across tabs. Use a browser with cross-tab locking.';
const CONFLICT = 'The saved payment submission does not match this proposal. No new submission was sent.';
// The established approval digest binds the deployment, proposal account and
// exact proposal body. Store this digest, not the raw financial terms. The
// approval digest is the map key; the wallet scope is the existing custody record.
const binding = (c, ss) => {
  if (typeof ss.id !== 'string' || typeof ss.account !== 'string' || typeof ss.body !== 'string') throw new Error(CONFLICT);
  const digest = c.W.sol_approval_digest(labelOf(c), ss.account, ss.body);
  if (!DIGEST.test(String(digest)) || digest !== ss.digest) throw new Error(CONFLICT);
  return digest;
};

const locked = (c, fn) => {
  const { opened, gid } = c;
  const seats = JSON.stringify([...c.host.localSeats()].sort((a, b) => a - b));
  return c.host.exclusive('secrets', async () => {
    if (typeof c.host.crossTabLockAvailable !== 'function' || !c.host.crossTabLockAvailable()) throw new Error(LOCK_ERROR);
    if (typeof c.host.memoryOnly !== 'function' || c.host.memoryOnly()) throw new Error(MEMORY_ERROR);
    try { await c.host.takeStored(); } catch { throw new Error(READ_ERROR); }
    if (c.host.memoryOnly()) throw new Error(MEMORY_ERROR);
    if (c.opened !== opened || c.gid !== gid || JSON.stringify([...c.host.localSeats()].sort((a, b) => a - b)) !== seats) throw new Error(READ_ERROR);
    const result = await fn();
    if (c.host.memoryOnly()) throw new Error(MEMORY_ERROR);
    if (c.opened !== opened || c.gid !== gid || JSON.stringify([...c.host.localSeats()].sort((a, b) => a - b)) !== seats) throw new Error(READ_ERROR);
    return result;
  });
};

function readHeld(c, ss) {
  const expected = binding(c, ss);
  const journal = c.host.submissionJournal(c.gid);
  if (!journal || typeof journal !== 'object' || Array.isArray(journal)) throw new Error(READ_ERROR);
  if (!Object.hasOwn(journal, expected)) return null;
  const entry = journal[expected];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)
    || !ID.test(String(entry.txId)) || !Number.isInteger(entry.seat) || entry.seat < 1 || entry.seat > 7
    || !Number.isSafeInteger(entry.at) || entry.proposalDigest !== expected) throw new Error(CONFLICT);
  return entry;
}

/** Read under the same lock as nonce and secret writes; null means no local record. */
export const readSubmission = (c, ss) => locked(c, () => readHeld(c, ss));

/** Atomically claim before dispatch. Returns the existing claim or the newly saved one. */
export const claimSubmission = (c, ss, candidate) => locked(c, async () => {
  const found = readHeld(c, ss);
  if (found) return { entry: found, created: false };
  if (!c.host.localSeats().includes(candidate.seat) || !ID.test(String(candidate.txId))
    || !Number.isSafeInteger(candidate.at)) throw new Error(SAVE_ERROR);
  const entry = { proposalDigest: binding(c, ss), txId: candidate.txId, at: candidate.at, seat: candidate.seat };
  const previous = c.host.submissionJournal(c.gid);
  if (!(await c.host.putSubmissionJournalHeld(c.gid, { ...previous, [entry.proposalDigest]: entry }))) {
    throw new Error(SAVE_ERROR);
  }
  return { entry, created: true };
});

/** Remove only the exact resolved claim; a stale tab cannot erase another submission. */
export const clearSubmission = (c, ss, sent) => locked(c, async () => {
  const current = readHeld(c, ss);
  if (!current) return;
  if (current.txId !== sent.txId || current.seat !== sent.seat) throw new Error(CONFLICT);
  const map = { ...c.host.submissionJournal(c.gid) };
  delete map[current.proposalDigest];
  if (!(await c.host.putSubmissionJournalHeld(c.gid, map))) throw new Error(SAVE_ERROR);
});
