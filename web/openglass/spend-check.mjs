// Isolated Spend UI. Never sign in, handle credentials or request an invoice.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

const browser = await launchTestBrowser();
const errors = [];

async function fits(panel) {
  const overflow = await panel.evaluate(root => {
    const boxes = [root, ...root.querySelectorAll(
      ".spend-options,.spend-stage,.spend-copy,.spend-brands,.spend-choice,.spend-search")];
    return boxes.filter(box => box.scrollWidth > box.clientWidth + 1).map(box => box.className);
  });
  assert.deepEqual(overflow, []);
}

async function cards(page, panel, touch) {
  // Start without an enabled issuer, then mount the actual host with a signed-out fixture.
  await panel.getByText("Cards are not available yet", { exact: true }).waitFor();
  assert.equal(await panel.getByRole("note").locator("button").count(), 0);
  await page.evaluate(async () => {
    const { installLiveCardsHost } = await import("/app-cards-preview.js");
    const { mountLiveCards } = await import("/card-live-host.js");
    installLiveCardsHost(root => mountLiveCards(root, { payWith: {} }));
    (await import("/app-loop.js")).draw();
  });
  const button = panel.getByRole("button", { name: "Sign in to Cards", exact: true });
  await panel.locator('[aria-busy="false"]').waitFor();
  assert.ok(await button.isEnabled());
  assert.ok(await button.evaluate(el => {
    const s = getComputedStyle(el);
    return s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== s.color;
  }));
  const art = panel.getByRole("img", { name: /Example Zigs prepaid/ });
  await art.waitFor();
  const finish = () => art.evaluate(el => getComputedStyle(el).backgroundColor);
  const initial = await finish();
  const picker = name => panel.getByRole("radio", { name });
  if (touch) await picker("Cobalt").tap();
  else await picker("Graphite").press("ArrowRight");
  assert.ok(await picker("Cobalt").isChecked());
  await art.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  assert.notEqual(await finish(), initial);
  if (!touch) {
    await art.hover();
    await page.waitForFunction(() => getComputedStyle(
      document.querySelector(".spend-face")).transform !== "none");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => getComputedStyle(
      document.querySelector(".spend-face")).transform === "none");
  }
  await panel.getByText("Restore existing card wallet").press("Enter");
  await panel.locator("textarea").waitFor();
  await fits(panel);
}

async function check(width, height, colorScheme) {
  const touch = width < 600;
  const context = await browser.newContext({ viewport: { width, height }, colorScheme,
    hasTouch: touch, reducedMotion: touch ? "reduce" : "no-preference" });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  page.on("pageerror", error => errors.push(error.name));
  await overviewFixture(context, page, { messaging: true });
  let catalog = 0;
  await page.route("**/api/**", route => {
    const url = new URL(route.request().url());
    if (route.request().method() === "GET") {
      if (url.pathname === "/api/cards/config") return route.fulfill({ json: { enabled: false } });
      if (url.pathname === "/api/cards/pilot")
        return route.fulfill({ status: 401, json: { error: "unauthenticated" } });
      if (url.pathname === "/api/giftcards/products") {
        catalog++;
        if (catalog === 1) return route.fulfill({ status: 503, json: { configured: false } });
        const item = { name: "TestBrand".repeat(7), id: "fixture", currency: "USD",
          packages: [{ id: "test", value: 25 }] };
        return route.fulfill({ json: { products: catalog === 2 ? [] : [item] } });
      }
    }
    errors.push("unexpected API request");
    return route.abort();
  });
  await page.evaluate(async () => {
    (await import("/app-state.js")).ui.tab = "feature-spend";
    (await import("/app-loop.js")).draw();
  });
  const panel = page.locator("#panel-feature-spend");
  const select = async id => {
    const button = panel.locator('[data-key="spend-' + id + '"]');
    if (touch) await button.tap();
    else await button.press("Enter");
    await settleOverview(page);
    assert.equal(await button.getAttribute("aria-pressed"), "true");
    assert.equal(await panel.locator('.spend-choice[aria-pressed="true"]').count(), 1);
    await fits(panel);
  };
  await cards(page, panel, touch);
  await select("flexa");
  await panel.getByText(/transparent Flexa address/).waitFor();
  assert.equal(await panel.locator(".spend-assets > span").count(), 3);
  await select("giftcards");
  await panel.getByText("Gift cards are unavailable right now.").waitFor();
  await panel.getByRole("button", { name: "GB", exact: true }).click();
  await panel.getByText(/No brands found/).waitFor();
  const search = panel.getByRole("searchbox");
  await search.fill("Test");
  await search.press("Enter");
  await panel.locator(".spend-brand").waitFor();
  assert.equal(catalog, 3);
  await fits(panel);
  await panel.locator(".spend-brand").click();
  await panel.getByRole("button", { name: "25 USD" }).waitFor();
  await fits(panel);
  await select("cards");
  assert.ok(await panel.getByRole("radio", { name: "Cobalt" }).isChecked());
  await select("flexa");
  await panel.getByRole("button", { name: "Pay a Flexa link via Send" }).click();
  await page.locator("#panel-send").waitFor();
  await context.close();
}

try {
  await check(1440, 900, "dark");
  await check(390, 844, "light");
  await check(320, 568, "dark");
  assert.deepEqual(errors, []);
  console.log("Spend artwork, sign-in, catalog states, layout and Send navigation passed.");
} finally {
  await browser.close();
}
