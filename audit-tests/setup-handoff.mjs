// Synthetic startup interactions only. Never approve terms, create a wallet or select a file.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { launchTestBrowser } from "../solspike/harness/browser-test.mjs";

// Compare the browser's actual hints to the static entry graph without running
// the selector, following dynamic imports or copying its dependency list.
async function checkEntryHints(page) {
  const { build } = createRequire(new URL("../web/package.json", import.meta.url))("esbuild");
  const { metafile } = await build({
    absWorkingDir: fileURLToPath(new URL("../web/", import.meta.url)),
    entryPoints: ["network-privacy-demo-entry.js"],
    format: "esm", bundle: true, write: false, metafile: true,
    plugins: [{
      name: "static-imports",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, args =>
          args.kind === "dynamic-import" ? { path: args.path, external: true } : undefined);
      },
    }],
  });
  const hints = await page.locator('link[rel="modulepreload"]').evaluateAll(links =>
    links.map(link => link.href));
  const expected = Object.keys(metafile.inputs).map(path => new URL("/" + path, page.url()).href);
  assert.deepEqual(hints.sort(), expected.sort(), "Preload exactly the static entry graph");
  console.log(hints.length, "hints match the static selector graph");
}

const worker = spawn(process.execPath, ["audit-tests/isolated-worker.mjs"], {
  stdio: ["ignore", "pipe", "inherit"],
});
const lines = createInterface({ input: worker.stdout });
let browser;

async function scenario(origin, mode, width) {
  const context = await browser.newContext({ reducedMotion: "reduce",
    viewport: { width, height: width === 320 ? 568 : 844 },
    colorScheme: width === 390 ? "light" : "dark" });
  let release, styles = 0, engines = 0;
  const engine = new Promise(resolve => { release = resolve; });
  try {
    await context.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin || request.method() !== "GET") return route.abort();
      if (/^\/(near\/|lwd\/|portfolio\/prices$|zns$|sol\/config(?:-mainnet)?\.json$)/.test(url.pathname))
        return route.fulfill({ status: 503, body: "Offline fixture" });
      if (mode.startsWith("style") && url.pathname === "/wallet-plans.css") {
        styles++;
        if (styles === 1 || (mode === "style-error" && styles === 2)) return route.abort();
      }
      if (mode === "art" && url.pathname.startsWith("/assets/brand/")) return route.abort();
      if (mode.startsWith("bundle") && url.pathname === "/openglass-dist/app.js") {
        return route.abort();
      }
      if (mode === "entry-error" && url.pathname === "/network-privacy-demo-entry.js") {
        return route.abort();
      }
      if (mode === "no-store" && url.pathname === "/shim.js") {
        const response = await route.fetch();
        const body = await response.text();
        assert.ok(body.includes("caps[name] || null"));
        return route.fulfill({ response, body: body.replace("caps[name] || null",
          'name === "db" ? null : caps[name] || null') });
      }
      if (url.pathname.endsWith("/zigs_engine_bg.wasm")) {
        engines++;
        await engine;
        if (mode === "failure") return route.fulfill({ status: 503, body: "Isolated failure" });
      }
      return route.continue();
    });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(15000);
    page.on("pageerror", e => errors.push(e.name));
    if (mode === "existing") await page.addInitScript(() => localStorage.setItem("zf-keys", "{}"));
    if (mode === "locked") await page.addInitScript(() => localStorage.setItem("zf-vault", "{}"));
    if (mode === "file") await page.addInitScript(() =>
      localStorage.setItem("zf-file-setup-v1:" + "a".repeat(20), "{}"));
    const path = ["link", "bundle-link"].includes(mode) ? "/#help" : "/";
    await page.goto(origin + path, { waitUntil: "domcontentloaded" });
    const intro = page.locator("#setup-intro[open]");
    if (mode === "sculpture") {
      const first = intro.locator("img.home-hero-art");
      await first.evaluate(img => img.decode());
      const src = await first.getAttribute("src");
      assert.equal(src, "/assets/brand/fingerprint.webp");
      const before = await first.boundingBox();
      release();
      await intro.waitFor({ state: "detached" });
      await page.locator('[data-key="welcome-create"]:enabled').waitFor();
      const last = page.locator(".welcome-brand img.home-hero-art");
      await last.evaluate(img => img.decode());
      assert.equal(await last.getAttribute("src"), src);
      const after = await last.boundingBox();
      assert.ok(Math.abs(before.width - after.width) <= 2, JSON.stringify({ before, after }));
      assert.equal(await page.evaluate(() => performance.getEntriesByType("resource")
        .some(entry => entry.name.includes("hero-zebra"))), false);
      assert.deepEqual(errors, []);
      console.log(width, "one sculpture through handoff", before, after);
      return;
    }
    if (mode === "art") {
      const relief = page.locator(".welcome-brand .intro-art svg use");
      await intro.locator(".intro-art svg use").waitFor();
      release();
      await intro.waitFor({ state: "detached" });
      await page.locator('[data-key="welcome-create"]:enabled').waitFor();
      await relief.waitFor();
      await checkEntryHints(page);
      assert.ok(await relief.evaluate(node => node.getBoundingClientRect().width > 100));
      assert.deepEqual(errors, []);
      console.log(mode, "fingerprint visible without any brand downloads");
      return;
    }
    if (mode.startsWith("bundle")) {
      const reload = page.getByRole("alert").getByRole("button", { name: "Reload Zigs" });
      await reload.waitFor();
      await intro.waitFor({ state: "detached" });
      assert.deepEqual(errors, []);
      console.log(mode, "reload offered");
      return;
    }
    if (mode === "entry-error") {
      await page.getByRole("button", { name: "Reload wallet" }).waitFor();
      await intro.waitFor({ state: "detached" });
      assert.deepEqual(errors, []);
      console.log(mode, "reload offered");
      return;
    }
    if (["existing", "locked", "link", "file"].includes(mode)) {
      assert.equal(await intro.count(), 0, mode);
      release();
      await page.waitForFunction(() =>
        document.querySelector("#engine-text")?.textContent.includes("ready"));
      if (mode !== "locked") await page.locator('[data-key="welcome-create"]').waitFor();
      else assert.equal(await page.locator('[data-key="welcome-create"]').count(), 0);
      assert.equal(await page.evaluate(async () => !!(await import("/app-state.js")).ui.create), false);
      assert.deepEqual(errors, []);
      console.log(mode, "skipped early draft as expected");
      return;
    }
    const button = name => intro.getByRole("button", { name, exact: true });
    if (["space-create", "pointer-create"].includes(mode)) {
      const create = button("Create a wallet");
      await create.focus();
      const bounds = await create.boundingBox();
      if (mode === "pointer-create") {
        await page.mouse.move(bounds.x + 10, bounds.y + 10);
        await page.mouse.down();
      } else await page.keyboard.down("Space");
      release();
      await page.waitForFunction(() =>
        document.querySelector("#engine-text")?.textContent.includes("ready")
        && document.querySelector('[data-key="welcome-create"]:enabled'));
      assert.ok(await create.isVisible());
      if (mode === "pointer-create") await page.mouse.up();
      else await page.keyboard.up("Space");
      await button("My Team").click();
      await intro.waitFor({ state: "detached" });
      await page.getByRole("dialog").waitFor();
      assert.equal(await page.evaluate(async () =>
        (await import("/app-state.js")).ui.createDraft.ownership), "shared");
      assert.deepEqual(errors, []);
      console.log(mode, "one draft after release");
      return;
    }
    await button("Create a wallet").press("Enter");
    await button("Just Me").click();
    await button("My Team").click();
    assert.equal(await button("My Team").getAttribute("aria-pressed"), "true");
    assert.equal(await button("Just Me").getAttribute("aria-pressed"), "false");
    assert.ok(await button("Cancel").isVisible());
    assert.equal(await page.locator("#setup-intro input").count(), 0);
    if (mode === "style-error") {
      const retry = button("Retry loading");
      await retry.waitFor();
      assert.equal(styles, 2);
      assert.equal(engines, 0);
      await retry.press("Enter");
    }
    if (mode === "space-cancel") {
      await button("Cancel").focus();
      await page.keyboard.down("Space");
      release();
      await page.waitForFunction(() =>
        document.querySelector("#engine-text")?.textContent.includes("ready")
        && document.querySelector('[data-key="welcome-create"]:enabled'));
      assert.ok(await button("Cancel").isVisible());
      await page.keyboard.up("Space");
    }
    if (mode === "escape") await page.keyboard.press("Escape");
    if (mode === "cancel") await button("Cancel").click();
    if (["cancel", "escape"].includes(mode)) {
      await button("Create a wallet").waitFor();
      assert.ok(await button("Create a wallet").evaluate(el => el === document.activeElement));
    }
    release();
    await intro.waitFor({ state: "detached" });
    if (mode === "no-store") {
      await page.locator("#banner.bad").waitFor();
      assert.equal(await page.evaluate(async () => !!(await import("/app-state.js")).ui.create), false);
      assert.deepEqual(errors, []);
      console.log(mode, "error exposed");
      return;
    }
    if (mode.startsWith("style")) {
      assert.equal(styles, mode === "style-retry" ? 2 : 3);
      assert.equal(engines, 1);
      assert.ok(await page.evaluate(() => !!document.querySelector('link[href="/wallet-plans.css"]').sheet));
      console.log(mode, "sheet recovered once with a single engine");
      mode = "shared";
    }
    if (mode === "shared") await page.getByRole("dialog").waitFor();
    else await page.locator('[data-key="welcome-create"]').waitFor();
    const draft = await page.evaluate(async () => {
      const { ui } = await import("/app-state.js");
      return { open: !!ui.create, owner: ui.createDraft?.ownership || null };
    });
    assert.deepEqual(draft, mode === "shared"
      ? { open: true, owner: "shared" } : { open: false, owner: null });
    if (mode === "shared") {
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
    }
    if (["shared", "escape", "cancel", "space-cancel"].includes(mode)) {
      const current = page.locator('[data-key="welcome-create"]');
      await current.waitFor();
      assert.ok(await current.evaluate(el => document.activeElement === el), mode + " lost focus");
    }
    if (mode === "failure") {
      const create = page.locator('[data-key="welcome-create"]');
      assert.ok(await create.isDisabled());
      const banner = page.locator("#banner");
      assert.ok(await banner.isVisible());
      assert.match(await banner.innerText(), /Check your connection/);
      assert.doesNotMatch(await banner.innerText(), /https?:|wasm|503|fetch/i);
      const reload = page.getByRole("button", { name: "Reload Zigs" });
      assert.ok(await reload.isVisible() && await reload.isEnabled());
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
      const entry = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        header: document.querySelector(".side").getBoundingClientRect().height,
        disclosure: document.querySelector("#engine summary").getBoundingClientRect().height,
        menu: document.querySelector("#wallet-menu").getBoundingClientRect().height,
        bottom: document.querySelector('[data-key="welcome-retry"]').getBoundingClientRect().bottom,
        viewport: innerHeight,
      }));
      assert.ok(entry.width <= width + 1, "failed entry must fit " + JSON.stringify(entry));
      if (width <= 390) {
        assert.ok(entry.header <= 96 && entry.menu && entry.disclosure,
          "compact status and Menu " + JSON.stringify(entry));
        assert.ok(entry.bottom <= entry.viewport, "Reload remains in view " + JSON.stringify(entry));
      }
      for (const key of ["welcome-restore", "welcome-join"]) {
        const control = page.locator('[data-key="' + key + '"]');
        await control.waitFor();
        const rect = await control.boundingBox();
        assert.ok(rect && rect.width >= 110 && rect.height < 116, key + " must remain readable");
      }
    }
    assert.deepEqual(errors, []);
    console.log(mode, width, "passed");
  } finally {
    release();
    await context.close();
  }
}

try {
  const first = await lines[Symbol.asyncIterator]().next();
  const { origin } = JSON.parse(first.value);
  assert.match(origin, /^http:\/\/localhost:\d+$/);
  browser = await launchTestBrowser();
  for (const width of [390, 1440]) await scenario(origin, "sculpture", width);
  for (const mode of ["art", "space-create", "space-cancel", "pointer-create", "bundle", "bundle-link",
    "entry-error", "style-retry", "style-error", "no-store", "existing", "locked", "link", "file", "escape", "cancel", "shared"])
    await scenario(origin, mode, 390);
  for (const width of [320, 390, 1024, 1440]) await scenario(origin, "failure", width);
} finally {
  lines.close();
  if (worker.exitCode === null && worker.signalCode === null) {
    const stopped = once(worker, "exit");
    worker.kill("SIGTERM");
    await stopped;
  }
  await browser?.close();
}
