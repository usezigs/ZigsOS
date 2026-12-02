// Real payment surfaces with disposable synthetic destinations. No signing or network submissions.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("payments"), errors = [], checks = [];
const browser = await launchTestBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", colorScheme: "dark" });
const page = await context.newPage(); page.setDefaultTimeout(8000);
page.on("pageerror", error => errors.push(error.message));
const check = (pass, label) => { assert.ok(pass, label); checks.push(label); };
const settle = () => settleOverview(page);
const capture = name => page.screenshot({ path: resolve(output, name + ".png"), fullPage: true });
const draw = () => page.evaluate(async () => (await import("/app-loop.js")).draw());
try {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async () => {
    (await import("/app-engine.js")).setZ({ normalizeAddress: address => address, payeeAddress: address => address });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async text => { globalThis.__copiedAddress = text; },
    } });
    const { sol } = await import("/app-sol.js");
    sol.receiveInfo = () => ({ address: "01".repeat(99), network: "Solana Devnet", cluster: "devnet" });
    Object.assign(sol.ctl.sync, { usdcUnits: "125000000", lamports: "0", at: Date.now() });
  });
  check(await page.locator(".overview-action-picker").count() === 0, "Overview has direct actions without an asset menu");
  const overview = page.getByRole("region", { name: "Wallet balance and actions", exact: true });
  const shielded = page.getByRole("region", { name: "ZEC", exact: true });
  const nativeBalance = async ({ spendable, syncing = false, failed = false }) => {
    await page.evaluate(async ({ spendable, syncing, failed }) => {
      const { ui } = await import("/app-state.js");
      const { curChain } = await import("/app-chain.js");
      Object.assign(curChain(), { syncing, error: failed ? "Synthetic sync error" : "", bal: spendable == null ? null : {
        spendable, pending: 0, height: 4528665, tip: 4528665,
      } });
      ui.tab = "overview";
      (await import("/app-loop.js")).draw();
    }, { spendable, syncing, failed });
    await settle();
  };
  for (const [width, height] of [[1440, 900], [390, 844], [320, 780]]) {
    await page.setViewportSize({ width, height });
    const loading = shielded.getByRole("img", { name: "Loading balance", exact: true });
    const update = shielded.getByRole("button", { name: "Update private ZEC balance", exact: true });
    const unavailable = shielded.getByText("Unavailable", { exact: true }).first();
    const valuation = overview.locator("[data-valuation-state]");
    await nativeBalance({});
    check((await overview.innerText()).includes("Not synced yet") && await update.isVisible()
      && await loading.count() === 0, `${width}px: an idle first read is unsynced and offers Update`);
    await nativeBalance({ syncing: true });
    check(await valuation.getAttribute("data-valuation-state") === "unknown" && await unavailable.isVisible()
      && await update.count() === 0 && await loading.count() === 0,
      `${width}px: first sync stays quiet and leaves the amount unknown`);
    await nativeBalance({ failed: true });
    check((await overview.innerText()).includes("The balance could not be updated.")
      && await overview.getByRole("button", { name: "Try again", exact: true }).isVisible()
      && (await shielded.innerText()).includes("Sync failed")
      && await unavailable.isVisible() && await loading.count() === 0,
      `${width}px: a failed first read has no amount or loading placeholder`);
    for (const status of ["Syncing", "Sync failed"]) {
      await nativeBalance({ spendable: 500000000, syncing: status === "Syncing", failed: status === "Sync failed" });
      const failing = status === "Sync failed";
      const failureLabels = [/Last (updated|known balance)/, /Sync failed · last known balance/];
      for (const [i, region] of [overview, shielded].entries()) {
        const content = await region.innerText();
        const statusMatches = failing ? failureLabels[i].test(content) : !/Updating|Sync failed/.test(content);
        check(statusMatches && content.includes("5.00"),
          `${width}px: ${status} keeps the 5.00 ZEC amount with the correct status`);
      }
      check(!failing || await overview.getByRole("button", { name: "Try again", exact: true }).isVisible(),
        `${width}px: ${status} offers the existing refresh beside the last known balance`);
      check(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".overview-hero, .asset-card")]
        .every(node => node.scrollWidth <= node.clientWidth + 1)), `${width}px: retained amount and status fit without horizontal scroll`);
    }
    await nativeBalance({ spendable: 0 });
    check(await valuation.getAttribute("data-valuation-state") === "known"
      && (await overview.innerText()).includes("0.00") && (await shielded.innerText()).includes("0.00")
      && !await unavailable.isVisible(), `${width}px: settled zero remains a real amount`);
    check(await overview.locator('[data-key="overview-receive"]').evaluate(node => node.classList.contains("primary")),
      `${width}px: the zero-balance dashboard emphasizes Receive`);
    await overview.getByRole("button", { name: "Swap", exact: true }).press("Enter");
    await settle();
    check(await page.locator("#panel-swap").evaluate(node => node === document.activeElement),
      `${width}px: keyboard activation of Overview Swap focuses the destination`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nativeBalance({ spendable: 0 });
  await page.getByRole("button", { name: "Receive", exact: true }).click(); await settle();
  const receive = page.getByRole("dialog", { name: "Receive", exact: true });
  await receive.waitFor();
  check(await receive.getByText("Everyday wallet", { exact: true }).isVisible(), "Receive names the selected wallet inside the dialog");
  const receiveTabs = receive.getByRole("tablist", { name: "Receive asset" });
  const solTab = receiveTabs.getByRole("tab", { name: "SOL", exact: true });
  check(await receiveTabs.getByRole("tab", { name: "ZEC", exact: true }).getAttribute("aria-selected") === "true"
    && await receive.locator('[data-receive-address="zec"]').count() === 1
    && await receive.locator('[data-receive-address="sol"]').count() === 0,
  "Receive starts with only the verified ZEC address");
  const zecReceive = receive.getByRole("region", { name: "Private ZEC address", exact: true });
  check(await zecReceive.locator(".receive-asset-heading")
    .getByText("Zcash Testnet", { exact: true }).isVisible()
    && await zecReceive.getByText("Only send ZEC to this address.", { exact: true }).isVisible(),
  "The ZEC destination shows its asset and network requirement");
  const zecDetails = zecReceive.locator('[data-key="receive-learn-zec"]');
  const zecExposure = zecReceive.getByText(/transparent senders expose their address and amount/);
  check(!await zecExposure.isVisible(), "Zcash compatibility and privacy start collapsed");
  await zecDetails.press("Enter");
  check(await zecExposure.isVisible() && (await zecExposure.innerText()).includes("Orchard-compatible wallet"),
    "Zcash guidance names the Orchard requirement and transparent sender exposure");
  await zecDetails.press("Enter");
  const zecCode = receive.locator("#receive-code-zec");
  check(await zecCode.isVisible(), "The selected ZEC QR is visible on desktop");
  await zecReceive.getByRole("button", { name: "Hide ZEC QR code", exact: true }).click(); await settle();
  check(!await zecCode.isVisible(), "The ZEC QR can be hidden");
  await zecReceive.getByRole("button", { name: "Show ZEC QR code", exact: true }).click(); await settle();
  check(await zecCode.isVisible(), "The ZEC QR can be shown again");
  await zecReceive.getByRole("button", { name: "Copy ZEC address", exact: true }).click(); await settle();
  check(await page.evaluate(() => globalThis.__copiedAddress === "utest1" + "q".repeat(180)), "ZEC copy preserves every address byte");

  await solTab.click(); await settle();
  const solReceive = receive.getByRole("region", { name: "Private SOL address", exact: true });
  check(await solTab.getAttribute("aria-selected") === "true"
    && await solReceive.locator(".receive-asset-heading")
      .getByText("Solana Devnet", { exact: true }).isVisible()
    && await solReceive.getByText("Only send SOL to this address.", { exact: true }).isVisible()
    && await receive.locator('[data-receive-address="sol"]').count() === 1
    && await receive.locator('[data-receive-address="zec"]').count() === 0,
  "The SOL tab shows only the verified SOL address and its network");
  const solDetails = solReceive.locator('[data-key="receive-learn-sol"]');
  const solExposure = solReceive.getByText(/the recipient’s owner key and paying fee addresses are public/);
  check(!await solExposure.isVisible(), "Solana compatibility and privacy start collapsed");
  await solDetails.press("Enter");
  check(await solExposure.isVisible() && (await solExposure.innerText()).includes("supports shielded Solana"),
    "Solana guidance names compatible wallets and visible owner and fee addresses");
  await solDetails.press("Enter");
  await solReceive.getByRole("button", { name: "Show SOL QR code", exact: true }).click(); await settle();
  check(await receive.locator("#receive-code-sol").isVisible() && await zecCode.count() === 0,
    "The SOL QR is scoped to the selected asset");
  await solReceive.getByRole("button", { name: "Copy SOL address", exact: true }).click(); await settle();
  check(await page.evaluate(() => globalThis.__copiedAddress === "01".repeat(99)), "SOL copy preserves every address byte");
  await capture("receive-desktop-dark");
  await page.keyboard.press("Escape");
  await receive.waitFor({ state: "detached" });
  check(await page.getByRole("button", { name: "Receive", exact: true }).evaluate(button => button === document.activeElement),
    "Escape closes Receive and returns focus to its opener");

  await page.locator('[data-key="overview-send"]').click(); await settle();
  await page.locator("#panel-send").waitFor();
  check(await page.getByRole("dialog").count() === 0, "Overview Send opens a page instead of a dialog");
  check(await page.locator("#tab-send").getAttribute("aria-current") === "page", "Send has an active sidebar destination");
  const panel = page.locator("#panel-send");
  const recipients = panel.getByRole("group", { name: "Recipients", exact: true });
  check(await panel.getByRole("group", { name: "Asset", exact: true }).getByRole("button").count() === 2,
    "Send offers only ZEC and SOL");
  check(await panel.locator(".pay-row").first().evaluate(row => {
    const recipient = row.querySelector('input[id^="s-to-"]'), amount = row.querySelector('input[id^="s-amt-"]');
    return Boolean(recipient.compareDocumentPosition(amount) & Node.DOCUMENT_POSITION_FOLLOWING);
  }), "The recipient precedes the amount in native reading order");
  await panel.locator('input[id^="s-to-"]').first().fill("utest1" + "r".repeat(180));
  await panel.locator('input[id^="s-amt-"]').first().fill("0.25");
  await recipients.getByRole("button", { name: "Multiple recipients", exact: true }).click(); await settle();
  await panel.getByRole("button", { name: "Add recipient", exact: true }).click(); await settle();
  check(await panel.locator(".pay-row").count() === 2, "Batch mode exposes additional payment rows");
  check(await panel.locator('input[id^="s-amt-"]').first().inputValue() === "0.25", "Batch changes retain the original amount");
  await panel.locator('input[id^="s-amt-"]').nth(1).fill("0.5");
  await recipients.getByRole("button", { name: "One recipient", exact: true }).click(); await settle();
  check(await panel.getByRole("button", { name: "Use one recipient", exact: true }).isVisible(), "Leaving a populated batch asks before discarding payments");
  await panel.getByRole("button", { name: "Keep batch", exact: true }).click(); await settle();
  await panel.getByRole("group", { name: "Asset", exact: true }).getByRole("button", { name: "SOL", exact: true }).click(); await settle();
  await page.keyboard.press("Escape"); await settle();
  check(await panel.getByRole("button", { name: "SOL", exact: true }).getAttribute("aria-pressed") === "true",
    "Escape without a dialog preserves the selected asset in Send");
  check(await panel.getByText("SOL supports one recipient per payment.", { exact: true }).isVisible(), "Unsupported SOL batching is explicit");
  check(await recipients.getByRole("button", { name: "Multiple recipients", exact: true }).isDisabled(),
    "The page cannot promise an unsupported SOL batch");
  check(!/Send and add SOL|Add SOL|Send SOL/.test(await panel.innerText()), "The unified page has no deposit or separate Send SOL tools");
  await panel.getByRole("group", { name: "Asset", exact: true }).getByRole("button", { name: "ZEC", exact: true }).click(); await settle();
  check(await panel.locator(".pay-row").count() === 2 && await panel.locator('input[id^="s-amt-"]').nth(1).inputValue() === "0.5",
    "Switching assets retains the complete ZEC batch");
  await capture("send-desktop-dark");
  for (const [width, height] of [[1440, 900], [320, 568]]) {
    await page.setViewportSize({ width, height }); await settle();
    const lastRow = panel.locator(".send-ledger dl>div").last();
    await lastRow.scrollIntoViewIfNeeded();
    check(await lastRow.evaluate(row => {
      const box = row.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + 1);
      const bottom = document.elementFromPoint(box.left + box.width / 2, box.bottom - 1);
      const footer = row.closest("#panel-send").querySelector(".dialog-actions").getBoundingClientRect();
      const clear = footer.top >= box.bottom - 1 || footer.bottom <= box.top + 1;
      return clear && box.top >= 0 && box.bottom <= innerHeight && row.contains(top) && row.contains(bottom);
    }), `${width}x${height}: the Send summary's last row is fully visible above the actions`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 }); await settle();
  for (const theme of ["light", "dark"]) for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width > 760 ? 1000 : 844 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await draw(); await settle();
    check(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1), `${width}px ${theme}: Send fits without horizontal overflow`);
    check(await panel.locator(".dialog-actions").evaluate(node => getComputedStyle(node).position === "static"),
      `${width}px ${theme}: page actions never overlap the form`);
    check(await panel.locator(".send-choice.selected").evaluateAll(nodes => nodes.every(node => {
      const style = getComputedStyle(node);
      const luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number)
        .map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
        .reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
      const ink = luminance(style.color), fill = luminance(style.backgroundColor);
      return (Math.max(ink, fill) + .05) / (Math.min(ink, fill) + .05) >= 4.5;
    })), `${width}px ${theme}: selected asset and batch text meet contrast requirements`);
    check(await panel.locator(".send-choice").evaluateAll(nodes => nodes.every(node => {
      const marker = getComputedStyle(node, "::before");
      return marker.content !== "none" && marker.display !== "none"
        && parseFloat(marker.width) >= 16 && parseFloat(marker.height) >= 16;
    })), `${width}px ${theme}: every choice has a visible selection marker`);
    check(await panel.locator(".send-choice-buttons").evaluateAll(groups => groups.every(group => {
      const selected = group.querySelector('[aria-pressed="true"]');
      const other = group.querySelector('[aria-pressed="false"]');
      return selected && other && getComputedStyle(selected, "::before").backgroundColor
        !== getComputedStyle(other, "::before").backgroundColor;
    })), `${width}px ${theme}: selected and unselected markers are distinct`);
    await capture(`send-${width}-${theme}`);
  }
  await page.evaluate(async () => { (await import("/app-state.js")).ui.sendingSol = true; });
  await draw(); await settle();
  const disabledAssets = panel.getByRole("group", { name: "Asset", exact: true }).locator(".send-choice");
  check(await disabledAssets.count() === 2 && await disabledAssets.evaluateAll(nodes => nodes.every(node =>
    node.disabled && Number(getComputedStyle(node).opacity) < 1)),
  "In-progress sending visibly disables both asset choices");
  check(await panel.getByRole("group", { name: "Asset", exact: true })
    .locator('.send-choice[aria-pressed="true"]').count() === 1,
    "In-progress sending retains the selected asset");
  await capture("send-disabled-choices");
  await page.evaluate(async () => { (await import("/app-state.js")).ui.sendingSol = false; });
  await draw(); await settle();
  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ forcedColors: "active" });
  await settle();
  check(await panel.locator(".send-choice-buttons").evaluateAll(groups => groups.every(group => {
    const selected = group.querySelector('[aria-pressed="true"]');
    const other = group.querySelector('[aria-pressed="false"]');
    return selected && other && getComputedStyle(selected).backgroundColor !== getComputedStyle(other).backgroundColor
      && getComputedStyle(selected, "::before").backgroundColor !== getComputedStyle(other, "::before").backgroundColor;
  })), "Forced colors keep selected payment choices visibly distinct");
  const forcedAssets = panel.getByRole("group", { name: "Asset", exact: true });
  const selectedAsset = forcedAssets.locator('[aria-pressed="true"]');
  await page.keyboard.press("Tab");
  await selectedAsset.focus();
  check(await selectedAsset.evaluate(node =>
    node === document.activeElement && node.matches(":focus-visible") && getComputedStyle(node).outlineStyle !== "none"),
  "Forced colors show a keyboard focus outline on the selected asset");
  await capture("send-320-forced-colors");
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator("#tab-overview").click(); await settle();
  await page.locator("#tab-send").click(); await settle();
  check(await page.locator("#panel-send").isVisible(), "Sidebar Send opens the same workspace");
  await page.locator("#tab-overview").click(); await settle();
  await page.getByRole("button", { name: "Receive", exact: true }).click(); await settle();
  await solTab.click(); await settle();
  await page.evaluate(async () => {
    (await import("/app-sol.js")).sol.receiveInfo = () => null;
    (await import("/app-loop.js")).draw();
  });
  check(await solReceive.locator(".receive-qr-toggle").count() === 0
    && await solReceive.locator("[data-receive-address]").count() === 0
    && await solReceive.getByRole("button", { name: "Copy SOL address", exact: true }).count() === 0
    && await solReceive.getByRole("button", { name: "Set up Solana", exact: true }).isVisible(),
  "Missing verified SOL destinations offer Solana setup without a QR, substitute address or dead end");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 }); await settle();
    check(await receive.evaluate(node => node.scrollWidth <= node.clientWidth + 1), `${width}px: full receive addresses wrap without clipping`);
    await capture(`receive-${width}-unavailable`);
  }
  await page.keyboard.press("Escape");
  await context.route("**/portfolio/prices", route => route.fulfill({ json: { source: "kraken",
    prices: { zec: { usd: 50, at: Date.now() }, sol: { usd: 100, at: Date.now() }, usdc: { usd: 1, at: Date.now() } } } }));
  for (const network of ["testnet", "mainnet"]) {
    await page.evaluate(async network => {
      const { state, ui } = await import("/app-state.js");
      const { signPins } = await import("/app-filter.js");
      state.g.network = network; ui.tab = "overview"; ui.privateServed = true;
      signPins["confirmednet:" + state.gid] = network;
      if (network === "mainnet") signPins["solmode:" + state.gid] = "mainnet-private";
      else delete signPins["solmode:" + state.gid];
      const c = (await import("/app-chain.js")).curChain(); c.balAt = Date.now();
      (await import("/app-loop.js")).draw();
    }, network);
    for (const [width, height] of [[1440, 900], [1366, 768], [1280, 720]]) {
      await page.setViewportSize({ width, height }); await settle();
      check(await page.locator(".asset-rows>[aria-labelledby]").count() === 3, "Overview has three primary assets");
      const usdc = page.locator('[aria-labelledby="asset-usdc"]');
      check(await usdc.getByRole("heading", { name: "USDC", exact: true }).isVisible()
        && (await usdc.locator(".privacy-confidential").innerText()).includes("Confidential"),
      "USDC is a confidential primary holding");
      const networkBadge = usdc.locator(".asset-network,.asset-network-other");
      check(network === "mainnet" ? await networkBadge.count() === 0
        : await networkBadge.textContent() === "Solana Devnet", "USDC labels Devnet holdings");
      await usdc.locator("summary").click();
      await usdc.locator(".asset-note-body:popover-open").waitFor();
      check(await usdc.locator(".asset-helius-credit").isVisible(), "USDC details include Helius Privacy Rings attribution");
      await page.keyboard.press("Escape");
      await usdc.locator(".asset-note-body:popover-open").waitFor({ state: "detached" });
      check(await usdc.locator(".asset-balance-block").innerText().then(text => text.includes("125")), "USDC reads the shielded amount without a public-balance fallback");
      await page.evaluate(() => scrollTo(0, 0));
      await capture(`overview-${network}-${width}`);
      const layout = await page.evaluate(() => ({
        assets: Math.round(document.querySelector(".asset-rows").getBoundingClientRect().bottom),
        viewport: innerHeight,
      }));
      check(layout.assets <= layout.viewport + 1, `${network} ${width}×${height}: all three assets fit in the first viewport (${layout.assets}px)`);
    }
  }
  check(errors.length === 0, "No browser exceptions" + (errors.length ? ": " + errors.join("; ") : ""));
  console.log(`Unified payments: ${checks.length} checks passed`);
} finally { await browser.close(); }
