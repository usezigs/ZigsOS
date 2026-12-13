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
    const at = Date.now(), prices = { zec: { at, usd: 200 } };
    if (calls === 2) Object.assign(prices, { sol: { at, usd: 100 }, usdc: { at, usd: 1 } });
    return calls > 2 ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ json: { source: "kraken", prices } });
  });
  const draw = () => page.evaluate(async () => (await import("/app-loop.js")).draw());
  const nav = async id => {
    const more = page.locator("#tabbar-more:visible");
    if (await more.count()) {
      await more.click();
      await page.locator('#tabbar-more[aria-expanded="true"]').waitFor();
    }
    await page.locator("#tab-" + id).press("Enter");
    await page.locator("#panel-" + id).waitFor();
    await settleOverview(page);
  };
  await nav("portfolio");
  const ledger = page.locator("#panel-portfolio");
  assert.match(await ledger.innerText(), /Test balances have no dollar value/);
  await ledger.getByRole("button", { name: "Earn" }).press("Enter");
  const vaults = page.getByRole("tablist", { name: "Yield vaults" }).getByRole("tab");
  const second = vaults.nth(1);
  await second.press("Enter");
  await page.locator('.earn-tabs [role="tab"]:nth-child(2)[aria-selected="true"]').waitFor();
  await settleOverview(page);
  assert.equal(await second.getAttribute("aria-selected"), "true");
  await draw();
  assert.equal(await second.getAttribute("aria-selected"), "true");
  await checkWalletHeader(page);
  await checkVaultLayout(page, vaults, width);
  await vaults.first().press("Enter");
  await settleOverview(page);
  assert.equal(await second.getAttribute("aria-selected"), "false");
  assert.equal(calls, 0);
  await nav("portfolio");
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
  await refresh.press("Enter");
  await ledger.locator("#pa-chains-heading").waitFor();
  assert.equal(await ledger.locator("#pa-valuation").innerText(), "$585.81");
  assert.equal(calls, 2);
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
