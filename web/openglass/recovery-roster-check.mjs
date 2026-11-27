// A disposable device subscription exercising the real standalone Recovery view.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_RECOVERY_ROSTER_BASELINE === "1";
const output = browserOutput(baseline ? "recovery-roster-before" : "recovery-roster-after");
const browser = await launchTestBrowser();

async function mount(page, theme) {
  await page.evaluate(async theme => {
    const { setDb, openGroup } = await import("/app-groups.js");
    const { state, ui } = await import("/app-state.js");
    const { setSecrets } = await import("/app-keystore.js");
    const { signPins } = await import("/app-filter.js");
    const { setZ } = await import("/app-engine.js");
    const { draw } = await import("/app-loop.js");
    const { onLink } = await import("/app-setup.js");
    const { sol } = await import("/app-sol.js");
    const group = { ...state.g, version: 1 };
    const other = state.groups[1].id;
    delete signPins["version:" + group.id];
    const record = { uid: "synthetic-recovery-device", name: "Example saved device" };
    setSecrets({ [group.id + ":1"]: { uid: record.uid, keyPackage: {}, backupSaved: true } });
    setZ({});
    if (sol) sol.open = () => {};
    const listeners = new Map(), seatReads = [];
    const watch = path => ({ onSnapshot(receive, fail) {
      const listener = { receive, fail };
      listeners.set(path, listener);
      if (path.endsWith("/seats")) seatReads.push(listener);
      return () => { if (listeners.get(path) === listener) listeners.delete(path); };
    } });
    setDb({ doc: watch, collection: watch });
    openGroup(group.id);
    listeners.get("groups/" + group.id).receive({ id: group.id, exists: true, data: () => group });
    ui.tab = "recovery-files";
    document.documentElement.dataset.theme = theme;
    draw();
    globalThis.recoveryRosterFixture = {
      reads: () => seatReads.length,
      fail: () => seatReads.at(-1).fail({ code: "unavailable" }),
      link: open => onLink({ state: "retrying", code: 0,
        groups: { [group.id]: { open }, [other]: { open: false } } }),
      receive: (empty = false) => seatReads.at(-1).receive({
        docs: empty ? [] : [{ id: "1", data: () => record }],
      }),
    };
  }, theme);
}

async function capture(page, name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`),
    fullPage: true, animations: "disabled" });
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"], [320, 667, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await overviewFixture(context, page, { messaging: true });
    await mount(page, theme);
    const screen = page.locator("#panel-recovery-files");
    const empty = baseline ? screen.getByText(/has no local Zcash signing devices/)
      : screen.getByText("This browser has no local signing devices for this wallet.", { exact: true });
    const guidance = screen.getByText(/To save or check a file, open this wallet/);
    const restore = screen.getByRole("button", { name: "Restore from a recovery file", exact: true });
    const retry = screen.getByRole("button", { name: "Retry reading devices", exact: true });
    const device = screen.getByText("Example saved device · 1", { exact: true });
    if (baseline) await empty.waitFor();
    else {
      await screen.getByText(/Reading device records/).waitFor();
      assert.equal(await empty.count(), 0);
      assert.equal(await guidance.count(), 0);
    }
    assert.ok(await restore.isEnabled());
    await capture(page, "initial", width);

    await page.evaluate(() => globalThis.recoveryRosterFixture.fail());
    if (baseline) assert.ok(await empty.isVisible());
    else {
      await retry.waitFor();
      assert.equal(await guidance.count(), 0);
      assert.equal(await empty.count(), 0);
    }
    assert.ok(await restore.isEnabled());
    await capture(page, "failed-first-read", width);

    if (!baseline) {
      await page.evaluate(() => globalThis.recoveryRosterFixture.link(false));
      await retry.press("Enter");
      await page.waitForFunction(() => globalThis.recoveryRosterFixture.reads() === 2);
      assert.equal(await empty.count(), 0);
      await screen.getByText("Waiting for this wallet to reconnect…", { exact: true }).waitFor();
      await capture(page, "awaiting-reconnection", width);
      await page.evaluate(() => globalThis.recoveryRosterFixture.link(true));
      await screen.getByText("Reading device records again…", { exact: true }).waitFor();
      assert.equal(await retry.getAttribute("aria-disabled"), "true");
      await capture(page, "retrying", width);
    }
    await page.evaluate(() => globalThis.recoveryRosterFixture.receive());
    await device.waitFor();
    assert.equal(await retry.count(), 0);
    if (!baseline) assert.ok(await screen.evaluate(node => node === document.activeElement));
    await capture(page, "checked-local-device", width);

    await page.evaluate(() => globalThis.recoveryRosterFixture.fail());
    if (!baseline) {
      await retry.waitFor();
      assert.ok(await device.isVisible(), "A failed refresh keeps the locally known device visible");
      assert.equal(await guidance.count(), 0);
      assert.equal(await empty.count(), 0);
      await capture(page, "failed-retained-device", width);
      await retry.press("Enter");
      await page.waitForFunction(() => globalThis.recoveryRosterFixture.reads() === 3);
    }
    await page.evaluate(() => globalThis.recoveryRosterFixture.receive(true));
    await empty.waitFor();
    assert.equal(await device.count(), 0);
    if (!baseline) assert.ok(await guidance.isVisible());
    await capture(page, "checked-no-local-device", width);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Captured Recovery claiming a checked empty result before the roster read."
    : "Verified Recovery loading, failure, retry, retained devices and checked empty states.");
} finally {
  await browser.close();
}
