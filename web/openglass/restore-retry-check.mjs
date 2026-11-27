// The wallet handles the file chooser and review. A synthetic worker opens a disposable fixture.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_RESTORE_RETRY_BASELINE === "1";
const output = browserOutput(baseline ? "restore-retry-before" : "restore-retry-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", error => errors.push(error.name));
const rejection = "Wrong passphrase, or the file is damaged.";
const missing = "Enter the passphrase of this backup.";
const fileName = "Example recovery.zigsbackup";
const opener = page.getByRole("button", { name: "Restore from a recovery file", exact: true });
const dialog = page.getByRole("dialog", { name: "Restore a backup", exact: true });
const pass = dialog.locator("#rs-pass");
const submit = dialog.getByRole("button", { name: baseline ? "Restore backup" : "Review file", exact: true });
const reason = dialog.locator("#restore-error");
const banner = page.locator("#banner");
const isFocused = node => node.evaluate(element => element === document.activeElement);
const attempts = () => page.evaluate(() => globalThis.mockRestoreAttempts);

async function mount(theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async ({ theme, rejection }) => {
    const { ui } = await import("/app-state.js");
    const { setZ } = await import("/app-engine.js");
    const { draw } = await import("/app-loop.js");
    setZ({});
    globalThis.mockRestoreAttempts = 0;
    globalThis.Worker = class {
      postMessage({ id, method, args }) {
        if (method !== "backupOpen") throw new Error("Unexpected synthetic worker method");
        globalThis.mockRestoreAttempts++;
        const ok = args[0] === "synthetic opened input";
        const group = "ef".repeat(10), seat = 2;
        const share = { identifier: "sample-id", verifying_share: "sample-verifying", signing_share: "sample-secret" };
        const out = JSON.stringify({
          kind: "zigs-device-backup", version: 1, group, seat,
          zcash: { kind: "zigs-key-share", group, seat, groupName: "Example reserve", threshold: 2, of: 3,
            wallet: { network: "testnet" }, secret: { keyPackage: share } },
          solana: { kind: "zigs-sol-backup", group, seat, cluster: "devnet", keyPackage: share,
            publicKeyPackage: {}, solSeed: "aa".repeat(32), groupKey: "bb".repeat(32) },
        });
        setTimeout(() => this.onmessage({ data: ok ? { id, ok, out } : { id, ok, error: rejection } }), 200);
      }
    };
    ui.tab = "recovery-files";
    document.documentElement.dataset.theme = theme;
    draw();
  }, { theme, rejection });
}

async function openFile(name) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), opener.click()]);
  assert.equal(await chooser.element().getAttribute("id"), "restore-recovery-page");
  await chooser.setFiles({ name, mimeType: "application/json", buffer: Buffer.from('{"kind":"zigs-backup"}') });
  await dialog.waitFor();
  assert.ok(await dialog.getByText("Selected file: " + name, { exact: true }).isVisible());
}

async function capture(name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`),
    mask: baseline ? [pass] : [], maskColor: "#343b45", animations: "disabled" });
}

async function waitForRejection() {
  const location = baseline ? banner : dialog;
  const text = location.getByText(rejection, { exact: true });
  await text.waitFor();
  await submit.waitFor();
  await settleOverview(page);
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await mount(theme);
    await openFile(fileName);
    await pass.fill("synthetic rejected input");
    await submit.focus();
    await page.keyboard.press("Enter");
    const busy = dialog.getByRole("button", { name: "Opening backup…", exact: true });
    await busy.waitFor();
    assert.ok(await busy.isDisabled());
    assert.ok(await pass.isDisabled());
    await waitForRejection();
    assert.equal(await attempts(), 1);
    await capture("failed", width);

    if (baseline) {
      assert.equal(await dialog.getByText(rejection, { exact: true }).count(), 0);
      assert.equal(await pass.inputValue(), "synthetic rejected input");
      assert.ok(await isFocused(submit), "Release resumes at the failed submit action");
      await page.keyboard.press("Enter");
      await busy.waitFor();
      await waitForRejection();
      assert.equal(await attempts(), 2, "Enter resubmits the same failed input");
      await page.locator("#banner-close").click();
      await settleOverview(page);
      assert.ok(await dialog.isVisible());
      assert.equal(await banner.isVisible(), false);
      assert.ok(!await dialog.evaluate(node => node.contains(document.activeElement)));
      await capture("error-dismissed", width);
      const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
      await cancel.focus();
      await page.keyboard.press("Enter");
      await dialog.waitFor({ state: "detached" });
      continue;
    }

    assert.equal(await reason.innerText(), rejection);
    assert.equal(await reason.getAttribute("role"), "alert");
    assert.equal(await pass.getAttribute("aria-describedby"), "restore-file-help restore-business-warning restore-error");
    assert.equal(await pass.inputValue(), "");
    assert.ok(await isFocused(pass), "The next keyboard action starts at the passphrase field");
    assert.equal(await banner.isVisible(), false, "Failure appears inside the active dialog");
    assert.ok(await dialog.getByText("Selected file: " + fileName, { exact: true }).isVisible());
    await page.keyboard.press("Enter");
    await dialog.getByText(missing, { exact: true }).waitFor();
    assert.equal(await attempts(), 1, "An empty submission stays in the dialog");
    assert.ok(await isFocused(pass));

    await pass.fill("synthetic fresh input");
    await page.keyboard.press("Enter");
    await busy.waitFor();
    assert.equal(await reason.count(), 0, "An active retry clears the previous reason");
    await waitForRejection();
    assert.equal(await attempts(), 2);
    assert.equal(await pass.inputValue(), "");
    assert.ok(await isFocused(pass));
    assert.equal(await page.evaluate(async () => (await import("/app-backups.js")).restoreWatch.size), 0,
      "An open failure never starts verification of a restored share");

    const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
    await cancel.focus();
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    assert.ok(await opener.isEnabled(), "Cancel leaves the Recovery file chooser available");
    await openFile("Example replacement.zigsbackup");
    assert.equal(await reason.count(), 0, "A newly chosen file begins without the earlier error");
    assert.equal(await pass.inputValue(), "");
    assert.equal(await pass.getAttribute("aria-describedby"), "restore-file-help restore-business-warning");
    assert.equal(await attempts(), 2, "Selecting an encrypted file does not open it");

    await pass.fill("synthetic opened input");
    await submit.click();
    const review = page.getByRole("dialog", { name: "Review recovery file", exact: true });
    await review.waitFor();
    await settleOverview(page);
    assert.ok(await isFocused(review.getByRole("heading", { name: "Review recovery file" })));
    const copy = await review.innerText();
    assert.match(copy, /Example reserve[\s\S]*Device 2[\s\S]*Zcash Testnet and Solana Devnet[\s\S]*2 of 3 approvals/);
    assert.match(copy, /file is for a different wallet/);
    assert.doesNotMatch(copy, /sample-secret|sample-verifying|synthetic opened input/);
    await page.keyboard.press("Enter");
    assert.ok(await review.isVisible(), "Enter on the review title does not start recovery");
    assert.equal(await page.evaluate(async () => (await import("/app-backups.js")).restoreWatch.size), 0);
    await capture("review", width);

    const [replacement] = await Promise.all([page.waitForEvent("filechooser"),
      review.getByRole("button", { name: "Choose another file", exact: true }).click()]);
    await replacement.setFiles({ name: "Example next file.zigsbackup", mimeType: "application/json",
      buffer: Buffer.from('{"kind":"zigs-backup"}') });
    await dialog.waitFor();
    await settleOverview(page);
    assert.equal(await pass.inputValue(), "");
    assert.ok(await isFocused(dialog.getByRole("heading", { name: "Restore a backup" })));
    assert.equal(await page.getByRole("button", { name: "Restore access", exact: true }).count(), 0,
      "Changing files discards the prior review");
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured the original failed restore, keyboard repeat, and dismissible error."
    : "Verified inline restore failure, blank focused retry, and cancellation on desktop and mobile.");
} finally {
  await browser.close();
}
