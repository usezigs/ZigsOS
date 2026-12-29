// Browser-intercepted file selection with inert synthetic files. No restore is submitted.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_RESTORE_CHOOSER_BASELINE === "1";
const output = browserOutput(baseline ? "restore-chooser-before" : "restore-chooser-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(7000);
const errors = [];
page.on("pageerror", error => errors.push(error.name));
const dialog = page.getByRole("dialog", { name: "Restore a backup", exact: true });
const selectedName = "Example recovery file.zigsbackup";
const file = { name: selectedName, mimeType: "application/json", buffer: Buffer.from('{"kind":"zigs-backup"}') };
const isFocused = node => node.evaluate(element => element === document.activeElement);
const opener = () => page.evaluate(async () => (await import("/app-loop.js")).opener);

async function show(tab, theme, { mode, welcome } = {}) {
  await page.evaluate(async ({ tab, theme, mode, welcome }) => {
    const { state, ui } = await import("/app-state.js");
    const { el, act } = await import("/app-dom.js");
    const { draw } = await import("/app-loop.js");
    delete globalThis.__messagingView;
    if (welcome) Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
    if (mode) {
      const { restore } = await import("/app-backups.js");
      const { receiveFixture } = await import("/test/sol-receive-fixture.mjs");
      const { plainDetailsView } = await import("/sol/plain/view.js");
      const { solView } = await import("/sol/view.js");
      const c = receiveFixture(el, mode);
      const actions = { restoreFile: restore };
      if (mode !== "plain") {
        c.docs.solstart = {};
        c.docs.soldone = {};
      }
      // Keep the real Solana components without booting an engine or chain controller.
      globalThis.__messagingView = () => el("section", { class: "page" }, el("h1", {}, "Solana"),
        mode === "plain" ? plainDetailsView(c, act, actions, "settings") : solView(c, act, actions));
    }
    ui.tab = tab;
    document.documentElement.dataset.theme = theme;
    draw();
  }, { tab, theme, mode, welcome });
}

async function startChooser(button, input) {
  await button.waitFor();
  await settleOverview(page);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button.press("Enter")]);
  assert.equal(await chooser.element().getAttribute("id"), input);
  assert.equal(chooser.isMultiple(), false);
  assert.equal(await dialog.count(), 0, "Opening the browser chooser alone does not open the restore dialog");
  return chooser;
}

async function verify(button, input, surface, width, { moveFocus, escape } = {}) {
  const chooser = await startChooser(button, input);
  if (moveFocus) {
    await moveFocus.focus();
    assert.ok(await isFocused(moveFocus), "The browser page focus moved while the intercepted chooser was open");
  }
  await chooser.setFiles(file);
  await dialog.waitFor();
  assert.ok(await dialog.getByText("Selected file: " + selectedName, { exact: true }).isVisible());
  assert.ok(await isFocused(dialog.getByRole("heading", { name: "Restore a backup", exact: true })),
    "Restore starts at its heading");
  const tracked = await opener();
  const visibleKey = await button.getAttribute("data-key");
  assert.equal(tracked, baseline ? await page.locator("#" + input).getAttribute("data-key") : visibleKey, surface);

  if (escape) await page.keyboard.press("Escape");
  else await dialog.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await dialog.waitFor({ state: "detached" });
  await settleOverview(page);
  if (baseline) {
    assert.ok(!await isFocused(button), `${surface} loses its visible opener`);
    assert.ok(await page.evaluate(() => document.activeElement === document.body), surface);
  } else {
    assert.ok(await isFocused(button), `${surface} returns keyboard focus to its initiating control`);
    const visible = await button.evaluate(node => {
      const box = node.getBoundingClientRect();
      const dock = document.getElementById("tab-bar")?.getBoundingClientRect();
      const header = document.querySelector(".wallet-context-header")?.getBoundingClientRect();
      const top = Math.max(0, header?.bottom || 0);
      const bottom = dock?.height ? Math.min(innerHeight, dock.top) : innerHeight;
      const x = box.left + box.width / 2;
      const hits = [box.top + 2, box.top + box.height / 2, box.bottom - 2]
        .every(y => node.contains(document.elementFromPoint(x, y)));
      return { clear: hits && box.top >= top + 4 && box.bottom <= bottom - 4,
        y: box.top, end: box.bottom, top, bottom, hits };
    });
    assert.ok(visible.clear, `${surface} ${width} opener occluded: ${JSON.stringify(visible)}`);
  }
  await page.screenshot({ path: resolve(output, `${surface}-${width}.png`), animations: "disabled" });
}

async function verifyNoSelection(button) {
  const chooser = await startChooser(button, "restore-recovery-page");
  // Playwright intercepts the picker instead of showing an operating system dialog.
  await chooser.setFiles([]);
  await settleOverview(page);
  assert.equal(await dialog.count(), 0);
  assert.equal(await page.locator("#restore-recovery-page").evaluate(input => input.files.length), 0);
}

try {
  await page.route(OVERVIEW_ORIGIN + "/test/sol-receive-fixture.mjs", route =>
    route.fulfill({ path: "web/test/sol-receive-fixture.mjs", contentType: "text/javascript" }));
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await overviewFixture(context, page, { messaging: true });
    await show("recovery-files", theme);
    const recovery = page.getByRole("button", { name: "Restore from a file", exact: true });
    await verifyNoSelection(recovery);
    await verify(recovery, "restore-recovery-page", "recovery", width, {
      moveFocus: page.getByRole("button", { name: "View recovery status in Security", exact: true }),
    });

    await show("settings", theme);
    await verify(page.getByRole("button", { name: "Choose recovery file", exact: true }),
      "restore-account-settings", "settings", width, { escape: true });
    await page.locator("summary").getByText(baseline ? "On-chain messaging account" : "Zcash messaging account", { exact: true }).click();
    await verify(page.getByRole("button", { name: "Recover access", exact: true }),
      "restore-account-settings", "settings-account", width);

    await show("recovery", theme);
    await page.locator("#security-restore > summary").click();
    await verify(page.locator('[data-key="security-restore-file"]'),
      "security-restore-input", "security", width);

    await show("chats", theme);
    await page.getByRole("tab", { name: "Network messages", exact: true }).click();
    await verify(page.getByRole("region", { name: "Set up Zcash messages" })
      .getByRole("button", { name: "Recover access", exact: true }), "messages-restore", "messages", width);

    await show("solana", theme, { mode: "plain" });
    await page.getByText("Solana recovery files", { exact: true }).click();
    await verify(page.getByRole("button", { name: "Restore a backup of the Solana part", exact: true }),
      "sol-restore", "solana-public", width);
    for (const mode of ["devnet", "private"]) {
      await show("solana", theme, { mode });
      await verify(page.getByRole("button", { name: "Restore Solana part from a backup", exact: true }),
        "sol-restore", "solana-" + mode, width);
    }

    await show("overview", theme, { welcome: true });
    await verify(page.getByRole("button", { name: baseline ? "Recover access" : "Restore from a recovery file", exact: true }),
      "restore", "welcome", width);
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Reproduced focus loss after canceling Restore on desktop and mobile."
    : "Verified focus restoration across file-driven Restore entries on desktop and mobile.");
} finally {
  await browser.close();
}
