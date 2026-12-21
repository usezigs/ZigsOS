// Connected sites reads one real synthetic encrypted grant and a modeled read failure.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { seedConnectedWallet } from "./connected-wallet-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_WEBSITE_SAVED_ACCESS_BASELINE === "1";
const output = browserOutput(baseline ? "website-saved-access-before" : "website-saved-access-after");
const origin = "https://shop.example.invalid";
const browser = await launchTestBrowser();

async function openConnected(context, page, theme) {
  await overviewFixture(context, page, { messaging: true });
  await seedConnectedWallet(page, { memoryStore: true });
  await page.evaluate(({ origin, theme }) => {
    document.documentElement.dataset.theme = theme;
    const post = message => window.postMessage({ target: "zigs-wallet-v1", ...message }, location.origin);
    post({ type: "connector-ready" });
    post({ type: "request", id: "synthetic-access", origin, expiresAt: Date.now() + 120_000, method: "connect", params: {} });
  }, { origin, theme });
  await page.getByRole("button", { name: "Connect selected wallet", exact: true }).click();
}

async function beginControlledRead(page) {
  return page.evaluate(async () => {
    const { connectedSitesStore: store } = await import("/app-connected-sites-store.js");
    const { state, ui } = await import("/app-state.js");
    const { clearSiteAccess } = await import("/app-connected-sites.js");
    const { draw } = await import("/app-loop.js");
    const read = store.load, wallet = state.g;
    const fixture = globalThis.savedAccessCheck = {
      tries: 0,
      readCount: async () => (await read(wallet.id)).length,
      restoreRead() { store.load = read; },
      visit(tab) { ui.tab = tab; draw(); },
      select(other) {
        state.g = other ? state.groups.find(group => group.id !== wallet.id) : wallet;
        state.gid = state.g.id;
        draw();
      },
    };
    store.load = gid => {
      fixture.tries++;
      return new Promise((resolve, reject) => {
        fixture.finish = result => {
          if (result === "success") resolve(read(gid));
          else reject(new Error("Synthetic saved-access read failed."));
        };
      });
    };
    const count = await fixture.readCount();
    clearSiteAccess();
    draw();
    return count;
  });
}

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"], [320, 667, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    page.setDefaultTimeout(6000);
    await openConnected(context, page, theme);
    const saved = page.getByRole("button", { name: `Disconnect ${origin}`, exact: true });
    const empty = page.getByText("No saved connections for this wallet.", { exact: true });
    const loading = page.getByText("Reading saved connections…", { exact: true });
    const failure = page.getByRole("alert").filter({ hasText: baseline
      ? "Synthetic saved-access read failed." : "Saved website permissions could not be loaded." });
    const retry = page.getByRole("button", { name: "Retry loading saved connections", exact: true });
    const heading = page.getByRole("heading", { name: "Access to the selected wallet", exact: true });
    async function capture(name) {
      await settleOverview(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true, animations: "disabled" });
    }
    await saved.waitFor();
    await capture("known-grant");
    assert.equal(await beginControlledRead(page), 1);
    await loading.waitFor();
    await capture("loading");
    await page.evaluate(() => globalThis.savedAccessCheck.finish("failure"));
    await failure.waitFor();
    assert.equal(await saved.count(), 0, "no stale Disconnect control from an unread list");
    if (baseline) {
      await empty.waitFor();
    if (!baseline) await page.getByText(/Zigs browser connector/).waitFor();
      assert.equal(await retry.count(), 0);
      await capture("failed-says-empty");
      await page.evaluate(() => { globalThis.savedAccessCheck.restoreRead(); globalThis.savedAccessCheck.visit("activity"); globalThis.savedAccessCheck.visit("connected-sites"); });
      await failure.waitFor();
      await empty.waitFor();
    if (!baseline) await page.getByText(/Zigs browser connector/).waitFor();
      assert.equal(await page.evaluate(() => globalThis.savedAccessCheck.tries), 1);
      assert.equal(await page.evaluate(() => globalThis.savedAccessCheck.readCount()), 1);
      await capture("revisit-still-says-empty");
    } else {
      assert.equal(await empty.count(), 0, "unavailable permissions never appear empty");
      assert.equal(await page.getByText("Synthetic saved-access read failed.", { exact: true }).count(), 0);
      await capture("failed-offers-retry");
      await retry.press("Enter");
      await loading.waitFor();
      assert.equal(await retry.getAttribute("aria-disabled"), "true");
      assert.equal(await retry.evaluate(node => node === document.activeElement), true);
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => globalThis.savedAccessCheck.tries), 2, "repeat activation does not add a read");
      await capture("retry-loading");
      await page.evaluate(() => globalThis.savedAccessCheck.finish("success"));
      await saved.waitFor();
      assert.equal(await heading.evaluate(node => node === document.activeElement), true);
      assert.equal(await failure.count(), 0);
      assert.equal(await page.evaluate(() => globalThis.savedAccessCheck.readCount()), 1);
      await capture("retry-restored");

      await page.evaluate(() => globalThis.savedAccessCheck.restoreRead());
      if (width === 390) {
        assert.equal(await beginControlledRead(page), 1);
        await loading.waitFor();
        await page.evaluate(() => globalThis.savedAccessCheck.select(true));
        await page.getByText("Saved permissions are unavailable for this wallet in this browser.", { exact: true }).waitFor();
        await page.evaluate(() => globalThis.savedAccessCheck.finish("failure"));
        await settleOverview(page);
        assert.equal(await failure.count(), 0, "a delayed failure belongs to the original wallet");
        assert.equal(await saved.count(), 0);
        assert.equal(await empty.count(), 0);
        await page.evaluate(() => { globalThis.savedAccessCheck.restoreRead(); globalThis.savedAccessCheck.select(false); });
        await saved.waitFor();
      }
      await saved.click();
      await empty.waitFor();
    if (!baseline) await page.getByText(/Zigs browser connector/).waitFor();
      assert.equal(await page.evaluate(() => globalThis.savedAccessCheck.readCount()), 0, "an actual checked empty result follows revocation");
      await capture("checked-empty");
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Reproduced a false empty permissions list after a failed read."
    : "Verified saved permissions recovery, wallet scope, retry focus, and checked empty state.");
} finally {
  await browser.close();
}
