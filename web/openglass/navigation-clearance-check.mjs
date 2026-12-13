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
  await page.locator("#tab-portfolio:focus").waitFor();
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
  assert.match(await page.locator("#check-plan").innerText(), /Could not save/);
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

try {
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  for (const [width, height] of [[320, 568], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; },
      width === 320 ? "light" : "dark");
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
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
