import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_RECEIVE_COPY_BASELINE === "1";
const output = browserOutput(baseline ? "receive-manual-copy-before" : "receive-manual-copy-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", error => errors.push(error.name));
const modal = page.getByRole("dialog", { name: "Receive", exact: true });
const opener = page.locator('[data-key="overview-receive"]');
const copy = asset => modal.locator(`[data-receive-copy-actions="${asset.toLowerCase()}"] [data-copy-control]`);
const zecCopy = copy("ZEC");
const selectAsset = asset => modal.getByRole("tab", { name: asset, exact: true }).click();
const field = asset => modal.getByRole("textbox", { name: `Full ${asset} address`, exact: true });
const redraw = () => page.evaluate(async () => (await import("/app-loop.js")).draw());

async function seed(theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async theme => {
    (await import("/app-engine.js")).setZ({ normalizeAddress: address => address });
    const { sol } = await import("/app-sol.js");
    const fixture = globalThis.copyFixture = { mode: "fail", written: [] };
    sol.receiveInfo = () => ({ address: "01".repeat(99), network: "Solana Devnet", cluster: "devnet" });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { async writeText(text) {
      fixture.written.push(text);
      if (fixture.mode === "ok") return;
      if (fixture.mode === "fail") throw new Error("Synthetic clipboard refusal");
      await new Promise((_, reject) => { fixture.refuse = () => {
        fixture.refuse = null;
        reject(new Error("Delayed synthetic clipboard refusal"));
      }; });
    } } });
    document.documentElement.dataset.theme = theme;
    (await import("/app-loop.js")).draw();
  }, theme);
}

async function openReceive() {
  await opener.click();
  await modal.waitFor();
}

async function capture(name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: "disabled" });
}

async function expectSelection(asset, address) {
  const control = field(asset);
  await control.waitFor();
  assert.equal(await control.inputValue(), address);
  assert.equal(await control.getAttribute("readonly"), "");
  assert.deepEqual(await control.evaluate(node => [node === document.activeElement,
    node.selectionStart, node.selectionEnd]), [true, 0, address.length]);
  assert.ok(await control.evaluate(node => node.scrollHeight <= node.clientHeight + 1),
    "the full address fits in the manual copy field");
}

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"], [320, 740, "light"]]) {
    if (baseline && width === 320) continue;
    await page.setViewportSize({ width, height });
    await seed(theme);
    await openReceive();
    await copy("ZEC").click();
    await modal.getByRole("button", { name: "Select and copy", exact: true }).waitFor();
    if (baseline) {
      assert.equal(await field("ZEC").count(), 0);
      assert.equal(await page.evaluate(() => getSelection()?.toString()), "");
    } else await expectSelection("ZEC", "utest1" + "q".repeat(180));
    await capture("zec-copy-denied", width);
    if (baseline) continue;

    await redraw();
    await expectSelection("ZEC", "utest1" + "q".repeat(180));
    await page.evaluate(() => { globalThis.copyFixture.mode = "defer"; });
    await selectAsset("SOL");
    await copy("SOL").click();
    await page.waitForFunction(() => typeof globalThis.copyFixture.refuse === "function");
    await redraw();
    await page.evaluate(() => globalThis.copyFixture.refuse());
    await expectSelection("SOL", "01".repeat(99));
    await capture("sol-copy-denied", width);

    await copy("SOL").click();
    await page.waitForFunction(() => typeof globalThis.copyFixture.refuse === "function");
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    await openReceive();
    await selectAsset("SOL");
    await page.evaluate(() => globalThis.copyFixture.refuse());
    await settleOverview(page);
    assert.equal(await field("SOL").count(), 0, "closing Receive invalidates its pending manual fallback");

    await page.evaluate(() => { globalThis.copyFixture.mode = "fail"; });
    await selectAsset("ZEC");
    await copy("ZEC").click();
    await expectSelection("ZEC", "utest1" + "q".repeat(180));
    await page.evaluate(async () => {
      (await import("/app-state.js")).state.wallet.address = "utest1" + "r".repeat(180);
      (await import("/app-loop.js")).draw();
    });
    assert.equal(await field("ZEC").count(), 0, "an earlier manual value cannot carry over to a different address");
    assert.equal(await zecCopy.evaluate(node => node === document.activeElement), true,
      "replacing an address returns focus to its Copy control");
    await copy("ZEC").click();
    await expectSelection("ZEC", "utest1" + "r".repeat(180));
    const summary = modal.locator('[data-receive-copy="zec"] summary');
    await summary.focus();
    await page.keyboard.press("Enter");
    assert.equal(await field("ZEC").count(), 0);
    assert.equal(await zecCopy.evaluate(node => node === document.activeElement), true,
      "closing manual copy returns focus to Copy");

    await page.evaluate(() => { globalThis.copyFixture.mode = "defer"; });
    await copy("ZEC").click();
    await page.waitForFunction(() => typeof globalThis.copyFixture.refuse === "function");
    await page.evaluate(async () => {
      (await import("/app-state.js")).state.wallet.address = "utest1" + "s".repeat(180);
      globalThis.copyFixture.refuse();
    });
    await modal.getByRole("button", { name: "Select and copy", exact: true }).waitFor();
    assert.equal(await field("ZEC").count(), 0, "a delayed refusal must check the latest destination before redraw");

    await page.evaluate(() => { globalThis.copyFixture.mode = "fail"; });
    await selectAsset("SOL");
    await copy("SOL").click();
    await expectSelection("SOL", "01".repeat(99));
    await page.evaluate(async () => {
      (await import("/app-sol.js")).sol.receiveInfo = () => null;
      (await import("/app-loop.js")).draw();
    });
    assert.equal(await field("SOL").count(), 0);
    assert.equal(await modal.getByRole("button", { name: "Close", exact: true }).evaluate(node =>
      node === document.activeElement), true, "an unavailable address returns focus to Close");
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured Receive before the manual copy fallback." : "Verified scoped manual address copying in Receive.");
} finally {
  await browser.close();
}
