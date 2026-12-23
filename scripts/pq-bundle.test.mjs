import test from "node:test";
import assert from "node:assert/strict";
import { encodeBundle, decodeBundle } from "./pq-bundle.mjs";
import { draftFee } from "./pq-fees.mjs";
import { enrollPolicy, planWitness } from "./pq-policy.mjs";
import vectors from "./pq-vectors.json" with { type: "json" };

const commitment = Buffer.from(vectors.synthetic.commitment, "hex");
const receipt = {
  legacyInputs: [], legacyOutputs: [], pqInputs: [],
  pqOutputs: [{ value: 100000n, commitment }],
};
const prevout = {
  hash: Buffer.alloc(32, 7), index: 1, sequence: 0xffffffff, script: Buffer.of(0x51),
};
const mixed = {
  legacyInputs: [{ ...prevout, index: 0 }],
  legacyOutputs: [{ value: 2n, script: Buffer.of(0x52) }],
  pqInputs: [{ ...prevout, script: Buffer.of(0x53) }],
  pqOutputs: receipt.pqOutputs, lockTime: 123,
};

test("ZIP 248 output-only receipt has no lock time or authorization entry", () => {
  const effect = Buffer.from("00000001a0860100000000000001" + vectors.synthetic.commitment, "hex");
  assert.deepEqual(encodeBundle(receipt), { effect });
  assert.deepEqual(decodeBundle({ effect }), receipt);
  assert.throws(() => decodeBundle({ effect, auth: Buffer.alloc(0) }));
  assert.throws(() => encodeBundle({ ...receipt, lockTime: 0 }));
  assert.throws(() => decodeBundle({ effect: Buffer.alloc(4) }));
});

test("mixed legacy and PQ payloads keep all four counts and match auth order", () => {
  const hash = "07".repeat(32);
  const effect = Buffer.from("01" + hash + "00000000ffffffff0102000000000000000152" +
    "01" + hash + "01000000ffffffff01a0860100000000000001" +
    vectors.synthetic.commitment + "7b000000", "hex");
  const auth = Buffer.from("0100015101000153", "hex");
  assert.deepEqual(encodeBundle(mixed), { effect, auth });
  assert.deepEqual(decodeBundle({ effect, auth }), mixed);
  for (const [field, bytes] of Object.entries({ effect, auth })) {
    for (let i = 0; i < bytes.length; i++) {
      assert.throws(() => decodeBundle({ effect, auth, [field]: bytes.subarray(0, i) }));
    }
    assert.throws(() => decodeBundle({ effect, auth, [field]: Buffer.concat([bytes, Buffer.of(0)]) }));
  }
});

test("actual 2-of-3 witness size changes only the authorization payload", () => {
  const keys = [1, 2, 3].map(n => Buffer.alloc(40, n).toString("hex"));
  const policy = enrollPolicy({ keys, network: "regtest" });
  const { inputScriptBytes } = planWitness(policy, keys.map((key, i) => i ? { key, bytes: 7812 } : null));
  const script = Buffer.alloc(inputScriptBytes); // Opaque size placeholder.
  const large = { ...mixed, pqInputs: [{ ...prevout, script }] };
  const wire = encodeBundle(large);
  assert.deepEqual(wire.effect, encodeBundle(mixed).effect);
  assert.equal(wire.auth.subarray(4, 9).toString("hex"), "0100fd913d");
  assert.deepEqual(decodeBundle(wire), large);
});

test("reconcile a decoded 2-of-3 payment with the prior deposit and draft fee", () => {
  const [deposit] = decodeBundle(encodeBundle(receipt)).pqOutputs;
  const keys = [3, 1, 2].map(n => Buffer.alloc(40, n).toString("hex"));
  const policy = enrollPolicy({ keys, network: "regtest" });
  assert.equal(policy.body, vectors.synthetic.body);
  const slots = keys.map((key, i) => i === 1 ? null : { key, bytes: 7812 });
  const script = Buffer.alloc(planWitness(policy, slots).inputScriptBytes);
  const payment = { value: 70000n, commitment: Buffer.alloc(32, 0xab) };
  const change = { value: 10000n, commitment: deposit.commitment };
  const wire = encodeBundle({
    legacyInputs: [], legacyOutputs: [], pqInputs: [{ ...prevout, index: 0, script }],
    pqOutputs: [payment, change], lockTime: 0,
  });
  const decoded = decodeBundle(wire);
  const quote = draftFee({
    legacyInputBytes: 0, legacyOutputBytes: 0, ironwoodActions: 0,
    pqScriptBytes: decoded.pqInputs.map(input => input.script.length),
    pqOutputs: decoded.pqOutputs.length,
  });
  // Exclude the four single-byte counts, two typed outputs and lock time.
  assert.equal(quote.pqBytes, BigInt(wire.effect.length + wire.auth.length - 4 - 84 - 4));
  assert.equal(quote.fee, 20000n);
  assert.deepEqual(decoded.pqOutputs, [payment, change]);
  const available = deposit.value - decoded.pqOutputs[0].value - quote.fee;
  assert.equal(available, decoded.pqOutputs[1].value);
  for (const delta of [-1n, 1n]) {
    const altered = { ...change, value: change.value + delta };
    const retry = decodeBundle(encodeBundle({ ...decoded, pqOutputs: [payment, altered] }));
    assert.notEqual(available, retry.pqOutputs[1].value);
  }
});

test("reject nonminimal sizes, unexpected sighash data, and invalid typed outputs", () => {
  const { effect, auth } = encodeBundle(mixed);
  for (const prefix of ["00", "0101", "020000", "0100fd0100", "0100fe01000000", "0100ff"]) {
    assert.throws(() => decodeBundle({ effect, auth: Buffer.concat([Buffer.from(prefix, "hex"), auth.subarray(3)]) }));
  }
  for (const prefix of ["fd0100", "fe01000000", "ff", "fd0104"]) {
    assert.throws(() => decodeBundle({ effect: Buffer.concat([Buffer.from(prefix, "hex"), effect.subarray(1)]), auth }));
  }
  for (const [offset, marker] of [[11, 0x80], [12, 1], [13, 2]]) {
    const bad = encodeBundle(receipt);
    bad.effect[offset] = marker;
    assert.throws(() => decodeBundle(bad));
  }
});

test("reject duplicate or null outpoints, overflow and missing lock time", () => {
  const invalid = [
    { pqInputs: mixed.legacyInputs },
    { pqInputs: [{ ...prevout, hash: Buffer.alloc(32), index: 0xffffffff }] },
    { pqInputs: [{ ...prevout, index: 2 ** 32 }] },
    { pqOutputs: [{ value: 2_100_000_000_000_000n, commitment }] },
    { lockTime: undefined },
  ];
  for (const patch of invalid) assert.throws(() => encodeBundle({ ...mixed, ...patch }));
});

test("do not silently discard unsupported fields or exceed the fixture budget", () => {
  assert.throws(() => encodeBundle({ ...mixed, variant: 1 }));
  assert.throws(() => encodeBundle({ ...mixed, pqOutputs: [{ ...receipt.pqOutputs[0], scheme: 2 }] }));
  assert.throws(() => encodeBundle({ ...mixed, pqInputs: [{ ...prevout, script: Buffer.alloc(2_000_000) }] }));
  const boundary = { ...mixed, pqInputs: [{ ...prevout, script: Buffer.alloc(65536) }] };
  assert.deepEqual(decodeBundle(encodeBundle(boundary)), boundary);
});
