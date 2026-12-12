// Sample visible frame intervals around real input with normal motion in a local fixture.
// This is a browser trace proxy, not a measurement of physical display presentation.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../solspike/harness/overview-redesign-fixture.mjs";

const browser = await launchTestBrowser();
const p95 = values => [...values].sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1];
async function prepare(page) {
  await page.evaluate(async () => {
    (await import("/app-engine.js")).setZ({ normalizeAddress: a => a });
    const { state } = await import("/app-state.js");
    Object.assign(state, { g: null, gid: null, wallet: null });
    (await import("/app-loop.js")).draw();
  });
  await settleOverview(page);
  return page.evaluate(async () => {
    const next = () => new Promise(requestAnimationFrame);
    const gaps = [];
    let last = await next();
    for (let i = 0; i < 30; i++) {
      const t = await next();
      gaps.push(t - last);
      last = t;
    }
    return gaps.sort((a, b) => a - b)[14];
  });
}

async function trial(page) {
  await page.evaluate(() => {
    window.sample = new Promise(resolve => {
      const frames = [];
      let start, click, usable, first, previous;
      const frame = t => {
        if (previous !== undefined && start !== undefined) frames.push(t - previous);
        previous = t;
        if (start !== undefined && first === undefined && t >= start) first = t;
        if (click !== undefined && usable === undefined) {
          const choice = document.querySelector('[data-key="ownership-personal"]');
          if (choice && !choice.disabled) {
            const box = choice.getBoundingClientRect();
            const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            if (choice.contains(top) && choice.checkVisibility({ checkOpacity: true })) usable = t;
          }
        }
        if (start === undefined || t < start + 450) requestAnimationFrame(frame);
        else resolve({ frames, response: first - start, usable: usable - click });
      };
      requestAnimationFrame(frame);
      document.addEventListener("pointerdown", e => { start = e.timeStamp; }, { once: true });
      document.addEventListener("click", e => { click = e.timeStamp; }, { once: true });
    });
  });
  await page.locator('[data-key="wallet-new-tile"]').click();
  const result = await page.evaluate(() => window.sample);
  assert.ok(result.frames.length > 1 && Number.isFinite(result.usable) && result.usable >= 0);
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await settleOverview(page);
  return result;
}

try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: "no-preference" });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(10000);
    page.on("pageerror", e => errors.push(e.name));
    await overviewFixture(context, page);
    const interval = await prepare(page);
    assert.ok(interval > 0);
    const trials = [];
    for (let i = 0; i < 10; i++) trials.push(await trial(page));
    const gaps = trials.flatMap(t => t.frames);
    const missed = gaps.reduce((sum, dt) => sum + Math.max(0, Math.round(dt / interval) - 1), 0);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ viewport, engine: browser.version(), interval,
      missed, observed: gaps.length, missedPercent: 100 * missed / (gaps.length + missed),
      nextFrameP95: p95(trials.map(t => t.response)), usableP95: p95(trials.map(t => t.usable)),
      trials }));
    await context.close();
  }
} finally {
  await browser.close();
}
