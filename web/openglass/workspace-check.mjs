// Exercise the isolated example workspace. No wallet fixture, credentials or live services.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { workspacePages } from "../workspace-pages.js";
import { assertViewport } from "./states-viewport.mjs";

const base = process.env.WORKSPACE_URL || "http://127.0.0.1:8787";
const browser = await launchTestBrowser(), output = browserOutput("workspace"), errors = [], requests = [], checks = [];
const check = (condition, label) => { assert.ok(condition, label); checks.push(label); };
const context = await browser.newContext({ viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce", acceptDownloads: true, hasTouch: true });
const page = await context.newPage(); page.setDefaultTimeout(6000);
page.on("pageerror", error => errors.push(error.message));
page.on("request", request => requests.push([request.method(), new URL(request.url()).pathname]));
await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
const open = async id => { await page.goto(base + "/workspace.html#" + id); await page.getByRole("heading", { name: workspacePages.find(p => p.id === id).label, exact: true, level: 1 }).waitFor(); };
const nav = async id => { await page.evaluate(id => { location.hash = id; }, id); await page.locator(`.ws-nav a[href="#${id}"][aria-current]`).waitFor({ state: "attached" }); };
try {
  await open("overview");
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await page.evaluate(() => document.fonts.ready);
  const skip = page.locator(".ws-skip");
  await skip.focus();
  check(await skip.evaluate(link => {
    const rect = link.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
  }), "Skip to content stays visible with doubled text");
  await skip.press("Enter");
  check(await page.locator("#workspace-main:focus").count() === 1, "Skip to content focuses the workspace");
  const overflow = [];
  for (const { id } of workspacePages) {
    await nav(id);
    const issues = await page.evaluate(() => {
      const clipped = [...document.querySelectorAll("#workspace-main *")].filter(node =>
        node.clientWidth && node.scrollWidth > node.clientWidth + 2
        && !node.matches("input,select,textarea,svg,svg *,[hidden]")
        && !(node.matches("thead") && getComputedStyle(node).clipPath !== "none")
        && !["auto", "scroll"].includes(getComputedStyle(node).overflowX));
      return [...new Set(clipped.map(node =>
        node.className || node.parentElement.className + " > " + node.tagName))];
    });
    if (issues.length) overflow.push([id, issues]);
    if (["overview", "team", "company-cards", "messages"].includes(id)) {
      await page.screenshot({ path: resolve(output, id + "-large.png"), fullPage: true });
    }
  }
  check(!overflow.length, "Doubled example text fits at 320px " + JSON.stringify(overflow));
  await page.evaluate(() => { document.documentElement.style.removeProperty("font-size"); });
  await page.evaluate(() => localStorage.setItem("example-wallet-storage-sentinel", "unchanged"));
  for (const theme of ["dark", "light"]) for (const width of [1440, 1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: { 1440: 900, 1280: 720, 768: 1024, 390: 844, 320: 568 }[width] });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const descriptor of workspacePages) {
      await nav(descriptor.id);
      check(await page.locator("#workspace-content").innerText().then(text => text.length > 100), `${descriptor.id}: populated ${width}px ${theme}`);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${descriptor.id}: no page overflow ${width}px ${theme}`);
      await assertViewport(page, `${descriptor.id}: ${width}px ${theme}`);
      if (["overview", "send", "team", "bank-payouts"].includes(descriptor.id)
        && [1440, 390, 320].includes(width)) {
        await page.screenshot({ path: resolve(output, `${descriptor.id}-${theme}-${width}.png`), fullPage: true });
      }
      if (descriptor.rows) {
        await page.locator(`[data-workspace-records="${descriptor.id}"]`).getByRole("button", { name: /^Review / }).first().click();
        check(await page.locator("#workspace-detail h2").count() === 1, `${descriptor.id}: record details open`);
        await assertViewport(page, `${descriptor.id}: record details at ${width}px ${theme}`);
        await page.locator("#workspace-detail").getByRole("button", { name: "Close", exact: true }).click();
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const descriptor of workspacePages.filter(page => page.action && !["team", "treasury", "business-recipients", "payouts", "payroll", "expenses", "support", "company-cards", "virtual-accounts", "bank-payouts"].includes(page.id))) {
    await nav(descriptor.id);
    if (await page.locator('.ws-access-status').count()) { await page.locator('.ws-access-status').click(); await page.getByRole('button', { name: 'Explore example flow', exact: true }).click(); }
    await page.locator('.ws-head').getByRole("button", { name: descriptor.action, exact: true }).click();
    const editor = page.locator("#workspace-detail");
    for (const field of descriptor.fields) {
      if (field.includes("|")) continue;
      await editor.getByLabel(field, { exact: true }).fill(/amount|limit/i.test(field) ? "125.50" : field === "Endpoint URL" ? "https://hooks.example.com/events" : field === "Recipients" ? "2" : "Example entry");
    }
    await editor.getByRole("button", { name: "Review details", exact: true }).click();
    await page.getByRole("button", { name: "Save to workspace", exact: true }).click();
    check(await page.locator(`[data-workspace-records="${descriptor.id}"] tbody tr`).count() === descriptor.rows.length + 1, `${descriptor.id}: primary creation flow saves record`);
  }
  await nav("overview");
  check(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), "1280 × 720 Overview fits one viewport");
  check(await page.locator('.ws-nav-group summary').evaluateAll(nodes => nodes.every(node => {
    const nav = document.querySelector('.ws-nav').getBoundingClientRect(), rect = node.getBoundingClientRect();
    return rect.top >= nav.top && rect.bottom <= nav.bottom + 1;
  })), "Wallet, Business, and Enterprise groups are visible without scrolling the sidebar");
  await page.evaluate(() => { document.querySelector('#workspace-status').hidden = true; });
  await page.screenshot({ path: resolve(output, "overview-1280.png") });
  await page.getByRole("button", { name: "Receive", exact: true }).first().click();
  check(await page.locator(".ws-qr:visible").count() === 0, "QR codes start hidden");
  await page.getByRole("button", { name: "Show ZEC QR code", exact: true }).click();
  check(await page.locator(".ws-qr:visible").count() === 1, "QR disclosure works");
  await nav("send");
  await page.getByRole("button", { name: "No", exact: true }).click();
  await page.getByLabel("Amount", { exact: true }).fill("1.25");
  await page.getByLabel("Recipient", { exact: true }).fill("Example studio");
  await page.getByRole("button", { name: "Check payment", exact: true }).click();
  await page.getByRole("button", { name: "Request approvals", exact: true }).click();
  await page.getByRole("heading", { name: "Approvals", exact: true, level: 1 }).waitFor();
  await page.getByRole("cell", { name: "Example studio", exact: true }).waitFor();
  check(await page.getByRole("cell", { name: "Example studio", exact: true }).count() === 1, "Payment enters local approval queue");
  await page.getByRole("button", { name: "Review Example studio", exact: true }).click();
  await page.getByRole("button", { name: "Record approval", exact: true }).click();
  check(await page.getByRole("row").filter({ hasText: "Example studio" }).innerText().then(text => text.includes("Approved")), "Approval updates only example record");
  await nav("manual-batch");
  await page.getByRole("button", { name: "Add recipient", exact: true }).click();
  check(await page.locator(".ws-payment").count() === 2, "Manual batch adds recipients");
  await page.getByRole("button", { name: "Add recipient", exact: true }).click();
  await page.locator("#ws-payment-amount-2").fill("1.25");
  await page.getByRole("button", { name: "Remove recipient 2" }).press("Enter");
  check(await page.locator("#ws-payment-amount-1:focus").inputValue() === "1.25",
    "Removing the middle recipient focuses the following amount with its draft intact");
  await page.getByRole("button", { name: "Remove recipient 2" }).press("Enter");
  check(await page.locator("#ws-payment-amount-0:focus").count() === 1,
    "Removing the last recipient focuses the preceding amount");
  await page.getByRole("button", { name: "SOL", exact: true }).click();
  check(await page.getByRole("button", { name: "Yes", exact: true }).isDisabled(), "SOL batching remains unsupported");
  await nav("team");
  await page.getByRole("button", { name: "Invite member", exact: true }).click();
  await page.getByLabel("Member label", { exact: true }).fill("Example reviewer");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Create invitation", exact: true }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  check(await page.getByRole("cell", { name: "Example reviewer", exact: true }).count() === 1, "Member invitation stays local");
  await page.getByRole("searchbox").fill("no matching record");
  check(await page.getByRole("heading", { name: 'No results for "no matching record"' }).isVisible(), "Search has useful empty state");
  await page.getByRole("button", { name: "Clear filter", exact: true }).click();
  check(await page.getByRole("searchbox").inputValue() === "", "Clear filter restores all records");
  await page.getByRole("searchbox").fill("Example reviewer");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV", exact: true }).click();
  const download = await downloadPromise;
  check((await readFile(await download.path(), "utf8")).includes("Example reviewer"), "Export includes filtered record");
  await nav("company-cards");
  await page.locator('.ws-access-status').click(); await page.getByRole('button', { name: 'Explore example flow', exact: true }).click();
  await page.getByRole("button", { name: "Review Software · Example 4242", exact: true }).click();
  await page.locator("#workspace-detail").getByRole("button", { name: "Freeze card", exact: true }).click();
  check(await page.locator('[data-workspace-records="company-cards"]').getByRole("row").filter({ hasText: "Software" }).innerText().then(text => text.includes("Frozen")), "Card freeze updates example state");
  await nav("api-and-webhooks");
  await page.getByRole("button", { name: "Review https://payments.example.com/events", exact: true }).click();
  await page.getByRole("button", { name: "Run delivery test", exact: true }).click();
  check(await page.getByText("Local simulation · HTTP 200", { exact: true }).isVisible(), "Webhook test produces local trace");
  await nav("messages");
  await page.getByLabel("Message", { exact: true }).fill("Example message for review");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  check(await page.locator(".ws-message.mine").filter({ hasText: "Example message for review" }).isVisible(), "Conversation accepts local message");
  await nav("recovery");
  await page.getByRole("checkbox").first().press("Space");
  check(await page.getByRole("checkbox").first().evaluate(node => node === document.activeElement),
    "Keyboard focus remains on the checked recovery step");
  check(await page.getByText("1 of 4 checks recorded", { exact: true }).isVisible(), "Recovery checklist updates readiness");
  await nav("settings");
  await page.getByLabel("Hide balances", { exact: true }).check();
  await nav("overview");
  check(await page.locator(".ws-balance").innerText() === "••••••", "Privacy setting hides balances");
  check(await page.evaluate(() => localStorage.getItem("example-wallet-storage-sentinel")) === "unchanged", "Wallet storage is untouched");
  check(!requests.some(([method, path]) => method !== "GET" || /\/sol\/|\/plans\/|\/portfolio\/|\/account|\/rpc/.test(path)), "No wallet or service operations requested");
  check(errors.length === 0, "No browser exceptions: " + errors.join(", "));
  console.log(`workspace: ${checks.length} checks passed across ${workspacePages.length} pages; local actions only`);
} finally { await browser.close(); }
