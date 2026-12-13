// Production dialogs and focus loop with a synthetic opener. No files are selected or read.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_RECOVERY_FOCUS_BASELINE === "1";
const output = browserOutput(baseline ? "recovery-entry-focus-before" : "recovery-entry-focus-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));

// Subscribe before the first navigation so interception is active for both keyboards.
let activations = 0;
page.on("filechooser", () => { activations++; });
const isFocused = node => node.evaluate(element => element === document.activeElement);
const press = async node => { await node.focus(); await page.keyboard.press("Enter"); };

async function mount(theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async theme => {
    const { state, ui } = await import("/app-state.js");
    const { draw, render } = await import("/app-loop.js");
    const { el } = await import("/app-dom.js");
    const trigger = (label, run, key) => el("button", { class: "btn", type: "button", "data-key": key,
      onclick: () => { run(); render(); } }, label);
    globalThis.__messagingView = () => el("section", { class: "page business-workspace", id: "panel-recovery-files",
      "data-key": "panel-recovery-files", tabindex: "-1" }, el("h1", {}, "Recovery"),
    trigger("Check recovery file", () => {
      ui.backup = { check: true, gid: state.gid, seat: 2, chain: "zec", busy: false, file: null, error: "" };
    }, "fixture-check-opener"),
    trigger("Restore a device", () => {
      ui.restore = { name: "Example recovery file.zigsbackup", text: "", busy: false };
    }, "fixture-restore-opener"));
    ui.tab = "recovery-files";
    document.documentElement.dataset.theme = theme;
    draw();
  }, theme);
}

async function capture(name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`) });
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await mount(theme);
    const checkOpener = page.getByRole("button", { name: "Check recovery file", exact: true });
    const restoreOpener = page.getByRole("button", { name: "Restore a device", exact: true });
    await press(checkOpener);
    const check = page.getByRole("dialog", { name: "Check saved ZEC file", exact: true });
    await check.waitFor();
    const chooser = check.getByRole("button", { name: "Choose recovery file", exact: true });
    if (baseline) {
      assert.equal(await check.evaluate(element => element.contains(document.activeElement)), false,
        "The original Check dialog attempts to focus a hidden file input and leaves focus outside");
    } else assert.ok(await isFocused(chooser), "Check starts on the visible native file chooser control");
    await capture("check-entry", width);
    if (!baseline) {
      const before = activations;
      const fileChooser = page.waitForEvent("filechooser");
      await page.keyboard.press("Enter");
      const opened = await fileChooser;
      assert.equal(activations, before + 1);
      assert.equal(await opened.element().evaluate(node => node.id), "bc-file");
      assert.equal(await check.locator("#bc-file").evaluate(node => node.files.length), 0, "The chooser opens with no selected file");
    }
    await press(check.getByRole("button", { name: "Cancel", exact: true }));
    await check.waitFor({ state: "detached" });
    assert.ok(await isFocused(checkOpener), "Canceling Check returns focus to its opener");

    await press(restoreOpener);
    const restore = page.getByRole("dialog", { name: "Restore a backup", exact: true });
    await restore.waitFor();
    if (baseline) assert.ok(await isFocused(restore.locator("#rs-pass")), "The original Restore dialog jumps straight to the passphrase");
    else {
      assert.ok(await isFocused(restore.getByRole("heading", { name: "Restore a backup", exact: true })),
        "Restore starts on its title, leaving the passphrase inactive while the user reads the file scope");
      assert.ok(!await isFocused(restore.locator("#rs-pass")), "Restore does not automatically activate the passphrase input");
    }
    await capture("restore-entry", width);
    await press(restore.getByRole("button", { name: "Cancel", exact: true }));
    await restore.waitFor({ state: "detached" });
    assert.ok(await isFocused(restoreOpener), "Canceling Restore returns focus to its opener");
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured original Recovery dialog entry focus at desktop and mobile widths."
    : "Verified Recovery Check and Restore entry focus and keyboard cancellation at desktop and mobile widths.");
} finally {
  await browser.close();
}
