// Run both proposal reviews with synthetic controller observations. Leave creation unpressed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_PROPOSAL_COSTS_BASELINE === "1";
const output = browserOutput(baseline ? "proposal-costs-before" : "proposal-costs-after");
const browser = await launchTestBrowser();
const button = (page, name) => page.getByRole("button", { name, exact: true });
const rent = "1500001";
const costRegion = page => page.getByRole("region", { name: "Solana proposal costs" });
async function fixture(viewport, theme, verify, prepare) {
  const context = await browser.newContext({ viewport, colorScheme: theme, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    const failures = [], external = [];
    page.on("pageerror", error => failures.push(error.name));
    page.on("request", request => {
      if (new URL(request.url()).origin !== OVERVIEW_ORIGIN) external.push(request.resourceType());
    });
    await prepare?.(page);
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
    await verify(page);
    assert.deepEqual(failures, []);
    assert.deepEqual(external, []);
  } finally { await context.close(); }
}

async function checkCosts(page, observed) {
  const region = costRegion(page);
  await region.waitFor();
  const text = await region.innerText();
  assert.match(text, /proposing device.*public SOL fee balance/);
  assert.match(text, /Creation base fee\s+0\.000005 SOL/);
  assert.match(text, /Execution base fee\s+0\.00001 SOL/);
  assert.match(text, /executing device.*pool tree fee.*Actual fees are recorded on chain/);
  assert.match(text, observed ? /Refundable rent\s+0\.001500001 SOL[\s\S]+last network read/
    : /Refundable rent\s+Estimate unavailable/);
  if (!observed) assert.doesNotMatch(text, /0\.00135636|0\.001500001/);
  assert.equal(await region.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
}

async function capture(page, name, action) {
  await action.evaluate(node => node.scrollIntoView({ block: "end", behavior: "instant" }));
  await settleOverview(page);
  if (!baseline) {
    assert.ok(await action.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      return bounds.top >= 0 && bounds.bottom <= innerHeight + 1;
    }), "the decision action is in view");
    const costs = costRegion(page);
    assert.ok(await costs.evaluate(section => {
      const top = document.querySelector(".wallet-context-header")?.getBoundingClientRect().bottom ?? 0;
      return Array.from(section.children).slice(0, 2).every(row => {
        const bounds = row.getBoundingClientRect();
        return bounds.top >= top - 1 && bounds.bottom <= innerHeight;
      });
    }), "the creation fee and rent stay in view when the decision action is visible");
  }
  await page.screenshot({ path: resolve(output, name + ".png"), animations: "disabled" });
}

async function seed(page, business) {
  await page.evaluate(async ({ business, rent }) => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { setZ } = await import("/app-engine.js");
    const { setGkeys, setSecrets } = await import("/app-keystore.js");
    const { draw, render, focusAfter } = await import("/app-loop.js");
    const solana = await import("/app-sol.js");
    const gid = state.gid;
    state.g.network = "mainnet";
    signPins["confirmednet:" + gid] = "mainnet";
    signPins["solmode:" + gid] = "mainnet-private";
    ui.privateServed = true;
    const trace = { commands: [], creates: 0, observed: 0 };
    const controller = solana.sol.ctl;
    Object.assign(controller, { opened: 12, wallet: { cluster: "mainnet" }, chain: { at: Date.now(), proposalRent: rent } });
    const payer = "solana-mainnet:" + "6f".repeat(99);
    const failCreation = () => { trace.creates++; throw new Error("The fixture only opens a review"); };
    setZ({ normalizeAddress: address => address, payeeAddress: address => address,
      secretSeal: (_key, _scope, value) => btoa(value), secretOpen: (_key, _scope, value) => atob(value) });
    setGkeys({ [gid]: "synthetic-cost-wallet-reference" });
    window.proposalCostFixture = {
      trace,
      controller,
      route(tab) { ui.tab = tab; draw(); },
      chain(value) { controller.chain = value; draw(); },
    };
    if (!business) {
      const { el } = await import("/app-dom.js");
      const { sendComposer } = await import("/sol/compose.js");
      Object.assign(controller, { host: { el, state, localSeats: () => [], render, focusAfter },
        docs: { solprove: {} }, compose: { asset: "sol", review: { kind: "pay", args: { recipient: payer, amount: "0.25" }, amount: 250000000n },
          error: "", busy: false, recipient: payer, amount: "0.25" } });
      controller.sync = { at: Date.now(), lamports: "1000000000", balance: "1 SOL" };
      solana.sol.sendComposer = () => sendComposer(controller, { propose: failCreation });
      draw();
      return;
    }
    const bid = "b7".repeat(16), memberId = "c4".repeat(16);
    const { planState } = await import("/app-plan-state.js");
    const { WALLET_PERMISSIONS } = await import("/wallet-plan-model.js");
    const plan = { kind: "business", businessId: bid };
    const snapshot = { business: { id: bid, label: "Example business", subscription: {
      status: "active", periodEnd: Date.now() + 60000,
    } }, member: { id: memberId, businessId: bid, role: "admin", status: "accepted", wallets: {
      [gid]: [...WALLET_PERMISSIONS.admin],
    } }, wallets: [{ id: gid, label: "Example operating wallet", plan }] };
    planState.selectedBusiness = bid;
    planState.businessWalletId = gid;
    planState.walletPlans[gid] = plan;
    planState.snapshots[bid] = snapshot;
    Object.assign(document.documentElement.dataset, { walletPlans: "1", planNetwork: "mainnet" });
    state.seats[1].uid = "synthetic-payout-member";
    setSecrets({ [gid + ":1"]: { uid: state.seats[1].uid, keyPackage: {} } });
    const row = { id: "sample-row", intentId: "sample-intent", label: "Example recipient", asset: "SOL",
      amountAtomic: "250000000", address: payer, route: "sol-private", status: "awaiting-wallet-proposal" };
    const batch = { id: "sample-batch", label: "Example payout batch", walletId: gid, kind: "payout",
      status: "approval-pending", totals: { SOL: row.amountAtomic }, rows: [row] };
    const { BusinessClient } = await import("/business-client.js");
    BusinessClient.prototype.command = async function (_id, command) {
      trace.commands.push(command.type);
      switch (command.type) {
        case "business.snapshot": return snapshot;
        case "pro.status": return { pro: null };
        case "operations.snapshot": return { records: command.collection === "batches" ? [batch] : [] };
        case "wallet.permission": return { permitted: true };
        case "batch.authorizeItem": {
          const fixture = window.proposalCostFixture;
          if (fixture.pauseAuthorization) await new Promise(resolve => fixture.finishAuthorization = resolve);
          if (fixture.claimed) return { row: { ...row, status: "approval-pending", privateClaim: true } };
          return { row: { ...row, amountAtomic: fixture.changedTerms ? "250000001" : row.amountAtomic } };
        }
        default: return failCreation();
      }
    };
    solana.sol.businessPaymentReady = () => null;
    solana.sol.observe = () => { trace.observed++; };
    solana.sol.proposeBusinessPayment = failCreation;
    ui.tab = "payouts";
    draw();
  }, { business, rent });
}

async function normalReview(page, suffix) {
  await seed(page, false);
  await page.locator('[data-key="overview-send"]').press("Enter");
  const sol = page.locator("#panel-send").getByRole("button", { name: /^SOL(?: or USDC)?$/ });
  await sol.waitFor();
  await settleOverview(page);
  await sol.click();
  const action = button(page, "Request approvals");
  await action.waitFor();
  if (baseline) {
    const disclosure = page.getByText("Fees and proposal account", { exact: true });
    assert.ok(await disclosure.isVisible());
    assert.equal(await disclosure.evaluate(node => node.closest("details").open), false);
    await capture(page, "normal-" + suffix, action);
    return;
  }
  await checkCosts(page, true);
  await capture(page, "normal-checked-" + suffix, action);
  await page.evaluate(() => globalThis.proposalCostFixture.chain({}));
  await checkCosts(page, false);
  await capture(page, "normal-missing-" + suffix, action);
  await page.evaluate(rent => {
    const { host } = globalThis.proposalCostFixture.controller;
    host.state = { ...host.state, gid: "other-wallet" };
    globalThis.proposalCostFixture.chain({ at: Date.now(), proposalRent: rent });
  }, rent);
  await checkCosts(page, false);
  assert.equal(await page.evaluate(() => globalThis.proposalCostFixture.trace.creates), 0);
}

async function businessReview(page, suffix) {
  await seed(page, true);
  await button(page, "Open details").press("Enter");
  const review = button(page, "Review in signing wallet");
  const create = button(page, "Create private SOL proposal");
  await review.press("Enter");
  await create.waitFor();
  if (baseline) {
    assert.ok(await page.getByText(/Creating this private proposal spends a network fee/).isVisible());
    await capture(page, "business-" + suffix, create);
    return;
  }
  await checkCosts(page, true);
  await capture(page, "business-checked-" + suffix, create);
  await page.evaluate(() => globalThis.proposalCostFixture.chain({}));
  await checkCosts(page, false);
  await capture(page, "business-missing-" + suffix, create);
  assert.deepEqual(await page.evaluate(() => {
    const { commands, observed } = globalThis.proposalCostFixture.trace;
    return { commands: commands.filter(command => !command.endsWith(".snapshot")), observed };
  }), { commands: ["wallet.permission", "batch.authorizeItem"], observed: 1 },
  "review costs reuse the controller observation without additional reads or authorization requests");
  await page.evaluate(rent => {
    globalThis.proposalCostFixture.controller.opened++;
    globalThis.proposalCostFixture.chain({ at: Date.now(), proposalRent: rent });
  }, rent);
  assert.equal(await costRegion(page).count(), 0);
  assert.ok(await page.getByText(/Proposal costs are unavailable for this review/).isVisible());
  assert.equal(await create.count(), 0, "recheck the wallet before offering proposal creation");
  const source = page.getByRole("combobox", { name: "Source wallet" });
  const selected = await source.inputValue();
  const retry = button(page, "Refresh proposal costs");
  await retry.press("Enter");
  await checkCosts(page, true);
  await page.locator(".business-private-proposal:focus").waitFor();
  assert.equal(await source.inputValue(), selected);
  assert.deepEqual(await page.evaluate(() => {
    const { commands, creates } = globalThis.proposalCostFixture.trace;
    return { commands: commands.slice(-2), creates };
  }), { commands: ["wallet.permission", "batch.authorizeItem"], creates: 0 });
  await page.evaluate(() => {
    const fixture = globalThis.proposalCostFixture;
    fixture.changedTerms = true;
    fixture.controller.opened++;
    fixture.chain(fixture.controller.chain);
  });
  await retry.press("Enter");
  await page.getByText("The payout terms changed. Reopen the current batch.", { exact: true }).waitFor();
  assert.equal(await create.count(), 0);
  assert.equal(await costRegion(page).count(), 0);
  await page.evaluate(() => { globalThis.proposalCostFixture.claimed = true; });
  await retry.press("Enter");
  await page.getByText(/This item already has a proposal/).waitFor();
  assert.equal(await create.count(), 0);
  await page.evaluate(() => { globalThis.proposalCostFixture.claimed = false; });
  await button(page, "Cancel").press("Enter");
  await create.waitFor({ state: "detached" });
  await page.evaluate(() => { globalThis.proposalCostFixture.changedTerms = true; });
  await review.press("Enter");
  await page.getByText("The payout terms changed. Reopen the current batch.", { exact: true }).waitFor();
  assert.equal(await costRegion(page).count(), 0);
  assert.equal(await page.evaluate(() => globalThis.proposalCostFixture.trace.creates), 0);
}

async function delayedBusinessReview(page, delayImport) {
  let releaseModule;
  const release = new Promise(resolve => { releaseModule = resolve; });
  if (delayImport) await page.route(delayedModuleUrl, async route => {
    await release;
    await route.fallback();
  });
  try {
    await seed(page, true);
    await button(page, "Open details").press("Enter");
    if (!delayImport) await page.evaluate(() => { globalThis.proposalCostFixture.pauseAuthorization = true; });
    const pending = delayImport ? page.waitForRequest(delayedModuleUrl)
      : page.waitForFunction(() => typeof globalThis.proposalCostFixture.finishAuthorization === "function");
    await Promise.all([pending, button(page, "Review in signing wallet").press("Enter")]);
    await page.evaluate(() => globalThis.proposalCostFixture.route("overview"));
    if (delayImport) {
      releaseModule();
      await page.evaluate(url => import(url), delayedModuleUrl);
    }
    else await page.evaluate(() => globalThis.proposalCostFixture.finishAuthorization());
    await settleOverview(page);
    await page.evaluate(() => globalThis.proposalCostFixture.route("payouts"));
    await page.getByText("Saving and checking current permissions…", { exact: true }).waitFor({ state: "hidden" });
    assert.equal(await button(page, "Create private SOL proposal").count(), 0);
    assert.equal(await costRegion(page).count(), 0);
    assert.equal(await page.evaluate(() => globalThis.proposalCostFixture.trace.creates), 0);
  } finally { releaseModule(); }
}

// Force a separate module request at the same dynamic import boundary even if the browser has
// already loaded the ordinary module through another feature.
const delayedModuleUrl = OVERVIEW_ORIGIN + "/sol/intent.js?proposal-cost-check";
async function delayCostModule(page) {
  const source = await readFile("web/app-business-workspace.js", "utf8");
  const mocked = source.replace('import("./sol/intent.js")', 'import("./sol/intent.js?proposal-cost-check")');
  assert.notEqual(mocked, source);
  await page.route(OVERVIEW_ORIGIN + "/app-business-workspace.js", route =>
    route.fulfill({ body: mocked, contentType: "text/javascript" }));
}

try {
  for (const [width, height] of [[1440, 900], [320, 568]]) {
    for (const theme of ["dark", "light"]) {
      const viewport = { width, height }, suffix = `${width}-${theme}`;
      await fixture(viewport, theme, page => normalReview(page, suffix));
      await fixture(viewport, theme, page => businessReview(page, suffix));
    }
  }
  if (!baseline) {
    for (const delayImport of [false, true]) {
      await fixture({ width: 390, height: 844 }, "dark", page => delayedBusinessReview(page, delayImport),
        delayImport ? delayCostModule : undefined);
    }
  }
  console.log(`${browserName}: verified scoped public SOL proposal costs and review navigation.`);
} finally { await browser.close(); }
