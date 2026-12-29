// The allowlisted Solana payload and legacy second-file support (ZOLANA.md 4.3). The encrypted
// backup includes an independent fee seed when the wallet needs one approval. Older wallets
// derive their fee key from the signing share. Nonces and snapshots stay out of every file.
import { SOL_BACKUP_KIND, solBackupPart, validSolBackup } from "../device-backup.js";
import { backupName } from "../util.js";
import { agreement, fitsLocal } from "./ceremony.js";
import { COLLECTIONS } from "./docs.js";
import { feeMismatch, mismatchText, publishedFee, readyFee } from "./fee.js";
import { holdsShare, localStop, putSol, refuseStopped, solOf, stopOf } from "./secrets.js";
import { isPlain, labelOf } from "./wallet.js";

export const KIND = SOL_BACKUP_KIND;
const NOT_A_BACKUP = "This file is not a Zigs Solana backup.";
const NOT_ENCRYPTED = "This Solana backup file is not encrypted. Make a new encrypted backup.";
const NO_FIT = "This Solana backup does not fit this wallet. It was not used.";
const WAIT_MS = 20000;

// The pin of local proving (SOL-4): a restored seat proves on its device without the server.
const pinOf = (part) => (part.proveLocal === true ? { proveLocal: true } : {});

/** The plain text of the backup of seat `i`. */
export function backupText(host, gid, i) {
  const s = solOf(host, gid, i);
  return JSON.stringify({ ...solBackupPart(s, gid, i), groupName: host.state.g.name });
}

const POOL_FILE_WORDS =
  "The file holds your Solana key share and the secret that gives the Solana viewing and " +
  "proving keys. Anyone who has the file and the " +
  "passphrase can sign as this device on Solana and spend the SOL of its fee address.";
const PLAIN_FILE_WORDS =
  "The file holds your Solana key share. Anyone who has the file and the passphrase can sign " +
  "as this device for the funds at the group address. They can also spend the SOL of its fee " +
  "address.";

// Restore needs a signed fee address to verify an independently generated seed.
function checkBackupFee(c, i) {
  if (solOf(c.host, c.gid, i).keyPackage?.min_signers === 1) readyFee(c, i);
}

/** The words and the save call of the backup dialog of seat `i`. */
export function backupWords(c, i) {
  const { host, gid } = c;
  refuseStopped(c);
  checkBackupFee(c, i);
  return {
    title: "Back up the Solana part of device " + i,
    scope: { gid, cluster: c.wallet?.cluster },
    pass:
      "This passphrase opens your Solana key share. Zigs cannot recover it. Write it down " +
      "and keep it apart from the file. It is a second file with its own passphrase.",
    file: isPlain(c) ? PLAIN_FILE_WORDS : POOL_FILE_WORDS,
    async save(pass) {
      refuseStopped(c);
      if (!holdsShare(solOf(host, gid, i)))
        throw new Error("Device " + i + " has no Solana part yet.");
      checkBackupFee(c, i);
      const name = backupName(host.state.g.name + " solana", i);
      if (!(await host.sealAndSave(pass, backupText(host, gid, i), name))) return false;
      // The flag makes the backup note of the wallet stop asking for this file.
      await putSol(host, gid, i, { backupSaved: true });
      return true;
    },
  };
}

function readFile(b) {
  if (!validSolBackup(b)) throw new Error(NOT_A_BACKUP);
  return b;
}

const loaded = (c, gid) => c.gid === gid && COLLECTIONS.every((n) => c.loaded[n]) && c.wait === 0;
const REFUSE = (text) => ({ refuse: text });
const WAIT = (text) => ({ wait: text });

// Each check answers a verdict that stops the restore, or null to go on. Order matters.
const noSeat = (c, f) =>
  !c.host.sec(f.group, f.seat) &&
  REFUSE(
    "This browser holds no device " +
      f.seat +
      " of this wallet. Restore the device first, then open the Solana backup.",
  );
function notLoaded(c, f) {
  const current = c.host.state.gid === f.group && c.host.state.g;
  if (current && loaded(c, f.group)) return null;
  // A saved stop on this wallet is definitive even while its documents are loading.
  const reason = current && localStop(c.host, f.group);
  if (reason) return REFUSE(reason);
  return WAIT("The wallet did not load in time. Open it, then open the file again.");
}
const otherLabel = (c, f) =>
  f.cluster !== labelOf(c) &&
  REFUSE("This Solana backup is for another network or mode. It was not used.");
const stopped = (c) => {
  const text = stopOf(c);
  return !!text && REFUSE(text);
};
const notSettled = (c, f) =>
  (!c.host.localSeats().includes(f.seat) || c.host.seatCheck(f.seat) !== true) &&
  WAIT(
    "Device " + f.seat + " must show Address checked " + "before its Solana part can be restored.",
  );
const noDone = (c, f) =>
  !c.docs.soldone[f.seat] &&
  REFUSE("This wallet has no published Solana " + "key for device " + f.seat + ".");
// A copy that dropped its stale round 1 for another copy of the seat keeps only that mark: its
// part is empty, so the file of the finished copy restores into it.
const EMPTY_MARKS = new Set(["otherCopy"]);
const hasData = (c, f) =>
  Object.keys(solOf(c.host, f.group, f.seat)).some((k) => !EMPTY_MARKS.has(k)) &&
  REFUSE("Device " + f.seat + " already has Solana data in this browser, so it was not restored.");
const noFit = (c, f) =>
  (!fitsLocal(c, f.seat, f, c.docs.soldone[f.seat]) || agreement(c).state === "differ") &&
  REFUSE(NO_FIT);
// fitsLocal compares the share with the published data, not with its own public share.
const badShare = (c, f) =>
  !c.W.sol_share_fits(JSON.stringify(f.keyPackage)) &&
  REFUSE("The key share in this Solana backup is damaged. It was not used.");
function badFee(c, f) {
  if (f.keyPackage.min_signers !== c.host.state.g.t) return REFUSE(NO_FIT);
  if (f.keyPackage.min_signers !== 1) return null;
  const pinned = publishedFee(c, f.seat);
  if (!pinned) return WAIT("The Solana fee address for this device is not available yet.");
  return c.W.sol_fee_public(f.feeSeed) !== pinned && REFUSE(NO_FIT);
}
const CHECKS = [noSeat, notLoaded, otherLabel, stopped, notSettled, noDone, hasData, noFit,
  badShare, badFee];

/** What a restore of `f` may do now: { ok }, { wait: why } or { refuse: why }. */
function verdict(c, f) {
  for (const check of CHECKS) {
    const stop = check(c, f);
    if (stop) return stop;
  }
  return { ok: true };
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function settle(c, f) {
  const end = Date.now() + WAIT_MS;
  for (;;) {
    c.refresh();
    const v = verdict(c, f);
    if (!v.wait || Date.now() > end) return v;
    await sleep(150);
  }
}

function restoredSolanaPart(f) {
  return {
    keyPackage: f.keyPackage,
    publicKeyPackage: f.publicKeyPackage,
    groupKey: f.groupKey,
    solSeed: f.solSeed,
    ...(f.feeSeed === undefined ? {} : { feeSeed: f.feeSeed }),
    cluster: f.cluster, // the verdict above proved it equal to the label of the wallet
    doneSent: true,
    otherCopy: null,
    backupSaved: true,
    restored: true,
    ...pinOf(f),
  };
}

/**
 * Restores the Solana part of a seat from the decrypted file `b`. It opens the wallet, waits for
 * its documents, and stores the part only when the key share equals the soldone document of the
 * seat and solSeed gives the published keys and address. Throws a clear text when it refuses.
 */
export async function restoreSolana(c, b, encrypted) {
  if (!encrypted) throw new Error(NOT_ENCRYPTED);
  const f = readFile(b),
    { host } = c,
    early = verdict(c, f);
  if (early.refuse) throw new Error(early.refuse);
  if (host.state.gid !== f.group) host.openGroup(f.group);
  const v = await settle(c, f);
  if (!v.ok) throw new Error(v.refuse ?? v.wait);
  const part = restoredSolanaPart(f);
  if (!(await putSol(host, f.group, f.seat, part))) {
    throw new Error("This browser could not save the restored Solana part.");
  }
  const text = "Restored the Solana part of device " + f.seat + ". It matches the wallet.";
  host.showBanner("ok", text + (feeMismatch(c, f.seat) ? " " + mismatchText(f.seat) : ""));
}
