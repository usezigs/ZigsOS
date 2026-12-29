// Read-only saved-file checks. This module has no storage, restore or network capabilities.
import { canonical, samePackages, shareShape } from "./util.js";
import { DEVICE_BACKUP_KIND, readDeviceBackup, SOL_LABELS } from "./device-backup.js";
export { SOL_LABELS } from "./device-backup.js";

export const MAX_CHECK_BYTES = 1000000;
const WRONG = "This is not the saved recovery file for this device, wallet and network. "
  + "No key shares were changed.";
const inputError = (message, checkInput) => Object.assign(new Error(message), { checkInput });
const object = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const same = (a, b) => a !== undefined && b !== undefined && canonical(a) === canonical(b);
const fits = (a, b) => shareShape(a) && same(a, b);
const secretFields = ["vaultSk", "boxSk", "signSk", "version", "room"];
const heldFieldsMatch = (a, b) => secretFields.every((key) => b[key] === undefined
  || same(a[key], b[key]));
const zecChecks = [
  (f, e) => object(f.secret) && object(e.secret),
  (f, e) => fits(f.secret.keyPackage, e.secret.keyPackage),
  (f, e) => samePackages([f.secret.publicKeyPackage, e.secret.publicKeyPackage]),
  (f, e) => same(f.secret.groupKey, e.secret.groupKey),
  (f, e) => f.key === e.key,
  (f, e) => f.threshold === e.threshold && f.of === e.of,
  (f, e) => object(f.wallet) && object(e.wallet),
  (f, e) => f.wallet.address === e.wallet.address,
  (f, e) => (f.wallet.network ?? null) === (e.wallet.network ?? null),
  (f, e) => heldFieldsMatch(f.secret, e.secret),
];
// The labels of a Solana backup file: the pool on Devnet, the plain wallet on mainnet and the
// private wallet on mainnet. This module is eager and cannot read /sol, so a test ties the list
// to the wasm.
const solChecks = [
  (f, e) => f.cluster === e.cluster && SOL_LABELS.includes(e.cluster),
  (f, e) => fits(f.keyPackage, e.keyPackage),
  (f, e) => samePackages([f.publicKeyPackage, e.publicKeyPackage]),
  (f, e) => same(f.groupKey, e.groupKey) && same(f.solSeed, e.solSeed),
  (f, e) => f.feeSeed === e.feeSeed,
  (f, e) => e.proveLocal !== true || f.proveLocal === true,
];
const kinds = new Map([["zigs-key-share", zecChecks], ["zigs-sol-backup", solChecks]]);

function validateDeviceFile(file) {
  try { readDeviceBackup(file); } catch { throw inputError(WRONG, "file"); }
}

function checkDeviceFiles(file, expected) {
  validateDeviceFile(expected);
  if (file.group !== expected.group || file.seat !== expected.seat
    || !!file.solana !== !!expected.solana) throw inputError(WRONG, "file");
  checkBackupPayload(file.zcash, expected.zcash);
  if (expected.solana) checkBackupPayload(file.solana, expected.solana);
  return true;
}

function checkShare(file, expected) {
  const checks = kinds.get(expected.kind);
  if (!checks || file.kind !== expected.kind || file.group !== expected.group
      || file.seat !== expected.seat) throw inputError(WRONG, "file");
  if (!checks.every((check) => check(file, expected))) throw inputError(WRONG, "file");
  return true;
}

/** Compare the decrypted file with a snapshot of the existing, verified local share. */
export function checkBackupPayload(file, expected) {
  if (!object(file) || !object(expected)) throw inputError(WRONG, "file");
  if (file.kind === DEVICE_BACKUP_KIND) {
    validateDeviceFile(file);
    if (expected.kind === DEVICE_BACKUP_KIND) return checkDeviceFiles(file, expected);
    file = expected.kind === "zigs-key-share" ? file.zcash : file.solana;
    if (!object(file)) throw inputError(WRONG, "file");
  }
  return checkShare(file, expected);
}

async function encryptedText(file) {
  if (!file || file.size > MAX_CHECK_BYTES) {
    throw inputError("Choose a Zigs recovery file smaller than 1 MB.", "file");
  }
  const text = await file.text();
  if (new TextEncoder().encode(text).length > MAX_CHECK_BYTES) {
    throw inputError("This recovery file is too large.", "file");
  }
  let outer;
  try { outer = JSON.parse(text); }
  catch { throw inputError("Choose the encrypted .zigsbackup file you saved.", "file"); }
  if (!object(outer) || outer.kind !== "zigs-backup") {
    throw inputError("This is not an encrypted Zigs recovery file. "
      + "Save an encrypted backup, then reopen that file.", "file");
  }
  return text;
}

async function openedPayload(passphrase, text, open) {
  try { return JSON.parse(await open(passphrase, text)); }
  catch {
    throw inputError("The file could not be opened. Check the passphrase for this file, "
      + "or choose a different saved file. No key shares were changed.", "passphrase");
  }
}

/** Only an encrypted, reopened file counts. `open` is the existing backupOpen engine call. */
export async function checkSavedBackup(file, passphrase, expected, open) {
  return checkBackupPayload(await openSavedBackup(file, passphrase, open), expected);
}

export async function openSavedBackup(file, passphrase, open) {
  if (!passphrase) {
    throw inputError("Enter the passphrase you saved separately from this file.", "passphrase");
  }
  const text = await encryptedText(file);
  return openedPayload(passphrase, text, open);
}
