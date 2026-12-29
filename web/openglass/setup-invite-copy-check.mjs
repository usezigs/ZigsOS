// Exercise clipboard decisions against the real setup renderer without any usable invitations.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("invite-copy-after");
const browser = await launchTestBrowser();

async function setup(page, theme) {
  await page.evaluate(async (theme) => {
    const { state, ui } = await import("/app-state.js");
    const { setSecrets, setGkeys } = await import("/app-keystore.js");
    const { signPins } = await import("/app-filter.js");
    const { beginGuided } = await import("/app-guided-setup.js");
    const { draw } = await import("/app-loop.js");
    const wallets = state.groups.map((group, index) => ({ ...group, version: 2,
      name: index ? "Example second setup" : "Example first setup" }));
    for (const wallet of wallets) delete signPins["version:" + wallet.id];
    const uid = "synthetic-setup-device";
    const markers = ["fixture-not-an-invitation-a", "fixture-not-an-invitation-b"];
    const keys = Object.fromEntries(wallets.map((wallet, index) => [wallet.id, markers[index]]));
    setSecrets(Object.fromEntries(wallets.map(wallet => [wallet.id + ":1", { uid }])));
    setGkeys(keys);
    const select = (index, version = 2) => {
      const group = wallets[index];
      group.version = version;
      Object.assign(state, { g: group, gid: group.id, groups: wallets, wallet: null,
        seats: { 1: { uid, name: "Example device" } }, seatsLoaded: true,
        seatsSettled: true, seatReadIssue: null, pending: false });
      ui.tab = "overview";
      draw();
    };
    const calls = [];
    const hasMarker = (text, index) => text.includes(markers[index]) && !text.includes(markers[1 - index]);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText(text) {
        return new Promise((resolve, reject) => calls.push({ text,
          complete: allowed => allowed ? resolve() : reject(new Error("Synthetic denial")),
        }));
      },
    } });
    globalThis.inviteCopyFixture = {
      select, draw, calls, hasMarker,
      leave() { ui.tab = "recovery-files"; draw(); },
      replaceInvite() { setGkeys({ ...keys, [wallets[0].id]: "fixture-replacement-marker" }); draw(); },
      restoreInvite() { setGkeys(keys); draw(); },
      ownership(kind) { beginGuided(wallets[0].id, { ownership: kind }); draw(); },
      observeSecond() { state.seats[2] = { uid: "synthetic-second-device" }; draw(); },
    };
    document.documentElement.dataset.theme = theme;
    select(0);
  }, theme);
}

async function pressCopy(button, number, wallet, message = false) {
  await button.press("Enter");
  assert.ok(await button.page().evaluate(({ number, wallet, message }) => {
    const { calls, hasMarker } = globalThis.inviteCopyFixture;
    const text = calls[number - 1]?.text;
    return calls.length === number && typeof text === "string" && hasMarker(text, wallet)
      && text.startsWith("I made a shared wallet") === message;
  }, { number, wallet, message }), "The intended synthetic invitation was passed once to the clipboard");
}

async function completeCopy(page, number, allowed = false) {
  await page.evaluate(({ number, allowed }) => globalThis.inviteCopyFixture.calls[number - 1].complete(allowed),
    { number, allowed });
  await settleOverview(page);
}

async function checkFallback(field, number) {
  await field.waitFor();
  assert.ok(await field.evaluate((node, number) => {
    const { calls } = globalThis.inviteCopyFixture;
    return node.value === calls[number - 1].text && node === document.activeElement
      && node.selectionStart === 0 && node.selectionEnd === node.value.length;
  }, number), "The original text is selected and focused in the private fallback");
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"], [320, 568, "light"], [320, 568, "dark"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", colorScheme: theme });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(5500);
      const errors = [];
      page.on("pageerror", error => errors.push(error.name));
      await overviewFixture(context, page, { messaging: true });
      await setup(page, theme);
      const btn = name => page.getByRole("button", { name, exact: true });
      const link = btn("Copy link"), message = btn("Copy invite message");
      const dialog = page.getByRole("dialog", { name: "Private setup invitation", exact: true });
      const showQr = btn("Show QR code");
      const closeQr = dialog.getByRole("button", { name: "Close invitation QR code", exact: true });
      const linkField = dialog.getByRole("textbox", { name: "Select and copy the private link", exact: true });
      const messageField = dialog.getByRole("textbox", { name: "Select and copy the private invite message", exact: true });
      const select = (index, version = 2) => page.evaluate(({ index, version }) =>
        globalThis.inviteCopyFixture.select(index, version), { index, version });
      const capture = name => page.screenshot({ path: resolve(output, `${name}-${width}-${theme}.png`),
        mask: [dialog.locator(".secret-link, .qr")], maskColor: "#343b45" });
      const hasFocus = locator => locator.evaluate(node => node === document.activeElement);

      await pressCopy(link, 1, 0);
      await select(1);
      await showQr.focus();
      await completeCopy(page, 1);
      assert.equal(await dialog.count(), 0, "The other wallet must keep its private invitation closed");
      assert.ok(await hasFocus(showQr));
      assert.ok(await page.getByRole("heading", { name: "Example second setup", exact: true }).first().isVisible());
      await capture("new-wallet-after-denial");

      await select(0);
      await pressCopy(link, 2, 0);
      await page.evaluate(() => globalThis.inviteCopyFixture.draw());
      await completeCopy(page, 2);
      await checkFallback(linkField, 2);
      await linkField.evaluate(node => node.setSelectionRange(0, 0));
      assert.ok(await linkField.evaluate(node => node.selectionStart === node.selectionEnd));
      await dialog.getByRole("button", { name: "Select entire link" }).press("Enter");
      await checkFallback(linkField, 2);
      assert.match(await dialog.locator("#setup-qr-warning").innerText(), /Check the recipient/);
      await capture("same-wallet-fallback");
      await linkField.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.ok(await hasFocus(link));

      await showQr.press("Enter");
      await closeQr.waitFor();
      assert.ok(await hasFocus(closeQr));
      assert.equal(await dialog.getByRole("textbox").count(), 0);
      await closeQr.press("Escape");
      await dialog.waitFor({ state: "hidden" });

      await pressCopy(link, 3, 0);
      await page.evaluate(() => globalThis.inviteCopyFixture.leave());
      await select(0);
      await link.focus();
      await completeCopy(page, 3);
      assert.equal(await dialog.count(), 0, "Returning to setup must not revive a prior copy");

      await pressCopy(link, 4, 0);
      await showQr.focus();
      await completeCopy(page, 4);
      assert.equal(await dialog.count(), 0, "A fallback must not interrupt a user who moved focus");
      assert.ok(await hasFocus(showQr));

      await pressCopy(link, 5, 0);
      await pressCopy(message, 6, 0, true);
      await completeCopy(page, 5);
      assert.equal(await dialog.count(), 0, "Only the latest copy can open a fallback");
      await completeCopy(page, 6);
      await checkFallback(messageField, 6);
      await messageField.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.ok(await hasFocus(message));

      await pressCopy(link, 7, 0);
      await completeCopy(page, 7, true);
      await btn("Copied ✓").waitFor();
      assert.equal(await dialog.count(), 0);

      await select(0, 1);
      const basicCard = page.locator(".hero-card");
      await pressCopy(basicCard.getByRole("button", { name: "Copy link", exact: true }), 8, 0);
      await completeCopy(page, 8, true);
      assert.ok(await basicCard.getByRole("button", { name: "Copied ✓", exact: true }).isVisible());
      assert.equal(await basicCard.locator("details[data-link][open]").count(), 0);
      await select(0, 1);
      await pressCopy(basicCard.getByRole("button", { name: "Copy link", exact: true }), 9, 0);
      await completeCopy(page, 9);
      assert.equal(await basicCard.locator("details[data-link][open]").count(), 1);
      assert.equal(await dialog.count(), 0);

      await select(0);
      await pressCopy(link, 10, 0);
      await page.evaluate(async () => {
        globalThis.inviteCopyFixture.calls[9].complete(false);
        // Let the clipboard handler queue its draw, then move before the scheduled frame.
        await Promise.resolve();
        document.querySelector('[data-key="setup-show-qr"]').focus();
      });
      await settleOverview(page);
      assert.equal(await dialog.count(), 0, "A queued fallback must preserve newer focus at paint");
      assert.ok(await hasFocus(showQr));

      await pressCopy(link, 11, 0);
      await page.evaluate(() => globalThis.inviteCopyFixture.replaceInvite());
      await completeCopy(page, 11);
      assert.equal(await dialog.count(), 0, "A changed invitation invalidates an older pending copy");

      await page.evaluate(() => globalThis.inviteCopyFixture.ownership("personal"));
      const phone = page.locator(".setup-handoff-method").filter({ hasText: "Connect a phone" });
      const computer = page.locator(".setup-handoff-method").filter({ hasText: "Connect a computer" });
      assert.ok(await phone.getByRole("button", { name: "Show QR code" }).isVisible());
      assert.ok(await computer.getByRole("button", { name: "Copy link" }).isVisible());
      await capture("personal-handoff");
      await showQr.press("Enter");
      await dialog.waitFor();
      assert.ok(await dialog.getByRole("status").filter({ hasText: "Waiting for the next device" }).isVisible());
      const qrCopy = dialog.getByRole("button", { name: "Copy invitation link", exact: true });
      await settleOverview(page);
      assert.ok(await qrCopy.evaluate((button) => {
        const box = button.getBoundingClientRect(), dialog = button.closest("[role=dialog]");
        const viewport = dialog.getBoundingClientRect();
        const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return dialog.scrollTop === 0 && box.height >= 44 && box.top >= viewport.top
          && box.bottom <= Math.min(viewport.bottom, innerHeight) && button.contains(target);
      }), "The alternate copy action is fully reachable in the initial QR viewport");
      assert.ok(await dialog.locator(".qr svg").evaluate((qr) => {
        const size = parseFloat(getComputedStyle(qr.parentElement).getPropertyValue("--qr-size"));
        const { width, height } = qr.getBoundingClientRect();
        return Number.isFinite(size) && Math.abs(width - size) < 1 && Math.abs(height - size) < 1;
      }), "The invitation renders its full module-aligned QR size");
      assert.match(await dialog.locator("#setup-qr-warning").innerText(),
        /privately.*read wallet information.*interrupt setup.*join an open slot.*photos and public screens/s);
      await capture("phone-waiting");
      await page.evaluate(() => globalThis.inviteCopyFixture.observeSecond());
      await dialog.waitFor({ state: "hidden" });
      const reserve = page.getByRole("heading", { name: "Connect your reserve device", exact: true });
      assert.ok(await hasFocus(reserve), "Observed enrollment closes the QR and focuses the third-device step");
      assert.ok(await page.getByText("Connect your third device and keep it open until setup finishes.", { exact: false }).isVisible());
      await capture("personal-reserve");

      await computer.getByRole("button", { name: "Copy link" }).press("Enter");
      await completeCopy(page, 12);
      await checkFallback(linkField, 12);
      assert.equal(await dialog.locator(".qr").count(), 0, "Manual link copying opens no QR");
      await linkField.press("Escape");
      await dialog.waitFor({ state: "hidden" });

      await page.evaluate(() => globalThis.inviteCopyFixture.ownership("shared"));
      const participants = page.getByRole("list", { name: "Wallet participants" });
      assert.ok(await participants.getByText("You", { exact: true }).isVisible());
      assert.ok(await participants.getByText("Joined", { exact: true }).count() === 2);
      assert.ok(await participants.getByText("Waiting to join", { exact: true }).isVisible());
      assert.ok(await page.getByText("1 participant to join", { exact: true }).isVisible());
      await capture("shared-handoff");

      await page.evaluate(() => {
        globalThis.inviteCopyFixture.restoreInvite();
        globalThis.inviteCopyFixture.ownership("personal");
      });
      await showQr.press("Enter");
      await pressCopy(qrCopy, 13, 0);
      await completeCopy(page, 13);
      await checkFallback(linkField, 13);
      assert.equal(await dialog.locator(".qr").count(), 0);
      await linkField.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await showQr.press("Enter");
      await pressCopy(qrCopy, 14, 0);
      await completeCopy(page, 14, true);
      await dialog.getByRole("button", { name: "Copied ✓", exact: true }).waitFor();
      assert.ok(await dialog.locator(".qr").isVisible(), "Copying from QR keeps the invitation visible");
      assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1),
        "The QR and alternate link button fit without horizontal scrolling");
      await capture("phone-copy-alternative");
      await closeQr.press("Enter");

      assert.deepEqual(errors, []);
      console.log(`Setup invitation copy, initial action and focus verified in ${browserName} at ${width}px (${theme}).`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
