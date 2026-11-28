// Synthetic same-browser reload after an ambiguous send. No network or real keys.
import assert from 'node:assert/strict';
import { approve } from '../sol/approve.js';
import { executionContext, readExecution } from '../sol/execution-journal.js';
import { c, ssOf, waitFor, waitStatus } from './sol-setup.mjs';
import { count, cur, forgetPairs, installTestGroup, proposedPay } from './sol-pay-rig.mjs';

await installTestGroup();
await forgetPairs();
const id = await proposedPay();
cur.id = id;
const worker = c.worker;
const oldCall = worker.call;
let lost = false;
let releaseStatus;
const heldStatus = new Promise((resolve) => { releaseStatus = resolve; });
const sentBefore = count('send');
worker.call = async function(command, args) {
  if ((command === 'confirm' || command === 'status') && lost) await heldStatus;
  const result = await oldCall.call(this, command, args);
  if (command === 'send' && !lost) {
    lost = true;
    throw new Error('synthetic lost response');
  }
  return result;
};
await approve(c, ssOf(id), 1);
await approve(c, ssOf(id), 2);
await waitFor('lost send response', () => lost);
const pending = await executionContext(c, ssOf(id));
const previous = readExecution(pending)?.txId;
assert.ok(previous, 'the exact transaction is durably recorded before the lost response');
// A reload clears controller memory but keeps the wallet's execution store.
c.sending = {};
releaseStatus();
c.host.refilter();
await waitStatus(id, 'sent', 30000);
assert.equal(ssOf(id).txId, previous, 'the stored transaction is checked after reload');
assert.equal(count('send'), sentBefore + 1, 'no second submission after reload');
worker.call = oldCall;

// A failed durable claim cannot dispatch even one transaction.
await forgetPairs();
const blocked = await proposedPay();
cur.id = blocked;
const store = c.host.solExecutionStore;
const save = store.save;
store.save = function(scope, entry) {
  if (scope.digest === ssOf(blocked).digest) throw new Error('Synthetic storage failure');
  return save.call(this, scope, entry);
};
const sends = count('send');
try {
  await approve(c, ssOf(blocked), 1);
  await approve(c, ssOf(blocked), 2);
  await waitFor('storage refused the submission',
    () => /submission could not be saved/i.test(c.execErrors[blocked] ?? ''), 30000);
  assert.equal(count('send'), sends, 'storage failure must stop dispatch');
  assert.equal(readExecution(await executionContext(c, ssOf(blocked))), null);
} finally {
  store.save = save;
}
console.log('sol-submit-reload: ok');
process.exit(0);
