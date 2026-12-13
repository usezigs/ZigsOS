// Exercise a lost bundle, manual retry and one retained choice on a fresh page.
// All replies come from the local build. Never start creation beyond its first step.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";

const origin = "https://example.invalid";
const root = resolve("web");
const types = { ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webp": "image/webp", ".png": "image/png" };

async function check(browser, width) {
  const context = await browser.newContext({ reducedMotion: "reduce",
    viewport: { width, height: width === 320 ? 568 : 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.name));
  page.setDefaultTimeout(15000);
  let visits = 0, release;
  const lost = new Promise(resolve => { release = resolve; });
  try {
    await context.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin || request.method() !== "GET") return route.abort();
      if (url.pathname === "/") {
        visits++;
        const body = readFileSync(resolve(root, "index.html"), "utf8")
          .replace('<html lang="en">', '<html lang="en" data-wallet-relay="1">');
        return route.fulfill({ contentType: "text/html", body });
      }
      if (url.pathname === "/openglass-dist/app.js" && visits === 1) {
        await lost;
        return route.abort("internetdisconnected");
      }
      const path = resolve(root, url.pathname.slice(1));
      const type = types[extname(path)];
      if (path.startsWith(root + "/") && type) {
        try {
          const body = readFileSync(path);
          return route.fulfill({ contentType: type, body });
        } catch { /* Missing optional file. */ }
      }
      return route.fulfill({ status: 404, body: "" });
    });
    const button = name => page.getByRole("button", { name, exact: true });
    await page.goto(origin, { waitUntil: "commit" });
    await button("Create a wallet").click();
    await button("Just Me").click();
    await page.locator('#setup-intro [data-choice="personal"][aria-pressed=true]').waitFor();
    await context.setOffline(true);
    assert.equal(await page.evaluate(() => navigator.onLine), false);
    release();
    const retry = button("Reload Zigs");
    await retry.waitFor();
    assert.equal(await page.locator("#setup-intro[open]").count(), 0);
    assert.equal(await page.locator('[role="dialog"]').count(), 0);
    assert.equal(visits, 1);
    await context.setOffline(false);
    await Promise.all([page.waitForEvent("domcontentloaded"), retry.press("Enter")]);
    await page.locator('[data-key="welcome-create"]').waitFor();
    assert.equal(visits, 2);
    assert.equal(await page.locator('[role="dialog"]').count(), 0);
    await button("Create a wallet").click();
    await button("Just Me").click();
    await page.locator('[role="dialog"]:not(.intent-ownership)').waitFor();
    assert.equal(await page.locator('[role="dialog"]').count(), 1);
    assert.equal(await page.evaluate(async () =>
      (await import("/app-state.js")).ui.createDraft?.ownership), "personal");
    assert.deepEqual(errors, []);
    console.log("Offline bundle, manual retry, no replay, fresh choice passed", width);
  } finally {
    release();
    await context.close();
  }
}

const browser = await launchTestBrowser();
try {
  for (const width of [320, 1440]) await check(browser, width);
} finally { await browser.close(); }
