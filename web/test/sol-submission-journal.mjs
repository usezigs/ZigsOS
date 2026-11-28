import assert from 'node:assert/strict';
import test from 'node:test';
import { claimSubmission, clearSubmission, readSubmission } from '../sol/submission-journal.js';

const tx = (n) => String(n).repeat(64);
const ss = { id: 'synthetic-session', account: 'synthetic-account', body: 'synthetic-body',
  intent: 'synthetic-intent', signature: 'synthetic-signature', digest: 'a'.repeat(64) };
const make = () => {
  let held = {}, stored = {}, chain = Promise.resolve();
  const flag = { write: true, read: true, memory: false, lock: true };
  const host = {
    localSeats: () => [1, 2],
    memoryOnly: () => flag.memory,
    crossTabLockAvailable: () => flag.lock,
    sec: (gid, seat) => held[`${gid}:${seat}`] ?? {},
    submissionJournal: (gid) => held[`journal:${gid}`] ?? {},
    putSubmissionJournalHeld: async (gid, journal) => {
      if (!flag.write) return false;
      held[`journal:${gid}`] = structuredClone(journal);
      stored = structuredClone(held);
      return true;
    },
    takeStored: async () => { if (!flag.read) throw new Error('synthetic read failure'); held = structuredClone(stored); },
    putSec: async (gid, seat, patch) => {
      if (!flag.write) return false;
      const key = `${gid}:${seat}`;
      held[key] = { ...held[key], ...structuredClone(patch) };
      stored = structuredClone(held);
      return true;
    },
    exclusive: (_name, fn) => {
      const next = chain.then(fn); chain = next.catch(() => {}); return next;
    },
  };
  const c = { host, gid: 'synthetic-group', opened: 1, wallet: { cluster: 'devnet' },
    W: { sol_approval_digest: (_label, _account, body) => (body === ss.body ? 'a' : 'b').repeat(64) } };
  return { c, flag };
};

test('the first of two tabs retains the claim and it survives a controller reload', async () => {
  const { c } = make();
  const a = { ...c }, b = { ...c };
  const result = await Promise.all([
    claimSubmission(a, ss, { seat: 1, txId: tx(1), at: 10 }),
    claimSubmission(b, ss, { seat: 2, txId: tx(2), at: 11 }),
  ]);
  assert.deepEqual(result.map((r) => r.created), [true, false]);
  assert.equal(result[1].entry.txId, tx(1));
  const duplicate = await claimSubmission(c, { ...ss, id: 'different-signed-session' }, { seat: 2, txId: tx(2), at: 11 });
  assert.equal(duplicate.created, false, 'a duplicate session cannot bypass the proposal digest claim');
  assert.equal(duplicate.entry.txId, tx(1));
  assert.deepEqual(Object.keys(result[0].entry).sort(), ['at', 'proposalDigest', 'seat', 'txId']);
  assert.ok(!JSON.stringify(result[0].entry).includes('synthetic-body'), 'the journal keeps no raw proposal terms');
  assert.equal((await readSubmission({ ...c, opened: 2 }, ss)).txId, tx(1));
  await assert.rejects(clearSubmission(c, ss, { seat: 2, txId: tx(2) }), /does not match/);
  assert.equal((await readSubmission(c, ss)).txId, tx(1));
  await clearSubmission(c, ss, { seat: 1, txId: tx(1) });
  assert.equal(await readSubmission(c, ss), null);
});

test('storage failures and a changed proposal prevent a claim', async () => {
  const { c, flag } = make();
  flag.write = false;
  await assert.rejects(claimSubmission(c, ss, { seat: 1, txId: tx(1), at: 10 }), /Could not safely save/);
  flag.write = true;
  assert.equal(await readSubmission(c, ss), null);
  await claimSubmission(c, ss, { seat: 1, txId: tx(1), at: 10 });
  await assert.rejects(readSubmission(c, { ...ss, body: 'different' }), /does not match/);
  flag.read = false;
  await assert.rejects(readSubmission(c, ss), /Could not safely read/);
  flag.read = true;
  flag.memory = true;
  await assert.rejects(claimSubmission(c, ss, { seat: 1, txId: tx(1), at: 10 }), /Enable persistent storage/);
  flag.memory = false;
  flag.lock = false;
  await assert.rejects(claimSubmission(c, ss, { seat: 1, txId: tx(1), at: 10 }), /cross-tab locking/);
});

test('a wallet switch during storage refresh cannot save a claim to the next wallet', async () => {
  const { c } = make();
  const take = c.host.takeStored;
  c.host.takeStored = async () => { await take(); c.opened += 1; c.gid = 'different-group'; };
  await assert.rejects(claimSubmission(c, ss, { seat: 1, txId: tx(1), at: 10 }), /Could not safely read/);
  c.host.takeStored = take;
  assert.equal(await readSubmission(c, ss), null);
});


test('a change of locally held seats during refresh stops the claim', async () => {
  const { c } = make();
  const take = c.host.takeStored;
  c.host.takeStored = async () => { await take(); c.host.localSeats = () => [2]; };
  await assert.rejects(claimSubmission(c, ss, { seat: 1, txId: tx(1), at: 10 }), /Could not safely read/);
  c.host.takeStored = take;
  assert.equal(await readSubmission(c, ss), null);
});


test('removing the submitting seat does not erase its wallet-scoped claim', async () => {
  const { c } = make();
  await claimSubmission(c, ss, { seat: 1, txId: tx(1), at: 10 });
  c.host.localSeats = () => [2];
  assert.equal((await readSubmission(c, ss)).txId, tx(1));
  const other = await claimSubmission(c, ss, { seat: 2, txId: tx(2), at: 11 });
  assert.equal(other.created, false);
  assert.equal(other.entry.txId, tx(1));
});
