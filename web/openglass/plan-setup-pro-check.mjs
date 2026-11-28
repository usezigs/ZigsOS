// "Add Pro" at wallet setup, against disposable local plan responses on synthetic data.
// No wallet is created or funded: the check stops at the review step, then uses the
// fixture wallet to stand in for the wallet that setup would have created.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview }
  from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("plan-setup-pro"), browser = await launchTestBrowser();
const checks = [], errors = [], calls = [];
const check = (condition, label) => { assert.ok(condition, label); checks.push(label); };
const button = (view, name) => view.getByRole("button", { name, exact: true });
const service = { billingReady: true };

function answer(command) {
  const now = Date.now();
  const status = { pro: null, priceLamports: "200000000", serverTime: now,
    billingReady: service.billingReady, automaticDebits: false };
  if (command.type === "pro.status") return status;
  if (command.type === "pro.invoice") {
    return { ...status, invoice: { id: "c".repeat(32), kind: "wallet-pro", status: "pending",
      amountLamports: "200000000", network: "devnet", route: "zolana-private", createdAt: now,
      expiresAt: now + 30 * 60_000, binding: {}, receiver: "Example private destination" } };
  }
  throw new Error("Unexpected plan command " + command.type);
}
const mock = (context) => context.route(OVERVIEW_ORIGIN + "/api/**", (route) => {
  const url = new URL(route.request().url());
  if (url.pathname === "/api/plans/campaign") {
    return route.fulfill({ json: { available: true, claimed: 12, reserved: 0,
      billingReady: service.billingReady } });
  }
  const command = JSON.parse(route.request().postData());
  calls.push(command.type);
  return route.fulfill({ json: answer(command) });
});
const emptyBrowser = (page) => page.evaluate(async () => {
  const { state, ui } = await import("/app-state.js");
  (await import("/app-engine.js")).setZ({});
  (await import("/app-groups.js")).setDb({});
  Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
  ui.tab = "overview";
  document.documentElement.dataset.walletPlans = "1";
  (await import("/app-loop.js")).draw();
});
async function openPicker(context) {
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.push(error.message));
  await overviewFixture(context, page, { messaging: true });
  await mock(context);
  await emptyBrowser(page);
  await button(page, "Create a wallet").press("Enter");
  await button(page, "Just Me").press("Enter");
  const picker = page.getByRole("dialog", { name: "Choose your wallet plan", exact: true });
  await picker.getByText("Free during the launch offer", { exact: true }).waitFor();
  await settleOverview(page);
  return { page, picker, addPro: picker.getByRole("checkbox", { name: /Add Pro/ }) };
}

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 },
    reducedMotion: "reduce" });
  const { page, picker, addPro } = await openPicker(context);
  check(await addPro.isEnabled() && !await addPro.isChecked(), "Add Pro is offered and off by default");
  check(await picker.getByText("0.2 SOL per wallet / month").isVisible(), "Setup states the Pro price");
  check(await picker.getByText(/If you do not pay, the wallet stays Individual/).isVisible(),
    "Setup states that Pro is optional and paid after the wallet exists");
  await addPro.check();
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, "setup-add-pro.png") });
  await button(picker, "Use this plan").press("Enter");
  await button(page, "Use this arrangement").press("Enter");
  await page.locator("#my-name").fill("Example device");
  await button(page, "Skip for now").press("Enter");
  await button(page, "Continue without protection").press("Enter");
  const review = page.locator(".intent-review");
  await review.waitFor();
  await settleOverview(page);
  check(/Pro\s+0\.2 SOL \/ month · invoice after setup/.test(await review.innerText()),
    "Review repeats the Pro choice and when it is invoiced");
  await page.screenshot({ path: resolve(output, "setup-review-pro.png") });
  check(calls.every((type) => type === "pro.status"), "Choosing Add Pro requests no invoice during setup");

  await page.reload();
  await overviewFixture(context, page, { messaging: true });
  await mock(context);
  calls.length = 0;
  const handoff = (other) => page.evaluate(async (other) => {
    document.documentElement.dataset.walletPlans = "1";
    const { state } = await import("/app-state.js");
    const { planState } = await import("/app-plan-state.js");
    const walletId = other || state.gid;
    planState.proAfterSetup = walletId;
    await (await import("/app-plans-view.js")).openProAfterSetup(walletId);
    return { invoice: planState.invoice?.walletId || "", walletId: state.gid };
  }, other);
  const elsewhere = await handoff("0".repeat(20));
  check(!elsewhere.invoice && !calls.includes("pro.invoice"),
    "No invoice opens when another wallet is the open one");
  const opened = await handoff("");
  check(opened.invoice === opened.walletId, "The invoice is for the wallet setup created");
  await page.locator('[data-key="pro-checkout"]').waitFor();
  check(await page.locator("#pro-checkout .plan-payment-amount").innerText() === "0.2 SOL",
    "After setup the Plans page shows the 0.2 SOL Pro invoice");
  check(calls.filter((type) => type === "pro.invoice").length === 1, "One invoice is requested");
  await page.waitForTimeout(300);
  await page.screenshot({ path: resolve(output, "setup-pro-invoice.png"), fullPage: true });
  await context.close();

  service.billingReady = false;
  const unready = await browser.newContext({ viewport: { width: 390, height: 844 },
    reducedMotion: "reduce" });
  const blocked = await openPicker(unready);
  check(await blocked.addPro.isDisabled(), "Add Pro is disabled where billing is not configured");
  check(await blocked.picker.getByText("Pro cannot be bought here yet. You can add it later from Plans.")
    .isVisible(), "The disabled choice says why");
  check(await blocked.picker.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    "The picker has no horizontal overflow at phone width");
  await blocked.page.screenshot({ path: resolve(output, "setup-add-pro-unavailable.png") });
  await unready.close();
  check(errors.length === 0, "No browser exceptions: " + errors.join(", "));
  console.log(`plan setup pro: ${checks.length} checks passed`);
} finally { await browser.close(); }
