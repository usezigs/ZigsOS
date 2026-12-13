// Pointer sheen and plan controls, using an isolated renderer with synthetic wallet state.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser }
  from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview }
  from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
const output = browserName === "chromium" ? browserOutput("plan-card-light") : null;
const lit = ".plan-card[data-plan-light]";
const price = ".plan-price";
const sheen = ".plan-card-light-sheen";
const nextFrame = (page) => page.evaluate(() =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

async function point(page, card, offset = 4) {
  const heading = card.getByRole("heading", { level: 2 });
  await heading.evaluate(node => node.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }));
  await nextFrame(page);
  const box = await heading.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + offset, box.y + box.height / 2);
  await nextFrame(page);
}

async function light(page, card, offset) {
  await point(page, card, offset);
  assert.equal(await card.getAttribute("data-plan-light"), "");
}

async function expectDarkPointer(page, pro, enterprise) {
  await light(page, pro);
  assert.equal(await pro.locator(sheen).evaluate((el) => !!el.style.transform), true);
  const first = await pro.locator(sheen).evaluate((el) => el.style.transform);
  await light(page, pro, 20);
  assert.notEqual(await pro.locator(sheen).evaluate((el) => el.style.transform), first);
  assert.equal(await pro.getAttribute("data-edge-light"), null);
  assert.equal(await pro.evaluate((el) => getComputedStyle(el, "::before").animationName), "none");
  assert.equal(await pro.evaluate((el) => getComputedStyle(el, "::after").opacity), "0.07");

  await light(page, enterprise);
  assert.equal(await page.locator(lit).count(), 1);
  assert.equal(await enterprise.getAttribute("data-plan-light"), "");
  assert.equal(await pro.locator(sheen).evaluate((el) => el.style.transform), "");
  assert.equal(await enterprise.getAttribute("data-edge-light"), null);

  await page.locator(".plan-cards").dispatchEvent("scroll");
  assert.equal(await page.locator(lit).count(), 0);
  await light(page, enterprise, 14);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  assert.equal(await page.locator(lit).count(), 0);
  await light(page, enterprise, 20);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide",
    { persisted: true })));
  assert.equal(await page.locator(lit).count(), 0);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow",
    { persisted: true })));
  assert.equal(await page.locator(lit).count(), 0);

  await light(page, enterprise, 18);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await point(page, enterprise, 10);
  assert.equal(await page.locator(lit).count(), 0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  assert.equal(await page.locator(lit).count(), 0);

  if (browserName === "chromium") {
    await light(page, pro);
    await page.evaluate(() => {
      Object.defineProperty(navigator.connection, "saveData", { configurable: true, value: true });
      navigator.connection.dispatchEvent(new Event("change"));
    });
    await point(page, pro, 10);
    assert.equal(await page.locator(lit).count(), 0);
    await page.evaluate(() => {
      delete navigator.connection.saveData;
      navigator.connection.dispatchEvent(new Event("change"));
    });
    await light(page, pro, 20);
    await page.emulateMedia({ forcedColors: "active" });
    await point(page, pro, 10);
    assert.equal(await page.locator(lit).count(), 0);
    await page.emulateMedia({ forcedColors: "none" });
  }
  await light(page, pro, 14);
  await pro.dispatchEvent("pointermove", { pointerType: "touch", bubbles: true });
  assert.equal(await page.locator(lit).count(), 0);

  await light(page, pro, 20);
  const former = await pro.elementHandle();
  assert.ok(former);
  await page.evaluate(async () => (await import("/app-loop.js")).draw());
  await nextFrame(page);
  assert.equal(await former.evaluate((el) => el.hasAttribute("data-plan-light")), false);
  assert.equal(await page.locator(lit).count(), 0);
  await former.dispose();
}

try {
  for (const [width, height] of [[1440, 900], [320, 568]]) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: "dark" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(async () => {
      document.documentElement.dataset.walletPlans = "1";
      document.documentElement.dataset.theme = "dark";
      // The Plans view needs a synthetic wallet, with no chain refresh on focus.
      (await import("/app-chain.js")).setChain(null);
      (await import("/app-state.js")).ui.tab = "feature-plans";
      (await import("/app-loop.js")).draw();
    });
    await settleOverview(page);
    const pro = page.locator('.plan-card[data-plan-tier="pro"]');
    const enterprise = page.locator('.plan-card[data-plan-tier="enterprise"]');
    const upgrade = pro.getByRole("button", { name: "Upgrade to Pro", exact: true });
    assert.equal(await upgrade.isDisabled(), true);
    assert.equal(await pro.locator(price).innerText(), "1 SOL / month · up to 10 wallets · Free on Seeker");
    const contact = enterprise.getByRole("link", { name: "Contact sales", exact: true });
    // The entrance transform also moves the price. Measure pointer effects after it ends.
    await enterprise.evaluate(async card => {
      const entrances = card.getAnimations().filter(a => a.animationName === "zigs-rise-in");
      await Promise.all(entrances.map(a => a.finished));
    });
    await contact.focus();
    await light(page, enterprise);
    assert.equal(await contact.evaluate((el) => document.activeElement === el), true);
    const before = await enterprise.locator(price).boundingBox();
    await light(page, enterprise, 12);
    assert.deepEqual(await enterprise.locator(price).boundingBox(), before);
    await page.waitForFunction(() => {
      const rim = document.querySelector(".plan-card[data-plan-light] > .plan-card-light");
      if (!rim) return false;
      const style = getComputedStyle(rim);
      return style.opacity === "1" && style.pointerEvents === "none" && style.maskImage !== "none";
    });
    if (output) await page.screenshot({ path: resolve(output, `plans-dark-${width}.png`) });

    await expectDarkPointer(page, pro, enterprise);
    await light(page, pro);
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await point(page, pro, 10);
    assert.equal(await page.locator(lit).count(), 0);
    assert.equal(await pro.locator(".plan-card-light").evaluate((el) =>
      getComputedStyle(el).display), "none");
    if (output) await page.screenshot({ path: resolve(output, `plans-light-${width}.png`) });
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log("Plan-card light: pointer, preferences, layout, focus and redraw checks passed");
} finally { await browser.close(); }
