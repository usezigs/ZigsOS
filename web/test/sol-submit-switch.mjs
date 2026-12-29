// An async status response must not write into a newly selected wallet.
import assert from 'node:assert/strict';
import { approve } from '../sol/approve.js';
import { maybeExecute } from '../sol/execute.js';
import { executionContext, readExecution } from '../sol/execution-journal.js';
import { c, ssOf, waitFor } from './sol-setup.mjs';
import { cur, forgetPairs, installTestGroup, proposedPay } from './sol-pay-rig.mjs';

await installTestGroup();
await forgetPairs();
const id = await proposedPay();
cur.id = id;
const worker = c.worker;
const oldCall = worker.call;
let lost = false;
worker.call = async function(command, args) {
  if (lost && (command === 'confirm' || command === 'status')) return { status: 'pending' };
  const answer = await oldCall.call(this, command, args);
  if (command === 'send' && !lost) {
    lost = true;
    c.host.once = () => {}; // freeze subsequent reactor work before it can confirm
    throw new Error('synthetic lost response');
  }
  return answer;
};
await approve(c, ssOf(id), 1);
await approve(c, ssOf(id), 2);
await waitFor('synthetic lost response', () => lost && c.sending[id]);
// Stop normal reactor scheduling while a single status check is controlled.
c.host.once = () => {};
// Each probe controls when the RPC settles. Skip the idle retry delay between probes.
const setTimer = globalThis.setTimeout;
globalThis.setTimeout = (callback, delay, ...args) =>
  setTimer(callback, delay === 15_000 ? 0 : delay, ...args);
let releaseStatus;
let statusCalled = false;
const held = new Promise((resolve) => { releaseStatus = resolve; });
worker.call = async function(command, args) {
  if (command === 'status') { statusCalled = true; await held; }
  return oldCall.call(this, command, args);
};
let writes = 0;
const signedDoc = c.host.signedDoc;
c.host.signedDoc = async (...args) => { writes++; return signedDoc(...args); };
let run;
const session = ssOf(id);
const recorded = await executionContext(c, session);
maybeExecute(c, session, { launch: (_c, _key, fn) => { run = fn(); }, failSession: () => assert.fail('no failure write') });
await waitFor('the pending status read', () => statusCalled);
const oldOpened = c.opened;
const oldGid = c.gid;
const oldBase = c.base;
c.opened += 1;
c.gid = 'different-synthetic-wallet';
c.base = 'different-synthetic-base';
const sentinel = { txId: 'different-synthetic-tx', seat: 1 };
c.sending = { [id]: sentinel };
c.execErrors = {};
c.execWait = {};
releaseStatus();
await run;
assert.equal(writes, 0, 'old response cannot sign a sent mark');
assert.equal(c.sending[id], sentinel, 'new wallet state was not deleted');
assert.deepEqual(c.execErrors, {}, 'old response cannot put an error into the new wallet');
assert.deepEqual(c.execWait, {}, 'old response cannot put feedback into the new wallet');
c.opened = oldOpened;
c.gid = oldGid;
c.base = oldBase;
assert.ok(readExecution(recorded), 'the original pending claim remains saved');
c.sending = {};

// Reopening the same gid during signedDoc must still reject the old callback.
worker.call = oldCall;
let releaseSigned;
let signing = false;
const heldSigned = new Promise((resolve) => { releaseSigned = resolve; });
c.host.signedDoc = async (...args) => { signing = true; await heldSigned; return signedDoc(...args); };
const oldDoc = c.host.sdb.doc;
let updates = 0;
c.host.sdb.doc = (path) => {
  const ref = oldDoc(path);
  const spy = Object.create(ref);
  spy.update = async (...args) => { updates++; return ref.update(...args); };
  return spy;
};
run = null;
maybeExecute(c, session, { launch: (_c, _key, fn) => { run = fn(); }, failSession: () => assert.fail('no failure write') });
await waitFor('delayed sent-mark signing', () => signing);
c.opened += 1; // same gid and base, new controller generation
c.sending = { [id]: sentinel };
releaseSigned();
await run;
assert.equal(updates, 0, 'a reopened same-gid wallet receives no stale sent mark');
assert.equal(c.sending[id], sentinel, 'new controller state survives old signing completion');
c.opened = oldOpened;
c.host.signedDoc = signedDoc;
c.host.sdb.doc = oldDoc;
c.sending = {};
assert.ok(readExecution(recorded), 'same-gid reopen retains the old pending claim');

// Session status or any signed proposal field changing during a status read
// stops the old callback, even when the wallet and id remain the same.
const changedTerms = [
  { status: 'failed' },
  { plan: 'different-plan' },
  { inputIds: ['different-input'] },
  { transact: 'different-proof' },
];
for (const changed of changedTerms) {
  let releaseRead;
  let reading = false;
  const heldRead = new Promise((resolve) => { releaseRead = resolve; });
  worker.call = async function(command, args) {
    if (command === 'status') { reading = true; await heldRead; }
    return oldCall.call(this, command, args);
  };
  let signs = 0;
  c.host.signedDoc = async (...args) => { signs++; return signedDoc(...args); };
  c.sessions = c.sessions.map((item) => item.id === id ? session : item);
  run = null;
  maybeExecute(c, session, { launch: (_c, _key, fn) => { run = fn(); }, failSession: () => assert.fail('no failure write') });
  await waitFor('delayed status for changed session', () => reading);
  c.sessions = c.sessions.map((item) => item.id === id ? { ...item, ...changed } : item);
  releaseRead();
  await run;
  assert.equal(signs, 0, 'cannot mark the old transaction after changing ' + Object.keys(changed)[0]);
  assert.ok(readExecution(recorded), 'the old pending claim remains saved');
}
// Changing network, WASM or RPC while status is pending is also stale.
const changedController = {
  wallet: { label: 'different-network', cluster: 'mainnet', mode: 'pool' },
  genesis: 'different-synthetic-genesis',
  rpcUrl: 'https://example.invalid/rpc',
  W: {},
};
for (const [field, value] of Object.entries(changedController)) {
  let releaseRead;
  let reading = false;
  const heldRead = new Promise((resolve) => { releaseRead = resolve; });
  worker.call = async function(command, args) {
    if (command === 'status') { reading = true; await heldRead; }
    return oldCall.call(this, command, args);
  };
  c.sessions = c.sessions.map((item) => item.id === id ? session : item);
  const before = c[field];
  let signs = 0;
  c.host.signedDoc = async (...args) => { signs++; return signedDoc(...args); };
  run = null;
  maybeExecute(c, session, { launch: (_c, _key, fn) => { run = fn(); }, failSession: () => assert.fail('no failure write') });
  await waitFor('delayed status for changed network', () => reading);
  c[field] = value;
  releaseRead();
  await run;
  assert.equal(signs, 0, 'cannot mark the old transaction after changing ' + field);
  c[field] = before;
  assert.ok(readExecution(recorded), 'network switch retains the original claim');
}
c.host.signedDoc = signedDoc;
globalThis.setTimeout = setTimer;
console.log('sol-submit-switch: ok');
process.exit(0);
