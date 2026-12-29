// Exercise the in-product practice panel alongside an untouched synthetic Send draft.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
const output = browserOutput("practice-payment");
const offer = (page) => page.locator('[data-context-lesson="send-zec-practice"]');
const practice = (page) => offer(page).locator("[data-practice-payment]");
const key = "zf-context-lessons-v1";
const draw = (page) => page.evaluate(async () => (await import("/app-loop.js")).draw());
const focused = (node) => node.evaluate((el) => el === document.activeElement);
const button = (root, name) => root.getByRole("button", { name, exact: true });
const hit = (node) => node.evaluate((el) => {
  const bounds = el.getBoundingClientRect();
  return el.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
});

async function mount(context, theme) {
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async (theme) => {
    document.documentElement.dataset.theme = theme;
    (await import("/app-send.js")).openSendPage();
    (await import("/app-loop.js")).draw();
  }, theme);
  return page;
}

async function capture(page, label) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${label}.png`), animations: "disabled" });
}

async function snapshot(page) {
  return page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    const input = document.querySelector(".send-inline input[id^='s-to-']");
    const amount = document.querySelector(".send-inline input[id^='s-amt-']");
    return { draft: JSON.stringify(ui.pay), recipient: input?.value, amount: amount?.value,
      wallet: state.gid, network: state.g.network, sessions: JSON.stringify(state.sessions),
      review: ui.sendReview, commits: JSON.stringify(state.commits),
      preferences: Object.entries(localStorage).filter(([key]) => key !== "zf-context-lessons-v1").sort() };
  });
}

async function check({ width, height, theme, reducedMotion }) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme,
    reducedMotion, hasTouch: width === 320, serviceWorkers: "block" });
  const unexpectedRequests = [], errors = [];
  context.on("request", (request) => {
    if (!request.url().startsWith(OVERVIEW_ORIGIN + "/") || request.method() !== "GET") {
      unexpectedRequests.push(request.method());
    }
  });
  try {
    const page = await mount(context, theme);
    page.on("pageerror", (error) => errors.push(error.name));
    const summary = offer(page).locator(":scope > summary");
    const real = page.locator(".send-inline");
    await summary.waitFor();
    assert.match(await summary.innerText(), /Try a practice payment/);
    assert.equal(await practice(page).count(), 0, "Collapsed offer does not mount the demo");
    assert.equal(await offer(page).getAttribute("open"), null);
    assert.ok(await hit(summary), "The offer is reachable in the initial viewport");
    assert.ok(await real.isVisible());
    const label = `${width}-${theme}-${reducedMotion}`;
    await capture(page, `${label}-offer`);
    await real.locator("input[id^='s-to-']").fill("Synthetic draft recipient");
    await real.locator("input[id^='s-amt-']").fill("0.42");
    await page.evaluate(() => {
      globalThis.practiceFormSubmissions = 0;
      document.addEventListener("submit", () => { globalThis.practiceFormSubmissions += 1; }, true);
      globalThis.practiceMotionEvents = [];
      document.addEventListener("animationstart", (event) => {
        if (event.target.closest("[data-practice-payment]")) globalThis.practiceMotionEvents.push(event.animationName);
      });
    });
    const original = await snapshot(page);
    await summary.press("Enter");
    const demo = practice(page);
    const advance = demo.locator("[data-practice-advance]");
    await advance.waitFor();
    assert.ok(await focused(summary), "Opening keeps native disclosure focus");
    assert.ok(await hit(summary), "The opened disclosure keeps its keyboard focus below sticky chrome");
    if (width === 320) assert.equal(await page.locator(".wallet-context-header")
      .evaluate((el) => getComputedStyle(el).position), "static", "The tall header scrolls with the open demo on short phones");
    assert.equal(await demo.evaluate(el => !!el.closest("form")), false);
    assert.match(await demo.innerText(), /Demo.*No funds move/s);
    assert.match(await demo.innerText(), /Zcash Testnet/);
    for (const value of ["0.25", "0.0001", "0.2501"]) assert.ok((await demo.innerText()).includes(value));
    await capture(page, `${label}-review`);
    const move = async (label, next, count, touch = false) => {
      assert.equal(await advance.innerText(), label);
      await advance.scrollIntoViewIfNeeded();
      assert.ok(await hit(advance));
      assert.ok(await advance.evaluate(node => {
        const dock = document.getElementById("tab-bar").getBoundingClientRect();
        return node.getBoundingClientRect().bottom + 4 <= (dock.height ? dock.top : innerHeight);
      }), "Practice action and focus ring clear the dock");
      if (touch) await advance.tap();
      else await advance.press("Enter");
      assert.equal(await advance.innerText(), next);
      assert.match(await demo.innerText(), count);
      if (!touch) assert.ok(await focused(advance), "A state change keeps the keyboard action focused");
    };
    await move("Request demo approvals", "Approve on demo laptop", /0 of 2/, width === 320 && theme === "light");
    await move("Approve on demo laptop", "Approve on demo phone", /1 of 2/);
    if (reducedMotion === "no-preference") {
      await page.waitForFunction(() => globalThis.practiceMotionEvents.length === 1);
    }
    await draw(page);
    assert.ok(await focused(advance), "Native redraw preserves the demo and its focus");
    assert.equal(await advance.innerText(), "Approve on demo phone");
    await capture(page, `${label}-phone`);
    await advance.press("Escape");
    assert.equal(await offer(page).getAttribute("open"), null);
    assert.ok(await focused(summary));
    assert.ok(await hit(summary));
    await summary.press("Space");
    await move("Approve on demo phone", "Simulate preparation", /2 of 2/);
    assert.doesNotMatch(await demo.innerText(), /Ready to send/);
    await move("Simulate preparation", "Finish practice", /Ready to send/);
    await capture(page, `${label}-ready`);
    await settleOverview(page);
    assert.equal(await page.evaluate(() => globalThis.practiceMotionEvents.length), reducedMotion === "reduce" ? 0 : 1);
    assert.deepEqual(await snapshot(page), original, "Demo steps leave the draft and wallet state untouched");
    assert.equal(await page.evaluate(() => globalThis.practiceFormSubmissions), 0);
    await advance.press("Enter");
    await offer(page).waitFor({ state: "detached" });
    const heading = page.getByRole("heading", { name: "Send", exact: true });
    assert.ok(await focused(heading), "Finish returns to Send");
    assert.ok(await hit(heading), "The return heading is visible below the wallet header");
    assert.deepEqual(await snapshot(page), original);
    assert.match(await page.evaluate((key) => localStorage.getItem(key), key), /dismissed:send-zec-practice/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    assert.deepEqual(unexpectedRequests, []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

try {
  await check({ width: 320, height: 568, theme: "light", reducedMotion: "no-preference" });
  await check({ width: 320, height: 568, theme: "dark", reducedMotion: "reduce" });
  await check({ width: 1440, height: 900, theme: "light", reducedMotion: "reduce" });
  await check({ width: 1440, height: 900, theme: "dark", reducedMotion: "no-preference" });
  const context = await browser.newContext({ viewport: { width: 390, height: 700 }, reducedMotion: "reduce" });
  try {
    const page = await mount(context, "light");
    await button(page, "SOL").click();
    await offer(page).waitFor({ state: "detached" });
    await button(page, "ZEC").click();
    await offer(page).locator(":scope > summary").press("Enter");
    await button(practice(page), "Skip practice").click();
    await offer(page).waitFor({ state: "detached" });
    await page.close();
    const reopened = await mount(context, "light");
    assert.equal(await offer(reopened).count(), 0, "Skip keeps the offer dismissed after reopening");
  } finally { await context.close(); }
  console.log(`${browserName}: practice payment passed desktop and phone, both themes, motion preferences, draft isolation and skip persistence.`);
} finally { await browser.close(); }
