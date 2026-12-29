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

async function checkFieldGeometry(panel) {
  const size = page.viewportSize();
  const amount = panel.locator(".pay-amount-wrap input").first();
  const exact = "12.34567891";
  await amount.fill(exact);
  await amount.blur();
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await settleOverview(page);
    const fits = await amount.evaluate(node => node.scrollWidth <= node.clientWidth + 1);
    check(fits && await amount.inputValue() === exact, width + ": every digit fits after blur");
    check(await panel.locator(".pay-to-wrap").first().evaluate(row => {
      const field = row.querySelector("input").getBoundingClientRect();
      const tools = row.querySelector(".pay-to-tools").getBoundingClientRect();
      const wraps = row.clientWidth < 320;
      return (wraps ? field.bottom <= tools.top : field.right + 3 <= tools.left)
        && tools.right <= row.getBoundingClientRect().right;
    }), width + ": recipient tools move below narrow fields without covering text");
    for (const scale of ["100%", "200%"]) {
      await page.evaluate(value => { document.documentElement.style.fontSize = value; }, scale);
      check(await page.locator(".tab-bar").evaluate(bar => {
        const labels = [...bar.querySelectorAll(".tab-label")];
        const bounds = bar.getBoundingClientRect();
        return labels.length === 5 && labels.every(node => {
          const box = node.getBoundingClientRect();
          return node.scrollWidth <= node.clientWidth + 1 && box.left >= bounds.left - 1
            && box.right <= bounds.right + 1 && box.bottom <= bounds.bottom + 1;
        });
      }), width + " at " + scale + ": all phone destinations fit");
    }
    await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
  }
  await page.setViewportSize(size);
  await settleOverview(page);
}
const settle = () => settleOverview(page);
const capture = name => page.screenshot({ path: resolve(output, name + ".png"), fullPage: true });
const draw = () => page.evaluate(async () => (await import("/app-loop.js")).draw());
try {
  // This fixture supplies balance snapshots and an address-only engine.
  await overviewFixture(context, page, { messaging: true, staticChain: true });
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
    await nativeBalance({});
    check((await overview.innerText()).includes("Not synced yet") && await loading.count() === 0,
      `${width}px: an idle first read is visibly unsynced without a loading placeholder`);
    await nativeBalance({ syncing: true });
    check((await overview.innerText()).includes("Updating balance…") && await loading.isVisible(),
      `${width}px: actual first sync shows loading in the summary and asset row`);
    await nativeBalance({ failed: true });
    check((await overview.innerText()).includes("The balance could not be updated.")
      && await overview.getByRole("button", { name: "Try again", exact: true }).isVisible()
      && (await shielded.innerText()).includes("Sync failed")
      && await shielded.getByText("Unavailable", { exact: true }).first().isVisible() && await loading.count() === 0,
      `${width}px: a failed first read has no amount or loading placeholder`);
    for (const status of ["Syncing", "Sync failed"]) {
      await nativeBalance({ spendable: 500000000, syncing: status === "Syncing", failed: status === "Sync failed" });
      const failing = status === "Sync failed";
      const labels = failing ? [/Last (updated|known balance)/, "Sync failed · last known balance"]
        : ["Updating · last known balance", "Updating · last known balance"];
      for (const [i, region] of [overview, shielded].entries()) {
        const content = await region.innerText();
        check(content.match(labels[i]) && content.includes("5.00"),
          `${width}px: ${status} qualifies the retained 5.00 ZEC amount`);
      }
      check(!failing || await overview.getByRole("button", { name: "Try again", exact: true }).isVisible(),
        `${width}px: ${status} offers the existing refresh beside the last known balance`);
      check(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".overview-hero, .asset-card")]
        .every(node => node.scrollWidth <= node.clientWidth + 1)), `${width}px: retained amount and status fit without horizontal scroll`);
    }
    await nativeBalance({ spendable: 0 });
    for (const label of ["Shield", "Unshield"]) {
      const move = shielded.getByRole("button", { name: new RegExp("^" + label + " ZEC") });
      check(await move.isVisible() && await move.isDisabled() && await move.evaluate(node =>
        !node.innerText.trim() && node.offsetWidth >= 44 && node.offsetHeight >= 44),
      `${width}px: ${label} stays visible but disabled at zero`);
    }
    const details = shielded.locator(".asset-note-body");
    check(await details.evaluate(node => node.textContent.includes("No private ZEC to make public")
      && !node.textContent.includes("[object ")), width + ": unavailable moves explain why in details");
    check((await overview.innerText()).includes("0.00")
      && !await shielded.getByText("Unavailable", { exact: true }).first().isVisible(), `${width}px: settled zero remains a real amount`);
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
  const assetTab = name => receive.getByRole("tab", { name, exact: true });
  for (const [asset, network, explanation, address] of [
    ["ZEC", "Zcash Testnet", /Orchard-compatible wallet.*transparent senders expose/i, "utest1" + "q".repeat(180)],
    ["SOL", "Solana Devnet", /owner key and paying fee addresses are public/i, "01".repeat(99)],
    ["USDC", "Solana Devnet", /owner key and paying fee addresses are public/i, "01".repeat(99)],
  ]) {
    await assetTab(asset).click(); await settle();
    const region = receive.getByRole("region", { name: "Private " + asset + " address" });
    check(await region.getByText(network, { exact: true }).first().isVisible()
      && await region.getByText("Only send " + asset + " to this address.").isVisible(),
    asset + " identifies the destination and network");
    check(await receive.locator("[data-receive-address]").count() === 1,
      "Only the selected address is present");
    const more = region.getByText("Who can see my address and amount?", { exact: true });
    check(!await region.getByText(explanation).isVisible(), "Privacy details start collapsed");
    await more.press("Enter");
    check(await region.getByText(explanation).isVisible(), asset + " describes public information");
    const code = region.locator(".receive-asset-code svg");
    check(await code.isVisible(), "Desktop shows the selected code");
    await region.getByRole("button", { name: "Hide " + asset + " QR code" }).click();
    await code.waitFor({ state: "detached" });
    check(await code.count() === 0, "Hiding removes the code");
    await region.getByRole("button", { name: "Show " + asset + " QR code" }).click();
    await code.waitFor();
    check(await code.isVisible(), "Show restores the selected code");
    await region.getByRole("button", { name: "Copy " + asset + " address" }).click();
    await settle();
    check(await page.evaluate(a => globalThis.__copiedAddress === a, address), asset + " copy is exact");
  }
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
  check(await panel.getByRole("group", { name: "Asset", exact: true }).getByRole("button").count() === 3,
    "Send offers ZEC, SOL and USDC");
  check(await panel.locator(".pay-row").first().evaluate(row => {
    const recipient = row.querySelector('input[id^="s-to-"]'), amount = row.querySelector('input[id^="s-amt-"]');
    return Boolean(recipient.compareDocumentPosition(amount) & Node.DOCUMENT_POSITION_FOLLOWING);
  }), "The recipient precedes the amount in native reading order");
  await checkFieldGeometry(panel);
  await panel.locator('input[id^="s-to-"]').first().fill("utest1" + "r".repeat(180));
  await panel.locator('input[id^="s-amt-"]').first().fill("0.25");
  await recipients.getByRole("button", { name: "Multiple", exact: true }).click(); await settle();
  await panel.getByRole("button", { name: "Add recipient", exact: true }).click(); await settle();
  check(await panel.locator(".pay-row").count() === 2, "Batch mode exposes additional payment rows");
  check(await panel.locator('input[id^="s-amt-"]').first().inputValue() === "0.25", "Batch changes retain the original amount");
  await panel.locator('input[id^="s-amt-"]').nth(1).fill("0.5");
  await recipients.getByRole("button", { name: "One", exact: true }).click(); await settle();
  check(await panel.getByRole("button", { name: "Use one recipient", exact: true }).isVisible(), "Leaving a populated batch asks before discarding payments");
  await panel.getByRole("button", { name: "Keep batch", exact: true }).click(); await settle();
  await panel.getByRole("group", { name: "Asset", exact: true }).getByRole("button", { name: "SOL", exact: true }).click(); await settle();
  await page.keyboard.press("Escape"); await settle();
  check(await panel.getByRole("button", { name: "SOL", exact: true }).getAttribute("aria-pressed") === "true",
    "Escape without a dialog preserves the selected asset in Send");
  check(await panel.getByText("SOL and USDC support one recipient per payment.", { exact: true }).isVisible(), "Unsupported SOL batching is explicit");
  check(await recipients.getByRole("button", { name: "Multiple", exact: true }).isDisabled(),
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
    check(await panel.locator(".send-choice").evaluateAll(nodes => nodes.every(node =>
      node.scrollWidth <= node.clientWidth + 1 && (innerWidth > 760 || node.offsetHeight >= 44))),
    `${width}px ${theme}: labels fit and mobile choices have full touch targets`);
    check(await panel.locator(".send-choice-buttons").evaluateAll(groups => groups.every(group => {
      const selected = group.querySelector('[aria-pressed="true"]');
      const other = group.querySelector('[aria-pressed="false"]');
      return group.querySelectorAll('[aria-pressed="true"]').length === 1 && other
        && getComputedStyle(selected).backgroundColor !== getComputedStyle(other).backgroundColor
        && getComputedStyle(selected).fontWeight !== getComputedStyle(other).fontWeight;
    })), `${width}px ${theme}: one selected choice has a distinct fill and weight`);
    await capture(`send-${width}-${theme}`);
  }
  await page.evaluate(async () => { (await import("/app-state.js")).ui.sendingSol = true; });
  await draw(); await settle();
  const disabledAssets = panel.getByRole("group", { name: "Asset", exact: true }).locator(".send-choice");
  check(await disabledAssets.count() === 3 && await disabledAssets.evaluateAll(nodes => nodes.every(node =>
    node.disabled && Number(getComputedStyle(node).opacity) < 1)),
  "In-progress sending visibly disables all asset choices");
  check(await panel.getByRole("group", { name: "Asset", exact: true })
    .locator('.send-choice[aria-pressed="true"]').count() === 1,
    "In-progress sending retains the selected asset");
  check(await panel.getByRole("status").filter({ hasText: "before changing assets" }).isVisible(),
    "Asset controls explain the pending payment");
  await capture("send-disabled-choices");
  await page.evaluate(async () => { (await import("/app-state.js")).ui.sendingSol = false; });
  await draw(); await settle();
  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ forcedColors: "active" });
  await settle();
  check(await panel.locator(".send-choice-buttons").evaluateAll(groups => groups.every(group => {
    const selected = group.querySelector('[aria-pressed="true"]');
    const other = group.querySelector('[aria-pressed="false"]');
    return selected && other && getComputedStyle(selected).borderStyle === "double"
      && getComputedStyle(other).borderStyle !== "double";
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
  await page.evaluate(async () => {
    (await import("/app-sol.js")).sol.receiveInfo = () => null;
    (await import("/app-loop.js")).draw();
  });
  await assetTab("SOL").click(); await settle();
  check(await receive.getByRole("button", { name: "Show SOL QR code", exact: true }).count() === 0
    && await receive.locator('[data-receive-address="sol"]').count() === 0
    && await receive.getByText("Shielded SOL address unavailable. Check Solana setup.", { exact: true }).count() === 0
    && await receive.getByRole("button", { name: "Set up Solana", exact: true }).isVisible(),
  "Missing verified SOL destinations offer Solana setup without a QR, substitute address or dead end");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 }); await settle();
    check(await receive.evaluate(node => node.scrollWidth <= node.clientWidth + 1), `${width}px: receive setup fits`);
    await capture(`receive-${width}-unavailable`);
  }
  await assetTab("USDC").click();
  await settle();
  await receive.getByRole("button", { name: "Set up Solana" }).press("Enter");
  await page.getByText(/Finish Solana setup to receive private USDC/).waitFor({ timeout: 5000 });
  const resume = page.getByRole("button", { name: "Return to Receive · USDC" });
  check(!await resume.count(), "Receive waits for a verified address");
  await page.evaluate(async () => {
    (await import("/app-sol.js")).sol.receiveInfo = () => ({ address: "01".repeat(99), network: "Solana Mainnet" });
    (await import("/app-loop.js")).draw();
  });
  check(!await resume.count(), "Another network cannot resume Receive");
  await page.evaluate(async () => {
    (await import("/app-sol.js")).sol.receiveInfo = () => ({ address: "01".repeat(99), network: "Solana Devnet" });
    (await import("/app-loop.js")).draw();
  });
  await resume.press("Enter", { timeout: 5000 });
  await receive.waitFor();
  check(await assetTab("USDC").getAttribute("aria-selected") === "true", "Setup returns to the requested asset");
  for (const scale of ["100%", "200%"]) {
    await page.evaluate(value => { document.documentElement.style.fontSize = value; }, scale);
    await settle();
    check(await receive.evaluate(node => node.scrollWidth <= node.clientWidth + 1
      && [...node.querySelectorAll('[role="tab"], .receive-only, .receive-asset-actions button, .receive-asset summary')]
        .every(child => child.scrollWidth <= child.clientWidth + 1)), scale + ": Receive labels wrap at 320px");
  }
  await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
  await page.keyboard.press("Escape");
  await receive.waitFor({ state: "hidden" });
  check(await page.evaluate(() => document.activeElement?.id === "panel-solana"),
    "Closing Receive after setup restores focus to the Solana panel");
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
      check(await page.locator(".asset-rows .asset-move-btn:visible").count() === 6,
        "Each asset has both Shield and Unshield controls");
      const usdc = page.locator('[aria-labelledby="asset-usdc"]');
      check(await usdc.getByRole("heading", { name: "USDC", exact: true }).isVisible(),
        "USDC is a primary holding with separate private and public balances");
      const badge = page.locator(".dashboard-network");
      if (network === "mainnet") {
        check(await badge.count() === 0, "Mainnet wallets have no network tag beside the name");
      } else {
        check(await badge.isVisible() && await badge.innerText() === "Zcash Testnet · Solana Devnet",
          "Both test networks stay visible beside the wallet name");
      }
      check(await usdc.locator(".helius-rings-credit").isVisible(), "USDC identifies Helius Privacy Rings");
      await usdc.getByRole("button", { name: "What’s private about private USDC?" }).click();
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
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
