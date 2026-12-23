// In-memory regtest fixtures only. No seeds, signing shares or files are exported.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { backupPolicy, compareEnrollment, enrollPolicy, restorePolicy } from "./pq-policy.mjs";

const module = new WebAssembly.Module(readFileSync(new URL("../web/pkg/zigs_engine_bg.wasm", import.meta.url)));
const writer = await import("../web/pkg/zigs_engine.js?writer");
const reader = await import("../web/pkg/zigs_engine.js?reader");
assert.ok(writer.initSync({ module }) !== reader.initSync({ module }));
const key = marker => marker.repeat(40);
const enrolled = enrollPolicy({ network: "regtest", keys: ["03", "01", "02"].map(key) });
// Retained by a trusted device, never reconstructed from the file being opened.
function trustedDevice() {
  const local = enrollPolicy({ network: "regtest", keys: ["03", "01", "02"].map(key) });
  return compareEnrollment(local, local.keys.map(key => ({ key, backup: backupPolicy(local) })));
}

const passphrase = randomBytes(32).toString("hex");
const prefix = "zigs-regtest-pq-public-policy-v1\n";
function seal(policy) {
  return writer.backupSeal(passphrase, prefix + backupPolicy(policy));
}
function restore(file, anchor, pass = passphrase) {
  const payload = reader.backupOpen(pass, file);
  if (!payload.startsWith(prefix)) throw new Error("Unrecognized policy payload");
  return restorePolicy(payload.slice(prefix.length), anchor);
}

test("fresh WASM instance recovers the exact public roster and script", () => {
  const first = seal(enrolled);
  const second = seal(enrolled);
  assert.ok(first !== second);
  assert.ok(!first.includes(enrolled.body) && !first.includes(passphrase));
  assert.deepEqual(restore(first, trustedDevice()), enrolled);
  assert.deepEqual(restore(second, trustedDevice()), enrolled);
});

test("wrong passphrase, modified header, ciphertext, tag and truncation fail", () => {
  const file = seal(enrolled);
  const anchor = trustedDevice();
  assert.throws(() => restore(file, anchor, passphrase + "x"));
  assert.throws(() => restore(file.slice(0, -1), anchor));
  for (const [field, index] of [["nonce", 0], ["ct", 0], ["ct", -1]]) {
    const changed = JSON.parse(file);
    const bytes = Buffer.from(changed[field], "base64");
    bytes[index === -1 ? bytes.length - 1 : index] ^= 1;
    changed[field] = bytes.toString("base64");
    assert.throws(() => restore(JSON.stringify(changed), anchor));
  }
});

test("decryption alone cannot replace independent enrollment", () => {
  const anchor = trustedDevice();
  const reordered = enrollPolicy({ network: "regtest", keys: enrolled.keys.toReversed() });
  assert.equal(reordered.body, anchor.body);
  const substituted = enrollPolicy({ network: "regtest", keys: ["03", "01", "04"].map(key) });
  for (const other of [reordered, substituted]) {
    const file = seal(other);
    assert.throws(() => restore(file, anchor), /Different enrolled policy/);
  }
  const file = seal(enrolled);
  assert.throws(() => restore(file, undefined), /Malformed synthetic policy record/);
});

test("reject unrelated decrypted payloads and noncanonical copies", () => {
  const canonical = backupPolicy(enrolled);
  const anchor = trustedDevice();
  const unrelated = writer.backupSeal(passphrase, canonical);
  assert.throws(() => restore(unrelated, anchor), /Unrecognized policy payload/);
  const invalid = writer.backupSeal(passphrase, prefix + canonical + " ");
  assert.throws(() => restore(invalid, anchor), /Noncanonical backup/);
});
