import {
  LedgerAppError,
  finishLedgerPaymentExchange,
  isVerifiedLedgerRoster,
  readLedgerAppInfo,
  readLedgerTestAttempt,
  uploadLedgerReview,
} from "./ledger-app.js";
import { verifyHardwarePaymentProposal } from "./payment-proposal.js";
import { hardwareProposalScopeBytes } from "./roster.js";
import {
  hardwareCommitmentBytes,
  hardwareGenerationBytes,
  hardwarePaymentShareBytes,
  verifyHardwareSigningRecord,
} from "./signing-records.js";

const PATH_INFO = {
  "shielded-zcash": { code: 1, bit: 1, suite: "zcash" },
  "public-solana": { code: 2, bit: 2, suite: "solana" },
  "private-solana": { code: 3, bit: 4, suite: "solana" },
};
const ROLE_CODES = { payee: 0, change: 1, dummy: 2 };

function u16Be(value) {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, value);
  return out;
}

function u32Be(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
}

function u64Be(value) {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(value));
  return out;
}

function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function toBytes(value, length) {
  const bytes = typeof value === "string" ? Uint8Array.fromHex(value) : value;
  if (!(bytes instanceof Uint8Array) || (length != null && bytes.length !== length)) {
    throw new LedgerAppError("invalid-request");
  }
  return bytes;
}

export function encodeZcashPaymentBody(tip, projection) {
  return concatBytes([u32Be(tip), toBytes(projection)]);
}

export function encodePublicSolanaPaymentBody(spec) {
  const parts = [
    toBytes(spec.payer, 32),
    toBytes(spec.recipient, 32),
    toBytes(spec.nonceAccount, 32),
    toBytes(spec.nonceValue, 32),
    toBytes(spec.nonceAuthority, 32),
    u64Be(spec.lamportsPerSignature),
    u64Be(spec.sourceBalance),
  ];
  if (spec.token) {
    parts.push(
      Uint8Array.of(1),
      toBytes(spec.token.source, 32),
      toBytes(spec.token.destination, 32),
      Uint8Array.of(spec.token.destinationBump, spec.token.destinationExists ? 1 : 0),
      u64Be(spec.token.rentExemptMinimum),
    );
  } else {
    parts.push(Uint8Array.of(0));
  }
  const message = toBytes(spec.message);
  parts.push(u16Be(message.length), message);
  return concatBytes(parts);
}

export function encodePrivateSolanaPaymentBody(spec) {
  const notes = spec.notes || [];
  const parts = [
    toBytes(spec.payer, 32),
    u64Be(spec.proposalExpiry),
    u64Be(spec.transactExpiry),
    toBytes(spec.blindingSeed, 32),
    Uint8Array.of(ROLE_CODES[spec.outputs[0]], ROLE_CODES[spec.outputs[1]]),
    toBytes(spec.payee, 99),
    u64Be(spec.amount),
    Uint8Array.of(notes.length),
  ];
  for (const note of notes) {
    parts.push(u64Be(note.amount), toBytes(note.blinding, 32));
  }
  const proposalData = toBytes(spec.proposalData);
  const transactBytes = toBytes(spec.transactBytes);
  parts.push(
    toBytes(spec.proposalAddress, 32),
    u16Be(proposalData.length),
    proposalData,
    u16Be(transactBytes.length),
    transactBytes,
  );
  return concatBytes(parts);
}

async function identitySignature(privateKey, bytes) {
  return new Uint8Array(await crypto.subtle.sign("Ed25519", privateKey, bytes));
}

function decodeBeginReply(reply, scopeHash) {
  if (reply.length < 32 + 69 + 64 || reply.subarray(0, 32).toHex() !== scopeHash) {
    throw new LedgerAppError("invalid-response");
  }
  let offset = 32;
  let count = 1;
  if (reply.length !== 32 + 69 + 64) {
    count = reply[offset++];
    if (count < 2 || reply.length !== 33 + count * 69 + 64) {
      throw new LedgerAppError("invalid-response");
    }
  }
  const commitments = [];
  for (let i = 0; i < count; i++) {
    commitments.push(reply.subarray(offset, offset + 69).toHex());
    offset += 69;
  }
  return { commitments, signature: reply.subarray(offset).toHex() };
}

function decodeFinishReply(reply, expectedCount) {
  let offset = 0;
  if (expectedCount > 1) {
    if (reply.length !== 1 + expectedCount * 32 + 64 || reply[0] !== expectedCount) {
      throw new LedgerAppError("invalid-response");
    }
    offset = 1;
  } else if (reply.length !== 32 + 64) {
    throw new LedgerAppError("invalid-response");
  }
  const shares = [];
  for (let i = 0; i < expectedCount; i++) {
    shares.push(reply.subarray(offset, offset + 32).toHex());
    offset += 32;
  }
  return { shares, signature: reply.subarray(offset).toHex() };
}

async function checkPaymentApp(transport, pathMeta, context) {
  const { enrollment, approval, review, signer, walletHash } = context;
  if (!isVerifiedLedgerRoster(enrollment, transport)) {
    throw new LedgerAppError("pairing-restart");
  }
  const info = await readLedgerAppInfo(transport);
  if (info.protocolMinor < 11 || (info.capabilities & pathMeta.bit) === 0) {
    throw new LedgerAppError("unsupported-app-version");
  }
  const state = await readLedgerTestAttempt(transport, pathMeta.suite);
  if (state.walletHash !== walletHash || state.generation + 1n !== review.generation) {
    throw new LedgerAppError("pairing-proof-failed");
  }
  const scope = await verifyHardwarePaymentProposal(enrollment, approval, review, signer.seat);
  const hardware = enrollment.roster.seats.find(member => member.kind === "hardware");
  const software = enrollment.roster.seats[signer.seat - 1];
  if (!scope.pair.includes(hardware.number) || software.identity !== signer.identity.publicKey) {
    throw new LedgerAppError("invalid-request");
  }
  return { scope, hardware, software };
}

function encodeFinishPacket(generation, items, proof) {
  const parts = [hardwareGenerationBytes(generation)];
  if (items.length > 1) parts.push(Uint8Array.of(items.length));
  for (const item of items) parts.push(Uint8Array.fromHex(item));
  parts.push(proof);
  return concatBytes(parts);
}

async function finishLivePayment(transport, attempt, peerCommitments) {
  const { generation, scopeHash, software, hardware, signer, walletHash, suite } = attempt;
  const items = Array.isArray(peerCommitments) ? peerCommitments : [peerCommitments];
  if (items.length !== attempt.commitments.length) throw new LedgerAppError("invalid-request");
  const message = hardwareCommitmentBytes(scopeHash, software.number, generation, items);
  const proof = await identitySignature(signer.identity.privateKey, message);
  const reply = await finishLedgerPaymentExchange(transport,
    encodeFinishPacket(generation, items, proof));
  const { shares, signature } = decodeFinishReply(reply, items.length);
  const commitments = attempt.pair.map(seat => ({
    seat, items: seat === hardware.number ? attempt.commitments : items,
  }));
  const record = hardwarePaymentShareBytes(scopeHash, hardware.number, generation, commitments,
    shares);
  if (!await verifyHardwareSigningRecord(hardware.identity, signature, record)) {
    throw new LedgerAppError("pairing-proof-failed");
  }
  const journal = await readLedgerTestAttempt(transport, suite);
  if (journal.walletHash !== walletHash || journal.generation !== generation
    || journal.status !== "consumed") throw new LedgerAppError("invalid-response");
  return shares;
}

export async function beginLedgerPaymentSigning(transport, context) {
  const pathMeta = PATH_INFO[context.review.path];
  if (!pathMeta) throw new LedgerAppError("invalid-request");
  const approved = await checkPaymentApp(transport, pathMeta, context);
  const encoded = await hardwareProposalScopeBytes(context.enrollment.roster, approved.scope);
  const scopeHash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoded)).toHex();
  const packet = concatBytes([
    encoded,
    Uint8Array.of(context.approval.author),
    hardwareGenerationBytes(context.review.generation),
    Uint8Array.fromHex(context.approval.signature),
    toBytes(context.body),
  ]);
  try {
    const reply = await uploadLedgerReview(transport, pathMeta.code, packet);
    const { commitments, signature } = decodeBeginReply(reply, scopeHash);
    const record = hardwareCommitmentBytes(scopeHash, approved.hardware.number,
      context.review.generation, commitments);
    if (!await verifyHardwareSigningRecord(approved.hardware.identity, signature, record)) {
      throw new LedgerAppError("pairing-proof-failed");
    }
    const attempt = {
      ...approved,
      scopeHash,
      commitments,
      pair: approved.scope.pair,
      generation: context.review.generation,
      signer: context.signer,
      walletHash: context.walletHash,
      suite: pathMeta.suite,
    };
    return {
      scopeHash,
      commitments,
      commitment: commitments[0],
      finish: peerCommitments => finishLivePayment(transport, attempt, peerCommitments),
    };
  } finally {
    packet.fill(0);
  }
}
