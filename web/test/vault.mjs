// Checks the sealed record of the passkey lock. Run: node web/test/vault.mjs
import assert from "node:assert/strict";
import { aesKey, seal, open, parseVault, unlockKey } from "../vault.js";

const rec = { cred: "Y3JlZA", salt: "c2FsdA" };
const key = await aesKey(crypto.getRandomValues(new Uint8Array(32)));
// The sealed record holds only base64url text, field names and JSON punctuation, so a marker
// with spaces cannot occur in it by chance.
const KEY_PACKAGE = "plain key package of seat 2";
const data = {
  secrets: { "g1:2": { keyPackage: KEY_PACKAGE, nonces: { s1: "n" } } },
  keys: { g1: "k".repeat(43) },
};

const sealed = await seal(key, rec, data);
assert.equal(sealed.cred, rec.cred);
assert.equal(sealed.salt, rec.salt);
assert.ok(!JSON.stringify(sealed).includes(KEY_PACKAGE), "the key package is not readable");
const boxBytes = Buffer.from(sealed.box, "base64url").toString("latin1");
assert.ok(!boxBytes.includes(KEY_PACKAGE), "the box is encrypted, not only encoded");
assert.deepEqual(await open(key, sealed), data);
assert.deepEqual(parseVault(JSON.stringify(sealed)), sealed);

const other = await aesKey(crypto.getRandomValues(new Uint8Array(32)));
await assert.rejects(open(other, sealed), "a wrong passkey does not open it");
const flipped = sealed.box.startsWith("A") ? "B" + sealed.box.slice(1) : "A" + sealed.box.slice(1);
await assert.rejects(open(key, { ...sealed, box: flipped }), "a changed record does not open");
await assert.rejects(open(key, { ...sealed, cred: "b3RoZXI" }), "tampered cred fails AAD check");
await assert.rejects(open(key, { ...sealed, salt: "b3RoZXI" }), "tampered salt fails AAD check");
assert.equal(sealed.v, 2, "new seals use v2 HKDF + bound AAD format");
assert.notEqual((await seal(key, rec, data)).iv, sealed.iv, "each seal uses a new IV");

// HKDF domain separation: derived v2 key differs from raw v1 PRF import.
const rawPrf = crypto.getRandomValues(new Uint8Array(32));
const derivedKey = await aesKey(rawPrf);
const legacyKey = await crypto.subtle.importKey("raw", rawPrf, "AES-GCM", false,
  ["encrypt", "decrypt"]);
const sealedV2 = await seal(derivedKey, rec, data);
await assert.rejects(open(legacyKey, sealedV2), "raw PRF key cannot open HKDF-derived v2 vault");

// Legacy v1 vault records remain parseable and decryptable.
const legacyIv = crypto.getRandomValues(new Uint8Array(12));
const legacyBox = await crypto.subtle.encrypt(
  { name: "AES-GCM", iv: legacyIv, additionalData: new TextEncoder().encode("zigs vault v1") },
  legacyKey, new TextEncoder().encode(JSON.stringify(data)),
);
const legacyRec = {
  v: 1, cred: rec.cred, salt: rec.salt,
  iv: Buffer.from(legacyIv).toString("base64url"),
  box: Buffer.from(legacyBox).toString("base64url"),
};
assert.deepEqual(parseVault(JSON.stringify(legacyRec)), legacyRec);
assert.deepEqual(await open(legacyKey, legacyRec), data);

// Unlocking a legacy v1 vault and re-sealing keeps v1 format so reload unlockKey still opens it.
const oldNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { credentials: { get: async () => ({
    getClientExtensionResults: () => ({ prf: { results: { first: rawPrf } } }),
  }) } },
});
try {
  const unlockedLegacy = await unlockKey(legacyRec);
  const resealed = await seal(unlockedLegacy, legacyRec, { ...data, updated: true });
  assert.equal(resealed.v, 1, "re-sealing with a legacy v1 key preserves v1 version");
  const reloadedKey = await unlockKey(resealed);
  assert.deepEqual(await open(reloadedKey, resealed), { ...data, updated: true });
} finally {
  if (oldNav) Object.defineProperty(globalThis, "navigator", oldNav);
  else delete globalThis.navigator;
}

const junk = [null, "", "{}", "[]", "not json",
  JSON.stringify({ ...sealed, v: 3 }), JSON.stringify({ ...sealed, box: "" })];
for (const bad of junk) {
  assert.equal(parseVault(bad), null, String(bad));
}
console.log("vault ok");
