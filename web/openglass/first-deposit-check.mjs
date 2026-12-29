// Synthetic overview regression: first-run wallets retain the normal chart and actions.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("first-deposit"), browser = await launchTestBrowser();
const feeAddress = "7".repeat(44);
const errors = [];

async function setup(context, page, theme) {
  // The fixture uses the production renderer and data shape, with public synthetic addresses.
  await page.route(OVERVIEW_ORIGIN + "/test/sol-receive-fixture.mjs", route =>
    route.fulfill({ path: resolve("web/test/sol-receive-fixture.mjs"), contentType: "text/javascript" }));
  await overviewFixture(context, page, { messaging: true });
  await context.route(OVERVIEW_ORIGIN + "/portfolio/prices", route => {
    const at = Date.now();
    return route.fulfill({ json: { source: "coingecko",
      prices: { zec: { usd: 245, at }, sol: { usd: 125, at }, usdc: { usd: 1, at } } } });
  });
  await page.evaluate(async ({ theme, feeAddress }) => {
    const { state, ui } = await import("/app-state.js");
    const { emptyGuidedRecord } = await import("/guided-setup-model.js");
    const { setSecrets } = await import("/app-keystore.js");
    const { signPins } = await import("/app-filter.js");
    const { receiveFixture } = await import("/test/sol-receive-fixture.mjs");
    const { solView, shieldedReceiveInfo } = await import("/sol/view.js");
    const { el, act, qrBox, receiveAddress } = await import("/app-dom.js");
    const { sol } = await import("/app-sol.js");
    const { draw } = await import("/app-loop.js");
    const { curChain } = await import("/app-chain.js");
    (await import("/app-engine.js")).setZ({ normalizeAddress: address => address,
      blockSpanSeconds: (_network, from, to) => (to - from) * 75 });
    (await import("/app-groups.js")).setDb({});
    const gid = state.gid, record = "zf-guided-setup:" + gid;
    const verified = { ...emptyGuidedRecord(), completed: true, firstDeposit: true, ownership: "shared" };
    Object.assign(state.g, { t: 2, n: 2, network: "mainnet", solana: true, solMode: "mainnet-private" });
    Object.assign(state.wallet, { network: "mainnet", address: "u1" + "q".repeat(180) });
    Object.assign(state.seats[1], { uid: "example-device", signPk: "fixture-public-id" });
    setSecrets({ [gid + ":1"]: { uid: "example-device", signSk: "display-only", signPk: "fixture-public-id", checkedWallet: JSON.stringify(state.wallet) } });
    signPins["confirmednet:" + gid] = "mainnet";
    signPins["solmode:" + gid] = "mainnet-private";
    ui.privateServed = true;
    const ctl = receiveFixture(el);
    Object.assign(ctl, { gid, sync: { text: "synced", busy: false, balance: "0 SOL",
      lamports: "0", usdcUnits: "0", at: Date.now(), observed: true } });
    curChain().balAt = Date.now();
    Object.assign(ctl.host, { state, qrBox, receiveAddress, solanaAction: () => ui.solanaAction?.action });
    Object.assign(sol, { ctl, receiveInfo: () => shieldedReceiveInfo(ctl), view: () => solView(ctl, act, {}),
      addSolFundingInfo: () => ({ seat: 1, address: feeAddress, network: "Solana Mainnet", cluster: "mainnet" }) });
    document.documentElement.dataset.theme = theme;
    globalThis.fundingFixture = { state, ui, sol, ctl, receiveInfo: sol.receiveInfo,
      feeInfo: sol.addSolFundingInfo, signPins, draw, curChain, record, verified };
    localStorage.setItem(record, JSON.stringify(verified));
    draw();
  }, { theme, feeAddress });
}

async function capture(page, name) {
  await settleOverview(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " fits");
  await page.screenshot({ path: resolve(output, name + ".png"), animations: "disabled",
    mask: [page.locator(".qr,.safety,.secret-link,.receive-address-preview,.receive-full-address,.receive-manual-copy textarea,.first-deposit-reference")] });
}
async function verifyPortfolioHistory(page, width) {
  await page.evaluate(async () => {
    const f = globalThis.fundingFixture;
    const engine = await import("/pkg/zigs_engine.js");
    await engine.default();
    (await import("/app-engine.js")).setZ(engine);
    const { gkeys } = await import("/app-keystore.js");
    const { valuePortfolio } = await import("/portfolio-model.js");
    const gid = f.state.gid, key = btoa("p".repeat(32)).replace(/=+$/, "");
    const now = Date.now();
    const observations = Array.from({ length: 12 }, (_, i) => {
      const at = now - (12 - i) * 60_000;
      const rates = { zec: { usd: 224 + i * 2 + 8 * Math.sin(i), at } };
      return valuePortfolio([{ asset: "zec", amount: 10, at },
        { asset: "sol", amount: 0, at }, { asset: "usdc", amount: 0, at }], rates, at).observation;
    });
    f.curChain().bal.spendable = 1_000_000_000;
    f.curChain().balAt = now;
    f.ctl.sync.at = now;
    gkeys[gid] = key;
    localStorage.setItem("zf-portfolio-mainnet-confidential-" + gid, engine.secretSeal(key,
      "portfolio-v1\nmainnet-confidential\n" + gid, JSON.stringify({ version: 1, observations })));
    f.draw();
  });
  const slider = page.getByRole("slider", { name: "Explore portfolio history" });
  await slider.waitFor();
  assert.equal(await page.locator(".portfolio-chart-value").innerText(), "$2,450.00");
  assert.match(await page.locator(".portfolio-chart-line").getAttribute("d"), /[CL]/,
    "recorded observations draw a real continuous chart");
  await slider.press("Home");
  const observation = await slider.getAttribute("aria-valuetext");
  assert.equal(await slider.getAttribute("aria-valuenow"), "0");
  assert.equal(observation, await page.locator(".portfolio-chart-value").innerText()
    + ", " + await page.locator(".portfolio-chart-date").innerText());
  const coordinates = await slider.locator(".portfolio-chart-marker-halo, .portfolio-chart-marker")
    .evaluateAll(dots => dots.map(dot => [dot.getAttribute("cx"), dot.getAttribute("cy")]));
  assert.deepEqual(coordinates[0], coordinates[1], "the halo and exact data marker select the same sample");
  await slider.press("Escape");
  await capture(page, "portfolio-chart-" + width);
}

async function checkOverview(page, label) {
  await settleOverview(page);
  assert.equal(await page.locator(".first-deposit-home").count(), 0, label + ": no first-deposit takeover");
  const overview = page.locator("#panel-overview .overview-hero");
  await overview.waitFor();
  assert.ok(await overview.locator(".portfolio-chart").isVisible(), label + ": chart remains visible");
  assert.ok(await overview.getByRole("button", { name: "Send", exact: true }).isEnabled(), label + ": send remains available");
  assert.ok(await overview.locator('[data-key="overview-receive"]').isEnabled(), label + ": receive is available");
  assert.equal(await overview.getByText("Add money to your wallet", { exact: true }).count(), 0);
}

async function checkUnsupportedHistory(page, mode) {
  await page.evaluate(mode => {
    const f = globalThis.fundingFixture;
    f.state.g.network = mode === "testnet" ? "testnet" : "mainnet";
    f.state.wallet.network = f.state.g.network;
    globalThis.zigsPrivateSession = mode === "private" ? { payments: false } : undefined;
    f.draw();
  }, mode);
  await settleOverview(page);
  const overview = page.locator("#panel-overview .overview-hero");
  assert.ok(await overview.locator('[data-key="overview-receive"]').isEnabled(), mode + ": receive is available");
  const reason = mode === "private" ? "History is off in private sessions."
    : "Balance history is available on Mainnet only.";
  assert.ok(await overview.getByText(reason, { exact: true }).isVisible(),
    mode + ": the history limitation names the session or network");
  assert.equal(await overview.locator(".portfolio-chart-line").count(), 0, mode + ": no invented chart line");
  assert.match(await overview.innerText(), /Total balance/);
}

async function exerciseReceive(page) {
  await page.locator('#panel-overview [data-key="overview-receive"]').press("Enter");
  const modal = page.getByRole("dialog", { name: "Receive", exact: true });
  await modal.waitFor();
  assert.ok(await modal.getByRole("region", { name: "Private ZEC address" }).isVisible(),
    "Receive opens the existing shielded address flow");
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [1440, 900, "light"],
    [390, 844, "dark"], [390, 844, "light"], [320, 570, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", colorScheme: theme });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      page.on("pageerror", error => errors.push(error.name));
      await setup(context, page, theme);
      await checkOverview(page, "new wallet " + width + " " + theme);
      await capture(page, "overview-" + width + "-" + theme);
      await exerciseReceive(page);
      await page.evaluate(() => {
        const f = globalThis.fundingFixture;
        localStorage.setItem(f.record, JSON.stringify({ ...f.verified, firstDeposit: undefined }));
        f.draw();
      });
      await checkOverview(page, "returning wallet " + width + " " + theme);
      await verifyPortfolioHistory(page, width + "-" + theme);
      await checkUnsupportedHistory(page, "private");
      await checkUnsupportedHistory(page, "testnet");
    } finally { await context.close(); }
  }
  assert.deepEqual(errors, []);
  console.log("New and returning wallets keep the overview, chart and payment actions.");
} finally { await browser.close(); }
