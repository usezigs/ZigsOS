import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_RECOVERY_GUIDANCE_BASELINE === "1";
const output = browserOutput(baseline ? "recovery-entry-before" : "recovery-entry-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", error => errors.push(error.name));

async function show(tab, theme, welcome = false) {
  await page.evaluate(async ({ tab, theme, welcome }) => {
    const { ui, state } = await import("/app-state.js");
    if (welcome) Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
    ui.tab = tab;
    document.documentElement.dataset.theme = theme;
    (await import("/app-loop.js")).draw();
  }, { tab, theme, welcome });
}

const timing = /Encrypted files .*passphrase.*unencrypted .*as soon as you select it/s;

async function proveEntry(button, guidance, name, width, input) {
  await button.waitFor();
  if (guidance) {
    const described = await button.getAttribute("aria-describedby");
    assert.ok(described?.split(/\s+/).includes(guidance), "the action names its guidance before file selection");
    const note = page.locator(`#${guidance}`);
    assert.equal(await note.isVisible(), true);
    assert.match(await note.innerText(), timing);
  } else {
    assert.equal(await button.getAttribute("aria-describedby"), null);
  }
  await button.focus();
  await settleOverview(page);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true, animations: "disabled" });
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button.press("Enter")]);
  assert.equal(chooser.isMultiple(), false);
  assert.equal(await chooser.element().getAttribute("id"), input);
  assert.equal(await page.getByRole("dialog", { name: "Restore a backup" }).count(), 0,
    "opening the chooser alone does not start a restore");
}

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await overviewFixture(context, page, { messaging: true });
    await show("settings", theme);
    await proveEntry(page.getByRole("button", { name: baseline ? "Choose file" : "Choose recovery file", exact: true }),
      baseline ? null : "settings-restore-guidance", "settings", width, "restore-account-settings");

    await show("recovery-files", theme);
    await proveEntry(page.getByRole("button", { name: baseline ? "Restore a device" : "Restore from a recovery file", exact: true }),
      "restore-file-guidance", "recovery", width, baseline ? null : "restore-recovery-page");
    if (!baseline) {
      assert.match(await page.locator("#restore-file-scope").innerText(), /original wallet and device.*Messaging and Business access backups/);
      assert.equal(await page.getByRole("button", { name: "View recovery status in Security", exact: true }).count(), 1);
      assert.equal(await page.getByRole("button", { name: "Review signing devices", exact: true }).count(), 0);
      await page.evaluate(async () => {
        const { state } = await import("/app-state.js");
        const { setSecrets } = await import("/app-keystore.js");
        state.seats[1].uid = "synthetic-recovery-1";
        state.seats[2].uid = "synthetic-recovery-2";
        setSecrets({
          [state.gid + ":1"]: { uid: state.seats[1].uid, keyPackage: {}, backupSaved: true },
          [state.gid + ":2"]: { uid: state.seats[2].uid, keyPackage: {} },
        });
        (await import("/app-loop.js")).draw();
      });
      assert.equal(await page.getByText("Zcash · Save recorded · file unchecked", { exact: true }).isVisible(), true);
      assert.equal(await page.getByText("Zcash · No save or check recorded", { exact: true }).isVisible(), true);
    }

    await show("overview", theme, true);
    await proveEntry(page.getByRole("button", { name: baseline ? "Recover access" : "Restore from a recovery file", exact: true }),
      baseline ? null : "welcome-restore-guidance", "welcome", width, "restore");
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured chooser guidance before the change." : "Verified recovery guidance and the existing file choosers.");
} finally {
  await browser.close();
}
