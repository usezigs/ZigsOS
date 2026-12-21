// Real sidebar, synthetic wallet facts, no wallet boot, exports or payment execution.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { overviewFixture, settleOverview } from "../harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const { chromium } = createRequire(new URL("../../web/package.json",
   import.meta.url))("playwright");
const out = resolve(process.env.ZIGS_SIDEBAR_OUTPUT || "/private/tmp/zigs-nextlevel-sidebar");
mkdirSync(out, { recursive: true });
const checks = [], errors = [];
const check = (pass, name) => { checks.push({ pass: !!pass, name }); assert.ok(pass, name); };
const browser = await chromium.launch({ headless: true,
  executablePath: process.env.CHROME_EXECUTABLE ||
     "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion:
   "reduce" });
const page = await context.newPage(); page.setDefaultTimeout(10000);
page.on("pageerror", (error) => errors.push(error.stack));
const shot = (name) => page.screenshot({ path: resolve(out, name + ".png") });
const nav = () => page.locator("#side-nav");
const walletRoutes = ["overview", "portfolio", "earn", "send", "requests", "swap", "approvals",
  "activity", "feature-spend", "recipients", "chats", "recovery", "recovery-files",
    "settings", "feature-plans"];

async function matrix() {
  for (const width of [1440, 1024, 390, 320]) for (const theme of ["dark", "light"]) {
    await matrixFrame(width, theme);
  }
}

async function matrixFrame(width, theme) {
    await page.setViewportSize({ width, height: width < 761 ? 844 : 1000 });
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; scrollTo(0,
       0); }, theme);
    await settleOverview(page);
    if (width < 761 && !await nav().isVisible()) await page.locator("#tabbar-more").click();
    await page.waitForFunction(() => document.querySelector("#side-nav")?.checkVisibility());
    const facts = await nav().evaluate((node, routes) => ({
      fits: node.scrollWidth <= node.clientWidth + 1,
      items: routes.every((id) => {
        // Compact navigation moves four primary routes from More to the bottom bar.
        const tab = document.querySelector("#tabbar-" + id);
        const item = tab?.checkVisibility() ? tab : node.querySelector("#tab-" + id);
        const label = item?.querySelector(".side-name, .tab-label");
        return label && label.clientWidth > 0 && label.scrollWidth <= label.clientWidth + 1
          && item.querySelectorAll("[data-sidebar-icon]").length === 1;
      }),
    }), walletRoutes);
    check(facts.fits && facts.items,
      `${width}px ${theme}: all wallet sidebar icons and labels fit`);
    await shot(`sidebar-${width}-${theme}`);
    if (width === 1440) await page.locator(".side").screenshot({ path: resolve(out,
       `sidebar-detail-${theme}.png`) });
    if (width < 761) { await page.keyboard.press("Escape"); await nav().waitFor({ state:
       "hidden" }); }
}

async function checkSidebarMotionBasics(glyphsStill, markerAligned) {
    for (const id of walletRoutes) {
      const control = page.locator("#tab-" + id);
      await page.mouse.move(500, 800); await control.hover();
      check(await glyphsStill(control), `${id}: pointer hover keeps the original glyph still`);
      // Re-rendering the rail may replace the focused button after a mobile resize.
      await control.focus();
      await page.keyboard.press("ArrowRight");
      await control.and(page.locator(":focus-visible")).waitFor();
      check(await glyphsStill(control) && await control.evaluate(node => {
        const style = getComputedStyle(node);
        return node.matches(":focus-visible") && style.outlineStyle !== "none"
          && Number.parseFloat(style.outlineWidth) >= 2;
      }), `${id}: keyboard focus has a visible static ring without icon choreography`);
    }
    check(await page.evaluate(() => globalThis.__sidebarGlyphCalls === 0),
      "No glyph animation is started and merely allowed to finish before the hover/focus " +
        "assertions");
    await page.evaluate(async () => {
      document.getElementById("side-nav").scrollTop = 0;
      document.querySelectorAll(".side-section-items").forEach(node => { node.scrollTop = 0; });
      (await import("/app-loop.js")).draw();
      globalThis.__sidebarRailAnimation = null;
      globalThis.__sidebarPauseRail = true;
    });
  await page.locator("#tab-activity").click();
  await page.waitForFunction(() => document.getElementById("tab-activity")?.getAttribute(
    "aria-current") === "page");
  check(await page.evaluate(() => {
    const effect = globalThis.__sidebarRailAnimation, frames = effect?.effect.getKeyframes();
    if (!frames || frames[0].transform === frames.at(-1).transform) return false;
    return effect.effect.getComputedTiming().duration === 160
      && document.getElementById("tab-activity").getAttribute("aria-current") === "page";
  }), "Selection changes immediately while its independent rail uses the shared 160ms role");
  await page.evaluate(async () => (await import("/app-loop.js")).draw());
  check(await page.locator(".sidebar-active-marker").evaluate((node) => node.getAnimations(
    ).length === 0)
    && await page.evaluate(() => globalThis.__sidebarRailAnimation.playState === "idle"),
       ("An ordinary redraw cancels the previous rail and settles selection " +
  "without replaying it"));
  check(await markerAligned(), "The settled indicator remains aligned with the selected row");
}

async function checkSidebarPreferences(glyphsStill, markerAligned) {
  const preferenceFixture = await page.evaluate(async () => {
    // Actual app redraws intentionally settle replaced markers. Use the production owner on
    // persistent synthetic nodes to isolate preference cancellation from unrelated redraws.
    const { installSidebarMotion } = await import("/openglass/sidebar-motion.js");
    const root = document.createElement("div"), nav = document.createElement("nav");
    root.style.cssText = "position:fixed;left:500px;top:100px;width:200px;z-index:200";
    nav.id = "side-nav"; nav.style.cssText = "position:relative;width:200px;height:120px";
    const buttons = ["first", "second"].map(name => {
      const button = document.createElement("button");
      button.type = "button"; button.textContent = "Synthetic " + name;
      button.dataset.sidebarNav = name;
      button.style.cssText = "display:block;width:200px;height:48px";
      nav.append(button); return button;
    });
    const marker = document.createElement("span");
    marker.className = "sidebar-active-marker"; marker.setAttribute("aria-hidden", "true");
    nav.append(marker); root.append(nav); document.body.append(root);
    const sync = installSidebarMotion(root, globalThis.zigsGlass.animate);
    const activate = index => {
      buttons.forEach((button, at) => {
        button.classList.toggle("active", at === index);
        if (at === index) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      });
      sync();
    };
    globalThis.__sidebarPreferenceFixture = { root, sync, activate };
    activate(0); activate(1);
    const effect = globalThis.__sidebarRailAnimation;
    effect.pause(); effect.currentTime = 0;
    return { paused: effect.playState === "paused",
      duration: effect.effect.getComputedTiming().duration };
  });
  check(preferenceFixture.paused && preferenceFixture.duration === 160,
    "The production sidebar owner has a held real 160ms effect before the preference change");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => globalThis.__sidebarRailAnimation?.playState === "idle");
  check(await markerAligned(true),
    "Live reduced motion cancels the in-flight rail at its correct final selection");
  const reducedCalls = await page.evaluate(() => globalThis.__sidebarRailCalls);
  await page.evaluate(() => globalThis.__sidebarPreferenceFixture.activate(0));
  check(await markerAligned(true) && await page.evaluate(calls => globalThis.__sidebarRailCalls ===
    calls,
    reducedCalls), "Reduced motion preserves navigation and exact selection without creating " +
      "marker playback");
  await page.locator("#tab-overview").click();
  await page.waitForFunction(() => document.getElementById("tab-overview")?.getAttribute(
    "aria-current") === "page");
  check(await markerAligned(),
    "The real application also settles selection immediately with reduced motion");
  check(await glyphsStill(page.locator("#tab-activity")),
    "Reduced motion retains the same static glyphs");
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "no-preference" });
  const forcedCalls = await page.evaluate(() => globalThis.__sidebarRailCalls);
  await page.evaluate(() => globalThis.__sidebarPreferenceFixture.activate(1));
  check(await page.evaluate(calls => {
    const nav = globalThis.__sidebarPreferenceFixture.root.querySelector("#side-nav");
    return globalThis.__sidebarRailCalls === calls
      && nav.querySelector('[aria-current="page"]')?.dataset.sidebarNav === "second"
      && getComputedStyle(nav.querySelector(".sidebar-active-marker")).display === "none";
  }, forcedCalls), "Forced colors keep semantic selection while hiding the decorative rail " +
    "without playback");
  await page.evaluate(() => {
    globalThis.__sidebarPreferenceFixture.sync.destroy(); globalThis.__sidebarPreferenceFixture
      .root.remove();
  });
  await page.locator("#tab-activity").click();
  await page.waitForFunction(() => document.getElementById("tab-activity")?.getAttribute(
    "aria-current") === "page");
  check(await page.locator("#tab-activity").getAttribute("aria-current") === "page"
    && await page.locator(".sidebar-active-marker").evaluate(node => getComputedStyle(node)
      .display === "none"),
  "The real application keeps its current section when forced colors replace the decorative rail");
  await page.mouse.move(500, 800); await page.locator("#tab-settings").hover();
  check(await page.locator("#tab-settings .ribbon-icon svg").evaluate((
    node) => node.getAnimations().length === 0), "Forced colors settle decorative motion");
  for (const selector of ["#side-nav [data-sidebar-nav].active", ".wallet-picker-trigger"]) {
    check(await page.locator(selector).evaluate((row) => {
      const label = row.querySelector(".side-name, .wallet-picker-name");
      const text = getComputedStyle(label), surface =
         getComputedStyle(row);
      const rgb = (value) => value.match(/[\d.]+/g).map(Number);
      const foreground = rgb(text.color), own = rgb(text.backgroundColor), background =
         own[3] === 0 ? rgb(surface.backgroundColor) : own;
      const luminance = (values) => values.slice(0, 3).map((value) => {
        const channel = value / 255; return channel <= .04045 ? channel / 12.92 :
           ((channel + .055) / 1.055) ** 2.4;
      }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      const a = luminance(foreground), b = luminance(background);
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5;
    }), ("Forced colors keep the selected " +
  String(selector.includes("wallet") ? "wallet" : "section") +
  " label readable"));
  }
  await shot("sidebar-forced-colors");
  await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" });
}

async function motion() {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ reducedMotion: "no-preference" }); await settleOverview(page);
  await page.evaluate(async () => {
    globalThis.__sidebarNativeAnimate = Element.prototype.animate;
    globalThis.__sidebarRailAnimation = null;
    globalThis.__sidebarGlyphCalls = 0;
    globalThis.__sidebarRailCalls = 0;
    globalThis.__sidebarPauseRail = false;
    Element.prototype.animate = function(...args) {
      const effect = globalThis.__sidebarNativeAnimate.apply(this, args);
      if (this.matches(".sidebar-glyph-trace,.sidebar-glyph-detail")) globalThis
        .__sidebarGlyphCalls++;
      if (this.matches(".sidebar-active-marker")) {
        globalThis.__sidebarRailCalls++;
        globalThis.__sidebarRailAnimation = effect;
        if (globalThis.__sidebarPauseRail) { effect.pause(); effect.currentTime = 0; }
      }
      return effect;
    };
  });
  const glyphsStill = control => control.evaluate(node => {
    const glyphs = [...node.querySelectorAll(
      ".sidebar-glyph-trace,.sidebar-glyph-detail,.ribbon-icon svg")];
    return glyphs.length > 0 && glyphs.every(glyph => glyph.getAnimations().length === 0
      && getComputedStyle(glyph).transform === "none");
  });
  const markerAligned = (fixture = false) => page.evaluate((fixture) => {
    const nav = fixture ? globalThis.__sidebarPreferenceFixture.root.querySelector("#side-nav")
      : document.getElementById("side-nav");
    const active = nav.querySelector("[data-sidebar-nav].active");
    const marker = nav.querySelector(".sidebar-active-marker");
    if (!active || !marker || marker.hidden || marker.getAnimations().length) return false;
    const a = active.getBoundingClientRect(), m = marker.getBoundingClientRect();
    return m.top >= a.top && m.bottom <= a.bottom
      && Math.abs((m.top + m.bottom) / 2 - (a.top + a.bottom) / 2) < 1;
  }, fixture);
  try {
    await checkSidebarMotionBasics(glyphsStill, markerAligned);
    await checkSidebarPreferences(glyphsStill, markerAligned);
  } finally {
    await page.evaluate(() => {
      globalThis.__sidebarPreferenceFixture?.sync.destroy(); globalThis
        .__sidebarPreferenceFixture?.root.remove();
      Element.prototype.animate = globalThis.__sidebarNativeAnimate;
    });
  }
}

async function keyboardAndMobile() {
  await page.locator("#tab-settings").focus(); await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.getElementById("tab-settings")?.getAttribute(
    "aria-current") === "page");
  check(await page.locator("#panel-settings").evaluate((node) => node === document.activeElement),
     "Keyboard navigation keeps the existing page-focus behavior");
  await page.setViewportSize({ width: 320, height: 844 }); await settleOverview(page);
  await page.locator("#tabbar-more").click(); await nav().waitFor({ state: "visible" });
  check(await page.locator(".main").getAttribute("inert") !== null,
     "The phone menu keeps the page inert");
  await page.locator("#tab-earn").focus(); await page.keyboard.press("Escape");
  await nav().waitFor({ state: "hidden" });
  check(await page.locator("#tabbar-more").evaluate((node) => node === document.activeElement),
     "Escape returns focus to the phone Menu button");
  await page.locator("#tabbar-more").click(); await nav().waitFor({ state: "visible" });
  // The phone sheet continues past the navigation list into the browser controls.
  const sheet = page.locator(".side.menu-open .side-sheet");
  const last = nav().locator(":is(button:enabled,a[href]):visible").last();
  await last.focus();
  for (let i = 0; i < 30; i++) {
    check(await sheet.evaluate(node => node.contains(document.activeElement)),
      "Focus stays within the sheet on the way to More");
    await page.keyboard.press("Tab");
    if (await page.locator("#tabbar-more:focus").count()) break;
  }
  check(await page.locator("#tabbar-more").evaluate((node) => node === document.activeElement),
     "Tab remains inside the open phone menu");
  await page.locator("#tab-portfolio").click(); await nav().waitFor({ state: "hidden" });
  check(await page.locator("#tabbar-more").getAttribute("aria-expanded") === "false",
     "Choosing a section closes the phone menu");
  for (const state of ["busy", "bad", "ok"]) {
    await page.evaluate((state) => { document.getElementById("engine-dot").className =
       "dot " + state; }, state);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
       `Phone header fits while browser status is ${state}`);
  }
}

async function verifyPersonalCardsPanel(width, panel) {
    check(await panel.evaluate(node => node === document.activeElement),
      width + "px Cards navigation focuses its page");
    check(await page.title() === "Spend · Zigs"
      && await nav().locator("#tab-feature-spend").getAttribute("aria-current") === "page",
    width + "px Cards has the correct title and selected navigation");
    await panel.locator('[data-key="spend-cards"]').press("Enter");
    await panel.getByRole("heading", { name: "Cards are not available yet" }).waitFor();
    check(await panel.getByRole("heading", { name: "Cards are not available yet" }).isVisible()
      && (await panel.innerText()).includes(
        "Card account setup, funding and card issuance are not available")
      && await panel.getByRole("note").locator("button").count() === 0
      && await panel.getByRole("button", { name: /^Cards/, pressed: true }).count() === 1,
    width + "px Cards accurately discloses availability without transaction controls");
    if (width < 761) check(!await nav().isVisible(), "Cards navigation closes the phone menu");
}

async function personalCardsNavigation() {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(async () => {
      const { ui } = await import("/app-state.js");
      ui.tab = "overview"; ui.menu = false;
      (await import("/app-loop.js")).draw();
    });
    await settleOverview(page);
    await page.waitForTimeout(150);
    if (width < 761 && !await nav().isVisible()) await page.locator("#tabbar-more").click();
    const entry = nav().locator("#tab-feature-spend");
    if (width < 761) await entry.click();
    else { await entry.focus(); await entry.press("Enter"); }
    const panel = page.locator("#panel-feature-spend");
    await panel.waitFor();
    await page.waitForFunction(() => document.activeElement?.id === "panel-feature-spend");
    await verifyPersonalCardsPanel(width, panel);
  }
  await page.evaluate(async () => {
    const shell = await import("/app-shell.js");
    const privateSession = globalThis.zigsPrivateSession;
    const torWallet = globalThis.zigsTorWallet;
    globalThis.zigsPrivateSession = { solana: false };
    shell.renderSide();
    globalThis.__cardsPrivateVisible = !!document.querySelector("#tab-feature-spend");
    globalThis.zigsPrivateSession = null;
    globalThis.zigsTorWallet = { network: "mainnet" };
    shell.renderSide();
    globalThis.__cardsSetupVisible = !!document.querySelector("#tab-feature-spend");
    globalThis.zigsPrivateSession = privateSession;
    globalThis.zigsTorWallet = torWallet;
    shell.renderSide();
  });
  check(await page.evaluate(() => !globalThis.__cardsPrivateVisible &&
    !globalThis.__cardsSetupVisible),
    "Cards remains excluded from private session and restricted setup navigation");
}

async function walletSelectionFocus() {
  const menu = page.locator("#tabbar-more");
  const trigger = page.getByRole("button", { name: "Switch wallet", exact: true });
  const active = (locator) => locator.evaluate((node) => node === document.activeElement);
  const title = () => page.locator('[data-key="wallet-entry-title"]');
  const travelTitle = title().and(page.getByRole("heading", { name: "Travel wallet",
    exact: true }));
  const pick = async (name) => {
    await trigger.press("Enter");
    await page.getByRole("menuitemradio").filter({ hasText: name }).press("Enter");
  };
  const startAtSecurity = () => page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    const { setDb } = await import("/app-groups.js");
    const [current, other] = state.groups;
    const displayWallet = { address: "utest1" + "q".repeat(180), birthday: 4528000,
      network: "testnet" };
    const docs = new Map();
    setDb({ doc: (path) => ({ onSnapshot: (callback) => {
      docs.set(path, callback); return () => docs.delete(path);
    } }), collection: () => ({ onSnapshot: () => () => {} }) });
    globalThis.sidebarWalletFixture = {
      group: () => docs.get("groups/" + other.id)({ id: other.id, exists: true,
        data: () => ({ ...other, version: 2 }) }),
      wallet: () => docs.get("groups/" + other.id + "/meta/wallet")({ exists: true,
        data: () => displayWallet }),
    };
    Object.assign(state, { g: current, gid: current.id, wallet: displayWallet });
    ui.tab = "recovery";
    (await import("/app-loop.js")).draw();
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await startAtSecurity();
    await pick("Everyday wallet");
    check(await active(trigger) && await page.locator("#panel-recovery").isVisible(),
      width + "px: selecting the current wallet returns focus and preserves the page");
  }
  await startAtSecurity();
  await pick("Travel wallet");
  await page.locator(".launch-card h1").waitFor();
  check(await active(title()),
    "Switching wallets on mobile focuses the loading heading immediately");
  await page.evaluate(() => globalThis.sidebarWalletFixture.group());
  await page.locator(".guided-setup").waitFor();
  check(await active(travelTitle),
    "The intermediate setup view keeps focus in the selected wallet as its group loads");
  await page.evaluate(() => globalThis.sidebarWalletFixture.wallet());
  await page.locator("#panel-overview").waitFor();
  check(await active(travelTitle),
    "The new Overview retains the wallet heading focus when its wallet data arrives");

  await startAtSecurity();
  await pick("Travel wallet");
  await page.locator(".launch-card h1").waitFor();
  await menu.focus();
  await page.evaluate(() => {
    globalThis.sidebarWalletFixture.group();
    globalThis.sidebarWalletFixture.wallet();
  });
  await page.locator("#panel-overview").waitFor();
  check(await active(menu), "A wallet switch respects focus the user moves during loading");
}

try {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async () => {
    Object.assign(document.documentElement.dataset, { theme: "dark", walletPlans: "1" });
    (await import("/app-loop.js")).draw();
  });
  await settleOverview(page);
  await page.getByRole("button", { name: "Show Security and Recovery" }).click();
  await nav().locator("#tab-recovery-files").waitFor();
  if (process.env.ZIGS_SIDEBAR_BASELINE === "1") {
    await shot("sidebar-before"); await page.locator(".side").screenshot({ path: resolve(out,
       "sidebar-detail-before.png") });
    console.log("Sidebar baseline saved: " + out);
  } else {
    await matrix(); await motion(); await keyboardAndMobile(); await personalCardsNavigation(
      ); await walletSelectionFocus();
    check(errors.length === 0, "No browser runtime errors");
    writeFileSync(resolve(out, "validation.json"), JSON.stringify({ checks, errors }, null, 2));
    console.log(`${checks.length} sidebar checks passed. Screenshots: ${out}`);
  }
} catch (error) {
  await shot("failure"); writeFileSync(resolve(out, "validation.json"), JSON.stringify({ checks,
     errors, failure: String(error) }, null, 2));
  throw error;
} finally { await browser.close(); }
