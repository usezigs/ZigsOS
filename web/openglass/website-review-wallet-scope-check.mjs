// Website review across the real wallet navigation with synthetic accounts and checked terms.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { seedConnectedWallet, websiteTransferVector } from "./connected-wallet-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_WEBSITE_REVIEW_SCOPE_BASELINE === "1";
const output = browserOutput(baseline ? "website-review-wallet-scope-before" : "website-review-wallet-scope-after");
const wire = await websiteTransferVector();
const browser = await launchTestBrowser();

async function openReview(context, page, theme) {
  await overviewFixture(context, page, { messaging: true });
  await seedConnectedWallet(page, { memoryStore: true });
  await page.evaluate(theme => {
    const replies = [], origin = "https://shop.example.invalid";
    const ask = (id, method, params) => window.postMessage({ target: "zigs-wallet-v1", type: "request",
      id, method, params, origin, expiresAt: Date.now() + 120_000 }, location.origin);
    window.addEventListener("message", event => {
      if (event.origin === location.origin && event.source === window && event.data?.target === "zigs-content-v1") replies.push(event.data);
    });
    globalThis.websiteScopeCheck = { replies, ask };
    document.documentElement.dataset.theme = theme;
    window.postMessage({ target: "zigs-wallet-v1", type: "connector-ready" }, location.origin);
    ask("synthetic-scope-connect", "connect", {});
  }, theme);
  await page.getByRole("button", { name: "Connect selected wallet", exact: true }).click();
  await page.waitForFunction(() => globalThis.websiteScopeCheck.replies.some(reply => reply.id === "synthetic-scope-connect" && reply.result));
  await page.evaluate(wire => {
    const { replies, ask } = globalThis.websiteScopeCheck;
    const account = replies.find(reply => reply.id === "synthetic-scope-connect").result.accounts[0].address;
    ask("synthetic-scope-review", "signAndSendTransaction", { transaction: wire, account, chain: "solana:mainnet" });
  }, wire);
  await page.getByRole("button", { name: "Request device approvals", exact: true }).waitFor();
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { setDb } = await import("/app-groups.js");
    const { plainSol, sol } = await import("/app-sol.js");
    const { draw } = await import("/app-loop.js");
    const { g, wallet, seats, seatsSettled, seatsLoaded } = state;
    const other = state.groups.find(group => group.id !== state.gid);
    const { ctl } = plainSol, originalSeats = ctl.docs.soldone, originalSecrets = ctl.host.sec;
    const noRead = () => ({ onSnapshot: () => () => {} });
    setDb({ doc: noRead, collection: noRead });
    if (sol) sol.open = () => {};
    plainSol.open = () => {};
    signPins["version:" + other.id] = "3";
    signPins["confirmednet:" + other.id] = "testnet";
    globalThis.websiteScopeCheck.finishWallet = otherSelected => {
      const selected = otherSelected ? other : g;
      if (state.gid !== selected.id) throw new Error("The real wallet navigation did not select the fixture wallet");
      Object.assign(state, { g: selected, seats, seatsSettled, seatsLoaded,
        wallet: otherSelected ? { ...wallet, address: "utest1" + "m".repeat(180) } : wallet });
      draw();
    };
    globalThis.websiteScopeCheck.accountMode = mode => {
      const groupKey = "33".repeat(32);
      ctl.docs.soldone = mode === "different" ? Object.fromEntries(Object.entries(originalSeats)
        .map(([seat, ready]) => [seat, { ...ready, groupKey }])) : mode === "incomplete" ? {} : originalSeats;
      ctl.host.sec = mode === "different" ? (...args) => {
        const saved = originalSecrets(...args);
        return saved.sol ? { ...saved, sol: { ...saved.sol, groupKey } } : saved;
      } : originalSecrets;
      ctl.gid = mode === "unavailable" ? "unavailable-synthetic-controller" : g.id;
      ctl.balances = { sol: 2_000_000_000n, at: Date.now(), error: mode === "balance-failed" ? "Synthetic balance read failure" : "" };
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
    await openReview(context, page, theme);
    const request = page.getByRole("region", { name: "Website request" });
    const heading = request.getByRole("heading", { name: "Review website payment", exact: true });
    const approve = request.getByRole("button", { name: "Request device approvals", exact: true });
    const reject = request.getByRole("button", { name: "Reject", exact: true });
    const amounts = request.getByRole("region", { name: "Expected balance changes" });
    const status = request.getByRole("status");
    async function capture(name) {
      await settleOverview(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true, animations: "disabled" });
    }
    async function checkTerms() {
      assert.equal(await amounts.getByText("0.1 SOL", { exact: true }).count(), 2);
      assert.equal(await amounts.getByText("0.00001 SOL", { exact: true }).count(), 1);
      assert.equal(await request.locator(".send-review-facts").getByText("1".repeat(32), { exact: true }).count(), 1);
    }
    async function switchWallet(other) {
      const walletName = other ? "Travel wallet" : "Everyday wallet";
      await page.getByRole("button", { name: "Switch wallet", exact: true }).click();
      await page.getByRole("menuitemradio").filter({ hasText: walletName }).click();
      await page.evaluate(other => globalThis.websiteScopeCheck.finishWallet(other), other);
      const notice = page.getByRole("region", { name: "Pending website request" });
      await notice.getByRole("button", { name: "Connected sites", exact: true }).press("Enter");
      await heading.waitFor();
      await page.getByRole("button", { name: "Switch wallet", exact: true })
        .getByText(walletName, { exact: true }).waitFor();
      await settleOverview(page);
    }

    await checkTerms();
    if (!baseline) assert.equal(await request.getByText("Everyday wallet · Public Solana Mainnet", { exact: true }).count(), 1);
    await capture("matching-wallet");
    await switchWallet(true);
    if (baseline) {
      await checkTerms();
      assert.equal(await approve.isEnabled(), true);
    } else {
      await status.getByText("Switch back to the payer wallet to review this payment.", { exact: true }).waitFor();
      assert.equal(await heading.evaluate(node => node === document.activeElement), true);
      assert.equal(await heading.getAttribute("aria-describedby"), await status.getAttribute("id"));
      assert.equal(await request.getByText("Everyday wallet · Public Solana Mainnet", { exact: true }).count(), 1);
      assert.equal(await amounts.count(), 0);
      assert.equal(await request.locator(".send-review-facts").count(), 0);
      assert.equal(await approve.count(), 0);
      assert.equal(await reject.isEnabled(), true);
    }
    await capture(baseline ? "different-wallet-review-still-actionable" : "different-wallet-review-paused");

    if (!baseline) {
      await switchWallet(false);
      await approve.waitFor();
      await checkTerms();
      await capture("original-wallet-restored");
      for (const mode of ["unavailable", "incomplete", "different", "balance-failed"]) {
        await page.evaluate(mode => globalThis.websiteScopeCheck.accountMode(mode), mode);
        assert.equal(await reject.isEnabled(), true);
        if (mode === "balance-failed") {
          await checkTerms();
          assert.equal(await approve.isEnabled(), true);
          assert.equal(await status.count(), 0);
          await amounts.getByText("Refresh balance to estimate", { exact: true }).waitFor();
        } else if (mode === "unavailable" || mode === "incomplete") {
          await status.getByText(/The payer’s public Solana account is unavailable/).waitFor();
          await request.locator(".site-origin-host").getByText("shop.example.invalid", { exact: true }).waitFor();
          await request.locator(".site-origin-meta").getByText("HTTPS", { exact: true }).waitFor();
          await checkTerms();
          assert.equal(await approve.count(), 0);
          await amounts.getByText("Refresh balance to estimate", { exact: true }).waitFor();
          if (mode === "unavailable" && width === 390) {
            await request.getByRole("button", { name: "Check public Solana status", exact: true }).click();
            await page.locator("#panel-overview").waitFor();
            await page.getByText("A request from https://shop.example.invalid is waiting.").waitFor();
            await page.getByRole("button", { name: "Connected sites", exact: true }).first().click();
            await request.waitFor();
          }
        } else {
          await status.getByText(/The active public Solana account differs/).waitFor();
          assert.equal(await approve.count(), 0);
          assert.equal(await amounts.count(), 0);
        }
        await capture(`account-${mode}`);
      }
    }
    assert.deepEqual(await page.evaluate(() => [globalThis.connectedWalletFixture.proposed.length, globalThis.connectedWalletFixture.approvals.length,
      globalThis.websiteScopeCheck.replies.filter(reply => reply.id === "synthetic-scope-review").length]), [0, 0, 0]);
    if (!baseline) {
      await switchWallet(true);
      await reject.press("Enter");
      await page.waitForFunction(() => globalThis.websiteScopeCheck.replies.some(reply => reply.id === "synthetic-scope-review"));
      assert.deepEqual(await page.evaluate(() => globalThis.websiteScopeCheck.replies.find(reply => reply.id === "synthetic-scope-review").error),
        { code: 4001, message: "The request was rejected." });
      await request.waitFor({ state: "detached" });
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Captured a checked website review after switching away from its payer."
    : "Verified website review payer context, paused states and return to original checked terms.");
} finally {
  await browser.close();
}
