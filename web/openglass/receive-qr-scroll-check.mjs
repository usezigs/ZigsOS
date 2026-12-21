// The production Receive dialog and keyboard loop, with disposable addresses and blocked networking.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_RECEIVE_QR_BASELINE === "1";
const output = browserOutput(baseline ? "receive-qr-scroll-before" : "receive-qr-scroll-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", error => errors.push(error.name));

const opener = page.locator('[data-key="overview-receive"]');
const modal = page.getByRole("dialog", { name: "Receive", exact: true });
const toggle = asset => modal.locator('[data-key="receive-qr-' + asset + '"]');
const code = asset => modal.locator("#receive-code-" + asset + " svg");
const networkLabel = (asset, network) => modal.locator("#receive-code-" + asset).getByText(network, { exact: true });
const scroll = () => modal.evaluate(node => node.scrollTop);
const redraw = () => page.evaluate(async () => (await import("/app-loop.js")).draw());
const settled = () => settleOverview(page);
const capture = name => page.screenshot({
  path: resolve(output, name + "-" + page.viewportSize().height + ".png"), animations: "disabled",
});

async function openReceive() {
  await opener.focus();
  await page.keyboard.press("Enter");
  await modal.waitFor();
}

async function tabTo(asset) {
  const selected = modal.getByRole("tab", { selected: true });
  if (!baseline && await selected.textContent() !== asset.toUpperCase()) {
    await selected.press(asset === "zec" ? "Home" : "ArrowRight");
    const next = modal.getByRole("tab", { name: asset.toUpperCase(), selected: true });
    await next.waitFor();
    assert.ok(await next.evaluate(node => node === document.activeElement));
  }
  for (let i = 0; i < 8; i++) {
    if (await toggle(asset).evaluate(node => node === document.activeElement)) {
      if (await toggle(asset).getAttribute("aria-expanded") === "true") {
        await page.keyboard.press("Enter");
        await code(asset).waitFor({ state: "detached" });
      }
      return;
    }
    await page.keyboard.press("Tab");
  }
  assert.fail("Tab did not reach the " + asset.toUpperCase() + " QR toggle");
}

async function visibleInSheet(node) {
  return node.evaluate(element => {
    const sheet = element.closest(".receive-unified");
    const bounds = sheet.getBoundingClientRect();
    const chrome = sheet.querySelector(".card-head").getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return box.top >= Math.max(bounds.top, chrome.bottom) - 1 && box.bottom <= bounds.bottom + 1
      && box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
  });
}

async function switchWallet() {
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { openGroup, setDb } = await import("/app-groups.js");
    const { signPins } = await import("/app-filter.js");
    const { draw } = await import("/app-loop.js");
    const next = state.groups[1];
    const subscription = { onSnapshot: () => () => {} };
    setDb({ doc: () => subscription, collection: () => subscription });
    openGroup(next.id);
    state.g = next;
    state.wallet = { birthday: 4528000, address: "utest1" + "r".repeat(180) };
    signPins["version:" + next.id] = "3";
    signPins["confirmednet:" + next.id] = "testnet";
    draw();
  });
}

try {
  for (const [width, height, scale] of [[1440, 900], [667, 320], [568, 320], [480, 320], [460, 320],
    [390, 844], [320, 570], [375, 667, 200], [320, 641, 200], [320, 256, 200]]) {
    await page.setViewportSize({ width, height });
    await overviewFixture(context, page, { messaging: true, staticChain: true });
    if (scale) await page.evaluate(size => { document.documentElement.style.fontSize = size + "%"; }, scale);
    await page.evaluate(async () => {
      const { sol } = await import("/app-sol.js");
      sol.receiveInfo = () => ({ address: "01".repeat(99), network: "Solana Devnet", cluster: "devnet" });
      document.documentElement.dataset.theme = innerWidth < 761 ? "light" : "dark";
    });
    await openReceive();
    if (!baseline) {
      await modal.getByRole("tab", { name: "USDC" }).press("Enter");
      const warning = modal.getByText(/Private USDC cannot be moved to a public account/);
      await warning.waitFor();
      assert.ok(await modal.locator('[data-receive-copy-actions="usdc"]').isVisible());
      assert.ok(await warning.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      await modal.getByRole("tab", { name: "ZEC" }).press("Enter");
      await warning.waitFor({ state: "detached" });
    }
    await tabTo("sol");
    await settled();
    assert.ok(await visibleInSheet(toggle("sol")), "Tab reaches a visible disclosure");
    if (!baseline) {
      assert.equal(await toggle("sol").getAttribute("aria-expanded"), "false");
      assert.ok(await toggle("sol").evaluate(n => n.scrollWidth <= n.clientWidth + 1),
        width + ": Show QR fits its button");
      assert.equal(await modal.getByRole("button", { name: "Show SOL QR code" }).count(), 1);
    }
    await page.keyboard.press("Enter");
    await code("sol").waitFor();
    await settled();
    assert.equal(await toggle("sol").getAttribute("aria-expanded"), "true");
    assert.equal(await toggle("sol").evaluate(node => node === document.activeElement), true);
    await capture("show-sol-" + width);

    if (baseline) {
      if (width === 320) {
        assert.equal(await visibleInSheet(toggle("sol")), false, "the baseline loses the focused control on Show");
        assert.equal(await visibleInSheet(code("sol")), false, "the baseline leaves the requested QR below the sheet");
      }
    } else {
      assert.ok(await visibleInSheet(toggle("sol")), width + ": the focused toggle stays in view");
      assert.ok(await visibleInSheet(code("sol")), width + ": the printed QR is fully visible");
      const qr = await code("sol").boundingBox();
      assert.ok(qr.width >= 168 && qr.height >= 168, "Keep the full scan area on short screens");
      assert.ok(await visibleInSheet(networkLabel("sol", "Solana Devnet")), width + ": the SOL network stays beside its QR");
    }

    // Move from the revealed position. A fixed offset from the top can clip a tall asset card.
    await modal.evaluate((node, original) => {
      node.scrollTop = original ? 20 : node.scrollTop + 12;
    }, baseline);
    const before = await scroll();
    if (width === 320) assert.ok(before > 0, "the short sheet scrolls");
    assert.ok(await visibleInSheet(code("sol")), "manual scrolling can reach the entire code");
    for (let update = 0; update < 3; update++) await redraw();
    await settled();
    await capture("after-redraw-" + width);
    if (baseline) {
      assert.equal(await scroll(), 0, "the baseline drops manual scroll on wallet redraw");
      continue;
    }
    assert.equal(await scroll(), before, "wallet redraws preserve a deliberately scrolled QR");
    assert.ok(await visibleInSheet(code("sol")));

    // Switching assets moves the destination. The selected code and its focused toggle follow.
    await tabTo("zec");
    await page.keyboard.press("Enter");
    await code("zec").waitFor();
    await settled();
    assert.equal(await code("sol").count(), 0);
    assert.ok(await visibleInSheet(toggle("zec")));
    assert.ok(await visibleInSheet(code("zec")));
    assert.ok(await visibleInSheet(networkLabel("zec", "Zcash Testnet")));
    assert.equal(await toggle("zec").evaluate(node => node === document.activeElement), true);
    await capture("switch-to-zec-" + width);
    await page.keyboard.press("Enter");
    await code("zec").waitFor({ state: "detached" });
    assert.ok(await visibleInSheet(toggle("zec")), "hiding the code keeps the focused toggle in view");

    await tabTo("sol");
    await page.keyboard.press("Enter");
    await code("sol").waitFor();
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    assert.equal(await opener.evaluate(node => node === document.activeElement), true);
    await openReceive();
    assert.equal(await scroll(), 0, "a new Receive instance starts at the top");
    assert.equal(await code("sol").count(), 0);

    await tabTo("sol");
    await page.keyboard.press("Enter");
    await code("sol").waitFor();
    await switchWallet();
    await modal.waitFor({ state: "detached" });
    await openReceive();
    assert.equal(await modal.locator("#recv-wallet").textContent(), "Travel wallet");
    assert.equal(await scroll(), 0, "the new wallet never inherits Receive scroll");
    assert.equal(await code("sol").count(), 0, "the new wallet never inherits the old disclosure");
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured the original Receive QR and redraw behavior."
    : "Verified Receive QR visibility, scroll continuity, and wallet scope.");
} finally {
  await browser.close();
}
