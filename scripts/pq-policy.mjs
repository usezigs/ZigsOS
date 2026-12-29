// Offline draft ZIP 273 regtest fixture. Accept only synthetic public data.
// The policy record neither authenticates a device nor recovers a signing secret.
const signatureBytes = 7812;
const keyBytes = 40;
const threshold = 2;
const seats = 3;
const fields = ["version", "network", "threshold", "format", "scheme", "keys", "body"];

function requireShape(ok, reason) {
  if (!ok) throw new Error(reason);
}

function record(value, names) {
  requireShape(value && Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === names.length &&
    names.every(name => Object.hasOwn(Object.getOwnPropertyDescriptor(value, name) ?? {}, "value")),
  "Malformed synthetic policy record");
}

function triple(array) {
  requireShape(Array.isArray(array) && array.length === seats &&
    Reflect.ownKeys(array).length === seats + 1 &&
    [0, 1, 2].every(i => Object.hasOwn(Object.getOwnPropertyDescriptor(array, i) ?? {}, "value")),
  "Expected three explicit slots");
}

// ZIP 48 revision 1 sorts keys at a single receiver child by unsigned bytes.
// Fixed-width canonical lowercase hex has the same order. Return the enrollment
// indices so neither the stored roster nor approvals are reordered in place.
function bodyOrder(roster) {
  return [0, 1, 2].sort((a, b) => a === b ? 0 : roster[a] < roster[b] ? -1 : 1);
}

// The enrollment order stays part of the policy even when bodies coincide.
export function enrollPolicy(input) {
  record(input, ["network", "keys"]);
  const { network, keys } = input;
  requireShape(network === "regtest", "Only synthetic regtest policies are supported");
  triple(keys);
  const roster = Object.freeze([keys[0], keys[1], keys[2]]);
  requireShape(roster.every(key => typeof key === "string" && /^[0-9a-f]{80}$/.test(key)),
    "Expected canonical 40-byte public keys");
  requireShape(new Set(roster).size === seats, "Duplicate seat key");
  const parts = bodyOrder(roster).map((seat, index) => Buffer.concat([
    Buffer.of(keyBytes), Buffer.from(roster[seat], "hex"), Buffer.of(index === 0 ? 0xba : 0xbc),
  ]));
  const body = Buffer.concat([...parts, Buffer.of(0x52, 0x9c)]).toString("hex");
  return Object.freeze({ version: 1, network, threshold, format: 0, scheme: 1, keys: roster, body });
}

function checked(policy) {
  record(policy, fields);
  const expected = enrollPolicy({ network: policy.network, keys: policy.keys });
  for (const field of fields) {
    if (field !== "keys") requireShape(policy[field] === expected[field], "Policy mismatch");
  }
  return expected;
}

export function backupPolicy(policy) {
  return JSON.stringify(checked(policy));
}

// The anchor comes from a separately trusted enrollment record. A self-consistent
// substituted script and roster must fail just as a corrupted backup does.
export function restorePolicy(serialized, expectedPolicy) {
  requireShape(typeof serialized === "string" && serialized.length <= 1024, "Invalid backup size");
  let value;
  try {
    value = JSON.parse(serialized);
  } catch {
    throw new Error("Unreadable policy backup");
  }
  const restored = checked(value);
  requireShape(serialized === JSON.stringify(restored), "Noncanonical backup");
  requireShape(backupPolicy(expectedPolicy) === serialized, "Different enrolled policy");
  return restored;
}

// Each device reconstructs the policy locally. Compare every seat before
// simulating a deposit, even though only two seats are needed for a spend.
export function compareEnrollment(policy, reports) {
  const local = checked(policy);
  triple(reports);
  for (let i = 0; i < seats; i++) {
    const report = reports[i];
    record(report, ["key", "backup"]);
    requireShape(report.key === local.keys[i], "Unexpected seat report");
    restorePolicy(report.backup, local);
  }
  return local;
}

// Model already verified slot assignments only. Sizes and key labels are never
// evidence of verification. No signatures, digests, or spend bytes are returned.
export function planWitness(policy, slots) {
  const local = checked(policy);
  triple(slots);
  // The caller supplies slots by enrollment seat. The stack uses reverse body order.
  const witness = [];
  let checks = 0;
  for (const i of bodyOrder(local.keys)) {
    const slot = slots[i];
    if (slot !== null) {
      record(slot, ["key", "bytes"]);
      requireShape(slot.key === local.keys[i] && slot.bytes === signatureBytes,
        "Invalid witness slot");
      checks++;
    }
    witness.unshift(slot?.key ?? null);
  }
  requireShape(checks === threshold, "Expected exactly two selected signers");
  const bodyBytes = local.body.length / 2;
  // Each nonempty slot uses PUSHDATA2, the body uses PUSHDATA1.
  const inputScriptBytes = checks * (3 + signatureBytes) + seats - checks + 2 + bodyBytes;
  requireShape(inputScriptBytes <= 174080 &&
    checks <= Math.min(20, Math.floor(inputScriptBytes / signatureBytes)), "Exceeds draft limits");
  return Object.freeze({ witness: Object.freeze(witness), bodyBytes, inputScriptBytes });
}
