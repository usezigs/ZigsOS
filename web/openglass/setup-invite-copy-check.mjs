// Exercise clipboard decisions against the real setup renderer without any usable invitations.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("invite-copy-after");
const browser = await launchTestBrowser();

async function setup(page) {
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    const { setSecrets, setGkeys } = await import("/app-keystore.js");
    const { signPins } = await import("/app-filter.js");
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
    };
    document.documentElement.dataset.theme = innerWidth < 761 ? "light" : "dark";
    select(0);
  });
}

async function pressCopy(button, number, wallet, message = false) {
  await button.press("Enter");
  assert.ok(await button.page().evaluate(({ number, wallet, message }) => {
    const { calls, hasMarker } = inviteCopyFixture;
    const text = calls[number - 1]?.text;
    return calls.length === number && typeof text === "string" && hasMarker(text, wallet)
      && text.startsWith("I made a shared wallet") === message;
  }, { number, wallet, message }), "The intended synthetic invitation was passed once to the clipboard");
}

async function completeCopy(page, number, allowed = false) {
  await page.evaluate(({ number, allowed }) => inviteCopyFixture.calls[number - 1].complete(allowed),
    { number, allowed });
  await settleOverview(page);
}

async function checkFallback(field, number) {
  await field.waitFor();
  assert.ok(await field.evaluate((node, number) => {
    const { calls } = inviteCopyFixture;
    return node.value === calls[number - 1].text && node === document.activeElement
      && node.selectionStart === 0 && node.selectionEnd === node.value.length;
  }, number), "The original text is selected and focused in the private fallback");
}

try {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(5500);
      const errors = [];
      page.on("pageerror", error => errors.push(error.name));
      await overviewFixture(context, page, { messaging: true });
      await setup(page);
      const btn = name => page.getByRole("button", { name, exact: true });
      const link = btn("Copy link"), message = btn("Copy invite message");
      const dialog = page.getByRole("dialog", { name: "Private setup invitation", exact: true });
      const showQr = btn("Show QR code");
      const closeQr = dialog.getByRole("button", { name: "Close invitation QR code", exact: true });
      const linkField = dialog.getByRole("textbox", { name: "Select and copy the private link", exact: true });
      const messageField = dialog.getByRole("textbox", { name: "Select and copy the private invite message", exact: true });
      const select = (index, version = 2) => page.evaluate(({ index, version }) =>
        inviteCopyFixture.select(index, version), { index, version });
      const capture = name => page.screenshot({ path: resolve(output, `${name}-${width}.png`),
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
      await page.evaluate(() => inviteCopyFixture.draw());
      await completeCopy(page, 2);
      await checkFallback(linkField, 2);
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
      await page.evaluate(() => inviteCopyFixture.leave());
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
      await btn("Copied").waitFor();
      assert.equal(await dialog.count(), 0);

      await select(0, 1);
      const basicCard = page.locator(".hero-card");
      await pressCopy(basicCard.getByRole("button", { name: "Copy link", exact: true }), 8, 0);
      await completeCopy(page, 8, true);
      assert.ok(await basicCard.getByRole("button", { name: "Copied", exact: true }).isVisible());
      assert.equal(await basicCard.locator("details[data-link][open]").count(), 0);
      await select(0, 1);
      await pressCopy(basicCard.getByRole("button", { name: "Copy link", exact: true }), 9, 0);
      await completeCopy(page, 9);
      assert.equal(await basicCard.locator("details[data-link][open]").count(), 1);
      assert.equal(await dialog.count(), 0);

      await select(0);
      await pressCopy(link, 10, 0);
      await page.evaluate(async () => {
        inviteCopyFixture.calls[9].complete(false);
        // Let the clipboard handler queue its draw, then move before the scheduled frame.
        await Promise.resolve();
        document.querySelector('[data-key="setup-show-qr"]').focus();
      });
      await settleOverview(page);
      assert.equal(await dialog.count(), 0, "A queued fallback must preserve newer focus at paint");
      assert.ok(await hasFocus(showQr));

      await pressCopy(link, 11, 0);
      await page.evaluate(() => inviteCopyFixture.replaceInvite());
      await completeCopy(page, 11);
      assert.equal(await dialog.count(), 0, "A changed invitation invalidates an older pending copy");

      await page.evaluate(async () => {
        const { state } = await import("/app-state.js");
        const { beginGuided } = await import("/app-guided-setup.js");
        inviteCopyFixture.select(0);
        state.seats[2] = { uid: "synthetic-second-device", name: "Example second device" };
        beginGuided(state.gid, { ownership: "personal" });
        inviteCopyFixture.draw();
      });
      await page.getByRole("heading", { name: "Connect your reserve device", exact: true }).waitFor();
      assert.ok(await page.getByText("Connect your third device and keep it open until setup finishes.", { exact: false }).isVisible());
      assert.ok(await showQr.isVisible());
      assert.ok(await link.isVisible());
      await capture("reserve-handoff");

      assert.deepEqual(errors, []);
      console.log(`Setup invitation clipboard scope, focus and basic copy verified in ${browserName} at ${width}px.`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
