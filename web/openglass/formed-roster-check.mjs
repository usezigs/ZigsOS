// Real Devices and Security views with a disposable device subscription and synthetic records.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_FORMED_ROSTER_BASELINE === "1";
const output = browserOutput(baseline ? "formed-roster-before" : "formed-roster-after");
const browser = await launchTestBrowser();
const isFocused = node => node.evaluate(element => element === document.activeElement);

async function mount(context, page, theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async theme => {
    const { openGroup, setDb } = await import("/app-groups.js");
    const { setSecrets } = await import("/app-keystore.js");
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { draw } = await import("/app-loop.js");
    const { onLink } = await import("/app-setup.js");
    const { sol } = await import("/app-sol.js");
    const wallets = state.groups.map((g, i) => ({ ...g, version: 1,
      name: i ? "Example second wallet" : "Example formed wallet" }));
    const formed = { address: "utest1" + "q".repeat(180), birthday: 4528000 };
    const device = i => ({ uid: "synthetic-device-" + i, name: "Example device " + i });
    setSecrets({ [wallets[0].id + ":1"]: { uid: device(1).uid, keyPackage: {},
      backupSaved: false, checkedWallet: JSON.stringify(formed) } });
    for (const wallet of wallets) delete signPins["version:" + wallet.id];
    if (sol) sol.open = () => {};
    onLink({ state: "open" });
    const watches = new Map();
    const watch = path => ({
      onSnapshot(receive, fail) {
        const listener = { receive, fail };
        watches.set(path, listener);
        return () => { if (watches.get(path) === listener) watches.delete(path); };
      },
    });
    setDb({ doc: watch, collection: watch });
    document.documentElement.dataset.theme = theme;
    let selected;
    const group = () => watches.get("groups/" + selected.id);
    const devices = () => watches.get("groups/" + selected.id + "/seats");
    const receiveGroup = () => group().receive({ id: selected.id, exists: true, data: () => selected });
    globalThis.formedRosterFixture = {
      open(index, tab) {
        selected = { ...wallets[index] };
        ui.tab = tab;
        openGroup(selected.id);
        receiveGroup();
        watches.get("groups/" + selected.id + "/meta/wallet").receive({ exists: true, data: () => formed });
      },
      tab(tab) { ui.tab = tab; draw(); },
      rule(threshold) { selected.t = threshold; receiveGroup(); },
      read() { devices().receive({ docs: [1, 2, 3].map(i => ({ id: String(i), data: () => device(i) })) }); },
      fail() { devices().fail({ code: "unavailable" }); },
    };
  }, theme);
}

async function capture(page, name, width) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`),
    fullPage: true, animations: "disabled", mask: [page.locator(".qr,.secret-link,.safety")], maskColor: "#343b45" });
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await mount(context, page, theme);
    const call = async (name, ...args) => {
      await page.evaluate(({ name, args }) => globalThis.formedRosterFixture[name](...args), { name, args });
      await settleOverview(page);
    };
    const devices = page.locator("#panel-members"), security = page.locator("#panel-recovery");
    const retryIn = panel => panel.getByRole("button", { name: "Retry reading devices", exact: true });
    const restore = security.getByRole("button", { name: "Restore a device", exact: true }).first();
    const loss = security.locator("[data-device-loss-scenario]");
    const estimate = loss.getByText(/joined devices remain in this scenario/);
    const choice = i => loss.locator(`input[value="${i}"]`);

    await call("open", 0, "members");
    await call("fail");
    assert.equal(await devices.getByText("To join", { exact: true }).count(), baseline ? 3 : 0);
    assert.equal(await retryIn(devices).isVisible(), !baseline);
    await capture(page, "devices-first-failure", width);
    await call("tab", "recovery");
    assert.equal(await retryIn(security).isVisible(), !baseline);
    assert.ok(await restore.isEnabled());
    if (baseline) assert.ok(await security.getByText(/Device records are still loading or awaiting checks/).isVisible());
    else assert.ok(await security.getByText(/could not read this wallet’s device records/).isVisible());
    await capture(page, "security-first-failure", width);

    await call("tab", "members");
    if (!baseline) await retryIn(devices).press("Enter");
    await call("read");
    assert.ok(await devices.locator(".member").getByText("Example device 2", { exact: true }).isVisible());
    assert.ok(await devices.getByRole("button", { name: "Back up key share", exact: true }).isEnabled());
    if (!baseline) assert.ok(await isFocused(devices));
    await call("fail");
    assert.equal(await retryIn(devices).isVisible(), !baseline);
    assert.ok(await devices.locator(".member").getByText("Example device 2", { exact: true }).isVisible());
    assert.equal(await devices.getByText("Last read", { exact: true }).count(), baseline ? 0 : 3);
    assert.ok(await devices.getByRole("button", { name: "Back up key share", exact: true }).isEnabled());
    await capture(page, "devices-retained-failure", width);
    if (!baseline) await retryIn(devices).press("Enter");
    await call("read");
    await call("tab", "recovery");
    await loss.locator("summary").click();
    await choice(1).check();
    assert.match(await estimate.innerText(), /2 joined devices remain in this scenario/);
    if (!baseline) {
      await security.locator("#security-signer-1 > summary").click();
      assert.ok(await security.getByRole("button", { name: "Check file for the Zcash share of device 1", exact: true }).isEnabled());
    }
    await capture(page, "security-checked-scenario", width);

    await call("fail");
    assert.equal(await loss.getAttribute("open"), "", "The user's disclosure stays open");
    assert.ok(await choice(1).isChecked(), "The chosen case is retained");
    assert.equal(await choice(1).isDisabled(), !baseline);
    assert.equal(await estimate.count(), baseline ? 1 : 0);
    assert.equal(await retryIn(security).isVisible(), !baseline);
    assert.ok(await restore.isEnabled());
    if (!baseline) {
      assert.ok(await loss.getByText("Device-loss estimate paused", { exact: true }).isVisible());
      assert.ok(await security.getByText("Previously read device", { exact: false }).first().isVisible());
      assert.ok(await security.getByRole("button", { name: "Check file for the Zcash share of device 1", exact: true }).isEnabled());
      await choice(1).press("Space");
      assert.ok(await choice(1).isChecked(), "The paused estimate cannot change the existing choices");
    }
    await capture(page, "security-paused-scenario", width);

    if (!baseline) {
      await retryIn(security).press("Enter");
      await settleOverview(page);
      assert.equal(await retryIn(security).getAttribute("aria-disabled"), "true");
      assert.ok(await isFocused(retryIn(security)));
      assert.ok(await choice(1).isChecked());
      assert.ok(await choice(1).isDisabled());
      assert.equal(await estimate.count(), 0);
      await call("read");
      assert.ok(await isFocused(security));
      assert.equal(await loss.getAttribute("open"), "");
      assert.ok(await choice(1).isChecked());
      assert.ok(await choice(1).isEnabled());
      assert.match(await estimate.innerText(), /2 joined devices remain in this scenario/);
      assert.ok(await loss.getByRole("status").isVisible());

      await call("fail");
      await retryIn(security).press("Enter");
      await settleOverview(page);
      await restore.evaluate(node => {
        globalThis.formedRosterFixture.read();
        node.focus();
      });
      await settleOverview(page);
      assert.ok(await isFocused(restore), "Retry completion respects a focus move before paint");

      await call("tab", "settings");
      await page.locator("#panel-settings summary").filter({ hasText: /^Diagnostics/ }).press("Enter");
      await page.locator('[data-key="help-backup-1"]').press("Enter");
      await settleOverview(page);
      const signer = security.locator("#security-signer-1 summary").first();
      assert.ok(await isFocused(signer), "Diagnostics leads to the exact device");
      await signer.press("Enter");
      assert.ok(await security.locator('[data-key="security-backup-1-zec"]').isVisible());
      await call("tab", "settings");
      const diagnostics = page.locator("#panel-settings summary").filter({ hasText: /^Diagnostics/ });
      if (!await diagnostics.evaluate(node => node.parentElement.open)) await diagnostics.press("Enter");
      await page.locator('[data-key="help-address-checks"]').press("Enter");
      await settleOverview(page);
      assert.ok(await isFocused(security.locator("#security-signers-title")));

      await call("fail");
      await restore.press("Enter");
      assert.ok(await security.getByRole("button", { name: "Choose recovery file", exact: true }).isVisible());
      await call("rule", 3);
      assert.equal(await loss.getAttribute("open"), null, "A rule change starts a new scenario");
      assert.equal(await choice(1).isChecked(), false);
      await loss.locator("summary").press("Enter");
      await call("open", 1, "recovery");
      await call("read");
      assert.equal(await loss.getAttribute("open"), null, "A different wallet starts a new scenario");
      assert.equal(await choice(1).isChecked(), false);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Reproduced speculative device rows and a stale security estimate on a formed wallet."
    : "Verified scoped retry, retained device records and same-scope security estimate recovery.");
} finally {
  await browser.close();
}
