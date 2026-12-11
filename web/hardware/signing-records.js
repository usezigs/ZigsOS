import { hardwareProposalScopeBytes, hardwareRosterBytes } from "./roster.js";

const utf8 = new TextEncoder();
const authorDomain = utf8.encode("Zigs_HardwareProposalAuthor_v1\0");
const paymentAuthorDomain = utf8.encode("Zigs_HardwarePaymentAuthor_v1\0");
const roundDomain = utf8.encode("Zigs_HardwareFrostRound_v1\0");
const testShareDomain = utf8.encode("Zigs_HardwareTestShare_v1\0");
const suites = new Map([
  ["zcash", [1, "shielded-zcash", utf8.encode("Zigs_Flex_Zcash_NON_TX_Test_v1\0")]],
  ["solana", [2, "public-solana", Uint8Array.of(
    0xff, ...utf8.encode("Zigs_Flex_Solana_FROST_Test_v1\0"),
  )]],
]);
const reservedWallet = "42".repeat(10);
const field = (value, size) => {
  if (typeof value !== "string" || value.length !== size * 2 || !/^[0-9a-f]+$/.test(value)) {
    throw new Error("Invalid signing record field");
  }
  return Uint8Array.fromHex(value);
};

function append(...items) {
  return Uint8Array.of(...items.flatMap(item => Array.from(item)));
}

const digest = async data => new Uint8Array(await crypto.subtle.digest("SHA-256", data)).toHex();

export function hardwareGenerationBytes(generation) {
  if (typeof generation !== "bigint" || generation < 1n || generation > 0xffff_ffff_ffff_ffffn) {
    throw new Error("Invalid signing attempt generation");
  }
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, generation);
  return bytes;
}

function seatByte(seat) {
  if (![1, 2, 3].includes(seat)) throw new Error("Invalid signing seat");
  return Uint8Array.of(seat);
}

export function hardwareProposalAuthorBytes(scope, seat) {
  if (!(scope instanceof Uint8Array) || scope.length !== 188) {
    throw new Error("Invalid signing proposal scope");
  }
  return append(authorDomain, seatByte(seat), scope);
}

/** Authorize this exact payment and the device's current signing generation. */
export function hardwarePaymentAuthorBytes(scope, seat, generation) {
  if (!(scope instanceof Uint8Array) || scope.length !== 188) {
    throw new Error("Invalid signing proposal scope");
  }
  return append(paymentAuthorDomain, seatByte(seat), hardwareGenerationBytes(generation), scope);
}

export function hardwareCommitmentBytes(scopeHash, seat, generation, commitments) {
  if (!Array.isArray(commitments) || commitments.length < 1 || commitments.length > 4) {
    throw new Error("Invalid signing commitments");
  }
  return append(roundDomain, field(scopeHash, 32), Uint8Array.of(1), seatByte(seat),
    hardwareGenerationBytes(generation), Uint8Array.of(commitments.length),
    ...commitments.map(value => field(value, 69)));
}

/** The packet authenticates both selected commitments and the shares in action order. */
export function hardwarePaymentShareBytes(scope, seat, generation, commitments, shares) {
  const count = Array.isArray(shares) ? shares.length : 0;
  if (![1, 2, 3, 4].includes(count) || !Array.isArray(commitments) || commitments.length !== 2) {
    throw new Error("The payment signing package is incomplete");
  }
  const [first, second] = commitments;
  if (!(first.seat < second.seat) || ![first.seat, second.seat].includes(seat)) {
    throw new Error("The payment signing pair does not match");
  }
  const packageBytes = commitments.map(({ seat: member, items }) => {
    if (!Array.isArray(items) || items.length !== count) {
      throw new Error("The payment signing package is incomplete");
    }
    return append(seatByte(member), ...items.map(value => field(value, 69)));
  });
  return append(roundDomain, field(scope, 32), Uint8Array.of(2), seatByte(seat),
    hardwareGenerationBytes(generation), Uint8Array.of(count), ...packageBytes,
    ...shares.map(value => field(value, 32)));
}

export function hardwareTestShareBytes(scope, seat, generation, commitments, share) {
  if (!Array.isArray(commitments) || commitments.length !== 2) {
    throw new Error("The selected signing pair is incomplete");
  }
  return append(testShareDomain, field(scope, 32), seatByte(seat),
    hardwareGenerationBytes(generation), ...commitments.map(value => field(value, 69)),
    field(share, 32));
}

export function hardwareTestSuite(chain) {
  const suite = suites.get(chain);
  if (!suite) throw new Error("Unknown hardware test chain");
  return suite[0];
}

/** Rebuild the reserved wallet's non-transaction probe scope from independent inputs. */
export async function hardwareTestSigningScope({ roster, chain, groupKey, pair, generation }) {
  if (roster.walletId !== reservedWallet) throw new Error("Expected the disposable test wallet");
  const suiteId = Uint8Array.of(hardwareTestSuite(chain));
  const [, path, message] = suites.get(chain);
  const rosterHash = await digest(hardwareRosterBytes(roster));
  const [proposalId, attemptId, groupKeyHash, transactionDigest] = await Promise.all([
    digest(append(utf8.encode("Zigs_TestSigningProposal_v1\0"), suiteId)),
    digest(append(utf8.encode("Zigs_TestSigningAttempt_v1\0"), suiteId,
      field(rosterHash, 32), seatByte(pair[0]), seatByte(pair[1]),
      hardwareGenerationBytes(generation))),
    digest(field(groupKey, 32)),
    digest(message),
  ]);
  const bytes = await hardwareProposalScopeBytes(roster, {
    path, proposalId, attemptId, groupKeyHash, transactionDigest, pair,
  });
  return Object.freeze({ bytes: bytes.toHex(), hash: await digest(bytes) });
}

export async function verifyHardwareSigningRecord(identity, signature, message) {
  const key = await crypto.subtle.importKey("raw", field(identity, 32), "Ed25519", false,
    ["verify"]);
  return crypto.subtle.verify("Ed25519", key, field(signature, 64), message);
}

export function hardwareTestCommitmentPair(pair, commitments) {
  return append(seatByte(pair[0]), field(commitments[0], 69),
    seatByte(pair[1]), field(commitments[1], 69));
}
