// Exercise the real wallet renderer with synthetic balances and no external checkout.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

const objects = {
  overview: [".overview-approvals .transaction-empty-plate", "approvals"],
  portfolio: [".pa-card > [role=status]", "portfolio"],
  send: [".send-page-heading", "send", "::after"],
  requests: [".business-page-title", "receipt"],
  swap: [".swap-titleline", "swap"],
  approvals: [".state-art", "approvals"],
  activity: [".state-art", "activity"],
  recipients: [".state-art", "contacts"],
  settings: [".setting-security", "security", null],
  recovery: [".security-emblem", "security"],
  "recovery-files": [".business-page-title", "recovery"],
  "connected-sites": [".connected-sites-art", "sites"],
};
const tabs = [...Object.keys(objects), "chats", "earn", "feature-plans",
  "feature-spend", "feature-spend-flexa", "feature-spend-giftcards"];
const browser = await launchTestBrowser();
const errors = [];

async function show(page, tab) {
  await page.evaluate(async tab => {
    const { ui } = await import("/app-state.js");
    Object.assign(ui, { tab, menu: false, spendOption: "cards" });
    (await import("/app-loop.js")).draw();
    window.scrollTo(0, 0);
  }, tab);
  await settleOverview(page);
  const name = tab === "chats" ? "messages" : tab.startsWith("feature-spend") ? "feature-spend" : tab;
  const panel = page.locator("#panel-" + name);
  assert.ok(await panel.isVisible(), tab);
  return panel;
}

async function checkArt(panel, [selector, name, pseudo = "::before"], reduced) {
  const target = panel.locator(selector).first();
  await target.waitFor({ state: "visible" });
  await target.evaluate((el, pseudo) => new Promise((resolve, reject) => {
    const start = performance.now();
    function ready() {
      if (getComputedStyle(el, pseudo).backgroundImage.includes("/assets/objects/")) resolve();
      else if (performance.now() - start > 2000) reject(new Error("Missing artwork " + el.className));
      else requestAnimationFrame(ready);
    }
    ready();
  }), pseudo);
  const result = await target.evaluate(async (el, pseudo) => {
    const style = getComputedStyle(el, pseudo);
    const image = new Image();
    const url = style.backgroundImage.match(/url\(["']?([^"')]+)/)?.[1];
    if (!url) return null;
    const visible = el.clientWidth > 0 && el.clientHeight > 0 && (!pseudo || style.content !== "none");
    const duration = style.transitionDuration;
    image.src = url;
    await image.decode();
    return { file: new URL(url).pathname, size: [image.naturalWidth, image.naturalHeight],
      visible, duration };
  }, pseudo);
  assert.equal(result?.file, "/assets/objects/" + name + ".webp", selector);
  assert.deepEqual(result.size, [480, 360]);
  assert.ok(result.visible, name);
  if (reduced) assert.equal(parseFloat(result.duration), 0, name);
}

async function checkHome(panel) {
  const gaps = await panel.locator(".transaction-empty-plate").evaluateAll(nodes =>
    nodes.map(icon => icon.nextElementSibling.getBoundingClientRect().left
      - icon.getBoundingClientRect().right));
  assert.equal(gaps.length, 2);
  assert.ok(gaps.every(gap => gap >= 4), "Home illustrations clear their labels");
}

async function checkShortcuts(page, panel, reduced) {
  for (const action of ["send", "swap", "earn"]) {
    const selector = '[data-portfolio-action="' + action + '"]';
    await checkArt(panel, [selector, action], reduced);
    const button = panel.locator(selector);
    assert.equal(await button.innerText().then(s => s.trim().toLowerCase()), action);
    if (action !== "send") continue;
    await page.keyboard.press("Tab");
    await button.focus();
    await page.waitForFunction(reduced => {
      const button = document.querySelector("[data-portfolio-action=send]");
      return (getComputedStyle(button, "::before").transform === "none") === reduced;
    }, reduced, { timeout: 2500 });
  }
}

async function check(width, height, colorScheme, reduced) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme,
    hasTouch: width < 800,
    reducedMotion: reduced ? "reduce" : "no-preference" });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", error => errors.push(error.name));
    await overviewFixture(context, page, { messaging: true, staticChain: true });
    await page.route("**/api/giftcards/products?*", route => route.fulfill({ json: { products: [] } }));
    for (const tab of tabs) {
      const panel = await show(page, tab);
      if (objects[tab]) await checkArt(panel, objects[tab], reduced);
      if (tab === "chats") {
        const target = width <= 760 ? ".messages-heading > div:first-child" : ".messages-thread .state-art";
        await checkArt(panel, [target, "chat"], reduced);
      }
      if (tab === "overview") await checkHome(panel);
      if (tab === "portfolio") await checkShortcuts(page, panel, reduced);
      if (tab === "feature-plans") {
        assert.equal(await panel.locator(".plan-card").count(), 3);
        const moving = await panel.locator(".plan-card").evaluateAll(cards =>
          cards.some(card => getComputedStyle(card).animationName !== "none"));
        assert.ok(!moving, "Plan prices and controls stay still");
      }
      if (tab === "earn") {
        const chart = panel.locator('.earn-chart-wrap[role="slider"]');
        await chart.press("Home");
        assert.equal(await chart.getAttribute("aria-valuenow"), "0");
        await chart.press("ArrowRight");
        assert.equal(await chart.getAttribute("aria-valuenow"), "1");
        await chart.press("End");
        assert.equal(await chart.getAttribute("aria-valuenow"), await chart.getAttribute("aria-valuemax"));
        assert.equal(await chart.getAttribute("aria-valuetext"), await chart.locator(".earn-scrub-pill").textContent());
        const pointsMatch = await chart.evaluate(el => {
          const path = el.querySelector(".earn-line-path");
          const end = path.getPointAtLength(path.getTotalLength());
          const dot = el.querySelector(".earn-hover-dot");
          return Math.hypot(end.x - dot.cx.baseVal.value, end.y - dot.cy.baseVal.value) < .1;
        });
        assert.ok(pointsMatch, "The marker follows the plotted endpoint");
        const overflow = await panel.locator(".earn-tab").evaluateAll(nodes =>
          nodes.some(el => el.scrollWidth > el.clientWidth + 2));
        assert.ok(!overflow, "Vault controls fit at " + width);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        tab + " overflow at " + width);
    }
    console.log("Section artwork", width, colorScheme, tabs.length, "views");
  } finally { await context.close(); }
}

try {
  await check(1440, 940, "dark", false);
  await check(768, 1024, "light", true);
  await check(390, 844, "light", true);
  await check(320, 568, "dark", true);
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
