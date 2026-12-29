import {
  hardwareDkgTranscript, ROUND_ONE_BYTES, ROUND_TWO_BYTES, verifyHardwareDkgContribution,
  verifyHardwareViewingRecord, VIEW_COMMITMENT_BYTES, VIEW_REVEAL_BYTES,
} from "./dkg-records.js";
import {
  hardwareCommitmentBytes, hardwareGenerationBytes, hardwarePaymentShareBytes,
  hardwareProposalAuthorBytes,
  hardwareTestShareBytes, hardwareTestSigningScope, hardwareTestSuite,
  verifyHardwareSigningRecord,
} from "./signing-records.js";
import {
  hardwarePairingMatchesRoster, hardwareProposalScopeBytes, hardwareRosterBytes,
  hardwareRosterCode, hardwareRosterConsentBytes,
  verifyHardwareEnrollment,
  isAuthorizedHardwareEnrollment, verifyHardwareChainReceipts,
} from "./roster.js";

import { verifyHardwarePaymentProposal } from "./payment-proposal.js";

const APP_CLASS = 0xe7;
import { hardwareViewingTranscript } from "./viewing-seed.js";

const APP_INFO = 0x01;
const RUN_FIXED_VECTORS = 0x02;
const STORAGE_STATUS = 0x03;
const ADVANCE_STORAGE = 0x04;
const PAIR_PREPARE = 0x10;
const PAIR_CONFIRM = 0x11;
const PROTOCOL_MAJOR = 1;
const MIN_PROTOCOL_MINOR = 2;
const MAGIC = Uint8Array.of(0x5a, 0x49, 0x47, 0x53);
const APP_INFO_SIZE = 12;
const FIXED_VECTOR_SIZE = 4;
const STORAGE_COUNTER_SIZE = 8;

const APP_STATUS = new Map([
  [0x5515, "device-locked"],
  [0x6700, "invalid-request"],
  [0x6982, "pairing-restart"],
  [0x6985, "device-rejected"],
  [0x6a80, "invalid-request"],
  [0x6a86, "invalid-request"],
  [0x6d00, "wrong-app"],
  [0x6e00, "wrong-app"],
  [0x6e01, "wrong-app"],
  [0x6e02, "invalid-request"],
  [0x6e03, "invalid-request"],
]);

export class LedgerAppError extends Error {
  constructor(code) {
    super(code);
    this.name = "LedgerAppError";
    this.code = code;
  }
}

function apdu(instruction, payload = new Uint8Array()) {
  if (payload.length > 255) throw new LedgerAppError("invalid-request");
  const request = new Uint8Array(5 + payload.length);
  request.set([APP_CLASS, instruction, 0, 0, payload.length]);
  request.set(payload, 5);
  return request;
}

async function exchange(transport, instruction, { timeoutMs, payload } = {}) {
  const request = apdu(instruction, payload);
  const bytes = await transport.exchange(request, timeoutMs);
  if (!(bytes instanceof Uint8Array) || bytes.length < 2) {
    throw new LedgerAppError("invalid-response");
  }
  const status = (bytes.at(-2) << 8) | bytes.at(-1);
  if (status !== 0x9000) {
    throw new LedgerAppError(APP_STATUS.get(status) ?? "device-error");
  }
  return bytes.subarray(0, -2);
}

/** App-reported metadata. This response does not authenticate the device or the app. */
export async function readLedgerAppInfo(transport) {
  const bytes = await exchange(transport, APP_INFO);
  if (bytes.length !== APP_INFO_SIZE || !MAGIC.every((byte, i) => byte === bytes[i])) {
    throw new LedgerAppError("wrong-app");
  }
  if (bytes[4] !== PROTOCOL_MAJOR || bytes[5] < MIN_PROTOCOL_MINOR) {
    throw new LedgerAppError("unsupported-app-version");
  }
  const info = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Object.freeze({
    protocolMajor: bytes[4],
    protocolMinor: bytes[5],
    appVersion: [bytes[6], bytes[7], bytes[8]].join("."),
    deviceClass: bytes[9],
    capabilities: info.getUint16(10),
  });
}

/** Bring-up only. Firmware selects the public inputs. There is no host scalar or point input. */
export async function runLedgerFixedVectors(transport) {
  const bytes = await exchange(transport, RUN_FIXED_VECTORS, { timeoutMs: 60_000 });
  if (bytes.length !== FIXED_VECTOR_SIZE || bytes.some(byte => byte > 1)) {
    throw new LedgerAppError("invalid-response");
  }
  return {
    pallas: bytes[0] === 1,
    ed25519: bytes[1] === 1,
    entropySource: bytes[2] === 1,
    solanaAddress: bytes[3] === 1,
  };
}

/** Test firmware supplies its own temporary keys and returns only the outcome. */
export async function runLedgerFrostProbe(transport) {
  const bytes = await exchange(transport, 0x05, { timeoutMs: 90_000 });
  if (bytes.length !== 2 || bytes.some(byte => byte > 1)) {
    throw new LedgerAppError("invalid-response");
  }
  return { zcash: bytes[0] === 1, solana: bytes[1] === 1 };
}

function storageCounter(bytes) {
  if (bytes.length !== STORAGE_COUNTER_SIZE) throw new LedgerAppError("invalid-response");
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(0);
}

export async function readLedgerTestCounter(transport) {
  return storageCounter(await exchange(transport, STORAGE_STATUS));
}

export async function advanceLedgerTestCounter(transport) {
  return storageCounter(await exchange(transport, ADVANCE_STORAGE, { timeoutMs: 60_000 }));
}

const verifiedTestPairings = new WeakMap();
const pairingDomain = new TextEncoder().encode("Zigs_HardwarePair_v1\0");
const hardwarePairingWallet = /^[0-9a-f]{20}$/;
const pairingKey = /^[0-9a-f]{64}$/;

function pairingChallengeBytes(challenge) {
  if (typeof challenge !== "string" || challenge.length !== 64 || !pairingKey.test(challenge)
    || challenge === "0".repeat(64)) throw new LedgerAppError("invalid-request");
  return Uint8Array.fromHex(challenge);
}

function pairingRequest(walletId, seat, challenge) {
  if (typeof walletId !== "string" || walletId.length !== 20
    || !hardwarePairingWallet.test(walletId) || walletId === "0".repeat(20)
    || ![1, 2, 3].includes(seat)) {
    throw new LedgerAppError("invalid-request");
  }
  const bytes = new Uint8Array(46);
  bytes.set([1, 2, 3]);
  bytes.set(Uint8Array.fromHex(walletId), 3);
  bytes[13] = seat;
  bytes.set(pairingChallengeBytes(challenge), 14);
  return bytes;
}

function peerKeys(encoded) {
  if (encoded.length !== 96) throw new LedgerAppError("invalid-response");
  const [identity, zcashBox, solanaBox] = [0, 32, 64].map(offset =>
    encoded.subarray(offset, offset + 32).toHex());
  if ([identity, zcashBox, solanaBox].includes("0".repeat(64))
    || new Set([identity, zcashBox, solanaBox]).size !== 3) {
    throw new LedgerAppError("invalid-response");
  }
  return Object.freeze({ identity, zcashBox, solanaBox });
}

async function verifyPairing(identity, signature, transcript) {
  if (signature.length !== 64) return false;
  try {
    const key = await crypto.subtle.importKey("raw", Uint8Array.fromHex(identity),
      "Ed25519", false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, signature, transcript);
  } catch {
    return false;
  }
}

function pairingTranscript(request, peers) {
  return Uint8Array.of(...pairingDomain, ...request, ...peers);
}

function encodePeerKeys(candidate) {
  const values = [candidate.identity, candidate.zcashBox, candidate.solanaBox];
  if (!values.every(value => typeof value === "string" && value.length === 64
    && pairingKey.test(value))) throw new LedgerAppError("invalid-response");
  const encoded = Uint8Array.fromHex(values.join(""));
  peerKeys(encoded);
  return encoded;
}

/** Verify proof against a challenge generated by this software participant. */
export async function verifyLedgerTestPairingEvidence(candidate, evidence, challenge) {
  try {
    if (evidence?.challenge !== challenge || typeof evidence?.signature !== "string"
      || evidence.signature.length !== 128) return false;
    const request = pairingRequest(candidate.walletId, candidate.seat, challenge);
    const signature = Uint8Array.fromHex(evidence.signature);
    const transcript = pairingTranscript(request, encodePeerKeys(candidate));
    return await verifyPairing(candidate.identity, signature, transcript);
  } catch { return false; }
}

export function ledgerTestPairingEvidence(candidate) {
  const pairing = verifiedTestPairings.get(candidate);
  if (!pairing) throw new LedgerAppError("pairing-restart");
  return pairing.evidence;
}

/** Feasibility flow. Verify the app's provenance separately before using any candidate. */
export async function beginLedgerTestPairing(transport, walletId, seat, options = {}) {
  const challenge = options.challenge ?? crypto.getRandomValues(new Uint8Array(32)).toHex();
  const request = pairingRequest(walletId, seat, challenge);
  const encoded = await exchange(transport, PAIR_PREPARE, { payload: request });
  const keys = peerKeys(encoded);
  const transcript = pairingTranscript(request, encoded);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", transcript));
  const code = hash.subarray(0, 16).toHex().toUpperCase().match(/.{4}/g).join(" ");
  let used = false;
  return Object.freeze({
    code,
    async confirm() {
      if (used) throw new LedgerAppError("pairing-restart");
      used = true;
      const signature = await exchange(transport, PAIR_CONFIRM, {
        payload: hash, timeoutMs: 120_000,
      });
      if (!await verifyPairing(keys.identity, signature, transcript)) {
        await transport.close();
        throw new LedgerAppError("pairing-proof-failed");
      }
      const verified = Object.freeze({ ...keys, walletId, seat });
      const evidence = Object.freeze({ challenge, signature: signature.toHex() });
      verifiedTestPairings.set(verified, { transport, evidence });
      return verified;
    },
  });
}

const ROSTER_PREFIX_BYTES = 224;
const verifiedTestRosters = new WeakMap();

/** Local enrollment test. The firmware retains the verified candidate only in this app session. */
export async function beginLedgerTestRoster(transport, roster, paired) {
  if (verifiedTestPairings.get(paired)?.transport !== transport) {
    throw new LedgerAppError("pairing-restart");
  }
  const snapshot = structuredClone(roster);
  const bytes = hardwareRosterBytes(snapshot);
  if (!hardwarePairingMatchesRoster(snapshot, paired)) {
    throw new LedgerAppError("pairing-proof-failed");
  }
  const code = await hardwareRosterCode(snapshot);
  let requested = false;
  let consent;
  return Object.freeze({
    code,
    async review() {
      if (requested) throw new LedgerAppError("pairing-restart");
      requested = true;
      const response = await exchange(transport, 0x20, {
        payload: bytes.subarray(0, ROSTER_PREFIX_BYTES),
      });
      if (response.length !== 0) {
        await transport.close();
        throw new LedgerAppError("invalid-response");
      }
      const signature = await exchange(transport, 0x21, {
        payload: bytes.subarray(ROSTER_PREFIX_BYTES), timeoutMs: 120_000,
      });
      const signed = await hardwareRosterConsentBytes(snapshot, paired.seat);
      if (signature.length !== 64 || !await verifyPairing(paired.identity, signature, signed)) {
        await transport.close();
        throw new LedgerAppError("pairing-proof-failed");
      }
      consent = Object.freeze({ seat: paired.seat, signature: signature.toHex() });
      return consent;
    },
    async verify(signatures) {
      if (!consent || signatures?.[consent.seat - 1]?.signature !== consent.signature) {
        throw new LedgerAppError("pairing-restart");
      }
      consent = undefined;
      const snapshotSignatures = signatures.map(entry => ({ ...entry }));
      const verified = await verifyHardwareEnrollment(snapshot, snapshotSignatures, paired);
      const encoded = Uint8Array.of(...snapshotSignatures.flatMap(entry =>
        Array.from(Uint8Array.fromHex(entry.signature))));
      const hash = await exchange(transport, 0x22, { payload: encoded });
      if (hash.length !== 32 || hash.toHex() !== verified.rosterHash) {
        await transport.close();
        throw new LedgerAppError("pairing-proof-failed");
      }
      verifiedTestRosters.set(verified, transport);
      return verified;
    },
  });
}

const DKG_CHAIN_ID = new Map([["zcash", 1], ["solana", 2]]);

function dkgRecordBytes(record, payloadBytes) {
  const { sender, payload, signature } = record;
  if (payload?.length !== payloadBytes * 2 || signature?.length !== 128) {
    throw new LedgerAppError("invalid-request");
  }
  return Uint8Array.of(sender, ...Uint8Array.fromHex(payload), ...Uint8Array.fromHex(signature));
}

function dkgReply(wire, size) {
  if (wire.length !== size + 64) throw new LedgerAppError("invalid-response");
  return { payload: wire.subarray(0, size).toHex(), signature: wire.subarray(size).toHex() };
}

function dkgRecordsSnapshot(records, count) {
  if (!Array.isArray(records) || records.length !== count) {
    throw new LedgerAppError("invalid-request");
  }
  return records.map(record => ({ ...record }));
}

/** For the reserved test roster. These commands return public or encrypted artifacts only. */
export function createLedgerTestDkg(transport, enrollment, chain) {
  if (verifiedTestRosters.get(enrollment) !== transport) {
    throw new LedgerAppError("pairing-restart");
  }
  const suite = DKG_CHAIN_ID.get(chain);
  if (!suite) throw new LedgerAppError("invalid-request");
  const { roster } = enrollment;
  if (roster.walletId !== "42".repeat(10)) throw new LedgerAppError("invalid-request");
  const seat = roster.seats.find(item => item.kind === "hardware").number;
  const others = roster.seats.map(item => item.number).filter(number => number !== seat);
  let phase = 1;
  let ownBroadcast;
  let transcriptHash;

  function take(expected) {
    if (phase !== expected) throw new LedgerAppError("pairing-restart");
    phase = 0;
  }

  async function begin() {
    take(1);
    const wire = await exchange(transport, 0x23, {
      payload: Uint8Array.of(suite), timeoutMs: 90_000,
    });
    ownBroadcast = Object.freeze({
      ...dkgReply(wire, ROUND_ONE_BYTES), sender: seat, recipient: 0, round: 1,
    });
    phase = 2;
    return ownBroadcast;
  }

  async function readContribution(recipient) {
    const wire = await exchange(transport, 0x25, { payload: Uint8Array.of(recipient) });
    const record = Object.freeze({
      ...dkgReply(wire, ROUND_TWO_BYTES), sender: seat, recipient, transcriptHash, round: 2,
    });
    await verifyHardwareDkgContribution(roster, chain, {
      sender: seat, seat: recipient, transcriptHash,
    }, record);
    return record;
  }

  async function advance(records) {
    take(2);
    const snapshot = dkgRecordsSnapshot(records, 3);
    const own = snapshot[seat - 1];
    if (own?.payload !== ownBroadcast.payload || own.signature !== ownBroadcast.signature) {
      throw new LedgerAppError("pairing-proof-failed");
    }
    transcriptHash = await hardwareDkgTranscript(roster, chain, snapshot);
    for (const [index, sender] of others.entries()) {
      const result = await exchange(transport, 0x24, {
        payload: dkgRecordBytes(snapshot[sender - 1], ROUND_ONE_BYTES), timeoutMs: 90_000,
      });
      if (result.length !== 1 || result[0] !== index) {
        throw new LedgerAppError("invalid-response");
      }
    }
    const outgoing = [];
    for (const recipient of others) outgoing.push(await readContribution(recipient));
    phase = 3;
    return outgoing;
  }

  async function finish(records) {
    take(3);
    const snapshot = dkgRecordsSnapshot(records, 2);
    for (const [index, sender] of others.entries()) {
      const incoming = snapshot[index];
      await verifyHardwareDkgContribution(
        roster, chain, { sender, seat, transcriptHash }, incoming,
      );
      const result = await exchange(transport, 0x26, {
        payload: dkgRecordBytes(incoming, ROUND_TWO_BYTES),
      });
      if (result.length !== 0) throw new LedgerAppError("invalid-response");
    }
    const hash = await exchange(transport, 0x27, { timeoutMs: 90_000 });
    if (hash.length !== 32) throw new LedgerAppError("invalid-response");
    return Object.freeze({ publicPackageHash: hash.toHex() });
  }

  return Object.freeze({ begin, advance, finish });
}

/** The reserved test roster proves the same address locally on both browser and device. */
export function createLedgerTestViewing(transport, enrollment, chain, dkgTranscript) {
  if (verifiedTestRosters.get(enrollment) !== transport) {
    throw new LedgerAppError("pairing-restart");
  }
  const { roster, rosterHash } = enrollment;
  const seat = roster.seats.find(item => item.kind === "hardware").number;
  const others = roster.seats.map(item => item.number).filter(number => number !== seat);
  const binding = {
    chain, rosterHash, transcriptHash: dkgTranscript,
    ceremonyId: chain === "zcash" ? roster.zcashCeremony : roster.solanaCeremony,
  };
  let phase = 1;
  let transcriptHash;
  let completed;

  function take(expected) {
    if (phase !== expected) throw new LedgerAppError("pairing-restart");
    phase = 0;
  }

  async function begin() {
    take(1);
    const wire = await exchange(transport, 0x28);
    const record = Object.freeze({ ...dkgReply(wire, VIEW_COMMITMENT_BYTES),
      round: 3, sender: seat, recipient: 0, transcriptHash: dkgTranscript });
    await verifyHardwareViewingRecord(roster, chain, record, record);
    phase = 2;
    return record;
  }

  async function read(recipient) {
    const reply = await exchange(transport, 0x2a, { payload: Uint8Array.of(recipient) });
    const record = Object.freeze({ ...dkgReply(reply, VIEW_REVEAL_BYTES),
      round: 4, sender: seat, recipient, transcriptHash });
    await verifyHardwareViewingRecord(roster, chain, record, record);
    return record;
  }

  async function reveal(records) {
    take(2);
    const snapshot = dkgRecordsSnapshot(records, 3);
    const hashes = await Promise.all(snapshot.map(async (record, index) => {
      const expected = { round: 3, sender: index + 1, recipient: 0, transcriptHash: dkgTranscript };
      return (await verifyHardwareViewingRecord(roster, chain, expected, record)).toHex();
    }));
    transcriptHash = await hardwareViewingTranscript(binding, hashes);
    for (const [index, sender] of others.entries()) {
      const result = await exchange(transport, 0x29, {
        payload: dkgRecordBytes(snapshot[sender - 1], VIEW_COMMITMENT_BYTES),
      });
      if (result.length !== 1 || result[0] !== index) {
        throw new LedgerAppError("invalid-response");
      }
    }
    const outgoing = [];
    for (const recipient of others) outgoing.push(await read(recipient));
    phase = 3;
    return outgoing;
  }

  async function finish(records) {
    take(3);
    const snapshot = dkgRecordsSnapshot(records, 2);
    for (const [index, sender] of others.entries()) {
      const record = snapshot[index];
      await verifyHardwareViewingRecord(roster, chain, {
        round: 4, sender, recipient: seat, transcriptHash,
      }, record);
      const result = await exchange(transport, 0x2b, {
        payload: dkgRecordBytes(record, VIEW_REVEAL_BYTES),
      });
      if (result.length !== 0) throw new LedgerAppError("invalid-response");
    }
    const reply = dkgReply(await exchange(transport, 0x2c, { timeoutMs: 90_000 }), 32);
    completed = Object.freeze({ receivingAddressesHash: reply.payload,
      receipt: Object.freeze({ seat, signature: reply.signature }) });
    return completed;
  }

  async function confirm(publicPackageHash, signatures) {
    if (!completed || signatures?.[seat - 1]?.signature !== completed.receipt.signature) {
      throw new LedgerAppError("pairing-restart");
    }
    const receipt = { publicPackageHash, receivingAddressesHash: completed.receivingAddressesHash };
    completed = undefined;
    const proofs = dkgRecordsSnapshot(signatures, 3);
    if (!await verifyHardwareChainReceipts(roster, chain, receipt, proofs)) {
      throw new LedgerAppError("pairing-proof-failed");
    }
    const payload = Uint8Array.fromHex(proofs.map(proof => proof.signature).join(""));
    const reply = await exchange(transport, 0x2d, { payload });
    if (reply.length !== 0) throw new LedgerAppError("invalid-response");
  }

  return Object.freeze({ begin, reveal, finish, confirm });
}

/** Save the reserved test wallet only after the device confirms both sets of receipts. */
export async function saveLedgerTestWallet(transport, enrollment) {
  if (verifiedTestRosters.get(enrollment) !== transport) {
    throw new LedgerAppError("pairing-restart");
  }
  const bytes = await exchange(transport, 0x2e, { timeoutMs: 120_000 });
  if (bytes.length !== 32) throw new LedgerAppError("invalid-response");
  return bytes.toHex();
}

/** The test slot only exposes a hash of the public roster and public receipts. */
export async function readLedgerTestWallet(transport) {
  const bytes = await exchange(transport, 0x2f);
  if (bytes.length === 1 && bytes[0] === 0) return null;
  if (bytes.length !== 33 || bytes[0] !== 1) throw new LedgerAppError("invalid-response");
  return bytes.subarray(1).toHex();
}

const testWalletProofDomain = new TextEncoder().encode("Zigs_TestWalletReadback_v1\0");

export async function verifyLedgerTestWalletProof(identity, proof, walletHash, challenge) {
  try {
    if (proof?.walletHash !== walletHash) return false;
    const message = Uint8Array.of(...testWalletProofDomain, ...pairingChallengeBytes(walletHash),
      ...pairingChallengeBytes(challenge));
    return await verifyHardwareSigningRecord(identity, proof.signature, message);
  } catch { return false; }
}

/** Ask the saved test identity to authenticate the exact record to a fresh challenge. */
export async function readLedgerTestWalletProof(transport, enrollment, walletHash, challenge) {
  if (verifiedTestRosters.get(enrollment) !== transport) {
    throw new LedgerAppError("pairing-restart");
  }
  const payload = pairingChallengeBytes(challenge);
  const bytes = await exchange(transport, 0x33, { payload });
  if (bytes.length !== 96) throw new LedgerAppError("invalid-response");
  const proof = Object.freeze({ walletHash: bytes.subarray(0, 32).toHex(),
    signature: bytes.subarray(32).toHex() });
  const hardware = enrollment.roster.seats.find(member => member.kind === "hardware");
  if (!await verifyLedgerTestWalletProof(hardware.identity, proof, walletHash, challenge)) {
    throw new LedgerAppError("pairing-proof-failed");
  }
  return proof;
}

/** Reads the app-local journal and abandons a missing volatile attempt. */
export async function readLedgerTestAttempt(transport, chain) {
  const payload = Uint8Array.of(hardwareTestSuite(chain));
  const result = await exchange(transport, 0x30, { payload });
  if (result.length !== 41) throw new LedgerAppError("invalid-response");
  const generation = storageCounter(result.subarray(32, 40));
  const status = new Map([[0, "fresh"], [2, "consumed"], [3, "abandoned"]]).get(result[40]);
  if (!status || (status === "fresh") !== (generation === 0n)) {
    throw new LedgerAppError("invalid-response");
  }
  return Object.freeze({ walletHash: result.subarray(0, 32).toHex(), generation, status });
}

async function testSigningRequest(transport, input) {
  const { enrollment, chain, groupKey, peer, walletHash } = input;
  if (!isAuthorizedHardwareEnrollment(enrollment)) {
    throw new LedgerAppError("invalid-request");
  }
  const { roster } = enrollment;
  const hardware = roster.seats.find(member => member.kind === "hardware");
  const software = roster.seats[peer.seat - 1];
  if (roster.walletId !== "42".repeat(10) || software?.kind !== "software"
    || software.identity !== peer.identity.publicKey) {
    throw new LedgerAppError("invalid-request");
  }
  const journal = await readLedgerTestAttempt(transport, chain);
  if (journal.walletHash !== walletHash) throw new LedgerAppError("pairing-proof-failed");
  const generation = journal.generation + 1n;
  const pair = [hardware.number, software.number].sort((a, b) => a - b);
  const scope = await hardwareTestSigningScope({ roster, chain, groupKey, pair, generation });
  return { hardware, software, generation, pair, scope };
}

function identitySignature(key, message) {
  return crypto.subtle.sign("Ed25519", key, message).then(value => new Uint8Array(value));
}

/** Opens only the saved wallet's fixed test message, which cannot be submitted on-chain. */
export async function beginLedgerSavedTestSigning(transport, input) {
  const request = await testSigningRequest(transport, input);
  const { hardware, software, generation, scope } = request;
  const authorBytes = hardwareProposalAuthorBytes(Uint8Array.fromHex(scope.bytes), software.number);
  const signature = await identitySignature(input.peer.identity.privateKey, authorBytes);
  const payload = Uint8Array.of(hardwareTestSuite(input.chain), software.number,
    ...hardwareGenerationBytes(generation), ...signature);
  const result = await exchange(transport, 0x31, { payload, timeoutMs: 120_000 });
  if (result.length !== 165 || result.subarray(0, 32).toHex() !== scope.hash) {
    throw new LedgerAppError("invalid-response");
  }
  const commitment = result.subarray(32, 101).toHex();
  const proof = hardwareCommitmentBytes(scope.hash, hardware.number, generation, [commitment]);
  if (!await verifyHardwareSigningRecord(hardware.identity, result.subarray(101).toHex(), proof)) {
    throw new LedgerAppError("pairing-proof-failed");
  }
  return testSigningAttempt(transport, { ...request, commitment }, input);
}

function testSigningAttempt(transport, request, input) {
  const { hardware, software, generation, scope, pair, commitment } = request;
  let spent = false;
  return Object.freeze({
    pair: Object.freeze(pair),
    ownCommitment: commitment,
    async finish(peerCommitment) {
      if (spent) throw new LedgerAppError("invalid-request");
      spent = true;
      const key = input.peer.identity.privateKey;
      const proof = hardwareCommitmentBytes(scope.hash, software.number,
        generation, [peerCommitment]);
      const signature = await identitySignature(key, proof);
      const payload = Uint8Array.of(...hardwareGenerationBytes(generation),
        ...Uint8Array.fromHex(peerCommitment), ...signature);
      const result = await exchange(transport, 0x32, { payload, timeoutMs: 90_000 });
      if (result.length !== 96) throw new LedgerAppError("invalid-response");
      const share = result.subarray(0, 32).toHex();
      const commitments = pair.map(seat => seat === hardware.number ? commitment : peerCommitment);
      const message = hardwareTestShareBytes(scope.hash, hardware.number,
        generation, commitments, share);
      const valid = await verifyHardwareSigningRecord(hardware.identity,
        result.subarray(32).toHex(), message);
      if (!valid) throw new LedgerAppError("pairing-proof-failed");
      const journal = await readLedgerTestAttempt(transport, input.chain);
      if (journal.walletHash !== input.walletHash || journal.generation !== generation
        || journal.status !== "consumed") throw new LedgerAppError("invalid-response");
      return Object.freeze({ commitments: Object.freeze(commitments), share });
    },
  });
}

const REVIEW_ID_BYTES = 16;
const REVIEW_CHUNK_PREFIX = REVIEW_ID_BYTES + 2;
const REVIEW_MAX_CHUNK = 255 - REVIEW_CHUNK_PREFIX;

async function sendTestReviewChunks(transport, id, bytes) {
  for (let offset = 0; offset < bytes.length; offset += REVIEW_MAX_CHUNK) {
    const part = bytes.subarray(offset, offset + REVIEW_MAX_CHUNK);
    const packet = new Uint8Array(REVIEW_CHUNK_PREFIX + part.length);
    packet.set(id);
    new DataView(packet.buffer).setUint16(REVIEW_ID_BYTES, offset);
    packet.set(part, REVIEW_CHUNK_PREFIX);
    try {
      const confirmed = await exchange(transport, 0x41, { payload: packet });
      if (confirmed.length !== 2 || new DataView(confirmed.buffer, confirmed.byteOffset)
        .getUint16(0) !== offset + part.length) throw new LedgerAppError("invalid-response");
    } finally {
      packet.fill(0);
    }
  }
}

const REVIEW_LIMITS = { 1: 4_608, 2: 1_280, 3: 4_096 };

async function openTestReviewUpload(transport, pathCode, bytes) {
  const header = new Uint8Array(35);
  header[0] = pathCode;
  new DataView(header.buffer).setUint16(1, bytes.length);
  header.set(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), 3);
  const opened = await exchange(transport, 0x40, { payload: header });
  if (opened.length !== REVIEW_ID_BYTES || !opened.some(Boolean)) {
    await transport.close();
    throw new LedgerAppError("invalid-response");
  }
  return opened.slice();
}

export async function uploadLedgerReview(transport, pathCode, material) {
  const limit = REVIEW_LIMITS[pathCode];
  if (!limit || !(material instanceof Uint8Array) || material.length === 0
    || material.length > limit) {
    throw new LedgerAppError("invalid-request");
  }
  const bytes = material.slice();
  let id;
  let sentFinish = false;
  try {
    id = await openTestReviewUpload(transport, pathCode, bytes);
    await sendTestReviewChunks(transport, id, bytes);
    sentFinish = true;
    return await exchange(transport, 0x42, { payload: id, timeoutMs: 120_000 });
  } finally {
    bytes.fill(0);
    if (id && !sentFinish) await exchange(transport, 0x43, { payload: id }).catch(() => {});
  }
}

export function isVerifiedLedgerRoster(enrollment, transport) {
  return verifiedTestRosters.get(enrollment) === transport;
}

export function finishLedgerPaymentExchange(transport, payload) {
  return exchange(transport, 0x44, { payload, timeoutMs: 90_000 });
}

function uploadZcashReview(transport, material) {
  return uploadLedgerReview(transport, 1, material);
}

/** Sends the public fixture to the review-only test app. */
export async function runLedgerZcashReviewFixture(transport, projection) {
  const reviewed = await uploadZcashReview(transport, projection);
  if (reviewed.length !== 1 || reviewed[0] !== 1) throw new LedgerAppError("invalid-response");
  return true;
}

async function requireZcashFixtureApp(transport) {
  const info = await readLedgerAppInfo(transport);
  if (info.protocolMinor !== 10 || info.capabilities !== 0) {
    throw new LedgerAppError("unsupported-app-version");
  }
}

async function fixtureApproval(transport, context) {
  const { enrollment, approval, review, signer, walletHash } = context;
  if (verifiedTestRosters.get(enrollment) !== transport) {
    throw new LedgerAppError("pairing-restart");
  }
  const { roster } = enrollment;
  if (roster.walletId !== "42".repeat(10)) throw new LedgerAppError("invalid-request");
  await requireZcashFixtureApp(transport);
  const state = await readLedgerTestAttempt(transport, "zcash");
  if (state.walletHash !== walletHash || state.generation + 1n !== review.generation) {
    throw new LedgerAppError("pairing-proof-failed");
  }
  const scope = await verifyHardwarePaymentProposal(enrollment, approval, review, signer.seat);
  const hardware = roster.seats.find(member => member.kind === "hardware");
  const software = roster.seats[signer.seat - 1];
  if (!scope.pair.includes(hardware.number) || software.identity !== signer.identity.publicKey) {
    throw new LedgerAppError("invalid-request");
  }
  return { scope, hardware, software };
}

async function requestFixtureCommitment(transport, context, approved) {
  const { approval, projection, review } = context;
  const { scope, hardware } = approved;
  const envelopeBytes = 188 + 1 + 8 + 64;
  if (!(projection instanceof Uint8Array) || projection.length === 0
    || projection.length > 4_608 - envelopeBytes) throw new LedgerAppError("invalid-request");
  const encoded = await hardwareProposalScopeBytes(context.enrollment.roster, scope);
  const scopeHash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoded)).toHex();
  const packet = Uint8Array.of(...encoded, approval.author, ...hardwareGenerationBytes(
    review.generation), ...Uint8Array.fromHex(approval.signature), ...projection);
  try {
    const reply = await uploadZcashReview(transport, packet);
    if (reply.length !== 165 || reply.subarray(0, 32).toHex() !== scopeHash) {
      throw new LedgerAppError("invalid-response");
    }
    const commitment = reply.subarray(32, 101).toHex();
    const message = hardwareCommitmentBytes(scopeHash, hardware.number, review.generation,
      [commitment]);
    const signature = reply.subarray(101).toHex();
    if (!await verifyHardwareSigningRecord(hardware.identity, signature, message)) {
      throw new LedgerAppError("pairing-proof-failed");
    }
    return { scopeHash, commitment };
  } finally {
    packet.fill(0);
  }
}

async function finishZcashFixture(transport, attempt, peerCommitment) {
  const { generation, scopeHash, software, hardware, signer, walletHash } = attempt;
  const message = hardwareCommitmentBytes(scopeHash, software.number, generation, [peerCommitment]);
  const proof = await identitySignature(signer.identity.privateKey, message);
  const payload = Uint8Array.of(...hardwareGenerationBytes(generation),
    ...Uint8Array.fromHex(peerCommitment), ...proof);
  const reply = await exchange(transport, 0x44, { payload, timeoutMs: 90_000 });
  if (reply.length !== 96) throw new LedgerAppError("invalid-response");
  const share = reply.subarray(0, 32).toHex();
  const commitments = attempt.pair.map(seat => ({ seat, items: [
    seat === hardware.number ? attempt.commitment : peerCommitment,
  ] }));
  const record = hardwarePaymentShareBytes(scopeHash, hardware.number, generation, commitments,
    [share]);
  if (!await verifyHardwareSigningRecord(hardware.identity, reply.subarray(32).toHex(), record)) {
    throw new LedgerAppError("pairing-proof-failed");
  }
  const journal = await readLedgerTestAttempt(transport, "zcash");
  if (journal.walletHash !== walletHash || journal.generation !== generation
    || journal.status !== "consumed") throw new LedgerAppError("invalid-response");
  return share;
}

export async function beginLedgerZcashTransactionFixture(transport, context) {
  const approved = await fixtureApproval(transport, context);
  const opened = await requestFixtureCommitment(transport, context, approved);
  const attempt = { ...opened, ...approved, pair: approved.scope.pair,
    generation: context.review.generation, signer: context.signer, walletHash: context.walletHash };
  let consumed = false;
  return Object.freeze({ commitment: opened.commitment, async finish(peerCommitment) {
    if (consumed) throw new LedgerAppError("invalid-request");
    consumed = true;
    return finishZcashFixture(transport, attempt, peerCommitment);
  } });
}
