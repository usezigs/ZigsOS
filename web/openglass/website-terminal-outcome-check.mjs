// Real Connected sites and Activity views with disposable public Solana proposal rows.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { seedConnectedWallet, websiteTransferVector } from "./connected-wallet-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_WEBSITE_TERMINAL_BASELINE === "1";
const output = browserOutput(baseline ? "website-terminal-before" : "website-terminal-after");
const browser = await launchTestBrowser();
const wire = await websiteTransferVector();
const origin = "https://shop.example.invalid";
const outcomes = [
  ["submitted", "Website payment submitted"],
  ["failed-on-chain", "Website payment failed on Solana"],
  ["ended", "Website payment proposal ended"],
];

async function mount(context, page, theme) {
  await overviewFixture(context, page, { messaging: true });
  await seedConnectedWallet(page, { memoryStore: true });
  await page.evaluate(({ theme, origin }) => {
    document.documentElement.dataset.theme = theme;
    const send = message => window.postMessage({ target: "zigs-wallet-v1", ...message }, location.origin);
    const fixture = globalThis.websiteTerminalFixture = { responses: [], send,
      ask(id, method, params) { send({ type: "request", id, origin, expiresAt: Date.now() + 120_000, method, params }); },
      openPayment(id, transaction) {
        fixture.ask(id, "signAndSendTransaction", { transaction, account: fixture.account, chain: "solana:mainnet" });
      } };
    window.addEventListener("message", event => {
      if (event.source === window && event.origin === location.origin && event.data?.target === "zigs-content-v1"
        && event.data.type === "response") fixture.responses.push(event.data);
    });
    send({ type: "connector-ready" });
    fixture.ask("synthetic-connect", "connect", {});
  }, { theme, origin });
  await page.getByRole("button", { name: "Connect selected wallet", exact: true }).click();
  await page.waitForFunction(() => globalThis.websiteTerminalFixture.responses.some(reply => reply.id === "synthetic-connect"));
  await page.evaluate(() => {
    const fixture = globalThis.websiteTerminalFixture;
    fixture.account = fixture.responses.find(reply => reply.id === "synthetic-connect").result.accounts[0].address;
  });
}

async function openPending(page, requestId) {
  await page.evaluate(({ requestId, wire }) => globalThis.websiteTerminalFixture.openPayment(requestId, wire), { requestId, wire });
  await page.getByRole("button", { name: "Request device approvals", exact: true }).click();
  await page.getByRole("button", { name: "Open Approvals", exact: true }).waitFor();
  return page.evaluate(() => `synthetic-site-proposal-${globalThis.connectedWalletFixture.proposed.length}`);
}

async function reachOutcome(page, kind, proposalId, requestId) {
  await page.evaluate(({ kind, proposalId }) => {
    globalThis.connectedWalletFixture.setOutcome(proposalId, kind === "ended" ? "failed" : "sent",
      { outcome: kind === "failed-on-chain" ? "failed" : kind === "submitted" ? "confirmed" : undefined });
  }, { kind, proposalId });
  await page.clock.fastForward(1600);
  await page.waitForFunction(id => globalThis.websiteTerminalFixture.responses.some(reply => reply.id === id), requestId);
  assert.deepEqual(await page.evaluate(id => globalThis.websiteTerminalFixture.responses.filter(reply => reply.id === id)
    .map(({ result, error }) => result ? { signature: result.signature } : { error }), requestId),
  [kind === "ended" ? { error: { code: 4001, message: "The wallet proposal ended. Review its record in Activity." } }
    : { signature: "1".repeat(64) }]);
}

async function returnToConnectedSites(page) {
  await page.evaluate(async () => {
    const { ui } = await import("/app-state.js");
    ui.tab = "connected-sites";
    (await import("/app-loop.js")).draw();
  });
}

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"], [320, 667, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    page.setDefaultTimeout(6000);
    await page.clock.install();
    await mount(context, page, theme);
    const request = page.getByRole("region", { name: "Website request" });
    const result = page.getByRole("region", { name: /^Website payment/ });
    const grantButton = page.getByRole("button", { name: `Disconnect ${origin}`, exact: true });
    for (const [kind, label] of outcomes) {
      const requestId = `synthetic-${kind}`;
      const proposalId = await openPending(page, requestId);
      assert.equal(await result.count(), 0, "a new request clears the previous outcome");
      if (kind === "failed-on-chain") await grantButton.focus();
      else await request.getByRole("button", { name: "Open Approvals", exact: true }).focus();
      await reachOutcome(page, kind, proposalId, requestId);
      await request.waitFor({ state: "detached" });
      if (baseline) {
        await page.getByText("No website request is waiting.", { exact: true }).waitFor();
        assert.equal(await result.count(), 0);
      } else {
        const heading = result.getByRole("heading", { name: label, exact: true });
        await heading.waitFor();
        if (kind === "failed-on-chain") {
          await page.locator('#app + [aria-live="polite"]').getByText(label, { exact: true }).waitFor();
          assert.equal(await grantButton.evaluate(node => node === document.activeElement), true, "result does not take focus from an unrelated control");
        } else assert.equal(await heading.evaluate(node => node === document.activeElement), true);
        assert.equal(await result.getByText(origin, { exact: true }).count(), 1);
        assert.equal(await result.getByText(proposalId, { exact: true }).count(), 1);
        await result.getByText(/Website receipt is unconfirmed/).waitFor();
        if (kind === "failed-on-chain") {
          await result.getByText(/network fee still applies.*signature to the connector/).waitFor();
        } else if (kind === "ended") {
          await result.getByText(/error to the connector/).waitFor();
        } else {
          await result.getByText(/signature to the connector/).waitFor();
        }
      }
      await settleOverview(page);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.screenshot({ path: resolve(output, `${kind}-${width}.png`), animations: "disabled" });
      if (!baseline) {
        const link = result.getByRole("button", { name: "Open Activity", exact: true });
        const button = await link.boundingBox();
        assert.ok(button.y + button.height <= height, "the Activity action is visible without scrolling");
        await link.press("Enter");
        const row = page.locator(`[data-key="sol-act-${proposalId}"]`);
        await row.waitFor();
        assert.equal(await row.evaluate(node => node === document.activeElement), true, "Activity focuses the checked proposal when visible");
        await returnToConnectedSites(page);
        await result.getByRole("heading", { name: label, exact: true }).waitFor();
      }
    }
    assert.deepEqual(await page.evaluate(() => [globalThis.connectedWalletFixture.proposed.length, globalThis.connectedWalletFixture.approvals.length]), [3, 0]);
    if (!baseline && width === 320) {
      const before = await openPending(page, "before-expiry");
      await page.clock.fastForward(115_000);
      await reachOutcome(page, "submitted", before, "before-expiry");
      for (const outcome of ["confirmed", "failed"]) {
        const id = "expired-" + outcome;
        const proposal = await openPending(page, id);
        await page.evaluate(({ proposal, outcome }) => {
          globalThis.connectedWalletFixture.setOutcome(proposal, "sent", { outcome });
        }, { proposal, outcome });
        // Simulate a suspended tab whose next observation lands after the request deadline.
        await page.clock.fastForward(120_000);
        await request.waitFor({ state: "detached" });
        await page.waitForFunction(id => globalThis.websiteTerminalFixture.responses.some(r => r.id === id), id);
        const replies = await page.evaluate(id => globalThis.websiteTerminalFixture.responses
          .filter(reply => reply.id === id), id);
        assert.equal(replies.length, 1);
        assert.equal(replies[0].result, null, "an expired request must never receive a signature");
        assert.equal(replies[0].error.code, 4001);
        await result.getByText(/website request expired/).waitFor();
        await result.getByText(proposal, { exact: true }).waitFor();
      }
      const disconnected = await openPending(page, "disconnected");
      await grantButton.click();
      await page.getByText("No saved connections for this wallet.").waitFor();
      await page.evaluate(id => globalThis.connectedWalletFixture.setOutcome(id, "sent",
        { outcome: "confirmed" }), disconnected);
      await page.clock.fastForward(1600);
      await result.getByText(/website was disconnected/).waitFor();
      const reply = await page.evaluate(() => globalThis.websiteTerminalFixture.responses
        .find(r => r.id === "disconnected"));
      assert.equal(reply.result, null);
      assert.equal(reply.error.code, 4001);
    }
    if (!baseline && width === 390) {
      await result.getByRole("button", { name: "Open Activity", exact: true }).click();
      const activity = page.locator("#panel-activity");
      const zcash = activity.locator('[data-key="activity-filter-zec"]');
      await zcash.click();
      await activity.locator('[data-key="activity-filter-zec"][aria-pressed="true"]').waitFor();
      await returnToConnectedSites(page);
      await result.getByRole("button", { name: "Open Activity", exact: true }).click();
      await activity.locator('[data-key="activity-filter-sol"][aria-pressed="true"]').waitFor();
      const row = activity.locator('[data-key="sol-act-synthetic-site-proposal-3"]');
      assert.equal(await row.evaluate(node => node === document.activeElement), true, "the action reveals the proposal hidden by the Zcash filter");
      await returnToConnectedSites(page);
      await page.evaluate(async () => { (await import("/app-sol.js")).plainSol.activity = () => []; });
      await result.getByRole("button", { name: "Open Activity", exact: true }).click();
      await activity.waitFor();
      assert.equal(await activity.evaluate(node => node === document.activeElement), true, "an unavailable proposal gives focus to the Activity panel");

      // A different wallet was visible away from Connected sites, then the original wallet returned.
      await page.evaluate(async () => {
        const { state } = await import("/app-state.js");
        const { draw } = await import("/app-loop.js");
        const { gid, g } = state;
        state.g = state.groups.find(wallet => wallet.id !== gid);
        state.gid = state.g.id;
        draw();
        Object.assign(state, { gid, g });
      });
      await returnToConnectedSites(page);
      assert.equal(await result.count(), 0, "changing wallets outside Connected sites clears the result");

      for (const scenario of ["lock", "connector-loss"]) {
        const requestId = `synthetic-before-${scenario}`;
        const proposalId = await openPending(page, requestId);
        await reachOutcome(page, "ended", proposalId, requestId);
        await result.getByRole("heading", { name: "Website payment proposal ended", exact: true }).waitFor();
        if (scenario === "lock") {
          await page.evaluate(async () => {
            (await import("/app-keystore.js")).setLocked({ damaged: true });
            (await import("/app-loop.js")).draw();
          });
          await result.waitFor({ state: "detached" });
          await page.evaluate(async () => (await import("/app-keystore.js")).setLocked(null));
          await returnToConnectedSites(page);
        } else {
          await page.evaluate(() => globalThis.websiteTerminalFixture.send({ type: "unavailable" }));
          const disconnected = page.getByRole("heading", { name: "Use Zigs with websites", exact: true });
          await disconnected.waitFor();
          await page.evaluate(() => globalThis.websiteTerminalFixture.send({ type: "connector-ready" }));
          await disconnected.waitFor({ state: "detached" });
        }
        assert.equal(await result.count(), 0, `${scenario} discards the earlier outcome`);
      }
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Captured the wallet's empty state after three checked terminal rows at all widths."
    : "Verified checked terminal outcomes, preserved requester replies and keyboard focus across all widths.");
} finally {
  await browser.close();
}
