// Combined per-device recovery exercises the real page controllers, both wallet engines,
// and the authenticated backup cipher with disposable shares and an in-memory relay.
// Run with Node.js 26: node web/test/device-backup.mjs
import assert from "node:assert/strict";
import { signPairMatches } from "../chat.js";
import { loadRig, mainnetConfig, sleep, storage } from "./sol-rig.mjs";

const rig = await loadRig();
const { t, Z, data, waitFor } = rig;
const { backupCheckExpected, deviceBackupText } = await import("../app-backups.js");
const { acceptPrivate, privateServed, solReady } = await import("../app-sol.js");
const { checkBackupPayload, checkSavedBackup } = await import("../backup-check.js");
const { readDeviceBackup, SOL_LABELS } = await import("../device-backup.js");
const clone = structuredClone;
const PASS = "synthetic combined recovery phrase 4938";
const saved = [];
t.setDownloads({ save: async (file) => { saved.push(file); } });

const gid = await rig.wallet({ name: "Combined recovery test" });
await t.solLoad();
await t.sol.add();
await waitFor("both wallet engines prepared", () => solReady()
  && [1, 2, 3].every((i) => data.has("groups/" + gid + "/soldone/" + i)), 40000);
const key = gid + ":1";
const solOf = () => t.sec(gid, 1)?.sol ?? {};

// One file carries just one device's two independently generated key shares. Signing
// nonces, in-flight state, proving snapshots and separately derived fee secrets stay out.
await t.exclusive("secrets", () => t.putSecHeld(gid, 1, {
  nonces: { synthetic: { sighash: "do-not-export-zcash-nonce" } },
  sol: { ...solOf(), nonces: { synthetic: "do-not-export-solana-nonce" },
    snapshot: "do-not-export-proving-snapshot", feeKey: "do-not-export-fee-key" },
}));
const bundle = JSON.parse(await deviceBackupText(1));
assert.equal(bundle.kind, "zigs-device-backup");
assert.equal(bundle.version, 1);
assert.equal(bundle.group, gid);
assert.equal(bundle.seat, 1);
for (const part of [bundle.zcash, bundle.solana]) {
  assert.equal(part.group, gid);
  assert.equal(part.seat, 1);
}
assert.equal(bundle.zcash.kind, "zigs-key-share");
assert.equal(bundle.solana.kind, "zigs-sol-backup");
assert.deepEqual(bundle.zcash.secret.keyPackage, t.sec(gid, 1).keyPackage);
assert.deepEqual(bundle.solana.keyPackage, solOf().keyPackage);
assert.notDeepEqual(bundle.zcash.secret.keyPackage, bundle.solana.keyPackage);
for (const marker of ["do-not-export-zcash-nonce", "do-not-export-solana-nonce",
  "do-not-export-proving-snapshot", "do-not-export-fee-key"]) {
  assert.equal(JSON.stringify(bundle).includes(marker), false);
}
assert.equal(JSON.parse(t.backupText(1)).kind, "zigs-key-share", "legacy Zcash payload stays supported");
assert.equal(JSON.parse(t.backupText(1)).secret.sol, undefined);

// Declining the file save must not claim either chain has a saved backup.
await t.exclusive("secrets", () => t.putSecHeld(gid, 1, {
  backupSaved: false, sol: { ...solOf(), backupSaved: false },
}));
t.setDownloads({ save: async () => { throw Object.assign(new Error("synthetic declined save"), { code: "declined" }); } });
assert.equal(await t.saveBackup(1, PASS), false);
assert.equal(t.sec(gid, 1).backupSaved, false);
assert.equal(solOf().backupSaved, false);
t.setDownloads({ save: async (file) => { saved.push(file); } });
assert.equal(await t.saveBackup(1, PASS), true);
assert.equal(saved.length, 1, "a device backup is one download");
const encrypted = saved[0].data;
assert.equal(JSON.parse(encrypted).kind, "zigs-backup");
assert.equal(encrypted.includes(bundle.solana.solSeed), false);
assert.equal(encrypted.includes(bundle.zcash.secret.keyPackage.signing_share), false);
const opened = JSON.parse(Z.backupOpen(PASS, encrypted));
assert.deepEqual(opened, bundle);
assert.equal(t.sec(gid, 1).backupSaved, true);
assert.equal(solOf().backupSaved, true, "one completed save covers both included chains");
assert.throws(() => Z.backupOpen("incorrect synthetic recovery phrase", encrypted));
const tampered = JSON.parse(encrypted);
tampered.ct = (tampered.ct[0] === "A" ? "B" : "A") + tampered.ct.slice(1);
assert.throws(() => Z.backupOpen(PASS, JSON.stringify(tampered)));

// Checking the combined file is read-only and must match both shares before acknowledging
// both chains. Individual chain checks also accept their child in a combined file.
const beforeCheck = clone(t.sec(gid, 1));
assert.equal(checkBackupPayload(opened, bundle), true);
assert.equal(checkBackupPayload(opened, bundle.zcash), true);
assert.equal(checkBackupPayload(opened, bundle.solana), true);
assert.throws(() => checkBackupPayload(bundle.zcash, bundle));
const damagedCheck = clone(bundle);
damagedCheck.solana.solSeed = "11".repeat(32);
assert.throws(() => checkBackupPayload(damagedCheck, bundle));
const asFile = (text) => ({ size: new TextEncoder().encode(text).length, text: async () => text });
assert.equal(await checkSavedBackup(asFile(encrypted), PASS, bundle,
  async (phrase, text) => Z.backupOpen(phrase, text)), true);
await assert.rejects(() => checkSavedBackup(asFile(encrypted), "incorrect synthetic recovery phrase", bundle,
  async (phrase, text) => Z.backupOpen(phrase, text)));
assert.deepEqual(t.sec(gid, 1), beforeCheck, "checking never replaces shares or nonces");

// The envelope and read-only verifier recognize every supported Solana mode and
// refuse a file whose network/mode differs from the verified local snapshot.
assert.deepEqual(SOL_LABELS.toSorted(), ["devnet", "mainnet-plain", "mainnet-private"]);
for (const cluster of SOL_LABELS) {
  const labeled = clone(bundle);
  labeled.solana.cluster = cluster;
  assert.equal(readDeviceBackup(labeled), labeled);
  assert.equal(checkBackupPayload(labeled, clone(labeled)), true);
  const wrongMode = clone(labeled);
  wrongMode.solana.cluster = SOL_LABELS.find((label) => label !== cluster);
  assert.throws(() => checkBackupPayload(wrongMode, labeled));
}
const unsupportedMode = clone(bundle);
unsupportedMode.solana.cluster = "mainnet";
assert.throws(() => readDeviceBackup(unsupportedMode));

// A temporarily unavailable Solana controller must not block checking a legacy
// Zcash file or produce a snapshot that claims unavailable Solana checks.
const controller = t.sol.ctl, controllerGid = controller.gid;
try {
  controller.gid = null;
  assert.equal(solReady(), false);
  const zcashSnapshot = backupCheckExpected(gid, 1, "device");
  assert.equal(Object.hasOwn(zcashSnapshot, "solana"), false);
  assert.equal(checkBackupPayload(bundle.zcash, zcashSnapshot.zcash), true);
} finally { controller.gid = controllerGid; }

// Structural and identity errors in either child are rejected before staging Zcash,
// including a malformed optional Solana part and unsupported envelope versions.
for (const change of [
  (b) => { b.version = 2; },
  (b) => { b.seat = 2; },
  (b) => { b.group = "b".repeat(20); },
  (b) => { b.solana.seat = 2; },
  (b) => { b.solana.group = "b".repeat(20); },
  (b) => { b.solana.solSeed = "invalid"; },
  (b) => { b.solana = null; },
  (b) => { b.zcash = null; },
]) {
  const invalid = clone(bundle);
  change(invalid);
  const before = clone(t.sec(gid, 1)), watchSize = t.restoreWatch.size;
  await assert.rejects(() => t.applyBackup(invalid, true));
  assert.deepEqual(t.sec(gid, 1), before);
  assert.equal(t.restoreWatch.size, watchSize);
}
await assert.rejects(() => t.applyBackup(bundle, false), /encrypt/i);

// Restore one file into a browser missing that share, leaving the other seats intact.
// Success means both chains finished their original wallet-fit and storage checks.
const seat2 = clone(t.sec(gid, 2).keyPackage);
const originalZcash = clone(bundle.zcash.secret.keyPackage);
const originalSolana = clone(bundle.solana.keyPackage);
delete t.secrets[key];
await t.putSec(gid, 2, {});
t.refilter();
await sleep(200);
assert.equal(t.localSeats().includes(1), false);
await t.applyBackup(opened, true);
await waitFor("combined share restored and verified", () => t.seatCheck(1) === true
  && solOf().keyPackage && !t.sec(gid, 1)?.combinedRestorePending
  && !t.restoreWatch.has(key), 45000);
assert.deepEqual(t.sec(gid, 1).keyPackage, originalZcash);
assert.deepEqual(solOf().keyPackage, originalSolana);
assert.equal(solOf().solSeed, bundle.solana.solSeed);
assert.equal(solOf().restored, true);
assert.equal(t.sec(gid, 1).nonces?.synthetic, undefined);
assert.equal(solOf().nonces, undefined);
assert.equal(solOf().snapshot, undefined);
assert.deepEqual(t.sec(gid, 2).keyPackage, seat2, "another device's share is untouched");
await waitFor("restored v3 document-signing key is saved", () =>
  t.canWriteAs(1) && !!JSON.parse(storage.get("zf-secrets"))[key]?.signSk);
const persisted = JSON.parse(storage.get("zf-secrets"))[key];
assert.equal(await signPairMatches(persisted.signSk, t.state.seats[1].signPk), true,
  "the saved document-signing key matches the verified device");
assert.deepEqual(persisted.keyPackage, originalZcash);
assert.deepEqual(persisted.sol.keyPackage, originalSolana);

// Reopening the same bundle cannot replace current signing nonces or create another
// independent participant. An already restored matching Solana part stays intact.
await t.exclusive("secrets", () => t.putSecHeld(gid, 1, {
  nonces: { current: { sighash: "retain-current-zcash-nonce" } },
}));
const heldSolana = clone(solOf());
await t.applyBackup(opened, true);
await waitFor("matching restored share reopened safely", () => !t.sec(gid, 1)?.combinedRestorePending
  && !t.restoreWatch.has(key), 45000);
assert.equal(t.sec(gid, 1).nonces.current.sighash, "retain-current-zcash-nonce");
assert.deepEqual(solOf(), heldSolana);
assert.deepEqual(t.localSeats().toSorted((a, b) => a - b), [1, 2, 3]);

// Missing published Solana data leaves a visible partial restore, rather than a
// false claim that both chains succeeded. The unchanged file can be retried once
// the original authenticated relay document becomes available again.
const donePath = "groups/" + gid + "/soldone/1";
const publishedDone = clone(data.get(donePath));
delete t.secrets[key];
await t.putSec(gid, 2, {});
data.delete(donePath);
rig.notify();
t.refilter();
await sleep(200);
await t.applyBackup(opened, true);
await waitFor("partial restore records the missing Solana part", () => t.seatCheck(1) === true
  && t.sec(gid, 1)?.combinedRestorePending === true && !t.restoreWatch.has(key), 45000);
assert.deepEqual(t.sec(gid, 1).keyPackage, originalZcash);
assert.equal(solOf().keyPackage, undefined, "unverified Solana data was not stored");
assert.match(t.banner.text, /Solana/i);
data.set(donePath, publishedDone);
rig.notify();
await waitFor("original Solana document available again", () => !!t.sol.ctl.docs.soldone[1]);
await t.applyBackup(opened, true);
await waitFor("same file completes the interrupted restore", () => !!solOf().keyPackage
  && !t.sec(gid, 1)?.combinedRestorePending && !t.restoreWatch.has(key), 45000);
assert.deepEqual(solOf().keyPackage, originalSolana);

// An explicit Zcash-only save remains available even when this device also holds
// Solana. It must say what it contains and leave Solana's saved flag untouched.
const explicitZcash = JSON.parse(await deviceBackupText(1, { zcashOnly: true }));
assert.equal(explicitZcash.group, gid);
assert.equal(Object.hasOwn(explicitZcash, "solana"), false);
assert.deepEqual(explicitZcash.zcash.secret.keyPackage, originalZcash);
await t.exclusive("secrets", () => t.putSecHeld(gid, 1, {
  backupSaved: false, sol: { ...solOf(), backupSaved: false },
}));
const savesBeforeZcashOnly = saved.length;
assert.equal(await t.saveBackup(1, PASS, { zcashOnly: true }), true);
assert.equal(saved.length, savesBeforeZcashOnly + 1);
const explicitSaved = JSON.parse(Z.backupOpen(PASS, saved.at(-1).data));
assert.equal(Object.hasOwn(explicitSaved, "solana"), false);
assert.equal(t.sec(gid, 1).backupSaved, true);
assert.equal(solOf().backupSaved, false, "Zcash-only save cannot mark Solana saved");

// A wallet with no Solana share still produces one explicitly Zcash-only file.
const zcashOnly = await rig.wallet({ name: "Zcash-only recovery test" });
const only = JSON.parse(await deviceBackupText(1));
assert.equal(only.group, zcashOnly);
assert.equal(only.zcash.kind, "zigs-key-share");
assert.equal(Object.hasOwn(only, "solana"), false);
assert.equal(only.zcash.secret.sol, undefined);

// Exercise both mainnet routing branches with real disposable engine shares and
// synthetic service probes. These ceremonies and restores never submit funds.
mainnetConfig.status = 200;
delete t.ui.plainServed;
const fixtureFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => String(url) === "/sol/worker-mainnet.js"
  ? new Response(null, { status: 200 }) : fixtureFetch(url, init);
delete t.ui.privateServed;
privateServed();
await waitFor("synthetic private-mainnet service probe", () => t.ui.privateServed === true);

async function restoreMainnetBundle(mode, n = 3, k = 2) {
  const seats = Array.from({ length: n }, (_, i) => i + 1);
  const walletId = await rig.wallet({ name: "Combined " + mode + " recovery", network: "mainnet", n, k });
  if (mode === "mainnet-private") {
    acceptPrivate(walletId);
    await rig.db.doc("groups/" + walletId).update({ solana: true, solMode: mode });
    await t.putSec(walletId, 1, { solAuto: true });
  } else {
    await t.plainLoad();
    await waitFor("plain controller follows mainnet wallet", () => t.plainSol?.ctl.gid === walletId);
    await t.plainSol.add();
  }
  await waitFor(mode + " preparation", () => solReady()
    && seats.every((seat) => data.has("groups/" + walletId + "/soldone/" + seat)
      && data.has("groups/" + walletId + "/solfee/" + seat)), 45000);
  const mainnetBundle = JSON.parse(await deviceBackupText(1));
  assert.equal(mainnetBundle.solana.cluster, mode);
  assert.equal(checkBackupPayload(mainnetBundle, backupCheckExpected(walletId, 1, "device")), true);
  delete t.secrets[walletId + ":1"];
  await t.putSec(walletId, 2, {});
  t.refilter();
  await sleep(200);
  await t.applyBackup(mainnetBundle, true);
  await waitFor(mode + " combined recovery", () => t.seatCheck(1) === true
    && t.sec(walletId, 1)?.sol?.keyPackage && !t.sec(walletId, 1)?.combinedRestorePending
    && !t.restoreWatch.has(walletId + ":1"), 45000);
  assert.deepEqual(t.sec(walletId, 1).keyPackage, mainnetBundle.zcash.secret.keyPackage);
  assert.deepEqual(t.sec(walletId, 1).sol.keyPackage, mainnetBundle.solana.keyPackage);
  assert.equal(t.sec(walletId, 1).sol.cluster, mode);
  assert.equal(t.sec(walletId, 1).sol.restored, true);
  assert.equal(t.sec(walletId, 1).sol.feeSeed, mainnetBundle.solana.feeSeed);
  assert.equal(typeof mainnetBundle.solana.feeSeed, k === 1 ? "string" : "undefined");
}
await restoreMainnetBundle("mainnet-private");
await restoreMainnetBundle("mainnet-plain");
await restoreMainnetBundle("mainnet-private", 2, 1);
await restoreMainnetBundle("mainnet-plain", 2, 1);
globalThis.fetch = fixtureFetch;

console.log("device-backup: ok (real engines, all Solana modes, one encrypted file, both chains, checks and rejection paths)");
process.exit(0);
