// Exercise real onboarding presentation in disposable browser contexts with no wallet creation.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
const output = browserOutput("onboarding-motion");
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function journey({ width, height, theme, reducedMotion, forcedColors, reduceTransparency }) {
  const context = await browser.newContext({
    viewport: { width, height }, colorScheme: theme, reducedMotion, forcedColors,
  });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    page.setDefaultTimeout(7000);
    if (reduceTransparency) {
      const client = await context.newCDPSession(page);
      await client.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
      });
    }
    await page.addInitScript(() => {
      globalThis.onboardingAnimationEvidence = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const lens = this.matches(".intent-progress > .setup-progress-active");
        const example = this.matches(".intent-approval-example [data-education-mark]");
        if (lens || example) globalThis.onboardingAnimationEvidence.push({
          kind: lens ? "lens" : "example",
          stage: document.querySelector(".intent-progress")?.dataset.activeStep,
        });
        return animate.apply(this, args);
      };
    });
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(async (theme) => {
      const { state, ui } = await import("/app-state.js");
      (await import("/app-engine.js")).setZ({});
      (await import("/app-groups.js")).setDb({});
      Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
      ui.tab = "overview";
      Object.assign(document.documentElement.dataset, { theme, walletPlans: "0" });
      (await import("/app-loop.js")).draw();
    }, theme);
    const preferences = await page.evaluate(() => ({
      reduced: matchMedia("(prefers-reduced-motion:reduce)").matches,
      forced: matchMedia("(forced-colors:active)").matches,
      transparent: matchMedia("(prefers-reduced-transparency:reduce)").matches,
    }));
    assert.equal(preferences.reduced, reducedMotion === "reduce");
    if (forcedColors) assert.ok(preferences.forced, "Chromium applies forced colors");
    if (reduceTransparency) assert.ok(preferences.transparent, "Chromium applies reduced transparency");
    const motion = !preferences.reduced && !preferences.forced;
    const evidence = () => page.evaluate(() => globalThis.onboardingAnimationEvidence.slice());
    const firstFrame = async (kind, stage) => {
      if (motion) {
        await page.waitForFunction(({ kind, stage }) => globalThis.onboardingAnimationEvidence
          .some(event => event.kind === kind && event.stage === stage), { kind, stage });
      } else {
        await settleOverview(page);
        assert.ok(!(await evidence()).some(event => event.kind === kind && event.stage === stage),
          kind + " stays static with the current preferences");
      }
    };

    await button(page, "Create a wallet").press("Enter");
    await button(page, "My Team").press("Enter");
    await page.locator("#people-count").selectOption("3");
    await button(page, "Choose approval rule").press("Enter");
    await page.locator('[data-key="rule-3-2"]').check();
    const nav = page.locator(".intent-progress");
    const lens = nav.locator(":scope > .setup-progress-active");
    const example = page.locator(".intent-approval-example");
    assert.equal(await nav.locator('[aria-current="step"]').innerText(), "Approval rule");
    assert.equal(await lens.getAttribute("aria-hidden"), "true");
    assert.equal(await example.evaluate(node => node.open), false);
    assert.ok(!(await evidence()).some(event => event.kind === "example"), "the closed example never plays");
    const exampleToggle = example.getByText("See an approval example", { exact: true });
    await exampleToggle.press("Enter");
    await example.getByText("Example approvals", { exact: true }).waitFor();
    assert.equal(await example.locator(".example-selected").count(), 2);
    await firstFrame("example", "0");
    if (motion && !reduceTransparency) {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForFunction(() => [...document.querySelectorAll(".intent-approval-example [data-education-mark]")]
        .every(mark => mark.getAnimations().length === 0));
      await page.emulateMedia({ reducedMotion: reducedMotion });
    }
    await settleOverview(page);
    const before = await evidence();
    await page.evaluate(async () => (await import("/app-loop.js")).draw());
    await settleOverview(page);
    assert.equal(await example.evaluate(node => node.open), true, "an ordinary redraw retains the disclosure");
    assert.deepEqual(await evidence(), before, "an ordinary redraw does not replay the illustration or lens");
    const prefix = [width, theme, preferences.reduced ? "reduced" : preferences.forced ? "forced"
      : preferences.transparent ? "opaque" : "motion"].join("-");
    await page.screenshot({ path: resolve(output, "approval-example-" + prefix + ".png"), animations: "disabled" });
    await exampleToggle.press("Enter");

    await button(page, "Use this arrangement").press("Enter");
    await page.getByRole("heading", { name: "Get your devices ready", exact: true }).waitFor();
    assert.equal(await nav.locator('[aria-current="step"]').innerText(), "Protect this browser");
    assert.equal(await nav.getAttribute("data-active-step"), "1");
    await firstFrame("lens", "1");
    if (preferences.transparent || preferences.forced) {
      assert.equal(await nav.evaluate(node => getComputedStyle(node).backdropFilter), "none",
        "the setup rail offers an opaque preference fallback");
    }
    await settleOverview(page);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1
      && [...document.querySelectorAll(".dialog")].every(node => node.scrollWidth <= node.clientWidth + 1)));
    assert.ok(await button(page, "Protect this device").evaluate(node => {
      const { top, bottom } = node.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight;
    }), "browser protection fits in the viewport");
    await page.screenshot({ path: resolve(output, "prepare-" + prefix + ".png"), animations: "disabled" });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

try {
  for (const [width, height, theme] of [[390, 844, "light"], [1440, 900, "dark"]]) {
    for (const reducedMotion of ["no-preference", "reduce"]) {
      await journey({ width, height, theme, reducedMotion });
    }
  }
  if (browserName === "chromium") {
    const desktop = { width: 1440, height: 900, theme: "dark", reducedMotion: "no-preference" };
    await journey({ ...desktop, forcedColors: "active" });
    await journey({ ...desktop, reduceTransparency: true });
  }
  console.log("Setup stage motion and Team example verified with normal and reduced motion at mobile and desktop widths."
    + (browserName === "chromium" ? " Forced colors and reduced transparency verified." : ""));
} finally {
  await browser.close();
}
