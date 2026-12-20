// The same disposable wallet supplies the chart, ledger and Earn vault tabs.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

const browser = await launchTestBrowser();
const errors = [];

async function checkWalletHeader(page) {
  const header = page.locator("#app > .wallet-context-header");
  await page.evaluate(() => window.scrollTo({ top: 180, behavior: "instant" }));
  await settleOverview(page);
  const position = await header.evaluate(el => {
    const { top, left, width } = el.getBoundingClientRect();
    return { top, scroll: scrollY, pinned: getComputedStyle(el).position === "sticky",
      coversEdge: el.contains(document.elementFromPoint(left + width / 2, 1)) };
  });
  assert.ok(position.scroll > 100, "Earn content has scrolled past the header");
  if (page.viewportSize().height > 700) {
    assert.ok(position.pinned && Math.abs(position.top) < 1 && position.coversEdge,
      "The sticky wallet bar covers the viewport edge");
  } else {
    assert.ok(!position.pinned && position.top < 0, "Short screens retain the in-flow header");
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
}

async function checkVaultLayout(page, vaults, width) {
  const panel = page.locator("#panel-earn");
  assert.equal(await vaults.count(), 6);
  for (const vault of await vaults.all()) {
    await vault.press("Enter");
    await settleOverview(page);
    assert.equal(await vault.getAttribute("aria-selected"), "true");
    const problems = await panel.evaluate(async root => {
      await document.fonts.ready;
      const issues = [];
      const boxes = ".earn-cockpit, .earn-viz-pane, .earn-cockpit-pane, .earn-horizon-pills";
      for (const box of root.querySelectorAll(boxes)) {
        if (box.scrollWidth > box.clientWidth + 1) issues.push(box.classList[0]);
      }
      // Measure only the rendered label, excluding the glass backdrop inside buttons.
      for (const el of root.querySelectorAll(".earn-apy-big, .earn-h-pill, .earn-tab-badge")) {
        const text = [...el.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
        const range = document.createRange();
        range.selectNodeContents(text);
        if (range.getClientRects().length > 1) issues.push(el.textContent);
      }
      return issues;
    });
    assert.deepEqual(problems, [], width + "px: " + await vault.innerText());
  }
}

async function check(width, height, theme) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme,
    reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  page.on("pageerror", error => errors.push(error.name));
  await overviewFixture(context, page, { messaging: true });
  let calls = 0;
  await page.route("**/portfolio/prices", route => {
    calls++;
    const at = Date.now(), prices = { zec: { at, usd: calls === 1 ? 50 : 200 } };
    if (calls === 2) Object.assign(prices, { sol: { at, usd: 100 }, usdc: { at, usd: 1 } });
    return calls > 2 ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ json: { source: "kraken", prices } });
  });
  const draw = () => page.evaluate(async () => (await import("/app-loop.js")).draw());
  const openPortfolio = async () => {
    if (!await page.locator("#panel-earn:visible").count()) {
      const more = page.locator("#tabbar-more:visible");
      if (await more.count()) {
        await more.click();
        await page.locator("#tab-swap:focus").waitFor();
      }
      await page.locator("#tab-earn:visible").press("Enter");
    }
    await page.locator("#panel-earn").getByRole("button", { name: "Portfolio" }).press("Enter");
    await page.locator("#panel-portfolio").waitFor();
    await settleOverview(page);
  };
  await openPortfolio();
  const ledger = page.locator("#panel-portfolio");
  assert.match(await ledger.innerText(), /Test balances have no dollar value/);
  await ledger.getByRole("button", { name: "Earn" }).press("Enter");
  const vaults = page.getByRole("tablist", { name: "Yield vaults" }).getByRole("tab");
  const second = vaults.nth(1);
  await vaults.first().press("ArrowLeft");
  await page.locator('#earn-tab-zigs-sol-confidential[aria-selected="true"]:focus').waitFor();
  await page.keyboard.press("Home");
  await page.locator('#earn-tab-zigs-zec-yield[aria-selected="true"]:focus').waitFor();
  await page.keyboard.press("ArrowRight");
  await page.locator('#earn-tab-zigs-zec-credit[aria-selected="true"]:focus').waitFor();
  await settleOverview(page);
  assert.equal(await second.getAttribute("aria-selected"), "true");
  await draw();
  assert.equal(await second.getAttribute("aria-selected"), "true");
  const credit = page.locator(".earn-cockpit");
  const quote = credit.getByRole("button", { name: /Request quote for/ });
  assert.match(await credit.innerText(), /simulation assumes .*50 per ZEC/);
  assert.equal(await quote.count(), 0);
  const gauge = credit.locator(".earn-gauge-arc");
  assert.equal(await gauge.evaluate(el => getComputedStyle(el).stroke),
    await credit.locator(".earn-gauge-tag").evaluate(el => getComputedStyle(el).color));
  assert.ok((await credit.locator(".earn-slider").boundingBox()).height >= 44);
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { saveEarnPosition } = await import("/earn-model.js");
    saveEarnPosition(state.gid, {
      id: "example", status: "pending_approval", asset: "sol", amountZec: 1,
      title: "Example stake", depositAddress: "example",
    });
  });
  await draw();
  const notes = page.getByRole("region", { name: "Local Earn notes" });
  assert.match(await notes.innerText(), /Saved draft · Unverified/);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("zigs.vault.earn.")) {
        Storage.prototype.setItem = write;
        throw new DOMException("Storage full", "QuotaExceededError");
      }
      return write.call(this, key, value);
    };
  });
  await notes.getByText("Note as earning").click();
  await page.locator("#banner-text").filter({ hasText: /Couldn’t change the note/ }).waitFor();
  assert.match(await notes.innerText(), /Saved draft · Unverified/);
  await notes.getByText("Note as earning").click();
  await notes.getByText(/Marked earning on this device/).waitFor();
  await notes.getByText("Note as withdrawn").click();
  await notes.getByText(/Marked withdrawn on this device/).waitFor();
  await notes.getByText("Remove note").click();
  await notes.waitFor({ state: "detached" });
  await checkWalletHeader(page);
  await checkVaultLayout(page, vaults, width);
  const saveReminder = credit.getByRole("button", { name: "Save a reminder on this device" });
  await saveReminder.click();
  await credit.getByRole("button", { name: "Remove local reminder" }).click();
  await saveReminder.waitFor();
  await vaults.first().press("Enter");
  await settleOverview(page);
  assert.equal(await second.getAttribute("aria-selected"), "false");
  assert.equal(calls, 0);
  await openPortfolio();
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { curChain } = await import("/app-chain.js");
    const { signPins } = await import("/app-filter.js");
    const solana = await import("/app-sol.js");
    Object.assign(curChain(), { balAt: Date.now(), error: "", syncing: false,
      bal: { spendable: 125000000, pending: 0, height: 4528665, tip: 4528665 } });
    state.g.network = state.wallet.network = signPins["confirmednet:" + state.gid] = "mainnet";
    solana.overviewFixtureConfidential();
    Object.assign(solana.sol.ctl.sync, { lamports: "2100000001", usdcUnits: "125807001", at: Date.now() });
  });
  await draw();
  const refresh = ledger.locator('[data-key="portfolio-refresh"]');
  await ledger.getByText("Refresh prices", { exact: true }).waitFor();
  assert.match(await ledger.innerText(), /Total unavailable/);
  assert.match(await ledger.innerText(), /2\.100000001 SOL/);
  assert.match(await ledger.innerText(), /125\.807001 USDC/);
  assert.equal(await ledger.locator("#pa-chains-heading").count(), 0);
  // The same numeric price from a fresh quote must be actionable.
  await ledger.getByRole("button", { name: "Earn" }).press("Enter");
  await second.press("Enter");
  await quote.waitFor();
  assert.equal(await credit.locator(".earn-price-note").count(), 0);
  await page.route("**/earn/credit/route", route => {
    const { amountZec, strategyId } = route.request().postDataJSON();
    return route.fulfill({ json: { amountZec, strategyId, verified: true, quoteId: "example",
      expiresAtMs: Date.now() + 60000, depositAddress: "u1" + "a".repeat(80) } });
  });
  await quote.click();
  const review = credit.getByRole("button", { name: "Review collateral in Send" });
  await review.waitFor();
  await openPortfolio();
  await refresh.press("Enter");
  await ledger.locator("#pa-chains-heading").waitFor();
  assert.equal(await ledger.locator("#pa-valuation").innerText(), "$585.81");
  assert.equal(calls, 2);
  // The quote was obtained at $50. A new $200 price requires a fresh quote.
  await ledger.getByRole("button", { name: "Earn" }).press("Enter");
  await second.waitFor();
  assert.equal(await second.getAttribute("aria-selected"), "true");
  await quote.waitFor();
  assert.equal(await review.count(), 0);
  await openPortfolio();
  assert.ok(await ledger.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await refresh.click();
  await ledger.getByText(/Price refresh failed/).waitFor();
  assert.equal(await refresh.getAttribute("aria-disabled"), "true");
  await draw();
  assert.equal(calls, 3);
  await ledger.getByRole("button", { name: "Send" }).click();
  await page.locator("#panel-send").waitFor();
  await context.close();
}

try {
  await check(1440, 900, "dark");
  await check(390, 844, "light");
  await check(320, 568, "dark");
  assert.deepEqual(errors, []);
  console.log("Verified portfolio scope, prices, exact balances and Earn vault selection.");
} finally {
  await browser.close();
}
