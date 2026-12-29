// Real Tab order within each wallet panel, using an isolated, unchanging chain snapshot.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

const tabs = ["overview", "portfolio", "approvals", "activity", "recipients", "chats",
  "settings", "recovery", "recovery-files", "earn", "requests", "connected-sites",
  "feature-plans", "swap", "send"];
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
const errors = [];
page.setDefaultTimeout(7500);
page.on("pageerror", error => errors.push(error.name));

async function open(tab) {
  await page.evaluate(async tab => {
    const { ui } = await import("/app-state.js");
    Object.assign(ui, { tab, menu: false });
    (await import("/app-loop.js")).draw();
    window.scrollTo(0, 0);
  }, tab);
  await settleOverview(page);
  const selector = "#panel-" + (tab === "chats" ? "messages" : tab);
  const panel = page.locator(selector);
  assert.ok(await panel.isVisible(), tab);
  // Bookend the panel without changing layout or making any inner control focusable.
  await panel.evaluate(panel => {
    for (const id of ["before", "after"]) {
      const stop = document.createElement("span");
      stop.tabIndex = 0;
      stop.dataset.stop = id;
      stop.style.position = "absolute";
      panel[id](stop);
    }
    panel.previousElementSibling.focus({ preventScroll: true });
  });
}

function focusFacts() {
  const node = document.activeElement;
  if (node.dataset.stop) return { stop: node.dataset.stop };
  const head = document.querySelector(".wallet-context-header");
  const dock = document.querySelector("#tab-bar")?.getBoundingClientRect();
  const top = head && getComputedStyle(head).position === "sticky"
    ? head.getBoundingClientRect().bottom : 0;
  const bottom = dock?.height ? dock.top : innerHeight;
  const rect = node.getBoundingClientRect();
  const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
  const style = getComputedStyle(node);
  const ring = style.outlineStyle !== "none" || style.boxShadow !== "none";
  const pass = rect.top >= top + 3 && rect.bottom <= bottom - 3 && node.contains(hit) && ring;
  return { pass, control: node.tagName + "." + node.classList[0], y: Math.round(rect.y),
    end: Math.round(rect.bottom), top: Math.round(top), bottom: Math.round(bottom), ring };
}

async function sweep(tab, reverse) {
  for (let count = 0; count < 60; count++) {
    await page.keyboard.press(reverse ? "Shift+Tab" : "Tab");
    await settleOverview(page);
    const fact = await page.evaluate(focusFacts);
    if (fact.stop === (reverse ? "before" : "after")) return count;
    assert.ok(fact.pass, JSON.stringify({ tab, reverse, ...fact }));
  }
  assert.fail("Focus did not reach the other edge of " + tab);
}

async function hitCenter(locator, label) {
  await settleOverview(page);
  assert.ok(await locator.evaluate(node => {
    const box = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }), label);
}

async function landscapeNavigation() {
  await page.setViewportSize({ width: 667, height: 320 });
  await open("overview");
  for (const scale of [1, 2]) {
    await page.evaluate(scale => { document.documentElement.style.fontSize = scale * 100 + "%"; }, scale);
    await settleOverview(page);
    const rows = page.locator("#wallet-asset-rows .asset-row");
    assert.ok(await rows.count() >= 3);
    assert.ok(await rows.evaluateAll(items => items.every(row => {
      const label = row.querySelector(".balance-privacy-line").getBoundingClientRect();
      const split = row.querySelector(".asset-side-split").getBoundingClientRect();
      return label.bottom <= split.top || label.right <= split.left;
    })), "Privacy labels clear private and public balances at scale " + scale);
  }
  await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
  await page.locator("#tab-settings").click();
  await page.locator("#panel-settings").waitFor();

  await open("send");
  await page.locator('[title="Open address book"]').first().press("Enter");
  const book = page.locator("#panel-recipients:focus");
  await book.waitFor();
  assert.ok((await book.boundingBox()).y >= 0, "Address book opens at its heading");

  await page.setViewportSize({ width: 390, height: 844 });
  await open("send");
  const recipient = page.locator('input[aria-label^="Recipient"]').first();
  await recipient.click();
  await page.setViewportSize({ width: 390, height: 380 });
  await page.keyboard.type("test");
  await hitCenter(recipient, "The resized viewport keeps Recipient above the dock");

  await page.setViewportSize({ width: 568, height: 320 });
  await open("overview");
  await page.locator("#tabbar-more").press("Enter");
  await page.locator("#tab-swap:focus").waitFor();
  for (const key of ["Shift+Tab", "Shift+Tab", "Escape", "Enter"]) {
    await page.keyboard.press(key);
    await settleOverview(page);
  }
  await hitCenter(page.locator("#tab-swap:focus"), "More reveals the first item on reopen");
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 320, height: 375 });
  await open("earn");
  const vaults = page.getByRole("tablist", { name: "Yield vaults" }).getByRole("tab");
  await vaults.first().press("End");
  await vaults.last().and(page.locator(":focus")).waitFor();
  await settleOverview(page);
  const last = await page.evaluate(focusFacts);
  assert.ok(last.pass, JSON.stringify(last));
}

async function shortOverlays() {
  await page.setViewportSize({ width: 667, height: 320 });
  await open("swap");
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  for (const selector of [".swap-details-open", ".swap-asset-button"]) {
    await page.locator(selector).first().click();
    const modal = page.locator(".swap-modal[open]");
    await modal.waitFor();
    await hitCenter(modal.locator(":focus"), "Swap opens with visible focus after page scroll");
    const bounds = await modal.boundingBox();
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 320, "Swap stays in the viewport");
    assert.ok(await modal.evaluate(node => {
      node.scrollTop = node.scrollHeight;
      return getComputedStyle(node).backgroundColor === "rgb(255, 255, 255)";
    }), "Swap disclosures keep an opaque light surface through the last line");
    await page.keyboard.press("Escape");
  }

  await page.setViewportSize({ width: 320, height: 256 });
  await open("overview");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await page.locator("#tabbar-more").press("Enter");
  await hitCenter(page.locator("#tab-swap:focus"), "More reveals the enlarged Swap row");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 320, height: 432 });
  await searchSend();
  await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
  await page.setViewportSize({ width: 320, height: 256 });
  await searchSend();
  await slippage();
}

async function searchSend() {
  await page.locator(".wallet-cmdk-trigger:visible").first().click();
  for (const category of await page.locator(".command-menu-tab").all()) {
    await page.keyboard.press("Tab");
    assert.ok(await category.evaluate(node => {
      const strip = node.parentElement.getBoundingClientRect();
      const row = node.getBoundingClientRect();
      return node === document.activeElement && row.left >= strip.left - 1 && row.right <= strip.right + 1;
    }), "Search keeps the entire focused filter in view");
  }
  await page.locator(".command-menu-input").fill("Send");
  await hitCenter(page.locator(".command-menu-option[aria-selected=true]"), "Search shows the selection");
  await page.keyboard.press("Escape");
}

async function slippage() {
  await open("swap");
  await page.locator(".swap-settings summary").press("Enter");
  const panel = page.locator(".swap-settings-panel");
  await panel.waitFor();
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    await settleOverview(page);
    if (!await panel.isVisible()) break;
    const choice = panel.locator(":focus");
    await hitCenter(choice, "Slippage leaves its focused choice reachable");
    const field = await choice.boundingBox(), bounds = await panel.boundingBox();
    assert.ok(field.y >= bounds.y && field.y + field.height <= bounds.y + bounds.height,
      "Slippage shows the entire focused choice");
  }
  assert.ok(!await panel.isVisible(), "Tab dismisses Slippage when focus leaves");
}

async function searchPlaces() {
  for (const [term, target] of [["Recovery", "recovery-files"], ["Security", "recovery"],
    ["Settings", "settings"], ["Send", "send"]]) {
    await open("overview");
    await page.locator(".wallet-cmdk-trigger:visible").first().click();
    const search = page.locator(".command-menu-input");
    await search.fill(term);
    assert.ok(await page.locator(".command-menu-option[aria-selected=true]").isVisible(), term);
    await search.press("Enter");
    await page.locator("#panel-" + target).waitFor();
  }
}

async function moreSheet() {
  const more = page.locator("#tabbar-more");
  await more.focus();
  await page.keyboard.press("Enter");
  await page.locator("#tab-swap:focus").waitFor();
  const sheet = page.locator(".side.menu-open .side-sheet");
  assert.ok(await sheet.evaluate(node => node.querySelector("#side-nav").getBoundingClientRect()
    .bottom <= node.querySelector(".side-foot").getBoundingClientRect().top + 1));
  for (const key of ["Tab", "Shift+Tab"]) {
    if (key === "Shift+Tab") await page.keyboard.press(key);
    let count = 0;
    for (; count < 55; count++) {
      await settleOverview(page);
      if (await more.evaluate(node => node === document.activeElement)) break;
      const test = await sheet.evaluate(node => {
        const item = document.activeElement, box = item.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return node.contains(item) && item.contains(hit);
      });
      assert.ok(test, key + " More item " + count);
      await page.keyboard.press(key);
    }
    assert.ok(count >= 5 && count < 55, "More keyboard loop");
  }
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  assert.ok(await more.evaluate(node => node === document.activeElement));
}

async function enlargedDevice() {
  const panel = page.locator(".security-dashboard");
  const scenario = panel.locator("[data-device-loss-scenario]");
  await scenario.locator("summary").click();
  const device = scenario.locator("label").first();
  const box = await device.boundingBox();
  assert.ok(box.height >= 48, "The device label provides the full touch target");
  await device.click({ position: { x: 8, y: 4 } });
  assert.ok(await device.locator("input").isChecked(), "Tapping label padding selects the device");
  await device.click();
  await scenario.locator("summary").click();
  await panel.evaluate(root => {
    root.querySelector(".security-signer-name strong").textContent = "W".repeat(40);
    const sizes = [root, ...root.querySelectorAll("*")].map(node => {
      const style = getComputedStyle(node);
      return [node, parseFloat(style.fontSize), parseFloat(style.lineHeight)];
    });
    for (const [node, font, line] of sizes) {
      node.style.fontSize = font * 2 + "px";
      if (Number.isFinite(line)) node.style.lineHeight = line * 2 + "px";
    }
  });
  await panel.locator(".security-primary").focus();
  for (const key of ["Tab", "Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    await settleOverview(page);
    const fact = await page.evaluate(focusFacts);
    assert.ok(fact.pass, JSON.stringify(fact));
  }
  assert.equal(await panel.locator(".security-signer summary:focus").count(), 1);
  await page.keyboard.press("Enter");
  await panel.locator(".security-signer-body:visible").first().waitFor();
  assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
}

async function recoveryChecks() {
  const missing = await page.evaluate(async () => {
    const { securityDashboard } = await import("/app-security-dashboard.js");
    const device = { id: 1, local: true, joined: true, zec: { has: true, restored: true } };
    const peer = { id: 2, joined: true, zec: { reported: true, checked: true } };
    const facts = { n: 2, signers: [device, peer], solScope: "stopped", formed: true,
      zecReady: true, passkeyRecord: true };
    const panel = securityDashboard(facts, {}, { lost: "Unknown threshold" });
    const available = securityDashboard({ ...facts, t: 2 }, { checkProtection: () => false }, {});
    available.querySelector('[data-key="security-protection-check"]').click();
    const scenario = available.querySelector("[data-device-loss-scenario]");
    const input = scenario.querySelector('input[value="2"]');
    input.checked = true;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return { paused: panel.textContent.includes("Device-loss estimate paused"),
      invalid: /undefined|Unknown threshold|could meet the approval rule/.test(panel.textContent),
      next: panel.querySelector(".security-primary").textContent,
      status: scenario.textContent, details: available.textContent };
  });
  assert.ok(missing.paused && !missing.invalid);
  assert.equal(missing.next, "Review signing devices");
  assert.match(missing.status, /0 files checked here · 1 backup/);
  assert.match(missing.details, /Share restored in this browser/);
  assert.match(missing.details, /ZEC · Zcash address checks complete.*SOL and USDC · Setup stopped/s);
  assert.match(missing.details, /has a passkey record.*Could not confirm local protection/s);
  const notes = await page.evaluate(async () => {
    const { securityDashboard } = await import("/app-security-dashboard.js");
    const facts = { n: 1, t: 1, signers: [], rosterKnown: false, rosterIssue: "failed",
      solScope: "none", formed: true };
    return [{}, { passkeyConfirmed: false }, { passkeyConfirmed: true }].map(state => {
      const panel = securityDashboard({ ...facts, ...state }, {}, { lost: "Unavailable" });
      return [panel.querySelector(".security-passkey-note").textContent,
        panel.textContent.includes("Status unavailable"),
        /Security health|Devices verified/.test(panel.textContent)];
    });
  });
  const unconfirmed = ["Passkey protection not confirmed in this browser", true, false];
  assert.deepEqual(notes, [unconfirmed, unconfirmed,
    ["Passkey protection confirmed in this browser", true, false]]);
  const interval = page.getByRole("combobox", { name: "Backup check interval" });
  await interval.selectOption("30d");
  assert.match(await page.locator("#check-plan").innerText(), /Saved.*No notifications/);
  await interval.evaluate(select => {
    const save = Storage.prototype.setItem;
    try {
      Storage.prototype.setItem = () => { throw new Error("Storage unavailable"); };
      select.value = "off";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    } finally { Storage.prototype.setItem = save; }
  });
  assert.equal(await interval.inputValue(), "30d");
  assert.match(await page.locator("#check-plan").innerText(), /Could not save.*Off.*Every 30 days/);
  const unavailable = await page.evaluate(async () => {
    const { securityDashboard } = await import("/app-security-dashboard.js");
    const read = Storage.prototype.getItem;
    try {
      Storage.prototype.getItem = () => { throw new Error("Cannot read"); };
      const panel = securityDashboard({ n: 1, t: 1, signers: [], rosterKnown: false,
        solScope: "none", formed: true }, {}, { lost: "Unavailable" });
      return [panel.querySelector("#check-plan").textContent,
        panel.querySelector(".security-reminder-select").disabled];
    } finally { Storage.prototype.getItem = read; }
  });
  assert.match(unavailable[0], /interval unavailable/);
  assert.ok(unavailable[1]);
  const trigger = page.locator(".wallet-cmdk-trigger:visible").first();
  await trigger.focus();
  await page.keyboard.press("Enter");
  await page.locator(".command-menu-input:focus").waitFor();
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.locator(".command-menu-tab:last-child:focus").count(), 1);
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(".command-menu-input:focus").count(), 1);
  const categories = page.locator(".command-menu-tab");
  for (const filter of await categories.all()) {
    await page.keyboard.press("Tab");
    assert.ok(await filter.evaluate(node => node === document.activeElement
      && node.clientWidth >= 32 && node.clientHeight >= 36));
  }
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(".command-menu-input:focus").count(), 1);
  await page.keyboard.press("Escape");
  await page.locator(".command-menu").waitFor({ state: "hidden" });
  assert.ok(await trigger.evaluate(node => node === document.activeElement));
}

async function navigationUpdates(width) {
  await page.evaluate(async () => {
    (await import("/app-engine.js")).setZ({ normalizeAddress: a => a });
    const { ui } = await import("/app-state.js");
    Object.assign(ui, { tab: "overview", menu: false, settingsNavOpen: false });
    (await import("/app-loop.js")).draw();
  });
  await settleOverview(page);
  const nav = width === 320 ? "#tabbar-" : "#tab-";
  const header = await page.locator(".wallet-context-header").elementHandle();
  const home = await page.locator(nav + "overview").elementHandle();
  await page.locator(nav + "activity").press("Enter");
  await page.locator("#panel-activity").waitFor();
  assert.ok(await home.evaluate(node => node.isConnected && !node.hasAttribute("aria-current")));
  assert.ok(await header.evaluate(node => node.isConnected), "keep the unchanged wallet context");
  await page.locator(nav + "overview").click();
  const receive = page.locator('[data-key="overview-receive"]');
  await receive.waitFor();
  assert.ok(await home.evaluate(node => node.isConnected && node.getAttribute("aria-current") === "page"));
  // Interrupt a transition without waiting for any marker animation.
  await page.evaluate(async prefix => {
    document.querySelector(prefix + "activity").click();
    await Promise.resolve();
    document.querySelector(prefix + "overview").click();
  }, nav);
  await settleOverview(page);
  assert.equal(await page.locator("#panel-overview:focus").count(), 1);
  for (const root of ["#side-nav", "#tab-bar"]) {
    const current = page.locator(root + ' [aria-current="page"]');
    assert.equal(await current.count(), 1);
    assert.match(await current.getAttribute("id"), /-overview$/);
  }
  // An IME composition must keep its DOM until the final input.
  assert.ok(await page.evaluate(async prefix => {
    const panel = document.querySelector("#panel-overview");
    document.dispatchEvent(new Event("compositionstart"));
    document.querySelector(prefix + "activity").click();
    await Promise.resolve();
    const held = panel.isConnected;
    document.dispatchEvent(new Event("compositionend"));
    return held;
  }, nav));
  await page.locator("#panel-activity:focus").waitFor();
  await page.locator(nav + "overview").press("Enter");
  await receive.waitFor();
  const previous = await receive.elementHandle();
  await receive.press("Enter");
  await page.locator(".receive-unified").waitFor();
  assert.ok(await previous.evaluate(node => node.isConnected && !!node.closest("[inert]")));
  await page.keyboard.press("Escape");
  await page.locator(".receive-unified").waitFor({ state: "detached" });
  assert.ok(await receive.evaluate(node => node === document.activeElement && !node.closest("[inert]")));

  // A second redraw in the same turn must invalidate the retained background.
  const old = await receive.elementHandle();
  await page.evaluate(async () => {
    const loop = await import("/app-loop.js");
    const sol = await import("/app-sol.js");
    document.querySelector('[data-key="overview-receive"]').click();
    sol.overviewFixtureSol("synced", [], [{ id: "example-proposal", title: "Example proposal" }]);
    loop.render();
  });
  await page.locator(".receive-unified").waitFor();
  assert.ok(await old.evaluate(node => !node.isConnected));
  for (const destination of ["#tab-activity", "#tabbar-approvals"]) {
    assert.match(await page.locator(destination).getAttribute("aria-label"), /1 waiting/);
  }
  await page.keyboard.press("Escape");
  await page.locator(".receive-unified").waitFor({ state: "detached" });
  assert.ok(await receive.evaluate(node => node === document.activeElement && !node.closest("[inert]")));
  await page.evaluate(async () => {
    (await import("/app-sol.js")).overviewFixtureSol();
    (await import("/app-loop.js")).draw();
  });
  await settleOverview(page);
  for (const destination of ["#tab-activity", "#tabbar-approvals"]) {
    assert.doesNotMatch(await page.locator(destination).getAttribute("aria-label") || "", /waiting/);
  }
}

async function changeWallet() {
  const prior = await page.locator("#tab-overview").elementHandle();
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const next = state.groups[1];
    signPins["version:" + next.id] = "3";
    signPins["confirmednet:" + next.id] = "testnet";
    Object.assign(state, { g: next, gid: next.id });
    Object.assign(ui, { tab: "overview", settingsNavOpen: false });
    (await import("/app-loop.js")).draw();
  });
  await settleOverview(page);
  assert.ok(await prior.evaluate(node => !node.isConnected));
  assert.match(await page.locator(".wallet-context-header").innerText(), /Travel wallet/);
  await page.evaluate(async () => {
    window.zigsPrivateSession = true;
    (await import("/app-loop.js")).draw();
  });
  assert.equal(await page.locator("#tab-earn, #tab-portfolio, #tabbar-more").count(), 0);
}


try {
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  await landscapeNavigation();
  await shortOverlays();
  for (const [width, height] of [[320, 568], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; },
      width === 320 ? "light" : "dark");
    await navigationUpdates(width);
    await searchPlaces();
    let controls = 0;
    for (const tab of tabs) {
      await open(tab);
      if (width === 320 && tab === "overview") {
        await moreSheet();
        await open(tab);
      }
      const count = await sweep(tab, false);
      if (tab !== "connected-sites") assert.ok(count > 0, tab);
      assert.equal(await sweep(tab, true), count, tab);
      controls += count;
      if (tab === "recovery") {
        await recoveryChecks();
        if (width === 320) await enlargedDevice();
      }
    }
    console.log(JSON.stringify({ width, panels: tabs.length, controls }));
  }
  await changeWallet();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
