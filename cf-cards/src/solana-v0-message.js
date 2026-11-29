// Zero-dependency Solana v0 compiled transaction message codec, ATA derivation,
// and strict canonical Ed25519 signature verification for the standalone Cards Worker.
import { base58 } from '../../web/sol/docs.js';
import { deriveProgramAddress } from '../../web/sol/pda.js';
import { base58Bytes, isAddress } from '../../web/sol/plain/guard.js';

const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const ED25519_L = 0x1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3edn;
const HEX_64 = /^[0-9a-f]{64}$/i;
const HEX_128 = /^[0-9a-f]{128}$/i;

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => Uint8Array.from(hex.match(/../g), (pair) => Number.parseInt(pair, 16));
const b58Of = (bytes) => base58(toHex(bytes));

function readShortVec(bytes, offset) {
  let value = 0;
  let shift = 0;
  for (let i = 0; i < 3; i += 1) {
    if (offset + i >= bytes.length) throw new Error('Truncated compact-u16.');
    const byte = bytes[offset + i];
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      if (i > 0 && byte === 0) throw new Error('Non-canonical compact-u16.');
      if (value > 0xffff) throw new Error('Compact-u16 overflow.');
      return [value, offset + i + 1];
    }
    shift += 7;
  }
  throw new Error('Invalid compact-u16.');
}

function writeShortVec(value, out) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) throw new Error('Invalid compact-u16.');
  let rem = value;
  for (;;) {
    let elem = rem & 0x7f;
    rem >>= 7;
    if (rem === 0) {
      out.push(elem);
      return;
    }
    out.push(elem | 0x80);
  }
}

export function decodeMessage(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 40 || bytes[0] !== 0x80) {
    throw new Error('Expected Solana v0 compiled transaction message.');
  }
  let pos = 1;
  const header = {
    numSignerAccounts: bytes[pos],
    numReadonlySignerAccounts: bytes[pos + 1],
    numReadonlyNonSignerAccounts: bytes[pos + 2],
  };
  pos += 3;

  let accountCount;
  [accountCount, pos] = readShortVec(bytes, pos);
  if (pos + accountCount * 32 + 32 > bytes.length) throw new Error('Truncated static accounts.');
  const staticAccounts = [];
  for (let i = 0; i < accountCount; i += 1) {
    staticAccounts.push(b58Of(bytes.subarray(pos, pos + 32)));
    pos += 32;
  }
  const lifetimeToken = b58Of(bytes.subarray(pos, pos + 32));
  pos += 32;

  let ixCount;
  [ixCount, pos] = readShortVec(bytes, pos);
  const instructions = [];
  for (let i = 0; i < ixCount; i += 1) {
    if (pos >= bytes.length) throw new Error('Truncated instruction.');
    const programAddressIndex = bytes[pos++];
    let accLen;
    [accLen, pos] = readShortVec(bytes, pos);
    if (pos + accLen > bytes.length) throw new Error('Truncated instruction accounts.');
    const accountIndices = Array.from(bytes.subarray(pos, pos + accLen));
    pos += accLen;
    let dataLen;
    [dataLen, pos] = readShortVec(bytes, pos);
    if (pos + dataLen > bytes.length) throw new Error('Truncated instruction data.');
    const data = bytes.slice(pos, pos + dataLen);
    pos += dataLen;
    instructions.push({ programAddressIndex, accountIndices, data });
  }

  let lookupCount;
  [lookupCount, pos] = readShortVec(bytes, pos);
  const addressTableLookups = [];
  for (let i = 0; i < lookupCount; i += 1) {
    if (pos + 32 > bytes.length) throw new Error('Truncated lookup table.');
    const lookupTableAddress = b58Of(bytes.subarray(pos, pos + 32));
    pos += 32;
    let wLen;
    [wLen, pos] = readShortVec(bytes, pos);
    const writableIndexes = Array.from(bytes.subarray(pos, pos + wLen));
    pos += wLen;
    let rLen;
    [rLen, pos] = readShortVec(bytes, pos);
    const readonlyIndexes = Array.from(bytes.subarray(pos, pos + rLen));
    pos += rLen;
    addressTableLookups.push({ lookupTableAddress, writableIndexes, readonlyIndexes });
  }
  if (pos !== bytes.length) throw new Error('Trailing bytes in Solana v0 message.');
  return { version: 0, header, staticAccounts, lifetimeToken, instructions, addressTableLookups };
}

export function encodeMessage(message) {
  if (message?.version !== 0 || !message.header || !Array.isArray(message.staticAccounts)) {
    throw new Error('Invalid Solana v0 message.');
  }
  const out = [
    0x80,
    message.header.numSignerAccounts,
    message.header.numReadonlySignerAccounts,
    message.header.numReadonlyNonSignerAccounts,
  ];
  writeShortVec(message.staticAccounts.length, out);
  for (const account of message.staticAccounts) {
    const raw = base58Bytes(account);
    if (!raw || raw.length !== 32) throw new Error('Invalid account address.');
    out.push(...raw);
  }
  const bh = base58Bytes(message.lifetimeToken);
  if (!bh || bh.length !== 32) throw new Error('Invalid lifetime token.');
  out.push(...bh);

  const instructions = message.instructions ?? [];
  writeShortVec(instructions.length, out);
  for (const ix of instructions) {
    out.push(ix.programAddressIndex);
    writeShortVec(ix.accountIndices.length, out);
    out.push(...ix.accountIndices);
    writeShortVec(ix.data.length, out);
    out.push(...ix.data);
  }

  const lookups = message.addressTableLookups ?? [];
  writeShortVec(lookups.length, out);
  for (const entry of lookups) {
    const raw = base58Bytes(entry.lookupTableAddress);
    if (!raw || raw.length !== 32) throw new Error('Invalid lookup table address.');
    out.push(...raw);
    writeShortVec(entry.writableIndexes.length, out);
    out.push(...entry.writableIndexes);
    writeShortVec(entry.readonlyIndexes.length, out);
    out.push(...entry.readonlyIndexes);
  }
  return Uint8Array.from(out);
}

export async function deriveAssociatedTokenAddress({ owner, mint, tokenProgram = TOKEN_PROGRAM }) {
  if (!isAddress(owner) || !isAddress(mint) || !isAddress(tokenProgram)) {
    throw new Error('Invalid ATA derivation input.');
  }
  const [address] = await deriveProgramAddress({
    programAddress: ATA_PROGRAM,
    seeds: [base58Bytes(owner), base58Bytes(tokenProgram), base58Bytes(mint)],
  });
  return address;
}

function isCanonicalScalar(sBytes) {
  let s = 0n;
  for (let i = 31; i >= 0; i -= 1) s = (s << 8n) | BigInt(sBytes[i]);
  return s < ED25519_L;
}

export async function verifyWalletSignatureStrict(publicKeyHex, messageBytes, signatureHex) {
  if (typeof publicKeyHex !== 'string' || !HEX_64.test(publicKeyHex)
    || !(messageBytes instanceof Uint8Array)
    || typeof signatureHex !== 'string' || !HEX_128.test(signatureHex)) {
    return false;
  }
  const pubBytes = fromHex(publicKeyHex);
  const sigBytes = fromHex(signatureHex);
  if (!isCanonicalScalar(sigBytes.subarray(32, 64))) return false;
  try {
    const key = await crypto.subtle.importKey('raw', pubBytes, { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, sigBytes, messageBytes);
  } catch {
    return false;
  }
}

export async function buildLasoPrepaidMessage({
  payer, payTo, feePayer, paymentUsdcAtomic, recentBlockhash, memoHex,
}) {
  const [sourceAta, destAta] = await Promise.all([
    deriveAssociatedTokenAddress({ owner: payer, mint: USDC_MINT, tokenProgram: TOKEN_PROGRAM }),
    deriveAssociatedTokenAddress({ owner: payTo, mint: USDC_MINT, tokenProgram: TOKEN_PROGRAM }),
  ]);
  const limitData = new Uint8Array(5);
  limitData[0] = 2;
  new DataView(limitData.buffer).setUint32(1, 20_000, true);

  const priceData = new Uint8Array(9);
  priceData[0] = 3;
  new DataView(priceData.buffer).setBigUint64(1, 1n, true);

  const transferData = new Uint8Array(10);
  transferData[0] = 12;
  new DataView(transferData.buffer).setBigUint64(1, BigInt(paymentUsdcAtomic), true);
  transferData[9] = 6;

  const memoBytes = new TextEncoder().encode(memoHex);
  return encodeMessage({
    version: 0,
    header: {
      numSignerAccounts: 2,
      numReadonlySignerAccounts: 1,
      numReadonlyNonSignerAccounts: 4,
    },
    staticAccounts: [
      feePayer, payer, sourceAta, destAta,
      USDC_MINT, COMPUTE_BUDGET, TOKEN_PROGRAM, MEMO_PROGRAM,
    ],
    lifetimeToken: recentBlockhash,
    instructions: [
      { programAddressIndex: 5, accountIndices: [], data: limitData },
      { programAddressIndex: 5, accountIndices: [], data: priceData },
      { programAddressIndex: 6, accountIndices: [2, 4, 3, 1], data: transferData },
      { programAddressIndex: 7, accountIndices: [], data: memoBytes },
    ],
    addressTableLookups: [],
  });
}
