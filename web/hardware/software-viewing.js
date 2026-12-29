import { openHardwareDkgPacket, sealHardwareDkgPacket } from "./dkg-box.js";
import { signHardwareDkgRecord, verifyHardwareViewingRecord } from "./dkg-records.js";
import { isAuthorizedHardwareEnrollment } from "./roster.js";
import {
  deriveHardwareViewingSeed, hardwareViewingCommitment, hardwareViewingTranscript,
} from "./viewing-seed.js";

const CHAINS = new Map([
  ["zcash", ["zcashBox", "zcashCeremony"]],
  ["solana", ["solanaBox", "solanaCeremony"]],
]);

function viewSessionContext(enrollment, chain, signer, dkgTranscript) {
  const fields = CHAINS.get(chain);
  if (!fields || !isAuthorizedHardwareEnrollment(enrollment)) {
    throw new Error("Confirm the hardware ceremony before preparing receiving addresses");
  }
  const { roster, rosterHash } = enrollment;
  const [boxField, idField] = fields;
  const member = roster.seats[signer.seat - 1];
  if (member?.kind !== "software" || member.identity !== signer.identity.publicKey
    || member[boxField] !== signer.peerKey.publicKey) {
    throw new Error("The local software signer does not match the confirmed seat");
  }
  return {
    roster, boxField, binding: {
      chain, rosterHash, ceremonyId: roster[idField], transcriptHash: dkgTranscript,
    },
  };
}

function snapshot(records, count) {
  if (!Array.isArray(records) || records.length !== count) {
    throw new Error("Every signing seat must participate in receiving-key agreement");
  }
  return records.map(record => ({ ...record }));
}

function viewingBoxScope(binding, transcriptHash, sender, recipient) {
  return { ...binding, sender, recipient, transcriptHash, sequence: 3 };
}

async function verifiedCommitments(roster, chain, transcriptHash, records) {
  const validated = await Promise.all(snapshot(records, 3).map((record, index) =>
    verifyHardwareViewingRecord(roster, chain, {
      round: 3, sender: index + 1, recipient: 0, transcriptHash,
    }, record)));
  return validated.map(bytes => bytes.toHex());
}

/** The local callback must consume the derived viewing seed before resolving. */
export function createSoftwareViewingSession({
  enrollment, chain, signer, dkgTranscript, useViewingSeed,
}) {
  const { roster, boxField, binding } = viewSessionContext(
    enrollment, chain, signer, dkgTranscript,
  );
  const { seat, identity, peerKey } = signer;
  const peerSeats = roster.seats.map(member => member.number).filter(number => number !== seat);
  const peerBox = number => roster.seats[number - 1][boxField];
  const sign = record => signHardwareDkgRecord(identity.privateKey, roster, chain, record);
  let secret;
  let transcript;
  let commitments;
  let localCommitment;
  let phase = 1;

  function take(expected) {
    if (phase !== expected) throw new Error("This viewing-key round has already closed");
    phase = 0;
  }

  const boxScope = (sender, recipient) =>
    viewingBoxScope(binding, transcript, sender, recipient);

  function abandon() {
    phase = 0;
    secret?.fill(0);
    secret = undefined;
  }

  async function begin() {
    take(1);
    secret = crypto.getRandomValues(new Uint8Array(32));
    try {
      const payload = await hardwareViewingCommitment(binding, seat, secret);
      localCommitment = payload;
      const record = await sign({ sender: seat, recipient: 0, round: 3,
        transcriptHash: dkgTranscript, payload });
      phase = 2;
      return record;
    } catch (error) {
      abandon();
      throw error;
    }
  }

  async function reveal(records) {
    take(2);
    try {
      commitments = await verifiedCommitments(roster, chain, dkgTranscript, records);
      if (commitments[seat - 1] !== localCommitment) {
        throw new Error("The hardware ceremony replaced this seat’s viewing commitment");
      }
      transcript = await hardwareViewingTranscript(binding, commitments);
      const outgoing = await Promise.all(peerSeats.map(async recipient => {
        const ciphertext = await sealHardwareDkgPacket(
          peerKey.privateKey, peerBox(recipient), boxScope(seat, recipient), secret,
        );
        return sign({ sender: seat, recipient, round: 4, transcriptHash: transcript,
          payload: ciphertext.toHex() });
      }));
      phase = 3;
      return outgoing;
    } catch (error) {
      abandon();
      throw error;
    }
  }

  async function revealFrom(sender, record) {
    const packet = await verifyHardwareViewingRecord(roster, chain, {
      round: 4, sender, recipient: seat, transcriptHash: transcript,
    }, record);
    return openHardwareDkgPacket(
      peerKey.privateKey, peerBox(sender), boxScope(sender, seat), packet,
    );
  }

  async function finish(records) {
    take(3);
    const received = [];
    let seed;
    try {
      const incoming = snapshot(records, 2);
      for (const [index, sender] of peerSeats.entries()) {
        received[sender - 1] = await revealFrom(sender, incoming[index]);
      }
      received[seat - 1] = secret;
      seed = await deriveHardwareViewingSeed(binding, commitments.map((commitment, index) =>
        ({ commitment, secret: received[index] })));
      return await useViewingSeed(seed);
    } finally {
      received.forEach(bytes => bytes.fill(0));
      seed?.fill(0);
      abandon();
    }
  }

  return Object.freeze({ begin, reveal, finish, abort: abandon });
}
