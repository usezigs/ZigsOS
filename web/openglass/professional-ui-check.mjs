// Behavioral regressions from the full interface review. Synthetic page memory only.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { workspacePages } from "../workspace-pages.js";

const base = process.env.WORKSPACE_URL || "http://127.0.0.1:8787";
const browser = await launchTestBrowser(), output = browserOutput("professional"), errors = [], checks = [];
const check = (condition, label) => { assert.ok(condition, label); checks.push(label); };
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
const page = await context.newPage(); page.setDefaultTimeout(7000);
page.on("pageerror", error => errors.push(error.message));
const nav = async id => {
  await page.evaluate(id => { location.hash = id; }, id);
  await page.locator(`.ws-nav a[href="#${id}"][aria-current]`).waitFor({ state: "attached" });
};
const focused = locator => locator.evaluate(node => node === document.activeElement);
const inViewport = locator => locator.evaluate(node => {
  const r = node.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
});
try {
  await page.goto(base + "/workspace.html#overview");
  for (const theme of ["dark", "light"]) for (const width of [320, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const descriptor of workspacePages) {
      await nav(descriptor.id);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${descriptor.id}: page fits ${width}px ${theme}`);
      if (width < 761 && descriptor.rows) {
        check(await page.locator(`[data-workspace-records="${descriptor.id}"] .ws-record-action button`).evaluateAll(nodes => nodes.every(node => {
          const r = node.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height >= 44;
        })), `${descriptor.id}: record review stays alongside complete record ${width}px ${theme}`);
      }
      if (width < 761 && descriptor.id === "enterprise") {
        check(await page.locator(".ent-hub-cards").evaluate(node => [...node.querySelectorAll(".ent-hub-copy,.ent-card-scene")].every(child => child.scrollWidth <= node.clientWidth + 1)), `Enterprise card text fits ${width}px ${theme}`);
      }
      if (width === 1280 && descriptor.id === "overview") check(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), `Overview fits one 1280 × 720 viewport ${theme}`);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await nav("send");
  await page.locator(".ws-skip").focus(); await page.keyboard.press("Enter");
  check(new URL(page.url()).hash === "#send" && await focused(page.locator("#workspace-main")), "Skip moves focus without changing destination");
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  check(await page.locator(".ws-wallet").isVisible(), "Open mobile menu retains wallet and signing context");
  await page.locator('.ws-nav a[href="#send"]').click();
  check(await page.getByRole("button", { name: "Menu", exact: true }).getAttribute("aria-expanded") === "false", "Selecting the current page closes the mobile menu");
  await page.getByRole("button", { name: "SOL", exact: true }).click();
  check(await focused(page.getByRole("button", { name: "SOL", exact: true })), "Asset selection retains keyboard position");
  const amount = page.getByLabel("Amount", { exact: true });
  await amount.fill("0"); await page.getByLabel("Recipient", { exact: true }).fill("Example destination A");
  await page.getByRole("button", { name: "Check payment", exact: true }).click();
  check(await focused(amount) && await amount.getAttribute("aria-invalid") === "true", "Invalid payment identifies and focuses the amount field");
  check(await amount.getAttribute("aria-describedby").then(ids => ids.includes("-error")), "Payment error is associated with the field");
  await amount.fill("1.25");
  check(await amount.getAttribute("aria-invalid") === null, "Correcting an amount clears its custom validity state");
  check(await page.locator("#ws-payment-error").innerText() === "", "Correcting a payment also clears its stale shared error");
  await page.getByRole("button", { name: "ZEC", exact: true }).click();
  await page.getByRole("button", { name: "Yes", exact: true }).click();
  await page.getByRole("button", { name: "Add recipient", exact: true }).click();
  check(await focused(page.getByLabel("Amount 2", { exact: true })), "Adding a recipient focuses the new payment field");
  await page.getByLabel("Amount 1", { exact: true }).fill("1.25000000");
  await page.getByLabel("Amount 2", { exact: true }).fill("2.50000000");
  await page.getByLabel("Recipient 2", { exact: true }).fill("Example destination B");
  await page.getByRole("button", { name: "Check payment", exact: true }).click();
  await page.getByRole("button", { name: "Request approvals", exact: true }).click();
  await page.setViewportSize({ width: 320, height: 568 });
  const reviewBatch = page.getByRole("button", { name: "Review Batch · 2 recipients", exact: true });
  await reviewBatch.click();
  const detail = page.locator("#workspace-detail");
  for (const term of ["Example destination A", "Example destination B", "1.25000000 ZEC", "2.50000000 ZEC", "2 of 3 devices"])
    check((await detail.innerText()).includes(term), "Approval retains exact payment term: " + term);
  await detail.getByRole("button", { name: "Close details", exact: true }).click();
  check(await focused(reviewBatch), "Closing details is clickable during feedback and returns focus on a short phone");
  await nav("overview");
  const receive = page.getByRole("button", { name: "Receive", exact: true });
  await receive.click(); await page.getByRole("button", { name: "Close receive", exact: true }).click();
  check(await focused(receive), "Receive returns focus to its original trigger");
  await nav("messages");
  await page.getByRole("button", { name: "Treasury planning", exact: true }).click();
  check(await focused(page.getByRole("button", { name: "Treasury planning", exact: true })), "Conversation selection retains focus");
  await nav("recovery");
  check(await page.getByRole("checkbox", { name: "Store each device backup separately", exact: true }).count() === 1, "Recovery checks have task-specific accessible names");
  await page.getByRole("checkbox").first().check();
  check(await focused(page.getByRole("checkbox").first()), "Recovery check retains keyboard position");

  for (const theme of ["dark", "light"]) {
    await page.goto(base + "/workspace.html?plan=individual#business");
    await page.setViewportSize({ width: 320, height: 568 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.getByRole("button", { name: "Upgrade · 1 SOL/month", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Upgrade to Business", exact: true });
    for (const name of ["Keep Individual", "Subscribe · 1 SOL / month"])
      check(await inViewport(dialog.getByRole("button", { name, exact: true })), `Subscription decision ${name} remains visible ${theme}`);
    await dialog.getByRole("button", { name: "Subscribe · 1 SOL / month", exact: true }).click();
    for (const name of ["Back", "Activate Business preview"])
      check(await inViewport(page.getByRole("dialog").getByRole("button", { name, exact: true })), `Subscription review ${name} remains visible ${theme}`);
    await page.screenshot({ path: resolve(output, `subscription-${theme}-320.png`) });
    await page.keyboard.press("Escape");
    await nav("send");
    const contrast = await page.locator(".ws-input").first().evaluate(node => {
      const luminance = value => {
        const channels = value.match(/[\d.]+/g).slice(0, 3).map(Number).map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
        return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
      };
      const style = getComputedStyle(node), a = luminance(style.borderTopColor), b = luminance(style.backgroundColor);
      return { ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), size: parseFloat(style.fontSize), height: node.getBoundingClientRect().height };
    });
    check(contrast.ratio >= 3, `Field boundaries have at least 3:1 contrast ${theme}`);
    check(contrast.size >= 16 && contrast.height >= 44, `Phone inputs remain readable without text-entry zoom ${theme}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const id of ["overview", "business", "enterprise", "company-cards"]) {
    await nav(id); await page.locator("#workspace-title").blur();
    await page.screenshot({ path: resolve(output, id + "-desktop.png"), fullPage: true });
  }
  check(errors.length === 0, "No browser exceptions: " + errors.join(", "));
  console.log(`professional: ${checks.length} checks passed; 28 pages, 5 widths, both themes and complete local review journeys`);
} finally { await browser.close(); }
