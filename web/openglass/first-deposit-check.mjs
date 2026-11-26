// Fresh disposable stores. The fixture exposes public renderer facts and intercepts every request.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("first-deposit"), browser = await launchTestBrowser();
const home = page => page.locator(".first-deposit-home");
const feeAddress = "7".repeat(44);
const solReference = "a".repeat(87);
const zecReference = "b".repeat(64);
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
async function change(page, changes) {
  await page.evaluate(({ changes, zecReference }) => {
    const f = globalThis.fundingFixture;
    Object.assign(f.ctl.sync, changes.sync);
    Object.assign(f.curChain().bal, changes.zec);
    if ("attempt" in changes) f.ctl.added = changes.attempt;
    if ("privateAddress" in changes) f.sol.receiveInfo = changes.privateAddress ? f.receiveInfo : () => null;
    if ("solanaCluster" in changes) f.sol.receiveInfo = () => ({ ...f.receiveInfo(), cluster: changes.solanaCluster });
    if ("feeAccount" in changes) f.sol.addSolFundingInfo = changes.feeAccount ? f.feeInfo : () => null;
    if ("feeCluster" in changes) f.sol.addSolFundingInfo = () => ({ ...f.feeInfo(), cluster: changes.feeCluster });
    if ("feeSeat" in changes) f.sol.addSolFundingInfo = () => ({ ...f.feeInfo(), seat: changes.feeSeat, address: "9".repeat(44) });
    if ("moved" in changes) f.state.g.movedTo = changes.moved ? "cd".repeat(10) : null;
    if ("publicSol" in changes) {
      f.signPins["solmode:" + f.state.gid] = changes.publicSol ? "mainnet-plain" : "mainnet-private";
      f.ui.plainServed = changes.publicSol && changes.served !== false;
      f.ctl.loaded.solstart = true;
      f.ctl.docs.solstart[1].cluster = changes.publicSol ? "mainnet-plain" : "mainnet-private";
    }
    if ("mempool" in changes) f.curChain().mempool = changes.mempool
      ? { at: Date.now(), list: [{ txid: zecReference, value: 1700 }] } : null;
    if ("receipt" in changes) f.curChain().received = changes.receipt
      ? [{ txid: zecReference, value: 1700, height: 1234, confirmed: changes.receipt === "confirmed" }] : [];
    if ("readonly" in changes) globalThis.zigsPrivateSession = changes.readonly ? { payments: false } : undefined;
    if ("file" in changes) globalThis.zigsFileSetup = changes.file ? { panel: () => null } : undefined;
    if ("record" in changes) {
      if (changes.record) localStorage.setItem(f.record, JSON.stringify(changes.record === "new" ? f.verified
        : { ...f.verified, firstDeposit: undefined }));
      else localStorage.removeItem(f.record);
    }
    f.draw();
  }, { changes, zecReference });
  await settleOverview(page);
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

async function receivePath(page, width) {
  await page.evaluate(() => {
    globalThis.copiedFundingAddress = null;
    Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async text => { globalThis.copiedFundingAddress = text; } } });
  });
  const entry = home(page).locator('[data-key="overview-receive"]');
  const networkContext = await entry.evaluate(button => (button.getAttribute("aria-describedby") || "").split(/\s+/)
    .map(id => document.getElementById(id)?.textContent ?? "").join(" "));
  assert.match(networkContext, /Private SOL · Solana Mainnet/);
  assert.match(networkContext, /Shielded ZEC · Zcash Mainnet/);
  assert.equal(await page.locator(".dashboard-network").innerText(), "Zcash & Solana Mainnet");
  await entry.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Receive your first deposit" });
  await dialog.waitFor();
  await dialog.getByRole("heading", { name: "Choose an asset", exact: true }).waitFor();
  const zecOption = dialog.getByRole("button", { name: "Receive shielded ZEC", exact: true });
  const solOption = dialog.getByRole("button", { name: "Receive private SOL", exact: true });
  for (const option of [zecOption, solOption]) {
    const bounds = await option.boundingBox();
    assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= page.viewportSize().height,
      "both first-deposit assets are visible without scrolling");
  }
  assert.equal(await dialog.getByRole("button", { name: /Copy .*address/i }).count(), 0);
  await capture(page, "asset-options-" + width);
  await zecOption.press("Enter");
  const zec = dialog.locator('[aria-labelledby="receive-zec-title"]');
  await zec.getByText("Zcash Mainnet", { exact: true }).waitFor();
  assert.match(await zec.innerText(), /transparent address exposes that source address and amount/);
  assert.match(await zec.innerText(), /Send only ZEC on Zcash Mainnet/);
  assert.equal(await dialog.locator('[data-receive-address="sol"]').count(), 0);
  await capture(page, "first-zec-" + width);
  await zec.getByRole("button", { name: "Copy ZEC address", exact: true }).press("Enter");
  const zcashAddress = "u1" + "q".repeat(180);
  assert.equal(await page.evaluate(() => globalThis.copiedFundingAddress), zcashAddress);
  await zec.getByText("View full address", { exact: true }).click();
  assert.equal(await zec.locator('[data-receive-address="zec"]').innerText(), zcashAddress);
  await zec.getByRole("button", { name: "Show ZEC QR code", exact: true }).press("Enter");
  assert.equal(await zec.getByRole("button", { name: "Hide ZEC QR code" }).getAttribute("aria-expanded"), "true");
  await dialog.getByRole("button", { name: "Back to asset choices", exact: true }).press("Enter");
  assert.ok(await zecOption.evaluate(button => button === document.activeElement));
  await solOption.press("Enter");
  const sol = dialog.locator('[aria-labelledby="receive-sol-title"]');
  const privateWallet = sol.getByRole("button", { name: "From a private wallet", exact: true });
  await privateWallet.waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Copy ZEC address", exact: true }).count(), 0);
  assert.ok(await sol.getByRole("button", { name: "From a regular Solana wallet", exact: true }).isVisible());
  assert.match(await dialog.innerText(), /Crossmint/i);
  assert.match(await dialog.innerText(), /Coming soon/i);
  assert.equal(await dialog.getByRole("link", { name: /Crossmint|onramp|Coming soon/i }).count(), 0);
  assert.equal(await dialog.getByRole("button", { name: /Crossmint|onramp|Coming soon/i }).count(), 0);
  assert.equal(await dialog.getByRole("button", { name: /Copy (private )?SOL address/i }).count(), 0);
  await capture(page, "funding-options-" + width);
  await privateWallet.press("Enter");
  await dialog.getByRole("heading", { name: "Private SOL address", exact: true }).waitFor();
  await sol.getByRole("button", { name: "Copy private SOL address", exact: true }).press("Enter");
  assert.equal(await page.evaluate(() => globalThis.copiedFundingAddress),
    "solana-mainnet:" + "ad".repeat(99), "copy preserves the full private Mainnet destination");
  await sol.getByText("View full address", { exact: true }).click();
  assert.match(await sol.innerText(), /solana-mainnet:/);
  await sol.getByRole("button", { name: "Show SOL QR code", exact: true }).click();
  assert.equal(await sol.getByRole("button", { name: "Hide SOL QR code" }).getAttribute("aria-expanded"), "true");
  assert.equal(await dialog.locator('[data-key="public-solana-receive"]').count(), 0);
  await capture(page, "first-receive-" + width);
  await sol.getByRole("button", { name: "Back to funding options" }).press("Enter");
  const regular = sol.getByRole("button", { name: "From a regular Solana wallet" });
  await change(page, { feeCluster: "devnet" });
  assert.equal(await regular.count(), 0, "a fee address for the other cluster is never offered");
  await change(page, { feeAccount: true });
  await regular.press("Enter");
  await sol.getByRole("heading", { name: "Public SOL fee account" }).waitFor();
  assert.match(await sol.innerText(), /source address and amount are visible on Solana/);
  assert.match(await sol.innerText(), /Send only SOL on Solana Mainnet/);
  const publicCopy = sol.getByRole("button", { name: "Copy fee address" });
  await publicCopy.press("Enter");
  assert.equal(await page.evaluate(() => globalThis.copiedFundingAddress), feeAddress);
  assert.equal(await sol.locator('[data-receive-address="sol"]').innerText(), feeAddress);
  await sol.getByRole("button", { name: "Show SOL QR code" }).press("Enter");
  assert.equal(await sol.getByRole("button", { name: "Hide SOL QR code" }).getAttribute("aria-expanded"), "true");
  const feeQr = sol.getByRole("img", { name: "Solana Mainnet public SOL fee account QR code" });
  const encodedFeeAddress = await feeQr.evaluate(async (qr, address) => {
    const { qrSvg } = await import("/qr.js");
    const expected = new DOMParser().parseFromString(qrSvg(address, qr.getAttribute("aria-label")), "image/svg+xml");
    return qr.querySelector("path").getAttribute("d") === expected.querySelector("path").getAttribute("d");
  }, feeAddress);
  assert.ok(encodedFeeAddress, "the QR encodes the same fee account as copy");
  await capture(page, "regular-sol-fee-account-" + width);
  await change(page, { feeAccount: false });
  assert.equal(await publicCopy.count(), 0, "withdrawn fee account clears copy");
  assert.equal(await sol.getByRole("button", { name: "Open Add SOL" }).count(), 0);
  assert.equal(await sol.getByRole("img", { name: /fee account QR code/ }).count(), 0);
  await change(page, { feeSeat: 2 });
  assert.equal(await publicCopy.count(), 0, "a different paying device requires a fresh funding choice");
  await change(page, { feeAccount: true });
  await sol.getByRole("button", { name: "Open Add SOL" }).press("Enter");
  await dialog.waitFor({ state: "detached" });
  await page.locator("#panel-solana").waitFor();
  assert.equal(await page.evaluate(() => globalThis.fundingFixture.ui.solanaAction?.action), "send");
  await page.evaluate(() => { globalThis.fundingFixture.ui.tab = "overview"; globalThis.fundingFixture.draw(); });
  await entry.press("Enter");
  await dialog.waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.dataset.key === "overview-receive");
}

async function statusChanges(page, width) {
  const panel = home(page), asset = panel.locator('[data-first-deposit-asset="sol"]');
  const phase = () => panel.getAttribute("data-first-deposit-state");
  const heading = panel.getByRole("heading", { level: 2 });
  const attempt = panel.locator("[data-first-deposit-attempt]");
  assert.equal(await phase(), "start");
  const live = page.locator("#onboarding-announcement");
  await live.evaluate(node => { globalThis.fundingStatusNode = node; });
  for (const [status, expected, label] of [
    ["unknown", "incoming", /Confirmation pending/], ["confirmed", "incoming", /Waiting for wallet balance/],
    ["failed", "action", /Failed on Solana/],
  ]) {
    await change(page, { attempt: { at: Date.now(), status, amount: "45000000", seat: 1, txId: solReference, slot: "1200" } });
    assert.equal(await phase(), expected);
    const announce = await live.evaluate(node => ({ text: node.textContent, sameNode: node === globalThis.fundingStatusNode }));
    assert.ok(announce.sameNode, "deposit announcements keep the same live region across redraws");
    assert.match(announce.text, {
      unknown: /Confirmation pending/, confirmed: /Confirmed on Solana/, failed: /Check your deposit/,
    }[status]);
    assert.match(await attempt.innerText(), label);
    assert.match(await asset.innerText(), /0 SOL/);
    assert.doesNotMatch(await heading.innerText(), /0\.045 SOL|available/i);
    if (status === "confirmed") {
      await change(page, { sync: { at: 1, lamports: "10000000", balance: "0.01 SOL" } });
      assert.equal(await phase(), "incoming", "a previous balance does not complete the new deposit");
      assert.match(await asset.innerText(), /0\.01 SOL\s+Balance at last sync/);
      await attempt.locator("summary").press("Enter");
      assert.match(await attempt.innerText(), /0\.045 SOL/);
      assert.match(await attempt.innerText(), /Solana Mainnet/);
      assert.match(await attempt.innerText(), /Slot\s+[\d,.\s]*1[,.\s]?200/);
      assert.equal(await attempt.locator(".first-deposit-reference").innerText(), solReference);
      await capture(page, "pending-balance-" + width);
      await change(page, { sync: { at: Date.now() + 100, lamports: "45000000", balance: "0.045 SOL" } });
      assert.equal(await phase(), "balance");
      await change(page, { sync: { lamports: "0", balance: "0 SOL" } });
    }
  }
  await panel.getByRole("button", { name: "View activity", exact: true }).click();
  await page.locator("#panel-activity").waitFor();
  if (!await page.locator("#tab-overview").isVisible()) await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.locator("#tab-overview").click();
  await change(page, { attempt: null, sync: { lamports: "45000000", balance: "0.045 SOL" } });
  assert.equal(await phase(), "balance");
  assert.equal(await heading.innerText(), "0.045 SOL in your wallet");
  const headingRect = await heading.boundingBox();
  assert.ok(headingRect && headingRect.y >= 0 && headingRect.y + headingRect.height <= page.viewportSize().height,
    "the available amount is visible before scrolling");
  await capture(page, "available-" + width);
  await change(page, { zec: { spendable: 1700 } });
  assert.equal(await heading.innerText(), "Funds in your wallet");
  const amounts = panel.locator("[data-first-deposit-observed]");
  const summary = (await amounts.allTextContents()).join(" ");
  assert.match(summary, /0\.045 SOL/);
  assert.match(summary, /0\.000017 ZEC/);
  await change(page, { zec: { spendable: 0 } });
  await change(page, { sync: { text: "failed: synthetic sync interruption" } });
  assert.equal(await phase(), "checking");
  assert.equal(await heading.innerText(), "Check your latest balance");
  assert.ok(await panel.getByRole("button", { name: "Check balances", exact: true }).isEnabled());
  assert.equal(await panel.getByRole("button", { name: /Receive/i }).count(), 0);
  assert.match(await asset.innerText(), /Last known balance/);
  assert.doesNotMatch(await heading.innerText(), /0\.045 SOL|available/i);
  await capture(page, "last-known-" + width);
  await change(page, { sync: { text: "synced", lamports: "0", balance: "0 SOL" }, zec: { height: 1, tip: 2 }, mempool: true });
  assert.equal(await phase(), "incoming");
  const receipt = panel.locator("[data-first-deposit-zec-receipt]");
  assert.match(await receipt.innerText(), /Seen before a block · 0\.000017 ZEC/);
  await receipt.locator("summary").press("Enter");
  assert.equal(await receipt.locator(".first-deposit-reference").innerText(), zecReference);
  await capture(page, "detected-zec-" + width);
  await change(page, { receipt: "confirming", zec: { height: 2, pending: 1700 } });
  assert.equal(await phase(), "incoming");
  assert.match(await receipt.innerText(), /Waiting for confirmations/);
  assert.doesNotMatch(await receipt.innerText(), /Seen before a block/);
  await change(page, { receipt: "confirmed", zec: { pending: 0, spendable: 1700 } });
  assert.equal(await phase(), "balance");
  assert.match(await receipt.innerText(), /Confirmed on Zcash/);
  assert.equal(await heading.innerText(), "0.000017 ZEC available");
  await capture(page, "available-zec-" + width);
  await change(page, { zec: { spendable: 0 }, receipt: false, mempool: false });
}
async function modeEdges(page) {
  await change(page, { solanaCluster: "devnet" });
  assert.equal(await home(page).locator("[data-first-deposit-context]").innerText(), "Shielded ZEC · Zcash Mainnet");
  await home(page).locator('[data-key="overview-receive"]').press("Enter");
  const dialog = page.getByRole("dialog", { name: "Receive your first deposit" });
  await dialog.getByRole("button", { name: "Copy ZEC address", exact: true }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "From a private wallet", exact: true }).count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await change(page, { privateAddress: false });
  assert.equal(await home(page).locator("[data-first-deposit-context]").innerText(), "Shielded ZEC · Zcash Mainnet");
  await change(page, { privateAddress: true });
  for (const changes of [{ record: null }, { record: "existing" }, { moved: true, record: "new" },
    { moved: false, file: true }, { file: false, readonly: true }, { readonly: false, publicSol: true }, { publicSol: true, served: false }]) {
    await change(page, changes);
    assert.equal(await home(page).count(), 0, "unqualified wallet keeps established Overview: " + JSON.stringify(changes));
  }
  await change(page, { publicSol: false });
  await home(page).waitFor();
  await home(page).getByRole("button", { name: "Security & access" }).click();
  await page.locator("#panel-recovery").waitFor();
  await page.evaluate(() => { globalThis.fundingFixture.ui.tab = "overview"; globalThis.fundingFixture.draw(); });
  await home(page).getByRole("button", { name: "Review approvals" }).click();
  await page.locator("#panel-approvals").waitFor();
  await page.evaluate(() => { globalThis.fundingFixture.ui.tab = "overview"; globalThis.fundingFixture.draw(); });
  await page.locator('[data-key="first-deposit-dismiss"]').press("Enter");
  await home(page).waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.dataset.key === "overview-receive");
  const dismissed = await page.evaluate(() => JSON.parse(localStorage.getItem(globalThis.fundingFixture.record)));
  assert.equal(dismissed.completed, true);
  await page.evaluate(() => globalThis.fundingFixture.draw());
  assert.equal(await home(page).count(), 0, "dismissal survives redraw");
}

try {
  for (const [width,height,theme] of [[1440,900,"dark"], [390,844,"light"], [320,640,"light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", colorScheme: theme });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      page.on("pageerror", error => errors.push(error.name));
      await setup(context,page,theme);
      await home(page).waitFor();
      await capture(page,"dashboard-" + width);
      await statusChanges(page,width);
      await receivePath(page,width);
      await modeEdges(page);
      await verifyPortfolioHistory(page, width);
    } finally { await context.close(); }
  }
  assert.deepEqual(errors, []);
  console.log("First-deposit dashboard, private receiving and returning-wallet behavior passed.");
} finally { await browser.close(); }
