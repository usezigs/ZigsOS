// Offline state-model test only. Nothing here signs, serializes or sends a transaction.
import assert from "node:assert/strict";
import test from "node:test";
import { draftFee } from "./pq-fees.mjs";
import vectors from "./pq-vectors.json" with { type: "json" };
import { backupPolicy, compareEnrollment, enrollPolicy, planWitness, restorePolicy } from "./pq-policy.mjs";

const network = "regtest";
// Enrollment deliberately differs from the ascending script order.
const keys = ["03", "01", "02"].map(marker => marker.repeat(40));
const expected = enrollPolicy({ network, keys });
const reports = keys.map(key => ({ key, backup: backupPolicy(enrollPolicy({ network, keys })) }));
const policy = compareEnrollment(expected, reports);
const backup = backupPolicy(policy);
const device = () => restorePolicy(backup, policy);
const value = 100_000n;
const amount = 65_000n;
const estimatedScriptBytes = 15761;
const paymentFee = size => draftFee({
  legacyInputBytes: 0, legacyOutputBytes: 0, ironwoodActions: 0,
  pqScriptBytes: [size], pqOutputs: 2,
}).fee;
const fee = paymentFee(estimatedScriptBytes);
const genesis = "synthetic-root";

// Only the synthetic policy whose commitment is verified by the Rust test.
function commitment(local) {
  assert.equal(local.body, vectors.synthetic.body);
  return vectors.synthetic.commitment;
}

// Draft ZIP 273 output only. No transaction envelope or authorization.
function outputTo(owner, units) {
  assert.match(owner, /^[a-f0-9]{64}$/);
  const bytes = Buffer.alloc(42);
  bytes.writeBigInt64LE(units);
  bytes[9] = 1;
  bytes.write(owner, 10, "hex");
  return bytes;
}

function scan(local, blocks) {
  let tip = genesis;
  const seen = new Set([tip]);
  const coins = new Map();
  for (const block of blocks) {
    assert.equal(block.network, local.network);
    assert.equal(block.parent, tip);
    assert.ok(!seen.has(block.id));
    seen.add(block.id);
    tip = block.id;
    for (const spent of block.spends) assert.ok(coins.delete(spent), "missing input");
    for (const [index, bytes] of block.outputs.entries()) {
      assert.ok(bytes instanceof Uint8Array && bytes.length === 42);
      const output = Buffer.from(bytes);
      assert.equal(output[8], local.format);
      assert.equal(output[9], local.scheme);
      const units = output.readBigInt64LE();
      assert.ok(units >= 0n && units <= 2_100_000_000_000_000n);
      if (output.toString("hex", 10) !== commitment(local) || units === 0n) continue;
      coins.set(block.id + ":" + index, units);
    }
  }
  return { tip, coins, height: blocks.length };
}

const output = (local, units) => outputTo(commitment(local), units);

function deposit(local, consent) {
  assert.equal(consent, true, "public disclosure required");
  return { network, parent: genesis, id: "deposit", outputs: [output(local, value)], spends: [] };
}

const proposal = () => ({
  network, version: 7, variant: 0, format: 0, scheme: 1, body: policy.body,
  input: "deposit:0", inputValue: value, tip: "deposit", expiry: 4,
  recipient: "aa".repeat(32), amount, fee, change: value - amount - fee,
  changeOwner: policy.body,
});

// Each fixture device checks a fresh chain view and its own expected payment.
// Exact object equality stands in for comparison of reviewed fields only.
function review(local, blocks, request) {
  // The sorted script alone cannot identify the original seat assignment.
  assert.equal(backupPolicy(local), backup, "unexpected enrollment");
  const view = scan(local, blocks);
  assert.equal(request.tip, view.tip);
  assert.ok(request.expiry > view.height);
  assert.equal(request.inputValue, view.coins.get(request.input));
  assert.equal(request.body, local.body);
  assert.equal(request.changeOwner, local.body);
  assert.ok(request.change > 0n);
  assert.equal(request.fee, paymentFee(estimatedScriptBytes));
  assert.equal(request.inputValue, request.amount + request.fee + request.change);
  assert.deepEqual(request, proposal());
}

function rehearsal() {
  let blocks = [];
  let round = 0;
  let approvals = new Map();
  const view = () => scan(device(), blocks);
  const invalidate = () => {
    round++;
    approvals = new Map();
  };
  function replace(next) {
    const candidate = structuredClone(next);
    scan(device(), candidate); // Never apply half of a malformed replacement.
    blocks = candidate;
    invalidate();
  }
  function approve(local, seat, request, expectedRound) {
    assert.equal(expectedRound, round);
    assert.ok(Number.isInteger(seat) && seat >= 0 && seat < local.keys.length);
    review(local, blocks, request);
    assert.ok(approvals.size < policy.threshold, "approval slots already filled");
    assert.ok(!approvals.has(seat), "duplicate seat");
    approvals.set(seat, { key: local.keys[seat], bytes: 7812 });
  }
  function settle(request) {
    review(device(), blocks, request);
    assert.equal(approvals.size, policy.threshold);
    const plan = planWitness(policy, keys.map((_, i) => approvals.get(i) ?? null));
    assert.equal(plan.inputScriptBytes, estimatedScriptBytes);
    assert.equal(request.fee, paymentFee(plan.inputScriptBytes));
    const change = output(device(), request.change);
    replace([...blocks, {
      network, parent: request.tip, id: "payment", spends: [request.input],
      outputs: [outputTo(request.recipient, request.amount), change],
    }]);
    return plan;
  }
  return { view, replace, approve, settle, invalidate, round: () => round };
}

test("all signer pairs can rehearse receipt, spend, change and fresh-device rescan", () => {
  for (const [a, b] of [[0, 1], [1, 2], [0, 2]]) {
    const r = rehearsal();
    const first = deposit(device(), true);
    r.replace([first]);
    assert.deepEqual([...r.view().coins], [["deposit:0", value]]);
    const request = proposal();
    for (const seat of [a, b]) r.approve(device(), seat, request, r.round());
    const plan = r.settle(request);
    assert.equal(request.fee, 20_000n);
    assert.equal(request.change, 15_000n);
    const expectedSlots = [0, 2, 1].map(i => i === a || i === b ? keys[i] : null);
    assert.deepEqual(plan.witness, expectedSlots);
    assert.deepEqual([...r.view().coins], [["payment:1", value - amount - fee]]);
    assert.throws(() => r.settle(request));
    r.replace([first]);
    assert.deepEqual([...r.view().coins], [["deposit:0", value]]);
    assert.throws(() => r.settle(request));
    r.replace([]);
    assert.equal(r.view().coins.size, 0);
    assert.throws(() => r.approve(device(), a, request, r.round()));
  }
});

test("reject route substitutions, unbalanced amounts, and changes after approval", () => {
  const r = rehearsal();
  r.replace([deposit(device(), true)]);
  const request = proposal();
  r.approve(device(), 0, request, r.round());
  assert.throws(() => r.approve(device(), 0, request, r.round()));
  assert.throws(() => r.settle(request));
  r.approve(device(), 1, request, r.round());
  assert.throws(() => r.approve(device(), 2, request, r.round()));
  for (const patch of [
    { network: "mainnet" }, { version: 6 }, { variant: 1 }, { scheme: 2 },
    { format: 1 }, { body: "different" }, { changeOwner: "other" },
    { input: "deposit:1" }, { tip: genesis }, { recipient: "other" }, { expiry: 1 },
    { amount: amount + 1n }, { fee: fee + 1n, change: request.change - 1n },
    { amount: value - fee, change: 0n }, { amount: value - fee + 1n, change: -1n },
    { inputValue: value + 1n, change: request.change + 1n },
  ]) assert.throws(() => r.settle({ ...request, ...patch }));
  assert.deepEqual([...r.view().coins], [["deposit:0", value]]);
});

test("cancel and reorg discard partial approvals and reject late contributors", () => {
  const r = rehearsal();
  const first = deposit(device(), true);
  r.replace([first]);
  for (const reset of [r.invalidate, () => { r.replace([]); r.replace([first]); }]) {
    const old = r.round();
    r.approve(device(), 0, proposal(), old);
    reset();
    assert.throws(() => r.approve(device(), 1, proposal(), old));
    r.approve(device(), 1, proposal(), r.round());
    assert.throws(() => r.settle(proposal()));
    r.invalidate();
  }
});

test("failed restores, malformed blocks and unsupported outputs never credit funds", () => {
  assert.throws(() => restorePolicy(backup.slice(1), policy));
  const rotated = enrollPolicy({ network, keys: [...keys].reverse() });
  const changed = reports.map((r, i) => i === 1 ? { ...r, backup: backupPolicy(rotated) } : r);
  assert.throws(() => compareEnrollment(expected, changed));
  assert.throws(() => restorePolicy(backup, rotated));
  assert.throws(() => deposit(device(), false));
  const r = rehearsal();
  const block = deposit(device(), true);
  r.replace([block]);
  // Reversing three keys preserves both the entire body and the middle seat.
  assert.equal(rotated.keys[1], policy.keys[1]);
  assert.equal(rotated.body, policy.body);
  assert.throws(() => r.approve(rotated, 1, proposal(), r.round()), /unexpected enrollment/);
  r.approve(device(), 1, proposal(), r.round());
  for (const patch of [
    { network: "testnet" }, { parent: "disconnected" }, { id: genesis },
    { spends: ["unknown:0"] },
    ...[Buffer.alloc(41), Buffer.alloc(43), output(policy, -1n),
      output(policy, 2_100_000_000_000_001n), output(policy, value).fill(1, 8, 9),
      output(policy, value).fill(2, 9, 10)].map(bytes => ({ outputs: [bytes] })),
  ]) assert.throws(() => r.replace([{ ...block, ...patch }]));
  assert.deepEqual([...r.view().coins], [["deposit:0", value]]);
  assert.equal(block.outputs[0].toString("hex"), "a0860100000000000001" + vectors.synthetic.commitment);
  r.replace([{ ...block, outputs: [outputTo(proposal().recipient, value), output(policy, 0n)] }]);
  assert.equal(r.view().coins.size, 0);
});
