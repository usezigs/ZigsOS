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

// A failed secondary sheet must not trigger another wallet boot or dismiss
// a selection. The first request in the timeout case outlives both retries.
async function styles(browser, mode, width) {
  const context = await browser.newContext({ reducedMotion: "reduce",
    colorScheme: width === 320 ? "light" : "dark", viewport: { width, height: width === 320 ? 568 : 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.name));
  page.setDefaultTimeout(35000);
  let attempts = 0, sibling = 0, engines = 0, release;
  const late = new Promise(resolve => { release = resolve; });
  try {
    await context.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin || request.method() !== "GET") return route.abort();
      if (url.pathname === "/") {
        const body = readFileSync(resolve(root, "index.html"), "utf8")
          .replace('<html lang="en">', '<html lang="en" data-wallet-relay="1">');
        return route.fulfill({ contentType: "text/html", body });
      }
      if (url.pathname === "/wallet-plans.css") {
        attempts++;
        if (attempts === 1 && mode === "timeout") await late;
        else if (attempts <= 2) return route.abort();
      }
      if (url.pathname === "/security-visuals.css") sibling++;
      if (url.pathname.endsWith("/zigs_engine_bg.wasm")) engines++;
      const path = resolve(root, url.pathname.slice(1));
      const type = types[extname(path)];
      if (path.startsWith(root + "/") && type) {
        try {
          return await route.fulfill({ contentType: type, body: readFileSync(path) });
        } catch { /* Missing optional file or cancelled request. */ }
      }
      return route.fulfill({ status: 404, body: "" });
    });
    if (mode === "locked") await page.addInitScript(() => localStorage.setItem("zf-vault", "{}"));
    if (mode === "file") await page.addInitScript(() =>
      localStorage.setItem("zf-file-setup-v1:" + "a".repeat(20), "{}"));
    await page.goto(origin + (mode === "link" ? "/#help" : ""), { waitUntil: "commit" });
    const button = name => page.getByRole("button", { name, exact: true });
    const fresh = !["locked", "file", "link"].includes(mode);
    if (fresh) {
      await button("Create a wallet").click();
      await button("Just Me").click();
    }
    const retry = button("Retry loading");
    await retry.waitFor();
    assert.equal(attempts, 2);
    assert.equal(engines, 0);
    assert.equal(await page.locator("#setup-intro[open]").count(), Number(fresh));
    if (fresh) {
      // The independent 30-second fallback can expire while Retry waits.
      await page.locator("#setup-intro [data-slow]").evaluate(node => { node.hidden = false; });
      assert.equal(await button("Reload Zigs").count(), 0);
      assert.ok(await retry.isVisible());
    }
    if (mode === "change") await button("My Team").click();
    if (mode === "cancel") await button("Cancel").click();
    if (mode === "escape") await page.keyboard.press("Escape");
    if (mode === "link-change") {
      await page.evaluate(() => { location.hash = "help"; });
      await page.locator("#setup-intro").waitFor({ state: "detached" });
    }
    await retry.focus();
    await retry.scrollIntoViewIfNeeded();
    assert.ok(await retry.evaluate(node => {
      const b = node.getBoundingClientRect();
      return document.activeElement === node
        && node.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    }));
    if (width === 320) await retry.press("Enter");
    else await retry.evaluate(node => { node.click(); node.click(); });
    release();
    await page.waitForFunction(() => document.querySelector("#engine-text")?.textContent.includes("ready"));
    const choice = mode === "change" ? "shared" : mode === "timeout" ? "personal" : null;
    if (choice) await page.locator('[role="dialog"]:not(.intent-ownership)').waitFor();
    await page.locator("#setup-intro").waitFor({ state: "detached" });
    assert.equal(await page.evaluate(async () => {
      const { ui } = await import("/app-state.js");
      return ui.create ? ui.createDraft?.ownership : null;
    }), choice);
    const mounted = await page.evaluate(() => Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      .filter(node => new URL(node.href).pathname === "/wallet-plans.css" && node.sheet).length);
    assert.equal(mounted, 1);
    assert.deepEqual([attempts, sibling, engines], [3, 1, 1]);
    assert.deepEqual(errors, []);
    console.log("Stylesheet recovery passed", mode, width);
  } finally {
    release();
    await context.close();
  }
}

const browser = await launchTestBrowser();
try {
  for (const width of [320, 1440]) await check(browser, width);
  for (const mode of ["change", "cancel", "escape", "locked", "file", "link", "link-change", "timeout"])
    await styles(browser, mode, ["cancel", "locked", "link-change", "timeout"].includes(mode) ? 1440 : 320);
} finally { await browser.close(); }
