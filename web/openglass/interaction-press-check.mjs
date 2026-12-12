// Synthetic held presses, cancellation and stationary values. No form submission.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

const browser = await launchTestBrowser();
const qs = '[data-key="overview-receive"]';

async function held(page, selector) {
  const button = page.locator(selector).first();
  const read = () => button.evaluate(n => {
    const { x, y, width, height } = n.getBoundingClientRect();
    return { position: [x, y, width, height], shadow: getComputedStyle(n).boxShadow };
  });
  await page.mouse.move(1, 1);
  await page.waitForTimeout(300);
  const rest = await read();
  await button.hover();
  await page.waitForTimeout(300);
  const before = await read();
  const still = await button.screenshot();
  await page.mouse.down();
  await settleOverview(page);
  const down = await read();
  const pressed = await button.screenshot();
  assert.deepEqual(down.position, before.position, "Moving hit target " + selector);
  assert.notEqual(down.shadow, before.shadow, "Missing rim " + selector);
  assert.ok(!pressed.equals(still), "Missing painted press state");
  assert.equal(await button.evaluate(n => n.matches(":active")), true);
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await settleOverview(page);
  assert.ok(await page.locator('#panel-overview').isVisible());
  await page.waitForFunction(({ selector, shadow }) => {
    const n = document.querySelector(selector);
    return n && !n.matches(":active") && getComputedStyle(n).boxShadow === shadow;
  }, { selector, shadow: rest.shadow }, { timeout: 2000 });
  assert.equal((await read()).shadow, rest.shadow, "Pressure stuck " + selector);
  assert.equal(await page.locator('.receive-unified').count(), 0);
  assert.equal(await page.locator('.privacy-mode-toggle').getAttribute('aria-pressed'), "false");
}

async function stationary(page) {
  return page.evaluate(() => {
    const documents = ".portfolio-chart-value,.money,.amount,.receive-asset,.qr,.transaction-receipt";
    const changing = node => node.matches(documents) || node.querySelector(documents)
      || node.closest(".qr");
    return document.getAnimations().filter(anim => {
      const n = anim.effect?.target;
      if (!n || !changing(n)) return false;
      const props = ["transform", "translate", "scale", "rotate"];
      if (n.closest(".qr") || n.querySelector(".qr")) props.push("clipPath", "opacity");
      return anim.effect.getKeyframes().some(k => props.some(prop => prop in k));
    }).map(anim => anim.animationName || anim.transitionProperty || "script");
  });
}

async function exercise(width, reducedMotion) {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 },
    reducedMotion });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", e => errors.push(e.name));
  page.setDefaultTimeout(10000);
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  const nav = width < 600 ? "data-tab-bar-nav" : "data-sidebar-nav";
  const activity = "[" + nav + "=activity]", home = "[" + nav + "=overview]";
  for (const selector of [qs, '.privacy-mode-toggle', activity]) await held(page, selector);
  const details = page.locator(".asset-note").filter({ has: page.locator(".money") }).first();
  const summary = details.locator("summary").first();
  await summary.click();
  await details.locator(".asset-note-body:popover-open").waitFor();
  assert.deepEqual(await stationary(page), [], "Balance breakdown moved");
  await page.keyboard.press("Escape");
  await details.locator(".asset-note-body").waitFor({ state: "hidden" });
  for (const selector of [activity, home, qs]) {
    await page.locator(selector).first().click();
    await settleOverview(page);
    if (selector !== qs) assert.equal(await page.locator(selector).first().getAttribute("aria-current"), "page");
    assert.deepEqual(await stationary(page), [], "Financial content moved after " + selector);
  }
  const code = page.locator(".receive-unified .qr").first();
  if (!await code.isVisible()) await page.locator('[data-key="receive-qr-zec"]').click();
  await code.waitFor();
  assert.deepEqual(await stationary(page), [], "QR must appear intact");
  await page.keyboard.press("Escape");
  await page.locator(".receive-unified").waitFor({ state: "detached" });
  await page.locator(qs).focus();
  await page.keyboard.down("Space");
  await settleOverview(page);
  assert.equal(await page.locator(".receive-unified").count(), 0);
  await page.keyboard.up("Space");
  await page.locator(".receive-unified").waitFor();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("Escape");
  await page.locator(".receive-unified").waitFor({ state: "detached" });
  assert.equal(await page.locator(qs).evaluate(n => document.activeElement === n), true);
  assert.deepEqual(errors, []);
  console.log("Press, cancellation, navigation and Escape", width, reducedMotion, "passed");
  await context.close();
}
// Verify the shipped selector shapes against their original predicates for
// empty, singleton, pair and larger groups, including first/last positions.
async function selectors() {
  const page = await browser.newPage();
  const checks = await page.evaluate(() => {
    const pairs = [
      [".lg-dialog-actions:has(> :nth-child(3)) > *",
        ".lg-dialog-actions > :is(:nth-child(n+3), :nth-last-child(n+3), :where(:nth-child(2)):nth-last-child(2))"],
      [".lg-scroll:has(> .lg-scroll-edge[data-bar]) > :first-child",
        ".lg-scroll > :first-child:is(.lg-scroll-edge[data-bar], :has(~ .lg-scroll-edge[data-bar]))"],
      [".card-head:has(>.icon-btn:last-child)>:first-child",
        ".card-head>:first-child:is(.icon-btn:last-child,:has(~.icon-btn:last-child))"],
      [".drawer-foot:has(>.btn.primary)>*",
        ".drawer-foot>:is(.btn.primary, .btn.primary ~ *, :has(~.btn.primary))"],
    ];
    let count = 0;
    const root = document.createElement("div");
    root.className = "lg-dialog-actions lg-scroll card-head drawer-foot";
    for (let n = 0; n <= 8; n++) for (let position = -1; position < n; position++) {
      root.replaceChildren();
      for (let j = 0; j < n; j++) {
        const child = document.createElement("button");
        if (j === position) {
          child.className = "lg-scroll-edge icon-btn btn primary";
          child.dataset.bar = "";
        }
        root.append(child);
      }
      for (const [before, after] of pairs) {
        const a = [...root.querySelectorAll(before)], b = [...root.querySelectorAll(after)];
        if (a.length !== b.length || a.some((node, i) => node !== b[i])) throw Error(after);
        count++;
      }
    }
    return count;
  });
  assert.equal(checks, 180);
  await page.close();
}

try {
  await selectors();
  for (const width of [390, 1440]) for (const mode of ["reduce", "no-preference"])
    await exercise(width, mode);
} finally { await browser.close(); }
