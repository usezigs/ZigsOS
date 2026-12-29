// ZIP 48 Revision 1 read-only fixture parser. No key derivation or issuance.
// Limited to Testnet examples and the 2-of-3 regtest harness.
function check(ok) {
  if (!ok) throw new Error("Unsupported or malformed Z48P fixture");
}

export function inspectExport(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length <= 65536);
  let offset = 0;
  function take(n) {
    check(offset + n <= bytes.length);
    offset += n;
    return bytes.subarray(offset - n, offset);
  }
  const byte = () => take(1)[0];
  function index() {
    let n = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
      const b = byte();
      n += (b & 127) * 2 ** shift;
      if (b < 128) {
        check((shift === 0 || b !== 0) && n < 2 ** 31);
        return n;
      }
    }
    check(false);
  }

  check(take(8).toString("hex") === "5a34385001000000");
  check(byte() === 1 && byte() === 0 && byte() === 1);
  const threshold = byte(), start = index(), count = index();
  check((count === 2 || count === 3) && threshold === count - 1);
  const origins = new Set(), keys = new Set(), lists = [];
  for (let seat = 0; seat < count; seat++) {
    const tag = byte();
    check(tag <= 1);
    if (tag === 1) {
      const fingerprint = take(32).toString("hex");
      check(index() === 48 && index() === 5 && index() === 1);
      const account = index();
      check(index() === 133273 && index() === 0 && index() === start && byte() === 1);
      const mode = byte();
      const origin = JSON.stringify([fingerprint, account, mode]);
      check(mode <= 1 && !origins.has(origin));
      origins.add(origin);
    }
    const length = index();
    check(length > 0 && length <= 2 ** 31 - start && 40 * length <= bytes.length - offset);
    const list = [];
    for (let i = 0; i < length; i++) {
      const key = take(40).toString("hex");
      check(!keys.has(key));
      keys.add(key);
      list.push(key);
    }
    lists.push(Object.freeze(list));
  }
  check(offset === bytes.length);
  return Object.freeze({
    threshold, start, disclosed: origins.size, lists: Object.freeze(lists),
    completeChildren: Math.min(...lists.map(list => list.length)),
  });
}
