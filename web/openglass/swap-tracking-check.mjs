// Render the wallet's tracking view with synthetic provider reports and wallet receipts.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_SWAP_TRACKING_BASELINE === "1";
const output = browserOutput(baseline ? "swap-tracking-before" : "swap-tracking");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const beforeSource = process.env.ZIGS_SWAP_TRACKING_BEFORE_FILE;

async function mount(from, theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async ({ from, theme }) => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { createSwap } = await import("/app-swap.js");
    const { MockSwapProvider } = await import("/swap-model.js");
    const { base58 } = await import("/sol/docs.js");
    const { draw } = await import("/app-loop.js");
    const sol = "1".repeat(32), zec = "u1" + "q".repeat(105);
    state.g.network = "mainnet";
    signPins["confirmednet:" + state.gid] = "mainnet";
    globalThis.tracking = { payCalls: 0 };
    const pay = () => { globalThis.tracking.payCalls++; };
    const source = { id: state.gid, name: state.g.name, network: "mainnet", live: true,
      preferredFrom: from, threshold: "2 of 3 devices", payout: { address: zec },
      receipt: () => globalThis.tracking.receipt,
      solGroup: { mode: "plain", refundTo: sol, balanceAtomic: "1100000000", ready: () => null, pay },
      zec: { recipient: sol, refundTo: "t1" + "a".repeat(33), pay } };
    const provider = new MockSwapProvider();
    let now = Date.UTC(2026, 0, 15, 12);
    const clock = { now: () => now, set: (fn, ms) => setTimeout(fn, ms), clear: key => clearTimeout(key) };
    const view = createSwap(source, provider, clock);
    view.model.value.live = { from, group: from === "sol", funding: "plain", routeChoice: "public",
      wallet: state.g.name, walletId: state.gid, saved: true, checkedAt: now,
      swap: { confidentiality: "public", amountIn: "100000000",
        amountOut: "1500000", minAmountOut: "1400000", depositAddress: from === "sol" ? base58("22".repeat(32)) : "t1" + "b".repeat(33),
        refundTo: from === "sol" ? sol : source.zec.refundTo, recipient: from === "sol" ? zec : sol,
        deadline: new Date(now + 3600000).toISOString(), correlationId: "synthetic-receipt" },
      status: { status: "PENDING_DEPOSIT", swap: { confidentiality: "public" }, originTxs: [], destinationTxs: [] } };
    globalThis.tracking.update = (status, { receipt, expired, differentRoute } = {}) => {
      const live = view.model.value.live;
      globalThis.tracking.receipt = receipt;
      live.status = { status, swap: status === "unknown" ? {} : { confidentiality: differentRoute ? "basic" : "public" },
        originTxs: [], destinationTxs: [],
        ...(status === "REFUNDED" ? { refundedAmount: "97500000", refundReason: "DEADLINE_EXCEEDED" } : {}) };
      if (expired) now = Date.parse(live.swap.deadline) + 1000;
      view.setContext(source);
    };
    ui.tab = "swap";
    globalThis.__messagingView = () => view.element;
    document.documentElement.dataset.theme = theme;
    view.setContext(source);
    draw();
  }, { from, theme });
  await page.locator("#swap-deposit:not([hidden])").waitFor();
}

const update = (status, options) => page.evaluate(({ status, options }) => globalThis.tracking.update(status, options), { status, options });
const deposit = page.locator("#swap-deposit");
const progress = deposit.getByRole("list", { name: "Swap progress" });
const statusText = () => deposit.locator(".swap-deposit-status").innerText();
async function capture(name) {
  await settleOverview(page);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: resolve(output, name + ".png"), fullPage: true, animations: "disabled" });
}

try {
  if (baseline && beforeSource) await page.route("**/app-swap.js", async route =>
    route.fulfill({ body: await readFile(beforeSource), contentType: "text/javascript" }));
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    for (const from of ["sol", "zec"]) {
      await mount(from, theme);
      const fund = deposit.getByRole("button", { name: from === "sol" ? "Propose the payment" : "Review deposit payment", exact: true });
      if (!baseline) {
        assert.equal(await fund.isEnabled(), true, "a matching, active fixture quote has its existing funding action");
        await update("unknown");
        assert.match(await statusText(), /does not list this swap yet/);
        assert.equal(await fund.isDisabled(), true, "an unlisted swap has not confirmed its route");
      }
      await update("KNOWN_DEPOSIT_TX");
      await capture(`${from}-confirming-${width}`);
      if (!baseline) {
        assert.match(await progress.locator('[aria-current="step"]').innerText(), /Deposit confirmation/i);
        assert.equal(await fund.isVisible(), false);
        assert.equal(await deposit.getByRole("alert").count(), 0, "the fixture's route report matches the quote");
      }
      await update("PROCESSING");
      if (!baseline) assert.match(await progress.locator('[aria-current="step"]').innerText(), /Provider processing/);
      for (const status of ["INCOMPLETE_DEPOSIT", "FAILED", "REFUNDED", "other"]) {
        await update(status);
        await capture(`${from}-${status.toLowerCase()}-${width}`);
        if (baseline) continue;
        // A past wallet deposit keeps its quoted terms without the original payment instructions.
        assert.equal(await deposit.locator(".swap-review-warning").isVisible(), false);
        assert.equal(await progress.count(), 0, `${status} has no active funding step`);
        assert.equal(await fund.isVisible(), false);
        assert.equal(await deposit.getByText("Quoted deposit", { exact: true }).isVisible(), true);
        assert.equal(await deposit.getByText("Deposit address for reference", { exact: true }).isVisible(), true);
        assert.doesNotMatch(await deposit.innerText(), /Send exactly|Pay exactly|Pay before/);
        if (status === "FAILED" || status === "REFUNDED") {
          assert.doesNotMatch(await deposit.innerText(), /This swap continues independently/);
        }
        if (status === "INCOMPLETE_DEPOSIT") assert.match(await statusText(), /reports an incomplete deposit.*before sending anything else/);
        if (status === "FAILED") assert.match(await statusText(), /reports that the swap failed.*quote ID/);
        if (status === "REFUNDED") {
          assert.match(await statusText(), new RegExp(`reports a ${from.toUpperCase()} refund`));
          const amount = deposit.getByText("Provider-reported refund amount", { exact: true })
            .locator("xpath=following-sibling::dd");
          assert.equal(await amount.innerText(), from === "sol" ? "0.0975 SOL" : "0.975 ZEC");
          if (from === "zec") assert.match(await statusText(), /refund address and any transaction reference on Zcash/);
        }
        if (status === "other") assert.match(await statusText(), /state that Zigs does not know.*Do not send another deposit/);
      }
      await update("PENDING_DEPOSIT", { expired: true });
      await capture(`${from}-expired-${width}`);
      if (!baseline) {
        assert.match(await statusText(), /deposit window closed/);
        assert.equal(await progress.count(), 0);
        assert.equal(await fund.isVisible(), false);
      }
      await update("SUCCESS", { expired: true });
      if (!baseline) {
        assert.match(await statusText(), /Provider reports/);
        assert.equal(await deposit.getByText(/deposit address is no longer active/).count(), 0);
        if (from === "sol") {
          await update("SUCCESS", { receipt: { amount: "1500000", confirmed: false, meetsMinimum: true } });
          assert.match(await progress.locator('[aria-current="step"]').innerText(), /Wallet confirmation/);
          await update("SUCCESS", { receipt: { amount: "1500000", confirmed: true, meetsMinimum: true } });
          assert.match(await statusText(), /received and confirmed in this wallet/);
        }
        await update("FAILED", { differentRoute: true });
        const warning = await deposit.getByRole("alert").innerText();
        assert.match(warning, /Keep the quote ID and check the provider’s report/);
        assert.doesNotMatch(warning, /refresh the quote/i);
        assert.equal(await page.evaluate(() => globalThis.tracking.payCalls), 0);
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured the swap tracking baseline." : "Verified swap tracking, deposit confirmation, and terminal outcomes.");
} finally {
  await browser.close();
}
