// Offline fixture codec for ZIP 248 type 0 variant 0 payloads only.
// Scripts and prevout hashes are opaque wire bytes. No validation of ownership.
const maxMoney = 2_100_000_000_000_000n;
const maxBytes = 2_000_000;

function check(ok) {
  if (!ok) throw new Error("Unsupported transparent bundle fixture");
}

function fields(record, allowed) {
  check(Object.getPrototypeOf(record) === Object.prototype &&
    Reflect.ownKeys(record).every(name => allowed.includes(name)));
}

function uint(n, width = 4) {
  check(Number.isSafeInteger(n) && n >= 0 && n < 2 ** (8 * width));
  const b = Buffer.alloc(width);
  b.writeUIntLE(n, 0, width);
  return b;
}

function compact(n) {
  if (n < 253) return uint(n, 1);
  if (n <= 65535) return Buffer.concat([Buffer.of(253), uint(n, 2)]);
  return Buffer.concat([Buffer.of(254), uint(n)]);
}

function reader(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length <= maxBytes);
  let offset = 0;
  function take(n) {
    check(n <= bytes.length - offset);
    offset += n;
    return Buffer.from(bytes.subarray(offset - n, offset));
  }
  function size() {
    const tag = take(1)[0];
    if (tag < 253) return tag;
    check(tag !== 255);
    const n = tag === 253 ? take(2).readUInt16LE() : take(4).readUInt32LE();
    check(n >= (tag === 253 ? 253 : 65536));
    return n;
  }
  function list(read) {
    const count = size();
    check(count <= 1024);
    return Array.from({ length: count }, () => read());
  }
  return { take, list, script: () => take(size()), done: () => check(offset === bytes.length) };
}

export function decodeBundle(payloads) {
  fields(payloads, ["effect", "auth"]);
  const { effect, auth } = payloads;
  const r = reader(effect);
  const spent = new Set();
  function input() {
    const hash = r.take(32);
    const index = r.take(4).readUInt32LE();
    const sequence = r.take(4).readUInt32LE();
    const key = hash.toString("hex") + ":" + index;
    check(index !== 0xffffffff || !hash.equals(Buffer.alloc(32)));
    check(!spent.has(key));
    spent.add(key);
    return { hash, index, sequence };
  }
  let total = 0n;
  function amount() {
    const n = r.take(8).readBigInt64LE();
    total += n;
    check(n >= 0n && total <= maxMoney);
    return n;
  }
  const legacyInputs = r.list(input);
  const legacyOutputs = r.list(() => ({ value: amount(), script: r.script() }));
  const pqInputs = r.list(input);
  const pqOutputs = r.list(() => {
    const value = amount();
    check(r.take(2).equals(Buffer.of(0, 1)));
    return { value, commitment: r.take(32) };
  });
  const result = { legacyInputs, legacyOutputs, pqInputs, pqOutputs };
  check(spent.size + legacyOutputs.length + pqOutputs.length > 0);
  if (spent.size) {
    result.lockTime = r.take(4).readUInt32LE();
    const a = reader(auth);
    check(auth.length + effect.length <= maxBytes);
    for (const entry of [...legacyInputs, ...pqInputs]) {
      check(a.take(2).equals(Buffer.of(1, 0))); // One variant byte, no associated data.
      entry.script = a.script();
    }
    a.done();
  } else check(auth === undefined);
  r.done();
  return result;
}

export function encodeBundle(bundle) {
  fields(bundle, ["legacyInputs", "legacyOutputs", "pqInputs", "pqOutputs", "lockTime"]);
  const { legacyInputs, legacyOutputs, pqInputs, pqOutputs, lockTime } = bundle;
  const effect = [], auth = [];
  let length = 0;
  function append(parts, bytes, width) {
    check(Buffer.isBuffer(bytes) && (width === undefined || bytes.length === width));
    length += bytes.length;
    check(length <= maxBytes);
    parts.push(bytes);
  }
  function script(parts, bytes) {
    check(Buffer.isBuffer(bytes));
    append(parts, compact(bytes.length));
    append(parts, bytes);
  }
  function list(entries, write) {
    check(Array.isArray(entries) && entries.length <= 1024);
    append(effect, compact(entries.length));
    for (const entry of entries) write(entry);
  }
  function input(entry) {
    fields(entry, ["hash", "index", "sequence", "script"]);
    append(effect, entry.hash, 32);
    append(effect, uint(entry.index));
    append(effect, uint(entry.sequence));
    append(auth, Buffer.of(1, 0));
    script(auth, entry.script);
  }
  function amount(value) {
    check(typeof value === "bigint" && value >= 0n && value <= maxMoney);
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(value);
    append(effect, b);
  }
  list(legacyInputs, input);
  list(legacyOutputs, entry => {
    fields(entry, ["value", "script"]);
    amount(entry.value);
    script(effect, entry.script);
  });
  list(pqInputs, input);
  list(pqOutputs, entry => {
    fields(entry, ["value", "commitment"]);
    amount(entry.value);
    append(effect, Buffer.of(0, 1));
    append(effect, entry.commitment, 32);
  });
  if (auth.length) append(effect, uint(lockTime));
  else check(lockTime === undefined);
  const payloads = { effect: Buffer.concat(effect) };
  if (auth.length) payloads.auth = Buffer.concat(auth);
  decodeBundle(payloads); // Share duplicate input and aggregate amount checks.
  return payloads;
}
