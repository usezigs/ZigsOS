// Sample visible frames during rapid route changes. Synthetic, unchanging wallet only.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../solspike/harness/overview-redesign-fixture.mjs";

async function check(browser, width) {
  const phone = width === 390;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    colorScheme: phone ? "light" : "dark", reducedMotion: "no-preference",
  });
  const errors = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", e => errors.push(e.name));
    await overviewFixture(context, page, { messaging: true, staticChain: true });
    await settleOverview(page);
    const nav = phone ? "#tabbar-" : "#tab-";
    const header = page.locator(".wallet-context-header");
    await header.evaluate(node => {
      const samples = [];
      let id;
      function frame() {
        const { x, y, width, height } = node.getBoundingClientRect();
        samples.push([x, y, width, height]);
        id = requestAnimationFrame(frame);
      }
      frame();
      window.finishHeaderSample = () => {
        cancelAnimationFrame(id);
        return samples;
      };
    });
    for (const route of ["activity", "overview", "activity", "overview"]) {
      await page.locator(nav + route).press("Enter");
      await page.locator("#panel-" + route + ":focus").waitFor();
      await settleOverview(page);
    }
    await page.waitForTimeout(450);
    const samples = await page.evaluate(() => window.finishHeaderSample());
    const drift = Math.max(...samples.map(rect => Math.max(...rect.map((n, i) =>
      Math.abs(n - samples[0][i])))));
    assert.ok(samples.length > 8 && drift <= 1, JSON.stringify({ width, drift }));
    assert.equal(await page.locator(nav + 'overview[aria-current="page"]').count(), 1);
    if (!phone) {
      const aligned = await page.locator(".sidebar-active-marker").evaluate(node => {
        const marker = node.getBoundingClientRect();
        const active = document.querySelector("#tab-overview").getBoundingClientRect();
        return marker.height > 0 && marker.y >= active.y && marker.bottom <= active.bottom;
      });
      assert.ok(aligned, "Interrupted marker must end at Home");
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ width, frames: samples.length, drift }));
  } finally { await context.close(); }
}

const browser = await launchTestBrowser();
try {
  for (const width of [390, 1440]) await check(browser, width);
} finally { await browser.close(); }
