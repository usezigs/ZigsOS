// Business credentials are a separate encrypted record; saving them never rewrites wallet shares.
import { open as openVault, parseVault, seal } from "./vault.js";
import { PlanError } from "./wallet-plan-model.js";
import { signPairMatches } from "./chat.js";

const PROFILE = "zf-business-vault";
export const BUSINESS_ACCESS_BACKUP_KIND = "zigs-business-access";
const unavailable = () => new PlanError("business_protection_required",
  "Protect and unlock this browser with a passkey before managing a business.", 401);
function requireProtection(vault, isCurrent) {
  if (!vault?.key || !vault?.rec || isCurrent && !isCurrent()) throw unavailable();
}
function validProfile(value) {
  return value && value.version === 1 && value.identity?.purpose === "zigs-business-v1"
    && /^[a-f0-9]{64}$/.test(value.identity.signPk || "") && typeof value.identity.signSk === "string"
    && Array.isArray(value.businesses);
}
export async function loadBusinessProfile(vault, { storage = localStorage, isCurrent } = {}) {
  requireProtection(vault, isCurrent);
  const raw = storage.getItem(PROFILE);
  if (!raw) return null;
  const record = parseVault(raw);
  if (!record || record.cred !== vault.rec.cred || record.salt !== vault.rec.salt) {
    throw new PlanError("business_profile_locked", "This business profile needs its original browser protection. Its encrypted copy has been kept.", 409);
  }
  let value;
  try { value = await openVault(vault.key, record); }
  catch { throw new PlanError("business_profile_locked", "The business profile could not be unlocked. Its encrypted copy has been kept.", 409); }
  if (!validProfile(value)) throw new PlanError("business_profile_damaged", "The saved business profile is unreadable. Its copy has been kept.", 409);
  requireProtection(vault, isCurrent); return value;
}
export async function updateBusinessProfile(vault, change, { storage = localStorage, isCurrent,
  lock = (fn) => navigator.locks.request("zigs-business-profile", fn) } = {}) {
  return lock(async () => {
    const before = await loadBusinessProfile(vault, { storage, isCurrent });
    const after = await change(before ? structuredClone(before) : null);
    if (!validProfile(after)) throw new PlanError("invalid_business_profile", "The business identity is incomplete.");
    const record = await seal(vault.key, vault.rec, after);
    requireProtection(vault, isCurrent);
    storage.setItem(PROFILE, JSON.stringify(record));
    const checked = await loadBusinessProfile(vault, { storage, isCurrent });
    if (JSON.stringify(checked) !== JSON.stringify(after)) throw new PlanError("business_save_failed", "The business profile could not be checked after saving.", 503);
    return checked;
  });
}
export async function restoreBusinessProfile(vault, backup, options = {}) {
  if (!validProfile(backup) || backup.businesses.some((entry) => !/^[a-f0-9]{32}$/.test(entry?.id || ""))
    || !await signPairMatches(backup.identity.signSk, backup.identity.signPk)) {
    throw new PlanError("invalid_business_backup", "This file does not contain a matching Business identity.");
  }
  return updateBusinessProfile(vault, (current) => {
    if (current && current.identity.signPk !== backup.identity.signPk) throw new PlanError("business_identity_conflict",
      "This browser already holds another Business identity. Its protected copy was kept. Restore in another protected browser profile.", 409);
    return { version: 1, identity: backup.identity, businesses: [...new Set([...(current?.businesses || []), ...backup.businesses].map((entry) => entry.id))].map((id) => ({ id })) };
  }, options);
}

let database;
function openCreationStore() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("zigs-wallet-plans", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("records");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = null; reject(new PlanError("creation_storage_unavailable", "Wallet setup storage is unavailable. Allow site data and retry this creation.", 503)); };
  });
  return database;
}
async function recordTransaction(mode, run) {
  const db = await openCreationStore();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("records", mode), store = transaction.objectStore("records");
    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(new PlanError("creation_storage_unavailable", "The wallet setup could not be saved. No second creation was started.", 503));
    transaction.onabort = transaction.onerror;
    run(store, (value) => { result = value; });
  });
}
export async function creationIdentity() {
  const existing = await recordTransaction("readonly", (store, done) => {
    const request = store.get("creation-identity"); request.onsuccess = () => done(request.result);
  });
  if (existing) return existing;
  const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  const publicBytes = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const candidate = { purpose: "zigs-business-v1", signKey: pair.privateKey,
    signPk: Array.from(publicBytes, (n) => n.toString(16).padStart(2, "0")).join("") };
  return recordTransaction("readwrite", (store, done) => {
    const request = store.get("creation-identity");
    request.onsuccess = () => {
      if (request.result) done(request.result);
      else { store.put(candidate, "creation-identity"); done(candidate); }
    };
  });
}
export function readCreationDraft() {
  return recordTransaction("readonly", (store, done) => {
    const request = store.get("creation-draft"); request.onsuccess = () => done(request.result || null);
  });
}
export function writeCreationDraft(value) {
  return recordTransaction("readwrite", (store, done) => {
    if (value) store.put(value, "creation-draft"); else store.delete("creation-draft");
    done(value);
  });
}
export function beginCreationDraft(candidate) {
  return recordTransaction("readwrite", (store, done) => {
    const request = store.get("creation-draft");
    request.onsuccess = () => {
      const existing = request.result;
      if (existing && existing.status !== "complete") done(existing);
      else { store.put(candidate, "creation-draft"); done(candidate); }
    };
  });
}
