import { waitForPeer } from "./ceremony-relay.js";
import { isAuthorizedHardwareEnrollment } from "./roster.js";
import {
  hardwareCommitmentBytes, hardwareTestCommitmentPair, hardwareTestShareBytes,
  hardwareTestSigningScope, verifyHardwareSigningRecord,
} from "./signing-records.js";

const pair = [1, 2];
const generation = 1n;

async function exchangeSignedRecord(context, slot, value, message) {
  const { channel, signal, identity, peerIdentity, seat, guard } = context;
  guard();
  signal.throwIfAborted();
  const signed = await crypto.subtle.sign("Ed25519", identity.privateKey, message(seat, value));
  signal.throwIfAborted();
  await channel.publish(slot, { value, signature: new Uint8Array(signed).toHex() });
  const reply = await waitForPeer(channel, slot, signal, guard);
  const peer = 3 - seat;
  if (!await verifyHardwareSigningRecord(peerIdentity, reply.signature,
    message(peer, reply.value))) {
    throw new Error("The recovered signer’s test record could not be verified.");
  }
  guard();
  signal.throwIfAborted();
  return seat === pair[0] ? [value, reply.value] : [reply.value, value];
}

async function proveChain(context, chain, keys, wasm) {
  const { seat, roster, guard, signal } = context;
  guard();
  signal.throwIfAborted();
  const scope = await hardwareTestSigningScope({ roster, chain,
    groupKey: keys.groupKey, pair, generation });
  let nonce = new wasm.HardwareTestSigner(JSON.stringify(keys.keyPackage), seat);
  try {
    const commitments = await exchangeSignedRecord(context, chain + "/recovery-commitment",
      nonce.commitment().toHex(),
      (member, commitment) => hardwareCommitmentBytes(scope.hash, member, generation,
        [commitment]));
    const encoded = hardwareTestCommitmentPair(pair, commitments);
    // The Rust round takes ownership of the nonce as soon as finish is called.
    const active = nonce;
    nonce = null;
    const shares = await exchangeSignedRecord(context, chain + "/recovery-share",
      active.finish(encoded).toHex(),
      (member, share) => hardwareTestShareBytes(scope.hash, member, generation, commitments,
        share));
    const signature = wasm.hardwareTestAggregate(JSON.stringify(keys.publicKeyPackage),
      encoded, Uint8Array.fromHex(shares.join("")));
    if (!(signature instanceof Uint8Array) || signature.length !== 64) {
      throw new Error("The two restored test signers could not sign.");
    }
  } finally {
    nonce?.free();
  }
}

/** Exercise only the fixed non-payment messages, using key packages read from the chosen files. */
export async function rehearseHardwareRecovery(restored, context, progress) {
  const { enrollment, engines, seat } = context;
  if (!isAuthorizedHardwareEnrollment(enrollment) || !pair.includes(seat)
    || seat !== restored.seat || enrollment.roster.seats[seat - 1].identity
      !== restored.identity.publicKey) {
    throw new Error("This file is for a different signing device.");
  }
  const { roster } = enrollment;
  const peerIdentity = roster.seats[2 - seat].identity;
  const session = { ...context, roster, peerIdentity, identity: restored.identity };
  for (const chain of ["zcash", "solana"]) {
    progress(chain);
    await proveChain(session, chain, restored[chain], engines[chain]);
  }
}
