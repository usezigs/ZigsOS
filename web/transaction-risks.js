// Read-only instruction explanations. The exact-message WASM checker remains authoritative.
import { decodeSiteBase58, decodeSiteBase64 } from "./site-codec.js";

const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
const key = text => hex(decodeSiteBase58(text));
const SYSTEM = key("11111111111111111111111111111111");
const TOKEN = key("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN_2022 = key("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const ATA = key("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

function instructions(bytes) {
  if (!bytes || bytes.length > 4096) throw new Error();
  let at = 0;
  const take = count => {
    if (!Number.isInteger(count) || count < 0 || at + count > bytes.length) throw new Error();
    const out = bytes.subarray(at, at + count); at += count; return out;
  };
  const byte = () => take(1)[0];
  const short = () => {
    let n = 0;
    for (let i = 0; i < 3; i++) {
      const b = byte(); n |= (b & 127) << (i * 7);
      if (!(b & 128)) { if (i && b === 0 || n > 65535) throw new Error(); return n; }
    } throw new Error();
  };
  const bounded = n => { if (n > 64) throw new Error(); return n; };
  let keys, heads, ixs, signatures, version;
  if (bytes[0] === 0x81) {
    version = 1; byte(); signatures = byte(); take(2);
    const config = take(4), mask = new DataView(config.buffer, config.byteOffset, 4).getUint32(0, true);
    if (mask & ~31 || (mask & 3) !== 0 && (mask & 3) !== 3) throw new Error();
    take(32);
    const count = bounded(byte()), size = bounded(byte());
    keys = Array.from({ length: size }, () => hex(take(32)));
    for (const [bits, count] of [[3, 8], [4, 4], [8, 4], [16, 4]]) if (mask & bits) take(count);
    heads = Array.from({ length: count }, () => {
      const program = byte(), accounts = bounded(byte()), size = take(2);
      return { program, accounts, size: new DataView(size.buffer, size.byteOffset, 2).getUint16(0, true) };
    });
    ixs = heads.map(head => ({ program: head.program, accounts: [...take(head.accounts)], data: take(head.size) }));
    if (signatures < 1 || signatures > 12) throw new Error();
    take(signatures * 64);
  } else {
    signatures = short(); if (signatures > 12) throw new Error(); take(signatures * 64);
    const first = byte();
    if (first & 128) { if (first !== 128) throw new Error(); version = 0; byte(); }
    else version = "legacy";
    take(2);
    keys = Array.from({ length: bounded(short()) }, () => hex(take(32)));
    take(32);
    ixs = Array.from({ length: bounded(short()) }, () => {
      const program = byte(), accounts = [...take(bounded(short()))], data = take(short());
      return { program, accounts, data };
    });
    if (version === 0 && short() !== 0) throw new Error(); // loaded addresses are never inferred
  }
  if (at !== bytes.length || ixs.some(ix => ix.program >= keys.length || ix.accounts.some(index => index >= keys.length))) throw new Error();
  return { version, ixs: ixs.map(ix => ({ ...ix, program: keys[ix.program] })) };
}
export function transactionRisks(transaction) {
  try {
    const parsed = instructions(decodeSiteBase64(transaction)), reasons = new Set();
    if (parsed.version !== 1) reasons.add("This transaction format is unsupported. Zigs accepts wallet-prepared v1 transfers only.");
    for (const ix of parsed.ixs) {
      const token = ix.program === TOKEN || ix.program === TOKEN_2022;
      const tag = ix.data[0];
      if (token && [4, 13].includes(tag)) reasons.add("This would give another address permission to spend tokens. Zigs refuses token spending permissions.");
      if (token && tag === 6) reasons.add("This would change control of a token account or mint. Zigs refuses ownership changes.");
      if (token && tag === 9) reasons.add("This would close a token account and release its SOL rent. Zigs refuses account closure requests.");
      if (token && tag !== 12) reasons.add("This token instruction is outside the supported checked-transfer template.");
      if (ix.program === SYSTEM) {
        const n = ix.data.length >= 4 ? new DataView(ix.data.buffer, ix.data.byteOffset, 4).getUint32(0, true) : -1;
        if ([1, 6, 7, 8, 9, 10].includes(n)) reasons.add("This would change account authority, purpose, or allocation. Zigs refuses this website instruction.");
        if (![2, 4].includes(n)) reasons.add("This system instruction is outside the supported transfer template.");
      } else if (!token && ix.program !== ATA) reasons.add("This transaction calls an unsupported program. Its effects cannot be accepted by this wallet.");
      if (ix.program === ATA && (ix.data.length !== 1 || tag !== 1)) reasons.add("This token-account instruction is outside the supported transfer template.");
    }
    return { readable: true, reasons: [...reasons] };
  } catch {
    return { readable: false, reasons: ["The complete transaction could not be decoded. Malformed bytes and address lookup tables are refused."] };
  }
}
