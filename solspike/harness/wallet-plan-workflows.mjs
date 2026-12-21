import assert from "node:assert/strict";
import { overviewFixture } from "./overview-redesign-fixture.mjs";

export async function protectFixture(page) {
  await page.evaluate(async () => {
    document.documentElement.dataset.walletPlans = "1";
    document.documentElement.dataset.theme = "dark";
    const fake = { create: async () => ({ rawId: new Uint8Array(16).fill(1),
      getClientExtensionResults: () => ({ prf: { enabled: true } }) }),
      get: async () => ({ getClientExtensionResults: () => ({ prf: { results: {
        first: new Uint8Array(32).fill(7) } } }) }) };
    Object.defineProperty(navigator, "credentials", { configurable: true, value: fake });
    await (await import("/app-keystore.js")).lockWithPasskey();
    document.getElementById("banner").hidden = true;
    (await import("/app-loop.js")).draw();
  });
}

const button = (p, name) => p.getByRole("button", { name, exact: true });
const field = (p, name) => p.getByLabel(name, { exact: true });
const address = "u1" + "q".repeat(70);
async function open(p, tab) {
  await p.evaluate(async (tab) => {
    (await import("/app-plan-navigation.js")).openBusinessTab(tab);
  }, tab);
  await p.locator("#panel-" + tab).waitFor();
}
async function inviteReviewer(p, other) {
  await open(p, "team");
  await button(p, "Invite member").click();
  await field(p, "Member label").fill("Example reviewer");
  await field(p, "Role").selectOption("approver");
  await field(p, "Everyday wallet").check();
  for (const duty of ["View balances and pending approvals", "View trusted recipients",
    "Approve recipient changes", "View expense claims", "Review expense claims"]) {
    await field(p, duty).check();
  }
  await button(p, "Create invitation link").click();
  await p.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true,
    value: { writeText: (value) => { globalThis.fixtureInvitation = value; } } }));
  await button(p, "Copy invitation link").click();
  const fragment = await p.evaluate(() => new URL(globalThis.fixtureInvitation).hash);
  await other.evaluate(async (fragment) => {
    history.replaceState(null, "", fragment);
    (await import("/app-business-invite.js")).routeBusinessInvite();
  }, fragment);
  await button(other, "Accept invitation for this protected browser").click();
  await button(other, "Open assigned treasury").click();
  await other.getByRole("heading", { name: "Available balances" }).waitFor();
}
async function reviewDestination(p, other) {
  await open(p, "business-recipients");
  await button(p, "Add recipient").click();
  await field(p, "Recipient label").fill("Example supplier");
  await field(p, "Asset").selectOption("SOL");
  await field(p, "Payment route").locator('option[value="sol-private"]').waitFor({
    state: "attached" });
  assert.deepEqual(await field(p, "Payment route").locator("option").allTextContents(),
    ["Private Solana", "Public Solana"]);
  await field(p, "Asset").selectOption("ZEC");
  await field(p, "Full destination").fill(address);
  await button(p, "Submit destination for review").click();
  await p.getByText("Waiting for another reviewer.", { exact: true }).waitFor();
  await open(other, "business-recipients");
  await button(other, "Approve shown destination").click();
  await other.getByText("approved", { exact: true }).waitFor();
}
async function reviewExpense(p, other, capture) {
  await open(p, "expenses");
  await button(p, "New claim").click();
  await field(p, "Description").fill("Example travel receipt");
  await field(p, "Full destination").fill(address);
  await field(p, "Claim amount").fill("0.015");
  await p.locator('input[type="file"]').setInputFiles({ name: "receipt.pdf",
    mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic receipt") });
  await button(p, "Submit claim for review").click();
  await p.getByText("Waiting for another reviewer.", { exact: true }).waitFor();
  await open(other, "expenses");
  await button(other, "Inspect receipt").click();
  await button(other, "Download selected receipt").waitFor();
  await capture("expense-receipt-review.png", other);
  const receipt = other.waitForEvent("download");
  await button(other, "Download selected receipt").click();
  assert.match((await receipt).suggestedFilename(), /^receipt-[a-f0-9]{12}\.pdf$/);
  await button(other, "Approve claim").click();
  await other.getByText("approved", { exact: true }).waitFor();
  await button(p, "Refresh").click();
  await button(p, "Open wallet reimbursement").click();
  await p.getByRole("heading", { name: "Expense reimbursement", exact: true }).waitFor();
}
async function scheduleAndExport(p, capture) {
  await button(p, "Back to batches").click();
  await button(p, "Prepare batch").click();
  await field(p, "Batch name").fill("Example recurring batch");
  const row = p.getByRole("group", { name: "Recipient 1", exact: true });
  await field(row, "Label").fill("Example supplier");
  await field(row, "Full destination").fill(address);
  await field(row, "Amount").fill("0.01");
  await button(p, "Save reusable batch").click();
  await button(p, "Back to batches").click();
  await button(p, "Schedules").click();
  const start = new Date(Date.now() + 172800000).toISOString().slice(0, 16);
  await p.getByLabel(/^First review time \(.+\)$/).fill(start);
  await button(p, "Create review schedule").click();
  await button(p, "Pause").click();
  await button(p, "Resume").click();
  await button(p, "Pause").waitFor();
  await capture("schedule-active.png");
  await open(p, "accounting");
  const today = new Date().toISOString().slice(0, 10);
  await field(p, "From").fill(today);
  await field(p, "To").fill(today);
  await button(p, "Preview export").click();
  await button(p, "Download reviewed CSV").waitFor();
  await capture("accounting-preview.png");
  const download = p.waitForEvent("download");
  await button(p, "Download reviewed CSV").click();
  const name = new RegExp(`^records-${today}-${today}-[a-f0-9]{12}[.]csv$`);
  assert.match((await download).suggestedFilename(), name);
  await p.locator(".business-content[inert]").waitFor({ state: "detached" });
  await button(p, "Categories and references").click();
  await p.locator('[data-key="business-pane-annotations"]').waitFor();
  await p.getByRole("button", { name: /^Annotate item / }).first().click();
  await field(p, "Category").fill("Travel");
  await button(p, "Save annotation").click();
}
export async function businessWorkflows(p, browser, plansApi, capture) {
  const device = await browser.newContext();
  try {
    const other = await device.newPage();
    other.setDefaultTimeout(6500); p.setDefaultTimeout(6500);
    await overviewFixture(device, other);
    await device.route("**/api/**", plansApi);
    await protectFixture(other);
    await inviteReviewer(p, other);
    await reviewDestination(p, other);
    await reviewExpense(p, other, capture);
    await scheduleAndExport(p, capture);
    await open(p, "treasury");
    await button(p, "Refresh").click();
    await button(p, "Open pay run").first().click();
    await p.getByRole("heading", { name: "Example payroll batch", exact: true }).waitFor();
    await open(p, "team");
    await button(p, "Recovery").click();
    await button(p, "Back up Business access").click();
    await p.getByRole("heading", { name: "Back up Business access" }).waitFor();
    await p.keyboard.press("Escape");
    await button(p, "Billing").click();
    await p.getByRole("heading", { name: "Business billing", exact: true }).waitFor();
    assert.equal(await button(p, "Review monthly Business payment").count(), 0);
    assert.equal(await p.locator(".plan-invoice-review").count(), 0);
    await button(p, "Contact sales").click();
    await p.getByRole("dialog").getByRole("link", { name: "Contact sales" }).waitFor();
    await capture("business-billing-sales.png");
    await p.keyboard.press("Escape");
    await button(p, "Members").click();
  } finally { await device.close(); }
}

export async function sharedWorkflows(p, capture) {
  p.setDefaultTimeout(6500);
  // Restore the batch route first as Individual, then with a synthetic active Pro plan.
  await p.evaluate(async () => {
    (await import("/app-state.js")).ui.tab = "manual-batch";
    (await import("/app-loop.js")).draw();
  });
  await p.locator('#panel-manual-batch [data-pro-notice="batch.create"]').waitFor();
  assert.equal(await button(p, "Prepare manual batch").count(), 0);
  await p.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { planState } = await import("/app-plan-state.js");
    planState.walletPlans[state.g.id] = { kind: "individual",
      pro: { status: "active", periodEnd: Date.now() + 86400000 } };
    (await import("/app-loop.js")).draw();
  });
  await p.getByRole("combobox", { name: "Audience", exact: true }).selectOption("provider");
  await button(p, "Prepare manual batch").click();
  await button(p, "Add recipient").click();
  await p.getByLabel(/Recipient address.* 2$/).waitFor();
  await capture("manual-batch.png");
  await button(p, "Cancel").click();
  await p.evaluate(async () => {
    const { state } = await import("/app-state.js");
    delete (await import("/app-plan-state.js")).planState.walletPlans[state.g.id];
    (await import("/app-state.js")).ui.tab = "requests";
    (await import("/app-loop.js")).draw();
  });
  await p.locator("#panel-requests").waitFor();
  await field(p, "Amount in ZEC").fill("0.025");
  await p.getByLabel("I reviewed the fields visible before sharing").check();
  await field(p, "Amount in ZEC").fill("0.03");
  await p.waitForFunction(() => !document.querySelector("#panel-requests input:checked"));
  assert.ok(await button(p, "Create request link and QR").isDisabled());
  await p.evaluate(async () => {
    const { encodePaymentRequest } = await import("/payment-request-model.js");
    const id = "12".repeat(16);
    const link = encodePaymentRequest({ id, version: 1, network: "mainnet", asset: "ZEC",
      route: "zec-shielded", address: "u1" + "q".repeat(70), amountAtomic: "2500000",
      memo: "Zigs request " + id });
    history.replaceState(null, "", "#request/" + link);
    (await import("/app-shared-wallet-tools.js")).routePaymentRequest();
  });
  await p.getByRole("heading", { name: "Received payment request" }).waitFor();
  assert.ok(await button(p, "Review request in Send").isDisabled());
  await capture("request-review.png");
  await p.locator("#tab-overview").click();
}
