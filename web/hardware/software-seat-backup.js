import { hardwareSoftwareDkgEngine } from "./software-dkg.js";
import { deriveSoftwareReceivingHash } from "./software-receiving.js";
import {
  isAuthorizedHardwareEnrollment, verifyArchivedHardwareRoster, verifyHardwareChainReceipts,
} from "./roster.js";
import { restoreSoftwareIdentity } from "./software-identity.js";

const kind = "zigs-hardware-software-seat";
const chains = ["zcash", "solana"];
export const HARDWARE_BACKUP_MAX_BYTES = 64_000;
const seedPattern = /^[0-9a-f]{64}$/;

function softwareMember(enrollment, seat) {
  const member = enrollment.roster.seats[seat - 1];
  if (member?.kind !== "software") throw new Error("The selected seat is a hardware device");
  return member;
}

function readPayload(text) {
  if (typeof text !== "string" || text.length > HARDWARE_BACKUP_MAX_BYTES) {
    throw new Error("The software seat backup is too large");
  }
  return JSON.parse(text);
}

function requireEnrollment(payload, context) {
  const { enrollment, seat } = context;
  const member = softwareMember(enrollment, seat);
  const expected = { kind, v: 1, seat: member.number,
    walletId: enrollment.roster.walletId, rosterHash: enrollment.rosterHash };
  const mismatched = Object.entries(expected).some(([field, value]) => payload?.[field] !== value);
  if ((context.walletId && context.walletId !== expected.walletId)
    || mismatched || !payload.chains || typeof payload.seed !== "string"
    || !seedPattern.test(payload.seed)) {
    throw new Error("The backup does not match the enrolled software seat");
  }
  return member;
}

function snapshotChain(stages, chain) {
  const stage = stages[chain];
  return { keyPackage: stage.keyPackage, publicKeyPackage: stage.publicKeyPackage,
    viewingSeed: stage.viewingSeed.toHex(), receipt: {
      publicPackageHash: stage.receipt.publicPackageHash,
      receivingAddressesHash: stage.receipt.receivingAddressesHash,
    }, signatures: stage.signatures.map(({ seat, signature }) => ({ seat, signature })) };
}

async function verifyChain(payload, context, chain) {
  const saved = payload.chains[chain] ?? {};
  if (typeof saved.viewingSeed !== "string" || !seedPattern.test(saved.viewingSeed)) {
    throw new Error("The backup is missing the viewing record for " + chain);
  }
  const wasm = context.engines[chain];
  const engine = hardwareSoftwareDkgEngine(chain, wasm);
  const groupKey = engine.convert("verify-local-package", JSON.stringify({
    seat: payload.seat, keyPackage: saved.keyPackage, publicKeyPackage: saved.publicKeyPackage,
  }));
  const bytes = Uint8Array.fromHex(engine.convert("encode-public-package",
    JSON.stringify(saved.publicKeyPackage)));
  const publicPackageHash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
  const seed = Uint8Array.fromHex(saved.viewingSeed);
  try {
    const receivingAddressesHash = await deriveSoftwareReceivingHash(wasm, chain, saved,
      groupKey, seed);
    const receipt = { publicPackageHash, receivingAddressesHash };
    const recorded = saved.receipt ?? {};
    if (publicPackageHash !== recorded.publicPackageHash
      || receivingAddressesHash !== recorded.receivingAddressesHash
      || !await verifyHardwareChainReceipts(context.enrollment.roster, chain, receipt,
        saved.signatures)) {
      throw new Error("The restored " + chain + " keys do not match the signed wallet receipt");
    }
    return Object.freeze({ ...saved, groupKey });
  } finally {
    seed.fill(0);
  }
}

async function validate(text, context) {
  const payload = readPayload(text);
  const archive = await verifyArchivedHardwareRoster(
    payload.roster, payload.consents, context.rosterHash ?? context.enrollment?.rosterHash,
  );
  const verified = { ...context, enrollment: archive };
  const member = requireEnrollment(payload, verified);
  const seed = Uint8Array.fromHex(payload.seed);
  try {
    const identity = await restoreSoftwareIdentity(seed, member.identity);
    const keys = await Promise.all(chains.map(chain => verifyChain(payload, verified, chain)));
    return Object.freeze({ seat: member.number, identity, zcash: keys[0], solana: keys[1] });
  } finally {
    seed.fill(0);
  }
}

/** Used within the local custodian. Seal the verified payload before any file or vault write. */
export async function prepareHardwareSoftwareSeat(input, context) {
  const { enrollment, seat } = context;
  if (!isAuthorizedHardwareEnrollment(enrollment)) {
    throw new Error("Open the verified wallet before backing up a software seat");
  }
  softwareMember(enrollment, seat);
  const payload = JSON.stringify({ kind, v: 1, seat, walletId: enrollment.roster.walletId,
    rosterHash: enrollment.rosterHash, roster: enrollment.roster, consents: enrollment.consents,
    seed: input.seed.toHex(),
    chains: Object.fromEntries(chains.map(chain => [chain, snapshotChain(input.chains, chain)])) });
  await validate(payload, context);
  return payload;
}

/** Read the verified software record after the caller has opened the app vault. */
export function verifyHardwareSoftwareSeatPayload(payload, context) {
  return validate(payload, context);
}

/** Encrypt a locally verified seat record and confirm exact readback. */
export async function sealVerifiedHardwareSeatPayload(payload, cipher, passphrase) {
  const password = passphrase.normalize("NFC");
  const sealed = await cipher("backupSeal", password, payload);
  const reopened = await cipher("backupOpen", password, sealed);
  if (sealed.length > HARDWARE_BACKUP_MAX_BYTES || reopened !== payload) {
    throw new Error("The software seat backup could not be verified");
  }
  return sealed;
}

export async function sealHardwareSoftwareSeat(input, context, passphrase) {
  const payload = await prepareHardwareSoftwareSeat(input, context);
  return sealVerifiedHardwareSeatPayload(payload, context.cipher, passphrase);
}

/** Release restored material only after both chain packages and roster receipts verify. */
export async function openHardwareSoftwareSeat(file, context, passphrase) {
  const { enrollment, rosterHash } = context;
  const expected = isAuthorizedHardwareEnrollment(enrollment) ? enrollment.rosterHash : rosterHash;
  if (typeof expected !== "string" || !seedPattern.test(expected)) {
    throw new Error("Confirm the saved wallet roster before opening a software backup");
  }
  if (typeof file !== "string" || file.length > HARDWARE_BACKUP_MAX_BYTES) {
    throw new Error("The software seat backup is too large");
  }
  const plaintext = await context.cipher("backupOpen", passphrase.normalize("NFC"), file);
  return validate(plaintext, { ...context, rosterHash: expected });
}
