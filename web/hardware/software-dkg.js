import { openHardwareDkgPacket, sealHardwareDkgPacket } from "./dkg-box.js";
import { hardwareDkgTranscript, signHardwareDkgRecord, verifyHardwareDkgContribution } from
  "./dkg-records.js";
import { isAuthorizedHardwareEnrollment } from "./roster.js";

const CHAINS = new Map([
  ["zcash", { box: "zcashBox", ceremony: "zcashCeremony" }],
  ["solana", { box: "solanaBox", ceremony: "solanaCeremony" }],
]);

export function hardwareSoftwareDkgEngine(chain, engine) {
  if (chain === "zcash") {
    return {
      begin: seat => engine.dkgPart1(seat, 3, 2),
      advance: (secret, peers) => engine.dkgPart2(secret, peers),
      finish: (secret, first, second) => engine.dkgPart3(secret, first, second),
      convert: (operation, input) => engine.hardwareDkgWire(operation, input),
    };
  }
  if (chain === "solana") {
    return {
      begin: seat => engine.sol_dkg1(seat, 3, 2),
      advance: (secret, peers) => engine.sol_dkg2(secret, peers),
      finish: (secret, first, second) => engine.sol_hardware_dkg3(secret, first, second),
      convert: (operation, input) => engine.sol_hardware_dkg_wire(operation, input),
    };
  }
  throw new Error("Unknown hardware ceremony chain");
}

function requireSoftwareSeat(enrollment, chain, signer) {
  if (!isAuthorizedHardwareEnrollment(enrollment)) {
    throw new Error("Confirm the hardware roster before generating keys");
  }
  const fields = CHAINS.get(chain);
  if (!fields) throw new Error("Unknown hardware ceremony chain");
  const { identity, peerKey, seat } = signer;
  const member = enrollment.roster.seats[seat - 1];
  if (member?.kind !== "software" || member.identity !== identity.publicKey
    || member[fields.box] !== peerKey.publicKey) {
    throw new Error("The local software signer does not match the confirmed seat");
  }
  return fields;
}

function takeRoundSecrets(state, expected) {
  if (state.round !== expected) throw new Error("This ceremony round has already closed");
  const secret = state.secret;
  state.secret = "";
  state.round = 0;
  return secret;
}

function peerNumbers(roster, seat) {
  return roster.seats.map(member => member.number).filter(number => number !== seat);
}

async function hashPublicPackage(engine, document) {
  const bytes = Uint8Array.fromHex(engine.convert(
    "encode-public-package", JSON.stringify(document),
  ));
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
}

/** Runs in the owning software signer. Private artifacts are passed only to its local store. */
export function createSoftwareHardwareDkg({ enrollment, chain, signer, engine, saveLocal }) {
  const fields = requireSoftwareSeat(enrollment, chain, signer);
  const { seat, identity, peerKey } = signer;
  const { roster, rosterHash } = enrollment;
  const peers = peerNumbers(roster, seat);
  const state = { round: 1, secret: "" };
  const sign = record => signHardwareDkgRecord(identity.privateKey, roster, chain, record);
  const peerBox = number => roster.seats[number - 1][fields.box];
  const parse = (operation, payload) => JSON.parse(engine.convert(operation, payload));
  const boxScope = (sender, recipient) => ({
    chain, sender, recipient, sequence: 2, rosterHash,
    ceremonyId: roster[fields.ceremony], transcriptHash: state.transcriptHash,
  });

  async function begin() {
    takeRoundSecrets(state, 1);
    const round = JSON.parse(engine.begin(seat));
    const payload = engine.convert("encode-broadcast", JSON.stringify(round.package));
    const signed = await sign({ sender: seat, recipient: 0, round: 1, payload });
    state.secret = JSON.stringify(round.secret);
    state.broadcast = signed;
    state.round = 2;
    return signed;
  }

  async function wrapContribution(recipient, contribution) {
    const payload = Uint8Array.fromHex(engine.convert(
      "encode-contribution", JSON.stringify(contribution),
    ));
    try {
      const sealed = await sealHardwareDkgPacket(
        peerKey.privateKey, peerBox(recipient), boxScope(seat, recipient), payload,
      );
      return await sign({
        sender: seat, recipient, round: 2, transcriptHash: state.transcriptHash,
        payload: sealed.toHex(),
      });
    } finally {
      payload.fill(0);
    }
  }

  async function advance(records) {
    const secret = takeRoundSecrets(state, 2);
    if (!Array.isArray(records) || records.length !== 3) {
      throw new Error("Every signing seat must publish its hardware ceremony broadcast");
    }
    const broadcasts = records.map(record => ({ ...record }));
    const current = broadcasts[seat - 1];
    if (current?.payload !== state.broadcast.payload
      || current.signature !== state.broadcast.signature) {
      throw new Error("The hardware ceremony replaced this seat’s broadcast");
    }
    state.transcriptHash = await hardwareDkgTranscript(roster, chain, broadcasts);
    const first = Object.fromEntries(peers.map(number =>
      [number, parse("decode-broadcast", broadcasts[number - 1].payload)]));
    const round = JSON.parse(engine.advance(secret, JSON.stringify(first)));
    const outbound = await Promise.all(peers.map(number =>
      wrapContribution(number, round.outgoing[number])));
    state.first = JSON.stringify(first);
    state.secret = JSON.stringify(round.secret);
    state.round = 3;
    return outbound;
  }

  async function unwrapContribution(sender, record) {
    const payload = await verifyHardwareDkgContribution(roster, chain,
      { sender, seat, transcriptHash: state.transcriptHash }, record);
    const plaintext = await openHardwareDkgPacket(
      peerKey.privateKey, peerBox(sender), boxScope(sender, seat), payload,
    );
    try {
      return [sender, parse("decode-contribution", plaintext.toHex())];
    } finally {
      plaintext.fill(0);
    }
  }

  async function finish(records) {
    const secret = takeRoundSecrets(state, 3);
    if (!Array.isArray(records) || records.length !== 2) {
      throw new Error("Both hardware ceremony contributions are required");
    }
    const contributions = await Promise.all(peers.map((number, index) =>
      unwrapContribution(number, records[index])));
    const output = JSON.parse(engine.finish(
      secret, state.first, JSON.stringify(Object.fromEntries(contributions)),
    ));
    const publicPackageHash = await hashPublicPackage(engine, output.public_key_package);
    await saveLocal({ chain, seat, rosterHash, transcriptHash: state.transcriptHash,
      keyPackage: output.key_package, publicKeyPackage: output.public_key_package });
    return Object.freeze({ groupKey: output.group_key, publicPackageHash });
  }

  return Object.freeze({ begin, advance, finish });
}
