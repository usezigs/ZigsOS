// Offline design oracle only. No imports from the wallet, no addresses or signing material.
// Input is the data-item list after ZIP 316 decoding, network and metadata checks.
// "tu" denotes the transparent-enabled R2 family on the verified network.
import assert from "node:assert/strict";
import { test } from "node:test";

const ORCHARD = 3;
const PQ = 4;
const BONSAI = 1;

function inspect({ family, items }) {
  if (family !== "tu") throw Error("wrong address family");
  const byType = new Map();
  for (const [type, data] of items) {
    if (byType.has(type)) throw Error("duplicate receiver");
    if (type === 0 || type === 1 || type === 2) throw Error("forbidden combination");
    byType.set(type, data);
  }
  const bytes = byType.get(PQ);
  if (!(bytes instanceof Uint8Array) || bytes.length !== 33) throw Error("bad PQ data");
  // Unknown data receivers are ignored for consumption. Unknown schemes stay intact.
  return { orchard: byType.has(ORCHARD), pq: Buffer.from(bytes) };
}

function route(address, policy = {}) {
  const { orchard, pq } = inspect(address);
  if (orchard && policy.ironwood === true) return "ironwood";
  if (policy.pqActive === true && policy.v7 === true && pq[0] === BONSAI &&
      policy.publicConsent === true) return "public-pq";
  return "unavailable";
}

// Conservative initial issuance profile for ZIP 333 single-key accounts only.
// All evidence is per network, account and receiver. Missing evidence blocks issuance.
function mayIssue(evidence) {
  const e = evidence;
  if (e.active !== true || e.recoveryVerified !== true || e.externalIndex !== 0) return false;
  if (e.alreadyIssued !== false && !(e.alreadyIssued === true && e.reuseConsent === true)) {
    return false;
  }
  return e.pairOrchard === false || (e.pairOrchard === true && e.orchardIndex === 0 &&
    e.shownElsewhere === false && e.paidBeforeActivation === false);
}

const receiver = [PQ, Buffer.concat([Buffer.of(BONSAI), Buffer.alloc(32, 0x5a)])];
const orchard = [ORCHARD, Buffer.alloc(43)]; // Shape only, no point or key validation.
const tu = (...items) => ({ family: "tu", items });
const enabled = { pqActive: true, v7: true, publicConsent: true };

test("ZIP 273 decoded PQ item retains the scheme and the entire commitment", () => {
  const { pq } = inspect(tu(receiver));
  assert.equal(pq.toString("hex"), "01" + "5a".repeat(32));
  const unknown = [PQ, Buffer.alloc(33, 0xff)];
  assert.deepEqual(inspect(tu(unknown)).pq, unknown[1]);
  assert.equal(route(tu(unknown), enabled), "unavailable");
  assert.equal(route(tu(orchard, unknown), { ironwood: true }), "ironwood");
});

test("reject forbidden families, receiver mixes, duplicate and malformed items", () => {
  for (const family of ["u", "zu", undefined]) {
    assert.throws(() => inspect({ family, items: [receiver] }), /family/);
  }
  for (const kind of [0, 1, 2]) {
    assert.throws(() => inspect(tu([kind, Buffer.alloc(20)], receiver)), /combination/);
  }
  for (const n of [0, 1, 32, 34, 66]) {
    assert.throws(() => inspect(tu([PQ, Buffer.alloc(n)])), /bad PQ/);
  }
  assert.throws(() => inspect(tu(receiver, receiver)), /duplicate/);
  assert.throws(() => inspect(tu(orchard, orchard, receiver)), /duplicate/);
  assert.throws(() => inspect(tu(orchard)), /bad PQ/);
});

test("prefer Ironwood and never silently downgrade to a transparent payment", () => {
  const both = tu(orchard, receiver);
  assert.equal(route(both, { ...enabled, ironwood: true }), "ironwood");
  assert.equal(route(tu(receiver, [5, Buffer.alloc(8)]), enabled), "public-pq");
  for (const flag of Object.keys(enabled)) {
    assert.equal(route(both, { ...enabled, [flag]: false }), "unavailable");
  }
  assert.equal(route(tu(receiver)), "unavailable");
});

test("ZIP 333 initial issuance requires proven history and consent on reuse", () => {
  const fresh = { active: true, recoveryVerified: true, externalIndex: 0,
    alreadyIssued: false, pairOrchard: false };
  assert.ok(mayIssue(fresh));
  for (const key of Object.keys(fresh)) assert.ok(!mayIssue({ ...fresh, [key]: undefined }));
  assert.ok(!mayIssue({ ...fresh, externalIndex: 1 }));
  assert.ok(!mayIssue({ ...fresh, alreadyIssued: true }));
  assert.ok(mayIssue({ ...fresh, alreadyIssued: true, reuseConsent: true }));
  const both = { ...fresh, pairOrchard: true, orchardIndex: 0,
    shownElsewhere: false, paidBeforeActivation: false };
  assert.ok(mayIssue(both));
  assert.ok(!mayIssue({ ...both, orchardIndex: 1 }));
  assert.ok(!mayIssue({ ...both, shownElsewhere: true }));
  assert.ok(!mayIssue({ ...both, paidBeforeActivation: true }));
  assert.ok(!mayIssue({ ...both, shownElsewhere: undefined }));
});
