// The app host and sealed wallet storage in Chromium. No wallet boot or live RPC.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();

async function bootFixture(context, page) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async () => {
    const [engine, { setZ }, keystore, vault, { solHost }, journal] = await Promise.all([
      import("/pkg/zigs_engine.js"), import("/app-engine.js"), import("/app-keystore.js"),
      import("/vault.js"), import("/app-sol.js"), import("/sol/execution-journal.js"),
    ]);
    await engine.default();
    setZ(engine);
    const host = solHost();
    const gid = host.state.gid;
    const digest = "ab".repeat(32);
    const c = { gid, host, W: { sol_approval_digest: () => digest } };
    const terms = { id: "original-payment", account: "synthetic-account", body: "synthetic-body",
      digest, signature: "synthetic-signature", intent: "synthetic-intent" };
    const original = await journal.executionContext(c, terms);
    const duplicate = await journal.executionContext(c, { ...terms, id: "separate-session" });
    globalThis.recovery = { original, duplicate, journal, keystore, vault,
      key: btoa("f".repeat(32)).replace(/=+$/, "") };
  });
}

async function unlocked(page, useVault) {
  await page.evaluate(async useVault => {
    const f = globalThis.recovery;
    if (!useVault) {
      f.keystore.setGkeys({ [f.original.scope.gid]: f.key });
      return;
    }
    const mock = { getClientExtensionResults: () => ({ prf: {
      results: { first: new Uint8Array(32).fill(17).buffer },
    } }) };
    Object.defineProperty(navigator.credentials, "get", { configurable: true, value: async () => mock });
    await f.keystore.unlockVault();
  }, useVault);
}

async function prepareVault(page) {
  await page.evaluate(async () => {
    const f = globalThis.recovery;
    const key = await f.vault.aesKey(new Uint8Array(32).fill(17));
    const data = { secrets: {}, keys: { [f.original.scope.gid]: f.key }, recipients: undefined };
    const sealed = await f.vault.seal(key, { cred: "YQ", salt: "Yg" }, data);
    localStorage.setItem("zf-vault", JSON.stringify(sealed));
    f.keystore.setLocked(sealed);
  });
}

async function record(page, name, digit) {
  return page.evaluate(async ({ name, digit }) => {
    const ctx = globalThis.recovery[name], { journal } = globalThis.recovery;
    return ctx.store.run(ctx.scope, () => {
      const current = journal.readExecution(ctx);
      return current
        ? { saved: false, entry: current }
        : { saved: true, entry: journal.recordExecution(ctx, digit.repeat(64), 1) };
    });
  }, { name, digit });
}

async function exerciseBrowser(useVault) {
  const context = await browser.newContext();
  try {
    const one = await context.newPage(), two = await context.newPage();
    await bootFixture(context, one);
    if (useVault) {
      await prepareVault(one);
      await assert.rejects(() => record(one, "original", "5"), /saved payment submission/);
    }
    await unlocked(one, useVault);
    await bootFixture(context, two);
    await unlocked(two, useVault);
    const [first, parallel] = await Promise.all([
      record(one, "original", "5"), record(two, "original", "6"),
    ]);
    assert.equal(Number(first.saved) + Number(parallel.saved), 1);
    assert.equal(first.entry.txId, parallel.entry.txId);

    // A new document starts with no controller or journal memory.
    await bootFixture(context, two);
    if (useVault) {
      await assert.rejects(() => record(two, "original", "7"), /saved payment submission/);
    }
    await unlocked(two, useVault);
    const resumed = await record(two, "duplicate", "7");
    assert.equal(resumed.saved, false);
    assert.equal(resumed.entry.txId, first.entry.txId);
    assert.notEqual(await two.evaluate(() => globalThis.recovery.duplicate.fingerprint), resumed.entry.fingerprint);

    const protectedText = await two.evaluate(() => {
      const { gid } = globalThis.recovery.original.scope;
      const key = "zf-sol-execute-v1:" + gid + ":devnet";
      return { namesDigest: Object.keys(localStorage).some(k => k.includes(globalThis.recovery.original.scope.digest)),
        containsTxId: localStorage.getItem(key).includes(globalThis.recovery.journal.readExecution(globalThis.recovery.original).txId) };
    });
    assert.deepEqual(protectedText, { namesDigest: false, containsTxId: false });
    const cleared = await two.evaluate(async () => {
      const { journal, original } = globalThis.recovery;
      const marker = journal.readExecution(original);
      await journal.releaseFinalizedFailure(original, marker,
        { status: "failed", failureCommitment: "confirmed" }, () => true);
      const held = journal.readExecution(original);
      await journal.releaseFinalizedFailure(original, marker,
        { status: "failed", failureCommitment: "finalized" }, () => true);
      return { held: !!held, empty: journal.readExecution(original) === null };
    });
    assert.deepEqual(cleared, { held: true, empty: true });
  } finally {
    await context.close();
  }
}

try {
  await exerciseBrowser(false);
  await exerciseBrowser(true);
  const context = await browser.newContext();
  const page = await context.newPage();
  await bootFixture(context, page);
  await unlocked(page, false);
  await page.evaluate(() => {
    let low = 0, high = 6_000_000;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      try { localStorage.setItem("synthetic-quota-fill", "x".repeat(mid)); low = mid; }
      catch { high = mid - 1; }
    }
  });
  await assert.rejects(() => record(page, "original", "5"), /Nothing new was submitted/);
  assert.equal(await page.evaluate(() => globalThis.recovery.journal.readExecution(globalThis.recovery.original)), null);
  console.log("Verified execution recovery across tabs and reload, with plain and passkey-sealed wallets.");
} finally {
  await browser.close();
}
