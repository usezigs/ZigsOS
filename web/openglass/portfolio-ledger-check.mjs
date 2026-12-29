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

async function checkEarnTextSize(page) {
  const readSize = () => page.evaluate(() => {
    const rate = document.querySelector(".earn-tab-rate");
    const name = document.querySelector(".wallet-picker-name, .wallet-name-block h1");
    const font = node => parseFloat(getComputedStyle(node).fontSize);
    return { rate: font(rate), name: font(name), fits: rate.scrollWidth <= rate.clientWidth + 1 };
  });
  const baseline = await readSize();
  await page.evaluate(() => document.documentElement.style.fontSize = "32px");
  await settleOverview(page);
  const large = await readSize();
  assert.ok(large.rate >= baseline.rate * 1.9 && large.fits, JSON.stringify({ baseline, large }));
  assert.ok(large.name >= baseline.name * 1.9, JSON.stringify({ baseline, large }));
  await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
  await settleOverview(page);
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

async function checkStakingQuote(page) {
  await page.locator("#earn-tab-zigs-sol-yield").press("Enter");
  const panel = page.locator(".earn-cockpit-pane");
  const quoteId = "example-" + "q".repeat(82) + "-exact";
  const depositAddress = "2".repeat(44);
  const expiresAtMs = await page.evaluate(() => Date.now() + 10_000);
  let response = { quoteId, depositAddress };
  await page.route("**/earn/sol/route", route => {
    const { strategyId, amountSol } = route.request().postDataJSON();
    return route.fulfill({ json: { verified: true, strategyId, amountSol, expiresAtMs, ...response } });
  });
  await panel.getByRole("button", { name: "1 SOL", exact: true }).click();
  const request = panel.getByRole("button", { name: /Request quote/ });
  await request.click();
  const save = panel.getByRole("button", { name: /Save stake draft/ });
  await save.waitFor();
  const summary = panel.locator(".earn-summary-list");
  assert.ok((await summary.innerText()).includes(quoteId), "show the complete staking reference");
  assert.ok((await summary.innerText()).includes(depositAddress));
  assert.equal(await summary.locator("time").getAttribute("datetime"), new Date(expiresAtMs).toISOString());
  assert.equal(await summary.locator("time").innerText(),
    new Date(expiresAtMs).toISOString().replace("T", " ").replace("Z", " UTC"));
  assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await save.focus();
  await page.clock.fastForward(11_000);
  await panel.getByRole("alert").filter({ hasText: /quote expired/ }).waitFor();
  await panel.locator('[data-key="sol-stake-refresh"]:focus').waitFor();
  assert.equal(await save.count(), 0);
  await panel.getByRole("button", { name: "Back", exact: true }).click();
  const fresh = await page.evaluate(() => Date.now() + 60_000);
  for (const [fields, problem] of [[{ depositAddress }, /reference/], [{ quoteId }, /destination/]]) {
    response = { ...fields, expiresAtMs: fresh };
    await request.click();
    await panel.getByRole("alert").filter({ hasText: problem }).waitFor();
    assert.equal(await save.count(), 0);
    await panel.getByRole("button", { name: "Back", exact: true }).click();
  }
  response = { quoteId, depositAddress, expiresAtMs: fresh };
  await request.click();
  await save.waitFor();
  const switchWallet = index => page.evaluate(async index => {
    const { state } = await import("/app-state.js");
    state.g = state.groups[index];
    state.gid = state.g.id;
    (await import("/app-loop.js")).draw();
  }, index);
  await switchWallet(1);
  assert.equal(await save.count(), 0);
  await switchWallet(0);
  assert.equal(await save.count(), 0);
  const held = Promise.withResolvers();
  await page.route("**/earn/sol/route", held.resolve, { times: 1 });
  await panel.getByRole("button", { name: "Request a new quote" }).click();
  const pending = await held.promise;
  await panel.getByRole("button", { name: "5 SOL", exact: true }).click();
  await pending.fulfill({ json: { ...response, ...pending.request().postDataJSON(), verified: true } });
  await settleOverview(page);
  assert.equal(await save.count(), 0);
  assert.equal(await panel.getByRole("alert").count(), 0);
}

async function checkYieldQuote(page) {
  const panel = page.locator("#earn-vault");
  await page.locator("#earn-tab-zigs-zec-yield").press("Enter");
  const input = panel.getByLabel("ZEC deposit amount", { exact: true });
  await input.fill("0.25");
  const ask = panel.getByRole("button", { name: "Request quote for 0.25 ZEC" });
  const review = panel.getByRole("button", { name: "Review deposit in Send" });
  const delayed = Promise.withResolvers();
  const depositAddress = "u1" + "a".repeat(80);
  const quoteId = "example-" + "x".repeat(60);
  const expiresAtMs = await page.evaluate(() => Date.now() + 20000);
  const respond = route => route.fulfill({ json: {
    ...route.request().postDataJSON(), depositAddress, quoteId, expiresAtMs, verified: true,
  } });
  await page.route("**/earn/yield/route", respond);
  await page.route("**/earn/yield/route", delayed.resolve, { times: 1 });
  await ask.press("Enter");
  const pending = await delayed.promise;
  await input.fill("0.5");
  await panel.getByRole("button", { name: "Request quote for 0.5 ZEC" }).waitFor();
  await input.fill("0.25");
  await ask.waitFor();
  await respond(pending);
  await settleOverview(page);
  assert.equal(await review.count(), 0);
  await ask.press("Enter");
  await review.waitFor();
  const terms = panel.locator(".earn-inline-route");
  assert.ok((await terms.innerText()).includes(quoteId));
  assert.ok((await terms.innerText()).includes(depositAddress));
  assert.equal(await terms.locator("time").getAttribute("datetime"), new Date(expiresAtMs).toISOString());
  assert.ok(await terms.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await review.focus();
  await page.clock.fastForward(21000);
  await terms.getByRole("alert").filter({ hasText: /Quote expired/ }).waitFor();
  await terms.locator('[data-key="earn-request"]:focus').waitFor();
  assert.equal(await review.count(), 0);
}

async function checkFeed(page) {
  const tab = page.locator("#earn-tab-zigs-sol-yield");
  const refresh = page.locator('[data-key="earn-refresh"]');
  const status = page.locator(".earn-hero-copy [role=status]");
  const names = page.getByRole("tablist", { name: "Yield vaults" });
  const listed = pattern => names.getByRole("tab", { name: pattern }).waitFor();
  let calls = 0;
  const held = Promise.withResolvers();
  await page.route("**/earn/markets", async route => {
    calls++;
    if (calls === 1) return route.fulfill({ json: { markets: [] } });
    if (calls === 2) return route.fulfill({ status: 503, json: {} });
    if (calls === 4) return held.resolve(route);
    const updatedAt = await page.evaluate(() => new Date().toISOString());
    const strategies = [{ id: "sol-basket", label: "Basket", rateFromFeed: calls === 5, estApyPct: 5 }];
    return route.fulfill({ json: { updatedAt, markets: [
      { id: "zigs-sol-yield", live: true, metrics: { defaultApyPct: 5, strategies } },
      { id: "zigs-zec-yield", live: true, metrics: { supplyApyPct: 0 } },
      { id: "zigs-sol-usd", live: true, metrics: { defaultApyPct: -2, strategies: [
        { id: "usd-prime", label: "Prime", estApyPct: -2, rateFromFeed: true,
          rateSource: "apy90d", availableUsd: 0, tvlUsd: 100 },
      ] } },
    ] } });
  });
  for (const expected of [200, 503]) {
    const response = page.waitForResponse(r => r.url().endsWith("/earn/markets"));
    await refresh.press("Enter");
    assert.equal((await response).status(), expected);
    await status.filter({ hasText: /Market update unavailable/ }).waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-key="earn-refresh"]').disabled);
  }
  await refresh.press("Enter");
  await listed(/Shielded SOL Yield.*5\.00%.*Example/);
  await listed(/Shielded ZEC Yield.*0\.00%.*Estimate/);
  await page.locator("#earn-tab-zigs-zec-yield").press("Enter");
  const panel = page.locator("#earn-vault");
  await panel.getByRole("slider", { name: /Explore the/ }).waitFor();
  assert.equal(await panel.locator(".earn-ring").count(), 0);
  await page.locator("#earn-tab-zigs-sol-usd").press("Enter");
  await panel.getByText("90-day APY").waitFor();
  assert.match(await panel.innerText(), /−\$20\.00/);
  assert.match(await panel.innerText(), /of \$100\.00 · 0\.00%/);
  assert.equal(await panel.locator(".earn-ring-fill").getAttribute("stroke-dashoffset"), "37.7");
  await page.clock.fastForward(121000);
  await listed(/Shielded SOL Yield.*6\.52%.*Example/);
  const pending = await held.promise;
  assert.ok(await refresh.isDisabled());
  await pending.fulfill({ status: 403, json: {} });
  await status.filter({ hasText: /Rates expired/ }).waitFor();
  await refresh.press("Enter");
  await listed(/Shielded SOL Yield.*5\.00%.*Estimate/);
  assert.match(await tab.innerText(), /5\.00%/);
  assert.equal(calls, 5);
}

async function check(width, height, theme) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme,
    reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.clock.install();
  page.setDefaultTimeout(7500);
  page.on("pageerror", error => errors.push(error.name));
  await overviewFixture(context, page, { messaging: true, staticChain: true });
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
  assert.match(await credit.innerText(), /Example slider maximum 66%/);
  assert.match(await credit.innerText(), /Annual interest at this rate · Unknown/);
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
  await page.locator("#banner-close").press("Enter");
  assert.match(await notes.innerText(), /Saved draft · Unverified/);
  await notes.getByText("Note as earning").press("Enter");
  await notes.getByText(/Marked earning on this device/).waitFor();
  await notes.getByText("Note as withdrawn").click();
  await notes.getByText(/Marked withdrawn on this device/).waitFor();
  await notes.getByText("Show open notes").click();
  await notes.getByText("Open notes · 0").waitFor();
  assert.equal(await notes.locator(".earn-pos-row").count(), 0);
  await notes.getByText("Show history").click();
  await notes.getByText("History · 1").waitFor();
  await notes.getByText("Remove note").click();
  await notes.getByText("History · 0").waitFor();
  await notes.getByText("Undo note removal").press("Enter");
  await notes.locator(".earn-pos-row:focus").waitFor();
  assert.equal(await notes.locator(".earn-pos-row").count(), 1);
  assert.match(await notes.innerText(), /Marked withdrawn on this device/);
  await checkWalletHeader(page);
  await checkEarnTextSize(page);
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
  await credit.getByText(/Current borrowing limits/).waitFor();
  assert.equal(await quote.count(), 0);
  const updatedAt = await page.evaluate(() => new Date().toISOString());
  await page.route("**/earn/markets", route => route.fulfill({ json: { updatedAt, markets: [
    { id: "zigs-zec-credit", live: true,
      metrics: { borrowAprPct: 8.5, maxLtvPct: 66.7, liquidationLtvPct: 71.4 } },
  ] } }));
  await page.locator('[data-key="earn-refresh"]').press("Enter");
  await quote.waitFor();
  assert.match(await credit.innerText(), /46\.8% fall in ZEC/);
  assert.match(await credit.innerText(), /Annual interest at this rate · \$40\.38/);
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
  await ledger.getByRole("button", { name: "Earn" }).press("Enter");
  await checkStakingQuote(page);
  await checkYieldQuote(page);
  if (width === 1440) await checkFeed(page);
  await openPortfolio();
  await ledger.getByRole("button", { name: "Send" }).click();
  await page.locator("#panel-send").waitFor();
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    state.g = state.gid = null;
    ui.tab = "earn";
    (await import("/app-loop.js")).draw();
  });
  for (const id of ["zigs-sol-yield", "zigs-sol-usd"]) {
    await page.locator("#earn-tab-" + id).press("Enter");
    await page.locator("#earn-vault").getByRole("button", { name: "Choose a wallet" }).press("Enter");
    await page.locator('#welcome-wallets [data-key^="wallet-row-"]:focus').waitFor();
    await page.evaluate(async () => {
      (await import("/app-state.js")).ui.tab = "earn";
      (await import("/app-loop.js")).draw();
    });
  }
  await context.close();
}

try {
  await check(1440, 900, "dark");
  await check(390, 844, "light");
  await check(320, 568, "dark");
  assert.deepEqual(errors, []);
  console.log("Verified portfolio scope, prices, balances, vault selection and staking quote lifecycle.");
} finally {
  await browser.close();
}
