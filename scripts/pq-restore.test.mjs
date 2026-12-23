// One isolated process per synthetic wallet. The page rig keeps background timers alive.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const versions = [1, 2, 3];
const networks = ["testnet", "mainnet"];
const version = Number(process.argv[2]);
if (versions.includes(version) && networks.includes(process.argv[3])) {
  let phase = "create";
  try {
    await exercise(version, process.argv[3], label => { phase = label; });
    process.exit(0);
  } catch {
    // Even assertion failures in the WASM or store must never report secret values.
    process.stdout.write("failure at " + phase + "\n");
    process.exit(1);
  }
} else {
  for (const v of versions) for (const net of networks) test("encrypted shared-wallet restore v" + v + " " + net, () => {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), String(v), net], {
      encoding: "utf8", timeout: 9500,
    });
    const where = run.stdout?.match(/^failure at ([a-z ]+)$/m)?.[1] ?? "isolated run";
    assert.equal(run.status, 0, "Restore failed at " + where);
  });
}

async function exercise(v, network, phase) {
  const { loadRig, sleep, storage } = await import("../web/test/sol-rig.mjs");
  const rig = await loadRig();
  const { me } = await import("../web/app-groups.js");
  const { putKey } = await import("../web/app-keystore.js");
  const { newRoom, signPairMatches } = await import("../web/chat.js");
  const { relayNamespace, relayWriteKey } = await import("../web/relay-write-auth.js");
  const { checkBackupPayload } = await import("../web/backup-check.js");
  const { t, data, Z, waitFor } = rig;
  let gid;
  if (v === 3) {
    gid = await rig.wallet({ network });
  } else {
    // Older versions cannot be issued by the production create button.
    // Reconstruct just their group header, then use the actual seat ceremony.
    const { key } = newRoom();
    gid = await relayNamespace(await relayWriteKey(key));
    assert.ok(await putKey(gid, key));
    data.set("groups/" + gid, { name: "Synthetic", n: 3, t: 2, network, createdBy: me, version: v });
    t.openGroup(gid);
    await waitFor("header", () => t.state.g?.version === v, 3000);
    phase("ceremony");
    for (const i of [1, 2, 3]) await t.takeSeat(i, v);
    await waitFor("verified", () => t.state.wallet && t.seatCheck(1) === true, 6000);
  }
  phase("backup");
  const key = gid + ":1";
  await t.exclusive("secrets", () => t.putSecHeld(gid, 1, {
    nonces: { synthetic: { sighash: "excluded" } },
  }));
  assert.equal(t.sec(gid, 1).nonces.synthetic.sighash, "excluded");
  const expected = JSON.parse(t.backupText(1));
  assert.equal(expected.secret.nonces, undefined);
  assert.equal(expected.secret.version, v);
  const pass = randomBytes(32).toString("hex");
  const sealed = Z.backupSeal(pass, JSON.stringify(expected));
  assert.throws(() => Z.backupOpen(pass + "x", sealed));
  const recovered = JSON.parse(Z.backupOpen(pass, sealed));
  assert.ok(checkBackupPayload(recovered, expected));
  assert.equal(recovered.wallet.network, network);
  for (const mutate of [
    b => { b.secret.version = v === 1 ? 2 : 1; },
    b => { b.wallet.network = network === "mainnet" ? "testnet" : "mainnet"; },
    b => { b.threshold = 1; },
  ]) {
    const bad = structuredClone(recovered);
    mutate(bad);
    assert.throws(() => checkBackupPayload(bad, expected));
  }
  const doc = JSON.stringify(recovered.wallet);
  const pk = JSON.stringify(recovered.secret.publicKeyPackage);
  phase("provenance");
  if (v === 1) {
    assert.ok(!recovered.secret.vaultSk);
    assert.ok(JSON.parse(Z.walletVerify(doc, pk)).ok);
    assert.throws(() => Z.walletVerifyV2(doc, pk, randomBytes(32).toString("hex")));
  } else {
    assert.equal(recovered.wallet.version, 2);
    assert.ok(JSON.parse(Z.walletVerifyV2(doc, pk, recovered.secret.vaultSk)).ok);
    const wrong = randomBytes(32).toString("hex");
    assert.throws(() => Z.walletVerifyV2(doc, pk, wrong));
    for (const vaultSk of [undefined, wrong]) {
      const bad = structuredClone(recovered);
      bad.secret.vaultSk = vaultSk;
      assert.throws(() => checkBackupPayload(bad, expected));
    }
  }
  phase("remove seat");
  const other = JSON.stringify(t.sec(gid, 2).keyPackage);
  delete t.secrets[key];
  await t.putSec(gid, 2, {});
  t.refilter();
  await sleep(200);
  assert.ok(!t.localSeats().includes(1));
  assert.equal(JSON.parse(storage.get("zf-secrets"))[key], undefined);
  phase("restore");
  await t.applyBackup(recovered, true);
  await waitFor("restored", () => t.seatCheck(1) === true && !t.restoreWatch.has(key)
    && t.sec(gid, 1)?.backupSaved, 5000);
  const local = JSON.parse(storage.get("zf-secrets"))[key];
  assert.ok(local.vaultSk === expected.secret.vaultSk);
  assert.deepEqual(local.keyPackage, expected.secret.keyPackage);
  assert.deepEqual(local.publicKeyPackage, expected.secret.publicKeyPackage);
  assert.equal(local.nonces?.synthetic, undefined);
  assert.equal(local.version, v);
  if (v === 3) {
    await waitFor("writable", () => t.canWriteAs(1), 2000);
    assert.ok(local.signSk && local.signSk === expected.secret.signSk);
    assert.ok(await signPairMatches(local.signSk, t.state.seats[1].signPk));
  }
  assert.ok(JSON.stringify(t.sec(gid, 2).keyPackage) === other);
  assert.ok(t.state.wallet.address === recovered.wallet.address);
  assert.equal(t.state.g.version, v);
  if (v === 1) {
    phase("legacy move");
    const replacement = await t.createGroup("Replacement", 3, 2, gid, network);
    assert.notEqual(replacement, gid);
    await waitFor("first seat", () => t.state.gid === replacement && t.state.seats[1], 2000);
    for (const i of [2, 3]) await t.takeSeat(i, 3);
    await waitFor("replacement", () => t.state.wallet && t.seatCheck(1) === true, 6000);
    assert.equal(t.state.g.version, 3);
    assert.equal(t.state.g.movedFrom, gid);
    assert.equal(t.state.wallet.network, network);
    assert.notEqual(t.state.wallet.address, recovered.wallet.address);
    assert.ok(t.sec(replacement, 1).vaultSk);
    assert.deepEqual(JSON.parse(storage.get("zf-secrets"))[key].keyPackage, local.keyPackage);
    t.openGroup(gid);
    await waitFor("original", () => t.state.g?.movedTo === replacement && t.state.wallet
      && t.seatCheck(1) === true, 3000);
    assert.equal(t.state.g.version, 1);
    assert.ok(t.state.wallet.address === recovered.wallet.address);
    assert.ok(!t.sec(gid, 1).vaultSk);
  }
}
