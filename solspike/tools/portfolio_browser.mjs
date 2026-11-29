// Isolated synthetic wallet data exercises the production component, real WASM encryption and
// dashboard integration. It never contacts a wallet server, holds funds, or submits transactions.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { overviewFixture, settleOverview } from "../harness/overview-redesign-fixture.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const output = resolve(process.env.ZIGS_PORTFOLIO_OUTPUT || "/private/tmp/zigs-tracker-review");
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ headless: true,
  executablePath: process.env.CHROME_EXECUTABLE });
const context = await browser.newContext({ reducedMotion: "no-preference" });
const page = await context.newPage(), errors = [], checks = [];
page.on("pageerror", (error) => errors.push(error.message));
const check = (pass, label) => { checks.push({ pass: !!pass, label }); assert.ok(pass, label); };
async function settleChart() {
  await settleOverview(page);
  await page.waitForFunction(() => {
    const root = document.querySelector(".portfolio-chart");
    return root?.dataset.animating === "false" && root.getAnimations({ subtree: true })
      .every((animation) => animation.playState !== "running");
  });
}
await page.setViewportSize({ width: 1440, height: 1000 });
await overviewFixture(context, page);
let priceRequests = 0;
await context.route("**/portfolio/prices", (route) => {
  priceRequests++;
  return route.fulfill({ contentType: "application/json", body: JSON.stringify({
    source: "coingecko", prices: { zec: { usd: 245.8293, at: Date.now() } } }) });
});

async function seedHistory() {
  await page.evaluate(async () => {
    const Z = await import("/pkg/zigs_engine.js"); await Z.default();
    (await import("/app-engine.js")).setZ(Z);
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { gkeys } = await import("/app-keystore.js");
    const { valuePortfolio } = await import("/portfolio-model.js");
    const { createPortfolioStore } = await import("/portfolio-store.js");
    const chain = await import("/app-chain.js");
    state.g.network = "mainnet"; state.g.name = "Chart QA · synthetic wallet";
    signPins["confirmednet:" + state.gid] = "mainnet";
    gkeys[state.gid] = btoa("x".repeat(32)).replace(/=+$/, ""); ui.plainServed = false;
    (await import("/app-sol.js")).overviewFixtureConfidential();
    const key = gkeys[state.gid], aad = "portfolio-v1\nmainnet-confidential\n" + state.gid;
    const now = Date.now(), observations = [];
    for (let i = 0; i <= 720; i++) {
      const t = i / 720, at = now - (720 - i) * 60_000;
      const usd = 232.9951 + 12.8342 * t + 1.8 * Math.sin(t * Math.PI * 6)
        + .6 * Math.sin(t * Math.PI * 19) * (1 - t);
      observations.push(valuePortfolio([{ asset: "zec", amount: 100, at },
        { asset: "sol", amount: 0, at }, { asset: "usdc", amount: 0, at }],
        { zec: { usd, at } }, at).observation);
    }
    localStorage.setItem("zf-portfolio-mainnet-confidential-" + state.gid,
      Z.secretSeal(key, aad, JSON.stringify({ version: 1, observations })));
    globalThis.__portfolioQA = { observations, now };
    chain.setChain({ gid: state.gid, balAt: now, birthday: 4528000, cw: { free() {} },
      bal: { spendable: 10_000_000_000, pending: 0, max_send: 10_000_000_000,
        height: 4528665, tip: 4528665 }, sent: new Set(), received: [] });
    // Exercise decrypt/validation through the same adapter used in production.
    const store = createPortfolioStore({ storage: localStorage,
      key: "zf-portfolio-mainnet-confidential-" + state.gid,
      seal: (text) => Z.secretSeal(key, aad, text), open: (box) => Z.secretOpen(key, aad, box) });
    if (store.read().observations.length !== 721)
      throw Error("Encrypted observations did not load");
    // Observe the first render with real history, before any entry animation can settle.
    globalThis.__portfolioFirstHistory = new Promise((done) => {
      const capture = () => {
        const chart = document.querySelector('.portfolio-chart[data-history="ready"]');
        const line = chart?.querySelector(".portfolio-chart-line");
        if (!line?.getAttribute("d")) return;
        observer.disconnect();
        requestAnimationFrame(() => {
          const area = chart.querySelector(".portfolio-chart-area");
          done({ line: line.getAttribute("d"), area: area.getAttribute("d"),
            drawing: chart.dataset.drawing, interpolated: chart.dataset.animating,
            running: [line, area].flatMap(node => node.getAnimations())
              .filter(effect => effect.playState === "running").length });
        });
      };
      const observer = new MutationObserver(capture);
      observer.observe(document.getElementById("app"), { childList: true, subtree: true,
        attributes: true });
      capture();
    });
    (await import("/app-loop.js")).draw();
  });
  await page.waitForFunction(() => document.querySelector(".portfolio-chart-value")
    ?.textContent === "$24,582.93");
  await settleOverview(page);
}
await seedHistory();
const firstHistory = await page.evaluate(() => globalThis.__portfolioFirstHistory);
await settleChart();
const settledHistory = await page.evaluate(() => {
  const chart = document.querySelector(".portfolio-chart");
  const line = chart.querySelector(".portfolio-chart-line");
  const area = chart.querySelector(".portfolio-chart-area");
  return { line: line.getAttribute("d"), area: area.getAttribute("d"),
    drawing: chart.dataset.drawing, lineClip: getComputedStyle(line).clipPath,
    areaClip: getComputedStyle(area).clipPath,
    running: chart.getAnimations({ subtree: true }).length };
});
check(firstHistory.line && firstHistory.area && firstHistory.interpolated === "false",
  "The first history frame holds the complete line and area; the draw only uncovers them");
check(firstHistory.drawing === "true" && firstHistory.running === 2,
  "The first history line is uncovered once from left to right");
check(settledHistory.drawing === "false" && settledHistory.lineClip === "none"
  && settledHistory.areaClip === "none" && settledHistory.running === 0,
  "The finished draw leaves the line and area without a clip or an animation");
const plot = page.getByRole("slider", { name: "Explore portfolio history" });
check(await page.locator(".portfolio-chart-line").getAttribute("d") !== "",
  "live SVG line renders");
check(priceRequests === 1, "one fixed market request, cached across range changes");
check(await page.locator(".asset-rows .asset-row").count() === 3,
  "layout fixture includes ZEC, SOL and USDC");
check(await page.locator("#overview-approvals").getByRole("heading", {
  name: "Approvals", exact: true }).isVisible(),
"mainnet dashboard has a dedicated Approvals section");
check(await page.locator(".overview-transactions .recent-transactions").isVisible(),
  "mainnet dashboard shows approvals and recent transactions together");
check(await page.locator(".wallet-topbar").getByText(/Zcash Mainnet/i).count() === 0
  && await page.locator(".asset-row").filter({ hasText: "Shielded ZEC" }).getByText(
    /Zcash Mainnet/i).isVisible()
  && await page.getByRole("region", { name: "Wallet configuration" }).getByText("2 of 3",
    { exact: true }).isVisible(),
  "the wallet header is clear of the network badge and the ZEC row identifies its network");
check(await page.locator(".portfolio-chart").getByText(
  /assets valued|Use Receive to get the address/i).count() === 0,
  "the portfolio chart omits the redundant coverage and deposit copy");
check(await page.locator('[data-key="overview-send"]').evaluate(node => node.classList.contains(
  "primary")),
  "the funded dashboard emphasizes Send");

async function interactions() {
  const box = await plot.boundingBox();
  await page.mouse.move(box.x + 8, box.y + box.height / 2);
  await page.waitForFunction(() => document.querySelector(".portfolio-chart-value")
    .textContent === "$23,299.51");
  check(await page.locator(".portfolio-chart").getAttribute("data-scrubbing") === "true",
    "pointer scrubs historical value and date");
  const onLine = await page.evaluate(() => {
    const marker = document.querySelector(".portfolio-chart-marker");
    const path = document.querySelector(".portfolio-chart-line");
    const x = Number(marker.getAttribute("cx")), y = Number(marker.getAttribute("cy"));
    let lo = 0, hi = path.getTotalLength();
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (path.getPointAtLength(mid).x < x) lo = mid; else hi = mid;
    }
    return Math.abs(path.getPointAtLength((lo + hi) / 2).y - y) < .05;
  });
  check(onLine, "marker sits precisely on the actual rendered cubic");
  await page.mouse.move(box.x + box.width + 20, box.y);
  await page.waitForFunction(() => document.querySelector(".portfolio-chart-value")
    .textContent === "$24,582.93");
  await plot.focus(); await plot.press("Home");
  await page.evaluate(async () => { (await import("/app-loop.js")).draw(); });
  check(await plot.evaluate((node) => document.activeElement === node),
    "focused slider stays connected and focused through a wallet update");
  await plot.press("ArrowRight");
  check(Number(await plot.getAttribute("aria-valuenow")) === 1, "keyboard explores observations");
  await plot.press("End"); await plot.press("Escape");
  check(await page.locator(".portfolio-chart-date").innerText() === "Current balance",
    "Escape resets");
  for (const range of ["1D", "1W", "1M", "3M", "1Y", "ALL"]) {
    const button = page.getByRole("button", { name: range, exact: true });
    await button.click();
    check(await button.getAttribute("aria-pressed") === "true", range + " selected");
  }
  check(priceRequests === 1, "range exploration never refetches cached history or prices");
  await page.getByRole("button", { name: "1M", exact: true }).click();
  await page.getByRole("button", { name: "1M", exact: true }).press("ArrowRight");
  check(await page.getByRole("button", { name: "3M", exact: true })
    .getAttribute("aria-pressed") === "true", "ranges support arrow keys");
  await page.getByRole("button", { name: "1M", exact: true }).click();
  await page.evaluate(async () => {
    const chart = document.querySelector(".portfolio-chart");
    (await import("/app-loop.js")).draw();
    if (chart !== document.querySelector(".portfolio-chart"))
      throw Error("Chart remounted on redraw");
  });
  check(true, "wallet status redraw retains component identity");
  await settleChart();
}
await interactions();

async function touchInteraction() {
  await page.setViewportSize({ width: 390, height: 844 });
  await plot.scrollIntoViewIfNeeded();
  await settleChart();
  const client = await context.newCDPSession(page);
  await client.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const box = await plot.boundingBox(), x = box.x + 50, y = box.y + box.height / 2;
  const points = (at) => [{ x: at, y, id: 1 }];
  await plot.evaluate((node) => node.addEventListener("gotpointercapture", (ev) => {
    globalThis.__portfolioPointer = ev.pointerId;
  }, { once: true }));
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(x) });
  await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(x + 30) });
  await client.send("Input.dispatchTouchEvent", {
    type: "touchMove", touchPoints: points(x + 120) });
  await page.waitForFunction(() => document.querySelector(".portfolio-chart")
    .dataset.scrubbing === "true");
  check(true, "horizontal touch gesture scrubs with pointer capture");
  await page.evaluate(() => {
    globalThis.__portfolioDelayedDraw = false;
    setTimeout(async () => {
      (await import("/app-chain.js")).curChain().balAt = Date.now();
      (await import("/app-loop.js")).draw();
      globalThis.__portfolioDelayedDraw = true;
    }, 1100);
  });
  await page.waitForFunction(() => globalThis.__portfolioDelayedDraw);
  check(await plot.evaluate((node) => node.isConnected
    && node.hasPointerCapture(globalThis.__portfolioPointer)),
  "captured touch stays connected beyond a queued wallet update");
  check(await page.locator(".portfolio-chart").getAttribute("data-scrubbing") === "true",
    "queued wallet update keeps the selected historical observation");
  const previous = await plot.getAttribute("aria-valuenow");
  await client.send("Input.dispatchTouchEvent", {
    type: "touchMove", touchPoints: points(x + 150) });
  await page.waitForFunction((previous) => document.querySelector(".portfolio-chart-plot")
    .getAttribute("aria-valuenow") !== previous, previous);
  check(true, "touch continues scrubbing after the queued update");
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForFunction(() => document.querySelector(".portfolio-chart")
    .dataset.scrubbing === "false");
  check(true, "touch release restores current value");
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(x) });
  await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(x + 50) });
  await client.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  check(await page.locator(".portfolio-chart").getAttribute("data-scrubbing") === "false",
    "touch cancellation resets gracefully");
  check(await plot.evaluate((node) => getComputedStyle(node).touchAction.includes("pan-y")),
    "vertical page scrolling remains available");
  await client.detach();
  await page.evaluate(() => window.scrollTo(0, 0));
  await settleChart();
}
await touchInteraction();
await atomicChartTruth();

async function checkViewportSpace(width, height, theme, pageHeight) {
  if (width >= 1000 && height >= 768) check(pageHeight <= height,
    width + "x" + height + " " + theme
    + ": entire desktop overview fits the viewport (page " + pageHeight + "px)");
  else if (width >= 1000) check(await page.evaluate(() =>
    [".overview-portfolio", "#overview-approvals"].every(selector => {
      const r = document.querySelector(selector).getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight;
    })), width + ": balance and approval actions stay in view at short desktop heights");
  else {
    const action = page.getByRole("button", { name: "View all approvals", exact: true });
    await action.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await action.click({ trial: true });
    check(await action.evaluate(node => {
      const r = node.getBoundingClientRect(); return r.top >= -1 && r.bottom <= innerHeight + 1;
    }), width + " " + theme + ": dashboard approvals are reachable by normal page scrolling");
    await page.evaluate(() => scrollTo(0, 0));
  }
}

async function captureMatrix() {
  const sizes = [[1440, 900], [1366, 768], [1280, 720], [1024, 768],
    [768, 1024], [390, 844], [375, 812], [320, 844]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, theme);
      await settleChart();
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        width + " " + theme + ": no horizontal overflow");
      const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
      if (pageHeight > height) await page.screenshot({
        path: resolve(output, "overflow-" + width + "-" + theme + ".png"), fullPage: true });
      await checkViewportSpace(width, height, theme, pageHeight);
      const order = await page.evaluate(() => {
        const a = document.querySelector("#overview-approvals").getBoundingClientRect();
        const t = document.querySelector(".overview-transactions").getBoundingClientRect();
        return innerWidth >= 761 && innerWidth < 900 ? a.x < t.x && Math.abs(a.y - t.y) < 2
          : a.bottom <= t.top;
      });
      check(order, width + " " + theme + ": approvals keep priority in the responsive layout");
      check(await page.locator(".portfolio-chart-ranges button").evaluateAll((buttons) =>
        buttons.every((b) => b.getBoundingClientRect().height >= 44)), "44px range targets");
      const name = width === 1440 ? "desktop" : width === 390 ? "mobile" : "viewport-" + width;
      await page.screenshot({ path: resolve(output, name + "-" + theme + ".png"), fullPage: true });
    }
  }
}
await captureMatrix();

async function detailPopovers() {
  await page.setViewportSize({ width: 390, height: 844 });
  await settleChart();
  const baseHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  const controls = [page.getByRole("button", { name: "About this chart", exact: true }),
    page.locator("#zec-asset-details>summary")];
  check(await page.getByText("Wallet approval rule", { exact: true }).count() === 0,
    "obsolete overview approval disclosure stays removed");
  for (const [index, control] of controls.entries()) {
    await control.click();
    const panel = page.locator(".overview-detail-popover:popover-open").last();
    await panel.waitFor();
    check(await panel.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth
        && rect.top >= 0 && rect.bottom <= innerHeight;
    }), "detail " + index + ": expanded content stays inside the viewport");
    check(await page.evaluate(height => document.documentElement.scrollHeight <= height + 1,
      baseHeight),
      "detail " + index + ": details do not increase the existing page height");
    await page.screenshot({ path: resolve(output, "detail-" + index + ".png"), fullPage: true });
    await page.keyboard.press("Escape");
    check(await page.locator(".overview-detail-popover:popover-open").count() === 0,
      "detail " + index + ": Escape closes the detail surface");
  }
}
await detailPopovers();

async function populatedOverview() {
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    state.sessions = Array.from({ length: 5 }, (_, i) => ({ id: "synthetic-failure-" + i,
      status: "failed", error: "Synthetic QA failure", by: 1, createdAt: Date.now() - i * 60_000,
      payees: [{ to: "synthetic", amount: 1000 }] }));
    ui.overviewActivity = "recent";
    (await import("/app-loop.js")).draw();
  });
  for (const [width, height] of [[1280, 720], [390, 844]]) {
    await page.setViewportSize({ width, height }); await settleChart();
    check(await page.locator(".recent-transactions .row-item").count() === 1,
      "overview previews the latest transaction with full history one action away");
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.screenshot({ path: resolve(output, "recent-" + width + ".png"), fullPage: true });
    if (width >= 761 && height >= 768) check(pageHeight <= height,
      "populated " + width + ": no desktop page scrolling (" + pageHeight + "px)");
    else check(await page.locator("#overview-approvals").isVisible(),
      "populated mobile history retains the independent Approvals section");
  }
  await page.getByRole("button", { name: "View all activity", exact: true }).click();
  await page.locator("#panel-activity").waitFor();
  check(await page.locator("#panel-activity").count() === 1, "full activity remains accessible");
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    state.sessions = []; ui.tab = "overview"; ui.overviewActivity = "pending";
    (await import("/app-loop.js")).draw();
  });
  await settleChart();
}
await populatedOverview();

async function confidentialOverview() {
  await page.evaluate(async () => {
    const { signPins } = await import("/app-filter.js");
    const { state } = await import("/app-state.js");
    delete signPins["solmode:" + state.gid];
    const sol = await import("/app-sol.js");
    sol.overviewFixturePlain();
    const read = sol.plainSol.read;
    sol.plainSol.read = () => {
      const snapshot = read();
      snapshot.rows.usdc.amount = "321.987654";
      return snapshot;
    };
    (await import("/app-loop.js")).draw();
  });
  for (const [width, height] of [[1280, 720], [390, 844]]) {
    await page.setViewportSize({ width, height }); await settleChart();
    const assets = page.getByRole("region", { name: "Your assets" });
    check(await assets.getByRole("heading", { name: "Private SOL" }).isVisible()
      && await assets.getByRole("heading", { name: "Private USDC" }).isVisible(),
    width + ": the asset list uses the confidential names for a legacy wallet");
    check(!/321\.987654|Open Solana|Public Solana/.test(await assets.innerText()),
      width + ": public balances and entry points stay out of Overview");
    check(await assets.getByText("Helius Rings", { exact: true }).count() === 2,
      width + ": both confidential assets show the provider credit");
    check((await page.locator(".portfolio-chart-title").innerText()) ===
      "Last recorded portfolio value",
      width + ": public holdings cannot make a current confidential total");
    const detail = assets.getByLabel("SOL · Private SOL details");
    await detail.click();
    await page.locator("#sol-asset-details .asset-note-body:popover-open").waitFor();
    await page.evaluate(async () => { (await import("/app-loop.js")).draw(); });
    await page.locator("#sol-asset-details .asset-note-body:popover-open").waitFor();
    check(await assets.locator("details[open]").count() === 1,
      width + ": redraw restores just the selected asset disclosure");
    await page.keyboard.press("Escape");
    await page.locator(".asset-note-body:popover-open").waitFor({ state: "detached" });
    const heightOf = () => page.locator(".overview-rail .dashboard-rail-body")
      .evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().height)));
    const ready = await heightOf();
    await page.evaluate(async () => {
      (await import("/app-state.js")).state.sessionsLoaded = false;
      (await import("/app-loop.js")).draw();
    });
    await settleChart();
    check(JSON.stringify(await heightOf()) === JSON.stringify(ready),
      width + ": approval and transaction card heights stay stable during a proposal refresh");
    await page.evaluate(async () => {
      (await import("/app-state.js")).state.sessionsLoaded = true;
      (await import("/app-loop.js")).draw();
    });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      width + ": confidential Overview has no horizontal overflow");
    await page.screenshot({ path: resolve(output, "confidential-overview-" + width + ".png"),
      fullPage: true });
  }
  await page.evaluate(async () => {
    const sol = await import("/app-sol.js");
    sol.overviewFixturePlain(false);
    sol.overviewFixtureConfidential();
    (await import("/app-loop.js")).draw();
  });
  await settleChart();
}
await confidentialOverview();

async function retryRecovery() {
  await page.evaluate(() => {
    const { component, props } = globalThis.__portfolioState;
    globalThis.__portfolioRetryCalls = 0;
    const next = { ...props, observations: [], current: { ...props.current, value: null },
      failed: true, retryAfterMs: 100, onRetry() {
        globalThis.__portfolioRetryCalls++;
        component.update({ ...next, loading: true, retryAfterMs: 0 });
      } };
    component.update(next);
  });
  await page.waitForFunction(() => !document.querySelector(".portfolio-retry").disabled);
  await page.locator(".portfolio-retry").click();
  check(await page.evaluate(() => globalThis.__portfolioRetryCalls === 1),
    "retry becomes actionable when backoff expires");
  check(await page.locator(".portfolio-retry").innerText() === "Retrying…",
    "retry provides explicit loading feedback");
}

async function checkRecordedChartState(state) {
  if (state !== "recorded") return;
      const expected = await page.evaluate(async () => {
        const { portfolioDate } = await import("/portfolio-chart-content.js");
        const { portfolioMoney } = await import("/portfolio-model.js");
        const latest = globalThis.__portfolioState.props.observations.at(-1);
        return { amount: portfolioMoney(latest.value), date: portfolioDate.format(latest.at) };
      });
      const title = page.locator(".portfolio-chart-title");
      const date = page.locator(".portfolio-change-value");
      check(await title.innerText() === "Last recorded portfolio value"
        && await page.locator(".portfolio-chart-value").innerText() === expected.amount
        && await date.isVisible() && await date.innerText() === expected.date
        && (await page.locator(".portfolio-change-label").innerText()).includes(
          "price update failed"),
      "A missing current valuation labels the previous amount, shows its date and keeps the " +
        "price failure visible");
      await plot.press("Home"); await settleChart();
      check(await title.innerText() === "Recorded portfolio value",
        "Keyboard exploration labels the selected observation as recorded");
      await plot.press("Escape"); await settleChart();
      check(await title.innerText() === "Last recorded portfolio value" &&
        await date.innerText() ===
        expected.date,
        "Escape restores the latest recorded valuation and its visible date");
}

async function checkBasicChartState(state) {
    if (["empty", "loading", "error"].includes(state)) check(
      await page.locator(".portfolio-chart-end").evaluate((node) =>
        getComputedStyle(node).display === "none"), state + ": no invented endpoint");
    if (["single", "empty", "loading", "error"].includes(state)) check(
      await page.getByRole("group", { name: "Chart time range" }).isHidden(),
      state + ": insufficient history has no time-range controls");
    if (state === "single") check(await page.locator(".portfolio-chart-plot").isVisible()
      && await page.locator(".portfolio-chart-end").isVisible()
      && await page.locator(".portfolio-chart-empty").isHidden(),
    "the first recorded value is visible as a single point without helper copy");
    if (state === "zero-no-history") check(await page.locator(".portfolio-chart-plot").isHidden()
      && await page.locator(".portfolio-chart").getByText(/Use Receive/i).count() === 0,
    "a zero without history displays the balance without a fabricated plot or a deposit tip");
}

async function chartStateCases(states) {
  for (const state of states) {
    await page.evaluate((state) => {
      const { component, props } = globalThis.__portfolioState;
      const current = { ...props.current }, next = { ...props, current };
      if (["empty", "loading", "error"].includes(state)) {
        next.observations = []; current.value = null; current.observation = null;
      }
      if (state === "loading") next.loading = true;
      if (state === "error") next.failed = true;
      if (state === "error") next.retryAfterMs = 30_000;
      const updates = {
        single() { next.observations = props.observations.slice(-1); },
        "zero-no-history"() { current.value = 0; next.observations = []; },
        partial() { current.missing = ["sol"]; },
        recorded() {
          Object.assign(current, { value: null, observation: null, missing: ["zec", "sol",
            "usdc"] });
          next.failed = true;
        },
        large() { current.value = 999_999_999_999.99; },
        zero() {
        current.value = 0;
        next.observations = props.observations.map((p) => ({ ...p, value: 0 }));
        },
        negative() {
        current.value = 22000;
        next.observations = props.observations.map((p, i) => ({ ...p,
          value: 24000 - i / 720 * 2000 }));
        },
        gap() { next.observations = props.observations.filter((_, i) => i < 300 || i > 400); },
      };
      updates[state]?.();
      component.update(next);
    }, state);
    await settleChart();
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      state + ": no layout overflow");
    check(await page.locator("#overview-approvals").isVisible()
      && await page.locator(".overview-transactions").isVisible(),
      state + ": approvals and transaction history remain available through chart state changes");
    await checkBasicChartState(state);
    if (state === "partial") {
      await page.getByRole("button", { name: "About this chart" }).click();
      check(await page.getByText("Missing a current balance or price for SOL",
        { exact: true }).isVisible()
        && await page.locator(".portfolio-chart-title").innerText() ===
          "Last recorded portfolio value",
      "a partial read labels recorded history and explains the missing asset in chart details");
      await page.keyboard.press("Escape");
    }
    if (state === "error") check(await page.locator(".portfolio-retry").isDisabled(),
      "retry backoff has a disabled control with a countdown");
    await checkRecordedChartState(state);
    await page.locator(".overview-portfolio").screenshot({
      path: resolve(output, "state-" + state + ".png") });
  }
}

async function componentStates() {
  // The exact production component, mounted inside the actual wallet balance panel.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.activeElement?.blur());
  await settleChart();
  await page.evaluate(async () => {
    const { createPortfolioChart } = await import("/portfolio-chart.js");
    const { valuePortfolio } = await import("/portfolio-model.js");
    const now = Date.now(), { observations } = globalThis.__portfolioQA;
    const current = valuePortfolio([{ asset: "zec", amount: 100, at: now },
      { asset: "sol", amount: 0, at: now }, { asset: "usdc", amount: 0, at: now }],
      { zec: { usd: 245.8293, at: now } }, now);
    const props = { observations, current, now, range: "1D", loading: false, failed: false,
      storageNote: "", onRange() {}, onRetry() {} };
    const slot = document.querySelector(".portfolio-slot");
    const component = createPortfolioChart(props);
    slot.replaceChildren(component.element); component.mount();
    globalThis.__portfolioState = { component, props };
  });
  const states = ["zero", "zero-no-history", "single", "empty", "partial", "loading", "error",
    "recorded",
    "negative", "gap", "large"];
  await chartStateCases(states);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => {
      const { component, props } = globalThis.__portfolioState; component.update(props);
    });
    await settleChart();
    const before = await plot.evaluate((node) => node.getBoundingClientRect().y
      - node.closest(".portfolio-chart").getBoundingClientRect().y);
    await page.evaluate(() => {
      const { component, props } = globalThis.__portfolioState;
      component.update({ ...props, current: { ...props.current, value: 999_999_999_999.99 } });
    });
    await settleChart();
    const after = await plot.evaluate((node) => node.getBoundingClientRect().y
      - node.closest(".portfolio-chart").getBoundingClientRect().y);
    check(Math.abs(before - after) < 1,
      width + ": large values keep the chart position fixed (" + before +
      "px → " + after + "px)");
    check(await page.locator(".portfolio-chart-value").evaluate((node) =>
      node.scrollWidth <= node.clientWidth + 1), width + ": complete large balance fits");
    await page.locator(".overview-portfolio").screenshot({
      path: resolve(output, "large-" + width + ".png") });
  }
  await retryRecovery();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => {
    const { component, props } = globalThis.__portfolioState; component.update(props);
  });
  await plot.focus(); await plot.press("Home");
  await page.waitForFunction(() => document.querySelector(".portfolio-chart-value")
    .textContent === "$23,299.51");
  check(true, "reduced motion retains precise keyboard interaction");
}
await componentStates();

async function retryPlacement() {
  const retry = page.getByRole("button", { name: "Try again", exact: true });
  const separateRetry = () => retry.evaluate(button => {
    const chart = button.closest(".portfolio-chart");
    const plot = chart.querySelector(".portfolio-chart-plot").getBoundingClientRect();
    const date = chart.querySelector(".portfolio-chart-date").getBoundingClientRect();
    const target = button.getBoundingClientRect();
    return target.height >= 44 && target.width >= 44 && plot.top - target.bottom >= 6 &&
      target.bottom <= date.top;
  });
  for (const [width, height] of [[1440, 900], [390, 844], [320, 780]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.activeElement?.blur());
    await page.evaluate(() => {
      const { component, props } = globalThis.__portfolioState;
      component.update({ ...props, failed: true,
        current: { value: null, observation: null, missing: ["zec", "sol", "usdc"] } });
    });
    await plot.scrollIntoViewIfNeeded();
    await settleChart();
    check(await separateRetry(), width + ": retry does not cover the plot or observation date");

    const area = await plot.boundingBox();
    await page.mouse.move(area.x + area.width - 12, area.y + 16);
    await page.waitForFunction(() => document.querySelector(".portfolio-chart").dataset
      .scrubbing ===
      "true");
    check(true, width + ": the plot’s right edge accepts pointer exploration with retry visible");
    await plot.press("End");
    await settleChart();
    check(await separateRetry() && await page.locator(".portfolio-chart-date")
      .evaluate(date => getComputedStyle(date).opacity === "1"),
    width + ": the selected date is visible and clear of retry during keyboard exploration");
    await plot.press("Escape");
    await retry.focus(); await page.keyboard.press("Tab");
    check(await plot.evaluate(node => node === document.activeElement),
      width + ": Tab moves from retry into the plot");

    await page.evaluate(() => {
      const { component, props } = globalThis.__portfolioState;
      component.update({ ...props, failed: true, observations: [],
        current: { value: null, observation: null, missing: ["zec", "sol", "usdc"] } });
    });
    await settleChart();
    const target = await retry.boundingBox();
    check(target?.width >= 44 && target.height >= 44
      && await plot.getAttribute("aria-disabled") === "true"
      && await plot.locator(".portfolio-chart-empty").isVisible()
      && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      width + ": empty history keeps a full-size retry target and explains the unavailable chart");
  }
}
await retryPlacement();

async function installAtomicChartFixture() {
  await page.evaluate(async () => {
      const { portfolioPoints, samplePortfolio, portfolioMoney,
        valuePortfolio } = await import("/portfolio-model.js");
      const { portfolioGeometry } = await import("/portfolio-geometry.js");
      const { portfolioDate } = await import("/portfolio-chart-content.js");
      const { createPortfolioChart } = await import("/portfolio-chart.js");
      const { observations, now } = globalThis.__portfolioQA;
      const current = valuePortfolio([{ asset: "zec", amount: 100, at: now },
        { asset: "sol", amount: 0, at: now }, { asset: "usdc", amount: 0, at: now }],
      { zec: { usd: 245.8293, at: now } }, now);
      const props = { observations, current, now, range: "1D", loading: false, failed: false,
        storageNote: "", onRange() {}, onRetry() {} };
      // Keep this controlled component outside the native wallet renderer, which may
      // legitimately redraw #app while the component's input task is under test.
      const host = document.createElement("section");
      host.style.cssText =
        "position:fixed;left:16px;top:16px;width:calc(100vw - " +
          "32px);max-width:640px;z-index:200;background:var(--panel)";
      const component = createPortfolioChart(props);
      host.append(component.element); document.body.append(host); component.mount();
      const root = component.element, plot = root.querySelector(".portfolio-chart-plot");
      const svg = plot.querySelector("svg"), results = [];
      const geometry = (source) => ({ ...portfolioGeometry(samplePortfolio(portfolioPoints(
        source.observations, source.range, source.now)),
      Number(svg.getAttribute("width")), Number(svg.getAttribute("height"))), source });
      const key = name => plot.dispatchEvent(new KeyboardEvent("keydown", { key: name,
        bubbles: true }));
      const geometryFailures = (expected) => {
        expected = geometry(expected.source);
        const failures = [];
        if (root.querySelector(".portfolio-chart-line").getAttribute("d") !==
          expected.line) failures.push("line");
        if (root.querySelector(".portfolio-chart-area").getAttribute("d") !==
          expected.area) failures.push("area");
        if (root.dataset.animating !== "false") failures.push("interpolated geometry");
        const selected = root.querySelector('.portfolio-chart-ranges [aria-pressed="true"]');
        const indicator = root.querySelector(".portfolio-range-indicator");
        if (!selected || Math.abs(selected.getBoundingClientRect().x - indicator
          .getBoundingClientRect().x) > 1)
          failures.push("range indicator");
        return failures;
      };
      const selectionOpacity = () => [".portfolio-chart-marker", ".portfolio-chart-crosshair",
        ".portfolio-chart-date"]
        .map(selector => Number(getComputedStyle(root.querySelector(selector)).opacity));
      const selectionTextFailures = (failures, { amount, date, index }) => {
        if (root.querySelector(".portfolio-chart-value").textContent !==
          amount) failures.push("amount");
        if (root.querySelector(".portfolio-chart-date").textContent !== date) failures.push("date");
        if (root.querySelector(".portfolio-chart-title").textContent !==
          "Recorded portfolio value") failures.push("recorded label");
        if (plot.getAttribute("aria-valuenow") !== String(index)
          || plot.getAttribute("aria-valuetext") !== amount + ", " +
            date) failures.push("ARIA observation");
        if (root.querySelector(".portfolio-chart-unit").textContent !==
          "USD") failures.push("unit");
      };
      const selectionFailures = (expected, index) => {
        // A responsive resize may run before this frame; compare truth in its current axes.
        expected = geometry(expected.source);
        const failures = geometryFailures(expected), vertex = expected.vertices[index];
        const amount = portfolioMoney(vertex.point.value),
          date = portfolioDate.format(vertex.point.at);
        const marker = root.querySelector(".portfolio-chart-marker");
        const crosshair = root.querySelector(".portfolio-chart-crosshair");
        const near = (node, attr,
          value) => Math.abs(Number(node.getAttribute(attr)) - value) < .001;
        if (!near(marker, "cx", vertex.x) || !near(marker, "cy",
          vertex.y)) failures.push("selected marker");
        if (!near(crosshair, "x1", vertex.x) || !near(crosshair, "x2",
          vertex.x)) failures.push("crosshair");
        selectionTextFailures(failures, { amount, date, index });
        const [markerOpacity, crosshairOpacity, dateOpacity] = selectionOpacity();
        if (markerOpacity !== 1 || crosshairOpacity < .45 || dateOpacity !== 1)
          failures.push("visible selection");
        return failures;
      };
      const record = (label, failures, diagnostic) => results.push({ label, failures, diagnostic });
      const frame = () => new Promise(done => requestAnimationFrame(done));
      globalThis.__atomicChartFixture = { component, props, host, root, plot, svg, results,
        geometry, key, geometryFailures, selectionOpacity, selectionFailures, record, frame };
  });
}

async function atomicChartTruth() {
  const previouslyReduced = await page.evaluate(() => matchMedia(
    "(prefers-reduced-motion: reduce)").matches);
  for (const preference of ["no-preference", "reduce"]) {
    await page.emulateMedia({ reducedMotion: preference });
    await installAtomicChartFixture();
    const results = await page.evaluate(async () => {
      const { component, props, host, root, plot, svg, results, geometry, key, geometryFailures,
        selectionOpacity, selectionFailures, record, frame } = globalThis.__atomicChartFixture;
      const replacementFailures = (replaced, expected) =>
        [...geometryFailures(replaced),
          ...(replaced.line === expected.line ? ["fixture did not change shape"] : []),
          ...(root.dataset.scrubbing !== "false" ? ["inspection did not end"] : []),
          ...(selectionOpacity().some(Boolean) ? ["old selection remains visible"] : [])];
      const gapFailures = gapped =>
        [...geometryFailures(gapped),
          ...((gapped.line.match(/M/g) || []).length < 2 ? ["fixture lost its gap"] : []),
          ...(root.querySelector('.portfolio-chart-ranges [aria-pressed="true"]')?.dataset.range !==
            "1W"
            ? ["selected range"] : [])];
      try {
      // Establish responsive geometry before the input whose first frame is under test.
      await frame(); await frame();
      record("The synthetic input fixture remains visibly mounted outside native wallet redraws",
        plot.getBoundingClientRect().width > 0 ? [] : ["fixture detached or hidden"]);
      key("Escape"); component.update(props); plot.focus();
      const expected = geometry(props), last = expected.vertices.length - 1;
      for (const [name, index] of [["Home", 0], ["End", last], ["ArrowLeft", last - 1]]) {
        key(name);
        record(name + ": exact sample, marker, crosshair, amount, date and ARIA in the input task",
          selectionFailures(expected, index));
        await frame();
        record(name + ": the same truthful observation in the first render frame",
          selectionFailures(expected, index));
      }
      const pointerGeometry = geometry(props), index = Math.floor(last / 3);
      const vertex = pointerGeometry.vertices[index], box = plot.getBoundingClientRect();
      plot.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", bubbles: true,
        clientX: box.left + vertex.x / pointerGeometry.width * box.width,
          clientY: box.top + box.height / 2 }));
      await frame();
      record("Pointer batching presents one aligned observation in its first render frame",
        selectionFailures(expected, index), { expectedIndex: index,
          actualIndex: plot.getAttribute("aria-valuenow"), width: svg.getAttribute("width"),
          pointerWidth: pointerGeometry.width, cssWidth: box.width });

      const replacement = { ...props, observations: props.observations.map((point, i) =>
        ({ ...point, value: point.value + i % 5 * 777 })) };
      component.update(replacement);
      record("A live update defers all data and geometry while the user inspects an observation",
        selectionFailures(expected, index));
      key("Escape");
      const replaced = geometry(replacement);
      record("Releasing inspection publishes the replacement geometry atomically",
        replacementFailures(replaced, expected));

      const gap = { ...props, range: "1W",
        observations: props.observations.filter((_, i) => i < 300 || i > 400) };
      component.update(gap);
      const gapped = geometry(gap);
      record("A range/data change displays the exact gapped series before waiting for animation",
        gapFailures(gapped));
      key("End");
      record("Selection across a gap uses an actual observation with aligned value and ARIA " +
        "immediately",
        selectionFailures(gapped, gapped.vertices.length - 1));
      key("Escape"); plot.blur();
      } finally {
        component.destroy(); host.remove(); delete globalThis.__atomicChartFixture;
      }
      return results;
    });
    for (const result of results) check(result.failures.length === 0,
      `${preference}: ${result.label}${result.failures.length ? " (" + result.failures.join(", ") +
        ")"
        + (result.diagnostic ? " " + JSON.stringify(result.diagnostic) : "") : ""}`);
  }
  await page.emulateMedia({ reducedMotion: previouslyReduced ? "reduce" : "no-preference" });
}


check(errors.length === 0, "no browser exceptions: " + errors.join(", "));
writeFileSync(resolve(output, "checks.json"),
  JSON.stringify({ checks, errors, priceRequests }, null, 2));
console.log("portfolio browser: " + checks.length + " checks passed; captures: " + output);
await browser.close();
