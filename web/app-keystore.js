// Local secrets, the passkey lock, other-tab sync and IndexedDB.
import { createPasskey, open as openVault, parseVault, seal, unlockKey } from "./vault.js";
import { canonical, skey } from "./util.js";
import { normChats } from "./chat.js";
import { changeRecipient, checkedRecipient, emptyRecipients, readRecipients } from "./recipients.js";
import { log, showBanner } from "./app-state.js";
import { exclusive, holds, isObj, S, said, withTimeout } from "./app-kit.js";
import { Z } from "./app-engine.js";
import { adoptInviteKey, prepareFileInvite } from "./app-links.js";
import { boot } from "./app-groups.js";
import {
  adoptPersonal, dropDeviceCopy, followAccount, personal, personalDamaged, takeDeviceAccount,
} from "./app-account.js";
import { react, render } from "./app-loop.js";

// Key shares, DKG secrets, signing nonces and wallet keys never leave this browser. With the
// passkey lock on, they are stored only as one sealed record (web/vault.js), and the page asks for
// the passkey when it opens.
const mem = {};
// Wallet-scoped submission claims live outside removable seat records.
const SUBMISSION_JOURNAL = "@zigs-sol-submissions-v1";
// False while a read failed or a record was damaged (for good on this page), or while the last
// write failed (a write that works clears it).
export let storageOk = true;
let readFailed = false, writeFailed = false;
const setOk = () => { storageOk = !readFailed && !writeFailed; };
const wrote = (ok) => { writeFailed = !ok; setOk(); return ok; };
export let lockedVault = null;   // the sealed record until unlock; { damaged } if it does not parse
export let vault = null;         // { rec, key } while unlocked
let protectionVerified = false, protectionPending = false;
// A deliberate setup choice in this tab only; never a claim that saved data is encrypted.
let unprotectedSetupAcknowledged = false;
export function setLocked(v) { lockedVault = v; protectionVerified = false; }
export function setVault(v) { vault = v; protectionVerified = false; }
try {
  const raw = localStorage.getItem("zf-vault");
  if (raw) lockedVault = parseVault(raw) || { damaged: true };
} catch {}
function readPlain(name) {
  try { return JSON.parse(localStorage.getItem(name) || "{}"); }
  catch { readFailed = true; setOk(); return name === "zf-secrets" ? mem : {}; }
}
export let secrets = lockedVault ? {} : readPlain("zf-secrets");
// No storage that the page can read: the secrets live in this tab only. A damaged record may
// still hold key shares, so nothing is written in this mode.
export const memoryOnly = () => secrets === mem;
export function setSecrets(v) { secrets = v; observed.secrets = structuredClone(v); }
export let chats = normChats(lockedVault ? null : readPlain("zf-chats"));
// The book is device-wide, independent of a wallet and of chat contacts. With the passkey lock
// on it lives inside the existing sealed vault. A damaged record stays intact until repaired.
export const RECIPIENTS_KEY = "zf-recipients";
export let recipients = emptyRecipients(), recipientsError = "";
let recipientsRaw = recipients;
let recipientsReadFailed = false;
function takeRecipients(value) {
  recipientsRaw = value ?? emptyRecipients();
  try { recipients = readRecipients(recipientsRaw); recipientsError = ""; }
  catch (e) { recipients = emptyRecipients(); recipientsError = e.message; }
}
function readPlainRecipients() {
  let raw;
  try { raw = localStorage.getItem(RECIPIENTS_KEY); recipientsReadFailed = false; }
  catch {
    recipientsReadFailed = true;
    recipientsError = "The saved address book cannot be read. Its stored copy has been kept.";
    return;
  }
  // Malformed JSON is still readable data. Keep its exact text as an opaque vault value so
  // the optional book cannot prevent the existing wallet lock from protecting the key shares.
  try { takeRecipients(raw === null ? null : JSON.parse(raw)); }
  catch { takeRecipients(raw); }
}
if (!lockedVault) readPlainRecipients();
export const recipientsBlocked = () => lockedVault || lockedElsewhere()
  ? "Unlock Zigs in the active tab to use this device's address book." : recipientsError;
let vaultWrite = Promise.resolve(true);
export const LOCKED_ELSEWHERE = "Zigs was locked in another tab, so this tab cannot save. "
  + "Close it and continue in the locked tab.";

// Another tab turned the lock on: a plain write here would put the keys back in clear.
export function lockedElsewhere() {
  if (vault || lockedVault) return false;
  try { return !!localStorage.getItem("zf-vault"); } catch { return false; }
}

// Compare the tab's edits with its last observed copy under the secrets lock.
// An unchanged local entry adopts storage, including a remote deletion. If both
// writers changed an indivisible value differently, keep storage intact.
// Storage drops undefined object fields. Compare the same representation on
// every side so a deleted record cannot conflict with an equivalent JSON copy.
const custodyJSON = (value) => JSON.parse(JSON.stringify(value));
function mergeCustody(base, local, stored, layer) {
  if (canonical(base) === canonical(local)) return structuredClone(stored);
  if (canonical(base) === canonical(stored) || canonical(local) === canonical(stored)) return local;
  const record = (value) => value != null && typeof value === "object" && !Array.isArray(value);
  if (layer && record(base) && record(local) && record(stored)) {
    const merged = Object.create(null);
    for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(stored)])) {
      const own = (object) => Object.hasOwn(object, key) ? object[key] : undefined;
      // A cryptographic package is one value. Never combine two competing versions.
      let child = null;
      if (layer === "seats") child = "seat";
      if (layer === "seat" && key === "sol") child = "sol";
      if (layer === "seat" && ONCE_FIELDS.includes(key) || layer === "sol" && SOL_RECORDS.includes(key)) child = "entries";
      const value = mergeCustody(own(base), own(local), own(stored), child);
      if (value !== undefined) merged[key] = value;
    }
    return merged;
  }
  throw new Error("Wallet data changed in another tab. Keep both tabs open and check the saved copies.");
}
function refreshCustody(storedSecrets, storedKeys, fresh) {
  for (const value of [storedSecrets, storedKeys]) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The saved wallet records are unreadable.");
  }
  // Keep a damaged seat byte-for-byte in storage. Keep only its recoverable
  // in-memory fields, never any cached signing nonce, while other seats proceed.
  const diskSeats = { ...storedSecrets };
  const damaged = new Map();
  for (const [key, value] of Object.entries(diskSeats)) {
    if (isObj(value) && !Array.isArray(value)) continue;
    damaged.set(key, value);
    const cached = observed.secrets[key];
    if (isObj(cached) && !Array.isArray(cached)) {
      diskSeats[key] = structuredClone(cached);
      copyOnce(diskSeats[key], {});
    } else delete diskSeats[key];
  }
  // Ordinary saves never own the one-use signing fields. Normalize the base and
  // local values before merging so a consumed nonce cannot be restored.
  const localSeats = custodyJSON(secrets), baseSeats = custodyJSON(observed.secrets);
  if (fresh) for (const seats of [localSeats, baseSeats]) {
    for (const [key, seat] of Object.entries(seats)) if (key !== SUBMISSION_JOURNAL && isObj(seat)) copyOnce(seat, diskSeats[key] || {});
    // Ordinary stale tabs cannot erase or restore a submission claim.
    setOrDrop(seats, SUBMISSION_JOURNAL, diskSeats[SUBMISSION_JOURNAL]);
  }
  const nextSecrets = mergeCustody(baseSeats, localSeats, diskSeats, "seats");
  const nextKeys = mergeCustody(custodyJSON(observed.keys), custodyJSON(gkeys), storedKeys, "keys");
  for (const key of damaged.keys()) {
    if (canonical(nextSecrets[key]) !== canonical(diskSeats[key])) throw new Error("This key share is damaged in storage. Recover it before editing it.");
  }
  secrets = nextSecrets; gkeys = nextKeys;
  observed = structuredClone({ secrets: diskSeats, keys: storedKeys });
  return { ...nextSecrets, ...Object.fromEntries(damaged) };
}
function persistPlain(fresh) {
  // With no storage at all, nothing can come back after a reload, so signing stays safe.
  if (secrets === mem) return true;
  if (lockedElsewhere()) { showBanner("bad", LOCKED_ELSEWHERE); return false; }
  try {
    // A record that does not read stops the save: it may hold the only copy of a key share.
    const diskSeats = refreshCustody(custodyRecord("zf-secrets", observed.secrets), custodyRecord("zf-keys", observed.keys), fresh);
    localStorage.setItem("zf-secrets", S(diskSeats));
    observed.secrets = structuredClone(secrets);
    localStorage.setItem("zf-keys", S(gkeys));
    observed.keys = structuredClone(gkeys);
    localStorage.setItem("zf-chats", S(chats));
    return wrote(true);
  } catch { return wrote(false); }
}

// Fields of the stored record that this page does not know stay in it. A page of another version
// saved them, and this save must not erase them.
const VAULT_FIELDS = ["secrets", "keys", "chats", "personal"];
const foreignFields = (got) => Object.fromEntries(
  Object.entries(got).filter(([k]) => !VAULT_FIELDS.includes(k)));

/** `fresh` is required: true takes the once-only fields from storage first, false does not. */
export async function persistSealed(recipientOverride, fresh) {
  if (typeof fresh !== "boolean") throw new Error("persistSealed needs the argument fresh.");
  try {
    const before = localStorage.getItem("zf-vault");
    if (!before && !protectionPending) throw new Error("The saved vault is missing.");
    const got = before ? await openVault(vault.key, parseVault(before)) : {};
    const foreign = foreignFields(got);
    const diskSeats = before ? refreshCustody(got.secrets, got.keys, fresh) : secrets;
    const writtenCustody = structuredClone({ secrets, keys: gkeys });
    const rec = await seal(vault.key, vault.rec, { ...foreign, secrets: diskSeats,
      keys: gkeys, chats, personal: personal || personalDamaged,
      recipients: recipientOverride === undefined
        ? (Object.hasOwn(foreign, "recipients") ? foreign.recipients : recipientsRaw)
        : recipientOverride });
    if (localStorage.getItem("zf-vault") !== before) throw new Error("The saved vault changed during encryption.");
    localStorage.setItem("zf-vault", S(rec));
    observed = writtenCustody;
    return wrote(true);
  } catch (e) {
    wrote(false);
    showBanner("bad", "Could not save your key share (" + (e.message || e)
      + "). Keep this tab open, and use Back up.");
    return false;
  }
}

/** Merge this tab's changes under the custody lock. Ordinary writes always
 * take one-use signing state from storage. Locked signing steps persist their
 * freshly changed one-use fields through persistHeld. */
export function persist(recipientOverride) {
  if (lockedVault) return Promise.resolve(false);
  // These need no lock: nothing is read or written.
  if (!vault && (memoryOnly() || lockedElsewhere())) return saveNow(recipientOverride, false);
  asked++;
  return exclusive("secrets", () => saveNow(recipientOverride, true)).catch((e) => {
    log("could not save: " + said(e));
    return wrote(false);
  });
}

// A guard only: it stops a locked save that runs with no lock at all, which would write a record
// that no step took from storage first. It cannot tell which step holds the lock.
function requireLock() {
  if (!holds("secrets")) throw new Error("A locked save ran without the lock of the secrets.");
}
/** persist for a step that holds the lock of the secrets: it already took what storage holds. */
export function persistHeld(recipientOverride) {
  requireLock();
  return lockedVault ? Promise.resolve(false) : saveNow(recipientOverride, false);
}

// Saves that asked for the lock, and the last of them that a write holds. A write saves the whole
// memory, so it holds every ask made before it began. While they differ, a save waits for the lock
// with a change of this tab that storage lacks.
let asked = 0, written = 0;
/** True while a save of this tab waits for the lock of the secrets with a change storage lacks. */
export const savesWaiting = () => asked !== written;
// Writes the changes of this tab that wait for the lock. Only a step that holds the lock calls it.
async function flushOnce() {
  if (!await saveNow(undefined, true)) {
    throw new Error("This tab could not save its own changes first, so the step stopped.");
  }
}
async function flushWaiting() {
  while (savesWaiting()) await flushOnce();
}

// Never wait for the lock here: a step that holds it waits for this write. `fresh`: take the
// once-only fields from storage first.
function saveNow(recipientOverride, fresh) {
  const upToAsk = asked;
  const done = (ok) => {
    if (!ok) return ok;
    written = Math.max(written, upToAsk);
    return ok;
  };
  if (!vault) return Promise.resolve(done(persistPlain(fresh)));
  vaultWrite = vaultWrite.then(() => persistSealed(recipientOverride, fresh)).then(done);
  return vaultWrite;
}

const PLAIN_KEYS = ["zf-secrets", "zf-keys", "zf-chats", RECIPIENTS_KEY];
const sameVault = (a, b) => !!a && !!b && a.cred === b.cred && a.salt === b.salt;
/** Setup readiness follows a completed storage operation, never the presence of a key alone. */
export function passkeyProtected() {
  if (!protectionVerified || protectionPending || !vault || lockedVault || !storageOk) return false;
  try {
    return sameVault(vault.rec, parseVault(localStorage.getItem("zf-vault")))
      && PLAIN_KEYS.every((name) => localStorage.getItem(name) === null);
  } catch { return false; }
}
export function requirePasskeyProtection() {
  if (!passkeyProtected()) throw new Error("Protect this browser with a passkey before "
    + "creating or joining a wallet.");
}
/**
 * The explicit setup opt-out. Skip works whenever this tab holds no vault, no passkey step runs
 * and the page read its key, secret and chat records. A damaged or unreadable one blocks it,
 * because the next save would overwrite it. The optional address book and personal account never
 * decide it: every save keeps both as they are. A save that failed before does not decide it
 * either: the next save is what clears the mark.
 */
export function canSkipPasskeyProtection() {
  if (vault || lockedVault || protectionPending || readFailed || memoryOnly()) {
    return clearSetupAcknowledgement();
  }
  try {
    // Read again even if no storage event arrived: another tab may have enabled protection.
    // Any existing record, including a damaged or empty one, must be kept for recovery.
    if (localStorage.getItem("zf-vault") !== null) return clearSetupAcknowledgement();
    checkStateRecords();
    return true;
  } catch { return clearSetupAcknowledgement(); }
}
function checkStateRecords() {
  for (const name of PLAIN_KEYS) {
    const text = localStorage.getItem(name);
    if (text !== null && name !== RECIPIENTS_KEY) plainCopy(name, text);
  }
}
function clearSetupAcknowledgement() { unprotectedSetupAcknowledged = false; return false; }
/** Called only by the explicit skip action, never by a cancelled credential prompt. */
export function acknowledgeUnprotectedSetup() {
  if (!canSkipPasskeyProtection()) throw new Error("Browser protection cannot be skipped while "
    + "saved data is locked, unreadable or incompletely protected. Reload and unlock the saved "
    + "copy; keep recovery files before deleting anything.");
  unprotectedSetupAcknowledged = true;
}
/**
 * An unlocked vault whose clean-up did not finish still seals every new share, so setup goes on.
 * A plain copy with data outside the vault keeps setup shut, as the unlock banner says. So do a
 * stored vault record that is not this vault, and a store that cannot save, as on main.
 * ponytail: the copies are read again at each call, which happens only while a vault is unchecked.
 */
export const protectionUnverified = () => !!vault && !lockedVault && !protectionPending
  && !passkeyProtected() && plainCopiesHeld();
function plainCopiesHeld() {   // a copy that cannot be read or compared is not held
  try {
    if (!storageOk || !sameVault(vault.rec, parseVault(localStorage.getItem("zf-vault")))) {
      return false;
    }
    checkPlainCopies({ secrets, keys: gkeys, chats, recipients: recipientsRaw });
    return true;
  } catch { return false; }
}
export function setupProtectionReady() {
  return passkeyProtected() || protectionUnverified()
    || (unprotectedSetupAcknowledged && canSkipPasskeyProtection());
}
export function requireSetupProtection() {
  if (setupProtectionReady()) return;
  throw new Error(lockedElsewhere() ? LOCKED_ELSEWHERE : "Protect this browser with a passkey or "
    + "choose Skip for now before creating or joining a wallet.");
}
function canEnableProtection() {
  if (!storageOk) throw new Error("This browser does not let the page save data.");
  if (vault || lockedVault || localStorage.getItem("zf-vault")) throw new Error(
    "A passkey-protected copy already exists or protection is incomplete. Reload and unlock "
    + "that copy; keep recovery files before deleting anything.");
}
function lockSources() {
  // Another tab may have saved newer secrets: seal what storage holds now.
  const next = { secrets: custodyRecord("zf-secrets", observed.secrets), keys: custodyRecord("zf-keys", observed.keys),
    chats: normChats(readPlain("zf-chats")) };
  readPlainRecipients();
  if (!storageOk) throw new Error("The saved keys could not be read, so Zigs did not lock. "
    + "Their stored copies have been kept.");
  if (recipientsReadFailed) throw new Error("The address book could not be read, so Zigs did "
    + "not lock. Its stored copy has been kept.");
  return next;
}
function removePlainCopies() {
  for (const name of PLAIN_KEYS) localStorage.removeItem(name);
  if (PLAIN_KEYS.some((name) => localStorage.getItem(name) !== null)) {
    throw new Error("The unprotected copies could not be removed. Keep this tab open and "
      + "save recovery files; passkey protection is incomplete.");
  }
}
function rollbackLock(made, saved) {
  vault = null;
  try {
    const text = localStorage.getItem("zf-vault");
    // A tab or storage change must never make a failed activation delete another vault.
    if (text === saved && sameVault(parseVault(text), made.rec)) {
      localStorage.removeItem("zf-vault");
    }
  } catch { /* the plain copies remain, and setup stays blocked */ }
}
async function finishProtection(made) {
  await takeDeviceAccount();
  canEnableProtection();
  // Saves of this tab wait for the lock, which the passkey prompt held. Write them first, so the
  // plain copies below hold them. No await from here to the new memory.
  await flushWaiting();
  const next = lockSources();
  const bookToLock = recipientsRaw;
  secrets = next.secrets; gkeys = next.keys; chats = next.chats;
  vault = made;
  let saved;
  try {
    if (!await persistHeld(bookToLock)) throw new Error("The locked copy was not saved.");
    saved = localStorage.getItem("zf-vault");
    const back = parseVault(saved);
    if (!sameVault(back, made.rec)) throw new Error("The locked copy changed during setup.");
    const got = await openVault(made.key, back);
    const expected = { secrets, keys: gkeys, chats, personal: personal || personalDamaged,
      recipients: bookToLock };
    if (S(got) !== S(expected)) throw new Error("The locked copy did not preserve the saved data.");
    if (localStorage.getItem("zf-vault") !== saved) {
      throw new Error("The locked copy changed while it was being checked.");
    }
  } catch (e) {
    rollbackLock(made, saved);
    throw new Error((e.message || "The locked copy could not be checked.")
      + " Your unprotected copies have been kept; passkey protection is incomplete.");
  }
  removePlainCopies();
  await dropDeviceCopy(true);
  protectionVerified = true;
  showBanner("ok", "Locked. Zigs asks for this passkey each time it opens in this browser.");
}
export async function lockWithPasskey() {
  clearSetupAcknowledgement();
  if (protectionPending) throw new Error("Passkey protection is still being enabled. Wait for it.");
  if (passkeyProtected()) return;
  canEnableProtection();
  protectionPending = true; protectionVerified = false;
  try {
    // The order is `account`, then `secrets`: an account change saves the sealed record through
    // persist, which takes `secrets` inside `account`. No step that holds `secrets` waits for
    // `account` or `send`. Holding both also keeps their saves out of the credential prompt.
    await exclusive("account", () => exclusive("secrets", async () => {
      canEnableProtection();
      const made = await createPasskey();
      canEnableProtection();
      await finishProtection(made);
    }));
  } finally { protectionPending = false; }
}

export async function unlockVault() {
  protectionVerified = false;
  if (lockedVault.damaged) {
    throw new Error("The locked keys in this browser are damaged and cannot be opened.");
  }
  const key = await unlockKey(lockedVault);
  // Another tab may have saved since this page loaded: open the record that storage holds now.
  const rec = parseVault(localStorage.getItem("zf-vault")) || lockedVault;
  let got;
  try { got = await openVault(key, rec); }
  catch { throw new Error("This passkey does not open the saved keys. Use the Zigs passkey."); }
  secrets = got.secrets || {};
  gkeys = got.keys || {};
  observed = structuredClone({ secrets, keys: gkeys });
  chats = normChats(got.chats);
  takeRecipients(got.recipients);
  // A tab from before the address book may have turned on the lock. Its vault has no book
  // field, so migrate the device record rather than silently deleting the only copy.
  const migrateRecipients = !Object.hasOwn(got, "recipients") && localStorage.getItem(RECIPIENTS_KEY) !== null;
  if (migrateRecipients) readPlainRecipients();
  adoptPersonal(got.personal);
  vault = { rec: { cred: lockedVault.cred, salt: lockedVault.salt }, key };
  lockedVault = null;
  // A storage event of another tab during the unlock was dropped: take what storage holds now,
  // before this tab saves anything over it.
  const reread = await rereadUnlocked();
  const migrated = !migrateRecipients || (!recipientsReadFailed && await persist(recipientsRaw));
  const saved = migrated ? localStorage.getItem("zf-vault") : null;
  const checked = saved && await openVault(key, parseVault(saved)).catch(() => null);
  if (reread && checked && bookMatches(checked)) await finishUnlockedProtection(checked, saved);
  if (globalThis.zigsFileSetup) await prepareFileInvite();
  adoptInviteKey();   // an invite link opened while locked waits in the fragment
  boot();
}

async function rereadUnlocked() {
  try { await takeFromTab("zf-vault"); return true; }
  catch (e) { log("could not read another tab's save: " + said(e)); return false; }
}
function bookMatches(data) {
  const book = Object.hasOwn(data, "recipients") ? data.recipients : emptyRecipients();
  return S(book) === S(recipientsRaw);
}
// Older tabs can leave a plain copy beside a vault. Keep every changed or extra value until
// reviewed; successful unlock alone proves nothing about those separate records.
function coveredBy(plain, sealed) {
  if (!isObj(plain) || Array.isArray(plain)) return canonical(plain) === canonical(sealed);
  if (!isObj(sealed) || Array.isArray(sealed)) return false;
  return Object.entries(plain).every(([name, value]) => Object.hasOwn(sealed, name)
    && coveredBy(value, sealed[name]));
}
function checkPlainCopies(data) {
  const fields = [["zf-secrets", "secrets"], ["zf-keys", "keys"], ["zf-chats", "chats"],
    [RECIPIENTS_KEY, "recipients"]];
  for (const [name, field] of fields) {
    const text = localStorage.getItem(name);
    if (text === null) continue;
    const plain = plainCopy(name, text);
    if (!coveredBy(plain, data[field])) throw new Error(
      "An unprotected browser copy has data outside the verified vault. Its exact copy was "
      + "kept. Save recovery files and review it before setting up another wallet.");
  }
}
function plainCopy(name, text) {
  let plain;
  try { plain = JSON.parse(text); }
  catch (e) { if (name === RECIPIENTS_KEY) return text; throw e; }
  if (name !== RECIPIENTS_KEY && (!isObj(plain) || Array.isArray(plain))) {
    throw new Error("An unprotected browser copy is unreadable. Its exact copy was kept.");
  }
  return plain;
}
async function finishUnlockedProtection(data, saved) {
  try {
    if (localStorage.getItem("zf-vault") !== saved) {
      throw new Error("The locked copy changed while protection was being checked. Try again.");
    }
    checkPlainCopies(data);
    removePlainCopies();
    await dropDeviceCopy(true);
    protectionVerified = true;
  } catch (e) { showBanner("bad", e.message || "Passkey protection is incomplete."); }
}

export function forgetVault() {
  try { localStorage.removeItem("zf-vault"); } catch {}
  try { localStorage.removeItem("zf-drafts"); } catch {}   // sealed with keys that go too
  location.reload();
}

/** Refresh under the custody lock after pending writes. An unreadable record
 * stops the step and preserves the tab's last copy for recovery. */
export async function takeStored() {
  if (lockedVault) return null;
  if (vault) return takeSealed();
  if (secrets === mem) return null;
  await flushWaiting();
  if (localStorage.getItem("zf-vault")) return null;
  refreshCustody(custodyRecord("zf-secrets", observed.secrets), custodyRecord("zf-keys", observed.keys), true);
  takeChats(normChats(plainRecord("zf-chats", null)));
  readPlainRecipients();
  return null;
}
// A vanished whole record cannot establish which one-use values were burned.
function custodyRecord(name, previous) {
  const raw = localStorage.getItem(name);
  if (raw !== null) {
    try {
      const value = JSON.parse(raw);
      if (isObj(value) && !Array.isArray(value)) return value;
    } catch { /* Preserve the original bytes for recovery. */ }
    throw new Error("The saved keys could not be read. Their stored copies have been kept.");
  }
  if (Object.keys(previous).length) throw new Error("The saved wallet record is missing. Restore its verified copy before continuing.");
  return {};
}
// The plain record `name`, or `empty` when there is none. A damaged record throws.
const plainRecord = (name, empty) => JSON.parse(localStorage.getItem(name)) ?? empty;
// The once-only fields of a seat: the Zcash records, then the Solana records of the approvals
// (web/sol/nonces.js). The seat `v` of storage decides them. A field that `v` lacks goes.
const ONCE_FIELDS = ["nonces", "marks", "unsent"];
const SOL_RECORDS = ["nonces", "used", "pending", "salts", "bodies"];
const setOrDrop = (o, f, x) => { if (x === undefined) delete o[f]; else o[f] = x; };
function copyOnce(mine, v) {
  for (const f of ONCE_FIELDS) setOrDrop(mine, f, v[f]);
  if (!mine.sol && !v.sol) return;
  mine.sol ??= {};
  for (const f of SOL_RECORDS) setOrDrop(mine.sol, f, v.sol?.[f]);
}
// Both sides keep their chats, and this tab keeps its profile. ponytail: a chat that the person
// left in another tab comes back when a step here saves before the storage event of the leave.
const takeChats = (stored) => {
  chats = { profile: chats.profile || stored.profile, list: { ...stored.list, ...chats.list } };
};
// A step here keeps an account that a record of another tab holds and this tab does not have
// yet, so it never seals "no account" over one.
function takeAccount(got) {
  if (personal || personalDamaged || got.personal == null) return;
  adoptPersonal(got.personal);
  followAccount();
}
/** Wallet-scoped pending submissions, independent of removable seat secrets. */
export function submissionJournal(gid) {
  if (typeof gid !== "string" || !/^[0-9a-f]{20}$/.test(gid)) throw new Error("Invalid wallet scope.");
  const root = secrets[SUBMISSION_JOURNAL];
  if (root === undefined) return {};
  if (!isObj(root) || Array.isArray(root)) throw new Error("The payment recovery journal is unreadable.");
  if (!Object.hasOwn(root, gid)) return {};
  const journal = root[gid];
  if (!isObj(journal) || Array.isArray(journal)) throw new Error("The payment recovery journal is unreadable.");
  return journal;
}
/** Save one wallet journal only while holding the secrets lock. */
export async function putSubmissionJournalHeld(gid, journal) {
  requireLock();
  if (!isObj(journal) || Array.isArray(journal)) throw new Error("The payment recovery journal is unreadable.");
  submissionJournal(gid); // validate the existing root and wallet scope
  const before = secrets[SUBMISSION_JOURNAL];
  secrets[SUBMISSION_JOURNAL] = { ...before, [gid]: journal };
  if (await persistHeld()) return true;
  setOrDrop(secrets, SUBMISSION_JOURNAL, before);
  return false;
}
function protectedHardwareSeatKey(walletId, seat) {
  requireLock();
  requirePasskeyProtection();
  if (typeof walletId !== "string" || !/^[0-9a-f]{20}$/.test(walletId)
    || ![1, 2, 3].includes(seat)) throw new Error("Invalid hardware wallet seat");
  // A provisional hardware wallet is never a seat of an ordinary software wallet.
  return "@zigs-hardware-seat-v1:" + walletId + ":" + seat;
}

function checkHardwareSeatEntry(record) {
  if (record?.version !== 1 || typeof record.rosterHash !== "string"
    || !/^[0-9a-f]{64}$/.test(record.rosterHash) || typeof record.payload !== "string"
    || record.payload.length > 64_000) throw new Error("The hardware seat record is unreadable");
}

export function protectedHardwareSeatHeld(walletId, seat, stored = secrets) {
  const key = protectedHardwareSeatKey(walletId, seat);
  if (!Object.hasOwn(stored, key)) return null;
  const saved = stored[key];
  checkHardwareSeatEntry(saved);
  return structuredClone(saved);
}

/** Save a dual-chain software record as one value in the opened passkey vault. */
export async function putProtectedHardwareSeatHeld(walletId, seat, record) {
  const key = protectedHardwareSeatKey(walletId, seat);
  const previous = protectedHardwareSeatHeld(walletId, seat);
  checkHardwareSeatEntry(record);
  const next = structuredClone(record);
  if (previous !== null) {
    if (canonical(previous) !== canonical(next)) {
      throw new Error("This hardware wallet already has a different saved seat record");
    }
    return true;
  }
  secrets[key] = next;
  if (await persistHeld()) return true;
  delete secrets[key];
  return false;
}

export function mySeatSecrets(gid) { return Object.entries(secrets).filter(([k]) => k.startsWith(gid + ":")).map(([k, v]) => [Number(k.split(":")[1]), v]); }
export function sec(gid, seat) { return secrets[skey(gid, seat)]; }
function change(gid, seat, patch) {
  const k = skey(gid, seat);
  const held = Object.assign(secrets[k] || {}, patch);
  delete held.backedUp;   // the flag of an older version, see seatBackedUp in util.js
  secrets[k] = held;
}
/**
 * Changes a seat and saves it (persist). The nonces, marks, kept shares and Solana records of the
 * seat in `patch` are lost: storage decides them. A locked step changes them with putSecHeld.
 */
export function putSec(gid, seat, patch) {
  change(gid, seat, patch);
  return persist();
}
/** putSec for a step that holds the lock of the secrets (persistHeld). */
export function putSecHeld(gid, seat, patch) {
  requireLock();
  change(gid, seat, patch);
  return persistHeld();
}

// Every field under groups/{gid} is sealed with the group secret. The secret lives in the invite
// link fragment and in this browser; the server sees paths and field names only.
export let gkeys = {};
export function setGkeys(v) { gkeys = v; observed.keys = structuredClone(v); }
if (!lockedVault) gkeys = readPlain("zf-keys");
let observed = structuredClone({ secrets, keys: gkeys });
export function putKey(gid, key) { gkeys[gid] = key; return persist(); }

// Sync state, sealed with the group key (the account: with its own sync key), so a reload
// continues from the last block. `c.id` and `c.secret` name the entry and its key; a wallet has
// its id and its group key.
export const snapId = (c) => c.id ?? c.gid;
const snapSecret = (c) => c.secret ?? gkeys[c.gid];
let idbOpen = null, idbOpenMs = 5000;
export function setIdbMs(v) { idbOpenMs = v; }
// Opens the database once. An open that fails or never answers is forgotten, so that the next call
// tries again and a stuck browser cannot hold a caller for ever.
function idbHandle() {
  idbOpen ||= withTimeout(new Promise((res, rej) => {
    const r = indexedDB.open("zigs", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("chain");
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }), idbOpenMs, "IndexedDB").catch((e) => { idbOpen = null; throw e; });
  return idbOpen;
}
export function idb(mode, fn) {
  return idbHandle().then((db) => new Promise((res, rej) => {
    const tx = db.transaction("chain", mode), req = fn(tx.objectStore("chain"));
    // The error event of a request reaches the transaction before tx.error is set.
    tx.oncomplete = () => res(req.result);
    tx.onerror = (ev) => rej(ev.target.error || tx.error || new Error("IndexedDB request failed"));
    tx.onabort = () => rej(tx.error || new Error("IndexedDB transaction aborted"));
  }));
}
export function setIdb(f) { idb = f; }
export async function loadSnapshot(c) {
  try {
    const sealed = await idb("readonly", (st) => st.get(snapId(c)));
    return sealed ? Z.secretOpen(snapSecret(c), "chain\n" + snapId(c), sealed) : null;
  }
  catch (e) { log("saved wallet state unreadable: " + (e.message || e)); return null; }
}
export async function saveSnapshot(c) {
  try {
    const sealed = Z.secretSeal(snapSecret(c), "chain\n" + snapId(c), c.cw.snapshot());
    await idb("readwrite", (st) => st.put(sealed, snapId(c)));
  }
  catch (e) { log("could not save wallet state: " + (e.message || e)); }
}

// The PCZT of a payment that a seat of this browser approved (TICKETS.md ZEC-13), sealed
// with the group key like the sync state. Losing it only turns "expired" into "unknown".
const keptId = (gid, sid) => "kept:" + gid + ":" + sid;
export async function saveKept(gid, sid, pczt) {
  try {
    const sealed = Z.secretSeal(gkeys[gid], "kept\n" + gid + ":" + sid, pczt);
    await idb("readwrite", (st) => st.put(sealed, keptId(gid, sid)));
  }
  catch (e) { log("could not keep the approved payment: " + (e.message || e)); }
}
export async function loadKept(gid, sid) {
  try {
    const sealed = await idb("readonly", (st) => st.get(keptId(gid, sid)));
    return sealed ? Z.secretOpen(gkeys[gid], "kept\n" + gid + ":" + sid, sealed) : null;
  }
  catch (e) { log("kept payment unreadable: " + (e.message || e)); return null; }
}

// Another tab saved. Under the lock of the secrets this tab takes what storage holds now, as a
// locked step does, so a step of this tab is never undone and a late event changes nothing. Then
// the chats, and the account of a sealed record, come in as the other tab saved them: a chat or an
// account that it removed goes here too. Those replace the chats and the account of this tab, so
// no save of this tab may wait with a change: the loop reads again until none does.
const TAB_KEYS = new Set(["zf-secrets", "zf-keys", "zf-chats", "zf-vault", RECIPIENTS_KEY]);
export function takeFromTab(key) {
  if (vault ? key !== "zf-vault" : key === "zf-vault") return Promise.resolve();
  return exclusive("secrets", async () => {
    for (;;) {
      const got = await takeStored();
      if (savesWaiting()) continue;
      if (got) await takeVaultRest(got);
      else if (key === "zf-chats") chats = normChats(plainRecord(key, null));
      else if (key === RECIPIENTS_KEY) readPlainRecipients();
      return;
    }
  });
}

// Reads the sealed record again until no write of this tab came in during the decrypt, so such a
// write (a removed seat too) is never undone. A save that asked for the lock during the decrypt
// counts as a write. Resolves to the opened record.
async function takeSealed() {
  for (;;) {
    await flushWaiting();
    const queued = vaultWrite;
    await queued;
    const text = localStorage.getItem("zf-vault");
    if (!text) throw new Error("The saved vault is missing.");
    const got = await openVault(vault.key, parseVault(text)).catch(() => {
      throw new Error("The locked keys in this browser cannot be read again. Reload the page.");
    });
    if (queued !== vaultWrite || savesWaiting()) continue;
    refreshCustody(got.secrets, got.keys, true);
    takeChats(normChats(got.chats));
    takeAccount(got);
    // Missing on an older page's save: keep our book, as unknown vault fields are preserved by
    // current pages. An explicitly empty book is a deletion and must come in whole.
    if (Object.hasOwn(got, "recipients")) takeRecipients(got.recipients);
    return got;
  }
}

// Under the lock, so the save is held and the step waits for it: it must not end before.
async function takeVaultRest(got) {
  chats = normChats(got.chats);
  // A page from before the accounts writes no `personal` field, not even null. It erased the
  // account from the record: seal ours again. A null means that another tab removed it.
  if (!("personal" in got)) {
    if (personal || personalDamaged) await persistHeld();
    return;
  }
  adoptPersonal(got.personal);
  followAccount();
}

/** Save one destination under the same device lock as other vault changes, taking the latest
 * stored book first. No payment is built or submitted here. Failed writes leave the old book. */
export function saveRecipient(value, previous = null) {
  const next = checkedRecipient(value, (address) => Z.normalizeAddress(address));
  return updateRecipient(previous, next);
}
export const deleteRecipient = (previous) => updateRecipient(previous, null);
function updateRecipient(previous, next) {
  return exclusive("secrets", async () => {
    if (lockedVault || lockedElsewhere()) throw new Error(LOCKED_ELSEWHERE);
    if (memoryOnly()) throw new Error("This browser cannot save recipients. Keep using manual addresses.");
    // A failed/unreadable sealed reread must abort instead of replacing a newer record.
    await takeStored();
    if (!vault) readPlainRecipients();
    if (recipientsBlocked()) throw new Error(recipientsBlocked());
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      (b) => b.toString(16).padStart(2, "0")).join("");
    const changed = changeRecipient(recipients, previous, next, id);
    if (vault) {
      if (!await persistHeld(changed)) {
        throw new Error("The recipient could not be saved. Your changes are still in the form.");
      }
    } else {
      if (lockedElsewhere()) throw new Error(LOCKED_ELSEWHERE);
      try { localStorage.setItem(RECIPIENTS_KEY, S(changed)); }
      catch { throw new Error("The recipient could not be saved. Your changes are still in the form."); }
    }
    takeRecipients(changed);
    return changed;
  });
}

window.addEventListener("storage", async (ev) => {
  if (lockedVault || !TAB_KEYS.has(ev.key) || (!ev.newValue && ev.key !== RECIPIENTS_KEY)) return;
  try { await takeFromTab(ev.key); }
  catch (e) { log("could not read another tab's save: " + (e.message || e)); }
  render(); react();
});
