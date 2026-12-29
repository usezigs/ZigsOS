import test from "node:test";
import assert from "node:assert/strict";
import { inspectExport } from "./pq-export.mjs";
import { enrollPolicy } from "./pq-policy.mjs";
import vectors from "./pq-vectors.json" with { type: "json" };

// ZIP 48 Revision 1 Testnet complete and partial policy examples.
const hex = s => Buffer.from(s, "hex");
const key = n => ("0" + n).repeat(40);
const header = "5a34385001000000010001";
const origin = (n, child, mode) =>
  "01" + ("0" + n).repeat(32) + "30050103999108000" + child + "010" + mode;
const first = origin(7, 0, 0) + "02" + key(3) + key(2);
const second = origin(6, 0, 1) + "01" + key(1);
const full = hex(header + "010002" + first + second);

test("ZIP 48 exports preserve uneven coverage and agree with ZIP 316", () => {
  for (const [bytes, disclosed] of [
    [full, 2],
    [hex(header + "010002" + first + "0001" + key(1)), 1],
    [hex(header + "0100020002" + key(3) + key(2) + "0001" + key(1)), 0],
  ]) {
    const policy = inspectExport(bytes);
    assert.equal(policy.disclosed, disclosed);
    assert.equal(policy.completeChildren, 1);
    assert.deepEqual(policy.lists, [[key(3), key(2)], [key(1)]]);
    const [a, b] = policy.lists.map(list => list[0]).sort();
    assert.equal("28" + a + "ba28" + b + "bc519c", vectors.zip316.body);
  }
  const partial = hex(header + "010902" + origin(8, 9, 0) + "01" + key(4) + "0001" + key(5));
  assert.equal(partial.length, 141);
  assert.equal(inspectExport(partial).start, 9);
});

test("independently constructed 2-of-3 export retains seat order", () => {
  const keys = [3, 1, 2].map(key);
  const bytes = hex(header + "020003" + keys.map(k => "0001" + k).join(""));
  const policy = inspectExport(bytes);
  const roster = policy.lists.map(list => list[0]);
  assert.deepEqual(roster, keys);
  assert.equal(enrollPolicy({network: "regtest", keys: roster}).body, vectors.synthetic.body);
});

test("reject truncation, ambiguous lengths, incorrect origins and duplicate keys", () => {
  for (let i = 0; i < full.length; i++) assert.throws(() => inspectExport(full.subarray(0, i)));
  for (const [i, value] of [[0, 0], [4, 2], [8, 0], [9, 1], [10, 0], [11, 3], [12, 1],
    [13, 4], [14, 2], [47, 49], [48, 4], [49, 2], [54, 1], [55, 1], [56, 0], [57, 2], [58, 0]]) {
    const bytes = Buffer.from(full);
    bytes[i] = value;
    assert.throws(() => inspectExport(bytes));
  }
  for (const malformed of [
    full.toString("hex") + "00",
    header + "01800002" + first + second,
    header + "01008200" + first + second,
    header + "01ffffffff0f02" + first + second,
    header + "010002" + first + origin(7, 0, 0) + "01" + key(1),
    header + "010002" + first + "0001" + key(2),
  ]) assert.throws(() => inspectExport(hex(malformed)));
});
