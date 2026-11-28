// Real Check dialog and read-only validator. Only the local expected share and opener are fixtures.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_BACKUP_CHECK_RETRY_BASELINE === "1";
const output = browserOutput(baseline ? "backup-check-retry-before" : "backup-check-retry-after");
const browser = await launchTestBrowser();
const source = await readFile("web/app-backups.js", "utf8");
const expectedFunction = "export function backupCheckExpected(gid, seat, chain) {";
assert.ok(source.includes(expectedFunction));
const fixtureSource = source.replace(expectedFunction, expectedFunction
  + '\n  if (globalThis.checkRetryFixture) return { kind: "zigs-key-share", group: gid, seat };');
const malformed = { name: "Example incorrect file.json", mimeType: "application/json", buffer: Buffer.from("{}") };
const encrypted = { name: "Example encrypted file.zigsbackup", mimeType: "application/json",
  buffer: Buffer.from('{"kind":"zigs-backup"}') };
const focused = locator => locator.evaluate(node => node === document.activeElement);

async function choose(page, dialog, file) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"),
    dialog.getByRole("button", { name: /^Choose (recovery|another) file$/ }).click()]);
  await chooser.setFiles(file);
  await dialog.getByText(file.name, { exact: true }).waitFor();
}

async function capture(page, pass, name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`), mask: [pass], animations: "disabled" });
}

async function checkRetryVisible(page, control) {
  if (baseline) return;
  await page.waitForFunction(key => {
    const target = document.querySelector(`[data-key="${key}"]`);
    const note = document.getElementById("bc-error");
    const dialog = target?.closest(".dialog");
    if (!dialog || !note) return false;
    const sheet = dialog.getBoundingClientRect();
    const actions = dialog.querySelector(".dialog-actions");
    const bottom = getComputedStyle(actions).position === "sticky"
      ? actions.getBoundingClientRect().top : sheet.bottom;
    return [target, note].every(node => {
      const box = node.getBoundingClientRect();
      return box.top >= Math.max(0, sheet.top) && box.bottom <= Math.min(innerHeight, bottom);
    });
  }, await control.getAttribute("data-key"));
}

try {
  const layouts = [[1440, 1000, "dark"], [390, 844, "light"]];
  if (!baseline) layouts.push([360, 460, "light"], [844, 390, "dark"]);
  for (const [width, height, theme] of layouts) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await page.route(`${OVERVIEW_ORIGIN}/app-backups.js`, route => route.fulfill({
      body: fixtureSource, contentType: "application/javascript",
    }));
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(async theme => {
      const { ui } = await import("/app-state.js");
      const { draw } = await import("/app-loop.js");
      const { setZ } = await import("/app-engine.js");
      const { el } = await import("/app-dom.js");
      setZ({});
      globalThis.checkRetryFixture = { calls: 0 };
      globalThis.Worker = class {
        postMessage({ id, method }) {
          if (method !== "backupOpen") throw new Error("Unexpected synthetic worker call");
          globalThis.checkRetryFixture.calls++;
          setTimeout(() => this.onmessage({ data: { id, ok: false, error: "Synthetic opening refusal" } }), 160);
        }
      };
      globalThis.__messagingView = () => el("section", { class: "page" }, el("h1", {}, "Recovery"),
        el("button", { class: "btn", type: "button", "data-key": "fixture-backup-check", onclick: async () => {
          (await import("/app-backups.js")).openBackupCheck(1, "zec");
        } }, "Check recovery file"));
      ui.tab = "recovery-files";
      document.documentElement.dataset.theme = theme;
      draw();
    }, theme);
    const opener = page.getByRole("button", { name: "Check recovery file", exact: true });
    await opener.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Check saved ZEC file", exact: true });
    const action = dialog.getByRole("button", { name: "Check saved file", exact: true });
    const pass = dialog.getByLabel("Passphrase", { exact: true });
    const alert = dialog.getByRole("alert");
    await dialog.waitFor();

    await action.press("Enter");
    await alert.getByText(/Enter the passphrase/).waitFor();
    assert.equal(await focused(pass), !baseline, "the empty submission should guide keyboard input");
    await checkRetryVisible(page, pass);
    await capture(page, pass, "missing-passphrase", width);

    await choose(page, dialog, malformed);
    await pass.fill("synthetic check attempt");
    await action.press("Enter");
    await alert.getByText(/This is not an encrypted Zigs recovery file/).waitFor();
    const picker = dialog.getByRole("button", { name: "Choose another file", exact: true });
    assert.equal(await focused(picker), !baseline, "the wrong file should direct focus to the chooser");
    assert.equal(await page.evaluate(() => globalThis.checkRetryFixture.calls), 0);
    await checkRetryVisible(page, picker);
    await capture(page, pass, "wrong-file", width);

    await choose(page, dialog, encrypted);
    await pass.fill("synthetic rejected attempt");
    await action.press("Enter");
    await alert.getByText(/The file could not be opened/).waitFor();
    assert.equal(await focused(pass), !baseline, "a failed opening should direct focus to the cleared passphrase");
    assert.equal(await pass.inputValue(), "");
    assert.equal(await dialog.getByText(encrypted.name, { exact: true }).isVisible(), true);
    assert.equal(await page.evaluate(() => globalThis.checkRetryFixture.calls), 1);
    if (!baseline) assert.match(await pass.getAttribute("aria-describedby"), /bc-error/);
    await checkRetryVisible(page, pass);
    await capture(page, pass, "opening-failed", width);

    if (!baseline) {
      await pass.fill("synthetic retry using the selected file");
      await action.press("Enter");
      await page.waitForFunction(() => globalThis.checkRetryFixture.calls === 2);
      await alert.getByText(/or choose a different saved file/).waitFor();
      assert.equal(await page.evaluate(() => globalThis.checkRetryFixture.calls), 2);
      assert.equal(await focused(pass), true);
    }
    await dialog.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await focused(opener), true);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Captured backup check retry with missing corrective focus."
    : "Verified read-only backup check retry focus at desktop and mobile widths.");
} finally {
  await browser.close();
}
