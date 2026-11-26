// Isolated recovery presentation. Records are synthetic and never enter the export engine.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("device-backup");
const browser = await launchTestBrowser();
const errors = [];

async function mount(page, theme) {
  await page.evaluate(async theme => {
    const { state, ui } = await import("/app-state.js");
    const { setSecrets } = await import("/app-keystore.js");
    const { setDownloads } = await import("/app-groups.js");
    const { signPins } = await import("/app-filter.js");
    const { setZ } = await import("/app-engine.js");
    const { draw } = await import("/app-loop.js");
    state.g.version = 1;
    state.g.name = "Studio wallet";
    delete signPins["version:" + state.gid];
    state.seats[2] = { uid: "synthetic-recovery-device", name: "Example laptop" };
    const share = { identifier: "synthetic-identifier", verifying_share: "synthetic-verifier" };
    setSecrets({ [state.gid + ":2"]: {
      uid: state.seats[2].uid, keyPackage: share, checkedWallet: JSON.stringify(state.wallet),
      sol: { keyPackage: share, solSeed: "00".repeat(32), groupKey: "11".repeat(32), cluster: "devnet" },
    } });
    setZ({});
    setDownloads({ save() { throw new Error("The presentation fixture must not export shares."); } });
    ui.tab = "recovery-files";
    document.documentElement.dataset.theme = theme;
    draw();
  }, theme);
}

async function capture(page, name, width, theme) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}-${theme}.png`), animations: "disabled" });
}

try {
  for (const [width, height] of [[1440, 1000], [390, 844], [320, 667]]) {
    for (const theme of ["dark", "light"]) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      page.on("pageerror", error => errors.push(error.name));
      await overviewFixture(context, page, { messaging: true });
      await mount(page, theme);
      const recovery = page.locator("#panel-recovery-files");
      await recovery.getByRole("heading", { name: "Recovery", exact: true }).waitFor();
      const saveFile = recovery.getByRole("button", { name: "Save recovery file for Example laptop, device 2", exact: true });
      const checkFile = recovery.getByRole("button", { name: "Check recovery file for Example laptop, device 2", exact: true });
      assert.equal(await saveFile.count(), 1);
      assert.equal(await checkFile.count(), 1);
      assert.equal(await recovery.getByText("Zcash + Solana · one encrypted file", { exact: true }).isVisible(), true);
      assert.equal(await recovery.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await capture(page, "recovery", width, theme);

      await saveFile.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Back up device 2", exact: true });
      await dialog.waitFor();
      await page.waitForFunction(() => document.activeElement?.id === "backup-title");
      const include = dialog.getByRole("checkbox", { name: /^Include Solana in this file/ });
      assert.equal(await include.count(), 1);
      assert.equal(await include.isChecked(), true);
      assert.match(await dialog.locator("#backup-wallet-scope").innerText(), /Zcash Testnet · Solana Devnet$/);
      assert.match(await dialog.innerText(), /Includes Zcash and Solana.*one encrypted file with one passphrase/);
      assert.equal(await dialog.getByLabel("Passphrase", { exact: true }).inputValue(), "");
      assert.ok(await dialog.getByText("Use at least 16 characters, including 8 different characters.", { exact: true }).isVisible());
      await dialog.getByRole("button", { name: "Show passphrase", exact: true }).click();
      assert.equal(await dialog.locator("#bk-pass").getAttribute("type"), "text");
      assert.equal(await dialog.locator("#bk-again").getAttribute("type"), "password");
      await dialog.getByRole("button", { name: "Hide passphrase", exact: true }).click();
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await capture(page, "combined-save", width, theme);
      if (width < 760) {
        await dialog.locator("#bk-again").scrollIntoViewIfNeeded();
        assert.equal(await dialog.locator("#bk-again").isVisible(), true);
        assert.equal(await dialog.getByRole("button", { name: "Cancel", exact: true }).isVisible(), true);
        await capture(page, "combined-save-scrolled", width, theme);
        await include.scrollIntoViewIfNeeded();
      }

      await include.uncheck();
      assert.equal(await include.isChecked(), false);
      await page.waitForFunction(() => document.querySelector("#backup-wallet-scope")?.textContent === "Studio wallet · Zcash Testnet");
      assert.equal(await dialog.locator("#backup-wallet-scope").innerText(), "Studio wallet · Zcash Testnet");
      assert.match(await dialog.innerText(), /Includes Zcash for this device/);
      assert.equal(await dialog.getByLabel("Passphrase", { exact: true }).inputValue(), "");
      await capture(page, "zcash-only-save", width, theme);
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await dialog.waitFor({ state: "detached" });

      await checkFile.click();
      const check = page.getByRole("dialog", { name: "Check device recovery file", exact: true });
      await check.waitFor();
      assert.equal(await check.getByText("No file selected", { exact: true }).isVisible(), true);
      assert.equal(await check.getByLabel("Passphrase", { exact: true }).inputValue(), "");
      assert.equal(await check.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await capture(page, "combined-check", width, theme);
      await check.getByRole("button", { name: "Cancel", exact: true }).click();
      await check.waitFor({ state: "detached" });
      await context.close();
    }
  }
  assert.deepEqual(errors, []);
  console.log("Verified one per-device save/check control, both-chain coverage, explicit Zcash-only choice, and narrow layouts in both themes.");
} finally {
  await browser.close();
}
