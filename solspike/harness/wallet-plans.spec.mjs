// Synthetic renderer + real signed PlansService contract. No outside network or funds.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launchTestBrowser } from "./browser-test.mjs";
import { overviewFixture, settleOverview } from "./overview-redesign-fixture.mjs";
import { PlansService } from "../../cf/src/plans.js";
import { MemoryStorage } from "../../cf/test/plans-fixture.mjs";
import { BUSINESS_TOOLS, ENTERPRISE_TOOLS, WALLET_PERMISSIONS }
  from "../../web/wallet-plan-model.js";
import { walletPlansReviewEvidence } from "./wallet-plans-review-evidence.mjs";

import { businessWorkflows, protectFixture, sharedWorkflows } from "./wallet-plan-workflows.mjs";
import { checkPlanWindow } from "./wallet-plan-windows.mjs";

const output = resolve(".impeccable/review/wallet-plans"); mkdirSync(output, { recursive: true });
const stores = new Map(), errors = [], requests = [];
const getStore = (scope) => {
  if (!stores.has(scope)) stores.set(scope, new MemoryStorage());
  return stores.get(scope);
};
const fixtureWallet = "ab".repeat(10);
const browser = await launchTestBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1080 },
    reducedMotion: "reduce", deviceScaleFactor: 1 });
  const page = await context.newPage();
  const capture = async (name, target = page) => {
    await target.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
    await settleOverview(target);
    await target.screenshot({ path: resolve(output, name), fullPage: true,
      animations: "disabled" });
  };
  page.on("pageerror", (error) => errors.push(error.message));
  await overviewFixture(context, page);
  const plansApi = async (route) => {
    const original = route.request(), url = new URL(original.url()); requests.push(url.pathname);
    const scope = /^\/api\/business\/([a-f0-9]{32})/.exec(url.pathname)?.[1] || "campaign";
    const storage = getStore(scope), headers = new Headers(original.headers());
    headers.set("x-zigs-plans-scope", scope);
    const body = original.postData(), command = body ? JSON.parse(body) : null;
    const service = new PlansService(storage, {}, {
      readBalances: async () => ({ ZEC: { status: "current", amountAtomic: "800000000",
        asOf: Date.now() }, SOL: { status: "unavailable" } }),
      readSettlement: async ({ items }) => ({ items: items.map((item, index) => ({
        intentId: item.intentId,
        terminal: index === 2, inputsUnspent: index === 2,
        status: index < 2 ? "settled" : "failed-final",
          settlementId: index < 2 ? "synthetic-settlement-" + (index + 1) : null,
        settledAt: index < 2 ? Date.now() : null, networkFeeAtomic: "1000", providerFeeAtomic: "0",
          zigsFeeAtomic: "0" })) }),
    });
    const result = await service.fetch(new Request(original.url(), { method: original.method(),
      headers, ...(body ? { body } : {}) }));
    if (result.ok && command?.type === "business.create") {
      // Explicit synthetic active business fixture; this does not simulate a payment verifier.
      const business = await storage.get("business");
      business.subscription = { status: "active", periodEnd: Date.now() + 86400000 };
      business.wallets[fixtureWallet] = { id: fixtureWallet, label: "Everyday wallet",
        status: "attached",
        plan: { kind: "business", businessId: scope, revision: 1 } };
      await storage.put("business", business);
      const memberEntries = await storage.list({ prefix: "member:" });
      const member = [...memberEntries.values()][0];
      member.wallets[fixtureWallet] = [...WALLET_PERMISSIONS.admin];
      await storage.put("member:" + member.id, member);
    }
    return route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers),
      body: await result.text() });
  };
  await context.route("**/api/**", plansApi);
  await protectFixture(page);
  await sharedWorkflows(page, capture);
  await page.getByText("Upgrade to Business wallet", { exact: true }).click();
  await page.getByRole("heading", { name: "Upgrade Everyday wallet" }).waitFor();
  await settleOverview(page);
  await checkPlanWindow(page, "upgrade-terms", output);
  await page.getByRole("button", { name: "Review a pending device request" }).click();
  await checkPlanWindow(page, "upgrade-approvals", output);
  await page.getByRole("button", { name: "Back", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Choose business", exact: true }).click();
  await checkPlanWindow(page, "upgrade-business", output);
  await page.getByRole("button", { name: "Back", exact: true }).press("Enter");
  await capture("upgrade-dark-1440.png");
  await page.setViewportSize({ width: 390, height: 1080 });
  await capture("upgrade-dark-390-top.png");
  await page.getByRole("button", { name: "Back to wallet", exact: true }).scrollIntoViewIfNeeded();
  await capture("upgrade-dark-390-bottom.png");
  await page.setViewportSize({ width: 1440, height: 1080 });
  await page.getByRole("button", { name: "Back to wallet", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.id === "wallet-plan-upgrade");
  const operationRequests = () => requests.filter(p => p.startsWith("/api/business/")).length;
  const beforeFeatures = operationRequests();
  for (const [key, label] of BUSINESS_TOOLS) {
    await page.locator("#tab-feature-" + key).click();
    await page.getByRole("heading", { name: label, exact: true }).waitFor();
    await page.getByRole("button", { name: "Upgrade to Business", exact: true }).waitFor();
  }
  assert.equal(operationRequests(), beforeFeatures);
  await page.locator("#tab-feature-payroll").click();
  await page.getByRole("heading", { name: "Payroll", exact: true }).waitFor();
  await page.getByText("This is a Business wallet feature.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Upgrade to Business", exact: true }).click();
  await page.getByRole("heading", { name: "Upgrade Everyday wallet" }).waitFor();
  await page.getByRole("button", { name: "Back to wallet", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.dataset.key === "feature-upgrade");
  const enterprise = page.getByRole("group", { name: "Enterprise", exact: true });
  assert.equal(await enterprise.getByRole("button").count(), 6);
  const beforeEnterprise = operationRequests();
  for (const [label] of ENTERPRISE_TOOLS) {
    await enterprise.getByRole("button", { name: label + " Enterprise", exact: true }).click();
    await page.getByRole("heading", { name: label, exact: true }).waitFor();
    await page.getByText("This is an Enterprise wallet feature.", { exact: true }).waitFor();
    const contact = page.getByRole("link", { name: "Contact sales" });
    assert.equal(decodeURIComponent(await contact.getAttribute("href")),
      "mailto:contact@zigs.app?subject=Zigs Enterprise enquiry — " + label);
  }
  assert.equal(operationRequests(), beforeEnterprise);
  await page.locator("#tab-overview").click();
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js"); state.g = null; state.gid = null;
    ui.create = true; ui.createStep = 0;
    ui.createDraft = { name: "Example wallet", n: 3, t: 2, label: "Device" };
    (await import("/app-loop.js")).draw();
  });
  await page.getByRole("radio", { name: /Individual wallet/ }).check();
  await checkPlanWindow(page, "wallet-type", output);
  for (const theme of ["light", "dark"]) for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1080 });
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, theme);
    await settleOverview(page);
    await capture(`setup-${theme}-${width}.png`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
      false, "setup has no horizontal overflow");
  }
  await page.getByRole("radio", { name: /Business wallet/ }).check();
  assert.equal(await page.getByRole("radio", { name: /Business wallet/ }).isChecked(), true);
  await page.evaluate(async () => {
    const { ui } = await import("/app-state.js"); ui.create = false;
    const bridge = await import("/app-plan-state.js");
    await bridge.createBusinessProfile("Example treasury");
    const snapshot = Object.values(bridge.planState.snapshots)[0];
    bridge.planState.selectedBusiness = snapshot.business.id;
    bridge.planState.businessWalletId = snapshot.wallets[0].id;
    ui.tab = "treasury"; (await import("/app-loop.js")).draw();
  });
  await page.getByRole("heading", { name: "Available balances", exact: true }).waitFor();
  await page.evaluate(() => { document.getElementById("side-nav").scrollTop = 0; });
  for (const theme of ["light", "dark"]) for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1080 });
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, theme);
    await settleOverview(page); await capture(`treasury-${theme}-${width}.png`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
      false, "treasury has no horizontal overflow");
  }
  await page.setViewportSize({ width: 1440, height: 1080 });
  for (const tab of ["team", "business-recipients", "payouts", "payroll", "expenses", "accounting",
    "support"]) {
    await page.evaluate(async (tab) => {
      (await import("/app-plan-navigation.js")).openBusinessTab(tab); }, tab);
    await page.locator("#panel-" + tab).waitFor();
    await page.waitForFunction(() =>
      !document.body.textContent.includes("Checking current permissions and records…"));
    assert.equal(await page.getByRole("heading", { name: "Permission required",
      exact: true }).count(), 0, tab + " accessible to assigned admin");
    await capture(`${tab}-dark-1440.png`);
    for (const [theme, width] of [["dark", 390], ["light", 320]]) {
      await page.setViewportSize({ width, height: 1080 });
      await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, theme);
      await settleOverview(page);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
        false, tab + " has no mobile overflow");
      await capture(`${tab}-${theme}-${width}.png`);
    }
    await page.setViewportSize({ width: 1440, height: 1080 });
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  }
  await page.getByLabel("Message", {
    exact: true }).fill("Please review this pending wallet operation.");
  await page.getByText("I reviewed the message and selected context", { exact: true }).click();
  await page.getByRole("button", { name: "Send support request", exact: true }).click();
  await page.getByText(/Support request received/).waitFor();
  await page.evaluate(async () => {
    (await import("/app-plan-navigation.js")).openBusinessTab("payroll"); });
  await page.getByRole("button", { name: "Prepare pay run", exact: true }).click();
  await page.getByRole("heading", { name: "Prepare private payroll", exact: true }).waitFor();
  await page.getByLabel("Pay run name", { exact: true }).fill("Example payroll batch");
  const csv = "label,asset,route,address,amount,recipientId\n" + [1, 2,
    3].map((n) =>
      `Example recipient ${n},ZEC,zec-shielded,u1${String(n).repeat(70)},0.${n},`).join("\n");
  await page.getByLabel("CSV content (optional)").fill(csv);
  await page.getByRole("button", { name: "Validate CSV into rows", exact: true }).click();
  await page.getByRole("group", { name: "Recipient 3", exact: true }).waitFor();
  await page.getByRole("button", { name: "Save payroll draft", exact: true }).click();
  await page.getByRole("button", { name: "Refresh and review current terms",
    exact: true }).waitFor();
  await page.getByRole("button", { name: "Refresh and review current terms", exact: true }).click();
  await page.getByRole("button", { name: "Request wallet approvals", exact: true }).click();
  await page.getByRole("button", { name: "Check verified settlement", exact: true }).click();
  await page.getByText("Settlement: synthetic-settlement-2", { exact: true }).waitFor();
  for (const [theme, width] of [["dark", 1440], ["dark", 390], ["light", 320]]) {
    await page.setViewportSize({ width, height: 1080 });
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, theme);
    await settleOverview(page); await capture(`partial-payout-${theme}-${width}.png`);
  }
  await resumePayroll(browser, page, plansApi);
  await page.getByRole("button", { name: "Check verified settlement", exact: true }).click();
  await page.getByRole("button", { name: "Open existing retry", exact: true }).click();
  await page.getByRole("heading", { name: "Example payroll batch · retry",
    exact: true }).waitFor();
  assert.equal(await page.locator(".business-payout-detail .business-record-detail").count(), 1);
  assert.equal(await page.locator(".business-payout-detail").getByText("Example recipient 3", {
    exact: true }).count(), 1);
  const feeReview = await page.evaluate(async () => {
    const { createSwapPreview } = await import("/app-swap-preview.js");
    const { MockSwapProvider } = await import("/swap-preview-model.js");
    const ctx = { id: "test-wallet", live: true, network: "mainnet", preferredFrom: "sol",
      feePlan: { label: "Individual wallet", kind: "individual", revision: 1 } };
    const view = createSwapPreview(ctx, new MockSwapProvider());
    await view.model.update({ amount: "1" });
    const individual = view.element.textContent.includes("0.005 SOL") &&
      view.element.textContent.includes("0.995 SOL");
    view.setContext({ ...ctx, feePlan: { label: "Business wallet", kind: "business",
      revision: 2 } });
    const stale = !view.model.value.quote;
    await view.model.update({ amount: "1" });
    const business = view.element.textContent.includes("0.001 SOL") &&
      view.element.textContent.includes("0.999 SOL");
    return { individual, business, stale };
  });
  assert.deepEqual(feeReview, { individual: true, business: true, stale: true });
  await businessWorkflows(page, browser, plansApi, capture);
  await walletPlansReviewEvidence({ page, context, stores, output,
    walletId: fixtureWallet });
  assert.ok(!requests.some((path) => /enterprise|bank|cards|kyb/.test(path)));
  assert.deepEqual(errors, [], "no uncaught page errors");
  console.log(JSON.stringify({ passed: true, independent_review: true, signed_api: true,
    focus_restored: true,
    per_wallet_grants_preserved: true, row_validation_focus: true, partial_retry: true,
      external_network: false, real_payments: false }));
  await context.close();
} finally { await browser.close(); }


async function resumePayroll(browser, original, plansApi) {
  const handoff = await original.evaluate(async () => {
    const { planServiceClient, planState } = await import("/app-plan-state.js");
    const scope = planState.selectedBusiness, walletId = "ab".repeat(10);
    const client = planServiceClient();
    const invite = await client.command(scope, { type: "member.invite",
      role: "preparer", label: "Example payroll operator", wallets: { [walletId]: [
        "payouts.read", "payouts.prepare", "payroll.read", "payroll.prepare"] } });
    const list = await client.command(scope, { type: "operations.snapshot",
      collection: "batches", walletId });
    const batch = list.records.find((r) => r.kind === "payroll" && r.status === "partial");
    return { scope, walletId, batchId: batch.id, inviteId: invite.invitation.id,
      token: invite.token };
  });
  const device = await browser.newContext();
  try {
    const page = await device.newPage();
    await overviewFixture(device, page);
    await device.route("**/api/**", plansApi);
    const result = await page.evaluate(async ({ scope, walletId, batchId, inviteId, token }) => {
      const { BusinessClient } = await import("/business-client.js");
      const { newBusinessIdentity } = await import("/business-auth.js");
      const client = new BusinessClient({ origin: location.origin,
        identity: await newBusinessIdentity() });
      await client.command(scope, { type: "member.accept", inviteId, token });
      const { batch } = await client.command(scope, { type: "batch.get", id: batchId, walletId });
      const retryId = crypto.randomUUID().replaceAll("-", "");
      const command = { type: "batch.retry", id: batchId, walletId, retryId };
      const first = await client.command(scope, command), repeat = await client.command(scope,
        command);
      return { state: batch.rows.map((row) => row.status), count: first.batch.rows.length,
        original: first.batch.rows[0].originalItemId, failed: batch.rows[2].id,
        same: first.batch.id === repeat.batch.id };
    }, handoff);
    assert.deepEqual(result.state, ["settled", "settled", "failed-final"]);
    assert.equal(result.count, 1);
    assert.equal(result.original, result.failed);
    assert.ok(result.same);
  } finally { await device.close(); }
}
