// Isolated support thread. Intercept every read and submission before it leaves the page.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.name));
  await overviewFixture(context, page, { staticChain: true });
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { planState } = await import("/app-plan-state.js");
    document.documentElement.dataset.walletPlans = "1";
    planState.walletPlans[state.gid] = { kind: "individual", pro: { status: "active", periodEnd: Date.now() + 86400000 } };
    (await import("/app-loop.js")).draw();
  });
  const read = Promise.withResolvers(), post = Promise.withResolvers();
  let reads = 0, submissions = 0;
  const first = { configured: false, messages: [] };
  const latest = { configured: true, delivered: true, messages: [
    { from: "user", text: "First question", at: Date.now(), delivered: true },
  ] };
  await page.route("**/api/support/**", async route => {
    if (route.request().method() === "POST") {
      submissions++;
      await post.promise;
      return route.fulfill({ json: latest });
    }
    reads++;
    if (reads === 2) await read.promise;
    if (reads === 3) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: reads > 3 ? latest : first });
  });
  await page.locator('[data-key="overview-contact-support"]').click();
  const dialog = page.getByRole("dialog", { name: "Contact support" });
  await dialog.getByText(/Email is unavailable/).waitFor();
  const input = dialog.getByRole("textbox");
  const send = dialog.getByRole("button", { name: "Send" });
  await input.fill("a".repeat(3998));
  await dialog.getByText("2 characters left").waitFor();
  await input.fill("   ");
  assert.ok(await send.isDisabled());
  const refresh = dialog.getByRole("button", { name: "Refresh" });
  await Promise.all([page.waitForRequest("**/api/support/thread**"), refresh.click()]);
  await input.fill("First question");
  await input.dispatchEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true });
  assert.ok(await send.isEnabled());
  await Promise.all([page.waitForRequest("**/api/support/message"), input.press("Control+Enter")]);
  await input.fill("Second question");
  await refresh.focus();
  post.resolve();
  await dialog.getByText("Sent by email.", { exact: true }).waitFor();
  assert.equal(await input.inputValue(), "Second question");
  assert.ok(await refresh.evaluate(node => document.activeElement === node));
  const response = page.waitForResponse("**/api/support/thread**");
  read.resolve();
  await response;
  await refresh.click();
  await dialog.getByText(/may be out of date/).waitFor();
  assert.ok(await dialog.getByText("First question", { exact: true }).isVisible());
  await refresh.click();
  await dialog.getByText(/Support receives messages/).waitFor();
  assert.equal(submissions, 1);
  assert.deepEqual(errors, []);
  console.log("Support delivery, reply preservation, delayed refresh, keyboard and retry passed.");
} finally { await browser.close(); }
