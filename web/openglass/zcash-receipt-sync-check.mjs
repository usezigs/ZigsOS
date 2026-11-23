// The real Zcash receipt renderer and sync loop with a disposable synthetic chain worker.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_ZEC_RECEIPT_SYNC_BASELINE === "1";
const output = browserOutput(baseline ? "zcash-receipt-sync-before" : "zcash-receipt-sync-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const transactionId = "ab".repeat(32);

async function mount(theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async ({ theme, txid }) => {
    const { state, ui } = await import("/app-state.js");
    const { setZ } = await import("/app-engine.js");
    const { setIdb } = await import("/app-keystore.js");
    const { setChain, runSync } = await import("/app-chain.js");
    const { draw } = await import("/app-loop.js");
    const recipient = "utest1" + "r".repeat(180), amount = 25_000_000, fee = 15_000;
    const balance = { spendable: 100_000_000, pending: 0, max_send: 99_985_000, height: 4500000, tip: 4500000 };
    const url = location.origin;
    let include = true, attempt = null, syncing = null;
    setIdb(async () => undefined);
    setZ({ latestHeight: async () => balance.height, isDeepReorg: () => false,
      secretSeal: () => "synthetic-sync-cache", normalizeAddress: address => address, payeeAddress: address => address,
      inspect: () => JSON.stringify({ txid, sighash: "synthetic-receipt-sighash", tx_version: "v5", fee,
        standard_fee: fee, expiry_height: 4500030, lines: [{ kind: "spend", value: amount + fee },
          { kind: "output", pool: "Orchard", who: recipient, value: amount, memo_status: "empty" }] }),
      expiryState: () => JSON.stringify({ expired: false, seconds_left: 1200, blocks_left: 30 }) });
    state.wallet.orchard_fvk = "synthetic-viewing-fixture";
    const cw = { sync: () => attempt ? attempt.promise : Promise.resolve(JSON.stringify(balance)),
      mempool: async () => "[]", received: () => "[]", sent: () => JSON.stringify(include ? [txid] : []),
      snapshot: () => "{}" };
    const chain = { gid: state.gid, cw, url, net: { servers: [url] }, received: [] };
    setChain(chain);
    const session = { id: "synthetic-zcash-receipt", pczt: "synthetic-proposal", status: "broadcast", createdAt: Date.now(),
      by: 1, amount, fee, payees: [{ to: recipient, amount, memo: "" }], broadcastAt: Date.now(), broadcastTxid: txid,
      final: { txid, tx_hex: "00", size: 1 } };
    state.sessions = [session];
    state.sid = session.id;
    ui.tab = "activity";
    document.documentElement.dataset.theme = theme;
    await runSync(chain);
    draw();

    globalThis.receiptSyncFixture = {
      start() { attempt = Promise.withResolvers(); syncing = runSync(chain); draw(); },
      async finish(failed, observed = true) {
        include = observed;
        if (failed) attempt.reject(new Error("Synthetic refresh response failed."));
        else attempt.resolve(JSON.stringify(balance));
        await syncing;
        attempt = null;
        draw();
      },
      facts() { return { syncing: !!chain.syncing, failed: !!chain.error, included: chain.sent.has(txid), lastRead: chain.balAt }; },
      resetObservation() { Object.assign(chain, { bal: null, balAt: null, sent: new Set() }); },
    };
  }, { theme, txid: transactionId });
}

async function capture(name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`) });
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await mount(theme);
    const dialog = page.getByRole("dialog", { name: "Payment details" });
    await dialog.getByRole("heading", { name: "Transaction in a block", exact: true }).waitFor();
    const blockStatus = dialog.locator('[data-motion-watch="landed:zec"]');
    const syncNotice = dialog.locator("[data-receipt-sync]");
    const heading = dialog.locator(".pay-status");
    const blockEvidence = await heading.innerText();
    const first = await page.evaluate(() => receiptSyncFixture.facts());
    assert.ok(first.included && first.lastRead > 0, "The initial successful sync holds the checked transaction");
    assert.equal(await syncNotice.count(), 0, "The current receipt needs no refresh warning");
    await capture("current", width);

    await page.evaluate(() => receiptSyncFixture.start());
    assert.deepEqual(await page.evaluate(() => receiptSyncFixture.facts()), { ...first, syncing: true });
    if (baseline) assert.equal(await syncNotice.count(), 0, "The original receipt does not mention the pending refresh");
    else assert.match(await syncNotice.innerText(), /Refreshing Zcash block data.*last available sync/i);
    assert.equal(await heading.innerText(), blockEvidence, "The earlier included outcome remains available during refresh");
    await capture("refreshing", width);

    await page.evaluate(() => receiptSyncFixture.finish(true));
    assert.deepEqual(await page.evaluate(() => receiptSyncFixture.facts()), { ...first, failed: true });
    if (baseline) assert.equal(await syncNotice.count(), 0, "The original receipt does not mention a failed refresh");
    else assert.match(await syncNotice.innerText(), /latest Zcash sync failed.*last available sync/i);
    assert.equal(await heading.innerText(), blockEvidence, "The failed refresh does not erase the prior block outcome");
    assert.match(await blockStatus.innerText(), /A synced block holds the payment/);
    assert.equal(await dialog.getByText(transactionId, { exact: true }).count(), 1, "The transaction identifier stays on the receipt");
    await capture("failed", width);

    await page.evaluate(async () => { receiptSyncFixture.start(); await receiptSyncFixture.finish(false); });
    const fresh = await page.evaluate(() => receiptSyncFixture.facts());
    assert.ok(fresh.lastRead > first.lastRead && !fresh.failed && !fresh.syncing && fresh.included);
    assert.equal(await syncNotice.count(), 0, "A new successful refresh removes the limitation");
    assert.equal(await heading.innerText(), blockEvidence, "A successful refresh preserves the existing block evidence");
    await capture("recovered", width);

    if (!baseline) {
      await page.evaluate(async () => {
        receiptSyncFixture.resetObservation();
        receiptSyncFixture.start();
        await receiptSyncFixture.finish(true);
      });
      assert.match(await syncNotice.innerText(), /latest Zcash sync failed.*Block status is unavailable until a sync finishes/i);
      assert.match(await blockStatus.innerText(), /has not synced the blocks since you opened this wallet/);
      assert.equal(await dialog.getByRole("heading", { name: "Transaction in a block", exact: true }).count(), 0);
    }
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured Zcash receipts before qualifying a pending or failed refresh."
    : "Verified Zcash receipt sync context and retained block evidence in desktop and mobile views.");
} finally {
  await browser.close();
}
