// The real wallet shell, with disposable renderer state and intercepted business commands.
// This never uses user wallet storage or an authenticated/funded provider.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { workspaceGroups } from "../workspace-pages.js";
process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser(), output = browserOutput("integrated"), checks = [], errors = [], commands = [];
const check = (value, label) => { assert.ok(value, label); checks.push(label); };
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce",
  locale: "en-US", timezoneId: "America/New_York" });
const page = await context.newPage(); page.setDefaultTimeout(8000);
page.on("pageerror", error => errors.push(error.message));
async function select(id) {
  const control = page.locator("#tab-" + id);
  const group = control.locator("xpath=ancestor::details[1]");
  if (id === "recovery-files" && !await control.count())
    await page.locator("#tab-settings").click();
  if (await group.count() && await group.getAttribute("open") === null) await group.locator(":scope > summary").click();
  await control.click();
  await page.waitForFunction(id => document.getElementById("tab-" + id)?.getAttribute("aria-current") === "page", id);
  await settleOverview(page);
}
try {
  // This fixture has a synthetic snapshot and no chain engine to poll on focus.
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  await page.evaluate(async () => { document.documentElement.dataset.walletPlans = "1"; (await import("/app-loop.js")).draw(); });
  check(await page.locator(".side").count() === 1, "One live sidebar owns the complete application");
  check(await page.locator("#tab-feature-business-overview, #tab-business-overview").count() === 0,
    "Individual sidebar hides organization tools");
  await page.locator("#tab-settings").click();
  const plans = page.locator("#side-settings-sub #tab-feature-plans");
  await plans.focus();
  await page.evaluate(async () => (await import("/app-loop.js")).draw());
  await settleOverview(page);
  check(await plans.evaluate(button => button === document.activeElement && button.closest(".side-dropdown").classList.contains("is-open")),
    "A wallet redraw keeps the expanded group and its keyboard focus");
  // Exercise restored feature routes without fabricating a subscription or sidebar action.
  async function feature(tab) {
    await page.evaluate(async tab => {
      (await import("/app-state.js")).ui.tab = tab;
      (await import("/app-loop.js")).draw();
    }, tab);
    await page.locator("#panel-" + tab).waitFor();
    await settleOverview(page);
  }
  const catalog = workspaceGroups.slice(1).flatMap(([tier, pages]) => pages.map(descriptor => ({
    ...descriptor, tier, tab: "feature-" + (["business", "enterprise"].includes(descriptor.id) ? descriptor.id + "-overview" : descriptor.id),
  })));
  for (const theme of ["dark", "light"]) for (const width of [320, 390, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 761 ? 844 : 900 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const descriptor of catalog) {
      await feature(descriptor.tab);
      check(await page.locator(".integrated-workspace h1").innerText() === descriptor.label, descriptor.id + ": integrated heading " + width + " " + theme);
      check(await page.locator(".integrated-workspace #workspace-content").innerText().then(text => text.length > 100), descriptor.id + ": complete view " + width + " " + theme);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), descriptor.id + ": no horizontal overflow " + width + " " + theme);
      check(await page.locator(".ws-shell,.ws-side,iframe").count() === 0, descriptor.id + ": no second shell, iframe or external page");
      if (descriptor.action) check(await page.locator(".ws-head").getByRole("button", { name: descriptor.action, exact: true }).getAttribute("aria-disabled") === "true", descriptor.id + ": mutating feature stays gated");
      if (["team", "enterprise"].includes(descriptor.id) && [390, 1440].includes(width)) {
        await page.screenshot({ path: resolve(output, `${descriptor.id}-${theme}-${width}.png`), fullPage: true });
      }
    }
    if (width === 1440) await page.screenshot({ path: resolve(output, "enterprise-" + theme + "-desktop.png"), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await feature("feature-company-cards");
  check(await page.locator(".ent-payment-card").count() === 1, "The illustrated card workbench is inside the live wallet");
  await page.getByRole("button", { name: "Create card", exact: true }).click({ force: true });
  const access = page.getByRole("dialog", { name: "Enterprise access", exact: true });
  check(await access.isVisible(), "Card issuance opens Contact sales before any card operation");
  check(await access.getByRole("link", { name: "Contact sales", exact: true }).getAttribute("href").then(href => href.startsWith("mailto:") && !href.includes("wallet")), "Sales inquiry contains no wallet data");
  await access.getByRole("button", { name: "Explore example flow", exact: true }).click();
  check(await page.getByRole("heading", { name: "Issue a company card", exact: true }).isVisible(), "Explicit exploration opens the existing local issuance flow inline");
  check(await page.locator(".ws-live-notice").innerText().then(text => text.includes("Illustrative records")), "Illustration disclosure remains visible through the flow");
  await feature("feature-team");
  await page.getByRole("button", { name: "Invite member", exact: true }).click({ force: true });
  check(await access.getByRole("link", { name: "Contact sales" }).isVisible(),
    "Business access is arranged through sales");
  check(await page.locator(".plan-invoice-review, .plan-rate").count() === 0,
    "The locked team action cannot open checkout");
  check(await page.getByRole("button", { name: "Activate Business preview", exact: true }).count() === 0, "Live app has no example entitlement activation");
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    history.replaceState(null, "", "?plan=business");
    (await import("/app-loop.js")).draw();
  });
  check(await page.locator(".ws-head").getByRole("button", { name: "Invite member", exact: true }).getAttribute("aria-disabled") === "true", "URL parameters cannot unlock Business");
  await select("overview");
  check(await page.locator(".integrated-workspace").count() === 0, "Wallet Overview keeps its actual balance renderer");
  check(await page.locator("[data-key=overview-send]").isVisible(), "Real Send remains available");
  await select("recovery-files");
  const recoveryNav = page.locator("#tab-recovery-files");
  const visibleInGroup = control => control.evaluate(button => {
    const row = button.getBoundingClientRect(), items = button.closest("#side-nav").getBoundingClientRect();
    return row.top >= items.top - 1 && row.bottom <= items.bottom + 1;
  });
  check(await visibleInGroup(recoveryNav), "Desktop navigation reveals the current Recovery entry");
  await page.evaluate(async () => (await import("/app-loop.js")).draw());
  await settleOverview(page);
  check(await visibleInGroup(recoveryNav), "A redraw preserves the scroll position of the current navigation group");
  check(await page.getByRole("heading", { name: "Recovery", exact: true }).isVisible(), "Recovery is a direct wallet destination");
  const recovery = page.locator("#panel-recovery-files");
  check(await recovery.getByRole("heading", { name: "Device shares in this browser", exact: true }).isVisible()
    && await recovery.getByText(/one file includes both chains when their shares are ready here/i).isVisible()
    && await recovery.getByText(/save a new file after adding Solana/i).first().isVisible(),
    "The recovery list distinguishes local shares and the conditions for both chains in one file");
  const restoreDevice = page.getByRole("button", { name: "Restore from a file", exact: true });
  check(await restoreDevice.evaluate(restore => {
    const devices = restore.closest("#panel-recovery-files").querySelector(".business-content");
    return Boolean(devices.compareDocumentPosition(restore) & Node.DOCUMENT_POSITION_FOLLOWING)
      && devices.getBoundingClientRect().bottom <= restore.getBoundingClientRect().top;
  }), "Device records and their file controls precede Restore visually and in DOM order");
  check(await restoreDevice.getAttribute("aria-describedby") === "restore-file-scope restore-file-guidance"
    && await page.locator("#restore-file-guidance").innerText().then(text => text.includes("ask for their passphrase")
      && text.includes("as soon as you select it")), "Recovery explains when restore begins before opening the file chooser");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), restoreDevice.click()]);
  check(!chooser.isMultiple(), "Recovery opens the existing single-file chooser");
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js"), { planState } = await import("/app-plan-state.js");
    const { WALLET_PERMISSIONS } = await import("/wallet-plan-model.js");
    const bid = "b1".repeat(16), memberId = "c1".repeat(16), walletId = state.gid;
    const snapshot = {
      business: { id: bid, label: "Synthetic live business", walletCount: 1,
        subscription: { status: "active", periodEnd: Date.now() + 86400000 } },
      member: { id: memberId, businessId: bid, role: "admin", status: "accepted", wallets: { [walletId]: [...WALLET_PERMISSIONS.admin] } },
      wallets: [{ id: walletId, label: "Synthetic operating wallet", plan: { kind: "business", businessId: bid } }],
    };
    planState.selectedBusiness = bid; planState.businessWalletId = walletId;
    planState.snapshots[bid] = snapshot; planState.walletPlans[walletId] = { kind: "business", businessId: bid };
    const batch = {
      id: "example-batch", walletId, label: "Example supplier run", kind: "payout",
      status: "reviewed", totals: { ZEC: "300000000", SOL: "10000000" }, review: { fingerprint: "synthetic-review" },
      rows: [{
        id: "example-row", label: "Example supplier", asset: "ZEC", amountAtomic: "250000000",
        route: "zec-shielded", address: "utest1" + "q".repeat(180), status: "draft",
      }, {
        id: "example-public-row", label: "Example public payout", asset: "SOL", amountAtomic: "10000000",
        route: "sol-public", address: "11111111111111111111111111111111", status: "draft",
      }, {
        id: "example-second-row", label: "Example second supplier", asset: "ZEC", amountAtomic: "50000000",
        route: "zec-shielded", address: "utest1" + "r".repeat(180), status: "draft",
      }],
    };
    globalThis.__integratedCommands = [];
    (await import("/business-client.js")).BusinessClient.prototype.command = async function (_id, command) {
      globalThis.__integratedCommands.push(command.type);
      if (command.type === "business.snapshot") {
        if (globalThis.businessOffline) throw new Error("Unavailable");
        if (globalThis.noAssignment) return { ...snapshot, wallets: [] };
        return snapshot;
      }
      if (command.type === "treasury.snapshot") return { totals: { assets: { ZEC: "250000000" } },
        wallets: [{ id: walletId, label: "Synthetic operating wallet", balances: { ZEC: { status: "current", amountAtomic: "250000000" } }, pending: [] },
          { id: "reserve", label: "Synthetic reserve", balances: { ZEC: { status: "stale" }, SOL: { status: "unavailable" } }, pending: [] }] };
      if (command.type === "member.list") return { members: [snapshot.member] };
      if (command.type === "invitation.list") return { invitations: [] };
      if (command.type === "support.send") {
        if (command.walletId) {
          snapshot.member.wallets[walletId] = WALLET_PERMISSIONS.admin.filter(p => p !== "treasury.read");
          throw Object.assign(new Error("Wallet access denied"), { code: "access_denied" });
        }
        if (!globalThis.firstSupportRequest) {
          globalThis.firstSupportRequest = JSON.stringify(command);
          throw new Error("Receipt unavailable");
        }
        if (globalThis.firstSupportRequest !== JSON.stringify(command)) throw new Error("Request changed");
        return { ticket: { id: command.id } };
      }
      if (command.type === "export.preview") return { preview: { rowCount: 3, fields: ["asset", "amountAtomic"],
        expiresAt: Date.now() + 300000 } };
      if (command.type === "export.download") return { csv: "asset,amountAtomic\nZEC,100000000" };
      if (command.type === "wallet.permission") return {};
      if (command.type === "member.invite") return {
        invitation: { id: "example-invitation" }, token: "synthetic-link-token",
      };
      if (command.type === "batch.get" && command.id === batch.id) {
        return { batch: globalThis.partialPayout || { ...batch, queueUnknown: false } };
      }
      if (command.type === "batch.get" && command.id === "edited-retry") {
        const reusable = globalThis.savedAsTemplate;
        return { batch: { ...batch, id: command.id, revision: 2,
          kind: reusable ? "template" : "payout", status: reusable ? "template" : "draft",
          label: "Edited retry", rows: [batch.rows[2]], totals: { ZEC: "50000000" } } };
      }
      if (command.type === "batch.submit" && !globalThis.firstSubmission) {
        globalThis.firstSubmission = command.submissionId;
        throw new Error("No response");
      }
      if (command.type === "batch.submit") return { batch: { ...batch, status: "approval-pending",
        rows: batch.rows.map(row => ({ ...row, status: "awaiting-wallet-proposal" })) } };
      if (command.type === "batch.reconcile") {
        globalThis.partialPayout = { ...batch, status: "partial", retryId: "edited-retry",
          rows: [
            { ...batch.rows[0], status: "settled", settlementId: "verified-example-settlement",
              settledAt: Date.UTC(2026, 10, 24, 10, 15) },
            { ...batch.rows[1], status: "awaiting-wallet-proposal" },
            { ...batch.rows[2], status: "failed-final", failureConfirmed: true },
          ] };
        return { batch: globalThis.partialPayout };
      }
      if (command.type === "operations.snapshot" && command.collection === "schedules") {
        return { records: [{ id: "example-daily", status: "active", nextAt: Date.UTC(2030, 0, 1, 1, 15) },
          { id: "example-paused", status: "paused", nextAt: null }] };
      }
      if (command.type === "operations.snapshot" && globalThis.longPeriod && command.collection === "batches") {
        return { records: [batch, ...Array.from({ length: 49 }, (_, i) => ({
          ...batch, id: "extra-" + i, label: "Extra " + i,
          rows: Array.from({ length: 100 }, (_, j) => ({ ...batch.rows[0], id: String(j + 1) })),
        }))] };
      }
      if (command.type === "operations.snapshot" && command.collection === "annotations") {
        return { records: [{ batchId: "extra-0", itemId: "18", revision: 3, category: "Supplies" }] };
      }
      if (command.type === "operations.snapshot") return command.collection === "batches"
        ? { records: [batch], recipients: [] }
        : { records: [], recipients: [] };
      throw new Error("Unexpected fixture command: " + command.type);
    };
    (await import("/app-loop.js")).draw();
  });
  await select("business-overview");
  await page.locator(".live-wallet-slab strong").filter({ hasText: "Synthetic operating wallet" }).waitFor();
  check(await page.locator(".live-business-overview").innerText().then(text => text.includes("2.5") && !text.includes("$100,000")), "Active Business overview renders only service-backed balances");
  check(await page.locator(".ws-live-notice").count() === 0, "Active Business uses real controllers rather than illustrative records");
  await page.setViewportSize({ width: 320, height: 760 });
  const overviewText = () => page.evaluate(() => {
    const sizes = [".business-page-title h1", ".live-wallet-slab strong"].map(selector =>
      parseFloat(getComputedStyle(document.querySelector(selector)).fontSize));
    return { sizes, fits: document.documentElement.scrollWidth <= innerWidth + 1 };
  });
  const initialText = await overviewText();
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  const enlargedText = await overviewText();
  check(enlargedText.fits && enlargedText.sizes.every((size, i) => size >= initialText.sizes[i] * 1.9),
    "Business title and wallet label scale at 320px");
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  for (const theme of ["dark", "light"]) for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await settleOverview(page);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      `Active Business overview fits ${width}px ${theme}`);
    await page.screenshot({ path: resolve(output, `active-business-${theme}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const tab of ["treasury", "team", "business-recipients", "payouts", "payroll", "expenses", "accounting", "support"]) {
    await select(tab);
    await page.waitForFunction(() => !document.querySelector(".business-workspace [role=status]")?.textContent.includes("Checking"));
    check(await page.locator(".business-workspace").count() === 1, tab + ": service-backed controller is retained");
    check(await page.locator(".integrated-workspace").count() === 0, tab + ": active Business never uses example state");
    if (tab === "treasury") {
      const totals = page.locator(".business-treasury-totals");
      await totals.getByText("1 of 2 visible wallets included").waitFor();
      check(await totals.getByText("Excluded · Synthetic reserve", { exact: true }).isVisible()
        && await totals.getByText("0 of 2 visible wallets included").isVisible(),
      "Treasury reports omissions for partial totals and wholly unavailable assets");
    }
  }
  const message = page.getByLabel("Message", { exact: true });
  await message.fill("Example support question");
  const consent = page.getByLabel("I reviewed the message and selected context");
  await consent.check();
  await message.fill("Updated question");
  await page.waitForFunction(() => !document.querySelector(".business-workspace .ack:last-of-type input:checked"));
  check(!await consent.isChecked(), "Editing the support message requires review again");
  const include = page.getByLabel("Include the selected wallet reference");
  await include.check();
  await consent.check();
  await page.getByRole("button", { name: "Send support request" }).click();
  await page.getByText(/Review your message without the wallet reference/).waitFor();
  check(await message.isEditable() && await message.inputValue() === "Updated question", "Denied wallet context preserves the draft");
  check(await include.isDisabled() && !await include.isChecked() && !await consent.isChecked(), "Treasury denial requires fresh consent");
  await consent.check();
  await page.getByRole("button", { name: "Send support request" }).click();
  const retrySupport = page.getByRole("button", { name: "Retry the same support request" });
  await retrySupport.waitFor();
  check(!await message.isEditable(), "An uncertain request keeps the original message");
  await retrySupport.click();
  await page.getByText(/Support request received/).waitFor();
  check(await retrySupport.count() === 0, "A confirmed request no longer offers retry");
  await page.evaluate(async () => {
    const { planState } = await import("/app-plan-state.js");
    planState.snapshots[planState.selectedBusiness].member.wallets[planState.businessWalletId].push("treasury.read");
  });
  await page.evaluate(() => { globalThis.longPeriod = true; });
  await select("accounting");
  await page.evaluate(() => { globalThis.longPeriod = false; });
  await page.getByLabel("From", { exact: true }).fill("2026-11-01");
  const endDate = page.getByLabel("To", { exact: true });
  await endDate.fill("2026-11-30");
  await page.getByRole("button", { name: "Preview export" }).click();
  const download = page.getByRole("button", { name: "Download reviewed CSV" });
  await download.waitFor();
  const files = new Set();
  for (let index = 0; index < 2; index++) {
    const downloaded = page.waitForEvent("download");
    await download.click();
    const name = (await downloaded).suggestedFilename();
    check(/^records-2026-11-01-2026-11-30-[a-f0-9]{12}\.csv$/.test(name), "Export uses a neutral dated filename");
    files.add(name);
  }
  check(files.size === 2, "Repeated CSV downloads get distinct names");
  check(await page.getByText(/100,000,000 zatoshis/).isVisible(), "The reviewed scope explains atomic units");
  await endDate.fill("2026-11-29");
  await download.waitFor({ state: "detached" });
  check(await download.count() === 0, "Date edits remove the previous export action");
  await page.getByRole("button", { name: "Categories and references" }).click();
  await page.getByText("Items 1–20 of 4903 loaded").waitFor();
  check(await page.getByRole("button", { name: /^Annotate item / }).count() === 20,
    "The accounting list renders one page for a period with 4,903 items");
  await page.getByRole("button", { name: "Next items" }).click();
  await page.getByRole("button", { name: "Annotate item 18 in Extra 0", exact: true }).click();
  check(await page.getByLabel("Category", { exact: true }).inputValue() === "Supplies",
    "An annotation on the next page uses the correct batch and item");
  await page.getByRole("button", { name: "Previous items" }).click();
  await page.getByRole("button", { name: /Annotate item example-row in/ }).click();
  const target = page.locator('[data-key="annotation-target"]');
  await target.waitFor();
  await target.filter({ hasText: "Example supplier run / example-row" }).waitFor();
  check((await target.innerText()).includes("Example supplier run / example-row · 2.5 ZEC"),
    "Annotation repeats the selected batch, item and exact amount");
  await select("team");
  await page.getByRole("button", { name: "Invite member", exact: true }).click();
  await page.getByLabel("Member label", { exact: true }).fill("Example teammate");
  await page.getByLabel("Synthetic operating wallet", { exact: true }).check();
  const treasuryGrant = page.getByLabel("View balances and pending approvals", { exact: true });
  await treasuryGrant.check();
  const changes = page.getByRole("region", { name: "Wallet duty changes" });
  await changes.getByText("Add · View balances and pending approvals").waitFor();
  check((await changes.innerText()).includes("Synthetic operating wallet"), "New grants name the wallet and duty");
  await treasuryGrant.uncheck();
  await changes.waitFor({ state: "detached" });
  check(await changes.count() === 0, "Reverting the grant clears the change summary");
  await page.getByRole("button", { name: "Create invitation link", exact: true }).click();
  const invitation = page.getByRole("region", { name: "Invitation link ready" });
  await invitation.waitFor();
  await settleOverview(page);
  check(await invitation.getByRole("heading").evaluate(heading => {
    const box = heading.getBoundingClientRect();
    const chrome = document.querySelector(".wallet-context-header")?.getBoundingClientRect().bottom ?? 0;
    return document.activeElement === heading && box.top >= Math.max(0, chrome) - 1 && box.bottom <= innerHeight;
  }), "Invitation confirmation receives visible keyboard focus");
  check(await invitation.getByRole("button", { name: "Copy invitation link", exact: true }).isVisible()
    && (await invitation.innerText()).includes("No message has been sent automatically")
    && (await invitation.innerText()).includes("accept the invitation. Check its status in Members."),
  "The invitation result explains the handoff and offers the existing copy action");
  await page.screenshot({ path: resolve(output, "business-invitation-ready.png"), fullPage: true });

  await select("payouts");
  await page.getByRole("button", { name: "Schedules", exact: true }).click();
  const schedules = page.locator('[data-key="business-pane-schedules"]');
  const reviewTime = await schedules.locator(".business-record").first().innerText();
  check(reviewTime.includes("UTC") && reviewTime.includes("America/New_York")
    && reviewTime.includes("2030") && reviewTime.includes("2029"),
    "A review after UTC midnight shows the previous local calendar day and both zones");
  check(await schedules.getByText("Next review time unavailable", { exact: true }).isVisible(),
    "Missing review times never appear as the Unix epoch");
  await page.getByRole("button", { name: "Batches", exact: true }).click();
  const openPayout = page.getByRole("button", { name: "Open details", exact: true });
  const payout = page.locator(".business-payout-detail");
  const payoutTitle = payout.locator('[data-key="business-payout-detail-title"]');
  await openPayout.press("Enter");
  await payoutTitle.waitFor();
  check(await payoutTitle.evaluate(title => title === document.activeElement),
    "Keyboard entry focuses the selected batch title");
  await page.getByRole("button", { name: "Back to batches", exact: true }).press("Enter");
  await openPayout.waitFor();
  check(await openPayout.evaluate(button => button === document.activeElement),
    "Back restores focus to the same payout batch");
  await openPayout.press("Enter");
  const recipients = payout.getByRole("region", { name: "Payout recipients" });
  const signingRow = recipients.locator(".business-record").filter({ hasText: "Example supplier" });
  const unsupportedRow = recipients.locator(".business-record").filter({ hasText: "Example public payout" });
  await recipients.getByText("Example supplier", { exact: true }).waitFor();
  check((await signingRow.locator(".hex").textContent()) === "utest1" + "q".repeat(180),
    "The active payout review retains the exact recipient address");
  const nextStep = payout.locator(".business-queue-next");
  const queue = nextStep.getByRole("button", { name: "Queue for wallet review", exact: true });
  await queue.waitFor();
  check(await nextStep.getByText(/A device with a signing share for the source wallet/).isVisible()
    && await payout.getByText(/Each payment still needs the wallet's required signatures/).isVisible(),
    "The active payout review explains the gated next action");
  await page.setViewportSize({ width: 390, height: 844 });
  await settleOverview(page);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Active payout review fits 390px");
  await page.screenshot({ path: resolve(output, "business-payout-review-390.png"), fullPage: true });
  await queue.press("Enter");
  const lookup = payout.getByRole("button", { name: "Check this batch" });
  await lookup.waitFor();
  check(await queue.count() === 0, "An unanswered submission requires a batch check");
  await lookup.press("Enter");
  await queue.waitFor();
  check(await page.evaluate(() => globalThis.__integratedCommands.filter(type => type === "batch.submit").length === 1
    && globalThis.__integratedCommands.at(-1) === "batch.get"), "Checking this batch cannot submit it again");
  await queue.press("Enter");
  await signingRow.getByRole("button", { name: "Review in signing wallet", exact: true }).waitFor();
  const resultHeading = payout.locator(".business-queue-handoff h3");
  await page.waitForFunction(() => document.activeElement?.dataset.key?.startsWith("business-queue-result-"));
  await settleOverview(page);
  check(await resultHeading.evaluate(heading => {
    const box = heading.getBoundingClientRect();
    const chrome = document.querySelector(".wallet-context-header")?.getBoundingClientRect().bottom ?? 0;
    return document.activeElement === heading && box.top >= Math.max(0, chrome) - 1 && box.bottom <= innerHeight;
  }), "Submitting a reviewed batch sends visible keyboard focus to its queue result");
  check(await signingRow.getByText(/An authorized signer can review this payment in the signing wallet/).isVisible(),
    "A pending payout row identifies the next actor before the signing-wallet handoff");
  check(await unsupportedRow.getByText(/awaiting a supported signing adapter/).isVisible()
    && await unsupportedRow.getByRole("button", { name: "Review in signing wallet", exact: true }).count() === 0,
  "A public Solana row stays pending without a signing action");
  await page.screenshot({ path: resolve(output, "business-payout-handoff-390.png") });
  await signingRow.getByRole("button", { name: "Review in signing wallet", exact: true }).press("Enter");
  await page.getByText(/open the source wallet in a browser that holds one of its signing shares/).waitFor();
  check(await page.evaluate(() => globalThis.__integratedCommands.includes("wallet.permission")
    && !globalThis.__integratedCommands.includes("batch.authorizeItem")),
  "A Business reviewer without a signing share cannot prepare a native proposal");
  await payout.getByRole("button", { name: "Check verified settlement", exact: true }).click();
  await signingRow.getByText("Settlement reference", { exact: true }).waitFor();
  const failureRow = recipients.locator(".business-record").filter({ hasText: "Example second supplier" });
  check(await signingRow.getByText("verified-example-settlement", { exact: true }).isVisible()
    && await signingRow.getByText("Settled", { exact: true }).isVisible()
    && await signingRow.getByText("Private Zcash", { exact: true }).isVisible()
    && await signingRow.locator("time").getAttribute("datetime") === "2026-11-24T10:15:00.000Z",
  "Only the verified supplier shows a settlement reference");
  check(await failureRow.getByText("Failure confirmed", { exact: true }).isVisible()
    && await failureRow.getByText("Settlement reference", { exact: true }).count() === 0,
  "A terminal failure has its own stage and no inferred receipt");
  await page.setViewportSize({ width: 320, height: 760 });
  await signingRow.scrollIntoViewIfNeeded();
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    "A populated partial payout fits 320px without clipping long destinations");
  await page.screenshot({ path: resolve(output, "business-payout-history-320.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  check((await payout.innerText()).includes("Confirmed failed subtotal · 0.5 ZEC")
    && (await payout.innerText()).includes("2 of 3 devices"), "Payouts separate failed amounts from the approval rule");
  const retry = payout.getByRole("button", { name: "Open existing retry" });
  await retry.click();
  await payout.getByRole("heading", { name: "Edited retry" }).waitFor();
  await payout.getByRole("button", { name: "Open original batch" }).click();
  await retry.waitFor();
  check(await page.evaluate(() => !globalThis.__integratedCommands.includes("batch.retry")),
    "A saved retry without a backlink opens both ways without creating a new batch");
  await page.evaluate(() => { globalThis.savedAsTemplate = true; });
  await retry.click();
  await payout.getByRole("heading", { name: "Edited retry" }).waitFor();
  await payout.getByRole("button", { name: "Open original batch" }).click();
  await retry.waitFor();
  check(await page.evaluate(() => globalThis.__integratedCommands.slice(-2).join() === "batch.get,batch.get"),
    "A payout retry saved as a template can still navigate back using only reads");
  await select("payroll");
  await page.getByRole("button", { name: "Prepare pay run" }).click();
  await page.getByLabel("CSV content (optional)").fill("label,asset,route,address,amount,recipientId\nExample,SOL,sol-public,11111111111111111111111111111111,1,");
  await page.getByRole("button", { name: "Validate CSV into rows" }).click();
  await page.getByText(/Row 1 blocks payroll/).waitFor();
  const route = page.locator("#payout-row-0-route");
  check(await route.inputValue() === "sol-public", "A public import requires an explicit private route correction");
  await route.selectOption("sol-private");
  await page.getByText(/Row 1 blocks payroll/).waitFor({ state: "detached" });
  check(await page.locator("#payout-row-0-address").inputValue() === "", "Changing the payroll route clears the public address");
  await select("payouts");
  commands.push(...await page.evaluate(() => globalThis.__integratedCommands));
  check(commands.includes("treasury.snapshot") && commands.includes("operations.snapshot") && commands.includes("member.list"), "Actual Business command paths are exercised");
  await page.evaluate(async () => {
    globalThis.businessOffline = true;
    await (await import("/app-plan-navigation.js")).followBusinessRoute();
  });
  const accessRetry = page.getByRole("button", { name: "Check Business access" });
  await accessRetry.waitFor();
  check(await page.getByRole("heading", { name: "Couldn’t check Business access" }).isVisible()
    && !await page.getByText(/Ask a business admin/).count(), "Offline access is unverified");
  await page.evaluate(() => { globalThis.businessOffline = false; globalThis.noAssignment = true; });
  await accessRetry.click();
  await page.getByRole("heading", { name: "Permission required", exact: true }).waitFor();
  check(await page.getByText(/Ask a business admin/).isVisible(), "Confirmed missing assignment directs the user to an admin");
  await page.evaluate(() => { globalThis.noAssignment = false; });
  await accessRetry.click();
  await page.locator("#panel-payouts .business-context-line").waitFor();
  check(await accessRetry.count() === 0, "A fresh assignment reopens the original Business route");
  await select("feature-company-cards");
  check(await page.getByRole("button", { name: "Create card", exact: true }).getAttribute("aria-disabled") === "true", "Paid Business still does not unlock Enterprise");
  await page.evaluate(async () => {
    (await import("/app-keystore.js")).setLocked({});
    (await import("/app-loop.js")).draw();
  });
  check(await page.locator(".integrated-workspace").count() === 0, "Locking the wallet clears feature surfaces");
  check(await page.evaluate(async () => !(await import("/app-state.js")).state.log.some(text => text.includes("unreadable page:"))), "No application render exceptions were caught");
  check(errors.length === 0, "No browser exceptions: " + errors.join(", "));
  console.log("Integrated wallet: " + checks.length + " checks passed; live controllers and authority boundaries retained");
} catch (error) {
  await page.screenshot({ path: resolve(output, "failure.png"), fullPage: true });
  console.log(JSON.stringify(await page.evaluate(() => ({
    viewport: innerWidth, menu: document.querySelector("#wallet-menu")?.getAttribute("aria-expanded"),
    groups: [...document.querySelectorAll(".live-nav-group")].map(node => ({ title: node.getAttribute("aria-label"), open: node.open })),
    heading: document.querySelector("#app h1")?.textContent,
  }))));
  throw error;
} finally { await browser.close(); }
