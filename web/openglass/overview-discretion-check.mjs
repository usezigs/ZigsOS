// Presentation privacy in an isolated synthetic wallet. No network or wallet boot.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

const browser = await launchTestBrowser();
const errors = [];
const amounts = /15\.929|12\.789|3\.14\b|\$200\.00|\$238\.00/;
const toggle = "#zigs-privacy-mode-toggle";
async function balances(page) {
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    state.groups[1].name = "Home";
    const chain = (await import("/app-chain.js")).curChain();
    Object.assign(chain.bal, { spendable: 1278900000, pending: 314000000 });
    (await import("/app-loop.js")).draw();
  });
  await settleOverview(page);
}

async function history(page) {
  await page.evaluate(async () => {
    const { createPortfolioChart } = await import("/portfolio-chart.js");
    const { valuePortfolio } = await import("/portfolio-model.js");
    const now = Date.now();
    const price = (usd, at) => valuePortfolio([{ asset: "zec", amount: 2, at }],
      { zec: { usd, at } }, at);
    const observations = Array.from({ length: 20 }, (_, i) =>
      price(100 + i, now - (19 - i) * 60000).observation);
    const props = { observations, current: price(119, now), now, range: "1M",
      loading: false, failed: true, priceError: "not_configured", storageNote: "",
      onRange(range) { props.range = range; chart.update(props); }, onRetry() {} };
    const chart = createPortfolioChart(props);
    document.querySelector(".overview-vault-face").replaceWith(chart.element);
    chart.mount();
  });
  await settleOverview(page);
}

async function retained(page) {
  const panel = page.locator("#panel-overview");
  assert.doesNotMatch(await panel.ariaSnapshot(), amounts);
  assert.doesNotMatch(await panel.innerText(), amounts);
  assert.equal(await page.locator(toggle).getAttribute("aria-pressed"), "true");
  assert.ok(await page.locator('[data-key="overview-receive"]').isVisible());
}

async function plot(page) {
  await history(page);
  const historyDetails = page.locator(".portfolio-by-date");
  await historyDetails.locator("summary").press("Enter");
  await page.waitForFunction(() => document.querySelector(".portfolio-by-date output").textContent.includes("$238.00"));
  await historyDetails.locator("summary").focus();
  await page.keyboard.press("h");
  await retained(page);
  assert.ok(await historyDetails.isHidden());
  assert.ok(await page.locator(toggle).evaluate(n => n === document.activeElement));
  await page.keyboard.press("h");
  await historyDetails.locator("summary").press("Enter");
  const slider = page.getByRole("slider", { name: "Explore portfolio history" });
  await slider.press("Home");
  await page.waitForFunction(() => document.querySelector(".portfolio-chart-value")
    .textContent === "$200.00");
  const box = await slider.boundingBox();
  await page.keyboard.press("h");
  await retained(page);
  assert.equal(await slider.count(), 0);
  assert.ok(await page.locator(toggle).evaluate(n => document.activeElement === n));
  await page.mouse.move(box.x + 12, box.y + 16);
  await settleOverview(page);
  await retained(page);
  assert.ok(await page.getByText("Market prices are not enabled", { exact: true }).isVisible());
  await page.keyboard.press("h");
  await slider.press("Home");
  await page.waitForFunction(() => document.querySelector(".portfolio-chart-value")
    .textContent === "$200.00");
  assert.match(await page.locator("#panel-overview").ariaSnapshot(), /\$200\.00/);
}

async function roster(page) {
  const label = page.locator(".wallet-context-header .wallet-access-note");
  assert.equal(await label.count(), 1);
  assert.ok((await label.boundingBox()).y < page.viewportSize().height);
  for (const mode of ["loading", "failed", "settled"]) {
    await page.evaluate(async mode => {
      const { state } = await import("/app-state.js");
      state.seatsLoaded = mode !== "loading";
      state.seatReadIssue = mode === "failed" ? { gid: state.gid, status: "failed" } : null;
      state.g.n = 1;
      state.g.t = 1;
      (await import("/app-loop.js")).draw();
    }, mode);
    await settleOverview(page);
    assert.equal(await label.count(), mode === "settled" ? 1 : 0);
    assert.equal(await page.locator(".wallet-works-rule").textContent(),
      "One device approves each payment.");
  }
}

async function transfer(page) {
  await page.locator(toggle).click();
  // Portfolio is no longer a sidebar destination.
  await page.evaluate(async () => {
    (await import("/app-state.js")).ui.tab = "portfolio";
    (await import("/app-loop.js")).draw();
  });
  const ledger = page.locator("#panel-portfolio");
  await ledger.waitFor();
  await settleOverview(page);
  assert.match(await ledger.textContent(), /15\.929/);
  assert.doesNotMatch(await ledger.innerText(), amounts);
  assert.doesNotMatch(await ledger.ariaSnapshot(), amounts);
  await page.keyboard.press("h");
  assert.match(await ledger.ariaSnapshot(), /15\.929/);
  await page.keyboard.press("h");
  await ledger.getByRole("button", { name: "Send", exact: true }).press("Enter");
  const send = page.locator("#panel-send");
  await send.waitFor();
  await settleOverview(page);
  assert.match(await send.textContent(), /12\.789/);
  assert.doesNotMatch(await send.innerText(), amounts);
  assert.doesNotMatch(await send.ariaSnapshot(), amounts);
  assert.match(await send.innerText(), /Network fee/);
  assert.match(await send.innerText(), /device you set up to approve payments/);
  await page.locator(toggle).click();
  assert.match(await send.ariaSnapshot(), /12\.789/);
  await stale(page, true);
  assert.match(await send.locator(".pay-avail-inline").first().innerText(), /Last known available/);
  assert.match(await send.locator("[data-send-balance-status]").innerText(), /Last known available/);
  await stale(page, false);
  assert.match(await send.locator(".pay-avail-inline").first().innerText(), /^Available/);
}

async function stale(page, failed) {
  await page.evaluate(async failed => {
    const chain = (await import("/app-chain.js")).curChain();
    chain.error = failed ? "Sync unavailable" : null;
    (await import("/app-loop.js")).draw();
  }, failed);
  await settleOverview(page);
}

async function precision(page) {
  await page.evaluate(async () => {
    const chain = (await import("/app-chain.js")).curChain();
    Object.assign(chain.bal, { spendable: 1923456789123456, pending: 98765432123456 });
    (await import("/app-loop.js")).draw();
  });
  await settleOverview(page);
  const number = page.locator('[aria-labelledby="asset-zec"] .asset-balance-block .money.xl');
  assert.match(await number.getAttribute("aria-label"), /19,234,567\.89123456 ZEC/);
  assert.ok(await number.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node.firstChild);
    return range.getClientRects().length === 1 && node.scrollWidth <= node.clientWidth + 1;
  }));
  assert.ok(await page.locator(".asset-row-main").evaluateAll(rows => rows.every(node => {
    const box = selector => node.querySelector(selector)?.getBoundingClientRect();
    const title = box(".asset-title"), privacy = box(".balance-privacy-line");
    return !privacy || title.bottom <= privacy.top + 1;
  })));
  const names = page.locator(".asset-privacy-meta .privacy-badge > span");
  assert.ok(await names.count() > 0);
  assert.ok(await names.evaluateAll(nodes => nodes.every(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const line = node.closest(".balance-privacy-line");
    const button = line.querySelector(".balance-privacy-trigger");
    return range.getBoundingClientRect().right <= button.getBoundingClientRect().left;
  })));
  await balances(page);
}

async function enlarged(page) {
  await page.evaluate(async () => {
    document.documentElement.style.fontSize = "200%";
    const chain = (await import("/app-chain.js")).curChain();
    Object.assign(chain.bal, { spendable: 1923456789123456, pending: 98765432123456 });
    const { ui } = await import("/app-state.js");
    ui.tab = "portfolio";
    (await import("/app-loop.js")).draw();
  });
  const panel = page.locator("#panel-portfolio");
  await panel.waitFor();
  await settleOverview(page);
  assert.ok(await panel.locator(".pa-scope").evaluate(node =>
    parseFloat(getComputedStyle(node).fontSize) >= 29 && node.scrollWidth <= node.clientWidth + 1));
  for (const hidden of [false, true]) {
    if (hidden) await page.locator(toggle).click();
    assert.equal(await panel.evaluate(n => document.documentElement.scrollWidth <= innerWidth
      && [...n.querySelectorAll(".pa-amount")].every(e => e.scrollWidth <= e.clientWidth + 1)), true);
    assert.equal((await panel.ariaSnapshot()).includes("20,222,222.21246912"), !hidden);
  }
  await panel.getByRole("button", { name: "Send", exact: true }).press("Enter");
  await page.locator("#panel-send .send-choice").first().waitFor();
  await settleOverview(page);
  assert.ok(await page.locator("#panel-send .send-choice").evaluateAll(nodes =>
    nodes.every(n => n.scrollWidth <= n.clientWidth + 1)));
}

async function check(width, height, theme) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme,
    reducedMotion: width === 390 ? "no-preference" : "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  page.on("pageerror", e => errors.push(e.name));
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  await balances(page);
  const panel = page.locator("#panel-overview");
  await precision(page);
  if (width === 320) {
    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    await settleOverview(page);
    const sizes = await panel.evaluate(root => {
      const elements = [".asset-title h3", ".asset-balance-block .money.xl", ".privacy-badge",
        ".overview-all-activity", ".overview-all-approvals", ".side-legend", ".asset-balance.unknown",
        ".openglass-balance-stat > strong"];
      return Object.fromEntries(elements.map(selector => {
        const nodes = [...root.querySelectorAll(selector)].filter(n => n.clientWidth);
        const size = Math.min(...nodes.map(n => parseFloat(getComputedStyle(n).fontSize)));
        return [selector, nodes.length ? [size, nodes.every(n => n.scrollWidth <= n.clientWidth + 1)] : null];
      }));
    });
    for (const [name, measure] of Object.entries(sizes)) {
      if (measure) assert.ok(measure[0] >= 24 && measure[1], name + " " + JSON.stringify(sizes));
    }
    assert.ok(sizes[".asset-title h3"] && sizes[".overview-all-activity"]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
    await settleOverview(page);
  }
  const action = page.locator('[data-key="overview-receive"]');
  const box = await action.boundingBox();
  assert.match(await panel.ariaSnapshot(), /12\.789/);
  await page.locator(toggle).click();
  await retained(page);
  assert.deepEqual(await action.boundingBox(), box);
  const switcher = page.getByRole("button", { name: "Switch wallet", exact: true });
  await switcher.press("Enter");
  const home = page.getByRole("menuitemradio", { name: /^Home/ });
  await home.waitFor();
  await page.keyboard.press("h");
  assert.ok(await home.evaluate(node => document.activeElement === node));
  await retained(page);
  await page.keyboard.press("Escape");
  await home.waitFor({ state: "hidden" });
  await retained(page);
  const details = page.locator("#zec-asset-details");
  await details.locator("summary").press("Enter");
  await details.locator(".asset-note-body").waitFor();
  assert.doesNotMatch(await details.innerText(), /No public ZEC/);
  await retained(page);
  await page.keyboard.press("Escape");
  await balances(page);
  await retained(page);
  await page.keyboard.press("h");
  assert.match(await panel.ariaSnapshot(), /12\.789/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator(".asset-title h3").evaluateAll(nodes =>
    nodes.every(n => n.scrollWidth <= n.clientWidth + 1)), true);
  await transfer(page);
  await page.evaluate(async () => {
    (await import("/app-state.js")).ui.tab = "overview";
    (await import("/app-loop.js")).draw();
  });
  await settleOverview(page);
  await plot(page);
  await roster(page);
  if (width === 320) await enlarged(page);
  console.log("Hide, chart, reveal, refresh and roster passed", width, theme);
  await context.close();
}
try {
  for (const [width, height] of [[320, 568], [375, 750], [390, 844], [768, 900],
    [1024, 768], [1440, 900], [1920, 1080]]) {
    for (const theme of ["light", "dark"]) await check(width, height, theme);
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
