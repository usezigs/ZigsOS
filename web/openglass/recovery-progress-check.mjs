// Real Recovery and Security views with a synthetic pending receipt. No file or key is imported.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_RECOVERY_PROGRESS_BASELINE === "1";
const output = browserOutput(baseline ? "recovery-progress-before" : "recovery-progress-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));

async function mount(theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async theme => {
    const { state, ui, showBanner } = await import("/app-state.js");
    const { restoreWatch } = await import("/app-backups.js");
    const { draw } = await import("/app-loop.js");
    const target = { g: state.g, gid: state.gid, wallet: state.wallet };
    const other = state.groups[1], watch = "synthetic-pending-restore";
    restoreWatch.set(watch, { gid: target.gid, seat: 2 });
    ui.tab = "recovery-files";
    document.documentElement.dataset.theme = theme;
    showBanner("info", "Backup opened for device 2 of Everyday wallet. Checking that this share matches the wallet. Keep the wallet open.");
    draw();
    globalThis.recoveryProgressFixture = {
      show(wallet) {
        Object.assign(state, wallet === "target" ? target : wallet === "loading" ? { ...target, g: null, wallet: null }
          : { gid: other.id, g: other, wallet: { ...target.wallet, address: "utest1" + "v".repeat(180) } });
        ui.tab = "recovery-files";
        draw();
      },
      checkSolana() { restoreWatch.get(watch).phase = "solana"; draw(); },
      finish() { restoreWatch.delete(watch); draw(); },
    };
  }, theme);
}

async function capture(name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true });
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await mount(theme);
    const recovery = page.locator("#panel-recovery-files");
    await recovery.getByRole("heading", { name: "Recovery", exact: true }).waitFor();
    const pending = page.locator('[data-restore-progress="checking"]');
    const note = recovery.locator('[data-restore-progress="checking"]');
    assert.equal(await note.count(), baseline ? 0 : 1);
    assert.equal(await recovery.getByText(/Everyday wallet · 2 of 3/).isVisible(), true);
    await capture("recovery-banner", width);
    await page.locator("#banner-close").click();
    await page.locator("#banner").waitFor({ state: "hidden" });
    if (baseline) assert.equal(await note.count(), 0, "Dismissing the banner originally removed the only progress indication");
    else assert.match(await note.innerText(), /Checking device 2 against this wallet/);
    await capture("recovery-banner-dismissed", width);

    await recovery.getByRole("button", { name: "View recovery status in Security", exact: true }).click();
    await pending.waitFor();
    assert.match(await pending.innerText(), /Checking device 2 against this wallet/);
    await capture("wallet-security-same-pending-restore", width);

    if (!baseline) {
      await page.evaluate(() => globalThis.recoveryProgressFixture.show("loading"));
      assert.match(await note.innerText(), /Checking device 2 against this wallet/, "Progress survives while the target wallet record loads");
      await page.evaluate(() => globalThis.recoveryProgressFixture.show("other"));
      assert.equal(await recovery.getByText(/Travel wallet · 2 of 3/).isVisible(), true);
      assert.equal(await note.count(), 0, "An unrelated wallet never inherits the pending restore notice");
      await page.evaluate(() => globalThis.recoveryProgressFixture.show("target"));
      assert.match(await note.innerText(), /Checking device 2 against this wallet/);
      await page.evaluate(() => globalThis.recoveryProgressFixture.checkSolana());
      assert.match(await note.innerText(), /Zcash matched for device 2. Checking the Solana part/,
        "A combined file distinguishes the completed Zcash check from pending Solana");
      await page.evaluate(() => globalThis.recoveryProgressFixture.finish());
      assert.equal(await note.count(), 0, "The notice clears when the existing restore check ends");
    }
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Reproduced Recovery losing pending restore context when its banner is dismissed."
    : "Verified persistent Recovery restore context, wallet isolation, and clearing after the check ends.");
} finally {
  await browser.close();
}
