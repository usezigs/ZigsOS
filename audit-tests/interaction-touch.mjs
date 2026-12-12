// Trusted touch on the same isolated pages as the press tests. No submission.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../solspike/harness/overview-redesign-fixture.mjs";

const browser = await launchTestBrowser("chromium");
const receive = '[data-key="overview-receive"]';
const privacy = ".privacy-mode-toggle";
const activity = "[data-tab-bar-nav=activity]";

async function cancel(page, cdp, selector, swipe) {
  const button = page.locator(selector).first();
  // A swipe can still be coasting when the next independent trial starts.
  await button.scrollIntoViewIfNeeded();
  await page.evaluate(async () => {
    let stable = 0;
    const reset = () => { stable = 0; };
    document.addEventListener("scroll", reset, true);
    try {
      for (let frame = 0; frame < 100; frame++) {
        await new Promise(requestAnimationFrame);
        if (++stable === 4) return;
      }
      throw Error("Scroll never settled");
    } finally { document.removeEventListener("scroll", reset, true); }
  });
  const before = await button.boundingBox();
  assert.ok(before.width >= 44 && before.height >= 44, selector + " undersized");
  const x = before.x + before.width / 2, y = before.y + before.height / 2;
  const send = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  const shadow = () => button.evaluate(n => getComputedStyle(n).boxShadow);
  const rest = await shadow();
  await button.evaluate(n => {
    window.touchTiming = new Promise(resolve => {
      const idle = getComputedStyle(n).boxShadow;
      n.addEventListener("pointerdown", e => {
        if (!e.isTrusted || e.pointerType !== "touch") return resolve(null);
        const frame = () => {
          if (getComputedStyle(n).boxShadow !== idle) {
            requestAnimationFrame(() => resolve(performance.now() - e.timeStamp));
          } else if (performance.now() - e.timeStamp >= 500) resolve(null);
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }, { once: true });
    });
  });
  await send("touchStart", [{ x, y }]);
  const feedback = await page.evaluate(() => window.touchTiming);
  assert.ok(Number.isFinite(feedback), "No trusted touch feedback " + selector);
  await settleOverview(page);
  assert.notEqual(await shadow(), rest, "Missing held touch feedback on " + selector);
  assert.deepEqual(await button.boundingBox(), before);
  await send("touchMove", [{ x: x + 2, y: y + 1 }]);
  assert.equal(await button.evaluate(n => n.hasAttribute("data-touch-press")), true);
  if (swipe) {
    await send("touchMove", [{ x, y: y + (y < 110 ? 75 : -75) }]);
    await send("touchEnd", []);
  } else await send("touchCancel", []);
  await settleOverview(page);
  assert.equal(await page.locator("[data-touch-press]").count(), 0);
  assert.equal(await page.locator("#panel-overview").isVisible(), true);
  assert.equal(await page.locator(".receive-unified").count(), 0);
  assert.equal(await page.locator(privacy).getAttribute("aria-pressed"), "false");
  return feedback;
}
async function test(width, height, reducedMotion) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true,
    isMobile: true, reducedMotion });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", e => errors.push(e.name));
  page.setDefaultTimeout(6000);
  const cdp = await context.newCDPSession(page);
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  const times = [];
  for (const selector of [receive, privacy, activity]) {
    times.push(await cancel(page, cdp, selector, false));
    times.push(await cancel(page, cdp, selector, true));
  }
  await page.locator(receive).tap();
  const dialog = page.locator(".receive-unified");
  await dialog.waitFor();
  const sizes = await dialog.locator(".card-head .icon-btn,.receive-tab").evaluateAll(nodes =>
    nodes.filter(n => n.getClientRects().length).map(n => [n.offsetWidth, n.offsetHeight]));
  assert.ok(sizes.length >= 2 && sizes.every(([w, h]) => w >= 44 && h >= 44), JSON.stringify(sizes));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  console.log("Touch cancellation, scrolling, hit areas and Receive", width, reducedMotion, "passed", times.map(Math.round));
  await context.close();
}
try {
  for (const mode of ["reduce", "no-preference"]) {
    await test(320, 568, mode);
    await test(390, 844, mode);
  }
} finally { await browser.close(); }
