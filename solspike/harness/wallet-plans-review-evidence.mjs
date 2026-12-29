// Supplemental interaction evidence requested by the fresh finish reviewer.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { WALLET_PERMISSIONS } from "../../web/wallet-plan-model.js";
import { settleOverview } from "./overview-redesign-fixture.mjs";

import { checkInvoiceWindow } from "./wallet-plan-windows.mjs";

const evidenceSizes = [["dark", 1440], ["dark", 390], ["light", 320]];
const scrollPanel = (page, selector, end) => page.evaluate(({ selector, end }) => {
    const root = document.querySelector(selector), scrollers = [root, ...root.querySelectorAll("*")]
      .filter((element) => element.scrollHeight > element.clientHeight + 2 &&
        /auto|scroll/.test(getComputedStyle(element).overflowY));
    for (const element of scrollers) element.scrollTop = end ? element.scrollHeight : 0;
    return scrollers.map((element) => ({ top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight }));
  }, { selector, end });

function evidenceViews(page, output) {
  const shot = async (name, { viewport = false, focus = false } = {}) => {
    await page.evaluate((keep) => {
      if (!keep) document.activeElement?.blur();
      window.scrollTo(0, 0);
    }, focus);
    await settleOverview(page);
    await page.screenshot({ path: resolve(output, name + ".png"), fullPage: !viewport,
      animations: "disabled" });
  };
  const size = async (theme, width) => {
    await page.setViewportSize({ width, height: 1080 });
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  };
  return { shot, size };
}

export async function walletPlansReviewEvidence({ page, context, stores, output, walletId }) {
  const { shot, size } = evidenceViews(page, output);
  const scope = [...stores.keys()].find((key) => key !== "campaign"), storage = stores.get(scope);
  const business = await storage.get("business");
  const members = await storage.list({ prefix: "member:" });
  const admin = [...members.values()].find((member) => member.role === "admin");
  const secondWallet = "ac".repeat(10), memberId = "21".repeat(32);
  business.wallets[secondWallet] = { id: secondWallet, label: "Travel wallet", status: "attached",
    plan: { kind: "business", businessId: scope, revision: 1 } };
  admin.wallets[secondWallet] = [...WALLET_PERMISSIONS.admin];
  await storage.put("business", business); await storage.put("member:" + admin.id, admin);
  const originalGrants = { [walletId]: ["treasury.read", "exports.read"],
    [secondWallet]: ["treasury.read"] };
  await storage.put("member:" + memberId, { id: memberId, label: "Example bookkeeper",
    businessId: scope,
    status: "accepted", role: "bookkeeper", wallets: originalGrants, revision: 1 });
  await page.evaluate(async (id) => {
    await (await import("/app-plan-state.js")).refreshBusiness(id);
    (await import("/app-plan-navigation.js")).openBusinessTab("team");
    await (await import("/app-business-workspace.js")).loadBusinessWorkspace();
  }, scope);
  const memberRow = () => page.locator(".business-record").filter({
    hasText: "Example bookkeeper" });
  await memberRow().getByRole("button", { name: "Review duties", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.dataset.key ===
    "business-member-editor");
  const walletA = page.locator(`[data-wallet-duties="${walletId}"]`),
    walletB = page.locator(`[data-wallet-duties="${secondWallet}"]`);
  assert.equal(await walletA.locator("input:checked").count(), 2);
  assert.equal(await walletB.locator("input:checked").count(), 1);
  assert.equal(await walletA.getByLabel("Prepare private payroll", { exact: false }).isDisabled(),
    true);
  for (const [theme, width] of evidenceSizes) {
    await size(theme, width);
    await shot(`permission-edit-${theme}-${width}`); }
  await page.getByRole("button", { name: "Save reviewed wallet duties", exact: true }).click();
  await page.getByRole("heading", { name: "Invite a team member", exact: true }).waitFor();
  await page.getByText("Saving and checking current permissions…", { exact: true }).waitFor({
    state: "hidden" });
  assert.deepEqual((await storage.get("member:" + memberId)).wallets, originalGrants,
    "unchanged edit preserves different per-wallet grants");
  await page.getByRole("button", { name: "Members", exact: true }).click();
  await memberRow().getByRole("button", { name: "Review duties", exact: true }).click();
  await page.getByRole("heading", { name: "Review duties for Example bookkeeper",
    exact: true }).waitFor();
  await page.getByLabel("Role", { exact: true }).selectOption("preparer");
  await page.waitForFunction((id) =>
    !document.querySelector(`[data-wallet-duties="${id}"] input[disabled]:checked`), walletId);
  assert.equal(await walletA.getByLabel("Prepare private payroll", { exact: true }).isEnabled(),
    true);
  assert.equal(await walletA.getByLabel("Export accounting records", { exact: false }).isDisabled(),
    true);
  const changes = page.getByRole("region", { name: "Wallet duty changes" });
  assert.match(await changes.innerText(), /Remove · Export accounting records/);
  assert.doesNotMatch(await changes.innerText(), /Travel wallet/);
  await shot("permission-role-switch-light-320");

  await checkForms({ page, context, size, shot, output });

  // Existing session with a restricted role cannot open payroll; navigation announces locks.
  admin.role = "bookkeeper"; admin.wallets = { [walletId]: ["treasury.read", "exports.read"] };
  await storage.put("member:" + admin.id, admin);
  await page.evaluate(async (id) => {
    await (await import("/app-plan-state.js")).refreshBusiness(id);
    (await import("/app-plan-navigation.js")).openBusinessTab("payroll"); }, scope);
  await page.getByRole("heading", { name: "Permission required", exact: true }).waitFor();
  for (const [theme, width] of evidenceSizes.slice(1)) {
    await size(theme, width);
    await shot(`permission-required-${theme}-${width}`);
  }
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await shot("mobile-navigation-light-320", { viewport: true });
  await page.evaluate(() => {
    for (const node of document.querySelectorAll(".side,.side *")) {
      if (node.scrollHeight > node.clientHeight + 2) node.scrollTop = node.scrollHeight;
    }
  });
  await shot("mobile-navigation-light-320-bottom", { viewport: true });
  await page.getByRole("button", { name: "Menu", exact: true }).click();

  // Capture the sales dialog at its maximum scroll offset in each theme.
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    state.g = { id: "bc".repeat(10), name: "Example Individual wallet", n: 3, t: 2,
      network: "testnet" };
    state.gid = state.g.id; ui.tab = "overview";
    (await import("/app-plans-view.js")).openEnterpriseOverview();
  });
  await page.getByRole("dialog", { name: "Zigs Business",
    exact: true }).waitFor();
  for (const [theme, width] of [["dark", 1440], ["dark", 390], ["light", 320]]) {
    await size(theme, width);
    const ranges = await scrollPanel(page, ".enterprise-overview-dialog", true);
    assert.ok(ranges.every((range) => Math.abs(range.top - range.max) < 2));
    await shot(`sales-max-scroll-${theme}-${width}`, { viewport: true });
  }
}

async function checkForms({ page, context, size, shot, output }) {
  // Field-linked failures on a middle and final row retain all entered values.
  await page.evaluate(async () => {
    (await import("/app-plan-navigation.js")).openBusinessTab("payouts"); });
  const csv = "label,asset,route,address,amount,recipientId\n" + [1, 2,
    3].map((n) =>
      `Example validation ${n},ZEC,zec-shielded,u1${String(n).repeat(70)},0.${n},`).join("\n");
  await page.getByRole("button", { name: "Prepare batch", exact: true }).click();
  await page.getByLabel("CSV content (optional)").fill(csv);
  await page.getByRole("button", { name: "Validate CSV into rows", exact: true }).click();
  await page.getByRole("group", { name: "Recipient 2", exact: true }).getByLabel("Full destination",
    { exact: true }).fill("invalid");
  await page.getByRole("group", { name: "Recipient 3", exact: true }).getByLabel("Amount", {
    exact: true }).fill("0");
  await page.getByRole("button", { name: "Save payout draft", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.id === "payout-row-1-address");
  assert.equal(await page.locator("#payout-row-1-address").getAttribute("aria-describedby"),
    "payout-row-error-1");
  assert.equal(await page.locator("#payout-row-2-amount").getAttribute("aria-invalid"), "true");
  assert.equal(await page.locator("#payout-row-0-amount").inputValue(), "0.1");
  for (const [theme, width] of evidenceSizes) {
    await size(theme, width);
    await shot(`validation-${theme}-${width}`, { focus: true });
  }

  // Walk the native setup steps and return to the selected wallet type using the keyboard.
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    Object.assign(state, { g: null, gid: null });
    Object.assign(ui, { create: true, createStep: 0, walletPlanKind: "individual",
      intentEntry: null, peopleChosen: false, planTypeChosen: false, createDraft: {
        ownership: "shared", name: "Example shared wallet", n: 3, t: 2, label: "Device",
          description: "" } });
    (await import("/app-loop.js")).draw();
  });
  for (const theme of ["light", "dark"]) for (const width of [1440, 390, 320]) {
    await size(theme, width); const ranges = await scrollPanel(page, ".setup-plan-window", false);
    assert.ok(ranges.every((range) => Math.abs(range.top - range.max) < 2));
    assert.equal(await page.getByRole("button", { name: "Use this plan",
      exact: true }).isEnabled(), true);
    await shot(`setup-bottom-${theme}-${width}`, { viewport: true });
  }
  const setup = name => page.getByRole("dialog", { name, exact: true });
  const plan = setup("Choose your wallet plan");
  const people = setup("Who will share control?");
  await plan.getByRole("button", { name: "Use this plan", exact: true }).press("Enter");
  await people.getByRole("button", { name: "Back", exact: true }).press("Enter");
  assert.equal(await plan.getByRole("radio", { name: /Personal wallet/ }).isChecked(), true);
  await plan.getByRole("button", { name: "Use this plan", exact: true }).press("Enter");
  await people.getByRole("button", { name: "Choose approval rule", exact: true }).press("Enter");
  await page.getByRole("heading", { name: "How many people must approve?", exact: true }).waitFor();
  await page.locator('[data-key="rule-3-2"]').press("Space");
  await page.getByRole("button", { name: "Use this arrangement", exact: true }).press("Enter");
  await page.getByRole("heading", { name: "Get your devices ready", exact: true }).waitFor();
  await page.locator("#my-name").fill("Example device");
  await page.getByRole("button", { name: "Continue to review", exact: true }).press("Enter");
  await page.waitForFunction(() => document.activeElement?.id === "create-step-3");
  const review = page.locator(".intent-review");
  await page.getByRole("button", { name: "Start wallet setup", exact: true }).waitFor();
  await review.getByText("Free (0.1 SOL waived for launch)", { exact: true }).waitFor();
  for (const theme of ["light", "dark"]) for (const width of [1440, 390, 320]) {
    await size(theme, width); await scrollPanel(page, ".dialog", false);
    assert.ok(await review.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await shot(`individual-final-review-${theme}-${width}`, { viewport: true });
  }
  await checkInvoiceWindow(page, output);
  await page.evaluate(async () => { const { ui } = await import("/app-state.js"); ui.create = false;
  ui.tab = "support"; (await import("/app-loop.js")).draw(); });

  // Pending/failure states use a local delayed 503 response, never a live support service.
  await size("dark", 390);
  const startAnother = page.getByRole("button", { name: "Start another support request",
    exact: true });
  if (await startAnother.count()) await startAnother.click();
  let release, began; const started = new Promise((resolve) => { began = resolve; });
  const handler = async (route) => {
    const command = JSON.parse(route.request().postData() || "{}");
    if (command.type !== "support.send") return route.fallback();
    began(); await new Promise((resolve) => { release = resolve; });
    return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({
      error: { code: "service_unavailable",
        message: "Support could not receive this request. Keep its reference and retry." } }) });
  };
  await context.route("**/api/business/**", handler);
  await page.getByLabel("Message", {
    exact: true }).fill("Example support request for retry validation.");
  await page.getByText("I reviewed the message and selected context", { exact: true }).click();
  await page.getByRole("button", { name: "Send support request", exact: true }).click();
  await started;
  await page.getByText("Saving and checking current permissions…", { exact: true }).waitFor();
  await shot("support-pending-dark-390"); release();
  await page.getByText("Support could not receive this request. Keep its reference and retry.", {
    exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.dataset.key ===
    "business-command-error");
  await shot("support-failed-dark-390", { focus: true });
  await context.unroute("**/api/business/**", handler);
}
