// Unified Receive, isolated synthetic destinations, no signing or submissions.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../harness/overview-redesign-fixture.mjs";
process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("receive"), checks = [], errors = [];
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.on("pageerror", error => errors.push(error.message));
const check = (pass, label) => { assert.ok(pass, label); checks.push(label); };
const sheet = () => page.getByRole("dialog", { name: "Receive", exact: true });
const settle = () => settleOverview(page);
async function mount(network, hidden = false, moved = false) {
  await page.evaluate(async ({ network, hidden, moved }) => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { setSecrets } = await import("/app-keystore.js");
    const { sol } = await import("/app-sol.js");
    (await import("/app-groups.js")).setMe("synthetic-receive-device");
    state.g.network = network;
    state.g.movedTo = moved ? state.groups[1].id : null;
    state.wallet.address = (network === "mainnet" ? "u1" : "utest1") + "q".repeat(180);
    state.seats[1].uid = "synthetic-receive-device";
    setSecrets({ [state.gid + ":1"]: { uid: "synthetic-receive-device", keyPackage: "synthetic",
      checkedWallet: hidden ? null : JSON.stringify(state.wallet) } });
    signPins["confirmednet:" + state.gid] = network;
    if (network === "mainnet") signPins["solmode:" + state.gid] = "mainnet-private";
    else delete signPins["solmode:" + state.gid];
    ui.privateServed = true;
    sol.receiveInfo = () => ({ address: (network === "mainnet" ? "solana-mainnet:" : "")
      + "01".repeat(99), network: "Solana " + (network === "mainnet" ? "Mainnet" : "Devnet") });
    ui.receive = true; ui.receiveQr = null;
    (await import("/app-loop.js")).draw();
  }, { network, hidden, moved });
  await sheet().waitFor(); await settle();
}
async function matrix(network, asset) {
  for (const theme of ["dark", "light"]) for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width > 760 ? 1000 : 844 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await settle();
    const fits = await sheet().evaluate((node, asset) => {
      const svg = node.querySelector(`#receive-code-${asset} svg`), r = svg.getBoundingClientRect();
      const modules = svg.viewBox.baseVal.width, box = node.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && node.scrollWidth <= node.clientWidth + 1
        && [...node.querySelectorAll("[data-receive-address]")].every(n =>
          n.scrollWidth <= n.clientWidth + 1)
        && r.width === r.height && r.width >= modules * 2
        && Math.abs(r.width / modules - Math.round(r.width / modules)) < .01;
    }, asset);
    check(fits, `${network} ${asset} ${width}px ${theme}: full address and crisp QR fit`);
  }
}
try {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true,
    value: { writeText: async text => {
      if (globalThis.__copyFails) throw new DOMException("Blocked", "NotAllowedError");
      globalThis.__copied = text;
    } } }));
  for (const network of ["testnet", "mainnet"]) {
    await mount(network);
    check(await sheet().locator("[data-receive-address]").count() === 2,
      network + ": two addresses");
    for (const asset of ["zec", "sol"]) {
      const row = sheet().locator(".receive-asset").nth(asset === "zec" ? 0 : 1);
      const value = await row.locator("[data-receive-address]").textContent();
      await row.getByRole("button", { name: `Copy ${asset.toUpperCase()} address`,
        exact: true }).click();
      check(await page.evaluate(value => globalThis.__copied === value, value),
        "Exact " + asset + " copy");
      await row.getByRole("button", { name: `Show ${asset.toUpperCase()} QR code`,
        exact: true }).click();
      await settle();
      await matrix(network, asset);
      await page.screenshot({ path: resolve(output, `receive-${network}-${asset}.png`),
        fullPage: true });
      await row.getByRole("button", { name: `Hide ${asset.toUpperCase()} QR code`,
        exact: true }).click();
      await settle();
    }
  }
  await page.evaluate(() => { globalThis.__copyFails = true; });
  await sheet().getByRole("button", { name: "Copy ZEC address", exact: true }).click();
  check(await sheet().getByRole("button", { name: "Select and copy", exact: true }).isVisible(),
    "Copy fallback");
  for (const key of ["Tab", "Shift+Tab"]) for (let i = 0; i < 8; i++) {
    await page.keyboard.press(key);
    check(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')),
      "Focus stays in Receive");
  }
  await mount("testnet", true);
  check(await sheet().locator("[data-receive-address=zec]").count() === 0,
    "Unverified address stays hidden");
  await mount("testnet", false, true);
  check(await sheet().locator("[data-receive-address]").count() === 0,
    "Moved wallet hides old destinations");
  check(errors.length === 0, "No browser exceptions");
  console.log(`Receive: ${checks.length} checks passed`);
} finally { await browser.close(); }
