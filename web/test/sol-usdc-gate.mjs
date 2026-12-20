import assert from 'node:assert/strict';
import { intentHex } from '../sol/intent.js';
import { reactSessions } from '../sol/signing.js';
import { showable } from '../sol/approve.js';
import { maybeExecute } from '../sol/execute.js';
import { executionContext, readExecution, recordExecution } from '../sol/execution-journal.js';
import { labelOf } from '../sol/wallet.js';
import { c } from './sol-setup.mjs';
import { installTestGroup } from './sol-pay-rig.mjs';

await installTestGroup();
const key = (n) => n.toString(16).padStart(2, '0').repeat(32);
const intent = intentHex('withdrawUsdc', { recipient: key(21), mint: key(22), amount: 100n, expiry: 4_000_000_000n, inputs: 1, outputs: 2 });
const realOnce = c.host.once;
const realSeats = c.host.localSeats;
const sessions = c.sessions;
const priorPrivate = globalThis.zigsPrivateSession;
let launches = [];
c.host.once = (key) => { launches.push(key); };
c.usdcWithdrawalReady = true;
for (const privateApprover of [false, true]) {
  globalThis.zigsPrivateSession = privateApprover ? {} : undefined;
  if (privateApprover) c.host.localSeats = () => [2];
  for (const pkg of [undefined, 'synthetic-package']) {
    c.sessions = [{ id: 'synthetic', status: 'collecting', intent, package: pkg, expiry: 4000000000, transact: 'aa', account: key(25), plan: 'bb' }];
    assert.equal(showable(c.sessions[0]), true);
    launches = [];
    reactSessions(c);
    assert.deepEqual(launches, [], `no package or signing work for ${privateApprover ? 'approver' : 'coordinator'}`);
  }
  c.host.localSeats = realSeats;
}
globalThis.zigsPrivateSession = undefined;
c.host.localSeats = realSeats;
const expired = { id: 'expired', status: 'collecting', intent, expiry: 1, transact: 'aa', account: key(25), plan: 'bb' };
c.sessions = [expired];
launches = [];
reactSessions(c);
assert.ok(launches.includes('sol:end:expired'), 'expired proposal follows existing failure cleanup');
const signed = { ...expired, id: 'signed', expiry: 4000000000, status: 'signed', package: 'aa', signature: '11'.repeat(64) };
c.sessions = [signed];
c.tries.signed = 99;
launches = [];
reactSessions(c);
assert.ok(launches.includes('sol:exec:signed'), 'signed proposal is scheduled for reconciliation even after exhausted prior retries');
assert.ok(!launches.some((key) => /pkg:|share:|agg:/.test(key)), 'signed candidate does not cause signing');
// Exercise the actual signed candidate path with synthetic status and account
// responses. It must not reprove or send, regardless of prior retry count.
const previousWorker = c.worker;
const previousInited = c.inited;
const previousDoc = c.host.sdb.doc;
const previousSignedDoc = c.host.signedDoc;
const previousRender = c.host.render;
const originalTimeout = globalThis.setTimeout;
const writes = [];
let commands = [];
let networkStatus = 'pending';
let failureCommitment;
let writeFails = false;
let launchRun;
c.inited = c.rpcUrl;
c.host.render = () => {};
c.host.signedDoc = async () => ({ by: 1, sig: 'synthetic' });
c.host.sdb.doc = () => ({ acquire: async () => ({ acquired: true }), update: async (row) => { if (writeFails) throw new Error('synthetic write unavailable'); writes.push(row); } });
c.worker = { call: async (command) => {
  commands.push(command);
  if (command === 'status') {
    if (networkStatus === 'rpc-error') throw new Error('synthetic RPC unavailable');
    return { status: networkStatus, slot: "12", failureCommitment };
  }
  throw new Error('unexpected command: ' + command);
} };
globalThis.setTimeout = (fn, ms, ...args) => originalTimeout(fn, ms === 15000 || ms === 3000 ? 0 : ms, ...args);
signed.body = 'cd'.repeat(104) + '00';
signed.account = key(25);
signed.digest = c.W.sol_approval_digest(labelOf(c), signed.account, signed.body);
const run = async () => {
  // The synthetic group subscription can replace the local snapshot during journal writes.
  // Reconciliation requires the exact signed proposal to still be in the open wallet.
  c.sessions = [signed];
  launchRun = null;
  maybeExecute(c, signed, { launch: (_c, _name, fn) => { launchRun = fn(); }, failSession: () => assert.fail('must remain uncertain') });
  assert.ok(launchRun, 'signed candidate scheduled');
  await launchRun;
};
const ctx = await executionContext(c, signed);
const submittedId = '1'.repeat(64);
const record = () => ctx.store.run(ctx.scope, () => recordExecution(ctx, submittedId, 1));
await record();
commands = [];
await run();
assert.deepEqual(commands, ['status']);
assert.equal(readExecution(ctx).txId, submittedId, 'pending tx remains durably recorded');
assert.equal(c.execUncertain.signed, true);
networkStatus = 'rpc-error';
commands = [];
await run();
assert.deepEqual(commands, ['status']);
assert.equal(readExecution(ctx).txId, submittedId, 'failed status read retains the uncertain tx');
assert.equal(c.execUncertain.signed, true);
networkStatus = 'failed';
failureCommitment = 'confirmed';
commands = [];
await run();
assert.deepEqual(commands, ['status']);
assert.equal(readExecution(ctx).txId, submittedId, 'confirmed failure cannot unlock another dispatch');
assert.deepEqual(writes, []);
failureCommitment = 'finalized';
commands = [];
await run();
assert.deepEqual(commands, ['status']);
assert.equal(readExecution(ctx), null, 'only finalized failure releases this exact submission');
assert.deepEqual(writes, []);
signed.expiry = 1;
commands = [];
await run();
assert.deepEqual(commands, [], 'expiry without an execution record cannot authorize another send');
assert.equal(c.execUncertain.signed, true);
assert.deepEqual(writes, [], 'an expired signed proposal remains uncertain');
signed.expiry = 4000000000;
await record();
networkStatus = 'confirmed';
writeFails = true;
commands = [];
await run();
assert.deepEqual(commands, ['status']);
assert.equal(readExecution(ctx).txId, submittedId, 'confirmed tx ID survives failed status write');
assert.deepEqual(writes, []);
writeFails = false;
commands = [];
await run();
assert.deepEqual(commands, ['status']);
assert.equal(readExecution(ctx).txId, submittedId, 'a stale tab still needs the confirmed marker');
assert.equal(writes.length, 1);
assert.equal(writes[0].outcome, 'confirmed');
assert.equal(c.execUncertain.signed, true,
  'the controller keeps uncertainty until its session subscription observes the receipt');
globalThis.setTimeout = originalTimeout;
c.host.sdb.doc = previousDoc;
c.host.signedDoc = previousSignedDoc;
c.host.render = previousRender;
c.worker = previousWorker;
c.inited = previousInited;
globalThis.zigsPrivateSession = priorPrivate;
c.host.once = realOnce;
c.host.localSeats = realSeats;
c.sessions = sessions;
console.log('USDC candidate coordinator and approver remain closed');
process.exit(0);
