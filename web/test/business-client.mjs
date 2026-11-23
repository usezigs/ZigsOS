import assert from "node:assert/strict";
import { aesKey } from "../vault.js";
import { newBusinessIdentity, signedBusinessRequest, verifyBusinessRequest } from "../business-auth.js";
import { BusinessClient } from "../business-client.js";
import { hasBrowserBusinessProfile, loadBusinessProfile, restoreBusinessProfile, updateBusinessProfile } from "../business-store.js";

const values = new Map(), storage = { getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value) };
const vault = { rec: { cred: "synthetic-credential", salt: "synthetic-salt" },
  key: await aesKey(crypto.getRandomValues(new Uint8Array(32))) };
const identity = await newBusinessIdentity();
let tail = Promise.resolve();
const lock = (fn) => { const task = tail.then(fn); tail = task.catch(() => {}); return task; };
const options = { storage, lock, isCurrent: () => true };
values.set("zf-secrets", "synthetic-wallet-storage-unchanged");
await updateBusinessProfile(vault, () => ({ version: 1, identity, businesses: [] }), options);
assert.ok(!values.get("zf-business-vault").includes(identity.signSk));
assert.equal(values.get("zf-secrets"), "synthetic-wallet-storage-unchanged");
await Promise.all(["a".repeat(32), "b".repeat(32)].map((id) =>
  updateBusinessProfile(vault, (value) => ({ ...value, businesses: [...value.businesses, { id }] }), options)));
assert.equal((await loadBusinessProfile(vault, options)).businesses.length, 2);
assert.equal((await loadBusinessProfile(vault, options)).identity.signPk, identity.signPk);
const accessBackup = await loadBusinessProfile(vault, options);
assert.equal((await restoreBusinessProfile(vault, accessBackup, options)).identity.signPk, identity.signPk);
const otherIdentity = await newBusinessIdentity(), beforeRestore = values.get("zf-business-vault");
await assert.rejects(() => restoreBusinessProfile(vault, { ...accessBackup, identity: otherIdentity }, options), (e) => e.code === "business_identity_conflict");
assert.equal(values.get("zf-business-vault"), beforeRestore);
await assert.rejects(() => restoreBusinessProfile(vault, { ...accessBackup, identity: { ...identity, signSk: otherIdentity.signSk } }, options), (e) => e.code === "invalid_business_backup");
await assert.rejects(() => loadBusinessProfile(null, options), (e) => e.code === "business_protection_required");
await assert.rejects(() => loadBusinessProfile(vault, { ...options, isCurrent: () => false }),
  (e) => e.code === "business_protection_required");
const encrypted = values.get("zf-business-vault"), corrupted = JSON.parse(encrypted);
corrupted.box = (corrupted.box[0] === "A" ? "B" : "A") + corrupted.box.slice(1);
values.set("zf-business-vault", JSON.stringify(corrupted));
await assert.rejects(() => loadBusinessProfile(vault, options), (e) => e.code === "business_profile_locked");
assert.equal(values.get("zf-business-vault"), JSON.stringify(corrupted), "a failed read preserves the saved copy");
values.set("zf-business-vault", encrypted);

// A user who enables passkey protection later keeps the same Business identity and duties.
const browserVault = { rec: { cred: "browser-storage", salt: "business-profile-v1" },
  key: await aesKey(crypto.getRandomValues(new Uint8Array(32))) };
values.delete("zf-business-vault");
await updateBusinessProfile(browserVault, () => accessBackup, options);
assert.equal(hasBrowserBusinessProfile(storage), true);
assert.ok(!values.get("zf-business-vault").includes(identity.signSk));
const upgraded = await updateBusinessProfile(vault, (profile) => profile,
  { ...options, readBrowserVault: async () => browserVault });
assert.deepEqual(upgraded, accessBackup);
assert.equal(hasBrowserBusinessProfile(storage), false);
await assert.rejects(() => loadBusinessProfile(browserVault, options), (e) => e.code === "business_profile_locked");
assert.deepEqual(await loadBusinessProfile(vault, options), accessBackup);

const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
const publicBytes = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
const creationKey = { purpose: "zigs-business-v1", signKey: pair.privateKey,
  signPk: Array.from(publicBytes, (b) => b.toString(16).padStart(2, "0")).join("") };
const body = { type: "creation.status", walletId: "ab".repeat(10) }, now = Date.UTC(2026, 10, 21);
const request = await signedBusinessRequest(creationKey, "https://wallet.example.invalid/api/plans/commands", { body, now });
assert.equal((await verifyBusinessRequest(request, await request.clone().text(), now)).actor, creationKey.signPk);
await assert.rejects(() => crypto.subtle.exportKey("pkcs8", pair.privateKey));

let denied = 0, calls = 0;
const client = new BusinessClient({ origin: "https://wallet.example.invalid", identity,
  onDenied: () => denied++, fetch: async (req) => {
    calls++;
    if (new URL(req.url).pathname.endsWith("campaign")) return Response.json({ available: true, claimed: 7, reserved: 1 });
    return Response.json({ error: { code: "access_denied", message: "Permission required." } }, { status: 403 });
  } });
assert.equal((await client.campaign()).claimed, 7);
await assert.rejects(() => client.command("a".repeat(32), { type: "business.snapshot" }), (e) => e.code === "access_denied");
assert.equal(denied, 1);
const before = calls;
await assert.rejects(() => client.command("../other", {}));
assert.equal(calls, before);
console.log("business client: encrypted credential isolation, concurrent profile edits, nonextractable creation identity, and denied-access cache invalidation pass");
