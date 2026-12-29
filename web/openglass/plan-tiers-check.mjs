// Plans page, the single Plans entry and the Pro notices, on a synthetic wallet.
// No plan service, billing or wallet request is made; Pro state is set in page memory only
// to exercise each presentation state.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture } from "../../solspike/harness/overview-redesign-fixture.mjs";
process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("plan-tiers"), browser = await launchTestBrowser();
const checks = [], errors = [], api = [];
const check = (condition, label) => { assert.ok(condition, label); checks.push(label); };
const DAY = 86_400_000;
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) api.push(new URL(request.url()).pathname + " " + (request.postData() || ""));
  });
  await overviewFixture(context, page);
  const setPlan = (plan, tab) => page.evaluate(async ([plan, tab]) => {
    document.documentElement.dataset.walletPlans = "1";
    const { state, ui } = await import("/app-state.js");
    const { planState } = await import("/app-plan-state.js");
    if (plan) planState.walletPlans[state.g.id] = plan; else delete planState.walletPlans[state.g.id];
    if (tab) ui.tab = tab;
    (await import("/app-loop.js")).draw();
  }, [plan, tab]);

  await setPlan(null, "overview");
  check(await page.locator('details[aria-label="Business"], details[aria-label="Enterprise"]').count() === 0,
    "Individual sidebar lists no locked Business or Enterprise tools");
  check(await page.locator("#side-nav [data-plan-locked]").count() === 0, "No locked sidebar rows");
  await page.locator("#tab-settings").click();
  await page.locator("#side-settings-sub #tab-feature-plans").click();
  const plans = page.locator("#panel-feature-plans");
  await plans.getByRole("heading", { name: "Plans", level: 1 }).waitFor();
  check(await plans.locator(".plan-card").count() === 3, "Three plans are shown");
  check(await plans.locator('[data-plan-tier="individual"] .plan-chip-current').isVisible(),
    "Individual is marked as the current plan");
  check(await plans.getByText(/Annual|Save 20%/).count() === 0, "Only available billing terms are offered");
  const upgrade = plans.getByRole("button", { name: "Upgrade to Pro", exact: true });
  check(await upgrade.isDisabled(), "Pro cannot be bought while checkout is unavailable");
  check(await plans.getByText(/private SOL billing/i).isVisible(),
    "The reason Pro cannot be bought is stated");
  check(await plans.locator('[data-plan-tier="enterprise"] button').count() === 0,
    "Enterprise has no action that changes anything");
  check(await plans.getByText("Set up with our sales team. Example workspace uses local preview data only.", { exact: false })
    .isVisible(), "Enterprise is offered through sales");
  check((await plans.getByRole("link", { name: "Contact sales", exact: true }).getAttribute("href"))
    .startsWith("mailto:contact@zigs.app"), "Enterprise links to the sales contact");
  check(await plans.getByText("Every payment still requires your wallet's approval rule.").isVisible(), "Paid plans preserve wallet approval rules");

  for (const theme of ["dark", "light"]) for (const [width, height] of [[1440, 1000], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, theme);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      `Plans has no sideways scroll at ${width}px ${theme}`);
    await page.screenshot({ path: resolve(output, `plans-${theme}-${width}.png`), fullPage: true });
  }
  await plans.getByText("If Pro ends", { exact: true }).click();
  const measure = () => plans.evaluate(root => ({
    sizes: [".plan-chip-current", ".plan-disclosure summary", ".plan-list"].map(selector =>
      parseFloat(getComputedStyle(root.querySelector(selector)).fontSize)),
    fits: document.documentElement.scrollWidth <= innerWidth + 1
      && [...root.querySelectorAll(".plan-card")].every(card => card.scrollWidth <= card.clientWidth + 1),
  }));
  const normal = await measure();
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  const enlarged = await measure();
  check(enlarged.sizes.every((size, i) => size >= normal.sizes[i] * 1.9), "Plan and lapse labels scale with text");
  check(enlarged.fits, "Plan access details fit at 320px with doubled text");
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await page.setViewportSize({ width: 1440, height: 1000 });

  await setPlan(null, "manual-batch");
  const batch = page.locator("#panel-manual-batch");
  check(await batch.locator('[data-pro-notice="batch.create"]').isVisible(), "Individual sees the Pro notice for batches");
  check(await batch.getByRole("button", { name: "Prepare manual batch" }).count() === 0,
    "Individual cannot start a new batch");
  check(await page.evaluate(async () => {
    const { ui } = await import("/app-state.js");
    (await import("/app-send.js")).openSend({ manualBatch: true, sendFor: null });
    return ui.send !== true || ui.manualBatch !== true;
  }), "Starting a batch directly is refused without Pro");
  await page.screenshot({ path: resolve(output, "batch-individual.png"), fullPage: true });

  const now = Date.now();
  await setPlan({ kind: "individual", pro: { status: "active", periodEnd: now + 20 * DAY } }, "manual-batch");
  check(await batch.getByRole("button", { name: "Prepare manual batch" }).isVisible(), "Active Pro can prepare a batch");
  await batch.getByRole("button", { name: "Prepare manual batch" }).press("Enter", { timeout: 5000 });
  const manual = page.getByRole("dialog").filter({ has: page.locator(".pay-recipient-field") });
  await manual.waitFor({ timeout: 5000 });
  check(await manual.getByRole("button", { name: /^Paste address/ }).count() > 0
    && !await manual.getByRole("button", { name: /^Open address book/ }).count(),
  "Manual batches keep Paste without a dead Address book navigation button");
  await page.keyboard.press("Escape");
  await manual.waitFor({ state: "hidden" });
  await setPlan({ kind: "individual", pro: { status: "active", periodEnd: now + 20 * DAY } }, "feature-plans");
  check(await plans.locator('[data-plan-tier="pro"] .plan-chip-current').isVisible(), "Active Pro is the current plan");
  check(await plans.getByText(/^Pro is active\. Paid period ends .*UTC\. No automatic charges/).isVisible(),
    "Active Pro shows its prepaid period");
  check(await plans.getByRole("button", { name: /Upgrade to Pro|Renew Pro/ }).count() === 0, "Active Pro shows no purchase action");
  await page.screenshot({ path: resolve(output, "plans-pro-active.png"), fullPage: true });

  await setPlan({ kind: "individual", pro: { status: "active", periodEnd: now + 20 * DAY } }, "settings");
  const current = page.getByRole("region", { name: "Plan", exact: true });
  await current.getByText("Pro", { exact: true }).waitFor();
  const sales = current.getByRole("button", { name: "Contact sales", exact: true });
  const businessPrice = current.getByRole("row", { name: /^Price/ }).getByRole("cell").last();
  check(await sales.isVisible() && await businessPrice.innerText() === "Contact sales"
    && !/Upgrade to Business/.test(await current.innerText()),
    "Business access is sales-only while Pro is active");
  await sales.press("Enter");
  const overview = page.getByRole("dialog", { name: "Zigs Business" });
  await overview.getByRole("link", { name: "Contact sales" }).waitFor();
  check(await overview.locator("header").getByText(/Contact sales to set up Business/).isVisible(),
    "The Business header describes the sales prerequisite before the feature list");
  await page.keyboard.press("Escape");
  await overview.waitFor({ state: "hidden" });
  await current.getByRole("button", { name: "See plans" }).press("Enter");
  await plans.locator('[data-plan-tier="pro"] .plan-chip-current').waitFor();
  await setPlan({ kind: "individual", pro: { status: "cancelled", periodEnd: now + 3 * DAY } }, "feature-plans");
  check(await plans.getByText(/It will not renew\./).isVisible(), "Cancelled Pro states it will not renew");
  check(await plans.locator('[data-plan-tier="pro"] .plan-chip-current').isVisible(), "Cancelled Pro stays active to period end");

  await setPlan({ kind: "individual", pro: { status: "active", periodEnd: now - DAY } }, "feature-plans");
  check(await plans.getByText(/^Pro ended /).isVisible(), "Expired Pro states when it ended");
  check(await plans.locator('[data-plan-tier="individual"] .plan-chip-current').isVisible(), "Expired Pro returns to Individual");
  await plans.locator('details[data-disclosure-key="pro-lapse"] > summary').click();
  check(await plans.getByText("Your messaging account, its funds and its message history.").isVisible(),
    "Lapse terms keep the messaging account");
  await page.screenshot({ path: resolve(output, "plans-pro-expired.png"), fullPage: true });
  await setPlan({ kind: "individual", pro: { status: "active", periodEnd: now - DAY } }, "manual-batch");
  check(await batch.getByText("Pro has ended for this wallet.", { exact: false }).isVisible(), "Expired Pro pauses new batches");

  await setPlan({ kind: "individual", pro: { status: "paid", periodEnd: now + DAY } }, "manual-batch");
  check(await batch.getByRole("button", { name: "Prepare manual batch" }).count() === 0, "An unclear Pro record grants nothing");

  // The messaging account follows any wallet in this browser, even with no wallet open.
  check(await page.evaluate(async (periodEnd) => {
    const { state } = await import("/app-state.js");
    const { planState } = await import("/app-plan-state.js");
    const { deviceProToolAllowed } = await import("/app-plans-view.js");
    const other = state.groups.find((wallet) => wallet.id !== state.g.id);
    delete planState.walletPlans[state.g.id];
    const before = deviceProToolAllowed("messages.onchain");
    planState.walletPlans[other.id] = { kind: "individual", pro: { status: "active", periodEnd } };
    const after = deviceProToolAllowed("messages.onchain");
    delete planState.walletPlans[other.id];
    return before === false && after === true;
  }, now + 20 * DAY), "On-chain messages follow a Pro wallet held in this browser");

  await setPlan(null, "settings");
  const tor = page.getByRole("link", { name: "Open Tor wallet", exact: true });
  check(await page.locator('[data-pro-notice="connection.tor"]').first().isVisible()
    && await tor.count() === 0, "Individual sees the Pro notice in place of the Tor wallet link");
  await page.screenshot({ path: resolve(output, "settings-tor-individual.png") });
  await setPlan({ kind: "individual", pro: { status: "active", periodEnd: now + 20 * DAY } }, "settings");
  check(await tor.first().isVisible() && await page.locator('[data-pro-notice="connection.tor"]').count() === 0,
    "Pro wallets are offered the Tor wallet link");
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const privacy = page.locator('[data-key="network-privacy-settings"]').first();
  await privacy.press("Enter");
  const panel = page.locator("#network-privacy-panel");
  await panel.waitFor();
  check(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1
    && /Standard connection.*Payment visibility.*Website host.*Gateway.*Wallet services/s.test(node.innerText)),
  "At double text, Settings separates the current connection, payment visibility and Tor observers");
  await panel.getByRole("button", { name: "Close Privacy & Network" }).press("Enter");
  await panel.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.dataset.key === "network-privacy-settings");
  await page.evaluate(() => { document.documentElement.style.removeProperty("font-size"); });
  await page.evaluate(async () => {
    const demo = await import("/network-privacy-popup.js");
    demo.installPrivacyPopup({ showStatus: false });
    (await import("/app-loop.js")).draw();
  });
  const demo = page.locator('[data-key="tor-demo"]').first();
  await demo.locator("xpath=ancestor::details/summary").click();
  await demo.press("Enter");
  const popup = page.locator("#privacy-demo-popup");
  await popup.waitFor();
  check(await popup.evaluate(node => {
    node.scrollTop = node.scrollHeight;
    const badge = node.querySelector(".pp-preview-label").getBoundingClientRect();
    return badge.top >= node.getBoundingClientRect().top && badge.bottom <= innerHeight;
  }), "The optional preview stays labelled even at the bottom of a short screen");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.dataset.key === "tor-demo");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await setPlan(null, "send");
  const many = page.locator('[data-key="send-batch-yes"]');
  if (await many.count()) {
    check(await many.isDisabled(), "Regular Send does not offer several recipients without Pro");
    await setPlan({ kind: "individual", pro: { status: "active", periodEnd: now + 20 * DAY } }, "send");
    check(await many.isEnabled(), "Regular Send offers several recipients with Pro");
  }

  await setPlan(null, "chats");
  await page.locator("#messages-tab-zcash").click();
  const messages = page.locator("#panel-messages");
  await messages.locator(".transport-zcash, [data-pro-notice]").first().waitFor().catch(() => {});
  check(await messages.locator('[data-pro-notice="messages.onchain"]').first().isVisible(),
    "Individual sees the Pro notice for on-chain messages");
  check(await messages.getByRole("button", { name: "Restore an existing messaging account" }).isVisible(),
    "An existing messaging account can still be restored without Pro");
  check(await messages.getByRole("button", { name: /Create/ }).count() === 0, "No new messaging account is offered without Pro");
  await page.screenshot({ path: resolve(output, "messages-onchain-individual.png"), fullPage: true });
  await page.locator("#messages-tab-relay").click();
  await messages.locator(".transport-relay").first().waitFor().catch(() => {});
  check(await messages.locator("[data-pro-notice]").count() === 0, "Chat carries no plan notice");

  await page.evaluate(async () => {
    delete document.documentElement.dataset.walletPlans;
    (await import("/app-state.js")).ui.tab = "manual-batch"; (await import("/app-loop.js")).draw();
  });
  check(await batch.getByRole("button", { name: "Prepare manual batch" }).isVisible(), "With plans switched off nothing is held back");
  check(api.every((entry) => entry.startsWith("/api/plans/commands ") && entry.includes('"pro.status"')),
    "Only Pro status was read; no invoice, billing or business request was made");
  check(errors.length === 0, "No browser exceptions: " + errors.join(", "));
  console.log(`plan tiers: ${checks.length} checks passed`);
} finally { await browser.close(); }
