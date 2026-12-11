import { hardwareRosterBytes } from "./roster.js";

const text = new TextEncoder();
const RECORD = text.encode("Zigs_HardwareDkgRecord_v1\0");
const TRANSCRIPT = text.encode("Zigs_HardwareDkgTranscript_v1\0");
const CHAIN = new Map([["zcash", [1, "zcashCeremony"]], ["solana", [2, "solanaCeremony"]]]);
const SEATS = [1, 2, 3];
export const ROUND_ONE_BYTES = 135;
export const ROUND_TWO_BYTES = 65;
export const VIEW_COMMITMENT_BYTES = 32;
export const VIEW_REVEAL_BYTES = 60;
const PRIVATE_ROUND = new Map([[2, ROUND_TWO_BYTES], [4, VIEW_REVEAL_BYTES]]);

function fromHex(value, size) {
  if (typeof value !== "string" || value.length !== size * 2 || !/^[0-9a-f]+$/.test(value)) {
    throw new Error("Invalid hardware ceremony record");
  }
  return Uint8Array.fromHex(value);
}

function join(...parts) {
  const size = parts.reduce((sum, bytes) => sum + bytes.length, 0);
  const buffer = new Uint8Array(size);
  let offset = 0;
  for (const bytes of parts) {
    buffer.set(bytes, offset);
    offset += bytes.length;
  }
  return buffer;
}

async function hash(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

async function ceremony(roster, chain) {
  const profile = CHAIN.get(chain);
  if (!profile) throw new Error("Unknown hardware ceremony chain");
  const [id, field] = profile;
  const rosterBytes = hardwareRosterBytes(roster);
  const ceremonyId = fromHex(roster[field], 32);
  const identities = roster.seats.map(seat => fromHex(seat.identity, 32));
  const rosterHash = await hash(rosterBytes);
  return { id, rosterHash, ceremonyId, identities };
}

function roundBody(record) {
  const { sender, recipient, round, transcriptHash, payload } = record;
  if (round === 1 && recipient === 0 && transcriptHash === undefined) {
    return [new Uint8Array(32), fromHex(payload, ROUND_ONE_BYTES)];
  }
  const transcript = fromHex(transcriptHash, 32);
  if (transcript.every(byte => byte === 0)) throw new Error("Invalid hardware ceremony transcript");
  const size = roundPayloadSize(round, sender, recipient);
  return [transcript, fromHex(payload, size)];
}

function roundPayloadSize(round, sender, recipient) {
  if (round === 3 && recipient === 0) return VIEW_COMMITMENT_BYTES;
  const bytes = PRIVATE_ROUND.get(round);
  if (!bytes || !SEATS.includes(recipient) || recipient === sender) {
    throw new Error("Invalid hardware ceremony route");
  }
  return bytes;
}

function encode(context, record) {
  const { sender, recipient, round } = record;
  if (!SEATS.includes(sender)) throw new Error("Invalid hardware ceremony sender");
  return join(
    RECORD, context.rosterHash, context.ceremonyId,
    Uint8Array.of(context.id, round, sender, recipient), ...roundBody(record),
  );
}

export async function makeHardwareIdentity() {
  const keys = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  return Object.freeze({ publicKey: raw.toHex(), privateKey: keys.privateKey });
}

/** Software signer only. A hardware identity signs the same record inside the device. */
export async function signHardwareDkgRecord(identity, roster, chain, input) {
  const record = Object.freeze({ ...input });
  const context = await ceremony(roster, chain);
  const bytes = encode(context, record);
  const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", identity, bytes));
  return Object.freeze({ ...record, signature: signature.toHex() });
}

async function verify(context, record) {
  const bytes = encode(context, record);
  const signature = fromHex(record.signature, 64);
  const identity = context.identities[record.sender - 1];
  const key = await crypto.subtle.importKey("raw", identity, "Ed25519", false, ["verify"]);
  if (!await crypto.subtle.verify("Ed25519", key, signature, bytes)) {
    throw new Error("Hardware ceremony record signature failed");
  }
  return bytes;
}

/** All seats must agree on this transcript before unsealing any contribution. */
export async function hardwareDkgTranscript(roster, chain, records) {
  if (!Array.isArray(records) || records.length !== 3) {
    throw new Error("Expected one hardware ceremony broadcast per seat");
  }
  const snapshot = records.map(record => ({ ...record }));
  const context = await ceremony(roster, chain);
  const checked = await Promise.all(snapshot.map(async (record, index) => {
    if (record.round !== 1 || record.sender !== SEATS[index]) {
      throw new Error("Hardware ceremony broadcasts must be in seat order");
    }
    await verify(context, record);
    return fromHex(record.payload, ROUND_ONE_BYTES);
  }));
  return (await hash(join(
    TRANSCRIPT, context.rosterHash, context.ceremonyId, Uint8Array.of(context.id), ...checked,
  ))).toHex();
}

export async function verifyHardwareDkgContribution(roster, chain, expected, input) {
  const record = Object.freeze({ ...input });
  if (record.round !== 2 || record.sender !== expected.sender || record.recipient !== expected.seat
    || record.transcriptHash !== expected.transcriptHash) {
    throw new Error("Hardware ceremony contribution changed route or transcript");
  }
  await verify(await ceremony(roster, chain), record);
  return fromHex(record.payload, ROUND_TWO_BYTES);
}

export async function verifyHardwareViewingRecord(roster, chain, expected, input) {
  const record = Object.freeze({ ...input });
  if (record.round !== expected.round || record.sender !== expected.sender
    || record.recipient !== expected.recipient
    || record.transcriptHash !== expected.transcriptHash) {
    throw new Error("Hardware viewing record changed route or transcript");
  }
  await verify(await ceremony(roster, chain), record);
  return fromHex(record.payload, record.round === 3 ? VIEW_COMMITMENT_BYTES : VIEW_REVEAL_BYTES);
}
