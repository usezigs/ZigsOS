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
let context, page;
const errors = [];
const transactionId = "ab".repeat(32);
const differentSubmissionId = "ef".repeat(32);

async function mount(theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async ({ theme, txid }) => {
    const { state, ui } = await import("/app-state.js");
    const { setZ } = await import("/app-engine.js");
    const { setIdb } = await import("/app-keystore.js");
    const { setDb } = await import("/app-groups.js");
    const { setChain, runSync } = await import("/app-chain.js");
    const { draw } = await import("/app-loop.js");
    const recipient = "utest1" + "r".repeat(180), amount = 25_000_000, fee = 15_000;
    const balance = { spendable: 100_000_000, pending: 0, max_send: 99_985_000, height: 4500000, tip: 4500000 };
    const url = location.origin;
    let include = true, attempt = null, syncing = null;
    setIdb(async () => undefined);
    setDb({ collection: () => ({ onSnapshot: () => () => {} }) });
    setZ({ blockSpanSeconds: () => 75, latestHeight: async () => balance.height, isDeepReorg: () => false,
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
    state.sid = null;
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
      differentSubmission(submittedId) {
        session.final.txid = "cd".repeat(32);
        session.broadcastTxid = submittedId;
        draw();
      },
      failSubmission() {
        session.final.txid = txid;
        Object.assign(session, { broadcastTxid: null, broadcastAt: null, broadcastError: "Synthetic submission interruption" });
        draw();
      },
    };
  }, { theme, txid: transactionId });
}

async function capture(name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`) });
}

try {
  for (const [width, height, theme] of [[390, 844, "light"], [1440, 900, "dark"]]) {
    context = await browser.newContext({ viewport: { width, height }, hasTouch: width === 390, reducedMotion: "reduce" });
    page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", error => errors.push(error.message));
    await mount(theme);
    const row = page.locator(".activity-ledger [data-key=pay-synthetic-zcash-receipt]");
    await row.waitFor();
    if (!baseline) {
      assert.ok(await row.getByText("In a block", { exact: true }).isVisible());
      assert.ok(await row.evaluate(node => !!(node.compareDocumentPosition(document.querySelector(".activity-resume")) & Node.DOCUMENT_POSITION_FOLLOWING)));
    }
    if (!baseline) {
      await page.evaluate(async () => {
        const { state } = await import("/app-state.js");
        const { curChain } = await import("/app-chain.js");
        state.sessions[0].note = '=Example,"quoted"';
        curChain().received = [{ height: 4499999, txid: "cd".repeat(32),
          value: 1, confirmed: false, memos: [] }];
        (await import("/app-loop.js")).draw();
      });
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Export CSV" }).click(),
      ]);
      const stream = await download.createReadStream();
      let csv = "";
      for await (const chunk of stream) csv += chunk;
      assert.ok(csv.includes(`"Outgoing","'=Example,""quoted""","0.25015 ZEC","In a block"`));
      assert.ok(csv.includes('"Incoming","Received ZEC","0.00000001 ZEC","Confirming"'));
      await page.evaluate(async () => {
        const { state } = await import("/app-state.js");
        delete state.sessions[0].note;
        (await import("/app-chain.js")).curChain().received = [];
        (await import("/app-loop.js")).draw();
      });
    }
    await capture("activity", width);
    await row.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Payment details" });
    await dialog.getByRole("heading", { name: "Transaction in a block", exact: true }).waitFor();
    const blockStatus = dialog.locator('[data-motion-watch="landed:zec"]');
    const syncNotice = dialog.locator("[data-receipt-sync]");
    const heading = dialog.locator(".pay-status");
    const blockEvidence = await heading.innerText();
    const first = await page.evaluate(() => globalThis.receiptSyncFixture.facts());
    assert.ok(first.included && first.lastRead > 0, "The initial successful sync holds the checked transaction");
    assert.equal(await syncNotice.count(), 0, "The current receipt needs no refresh warning");
    if (!baseline) {
      await page.waitForFunction(() => document.activeElement?.dataset.key === "payment-record-title");
      const explorer = dialog.getByRole("link", { name: "View submitted transaction", exact: true });
      assert.ok((await explorer.getAttribute("href")).endsWith(transactionId));
      assert.equal(await dialog.getByRole("button", { name: "Copy transaction ID", exact: true }).count(), 1);
      assert.equal(await dialog.locator(".payment-journey").count(), 0,
        "A receipt uses transaction evidence instead of the composer steps");
      assert.match(await blockStatus.innerText(), /A synced block holds the payment/);
      assert.ok(await dialog.getByText("0.25015", { exact: false }).first().isVisible());
    }
    await capture("current", width);
    if (!baseline) {
      await dialog.locator(".receipt-execution h3").scrollIntoViewIfNeeded();
      await capture("transaction-actions", width);
      await dialog.locator(".drawer-body").evaluate(body => { body.scrollTop = 0; });
    }

    await page.evaluate(() => globalThis.receiptSyncFixture.start());
    assert.deepEqual(await page.evaluate(() => globalThis.receiptSyncFixture.facts()), { ...first, syncing: true });
    if (baseline) assert.equal(await syncNotice.count(), 0, "The original receipt does not mention the pending refresh");
    else assert.match(await syncNotice.innerText(), /Refreshing Zcash block data.*last available sync/i);
    assert.equal(await heading.innerText(), blockEvidence, "The earlier included outcome remains available during refresh");
    await capture("refreshing", width);

    await page.evaluate(() => globalThis.receiptSyncFixture.finish(true));
    assert.deepEqual(await page.evaluate(() => globalThis.receiptSyncFixture.facts()), { ...first, failed: true });
    if (baseline) assert.equal(await syncNotice.count(), 0, "The original receipt does not mention a failed refresh");
    else assert.match(await syncNotice.innerText(), /latest Zcash sync failed.*last available sync/i);
    assert.equal(await heading.innerText(), blockEvidence, "The failed refresh does not erase the prior block outcome");
    assert.match(await blockStatus.innerText(), /A synced block holds the payment/);
    assert.equal(await dialog.getByText(transactionId, { exact: true }).count(), 1, "The transaction identifier stays on the receipt");
    assert.ok(await page.locator(".activity-ledger .row-note").filter({ hasText: "Couldn’t update activity" }).evaluate(note =>
      !!(note.compareDocumentPosition(note.closest(".activity-ledger").querySelector(".activity-day")) & Node.DOCUMENT_POSITION_FOLLOWING)));
    if (!baseline) {
      const failedNote = page.locator(".activity-ledger .activity-failed");
      assert.equal(await failedNote.getByRole("button", { name: "Try again", exact: true }).isEnabled(), true,
        "A failed activity read offers its own retry");
      assert.doesNotMatch(await page.locator(".activity-ledger").innerText(), /Refreshing Zcash activity/,
        "A failed read never shows beside a loading one");
    }
    await capture("failed", width);

    await page.evaluate(() => globalThis.receiptSyncFixture.start());
    if (!baseline) assert.match(await syncNotice.innerText(), /Refreshing Zcash block data/);
    await page.evaluate(() => globalThis.receiptSyncFixture.finish(false));
    const fresh = await page.evaluate(() => globalThis.receiptSyncFixture.facts());
    assert.ok(fresh.lastRead > first.lastRead && !fresh.failed && !fresh.syncing && fresh.included);
    assert.equal(await syncNotice.count(), 0, "A new successful refresh removes the limitation");
    assert.equal(await heading.innerText(), blockEvidence, "A successful refresh preserves the existing block evidence");
    await capture("recovered", width);
    if (!baseline) {
      await page.evaluate(async () => {
        const { bal } = (await import("/app-chain.js")).curChain();
        bal.tip = bal.height + 3;
        (await import("/app-loop.js")).draw();
      });
      assert.match(await syncNotice.innerText(), /hasn’t reached the latest Zcash block/);
      assert.equal(await heading.innerText(), blockEvidence);
      assert.equal(await syncNotice.locator("time").getAttribute("datetime"), new Date(fresh.lastRead).toISOString());
      await syncNotice.getByRole("button", { name: "Refresh block status" }).press("Enter");
      await syncNotice.waitFor({ state: "detached" });
      assert.equal(await heading.innerText(), blockEvidence);
      assert.ok(await page.evaluate(() => globalThis.receiptSyncFixture.facts().lastRead) > fresh.lastRead);
    }

    if (!baseline) {
      await page.evaluate(async () => {
        globalThis.receiptSyncFixture.resetObservation();
        globalThis.receiptSyncFixture.start();
        await globalThis.receiptSyncFixture.finish(true);
      });
      assert.match(await syncNotice.innerText(), /latest Zcash sync failed.*Block status is unavailable until a sync finishes/i);
      assert.match(await blockStatus.innerText(), /has not synced the blocks since you opened this wallet/);
      assert.equal(await dialog.getByRole("heading", { name: "Transaction in a block", exact: true }).count(), 0);
      await capture("submitted-status-unavailable", width);
      await page.evaluate(async () => {
        globalThis.receiptSyncFixture.start();
        await globalThis.receiptSyncFixture.finish(false, false);
      });
      assert.ok(await dialog.getByRole("heading", { name: "Transaction submitted", exact: true }).isVisible());
      assert.ok(await dialog.getByText("Proposed to leave the wallet", { exact: true }).isVisible());
      await capture("submitted-pending", width);
      assert.match(await dialog.locator(".payee-item").innerText(), /Proposal · Shielded on chain/);
      await page.evaluate(id => globalThis.receiptSyncFixture.differentSubmission(id), differentSubmissionId);
      assert.match(await dialog.locator(".payee-item").innerText(), /cannot confirm whether this address and amount are public/);
      assert.doesNotMatch(await dialog.locator(".payee-item").innerText(), /Shielded on chain/);
      assert.ok(await dialog.getByText(/This browser could not match them to the submitted transaction/).isVisible());
      assert.ok(await dialog.getByText("Proposed to leave the wallet", { exact: true }).isVisible());
      assert.ok(await dialog.getByText("Matches the proposed transaction", { exact: true }).isVisible());
      assert.ok(await dialog.getByRole("button", { name: "Copy proposed transaction ID", exact: true }).isVisible());
      assert.ok(await dialog.getByRole("button", { name: "Copy submitted transaction ID", exact: true }).isVisible());
      assert.ok(await dialog.getByRole("button", { name: "Copy prepared transaction ID", exact: true }).isVisible());
      assert.match(await dialog.locator(".review-costs").innerText(), /Proposed amounts and network cost/);
      assert.match(await dialog.locator(".payment-stage-bar").getAttribute("aria-label"), /Last recorded stage: Submitted/);
      if (width === 390) {
        await page.setViewportSize({ width: 320, height: 780 });
        for (const scale of ["100%", "200%"]) {
          await page.evaluate(value => { document.documentElement.style.fontSize = value; }, scale);
          await settleOverview(page);
          const wide = await dialog.evaluate(node => [...node.querySelectorAll(
            ".receipt-execution, .receipt-identifier, .review-heading, .leaves, .review-costs, .privacy-notice, .pay-status, .payment-stage-bar"
          )].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => [n.className, n.scrollWidth, n.clientWidth]));
          assert.deepEqual(wide, [], "Receipt labels and values fit at " + scale + " root text");
        }
        await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
        await page.setViewportSize({ width, height });
      }
      assert.ok((await dialog.getByRole("link", { name: "View submitted transaction", exact: true }).getAttribute("href")).endsWith(differentSubmissionId));
      await page.evaluate(() => globalThis.receiptSyncFixture.failSubmission());
      assert.ok(await dialog.getByRole("heading", { name: "The send did not finish", exact: true }).isVisible());
      assert.ok(await dialog.getByRole("button", { name: "Copy prepared transaction ID", exact: true }).isVisible());
      assert.equal(await dialog.getByRole("link", { name: "View submitted transaction", exact: true }).count(), 0);
      await capture("submission-interrupted", width);

      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await page.waitForFunction(() => document.activeElement?.dataset.key === "pay-synthetic-zcash-receipt");
      assert.match(await row.innerText(), /Proposed debit.*Check submission/s);
      assert.doesNotMatch(await row.locator(".money").innerText(), /^−/);
      if (width === 390) {
        await row.tap();
        const close = dialog.getByRole("button", { name: "Close", exact: true });
        await close.waitFor();
        assert.ok((await close.boundingBox()).height >= 44, "The receipt close control is touch-sized");
        await close.tap();
        await dialog.waitFor({ state: "detached" });
      }
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured Zcash receipts before qualifying a pending or failed refresh."
    : "Verified Zcash receipt sync context and retained block evidence in desktop and mobile views.");
} finally {
  await browser.close();
}
