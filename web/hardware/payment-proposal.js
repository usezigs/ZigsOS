import { hardwareProposalScopeBytes, isAuthorizedHardwareEnrollment } from "./roster.js";
import {
  hardwareGenerationBytes, hardwarePaymentAuthorBytes, verifyHardwareSigningRecord,
} from "./signing-records.js";

function enrolledMember(enrollment, seat) {
  if (!isAuthorizedHardwareEnrollment(enrollment)) {
    throw new Error("The hardware wallet roster is unverified.");
  }
  const member = enrollment.roster.seats[seat - 1];
  if (!member || member.number !== seat) throw new Error("This signing device is not enrolled.");
  return member;
}

function softwareAuthor(enrollment, seat) {
  const author = enrolledMember(enrollment, seat);
  if (author.kind !== "software") throw new Error("Start this payment on a software device.");
  return author;
}

function sameReview(scope, review) {
  const same = ["path", "groupKeyHash", "transactionDigest"]
    .every(field => scope[field] === review[field]);
  return same && scope.generation === hardwareGenerationBytes(review.generation).toHex();
}

function scopeSnapshot(value) {
  const { path, proposalId, attemptId, groupKeyHash, transactionDigest, pair, generation } = value;
  if (!Array.isArray(pair) || pair.length !== 2) throw new Error("Select two signing devices.");
  return Object.freeze({ path, proposalId, attemptId, groupKeyHash, transactionDigest,
    pair: Object.freeze([pair[0], pair[1]]), generation });
}

const randomId = () => crypto.getRandomValues(new Uint8Array(32)).toHex();

async function authorMessage(enrollment, scope, seat, generation) {
  const bytes = await hardwareProposalScopeBytes(enrollment.roster, scope);
  return hardwarePaymentAuthorBytes(bytes, seat, generation);
}

/** The local wallet engine supplies the independently reviewed digest and current generation. */
export async function createHardwarePaymentProposal(enrollment, review, pair, signer) {
  const author = softwareAuthor(enrollment, signer.seat);
  if (author.identity !== signer.identity.publicKey) throw new Error("Unexpected payment author.");
  const { path, groupKeyHash, transactionDigest, generation } = review;
  const expectedGeneration = hardwareGenerationBytes(generation).toHex();
  const scope = scopeSnapshot({ path, groupKeyHash, transactionDigest, pair,
    generation: expectedGeneration,
    proposalId: randomId(), attemptId: randomId() });
  const message = await authorMessage(enrollment, scope, author.number, generation);
  const proof = await crypto.subtle.sign("Ed25519", signer.identity.privateKey, message);
  const signature = new Uint8Array(proof).toHex();
  if (!await verifyHardwareSigningRecord(author.identity, signature, message)) {
    throw new Error("This device could not authorize the payment.");
  }
  return Object.freeze({ scope, author: author.number, signature });
}

/** Check the roster, selected pair and exact locally reviewed payment before starting a round. */
export async function verifyHardwarePaymentProposal(enrollment, record, review, localSeat) {
  enrolledMember(enrollment, localSeat);
  const { author: seat, signature } = record;
  const author = softwareAuthor(enrollment, seat);
  const scope = scopeSnapshot(record.scope);
  const generation = review.generation;
  if (!scope.pair.includes(localSeat) || !sameReview(scope, review)) {
    throw new Error("This approval does not match the reviewed payment and signing devices.");
  }
  const message = await authorMessage(enrollment, scope, author.number, generation);
  if (!await verifyHardwareSigningRecord(author.identity, signature, message)) {
    throw new Error("The payment author could not be verified.");
  }
  return scope;
}
