// First receipt uses the checked private destination and never hands off to a public SOL account.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("private-first-receive");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(7000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const privateAddress = "solana-mainnet:" + "01".repeat(99);
const first = page.getByRole("dialog", { name: "Receive your first deposit", exact: true });
const normal = page.getByRole("dialog", { name: "Receive", exact: true });

async function seed(width, height, theme) {
  await page.setViewportSize({ width, height });
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async ({ privateAddress, theme }) => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const module = await import("/app-sol.js");
    module.overviewFixtureSol();
    const { sol } = module;
    globalThis.addSolReady = true;
    sol.canAddSol = () => globalThis.addSolReady;
    const { el } = await import("/app-dom.js");
    sol.view = () => el("label", {}, "Add SOL amount", el("input", { id: "sol-add-amount" }));
    state.g.network = "mainnet";
    state.wallet.address = "u1" + "q".repeat(180);
    signPins["confirmednet:" + state.gid] = "mainnet";
    signPins["solmode:" + state.gid] = "mainnet-private";
    ui.privateServed = true;
    sol.receiveInfo = () => ({ address: privateAddress, network: "Solana Mainnet", cluster: "mainnet" });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(text) {
        if (globalThis.refuseCopy) throw new Error("Synthetic clipboard refusal");
        globalThis.copied = text;
      },
    } });
    document.documentElement.dataset.theme = theme;
    (await import("/app-loop.js")).draw();
  }, { privateAddress, theme });
}

async function openFirst() {
  await page.evaluate(async () => (await import("/app-send.js")).openFirstReceive());
  await first.waitFor();
  await settleOverview(page);
}

// Ordinary confidential Receive must not expose stale or cross-network destinations.
async function checkNormalReceiveSafety(width, height, theme) {
  await seed(width, height, theme);
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    state.wallet.network = "mainnet";
    globalThis.refuseCopy = false;
    ui.receive = true;
    (await import("/app-loop.js")).draw();
  });
  await normal.waitFor();
  await settleOverview(page);
  const zec = normal.locator('[data-receive-address="zec"]');
  const sol = normal.locator('[data-receive-address="sol"]');
  const reveal = async () => {
    const summary = normal.locator(".receive-full-toggle:not([open]) > summary");
    if (await summary.isVisible()) await summary.click();
  };
  await reveal();
  assert.equal(await zec.innerText(), "u1" + "q".repeat(180));
  const select = async name => {
    await normal.getByRole("tab", { name, exact: true }).click();
    await settleOverview(page);
  };
  assert.equal(await sol.count(), 0);
  await normal.getByRole("button", { name: "Copy ZEC address", exact: true }).press("Enter");
  assert.equal(await page.evaluate(() => globalThis.copied), "u1" + "q".repeat(180));
  await select("SOL");
  await reveal();
  assert.equal(await sol.innerText(), privateAddress);
  await normal.getByRole("button", { name: "Copy SOL address", exact: true }).press("Enter");
  assert.equal(await page.evaluate(() => globalThis.copied), privateAddress);
  const showQr = normal.getByRole("button", { name: "Show SOL QR code", exact: true });
  if (await showQr.isVisible()) await showQr.press("Enter");
  assert.equal(await normal.getByRole("button", { name: "Hide SOL QR code", exact: true }).getAttribute("aria-expanded"), "true");
  for (const [condition, forbidden] of [["wrong-zcash-network", "zec"], ["wrong-zcash-prefix", "zec"],
    ["wrong-solana-cluster", "sol"], ["network-moved", "both"], ["wallet-moved", "both"],
    ["unreadable", "both"]]) {
    await page.evaluate(async ({ condition, privateAddress }) => {
      const { state } = await import("/app-state.js");
      const { sol } = await import("/app-sol.js");
      state.g.unreadable = condition === "unreadable";
      state.g.networkMoved = condition === "network-moved";
      state.g.movedTo = condition === "wallet-moved" ? "cd".repeat(10) : null;
      state.wallet.network = condition === "wrong-zcash-network" ? "testnet" : "mainnet";
      state.wallet.address = condition === "wrong-zcash-prefix" ? "utest1" + "q".repeat(180) : "u1" + "q".repeat(180);
      sol.receiveInfo = () => condition === "wrong-solana-cluster"
        ? { address: privateAddress, network: "Solana Devnet", cluster: "devnet" }
        : { address: privateAddress, network: "Solana Mainnet", cluster: "mainnet" };
      (await import("/app-loop.js")).draw();
    }, { condition, privateAddress });
    await settleOverview(page);
    if (forbidden !== "sol") {
      await select("ZEC");
      assert.equal(await zec.count(), 0, condition + ": no Zcash destination");
      assert.equal(await normal.getByRole("button", { name: "Copy ZEC address", exact: true }).count(), 0);
      assert.equal(await normal.locator("#receive-code-zec svg").count(), 0);
    }
    if (forbidden !== "zec") {
      await select("SOL");
      assert.equal(await sol.count(), 0, condition + ": no confidential SOL destination");
      assert.equal(await normal.getByRole("button", { name: "Copy SOL address", exact: true }).count(), 0);
      assert.equal(await normal.locator("#receive-code-sol svg").count(), 0);
    }
  }
}

const capture = (name) => page.screenshot({ path: resolve(output, name), animations: "disabled",
  mask: [page.locator(".qr,.safety,.secret-link,.receive-address-preview,.receive-full-address,.receive-manual-copy textarea")] });

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"], [320, 570, "light"]]) {
    await checkNormalReceiveSafety(width, height, theme);
    await seed(width, height, theme);
    await openFirst();
    const sol = first.locator('[aria-labelledby="receive-sol-title"]');
    const solAsset = first.getByRole("button", { name: "Receive private SOL", exact: true });
    const zecAsset = first.getByRole("button", { name: "Receive private ZEC", exact: true });
    const backAsset = first.getByRole("button", { name: "Back to asset choices", exact: true });
    const chooseAsset = first.locator(".first-receive-asset-choice");
    assert.deepEqual(await chooseAsset.getByRole("button").allTextContents(),
      ["Receive private SOLSolana Mainnet", "Receive private ZECZcash Mainnet"]);
    assert.equal(await first.locator("[data-receive-address]").count(), 0, "the asset chooser hides both addresses");
    const onramp = first.locator(".first-receive-onramp");
    await onramp.getByText("Confidential onramp", { exact: true }).waitFor();
    await onramp.getByText("Powered by Crossmint", { exact: true }).waitFor();
    await onramp.getByText("Coming soon", { exact: true }).waitFor();
    assert.equal(await onramp.locator("button,a,[tabindex]").count(), 0, "the onramp preview is informational");
    await capture(`first-receive-assets-${width}.png`);

    await zecAsset.press("Enter");
    const zec = first.getByRole("heading", { name: "Private ZEC", exact: true });
    assert.ok(await zec.evaluate((el) => el === document.activeElement));
    await first.getByText(/A transfer from a transparent Zcash address exposes the sending address and the amount entering the shielded pool on chain/).waitFor();
    await capture(`first-receive-zec-${width}.png`);
    await first.getByRole("button", { name: "Copy ZEC address", exact: true }).press("Enter");
    assert.equal(await page.evaluate(() => globalThis.copied), "u1" + "q".repeat(180));
    await backAsset.press("Enter");
    assert.ok(await zecAsset.evaluate((el) => el === document.activeElement));

    await solAsset.press("Enter");
    await sol.getByRole("heading", { name: "Private SOL", exact: true }).waitFor();
    await sol.getByText("Solana Mainnet", { exact: true }).waitFor();
    assert.equal(await first.getByText(/Public SOL and USDC/).count(), 0);
    const privateSource = sol.getByRole("button", { name: "From a private wallet", exact: true });
    const address = sol.locator('[data-receive-address="sol"]');
    const copy = sol.getByRole("button", { name: "Copy private SOL address", exact: true });
    assert.equal(await address.count(), 0, "the source chooser does not present a receiving address");
    assert.equal(await copy.count(), 0);
    await onramp.getByText("Coming soon", { exact: true }).waitFor();
    await capture(`private-receive-sources-${width}.png`);
    await privateSource.press("Enter");
    const privateTitle = sol.getByRole("heading", { name: "Private SOL address" });
    await privateTitle.waitFor();
    assert.ok(await privateTitle.evaluate((el) => el === document.activeElement));
    await sol.getByText(/This is not a standard Solana account address/).waitFor();
    await sol.getByText(/wallet that supports private SOL.*owner key is public/).waitFor();
    assert.equal(await address.isVisible(), false);
    await capture(`private-receive-${width}.png`);
    await copy.press("Enter");
    assert.equal(await page.evaluate(() => globalThis.copied), privateAddress);
    await sol.getByText("View full address", { exact: true }).click();
    assert.equal(await address.textContent(), privateAddress);
    assert.equal(await address.isVisible(), true);
    await sol.getByText("Hide full address", { exact: true }).click();
    assert.equal(await first.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
    await page.evaluate(() => { globalThis.refuseCopy = true; });
    await copy.press("Enter");
    const manual = sol.getByRole("textbox", { name: "Full SOL address", exact: true });
    await manual.waitFor();
    assert.equal(await manual.inputValue(), privateAddress);
    assert.deepEqual(await manual.evaluate((el) => [el === document.activeElement, el.selectionStart, el.selectionEnd]),
      [true, 0, privateAddress.length]);
    await sol.getByText("Close manual copy", { exact: true }).press("Enter");
    assert.ok(!await manual.isVisible());
    assert.ok(await copy.evaluate(button => button === document.activeElement));
    await page.keyboard.press("Escape");
    await first.waitFor({ state: "detached" });

    await page.evaluate(async () => { (await import("/app-state.js")).state.wallet.address = ""; });
    await openFirst();
    assert.equal(await solAsset.count(), 0, "the only verified asset skips the asset chooser");
    await privateSource.press("Enter");
    await copy.waitFor();
    assert.equal(await first.getByRole("button", { name: "Copy ZEC address", exact: true }).count(), 0);
    await page.keyboard.press("Escape");
    await first.waitFor({ state: "detached" });

    await page.evaluate(async () => {
      const { state } = await import("/app-state.js");
      const { sol } = await import("/app-sol.js");
      sol.receiveInfo = () => null;
      state.wallet.address = "u1" + "q".repeat(180);
    });
    await openFirst();
    await sol.getByText(/appears when Solana setup is complete and verified/).waitFor();
    assert.equal(await copy.count(), 0, "an incomplete Solana setup never presents an address");
    await first.getByRole("button", { name: "Copy ZEC address", exact: true }).waitFor();
    assert.equal(await first.getByRole("heading", { level: 3 }).first().textContent(), "Private ZEC");

    await page.evaluate(async () => {
      const { state } = await import("/app-state.js");
      state.wallet.network = "testnet";
      (await import("/app-loop.js")).draw();
    });
    assert.equal(await first.getByRole("button", { name: "Copy ZEC address", exact: true }).count(), 0,
      "a saved address from a different network is not shown");
    await page.evaluate(async () => {
      const { state } = await import("/app-state.js");
      state.g.networkMoved = true;
      (await import("/app-loop.js")).draw();
    });
    await first.getByText(/wallet’s network cannot be verified/).waitFor();
    assert.equal(await first.locator("[data-receive-address]").count(), 0);
    await page.keyboard.press("Escape");
    await first.waitFor({ state: "detached" });

    await seed(width, height, theme);
    await openFirst();
    await solAsset.press("Enter");
    const regular = first.getByRole("button", { name: "From a public Solana wallet", exact: true });
    const back = first.getByRole("button", { name: "Back to funding options", exact: true });
    const openAdd = first.getByRole("button", { name: "Open Add SOL", exact: true });
    await privateSource.press("Enter");
    if (width < 900) await sol.getByRole("button", { name: "Show SOL QR code", exact: true }).press("Enter");
    await sol.locator("#receive-code-sol .qr").waitFor();
    await back.press("Enter");
    assert.ok(await privateSource.evaluate((el) => el === document.activeElement));
    assert.equal(await sol.locator("#receive-code-sol").count(), 0, "leaving the private route hides its QR");
    await page.evaluate(() => { globalThis.addSolReady = false; });
    await regular.press("Enter");
    await first.getByText(/Solana settings → Transaction fee accounts.*source address and deposit amount are visible/).waitFor();
    await first.getByText(/Add SOL is unavailable here/).waitFor();
    assert.equal(await openAdd.count(), 0, "an unready fee address cannot open Add SOL");
    assert.equal(await copy.count(), 0, "the regular route never shows the private receiving address");
    await capture(`regular-funding-unavailable-${width}.png`);
    await back.press("Enter");
    assert.ok(await regular.evaluate((el) => el === document.activeElement));
    await page.evaluate(() => { globalThis.addSolReady = true; });
    await regular.press("Enter");
    await openAdd.waitFor();
    await capture(`regular-funding-${width}.png`);
    await openAdd.press("Enter");
    const amount = page.locator("#sol-add-amount");
    await amount.waitFor();
    assert.ok(await amount.evaluate((el) => el === document.activeElement));
    assert.equal(await first.count(), 0);
    assert.equal(await page.evaluate(async () => (await import("/app-state.js")).ui.tab), "solana");

    await seed(width, height, theme);
    await page.evaluate(async () => {
      const { state, ui } = await import("/app-state.js");
      const { signPins } = await import("/app-filter.js");
      signPins["solmode:" + state.gid] = "mainnet-plain";
      ui.plainServed = true;
      const { overviewFixturePlain } = await import("/app-sol.js");
      overviewFixturePlain();
      (await import("/app-loop.js")).draw();
    });
    await openFirst();
    assert.equal(await first.locator("#receive-sol-title").count(), 0);
    assert.equal(await first.getByRole("button", { name: "Copy ZEC address", exact: true }).isVisible(), true);
    await page.keyboard.press("Escape");
    await first.waitFor({ state: "detached" });
    await page.evaluate(async () => {
      const { ui } = await import("/app-state.js");
      ui.receive = true;
      (await import("/app-loop.js")).draw();
    });
    await normal.getByRole("tab", { name: "SOL", exact: true }).click();
    await normal.getByRole("heading", { name: "Public SOL and USDC", exact: true }).waitFor();
    assert.equal(await normal.getByRole("heading", { name: "Confidential SOL address", exact: true }).count(), 0);
    assert.equal(await normal.getByRole("heading", { name: "Choose an asset", exact: true }).count(), 0);
    assert.equal(await normal.locator('[data-receive-address="sol"]').count(), 0);
  }
  assert.deepEqual(errors, []);
  console.log("Verified private-first receipt, exact address copy and fallback, and public-mode isolation on desktop and mobile.");
} finally {
  await browser.close();
}
