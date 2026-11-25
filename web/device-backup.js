// The device envelope carries the existing allowlisted chain payloads. It contains one seat,
// never several signing participants. Encryption remains the engine's zigs-backup envelope.
import { shareShape } from "./util.js";

export const DEVICE_BACKUP_KIND = "zigs-device-backup";
export const SOL_BACKUP_KIND = "zigs-sol-backup";
export const SOL_LABELS = ["devnet", "mainnet-plain", "mainnet-private"];
const object = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const hex = (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const signedHistory = (v) => Array.isArray(v) && v.length === 2
  && typeof v[0] === "string" && typeof v[1] === "string";

/** The Solana fields shared by the file exporter and the read-only backup check. */
export function solBackupPart(s, gid, seat) {
  return { kind: SOL_BACKUP_KIND, group: gid, seat, cluster: s.cluster ?? "devnet",
    keyPackage: s.keyPackage, publicKeyPackage: s.publicKeyPackage,
    groupKey: s.groupKey, solSeed: s.solSeed,
    ...(s.keyPackage.min_signers === 1 ? { feeSeed: s.feeSeed } : {}),
    ...(s.proveLocal === true ? { proveLocal: true } : {}) };
}

export function validSolBackup(b) {
  return object(b) && b.kind === SOL_BACKUP_KIND && typeof b.group === "string"
    && Number.isInteger(b.seat) && b.seat >= 1 && b.seat <= 7
    && SOL_LABELS.includes(b.cluster) && hex(b.solSeed) && hex(b.groupKey)
    && shareShape(b.keyPackage) && object(b.publicKeyPackage)
    && (b.keyPackage.min_signers === 1 ? hex(b.feeSeed) : b.feeSeed === undefined)
    && (b.proveLocal === undefined || b.proveLocal === true);
}

/** Validate every child before staging any share. Chain-specific wallet checks still follow. */
export function readDeviceBackup(b) {
  if (!object(b) || b.kind !== DEVICE_BACKUP_KIND
    || !(b.version === 1 && b.pairing === undefined || b.version === 2 && object(b.pairing)
      && signedHistory(b.pairing.local) && signedHistory(b.pairing.peer))
    || typeof b.group !== "string" || !Number.isInteger(b.seat) || b.seat < 1 || b.seat > 7
    || !object(b.zcash) || b.zcash.kind !== "zigs-key-share"
    || !object(b.zcash.secret) || !shareShape(b.zcash.secret.keyPackage)
    || b.zcash.group !== b.group || b.zcash.seat !== b.seat
    || (b.solana !== undefined && (!validSolBackup(b.solana)
      || b.solana.group !== b.group || b.solana.seat !== b.seat))) {
    throw new Error("This device backup is damaged, unsupported, or contains parts from different wallets or devices. It was not used.");
  }
  return b;
}

export function deviceBackup(zcash, solana, pairing) {
  return readDeviceBackup({ kind: DEVICE_BACKUP_KIND, version: pairing ? 2 : 1, group: zcash.group,
    seat: zcash.seat, zcash, ...(solana ? { solana } : {}), ...(pairing ? { pairing } : {}) });
}
