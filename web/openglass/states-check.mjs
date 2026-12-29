import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { assertViewport } from "./states-viewport.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
const output = browserOutput("phase-6-states");
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true,
  reducedMotion: "reduce", serviceWorkers: "block" });
const page = await context.newPage();

async function scene(tab, flags = {}) {
  await page.evaluate(async ({ tab, flags }) => {
    const { state, ui } = await import("/app-state.js");
    Object.assign(state, { sessionsLoaded: true, sessionsFailed: false }, flags);
    ui.tab = tab;
    (await import("/app-loop.js")).draw();
  }, { tab, flags });
  await settleOverview(page);
}

async function empty(title, action) {
  const panel = page.locator(".state-empty").filter({ has: page.getByRole("heading", { name: title }) });
  await panel.waitFor();
  assert.equal(await panel.getByRole("button").count() + await panel.getByRole("link").count(),
    action ? 1 : 0, title + ": one or zero actions");
  return action ? panel.getByRole("button", { name: action, exact: true }) : panel;
}

async function capture(name) {
  await assertViewport(page, name);
  await page.screenshot({ path: resolve(output, name + ".png"), animations: "disabled",
    mask: [page.locator(".safety,.qr,.secret-link,input[type=password],.addr-full")] });
}

try {
  await overviewFixture(context, page, { staticChain: true });
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    state.g.name = "W".repeat(40);
    const { curChain } = await import("/app-chain.js");
    curChain().bal.spendable = 12345678900000000;
  });
  await scene("overview");
  await capture("01-overview-long-values");

  await scene("activity");
  const receive = await empty("No payments yet", "Receive");
  await capture("02-activity-empty");
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const groups = page.locator(".ds-choices");
  assert.equal(await groups.count(), 2);
  for (const group of await groups.all()) {
    assert.equal(await group.locator('[aria-pressed="true"]').count(), 1);
    assert.ok(await group.evaluate(node => node.scrollWidth <= node.clientWidth + 1 &&
      [...node.querySelectorAll("button")].every(button =>
        button.offsetHeight >= 44 && button.scrollWidth <= button.clientWidth + 1)));
  }
  const filter = page.locator('[data-key="activity-filter-zec"]');
  await filter.tap();
  await page.locator('[data-key="activity-filter-zec"][aria-pressed=true]').waitFor();
  await page.locator('[data-key="activity-filter-all"]').press("Enter");
  await page.locator('[data-key="activity-filter-all"][aria-pressed=true]').waitFor();
  const activitySearch = page.getByRole("searchbox", { name: "Filter activity" });
  assert.ok(await activitySearch.evaluate(input => parseFloat(getComputedStyle(input).fontSize) >= 32));
  await activitySearch.fill("example");
  assert.equal(await activitySearch.inputValue(), "example");
  await activitySearch.clear();
  assert.equal(await activitySearch.inputValue(), "");
  assert.ok(await page.locator(".activity-toolbar").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await page.evaluate(() => { document.documentElement.style.removeProperty("font-size"); });
  await page.setViewportSize({ width: 390, height: 844 });
  await receive.click();
  await page.getByRole("dialog", { name: /receive/i }).waitFor();
  assert.equal(await page.locator(".receive-unified .openglass-backdrop-slot").count(), 0);
  assert.equal(await page.locator("#app > .scrim").evaluate(node => {
    const style = getComputedStyle(node);
    return style.backdropFilter || style.webkitBackdropFilter || "none";
  }), "none");
  await capture("03-receive");
  await page.keyboard.press("Escape");

  await scene("approvals", { sessionsLoaded: false });
  const loading = page.locator(".state-loading-approval[aria-busy=true]");
  await loading.waitFor();
  assert.equal(await loading.getByRole("status").innerText(), "Reading Zcash payment proposals");
  assert.ok((await loading.getByRole("status").boundingBox()).height > 10);
  assert.equal(await loading.locator(".sk:not([aria-hidden=true])").count(), 0);
  await capture("04-approvals-loading");
  await scene("approvals");
  await loading.waitFor({ state: "detached" });
  await empty("Nothing waiting for you");
  await capture("05-approvals-empty");

  await scene("approvals", { sessionsFailed: true });
  const inlineError = page.locator(".state-error").filter({ hasText: "Payments could not be read" });
  await inlineError.getByRole("button", { name: "Try again", exact: true }).waitFor();
  await capture("06-approvals-error");

  await scene("recipients");
  await empty("No saved recipients", "Add recipient");
  await page.evaluate(async () => {
    const { recipients } = await import("/app-keystore.js");
    recipients.entries.push({ id: "ab".repeat(16), name: "Example recipient",
      address: "utest1" + "z".repeat(140), asset: "ZEC", network: "testnet", type: "shielded" });
  });
  await scene("recipients");
  const search = page.getByRole("searchbox", { name: "Search payment recipients" });
  await search.fill("Q".repeat(96));
  const clear = await empty("No matching recipients", "Clear filter");
  await capture("07-recipient-filter");
  await clear.click();
  assert.equal(await search.inputValue(), "");
  await page.locator(".recipient-card").getByText("Example recipient", { exact: true }).waitFor();
  assert.equal(await search.evaluate(node => document.activeElement === node), true);

  await scene("settings");
  await page.evaluate(async () => (await import("/app-state.js"))
    .showBanner("bad", "The local connection could not be reached."));
  const connection = page.locator("#offline");
  const retry = connection.locator("#connection-retry");
  await retry.scrollIntoViewIfNeeded();
  assert.match(await connection.getByRole("status").innerText(), /payment status may be out of date/);
  await capture("08-settings-and-connection");
  await context.setOffline(true);
  await retry.click();
  await connection.getByText(/Still offline/).waitFor();
  assert.equal(await connection.isVisible(), true, "offline retry keeps the persistent notice");
  await connection.getByRole("button", { name: "Dismiss connection notice" }).click();
  await connection.waitFor({ state: "hidden" });
  console.log("Shared empty states, recovery controls and approval loading verified.");
} finally { await browser.close(); }
