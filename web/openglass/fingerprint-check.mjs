// The studio still and interactive mesh share one silhouette on the actual welcome surface.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

const output = browserOutput("sculpture");
const browser = await launchTestBrowser();
async function probe(width, theme) {
  const phone = width === 390;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 960 }, colorScheme: theme,
    hasTouch: phone, reducedMotion: "no-preference",
  });
  const errors = [], requests = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", e => errors.push(e.name));
    page.on("request", r => requests.push(new URL(r.url()).pathname));
    await overviewFixture(context, page, { staticChain: true });
    const supports = await page.evaluate(async () => {
      const { state, ui } = await import("/app-state.js");
      (await import("/app-engine.js")).setZ({});
      (await import("/app-groups.js")).setDb({});
      Object.assign(state, { g: null, gid: null, groups: [] });
      ui.tab = "overview";
      (await import("/app-loop.js")).draw();
      const gl = document.createElement("canvas").getContext("webgl");
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
      return !!gl;
    });
    const art = page.locator(".welcome-brand .home-hero-art");
    const canvas = page.locator(".welcome-brand canvas.home-hero-portrait");
    const host = page.locator(".welcome-brand");
    await art.evaluate(img => img.decode());
    assert.equal(await art.getAttribute("src"), "/assets/brand/fingerprint.webp");
    await settleOverview(page);
    if (supports) {
      await canvas.waitFor({ timeout: 8000 });
      await page.waitForFunction(async () => {
        const { startHomepageMotion } = await import("/homepage-motion.js");
        return startHomepageMotion(document).frame === 0;
      });
      const first = await host.screenshot({ path: resolve(output, theme + "-rest.png") });
      const rect = await host.boundingBox();
      const x = rect.x + rect.width * .84, y = rect.y + rect.height * .35;
      if (phone) await page.touchscreen.tap(x,y);
      else await page.mouse.move(x,y);
      await page.waitForFunction(async () => {
        const { startHomepageMotion } = await import("/homepage-motion.js");
        const controller = startHomepageMotion(document);
        return controller.frame !== 0;
      });
      await page.waitForTimeout(phone ? 400 : 560);
      const turn = await host.screenshot({ path: resolve(output, theme + "-turn.png") });
      assert.ok(!first.equals(turn), "the sculpture responds to input");
      await page.screenshot({ path: resolve(output, theme + "-page.png") });
      await canvas.evaluate(el => el.getContext("webgl").getExtension("WEBGL_lose_context")
        ?.loseContext());
      await canvas.waitFor({ state: "detached" });
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await settleOverview(page);
    await host.screenshot({ path: resolve(output, theme + "-still.png") });
    assert.ok(await art.evaluate(img => img.naturalWidth === 1024
      && getComputedStyle(img).opacity === "1"));
    assert.deepEqual(requests.filter(path => path.includes("hero-zebra")), []);
    assert.deepEqual(errors, []);
    console.log(width, theme, supports ? "mesh, interaction and fallback" : "static fallback");
  } finally { await context.close(); }
}
try {
  await probe(1440, "dark");
  await probe(390, "light");
} finally { await browser.close(); }
