// Local, unfunded interactions. Sample browser frame scheduling and Event Timing.
// No screen or wallet data is recorded. Chromium quantizes Event Timing in 8 ms steps.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../solspike/harness/overview-redesign-fixture.mjs";

const runs = Number(process.argv[2] ?? 10);
assert.ok(Number.isInteger(runs) && runs >= 1 && runs <= 100);
const browser = await launchTestBrowser("chromium");
const p95 = values => [...values].sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1];

async function prepare(page) {
  await page.evaluate(async () => {
    (await import("/app-engine.js")).setZ({ normalizeAddress: a => a });
    const { state } = await import("/app-state.js");
    state.groups = [state.g];
    (await import("/app-loop.js")).draw();
  });
  await settleOverview(page);
  return page.evaluate(async () => {
    window.interactionTimes = [];
    new PerformanceObserver(list => {
      for (const { name, startTime, duration } of list.getEntries()) {
        if (name === "pointerdown" || name === "click")
          window.interactionTimes.push({ name, startTime, duration });
      }
    }).observe({ type: "event", durationThreshold: 16 });
    const gaps = [];
    let last = await new Promise(requestAnimationFrame);
    for (let i = 0; i < 30; i++) {
      const now = await new Promise(requestAnimationFrame);
      gaps.push(now - last);
      last = now;
    }
    return gaps.sort((a, b) => a - b)[14];
  });
}

function arm({ target, source }) {
  const button = document.querySelector(source);
  const surface = () => {
    const s = getComputedStyle(button);
    return [s.backgroundColor, s.boxShadow, s.borderColor, s.outlineColor].join("|");
  };
  const still = surface();
  const gaps = [], activeGaps = [];
  let previous, start, click, press, usable, firstFrame, drawing = false;
  function inMotion() {
    return document.getAnimations().some(animation => {
      const timing = animation.effect?.getTiming();
      return timing && timing.iterations !== Infinity
        && (animation.pending || animation.playState === "running");
    });
  }
  const longTasks = [];
  const monitor = new PerformanceObserver(list => {
    for (const e of list.getEntries()) if (e.startTime >= start) longTasks.push(e.duration);
  });
  monitor.observe({ type: "longtask" });
  const onDown = e => { if (e.isTrusted && button.contains(e.target)) start = e.timeStamp; };
  const onClick = e => { if (e.isTrusted && button.contains(e.target)) click = e.timeStamp; };
  document.addEventListener("pointerdown", onDown, { capture: true, once: true });
  document.addEventListener("click", onClick, { capture: true, once: true });
  function available(node) {
    if (!node || node.disabled || !node.checkVisibility({ checkOpacity: true })) return false;
    const r = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }
  window.visibleAction = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error("Missing trusted input for " + source)), 3000);
    function frame(t) {
      // Keep the original fixed window for comparison. Separately count intervals
      // intersecting press feedback, route work or finite visible animation.
      if (start && previous) {
        gaps.push(t - previous);
        const animating = inMotion();
        if (drawing || animating || !firstFrame || click && (!usable || previous < click + usable))
          activeGaps.push(t - previous);
        drawing = animating;
      }
      previous = t;
      if (start && !click && !press && surface() !== still) press = performance.now() - start;
      if (press !== undefined && firstFrame === undefined && t >= start + press)
        firstFrame = performance.now() - start;
      if (click && !usable && available(document.querySelector(target))) usable = performance.now() - click;
      if (!click || t < click + 420) return requestAnimationFrame(frame);
      clearTimeout(timeout);
      const event = window.interactionTimes.find(e =>
        e.name === "pointerdown" && Math.abs(e.startTime - start) < 1);
      const response = window.interactionTimes.find(e =>
        e.name === "click" && Math.abs(e.startTime - click) < 1);
      monitor.disconnect();
      resolve({ gaps, activeGaps, press, usable, firstFrame, longTasks, downMs: event?.duration, clickMs: response?.duration });
    }
    requestAnimationFrame(frame);
  });
}

async function trial(page, source, target) {
  const control = page.locator(source).first();
  await control.scrollIntoViewIfNeeded();
  await control.hover();
  await page.waitForTimeout(220);
  await page.evaluate(arm, { source, target });
  await page.mouse.down();
  await page.waitForTimeout(85);
  await page.mouse.up();
  const result = await page.evaluate(() => window.visibleAction);
  assert.ok(result.gaps.length > 1 && result.usable >= 0, "No usable target for " + source);
  assert.ok(result.press >= 0 && result.firstFrame >= result.press, "No pressed frame " + source);
  return result;
}

function report(width, interval, journey, visits) {
  const gaps = visits.flatMap(v => v.gaps);
  const missed = gaps.reduce((sum, dt) => sum + Math.max(0, Math.round(dt / interval) - 1), 0);
  const active = visits.flatMap(v => v.activeGaps);
  const lost = active.reduce((sum, dt) => sum + Math.max(0, Math.round(dt / interval) - 1), 0);
  const metric = key => visits.map(v => v[key]).filter(Number.isFinite);
  console.log(JSON.stringify({ width, interval, journey, visits: visits.length,
    missed, observed: gaps.length, percent: 100 * missed / (gaps.length + missed),
    lost, active: active.length, activePercent: 100 * lost / (active.length + lost),
    feedback: metric("press").length, feedbackP95: p95(metric("press")),
    longTasks: visits.flatMap(v => v.longTasks), paintedBoundP95: p95(metric("firstFrame")),
    usableP95: p95(metric("usable")), down: metric("downMs"), click: metric("clickMs") }));
}

async function run(width) {
  const context = await browser.newContext({
    viewport: { width, height: width < 600 ? 844 : 900 }, reducedMotion: "no-preference",
  });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", e => errors.push(e.name));
  page.setDefaultTimeout(9000);
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  const interval = await prepare(page);
  const nav = width < 600 ? "data-tab-bar-nav" : "data-sidebar-nav";
  const privacy = ".privacy-mode-toggle";
  const results = { hide: [], reveal: [], receive: [], activity: [], home: [] };
  for (let i = 0; i < runs; i++) {
    results.hide.push(await trial(page, privacy, privacy + '[aria-pressed="true"]'));
    results.reveal.push(await trial(page, privacy, privacy + '[aria-pressed="false"]'));
    results.receive.push(await trial(page, '[data-key="overview-receive"]',
      '.receive-unified [data-key="receive-qr-zec"]'));
    await page.keyboard.press("Escape");
    await page.locator(".receive-unified").waitFor({ state: "detached" });
    results.activity.push(await trial(page, "[" + nav + "=activity]", "#panel-activity"));
    results.home.push(await trial(page, "[" + nav + "=overview]", '[data-key="overview-receive"]'));
  }
  assert.deepEqual(errors, []);
  for (const [journey, visits] of Object.entries(results)) report(width, interval, journey, visits);
  await context.close();
}

try {
  console.log(browser.version());
  for (const width of [390, 1440]) await run(width);
} finally { await browser.close(); }
