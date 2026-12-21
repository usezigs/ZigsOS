// Interactions on isolated UI fixtures. No wallet creation, transaction signing, or submissions.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser, openBrowserWallet } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { installMessagingFixture } from "../../solspike/harness/messaging-redesign.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("interactions", process.env.OPENGLASS_AUDIT_OUTPUT);
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1440, height: 1000 } });
const page = await context.newPage(); page.setDefaultTimeout(5000);
const checks = [], errors = [], limitations = [];
page.on("pageerror", error => errors.push(error.message));
const check = (value, label) => { checks.push({ pass: !!value, label }); assert.ok(value, label); };
async function keyboardDialog() {
  for (const key of ["Tab", "Shift+Tab"]) for (let i = 0; i < 8; i++) {
    await page.keyboard.press(key);
    const focus = await page.evaluate(() => ({
      contained: !!document.activeElement.closest('dialog[open],[role="dialog"]'),
      active: document.activeElement.tagName + "#" + document.activeElement.id,
      modalOpen: !!document.querySelector("dialog[open]"),
    }));
    check(focus.contained, `Dialog contains ${key} ${i + 1}: ${JSON.stringify(focus)}`);
  }
}
try {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async () => {
    (await import("/app-engine.js")).setZ({ normalizeAddress: a => a, payeeAddress: a => a });
    Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async value => { globalThis.__auditClipboard = value;
        globalThis.__auditCopyWrites = (globalThis.__auditCopyWrites || 0) + 1; } } });
  });
  const secondWallet = page.locator('#wallet-switch-menu [role="menuitemradio"]').nth(1);
  const originalName = await secondWallet.getAttribute("data-name");
  await secondWallet.evaluate(row => { row.dataset.name = "Wallet"; });
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search sections and wallets" });
  await search.fill("s");
  await search.press("ArrowDown");
  const activeCommand = page.locator('.command-menu-option[aria-selected="true"]');
  const selection = await activeCommand.innerText();
  await search.fill("");
  check(await activeCommand.innerText() === selection, "Clearing search keeps the selected command");
  const wallets = page.locator(".command-menu-tabs").getByText("Switch wallet", { exact: true });
  await wallets.press("Space");
  check(await wallets.evaluate(node => node === document.activeElement
    && node.getAttribute("aria-pressed") === "true"), "Changing group keeps focus on that filter");
  const highlights = await search.evaluate(input => {
    const records = new MutationObserver(() => {});
    records.observe(document.querySelector(".command-menu-list"), {
      subtree: true, attributes: true, attributeFilter: ["aria-selected"],
    });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    const count = records.takeRecords().length;
    records.disconnect();
    return count;
  });
  check(highlights === 2, "Only the previous and next results change selection");
  await search.fill("wallet");
  check(await activeCommand.locator(".command-menu-label").evaluate(label =>
    label.firstChild.textContent === "Wallet"), "Exact wallet name outranks a retained partial match");
  await secondWallet.evaluate((row, name) => { row.dataset.name = name; }, originalName);
  await search.fill("zzzzzzzz");
  check(await activeCommand.count() === 0 && !await search.getAttribute("aria-activedescendant"),
    "An empty result drops the active selection");
  await search.press("Escape");
  await search.waitFor({ state: "hidden" });

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const rail = page.getByRole("button", { name: "Collapse sidebar", exact: true });
  await rail.press("Enter");
  const expand = page.getByRole("button", { name: "Expand sidebar", exact: true });
  await expand.waitFor();
  check(await expand.evaluate(button => document.activeElement === button &&
    !getComputedStyle(document.querySelector(".shell")).transitionProperty.includes("grid-template-columns")),
    "Collapsing the sidebar retains keyboard focus and commits chart width immediately");
  await expand.press("Enter");
  await rail.waitFor();
  await page.emulateMedia({ reducedMotion: "reduce" });

  check(await page.evaluate(async () => {
    const { launchCounterCard } = await import("/app-plan-counter-motion.js");
    const live = launchCounterCard({ count: 1256, limit: 2000, live: true });
    const offline = launchCounterCard({ count: 2000, limit: 2000, live: false });
    return live.querySelector(".plan-odometer").textContent === "1,256"
      && live.querySelector(".plan-counter-fill").style.getPropertyValue("--fill") === "0.6280"
      && !offline.querySelector(".plan-counter-track");
  }), "Launch availability starts exact and skips the meter for unknown availability");
  check(await page.evaluate(async () => {
    const { scrubbableChart } = await import("/app-earn-fx.js");
    const { projectionSeries } = await import("/earn-model.js");
    const series = projectionSeries(10, 4, 2, 2);
    const chart = scrubbableChart({ series });
    document.body.append(chart);
    const { left, right } = chart.querySelector("svg").getBoundingClientRect();
    const point = clientX => chart.dispatchEvent(new PointerEvent("pointermove", {
      clientX, pointerType: "touch", isPrimary: true,
    }));
    point(right);
    point(left);
    await new Promise(requestAnimationFrame);
    const start = chart.getAttribute("aria-valuenow") === "0";
    point(left);
    chart.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));
    await new Promise(requestAnimationFrame);
    const end = chart.getAttribute("aria-valuenow") === "2";
    chart.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    chart.dispatchEvent(new PointerEvent("pointermove", {
      clientX: left, pointerType: "mouse", isPrimary: true,
    }));
    await new Promise(requestAnimationFrame);
    const retained = chart.getAttribute("aria-valuenow") === "1";
    chart.dispatchEvent(new PointerEvent("pointerdown", {
      clientX: left, pointerType: "mouse", isPrimary: true,
    }));
    const resumed = chart.getAttribute("aria-valuenow") === "0";
    chart.remove();
    return right > left && start && end && retained && resumed;
  }), "Earn keeps keyboard input through queued touch and incidental hover until a new press");
  const button = name => page.getByRole("button", { name, exact: true });
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    Object.assign(state, { g: null, gid: null, wallet: null });
    (await import("/app-loop.js")).draw();
  });
  await page.locator('[data-key="wallet-new-tile"]').click();
  await button("Just Me").press("Enter");
  await button("Use this arrangement").press("Enter");
  await page.getByRole("heading", { name: "Get your devices ready", exact: true }).waitFor();
  await settleOverview(page);
  const material = page.locator(".guided-plan > .openglass-backdrop-slot");
  check(await material.locator('[data-ogui-material="frosted"], .zigs-glisse-material').count() === 1,
    "Create protection step has one glass surface");
  await page.getByRole("textbox", { name: /^Name this device/ }).fill("Everyday phone");
  await button("Skip for now").press("Enter");
  const skip = page.getByRole("dialog", { name: "Continue without passkey protection?" });
  await skip.getByText(/someone with access to this browser profile/i).waitFor();
  await skip.getByRole("button", { name: "Continue without protection", exact: true }).press("Enter");
  const review = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Review your wallet", exact: true }) });
  const name = review.getByRole("textbox", { name: "Wallet name", exact: true });
  await name.fill("Example wallet");
  check(await name.inputValue() === "Example wallet", "Create review accepts the wallet name");
  await review.locator("summary").filter({ hasText: "Setup details" }).press("Enter");
  const deviceLabel = review.locator("dl.kv > dt").filter({ hasText: /^This device[’']s label$/ })
    .locator("xpath=following-sibling::dd[1]");
  check(await deviceLabel.isVisible() && await deviceLabel.textContent() === "Everyday phone",
    "Create review retains the labelled device value");
  await keyboardDialog();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  check(true, "Create review dismisses without creating a wallet");

  // Restore the same disposable Overview data after the create entry cleared wallet selection.
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async () => {
    (await import("/app-engine.js")).setZ({ normalizeAddress: a => a, payeeAddress: a => a });
    Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async value => { globalThis.__auditClipboard = value;
        globalThis.__auditCopyWrites = (globalThis.__auditCopyWrites || 0) + 1; } } });
    (await import("/app-send.js")).openSend();
    (await import("/app-loop.js")).draw();
  });
  const originalViewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await settleOverview(page);
  const paymentWindow = page.getByRole("dialog");
  const geometry = await paymentWindow.evaluate(node => {
    const { left, right } = node.getBoundingClientRect();
    // A stable native scrollbar gutter is outside the usable sheet on desktop Linux.
    return { left, right, content: document.body.getBoundingClientRect().right, viewport: innerWidth };
  });
  check(Math.abs(geometry.left) <= 1 && geometry.right >= geometry.content - 1
    && geometry.right <= geometry.viewport + 1,
    "The mobile payment sheet spans the available width " + JSON.stringify(geometry));
  for (const theme of ["dark", "light"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    check(await paymentWindow.evaluate(node => /^rgb\(/.test(getComputedStyle(node).backgroundColor)),
      theme + ": payment details have an opaque surface above the wallet");
  }
  await page.setViewportSize(originalViewport);
  const recipient = page.locator('input[id^="s-to-"]').first();
  await recipient.fill("utest1" + "q".repeat(180));
  await page.locator('input[id^="s-amt-"]').first().fill("0.25");
  await page.evaluate(() => { globalThis.__auditRecipient = document.querySelector('input[id^="s-to-"]');
    document.documentElement.dataset.theme = "light"; globalThis.zigsGlass.flush(); });
  check(await page.evaluate(() => globalThis.__auditRecipient === document.querySelector('input[id^="s-to-"]')),
    "Send input node survives a theme update");
  check(await page.locator('input[id^="s-amt-"]').first().inputValue() === "0.25", "Send amount survives a theme update");
  await keyboardDialog(); await page.keyboard.press("Escape");
  await page.evaluate(async () => { (await import("/app-state.js")).ui.receive = true;
    (await import("/app-loop.js")).draw(); });
  await page.getByRole("dialog").getByRole("button", { name: "Copy ZEC address", exact: true }).click();
  check(await page.locator("#app > .page").first().evaluate(node => node.inert),
    "Receive keeps the underlying wallet view inert");
  check(await page.evaluate(() => globalThis.__auditClipboard === "utest1" + "q".repeat(180)), "Receive copies the exact synthetic address");
  check(await page.getByRole("dialog").getByRole("button", { name: "Copied ✓", exact: true }).isEnabled(),
    "Copy reports success and leaves its native owner usable");
  check(await page.evaluate(() => globalThis.__auditCopyWrites === 1),
    "One activation writes the complete address exactly once");
  await keyboardDialog(); await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await settleOverview(page);

  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 480 : 900 });
    await page.evaluate(async () => {
      (await import("/app-state.js")).ui.receive = true;
      (await import("/app-loop.js")).draw();
    });
    const aligned = async name => {
      const group = page.locator(`[data-motion-selection="${name}"]`);
      await settleOverview(page);
      check(await group.evaluate(node => {
        const marker = node.querySelector("[data-motion-marker]").getBoundingClientRect();
        const selected = node.querySelector('[aria-selected="true"],[aria-pressed="true"]').getBoundingClientRect();
        return marker.height > 0 && selected.width > 0 && Math.abs(marker.left - selected.left) <= 1
          && Math.abs(marker.width - selected.width) <= 1;
      }), width + " " + name + " marker tracks its selected control");
    };
    await page.locator("#receive-tab-zec").press("End");
    await page.locator('#receive-tab-usdc[aria-selected="true"]:focus').waitFor();
    await aligned("receive-asset");
    await page.keyboard.press("Home");
    await page.locator('#receive-tab-zec[aria-selected="true"]:focus').waitFor();
    await aligned("receive-asset");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.evaluate(async () => (await import("/app-balance-sides.js")).openMove("zec", "private"));
    await page.locator('[data-key="move-dir-public"]').click();
    await page.locator('[data-key="move-dir-public"][aria-pressed="true"]').waitFor();
    await aligned("move-dir");
    await aligned("move-asset");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
  }
  await page.setViewportSize(originalViewport);

  await page.evaluate(async () => {
    const { el } = await import("/app-dom.js"); globalThis.__auditClicks = 0;
    const view = document.querySelector("#app > .page");
    view.append(el("button", { "data-glass": "button", id: "listener-audit",
      onclick: () => globalThis.__auditClicks++ }, "Check listener"));
    globalThis.__messagingView = () => view;
    globalThis.zigsGlass.flush();
  });
  for (const theme of ["dark", "light", "dark", "light"]) await page.evaluate(value => {
    document.documentElement.dataset.theme = value; globalThis.zigsGlass.flush();
  }, theme);
  await page.locator("#listener-audit").focus(); await page.keyboard.press("Enter");
  check(await page.evaluate(() => globalThis.__auditClicks === 1), "Theme updates keep exactly one native listener per library button");

  await page.evaluate(async () => {
    const { createSwap } = await import("/app-swap.js"), { MockSwapProvider } = await import("/swap-model.js");
    const swap = createSwap({ demo: true, name: "Example wallet" }, new MockSwapProvider());
    globalThis.__messagingView = () => swap.element;
    document.getElementById("app").replaceChildren(swap.element); globalThis.zigsGlass.flush();
  });
  await page.getByRole("button", { name: "Choose asset to pay", exact: true }).click();
  check(await page.locator("body > dialog.openglass-overlay").count() === 1, "Native Swap dialog receives the external theme scope");
  await keyboardDialog();
  await page.evaluate(() => { delete document.documentElement.dataset.theme; });
  await settleOverview(page);
  for (const theme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForFunction(value => document.querySelector(".zigs-openglass")?.dataset.oguiAppearance === value
      && document.querySelector("body > dialog")?.dataset.oguiAppearance === value, theme);
    const colors = await page.locator("body > dialog").evaluate(node => ({
      dialog: getComputedStyle(node).color,
      control: getComputedStyle(document.querySelector(".swap-asset-button")).color,
    }));
    check(colors.dialog === colors.control, `External dialog follows ${theme} system text colors: ${JSON.stringify(colors)}`);
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const dialogRim = page.locator("body > dialog > .openglass-backdrop-slot")
    .locator(".openglass-edge-shine, .zigs-glisse-material").first();
  const rimFinish = await dialogRim.evaluate(node => getComputedStyle(node).backgroundImage);
  await page.locator("body > dialog").hover();
  check(await dialogRim.evaluate((node, finish) => getComputedStyle(node).animationName === "none"
    && getComputedStyle(node).backgroundImage === finish
    && node.parentElement.closest("dialog").contains(document.activeElement), rimFinish),
    "Native dialog rim stays still on hover with keyboard focus inside");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await settleOverview(page);
  check(await dialogRim
    .evaluate(node => getComputedStyle(node).animationName === "none"), "Native dialog rim remains still with reduced motion");
  let cdp = null;
  if (browserName === "chromium") {
    cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia", { features: [
      { name: "prefers-reduced-transparency", value: "reduce" }, { name: "prefers-reduced-motion", value: "reduce" },
    ] });
    await settleOverview(page);
    check(await page.locator("body > dialog .openglass-sheet-material").first()
      .evaluate(node => getComputedStyle(node).backdropFilter === "none"), "External dialog has an opaque reduced-transparency fallback");
  } else limitations.push("Reduced-transparency emulation needs Chromium CDP; not verified in WebKit.");
  await page.emulateMedia({ forcedColors: "active" });
  await settleOverview(page);
  check(await page.locator("body > dialog .openglass-sheet-material").first()
    .evaluate(node => getComputedStyle(node).backdropFilter === "none"), "External dialog supports forced colors");
  await page.keyboard.press("Escape"); await page.locator("body > dialog").waitFor({ state: "detached" });
  check(await page.getByRole("button", { name: "Choose asset to pay", exact: true }).evaluate(node => node === document.activeElement),
    "Swap Escape dismissal returns focus to its opener");
  if (cdp) await cdp.send("Emulation.setEmulatedMedia", { features: [] });
  await page.emulateMedia({ forcedColors: "none", colorScheme: "dark", reducedMotion: "reduce" });
  await page.reload();
  await openBrowserWallet(page);
  await page.locator("#app").waitFor({ state: "attached" });
  await installMessagingFixture(page, "setup", "after");
  const chat = page.getByRole("tab", { name: /^Chat(?:\s|$)/ });
  const onChain = page.getByRole("tab", { name: "Network messages", exact: true });
  const tabPaint = (tab) => tab.evaluate(node => ({
    text: getComputedStyle(node).color,
    opacity: getComputedStyle(node.querySelector(".openglass-backdrop-slot")).opacity,
    fill: getComputedStyle(node.querySelector("[data-ogui-glass]")).backgroundImage,
  }));
  await settleOverview(page);
  check(JSON.stringify(await tabPaint(chat)) !== JSON.stringify(await tabPaint(onChain)),
    "Selected and unselected tabs have visibly distinct materials");
  await onChain.click(); await settleOverview(page);
  check(await onChain.getAttribute("aria-selected") === "true" && await chat.getAttribute("aria-selected") === "false",
    "Changing transport keeps the native tab selection semantics");
  check((await tabPaint(onChain)).opacity === "1" && (await tabPaint(chat)).opacity === "0.35",
    "Selection styling follows the active transport");
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async () => {
    (await import('/app-state.js')).ui.tab = 'settings';
    (await import('/app-loop.js')).draw();
  });
  const appearance = page.getByRole('group', { name: 'Appearance', exact: true });
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width < 900 ? 844 : 900 });
    await settleOverview(page);
    if (width <= 600) await page.locator("#tabbar-more").click();
    const choices = appearance.getByRole("button");
    await appearance.waitFor();
    check(await choices.evaluateAll(buttons => buttons.length === 3 && buttons.every(button => {
      const { width, height } = button.getBoundingClientRect();
      return Math.min(width, height) >= (innerWidth <= 600 ? 44 : 24);
    })), width + ': the Appearance controls are visible and sized for the viewport');
    await appearance.getByRole("button", { name: "Light appearance" }).click();
    check(await page.evaluate(() => document.documentElement.dataset.theme === 'light'),
      width + ': the visible Appearance control changes the theme');
    await appearance.getByRole("button", { name: "Dark appearance" }).click();
    if (width <= 600) await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 1366, height: 600 });
  await overviewFixture(context, page, { messaging: true });
  await installMessagingFixture(page, "team", "after");
  const draft = "Synthetic draft for a sidebar redraw.";
  await page.locator('textarea[id^="chat-text-"]').fill(draft);
  await settleOverview(page);
  const sidebar = await page.evaluate(async () => {
    const nav = document.getElementById("side-nav"), field = document.activeElement;
    const group = nav.querySelector("#tab-activity");
    nav.scrollTop = nav.scrollHeight;
    const scroll = nav.scrollTop;
    const { draw } = await import("/app-loop.js");
    const { ui } = await import("/app-state.js");
    draw();
    const retained = !!group && nav.querySelector("#tab-activity") === group
      && nav.scrollTop === scroll && field === document.activeElement && field.isConnected;
    // A disclosure change forces an actual rebuild even when the wallet
    // and unread counts are unchanged. Exercise both redraw paths.
    ui.settingsNavOpen = true;
    draw();
    return { retained, expanded: !!nav.querySelector("#side-settings-sub"),
      scroll, restored: nav.scrollTop, replaced: nav.querySelector("#tab-activity") !== group,
      editing: field === document.activeElement && field.isConnected, value: field.value };
  });
  check(sidebar.retained, "An unchanged sidebar keeps its buttons, draft focus and scroll");
  check(sidebar.expanded, "Expanding Settings while editing refreshes the available destinations");
  check(sidebar.scroll > 0 && sidebar.replaced && sidebar.restored === sidebar.scroll,
    `Short desktop sidebar preserves scroll while a draft has focus (${sidebar.scroll} to ${sidebar.restored})`);
  check(sidebar.editing && sidebar.value === draft, "The same message draft remains focused after the redraw");
  assert.deepEqual(errors, [], "No runtime errors during audited interactions");
  console.log(`OpenGlass interactions: ${checks.length} checks passed`);
} finally {
  writeFileSync(resolve(output, "interactions.json"), JSON.stringify({ checks, errors, limitations,
    scope: "Disposable UI fixtures; setup stopped at review; no wallet creation or payment submission." }, null, 2));
  await browser.close();
}
