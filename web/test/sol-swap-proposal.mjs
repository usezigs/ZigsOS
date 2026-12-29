// Offline integration: real threshold shares/checker and fake chain. The existing Devnet proof
// fixture supplies the cryptographic bytes; synthetic mainnet controller metadata exercises the
// live-swap guard. This is not proof of mainnet settlement or a funded provider payout.
import assert from 'node:assert/strict';
import { approve } from '../sol/approve.js';
import { base58 } from '../sol/docs.js';
import { decodeIntent } from '../sol/intent.js';
import { executionContext, readExecution } from '../sol/execution-journal.js';
import { propose } from '../sol/propose.js';
import { ensureWorker } from '../sol/session.js';
import { poolSwapMark, poolSwapProblem } from '../sol/swap.js';
import { G, preparedOf, transactOf, utxoOf } from './sol-fixture.mjs';
import { count, installTestGroup } from './sol-pay-rig.mjs';
import { c, chain, feeAddress, ssOf, waitFor, waitStatus } from './sol-setup.mjs';

await installTestGroup();
await ensureWorker(c);
c.wallet = { cluster: 'mainnet', mode: 'pool', label: 'devnet' };
const deadline = new Date(Date.now() + 6 * 3600_000).toISOString();
const mode = process.argv.includes('--public') ? 'public' : 'basic';
const cutoff = Math.floor((Date.parse(deadline) - 30 * 60_000) / 1000);
const deposit = base58(G.withdraw.withdraw.recipient), reads = [];
let changedDuringSave = false, rechecks = 0;
const expireLease = process.argv.includes('--lease-expires-during-recheck');
const changeProvider = process.argv.includes('--change-during-journal');
let simulationsBeforeApproval = Infinity, rejectChangedQuote = !expireLease && !changeProvider;
const realNow = Date.now;
c.host.swapCheck = async (ask) => {
  reads.push(ask);
  if (changedDuringSave && expireLease) {
    rechecks++;
    Date.now = () => realNow() + 61000;
    return { lines: ['Synthetic checked swap'] };
  }
  if (rejectChangedQuote && count("simulate") > simulationsBeforeApproval) {
    return { why: "The synthetic swap quote changed before dispatch." };
  }
  return changedDuringSave ? { why: 'Synthetic provider state changed after saving' }
    : { lines: ['Synthetic checked swap'] };
};
const originalJournalWrite = c.host.putSubmissionJournalHeld;
if (changeProvider || expireLease) {
  c.host.putSubmissionJournalHeld = async (...args) => {
    const saved = await originalJournalWrite(...args);
    if (saved) changedDuringSave = true;
    return saved;
  };
}
chain.utxos = [utxoOf(G.withdraw)];
chain.prepared = (args) => {
  assert.equal(args.recipient, G.withdraw.withdraw.recipient);
  assert.equal(Number(args.expiry), cutoff, 'proof expires before provider deposit closes');
  return preparedOf(G.withdraw, args);
};
let id;
chain.reproved = () => ({ data: transactOf(G.withdraw, decodeIntent(ssOf(id).intent).expiry,
  { proof: '05', root: 300 }) });
const args = { recipient: deposit, amount: '0.002',
  swap: poolSwapMark(deposit, deadline, mode) };
id = await propose(c, 'withdraw', args);
await waitFor('swap proposal', () => ssOf(id));
assert.equal(ssOf(id).swap, args.swap, 'author-signed proposal carries the swap mark');
assert.equal(poolSwapProblem(ssOf(id)), null);
assert.equal(reads.length, 2, 'proposer checks before proving and before creating its account');
assert.equal(reads[0].refundTo, feeAddress(1));
await assert.rejects(propose(c, 'withdraw', args), /already has a withdrawal/);
await waitFor('independent withdrawal review', () => c.snaps[id] && c.seen[id]);
simulationsBeforeApproval = count("simulate");
const sendsBeforeApproval = count("send");
await approve(c, ssOf(id), 1);
await approve(c, ssOf(id), 2);
if (expireLease) {
  await waitFor('expired lease during provider recheck', () => rechecks > 0, 60000);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(count('send'), sendsBeforeApproval, 'an expired lease stops dispatch');
  assert.ok(c.host.submissionJournal(c.gid)[ssOf(id).digest], 'the saved claim remains pending');
  Date.now = realNow;
  console.log('ok  expired lease during provider recheck stops dispatch');
  process.exit(0);
}
if (changeProvider) {
  await waitFor('changed provider after journal save',
    () => /state changed after saving/.test(c.execErrors[id] ?? ''), 60000);
  assert.equal(count('send'), sendsBeforeApproval, 'no dispatch after provider state changes');
  assert.ok(c.host.submissionJournal(c.gid)[ssOf(id).digest], 'the saved claim remains pending');
  console.log('ok  provider changes during journal persistence stop dispatch');
  process.exit(0);
}
await waitFor("the changed quote blocks dispatch", () => /quote changed/.test(c.execErrors[id]));
assert.equal(count("send"), sendsBeforeApproval);
assert.equal(readExecution(await executionContext(c, ssOf(id))), null);
rejectChangedQuote = false;
await waitStatus(id, 'sent', 60000);
assert.ok(reads.length >= 5, 'both approving devices and executor verify the swap');
assert.ok(reads.every((ask) => ask.confidentiality === mode),
  'every check pins the selected route');
assert.equal(ssOf(id).outcome, 'confirmed');
console.log("ok  private swap proposal, signed mark, bounded proof expiry, two " +
  "approvals and execute");
process.exit(0);
