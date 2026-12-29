// Real Connected sites UI with a synthetic proposal acknowledgement failure.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { seedConnectedWallet, websiteTransferVector } from "./connected-wallet-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_WEBSITE_PUBLICATION_BASELINE === "1";
const output = browserOutput(baseline ? "website-publication-uncertain-before" : "website-publication-uncertain-after");
const origin = "https://shop.example.invalid";
const reason = "The proposal outcome needs checking. Open Approvals and Activity before preparing another payment.";
const reviewRefusal = "Synthetic initial review refusal.";
const permissionFailure = "Synthetic website permissions read failed.";
const wire = await websiteTransferVector();
const browser = await launchTestBrowser();

async function mount(context, page, theme) {
  await overviewFixture(context, page, { messaging: true });
  await seedConnectedWallet(page, { memoryStore: true });
  await page.evaluate(({ theme, origin, wire }) => {
    document.documentElement.dataset.theme = theme;
    const replies = [];
    const send = message => window.postMessage({ target: "zigs-wallet-v1", ...message }, location.origin);
    const ask = (id, method, params) => send({ type: "request", id, method, params, origin, expiresAt: Date.now() + 120_000 });
    const fixture = globalThis.publishUncertain = {
      asks: 0, replies, ask, fast: false,
      review(id, transaction = wire) {
        const account = replies.find(reply => reply.id === "synthetic-checked-connect").result.accounts[0].address;
        ask(id, "signAndSendTransaction", { transaction, account, chain: "solana:mainnet" });
      },
    };
    window.addEventListener("message", event => {
      if (event.source === window && event.origin === location.origin && event.data?.target === "zigs-content-v1") replies.push(event.data);
    });
    send({ type: "connector-ready" });
    fixture.ask("synthetic-checked-connect", "connect", {});
  }, { theme, origin, wire });
  await page.getByRole("button", { name: "Connect selected wallet", exact: true }).click();
  await page.waitForFunction(() => globalThis.publishUncertain.replies.some(reply => reply.id === "synthetic-checked-connect" && reply.result));
  await page.evaluate(async () => {
    const { plainSol } = await import("/app-sol.js");
    const { state } = await import("/app-state.js");
    const { draw } = await import("/app-loop.js");
    const fixture = globalThis.publishUncertain, payer = state.g;
    plainSol.proposeWebsiteTransfer = async () => {
      fixture.asks++;
      const failure = new Error("Synthetic proposal outcome unavailable.");
      if (fixture.fast) throw failure;
      return new Promise((_, reject) => { fixture.finish = () => reject(failure); });
    };
    fixture.otherWallet = on => {
      state.g = on ? state.groups.find(wallet => wallet.id !== payer.id) : payer;
      state.gid = state.g.id;
      draw();
    };
  });
}

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"], [320, 667, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    page.setDefaultTimeout(6000);
    await mount(context, page, theme);
    const request = page.getByRole("region", { name: "Website request" });
    const heading = request.getByRole("heading", { name: "Review website payment", exact: true });
    const publish = request.getByRole("button", { name: "Request device approvals", exact: true });
    const reject = request.getByRole("button", { name: "Reject", exact: true });
    const closeUncertain = baseline ? reject : request.getByRole("button", { name: "Close website request", exact: true });
    const activity = request.getByRole("button", { name: "Open Activity", exact: true });
    const approvals = request.getByRole("button", { name: "Open Approvals", exact: true });
    const grant = page.getByRole("button", { name: `Disconnect ${origin}`, exact: true });
    const warning = request.getByRole("alert").getByText(reason, { exact: true });
    const amounts = request.getByRole("region", { name: "Expected balance changes" });
    const focused = locator => locator.evaluate(node => node === document.activeElement);
    async function capture(name) {
      await settleOverview(page);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true, animations: "disabled" });
      await page.screenshot({ path: resolve(output, `${name}-${width}-viewport.png`), animations: "disabled" });
    }
    async function review(id) {
      await page.evaluate(id => globalThis.publishUncertain.review(id), id);
      await heading.waitFor();
    }
    async function close(control = reject) {
      await control.press("Enter");
      await request.waitFor({ state: "detached" });
    }

    if (!baseline) {
      await page.evaluate(() => globalThis.publishUncertain.review("synthetic-malformed", "AAAA"));
      await request.getByRole("alert").filter({ hasText: /could not be decoded/ }).waitFor();
      assert.equal(await request.locator(".site-origin-host").innerText(), new URL(origin).hostname);
      assert.match(await request.innerText(), /SOL or USDC.*device approvals/);
      assert.match(await request.innerText(), /ask the website to prepare/);
      assert.equal(await publish.count(), 0);
      const limits = request.getByText("Website transfer limits", { exact: true });
      const restrictions = request.getByText(/Token spending permissions/);
      assert.equal(await restrictions.isVisible(), false);
      await limits.press("Enter");
      await restrictions.waitFor();
      await limits.press("Enter");
      await close();
      await page.evaluate(reason => { globalThis.connectedWalletFixture.reviewFailure = reason; }, reviewRefusal);
      await review("synthetic-refused-before-review");
      await request.getByRole("alert").getByText(reviewRefusal, { exact: true }).waitFor();
      assert.equal(await activity.count() + await approvals.count(), 0);
      assert.equal(await page.evaluate(() => globalThis.publishUncertain.asks), 0);
      await close();
      await page.evaluate(() => { globalThis.connectedWalletFixture.reviewFailure = ""; });
    }

    if (!baseline) {
      await review("synthetic-before-publication");
      await publish.waitFor();
      await page.evaluate(async reason => {
        const { connectedSitesStore } = await import("/app-connected-sites-store.js");
        const original = connectedSitesStore.load;
        connectedSitesStore.load = async () => {
          connectedSitesStore.load = original;
          throw new Error(reason);
        };
      }, permissionFailure);
      await publish.press("Enter");
      await page.getByRole("alert").getByText(permissionFailure, { exact: true }).waitFor();
      assert.equal(await publish.isEnabled(), true, "a failure before invoking the proposal controller remains a review");
      assert.equal(await page.evaluate(() => globalThis.publishUncertain.asks), 0);
      assert.equal(await activity.count() + await approvals.count(), 0);
      await close();
    }
    await review("synthetic-uncertain-review");
    await publish.waitFor();
    if (!baseline) {
      assert.equal(await publish.getAttribute("aria-describedby"), "website-publish-consequence");
      assert.match(await request.locator("#website-publish-consequence").innerText(), /recipient and amount will be public/i);
    }
    await capture("checked");
    await publish.press("Enter");
    await request.getByRole("status").getByText("Publishing the checked proposal…", { exact: true }).waitFor();
    if (!baseline) assert.equal(await focused(heading), true);
    await capture("publishing");
    await page.evaluate(() => globalThis.publishUncertain.finish());
    await warning.waitFor();
    assert.equal(await publish.count(), 0, "an uncertain outcome offers no retry or repeat proposal");
    assert.equal(await closeUncertain.isEnabled(), true);
    if (!baseline) {
      assert.equal(await reject.count(), 0);
      assert.equal(await closeUncertain.getAttribute("aria-describedby"), "website-close-consequence");
      assert.match(await request.locator("#website-close-consequence").innerText(), /rejection to the website.*proposal already created stays/i);
    }
    assert.equal(await amounts.getByText("0.1 SOL", { exact: true }).count(), 2);
    assert.deepEqual(await page.evaluate(() => [globalThis.publishUncertain.asks, globalThis.connectedWalletFixture.proposed.length,
      globalThis.connectedWalletFixture.approvals.length, globalThis.publishUncertain.replies.filter(reply => reply.id === "synthetic-uncertain-review").length]), [1, 0, 0, 0]);
    await capture(baseline ? "uncertain-without-follow-up" : "uncertain-with-scoped-follow-up");

    if (baseline) {
      assert.equal(await activity.count() + await approvals.count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
    } else {
      assert.equal(await focused(heading), true);
      assert.equal(await warning.count(), 1);
      const next = await approvals.boundingBox(), amount = await amounts.boundingBox();
      assert.ok(next.y + next.height <= height && next.y < amount.y, "caution and actions appear before the checked terms in the first viewport");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      for (const [tab, button] of [["activity", activity], ["approvals", approvals]]) {
        await page.evaluate(async () => { (await import("/app-state.js")).ui.chainFilter = "zec"; });
        await button.press("Enter");
        const panel = page.locator(`#panel-${tab}`);
        await panel.waitFor();
        assert.equal(await focused(panel), true);
        assert.equal(await page.evaluate(async () => (await import("/app-state.js")).ui.chainFilter), tab === "activity" ? "sol" : "zec");
        const notice = page.getByRole("region", { name: "Pending website request" });
        await notice.getByRole("button", { name: "Connected sites", exact: true }).press("Enter");
        await warning.waitFor();
        assert.equal(await publish.count(), 0);
      }
      await page.evaluate(() => globalThis.publishUncertain.otherWallet(true));
      await request.getByRole("status").getByText(/Switch back to the payer wallet/).waitFor();
      assert.equal(await activity.count() + await approvals.count() + await amounts.count(), 0);
      await request.getByRole("alert").getByText(
        "Check the proposal outcome in the payer wallet before preparing another payment.", { exact: true }).waitFor();
      assert.equal(await warning.count(), 0, "out-of-scope instructions do not mention unavailable shortcuts");
      await capture("different-wallet-uncertain");
      await page.evaluate(() => globalThis.publishUncertain.otherWallet(false));
      await activity.waitFor();
      await warning.waitFor();
      await close(closeUncertain);
      await page.waitForFunction(() => globalThis.publishUncertain.replies.some(reply => reply.id === "synthetic-uncertain-review"));
      assert.deepEqual(await page.evaluate(() => globalThis.publishUncertain.replies.filter(reply => reply.id === "synthetic-uncertain-review").map(reply => reply.error)),
        [{ code: 4001, message: "The request was rejected." }]);

      await review("synthetic-deliberate-focus");
      await publish.press("Enter");
      await request.getByRole("status").getByText("Publishing the checked proposal…", { exact: true }).waitFor();
      await grant.focus();
      await page.evaluate(() => globalThis.publishUncertain.finish());
      await warning.waitFor();
      assert.equal(await focused(grant), true, "completion preserves deliberately moved focus");
      await close(closeUncertain);

      await page.evaluate(() => { globalThis.publishUncertain.fast = true; });
      await review("synthetic-fast-uncertainty");
      await publish.press("Enter");
      await warning.waitFor();
      assert.equal(await focused(heading), true, "a fast failure also has a focus destination");
      assert.deepEqual(await page.evaluate(() => [globalThis.publishUncertain.asks, globalThis.connectedWalletFixture.proposed.length, globalThis.connectedWalletFixture.approvals.length]), [3, 0, 0]);
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Captured uncertain publication without actionable in-wallet follow-up."
    : "Verified website publication uncertainty, payer-scoped navigation, focus, and no automatic retry.");
} finally {
  await browser.close();
}
