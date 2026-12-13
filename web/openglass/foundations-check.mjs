// Shared controls and rail layout on the real renderers, with synthetic wallet state.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { assertViewport } from "./states-viewport.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("foundations");
const browser = await launchTestBrowser();
const sizes = [[320, 568], [390, 844], [768, 1024], [1024, 600], [1280, 720], [1440, 900]];

function luminance(color) {
  assert.match(color, /^rgb\(/, "Contrast measurement needs an opaque computed color");
  const channels = color.match(/[\d.]+/g).map(number => Number(number) / 255);
  const [r, g, b] = channels.map(channel => channel <= 0.04045
    ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

async function capture(page, name, width, theme) {
  await page.screenshot({ path: resolve(output, `${name}-${width}-${theme}.png`), animations: "disabled" });
}

try {
  for (const [width, height] of sizes) for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme,
      reducedMotion: "reduce", serviceWorkers: "block", hasTouch: width < 761 });
    const page = await context.newPage(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await overviewFixture(context, page);
      await page.evaluate(async ({ theme, funded }) => {
        document.documentElement.dataset.theme = theme;
        if (funded) {
          const { curChain } = await import("/app-chain.js");
          curChain().bal.spendable = 100000000;
          (await import("/app-loop.js")).draw();
        }
      }, { theme, funded: width > 320 });
      await settleOverview(page);
      const hero = page.locator("#panel-overview .overview-hero");
      const primaryAction = hero.locator(".overview-actions button.primary");
      const receive = hero.getByRole("button", { name: "Receive", exact: true });
      const swap = hero.getByRole("button", { name: "Swap", exact: true });
      await page.keyboard.press("Tab");
      await primaryAction.focus();

      const visuals = await hero.evaluate(node => {
        const surface = getComputedStyle(node);
        const buttons = [...node.querySelectorAll(".overview-actions button")].map(button => {
          const style = getComputedStyle(button), box = button.getBoundingClientRect();
          return { height: box.height, fits: button.scrollWidth <= button.clientWidth + 1,
            fontSize: parseFloat(style.fontSize),
            primary: button.classList.contains("primary"), focus: button.matches(":focus-visible"),
            outline: style.outlineColor,
            outlineWidth: parseFloat(style.outlineWidth), border: style.borderTopColor };
        });
        return { background: surface.backgroundColor, paint: surface.backgroundImage, buttons };
      });
      const description = `${width} × ${height} ${theme}`;
      assert.equal(visuals.paint, "none", `${description}: opaque, even balance surface`);
      assert.equal(visuals.buttons.length, 3, `${description}: three distinct money actions`);
      for (const button of visuals.buttons) {
        assert.ok(button.fits, `${description}: full action label`);
        assert.ok(button.height >= 48 && button.fontSize >= 14, `${description}: full action size`);
      }
      const primary = visuals.buttons.find(button => button.primary);
      const secondary = visuals.buttons.filter(button => !button.primary);
      assert.ok(primary.focus && primary.outlineWidth >= 2, `${description}: visible keyboard focus`);
      assert.ok(contrast(primary.outline, visuals.background) >= 3, `${description}: focus contrast`);
      for (const button of secondary)
        assert.ok(contrast(button.border, visuals.background) >= 3, `${description}: action boundary contrast`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        `${description}: no document overflow`);
      await assertViewport(page, description + " overview");
      await capture(page, "overview-focus", width, theme);

      await receive.press("Enter");
      await page.getByRole("dialog", { name: /receive/i }).waitFor();
      await assertViewport(page, description + " receive");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog", { name: /receive/i }).waitFor({ state: "detached" });
      assert.equal(await receive.evaluate(node => node === document.activeElement), true,
        `${description}: closing Receive restores its trigger`);
      await swap.focus();
      assert.equal(await swap.evaluate(node => node.matches(":focus-visible")), true);

      if (width > 760) {
        const nav = page.getByRole("navigation", { name: "Sections" });
        const enterprise = nav.getByRole("button", { name: "Business access", exact: true });
        await enterprise.focus();
        const reach = await enterprise.evaluate(node => {
          const rail = node.closest("nav"), button = node.getBoundingClientRect(), bounds = rail.getBoundingClientRect();
          const nestedScroll = [...rail.querySelectorAll(".side-section-items")].some(group =>
            ["auto", "scroll"].includes(getComputedStyle(group).overflowY) && group.scrollHeight > group.clientHeight + 1);
          return { nestedScroll, scrollOwner: getComputedStyle(rail).overflowY,
            asideOverflow: getComputedStyle(rail.closest(".side")).overflowY,
            reachable: button.top >= Math.max(0, bounds.top) - 1 && button.bottom <= Math.min(innerHeight, bounds.bottom) + 1 };
        });
        assert.deepEqual(reach, { nestedScroll: false, scrollOwner: "auto", asideOverflow: "visible", reachable: true },
          `${description}: one scroll owner and reachable Enterprise action`);
        await capture(page, "wallet-rail-focus", width, theme);
      }
      if (width === 1440) {
        await page.emulateMedia({ forcedColors: "active" });
        await primaryAction.focus();
        assert.ok(await primaryAction.evaluate(node => getComputedStyle(node).outlineStyle !== "none"),
          `${description}: keyboard ring survives forced colors`);
      }
      assert.deepEqual(errors, [], `${description}: no page errors`);
    } finally { await context.close(); }
  }
  console.log(`Shared foundations verified in ${sizes.length * 2} viewport/theme cases.`);
} finally { await browser.close(); }
