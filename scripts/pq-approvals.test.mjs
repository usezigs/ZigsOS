// Synthetic, regtest-only ZIP 273 fixtures. No signing material.
import assert from "node:assert/strict";
import test from "node:test";
import vectors from "./pq-vectors.json" with { type: "json" };
import {
  backupPolicy, compareEnrollment, enrollPolicy, planWitness, restorePolicy,
} from "./pq-policy.mjs";

const key = marker => Buffer.alloc(40, marker).toString("hex");
const keys = [1, 2, 3].map(key);
const network = "regtest";
const policy = enrollPolicy({ network, keys });
const backup = backupPolicy(policy);
const [a, b, c] = keys.map(key => ({ key, bytes: 7812 }));
const alternate = enrollPolicy({ network, keys: [keys[0], keys[1], key(4)] });

test("all three devices must agree on the exact policy and key order", () => {
  const reports = keys.map(key => ({
    key, backup: backupPolicy(enrollPolicy({ network, keys: [...keys] })),
  }));
  assert.deepEqual(compareEnrollment(policy, reports), policy);
  assert.throws(() => compareEnrollment(policy, reports.slice(1)));
  assert.throws(() => compareEnrollment(policy, reports.toReversed()));
  for (let i = 0; i < 3; i++) {
    assert.throws(() => compareEnrollment(policy, reports.with(i, reports[(i + 1) % 3])));
    assert.throws(() => compareEnrollment(policy,
      reports.with(i, { key: keys[i], backup: backupPolicy(alternate) })));
  }
});

test("enrollment rejects invalid rosters, arbitrary fields and live networks", () => {
  for (const value of ["testnet", "mainnet", "Regtest", null]) {
    assert.throws(() => enrollPolicy({ network: value, keys }));
  }
  for (const value of [keys.slice(1), keys.concat(key(4)), keys.with(1, key(1)),
    keys.with(0, "ab"), keys.with(0, "AA".repeat(40)), keys.with(1, null), Array(3)]) {
    assert.throws(() => enrollPolicy({ network, keys: value }));
  }
  assert.throws(() => enrollPolicy({ network, keys, notes: "extra" }));
  const copy = [...keys];
  const local = enrollPolicy({ network, keys: copy });
  copy.reverse();
  assert.throws(() => local.keys.reverse());
  assert.equal(backupPolicy(local), backup);
});

test("rebuild the 128-byte 2-of-3 spending body on a fresh device", () => {
  const expected = "28" + key(1) + "ba28" + key(2) + "bc28" + key(3) + "bc529c";
  assert.equal(policy.body, expected);
  assert.equal(policy.body, vectors.synthetic.body);
  const restored = restorePolicy(backup, enrollPolicy({ network, keys: [1, 2, 3].map(key) }));
  assert.deepEqual(restored, policy);
  assert.notEqual(restored.keys, policy.keys);
  assert.throws(() => { restored.body = ""; });
  assert.throws(() => restorePolicy(backup, undefined));
  assert.throws(() => restorePolicy(backupPolicy(alternate), policy));
  assert.throws(() => restorePolicy(
    backupPolicy(enrollPolicy({ network, keys: keys.toReversed() })), policy));
});

test("reject malformed, ambiguous, cross-network and downgraded policy backups", () => {
  for (const change of [
    { version: 2 }, { network: "mainnet" }, { scheme: 0 }, { format: 1 }, { threshold: 1 },
    { keys: keys.toReversed() }, { keys: [key(1), key(1), key(3)] }, { body: undefined },
    { body: policy.body.slice(2) }, { body: policy.body + "00" }, { extra: null },
  ]) assert.throws(() => restorePolicy(JSON.stringify({ ...policy, ...change }), policy));
  for (const value of [backup.slice(1), " ".repeat(1025), null, "null", backup + " ",
    '{"version":1,' + backup.slice(1)]) {
    assert.throws(() => restorePolicy(value, policy));
  }
  for (let i = 0; i < 128; i++) {
    const bytes = Buffer.from(policy.body, "hex");
    bytes[i] ^= 1;
    const damaged = { ...policy, body: bytes.toString("hex") };
    assert.throws(() => backupPolicy(damaged));
    assert.throws(() => planWitness(damaged, [a, b, null]));
  }
});

test("every restored 2-of-3 choice preserves reverse order and one missing device", () => {
  for (const [slots, witness] of [
    [[a, b, null], [null, b.key, a.key]],
    [[a, null, c], [c.key, null, a.key]],
    [[null, b, c], [c.key, b.key, null]],
  ]) {
    const local = restorePolicy(backup, policy);
    assert.deepEqual(planWitness(local, slots), {
      witness, bodyBytes: 128, inputScriptBytes: 15761,
    });
  }
});

test("reject malformed slot assignments, rotated keys and incorrect counts", () => {
  for (const slots of [
    [a, b], [a, null, null], [a, b, c], [a, a, null], [b, a, null], [a, b, undefined],
    [a, { ...b, bytes: 0 }, null], [a, { ...b, bytes: 7811 }, null],
    [a, { ...b, bytes: 7813 }, null], [a, b, ,], [a, { ...b, extra: true }, null],
    [a, null, { key: key(4), bytes: 7812 }],
  ]) assert.throws(() => planWitness(policy, slots));
});

test("every enrollment permutation preserves cosigner order and reverse script slots", () => {
  // Common prefix and high bytes exercise byte order beyond the first octet.
  const sorted = [0x00, 0x80, 0xff].map(n => "44".repeat(39) + n.toString(16).padStart(2, "0"));
  const body = "28" + sorted[0] + "ba28" + sorted[1] + "bc28" + sorted[2] + "bc529c";
  const records = new Set();
  for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    const roster = order.map(i => sorted[i]);
    const local = enrollPolicy({ network, keys: roster });
    const serialized = backupPolicy(local);
    records.add(serialized);
    assert.equal(local.body, body);
    assert.deepEqual(restorePolicy(serialized, local).keys, roster);
    for (const absent of roster) {
      const slots = roster.map(key => key === absent ? null : { key, bytes: 7812 });
      const expected = sorted.toReversed().map(key => key === absent ? null : key);
      assert.deepEqual(planWitness(local, slots).witness, expected);
    }
  }
  assert.equal(records.size, 6);
});
