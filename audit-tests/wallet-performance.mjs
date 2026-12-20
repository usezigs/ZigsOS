// Synthetic, local wallet. Compare builds on the same machine with no other browser jobs.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../solspike/harness/overview-redesign-fixture.mjs";

const profiles = [
  { width: 1440, height: 900, rate: 1 },
  { width: 1280, height: 800, rate: 2 },
  { width: 768, height: 1024, rate: 2 },
  { width: 390, height: 844, rate: 1 },
  { width: 360, height: 740, rate: 4 },
];
const runs = Number(process.argv[2] ?? 10);
assert.ok(Number.isInteger(runs) && runs > 0 && runs <= 100);
const reduced = process.argv.includes("--reduce");
const browser = await launchTestBrowser("chromium");

// Exercise each destination from its visible entry. Time the route itself separately
// from the phone's More menu. The fixture serves static assets and no providers.
async function navigate(page, tabs) {
  return page.evaluate(async destinations => {
    const frame = () => new Promise(requestAnimationFrame);
    const times = [];
    for (const tab of destinations) {
      let button = document.querySelector('[data-tab-bar-nav="' + tab + '"]');
      if (!button?.getClientRects().length) {
        if (innerWidth < 600) {
          document.querySelector("#tabbar-more").click();
          await frame();
          await frame();
        }
        button = document.querySelector('[data-sidebar-nav="' + tab + '"]');
      }
      if (!button?.getClientRects().length) throw Error("Navigation unavailable for " + tab);
      await frame();
      const start = performance.now();
      button.click();
      const handler = performance.now() - start;
      await frame();
      await frame();
      const elapsed = performance.now() - start;
      const panel = tab === "send" ? ".send-workspace" : "#panel-" + tab;
      if (!document.querySelector(panel)) throw Error("Missing " + tab);
      times.push({ tab, elapsed, handler });
    }
    return times;
  }, tabs);
}

async function receive(page, width) {
  const opener = page.locator('[data-key="overview-receive"]');
  await opener.focus();
  await page.evaluate(() => {
    globalThis.opening = new Promise(resolve => {
      const gaps = [];
      let last;
      function start(event) {
        document.removeEventListener("keydown", start, true);
        document.removeEventListener("pointerdown", start, true);
        const now = performance.now();
        last = now;
        function tick() {
          const time = performance.now();
          gaps.push(time - last);
          last = time;
          if (time - now < 500) requestAnimationFrame(tick);
          else resolve({ gaps, delay: now - event.timeStamp });
        }
        requestAnimationFrame(tick);
      }
      document.addEventListener("keydown", start, true);
      document.addEventListener("pointerdown", start, true);
    });
  });
  if (width < 1000) await opener.tap();
  else if (width === 1280) await opener.click();
  else await page.keyboard.press("Enter");
  const modal = page.locator(".receive-unified");
  await modal.waitFor();
  const opening = await page.evaluate(() => globalThis.opening);
  await page.setViewportSize({ width, height: 375 });
  await settleOverview(page);
  const scroll = await modal.evaluate(async node => {
    const distance = node.scrollHeight - node.clientHeight;
    if (distance <= 0) return null;
    const gaps = [];
    let last = await new Promise(requestAnimationFrame);
    for (let i = 1; i <= 30; i++) {
      node.scrollTop = distance * i / 30;
      const time = await new Promise(requestAnimationFrame);
      gaps.push(time - last);
      last = time;
    }
    if (!node.scrollTop) throw Error("Receive did not scroll");
    return gaps;
  });
  return { opening, scroll };
}

async function sample({ width, height, rate }) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000,
    serviceWorkers: "block", reducedMotion: reduced ? "reduce" : "no-preference" });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(error.name));
  const cdp = await context.newCDPSession(page);
  await overviewFixture(context, page, { staticChain: true, messaging: true });
  await settleOverview(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  const heap = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    return Math.round((await cdp.send("Runtime.getHeapUsage")).usedSize / 1024);
  };
  const route = () => navigate(page, ["activity", "overview"]);
  await route();
  const before = await heap();
  const timings = [];
  for (let i = 0; i < runs; i++) timings.push(...await route());
  const after = await heap();
  const frames = await page.evaluate(async () => {
    const target = document.querySelector("#engine-text");
    const original = target.textContent;
    let scans = 0;
    const query = document.querySelectorAll;
    document.querySelectorAll = function(selector) {
      if (selector === "[data-openglass-slot]") scans++;
      return query.call(this, selector);
    };
    const gaps = [];
    try {
      let last = await new Promise(requestAnimationFrame);
      for (let i = 1; i <= 30; i++) {
        target.textContent = "Checking " + i;
        const time = await new Promise(requestAnimationFrame);
        gaps.push(time - last);
        last = time;
      }
    } finally {
      delete document.querySelectorAll;
      target.textContent = original;
    }
    return { scans, gaps };
  });
  const features = await navigate(page, ["send", "swap", "earn", "feature-spend", "overview"]);
  await settleOverview(page);
  const { opening, scroll } = await receive(page, width);
  assert.deepEqual(errors, []);
  const stats = values => {
    values.sort((a, b) => a - b);
    const at = fraction => +values[Math.ceil(values.length * fraction) - 1].toFixed(1);
    return { p50: at(.5), p95: at(.95) };
  };
  const firstMs = Object.fromEntries(features.map(t => [t.tab, Math.round(t.elapsed)]));
  const routeMs = tab => stats(timings.filter(t => t.tab === tab).map(t => t.elapsed));
  console.log(JSON.stringify({ width, rate, runs, reduced, firstMs,
    activityMs: routeMs("activity"), homeMs: routeMs("overview"),
    handlerMs: stats(timings.map(t => t.handler)),
    twoFramesMs: stats(timings.map(t => t.elapsed)), heapKiB: [before, after],
    scans: frames.scans, updateFrameMs: stats(frames.gaps),
    inputDelayMs: +opening.delay.toFixed(1), receiveFrames: opening.gaps.length,
    receiveMs: stats(opening.gaps), scrollMs: scroll && stats(scroll) }));
  await context.close();
}

try {
  for (const profile of profiles) {
    if (!process.env.PROFILE_WIDTH || profile.width === Number(process.env.PROFILE_WIDTH))
      await sample(profile);
  }
} finally {
  await browser.close();
}
