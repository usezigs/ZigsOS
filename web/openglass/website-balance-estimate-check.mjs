// Real website payment review with synthetic checked amounts and local balance states.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { seedConnectedWallet, websiteTransferVector } from "./connected-wallet-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_WEBSITE_BALANCE_BASELINE === "1";
const output = browserOutput(baseline ? "website-balance-before" : "website-balance-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", error => errors.push(error.name));
const wire = await websiteTransferVector();

async function openReview(theme) {
  await overviewFixture(context, page, { messaging: true });
  await seedConnectedWallet(page, { memoryStore: true });
  await page.evaluate(theme => {
    document.documentElement.dataset.theme = theme;
    const fixture = globalThis.siteBalanceFixture = { replies: [],
      ask(id, method, params) {
        window.postMessage({ target: "zigs-wallet-v1", type: "request", id,
          origin: "https://shop.example.invalid", expiresAt: Date.now() + 120_000, method, params }, location.origin);
      } };
    window.addEventListener("message", event => {
      if (event.source === window && event.origin === location.origin && event.data?.target === "zigs-content-v1") {
        fixture.replies.push(event.data);
      }
    });
    window.postMessage({ target: "zigs-wallet-v1", type: "connector-ready" }, location.origin);
    fixture.ask("synthetic-connect", "connect", {});
  }, theme);
  await page.getByRole("button", { name: "Connect selected wallet", exact: true }).click();
  await page.waitForFunction(() => globalThis.siteBalanceFixture.replies.some(reply => reply.id === "synthetic-connect" && reply.result));
  await page.evaluate(wire => {
    const { replies, ask } = globalThis.siteBalanceFixture;
    const account = replies.find(reply => reply.id === "synthetic-connect").result.accounts[0].address;
    ask("synthetic-balance-review", "signAndSendTransaction", { transaction: wire, account, chain: "solana:mainnet" });
  }, wire);
  await page.getByRole("button", { name: "Request device approvals", exact: true }).waitFor();
}

async function changeBalance(scenario) {
  await page.evaluate(async scenario => {
    const [{ plainSol }, { state }, { draw }] = await Promise.all([
      import("/app-sol.js"), import("/app-state.js"), import("/app-loop.js"),
    ]);
    const { ctl } = plainSol;
    const otherWallet = scenario === "other-controller";
    ctl.gid = otherWallet ? "synthetic-other-wallet" : state.gid;
    ctl.balances = { sol: otherWallet ? 7_000_000_000n : 2_000_000_000n,
      at: Date.now(), error: scenario === "read-failed" ? "Synthetic balance refresh failure" : "" };
    draw();
  }, scenario);
}

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await openReview(theme);
    const review = page.getByRole("region", { name: "Website request" });
    const impact = review.getByRole("region", { name: "Expected balance changes" });
    const term = label => impact.getByText(label, { exact: true }).locator("..").locator("dd");
    for (const scenario of ["fresh", "read-failed", "other-controller"]) {
      await changeBalance(scenario);
      const expected = scenario === "fresh" ? "1.9 SOL" : baseline
        ? scenario === "read-failed" ? "1.9 SOL" : "6.9 SOL" : "Refresh balance to estimate";
      assert.equal(await term("Estimated balance after").innerText(), expected);
      assert.equal(await term("Leaves this wallet").innerText(), "0.1 SOL");
      assert.equal(await term("Recipients receive").innerText(), "0.1 SOL");
      assert.equal(await term("Network fee · device funds").innerText(), "0.00001 SOL");
      const approve = review.getByRole("button", { name: "Request device approvals", exact: true });
      if (!baseline && scenario === "other-controller") {
        assert.equal(await approve.count(), 0, "an unavailable payer cannot continue to the approval action");
      } else assert.equal(await approve.isEnabled(), true);
      assert.equal(await impact.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      await settleOverview(page);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.screenshot({ path: resolve(output, scenario + "-" + width + ".png"), fullPage: true, animations: "disabled" });
    }
    await changeBalance("fresh");
    assert.equal(await term("Estimated balance after").innerText(), "1.9 SOL", "a current balance can show an estimate again");
    assert.equal(await page.evaluate(() => globalThis.connectedWalletFixture.proposed.length + globalThis.connectedWalletFixture.approvals.length), 0);
    await review.getByRole("button", { name: "Reject", exact: true }).click();
    await page.getByText("No website request is waiting.", { exact: true }).waitFor();
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured the website balance estimate baseline."
    : "Verified wallet-scoped balance estimates and retained checked amounts at desktop and mobile widths.");
} finally {
  await browser.close();
}
