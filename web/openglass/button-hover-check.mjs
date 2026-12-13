// Real pointer input and measured rendering on isolated presentation fixtures. No submissions.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = resolve(process.env.OPENGLASS_AUDIT_OUTPUT || "/tmp/zigs-glass-audit/flows");
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_EXECUTABLE
  || (existsSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined) });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "no-preference" });
const page = await context.newPage(); page.setDefaultTimeout(5000);
page.setDefaultNavigationTimeout(30000);
const checks = [], errors = [];
let passed = false, performanceResult = null;
page.on("pageerror", error => errors.push(error.message));
const check = (condition, label) => { assert.ok(condition, label); checks.push(label); };
const ticks = count => page.evaluate(async count => {
  for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame);
}, count);
async function hover(target, x = .8, y = .3) {
  await target.scrollIntoViewIfNeeded();
  // Scroll invalidates cached geometry; let that event settle before pointer entry.
  await ticks(2);
  const box = await target.boundingBox();
  await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
  await target.locator(":scope > .button-hover-light").waitFor();
  return box;
}
try {
  // Measure pointer work against one chain snapshot. A background refresh
  // would replace the measured node independently of the cursor path.
  await overviewFixture(context, page, { staticChain: true });
  await settleOverview(page);
  check(await page.locator(".button-hover-light").count() === 0, "Idle buttons allocate no cursor layers");
  // Exercise the actual dashboard button without activating the wallet operation.
  const button = page.locator(".overview-actions [data-button-featured]");
  check(await button.count() === 1, "Overview has one featured action");
  const before = await hover(button, .2, .3); await ticks(24);
  const start = await button.evaluate(node => ({
    x: Number.parseFloat(node.style.getPropertyValue("--button-hover-x")),
    color: getComputedStyle(node).color, font: getComputedStyle(node).font,
    fill: getComputedStyle(node).backgroundImage, text: node.textContent,
  }));
  // Observe the first changed position in the browser. Under load a second
  // Playwright round trip can arrive after the entire spring has settled.
  await button.evaluate(node => {
    const position = () => Number.parseFloat(node.style.getPropertyValue("--button-hover-x"));
    const origin = position();
    const observer = new MutationObserver(() => {
      const current = position();
      if (current === origin) return;
      observer.disconnect();
      node.__firstHoverStep = current;
    });
    observer.observe(node, { attributes: true, attributeFilter: ["style"] });
  });
  await page.mouse.move(before.x + before.width * .8, before.y + before.height * .7);
  const handle = await button.elementHandle();
  await page.waitForFunction(node => Number.isFinite(node.__firstHoverStep), handle);
  const immediate = await button.evaluate(node => {
    const step = node.__firstHoverStep;
    delete node.__firstHoverStep;
    return step;
  });
  check(immediate > start.x && immediate < 79,
    "Cursor light follows through a spring instead of jumping to the new position");
  await page.waitForFunction(node => Number.parseFloat(node.style.getPropertyValue("--button-hover-x")) > 77,
    await button.elementHandle());
  const after = await button.evaluate(node => {
    const style = getComputedStyle(node);
    return { box: node.getBoundingClientRect().toJSON(), x: Number.parseFloat(node.style.getPropertyValue("--button-hover-x")),
      color: style.color, font: style.font, fill: style.backgroundImage, text: node.textContent,
      pointerEvents: getComputedStyle(node.querySelector(".button-hover-light")).pointerEvents,
      ariaHidden: node.querySelector(".button-hover-light").getAttribute("aria-hidden") };
  });
  check(start.x < 23 && after.x > 77, "Highlight tracks both sides of the button");
  check(after.box.x === before.x && after.box.y === before.y,
    "The reflection travels across the action without pulling the hit area or label");
  check(Math.abs(after.box.width - before.width) < .01 && Math.abs(after.box.height - before.height) < .01,
    `Hover preserves button dimensions (${before.width}×${before.height} to ${after.box.width}×${after.box.height})`);
  check(start.color === after.color && start.font === after.font && start.fill === after.fill && start.text === after.text,
    "Pointer movement preserves the existing finish, typography and label");
  check(after.pointerEvents === "none" && after.ariaHidden === "true", "Light cannot intercept input or enter the accessibility tree");
  await page.screenshot({ path: resolve(output, "button-hover-react-dark.png"), fullPage: true });
  // Full-page captures can resize the viewport, which clears transient pointer ownership.
  // Enter once before observing steady pointer movement and its DOM/rendering cost.
  await hover(button, .8, .7); await ticks(8);

  // Measure a cursor path on the real component using the browser's frame cadence.
  performanceResult = await button.evaluate(async node => {
    const times = [], longTasks = []; let mutations = 0;
    const box = node.getBoundingClientRect();
    const observer = new MutationObserver(records => { mutations += records.length; });
    observer.observe(node, { childList: true, subtree: true });
    const tasks = new PerformanceObserver(list => longTasks.push(...list.getEntries().map(entry => entry.duration)));
    tasks.observe({ type: "longtask", buffered: false });
    let last;
    for (let i = 0; i < 90; i++) {
      const now = await new Promise(requestAnimationFrame);
      if (i === 30) navigator.connection?.dispatchEvent(new Event("change"));
      if (last !== undefined) times.push(now - last);
      last = now;
      node.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse",
        clientX: box.x + box.width * (.5 + Math.sin(i / 10) * .35),
        clientY: box.y + box.height * (.5 + Math.cos(i / 12) * .3) }));
    }
    observer.disconnect(); tasks.disconnect();
    const sorted = [...times].sort((a, b) => a - b);
    return { frames: times.length, p95Ms: sorted[Math.floor(sorted.length * .95)],
      averageMs: times.reduce((a, b) => a + b, 0) / times.length, longTasks, childMutations: mutations,
      method: "90 frame-paced synthetic pointer moves after real mouse input, local headless Chrome" };
  });
  check(performanceResult.childMutations === 0, "Pointer movement performs no DOM restructuring or React child renders");
  check(performanceResult.longTasks.length === 0, "The measured cursor path introduces no long tasks");
  await page.mouse.move(1420, 980);
  await page.waitForFunction(() => !document.querySelector("[data-button-hover=active]"));
  const settled = await button.boundingBox();
  check(Math.abs(settled.x - before.x) < .01 && Math.abs(settled.y - before.y) < .01, "Pointer exit preserves button position");
  check(await page.locator(".button-hover-light").count() === 0, "Settled springs release layers and style hints");

  await page.evaluate(async () => {
    const { el } = await import("/app-dom.js");
    globalThis.__hoverClicks = 0;
    const native = el("button", { class: "btn primary", id: "native-hover-check", type: "button", "data-button-featured": "",
      onclick: () => globalThis.__hoverClicks++ }, "Native action");
    document.getElementById("app").append(native); globalThis.zigsGlass.flush();
  });
  const native = page.locator("#native-hover-check");
  await hover(native); await ticks(90); // the lighting has settled before the press is measured
  check(await native.locator(":scope > .button-hover-light").count() === 1, "Marked native controls use the same hook");
  const nativeBefore = await native.boundingBox();
  await page.mouse.down();
  await ticks(8);
  check(await native.evaluate(node => node.matches(":active")), "Pointer holds the native control in its pressed state");
  const nativePressed = await native.boundingBox();
  check(["x", "y", "width", "height"].every(key => Math.abs(nativePressed[key] - nativeBefore[key]) < .05),
    "Press keeps native control geometry fixed");
  await page.mouse.up();
  check(await page.evaluate(() => globalThis.__hoverClicks === 1), "Native click handler still runs exactly once");
  await native.focus(); await page.keyboard.press("Enter");
  check(await page.evaluate(() => globalThis.__hoverClicks === 2), "Keyboard activation retains the original action");
  check(await page.locator(".button-hover-light").count() === 0, "Keyboard use clears pointer lighting");
  await hover(native);
  await native.evaluate(node => { node.disabled = true; });
  await page.waitForFunction(() => !document.querySelector("[data-button-hover=active]"));
  check(await native.isDisabled(), "Disabling a hovered action immediately clears its effect");
  await native.evaluate(node => { node.disabled = false; node.dataset.buttonHover = "off"; });
  await page.mouse.move(1420, 980); await native.hover(); await ticks(3);
  check(await native.locator(".button-hover-light").count() === 0, "Individual buttons can opt out without changing their component");
  await native.evaluate(node => { delete node.dataset.buttonHover; });
  await page.mouse.move(1420, 980); await hover(native);
  await native.evaluate(node => { node.dataset.buttonHover = "off"; });
  await page.waitForFunction(() => !document.querySelector("#native-hover-check .button-hover-light"));
  check(await native.getAttribute("data-button-hover") === "off", "Opting out while hovered clears the spring and preserves the opt-out");
  await native.evaluate(node => { delete node.dataset.buttonHover; });

  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.mouse.move(1420, 980); await hover(native); await ticks(12);
    await page.screenshot({ path: resolve(output, `button-hover-native-${theme}.png`), fullPage: true });
  }
  for (const mode of ["reduce", "no-preference"]) {
    await page.emulateMedia({ reducedMotion: mode });
    if (mode === "reduce") {
      await page.mouse.move(1420, 980); await native.hover(); await ticks(3);
      check(await native.locator(".button-hover-light").count() === 0, "Reduced motion disables cursor tracking and movement");
    }
  }
  const cdp = await context.newCDPSession(page);
  for (const feature of ["prefers-reduced-transparency", "prefers-contrast", "forced-colors"]) {
    await page.mouse.move(1420, 980); await hover(native);
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: feature,
      value: feature === "forced-colors" ? "active" : feature === "prefers-contrast" ? "more" : "reduce" }] });
    await page.waitForFunction(() => !document.querySelector("[data-button-hover=active]"));
    await native.hover(); await ticks(3);
    check(await native.locator(".button-hover-light").count() === 0, `${feature} disables decorative cursor effects`);
    await cdp.send("Emulation.setEmulatedMedia", { features: [] });
  }
  await page.mouse.move(1420, 980); await hover(native);
  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.waitForFunction(() => !document.querySelector("#native-hover-check .button-hover-light"));
  check(await native.locator(".button-hover-light").count() === 0, "Resize releases cached geometry and active springs");
  await hover(native);
  await native.evaluate(node => { globalThis.__removedHoverButton = node; node.remove(); });
  await page.waitForFunction(() => !globalThis.__removedHoverButton.hasAttribute("data-button-hover"));
  check(await page.evaluate(() => !globalThis.__removedHoverButton.style.getPropertyValue("--button-hover-opacity")),
    "Detached cached views release their animation state");

  await page.evaluate(async () => {
    const { createSwap } = await import("/app-swap.js"), { MockSwapProvider } = await import("/swap-model.js");
    document.getElementById("app").replaceChildren(createSwap({ demo: true }, new MockSwapProvider()).element);
    globalThis.zigsGlass.flush();
  });
  await page.getByRole("button", { name: "Choose asset to pay", exact: true }).click();
  await page.locator("body > dialog .swap-asset-choice").first().hover();
  await ticks(8);
  check(await page.locator("body > dialog .button-hover-light").count() === 0,
    "Ordinary asset choices in the top layer do not allocate a light");
  await page.keyboard.press("Escape");
  check(await page.locator(".button-hover-light").count() === 0, "Dialog keyboard dismissal leaves no cursor layers behind");

  await page.evaluate(async () => {
    const { createSwap } = await import("/app-swap.js"), { MockSwapProvider } = await import("/swap-model.js");
    document.getElementById("app").replaceChildren(createSwap({ live: true, network: "mainnet",
      preferredFrom: "sol" }, new MockSwapProvider()).element);
    globalThis.zigsGlass.flush();
  });
  const route = page.locator('.swap-execution-option[data-mode="basic"]');
  check(await route.isHidden(), "The single swap route has no redundant switch");
  check(await route.locator("input").isChecked(), "The permitted route is selected");
  check(await route.locator("input").getAttribute("aria-label") === "Confidential NEAR Intents",
    "The selected routing mode has an explicit privacy label");
  check(await route.locator(".button-hover-light").count() === 0, "A hidden route owns no hover layer");

  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const touch = await touchContext.newPage(); touch.on("pageerror", error => errors.push(error.message));
  touch.setDefaultNavigationTimeout(30000);
  await overviewFixture(touchContext, touch);
  const receive = touch.locator('[data-key="overview-receive"]');
  await receive.tap();
  const receiveDialog = touch.getByRole("dialog", { name: "Receive", exact: true });
  await receiveDialog.waitFor();
  check(await touch.locator(".button-hover-light").count() === 0, "Touch input retains native taps without pointer lighting");
  check(await receiveDialog.isVisible(), "Touch opens Receive directly");
  await touchContext.close();
  check(errors.length === 0, "No runtime errors during cursor interaction checks");
  passed = true;
  console.log(JSON.stringify({ passed, checks: checks.length, performance: performanceResult, output }));
} finally {
  writeFileSync(resolve(output, "button-hover.json"), JSON.stringify({ passed, checks, errors, performance: performanceResult }, null, 2));
  await browser.close();
}
