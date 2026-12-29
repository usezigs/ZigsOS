// Synthetic recovery after removing the submitting device from this browser.
import assert from 'node:assert/strict';
import { approve } from '../sol/approve.js';
import { maybeExecute } from '../sol/execute.js';
import { executionContext, readExecution } from '../sol/execution-journal.js';
import { c, gid, ssOf, t, waitFor, waitStatus } from './sol-setup.mjs';
import { count, cur, forgetPairs, installTestGroup, proposedPay } from './sol-pay-rig.mjs';

const ks = await import('../app-keystore.js');
await installTestGroup();
await forgetPairs();
const id = await proposedPay();
cur.id = id;
const worker = c.worker;
const oldCall = worker.call;
let lost = false;
worker.call = async function(command, args) {
  if (lost && (command === 'confirm' || command === 'status')) return { status: 'pending' };
  const result = await oldCall.call(this, command, args);
  if (command === 'send' && !lost) {
    lost = true;
    c.host.once = () => {}; // prevent the normal reactor from racing the test
    throw new Error('synthetic lost response');
  }
  return result;
};
const sends = count('send');
await approve(c, ssOf(id), 1);
await approve(c, ssOf(id), 2);
await waitFor('the synthetic submission', () => lost && c.sending[id]);
const sent = c.sending[id];
await c.host.exclusive('secrets', async () => {
  await c.host.takeStored();
  delete t.secrets[`${gid}:${sent.seat}`];
  assert.equal(await ks.persistHeld(), true, 'seat deletion is persisted');
});
assert.ok(!c.host.localSeats().includes(sent.seat), 'the submitting seat is absent');
const session = ssOf(id);
assert.equal(readExecution(await executionContext(c, session)).txId, sent.txId,
  'wallet claim survives seat removal');
c.sending = {};
worker.call = oldCall;
let run;
maybeExecute(c, session, { launch: (_c, _key, fn) => { run = fn(); }, failSession: () => assert.fail('no failure') });
assert.ok(run);
await run;
await waitStatus(id, 'sent');
assert.equal(ssOf(id).txId, sent.txId, 'a remaining device records the tracked confirmed ID');
assert.equal(count('send'), sends + 1, 'seat removal does not dispatch a second transaction');
console.log('sol-submit-seat-removal: ok');
process.exit(0);
