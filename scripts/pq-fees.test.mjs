import assert from "node:assert/strict";
import test from "node:test";
import { draftFee, pqInputBytes } from "./pq-fees.mjs";
import { enrollPolicy, planWitness } from "./pq-policy.mjs";

const estimate = changes => draftFee({
  legacyInputBytes: 0, legacyOutputBytes: 0, pqScriptBytes: [], pqOutputs: 0,
  ironwoodActions: 0, ...changes,
});

test("ZIP 317 mixed inputs round once after weighting", () => {
  for (const extra of [0, 1]) {
    const result = estimate({ legacyInputBytes: 179, pqScriptBytes: [1460 + extra] });
    assert.equal(result.pqBytes, 1505n + BigInt(extra));
    assert.equal(result.inputs, 3n + BigInt(extra));
  }
});

test("ZIP 273 lengths include CompactSize boundaries and the full undiscounted input", () => {
  for (const [size, prefix] of [[1, 1], [252, 1], [253, 3], [65535, 3], [65536, 5], [174080, 5]]) {
    assert.equal(pqInputBytes(size), BigInt(42 + prefix + size));
  }
  for (const size of [-1, 0, 174081, "42", 1.5, NaN]) assert.throws(() => pqInputBytes(size));
});

test("all 2-of-3 signer pairs have the same size and conventional fee", () => {
  const keys = [3, 1, 2].map(n => Buffer.alloc(40, n).toString("hex"));
  const policy = enrollPolicy({ network: "regtest", keys });
  for (const skipped of [0, 1, 2]) {
    const slots = keys.map((key, i) => i === skipped ? null : { key, bytes: 7812 });
    const size = planWitness(policy, slots).inputScriptBytes;
    assert.deepEqual(estimate({ pqScriptBytes: [size], pqOutputs: 2 }), {
      pqBytes: 15806n, inputs: 20n, outputs: 3n, actions: 20n, fee: 20000n,
    });
  }
});

test("output dominance, Ironwood actions and grace floor apply in order", () => {
  assert.equal(estimate({ legacyInputBytes: 160 }).fee, 2000n);
  assert.equal(estimate({ legacyInputBytes: 161 }).inputs, 2n);
  assert.equal(estimate({ pqOutputs: 1, legacyOutputBytes: 26 }).outputs, 2n);
  assert.equal(estimate({ pqOutputs: 1, legacyOutputBytes: 27, ironwoodActions: 2 }).fee, 5000n);
  assert.equal(estimate({ ironwoodActions: 1 }).fee, 2000n);
});

test("missing, unsafe or unsupported contributions cannot silently lower fees", () => {
  for (const changes of [{}, { pqOutputs: -1 }, { legacyInputBytes: Number.MAX_SAFE_INTEGER + 1 },
    { pqScriptBytes: Array(1) }, { pqOutputs: 2, extraPool: 1 }, { ironwoodActions: null }]) {
    assert.throws(() => estimate(changes));
  }
  assert.throws(() => draftFee({ pqOutputs: 2 }));
});
