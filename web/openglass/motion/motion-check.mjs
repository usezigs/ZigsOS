import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { browserOutput, launchTestBrowser } from "../../../solspike/harness/browser-test.mjs";

const here = fileURLToPath(new URL("./", import.meta.url));
const check = (value, label) => { assert.ok(value, label); console.log(label); };
const tick = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"><path data-motion-tick pathLength="1" d="M3 8l3 3 7-7" stroke-width="2"/></svg>';
const { outputFiles } = await build({
  stdin: {
    contents: 'export * from "./index.js"; export * from "./primitives.jsx"; export * from "../../app-transitions.js";',
    resolveDir: here,
  },
  bundle: true, write: false, format: "iife", globalName: "ZigsMotion", jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});
const css = (await Promise.all(["../../design-system.css", "./motion.css"]
  .map(file => readFile(resolve(here, file), "utf-8")))).join("\n");
const browser = await launchTestBrowser("chromium");
const screenshots = process.env.ZIGS_BROWSER_OUTPUT ? browserOutput("motion-primitives") : null;

async function frames(page, name, selector, property) {
  const target = page.locator(selector);
  const read = position => target.evaluate((element, [step, key]) => {
    const effect = element.getAnimations().find(animation =>
      ("transitionProperty" in animation ? animation.transitionProperty === key : true));
    if (!effect) return null;
    effect.pause();
    effect.currentTime = Number(effect.effect.getTiming().duration) * step;
    return getComputedStyle(element).getPropertyValue(key);
  }, [position, property]);
  const start = await read(0);
  if (screenshots) await page.screenshot({ path: resolve(screenshots, name + "-start.png") });
  const mid = await read(.45);
  if (screenshots) await page.screenshot({ path: resolve(screenshots, name + "-mid.png") });
  const end = await read(1);
  if (screenshots) await page.screenshot({ path: resolve(screenshots, name + "-end.png") });
  check(start !== null && mid !== start && end !== mid,
    name + " has distinct start, middle and end values: " + [start, mid, end].join(" → "));
  await target.evaluate(element => element.getAnimations().forEach(effect => effect.finish()));
}

async function install(page) {
  await page.setContent(`
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>${css}
      body { padding: 26px; }
      #app { margin-block: 20px; }
      dialog { background: var(--panel); color: var(--text); padding: 0; border: 1px solid var(--line-2); }
      dialog::backdrop { background: rgb(0 0 0 / .35); }
      #sheet { margin: auto auto 0; width: min(340px, 95vw); background: transparent; border: 0; }
      #utility { background: var(--panel); padding: 22px; min-height: 140px; }
      #handle { width: 32px; height: 4px; background: var(--muted); margin: auto; }
      #mark, [data-motion-copy-check] { display: inline-flex; vertical-align: middle; }
      [data-motion-copy-check] { display: none; }
      [data-motion-copied] [data-motion-copy-check] { display: inline-flex; }
      [data-motion-marker] { block-size: 2px; background: var(--text); bottom: 0; }
      .sheet-close, #review-chrome { padding: 12px; }
    </style>
    <button class="btn" id="trigger">Open options</button>
    <button class="btn" id="copy"><span data-motion-copy-icon aria-hidden="true">
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor">
      <rect x="5" y="5" width="8" height="8" rx="1"/><path d="M3 10V3h7"/></svg></span>
      <span data-motion-copy-check aria-hidden="true">${tick}</span>
      <span data-motion-copy-label>Copy</span>
    </button>
    <span role="status" id="live"></span>
    <div id="app"></div>
    <div data-motion-selection>
      <button aria-selected="true">Overview</button><button aria-selected="false">Activity</button>
      <span hidden data-motion-marker aria-hidden="true"></span>
    </div>
    <p><span id="mark" data-motion-mark aria-hidden="true">${tick}</span> Approval received</p>
    <dialog id="sheet">
      <button class="sheet-close" id="close" autofocus>Close options</button>
      <div id="utility" data-motion-overlay-surface>
        <div id="handle" data-motion-grab aria-hidden="true"></div>
        <h2>Receive options</h2>
      </div>
    </dialog>
    <dialog id="review">
      <h2>Review payment</h2><p class="money">12.34 ZEC</p><p class="addr-full">Example recipient</p>
      <button autofocus>Close review</button><footer id="review-chrome" data-motion-review-footer></footer>
    </dialog>
  `);
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.evaluate(() => {
    const $ = selector => document.querySelector(selector);
    globalThis.ZigsMotion.mountTransitions();
    const motion = globalThis.ZigsMotion.installMotion(document);
    const sheet = $("#sheet"), trigger = $("#trigger"), review = $("#review");
    const open = () => {
      motion.openOverlay(sheet, { kind: "sheet", trigger });
      sheet.showModal();
      motion.sync();
      getComputedStyle(document.querySelector("#utility")).transform;
    };
    trigger.onclick = open;
    $("#close").onclick = () => sheet.close();
    globalThis.motionCheck = { motion, sheet, trigger, review, open, nav(event) {
      $("#app").innerHTML = '<section class="page-view"><h1>Wallet activity</h1></section>';
      motion.navigate($(".page-view"), "forward", event);
      getComputedStyle($(".page-view")).opacity;
    } };
  });
}

try {
  const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 730 } });
  await install(page);
  await page.evaluate(() => {
    dispatchEvent(new Event("online"));
    dispatchEvent(new Event("offline"));
  });
  check(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "Emulated mobile pointer is coarse");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#trigger" });
  const border = () => page.locator("#trigger").evaluate(node => getComputedStyle(node).borderTopColor);
  const neutral = await border();
  await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
  check(await border() === neutral, "Forced hover state does not change control styling on coarse pointers");
  await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  check(await page.evaluate(() => {
    const node = document.querySelector("#trigger");
    return getComputedStyle(node).transitionDuration.split(", ").every(value => value === "0.12s");
  }), "Control transition durations use the shared hover token");
  await page.evaluate(() => globalThis.motionCheck.nav());
  await frames(page, "screen", ".page-view", "opacity");
  await page.evaluate(() => globalThis.motionCheck.nav(new MouseEvent("click", { detail: 0 })));
  check(await page.locator(".page-view").getAttribute("data-nav") === null, "Keyboard navigation skips motion");
  await page.locator("#trigger").tap();
  await frames(page, "sheet", "#utility", "transform");
  const handle = await page.locator("#handle").boundingBox();
  const touch = (type, dx = 0, dy = 0) => cdp.send("Input.dispatchTouchEvent", {
    type, touchPoints: type === "touchCancel" || type === "touchEnd" ? [] :
      [{ x: handle.x + 12 + dx, y: handle.y + 2 + dy }],
  });
  await touch("touchStart");
  await touch("touchMove", 48, 12);
  await touch("touchEnd");
  check(await page.locator("#sheet[open]").count() === 1, "Horizontal travel leaves the sheet open");
  await touch("touchStart");
  await touch("touchMove", 0, 44);
  await page.locator("#utility[data-motion-dragging]").waitFor({ timeout: 1500 });
  await touch("touchCancel");
  check(await page.locator("#utility").evaluate(node => !node.hasAttribute("data-motion-dragging")
    && !node.style.transform && node.closest("dialog").open), "Touch cancellation clears sheet travel");
  await page.keyboard.press("Escape");
  check(await page.locator("#trigger").evaluate(button => document.activeElement === button),
    "Escape restores focus to the native sheet trigger");
  await page.evaluate(() => {
    const { motion, sheet, trigger, open } = globalThis.motionCheck;
    for (let i = 0; i < 5; i++) { open(); sheet.close(); open(); sheet.close(); }
    trigger.focus(); open();
    motion.sync();
  });
  check(await page.locator("dialog[open]").count() === 1, "Rapid native reopen leaves exactly one open dialog");
  await page.keyboard.press("Escape");
  await page.locator("#sheet").waitFor({ state: "hidden" });

  await page.evaluate(() => {
    const { motion, review } = globalThis.motionCheck;
    review.showModal();
    motion.openOverlay(review, { kind: "review" });
  });
  const safe = row => row.evaluate(element => {
    for (let node = element; node; node = node.parentElement) {
      if (node.getAnimations().some(animation => animation.effect.target === node
        && !animation.effect.pseudoElement)) return false;
    }
    return true;
  });
  check(await safe(page.locator(".money")) && await safe(page.locator(".addr-full")),
    "Financial review values and their ancestors do not animate");
  await page.keyboard.press("Escape");
  await page.locator("#review").waitFor({ state: "hidden" });

  await page.evaluate(() => {
    const copy = document.querySelector("#copy"), live = document.querySelector("#live");
    globalThis.motionCheck.motion.confirmCopy(copy, live);
  });
  await frames(page, "copy", "#copy [data-motion-tick]", "stroke-dashoffset");
  check(await page.locator("#live").textContent() === "Copied", "Copy state is announced immediately");
  await page.evaluate(() => globalThis.motionCheck.motion.confirmCopy(document.querySelector("#copy")));
  check(await page.locator("#copy [data-motion-tick]").evaluate(node => !node.getAnimations().length),
    "Repeating a copy does not replay the tick");

  await page.evaluate(() =>
    globalThis.motionCheck.motion.confirmApproval(document.querySelector("#mark"), { observed: true }));
  await frames(page, "approval", "#mark [data-motion-tick]", "stroke-dashoffset");
  await page.evaluate(() =>
    globalThis.motionCheck.motion.confirmApproval(document.querySelector("#mark"), { observed: true }));
  check(await page.locator("#mark [data-motion-tick]").evaluate(node => !node.getAnimations().length),
    "An already approved mark does not replay");

  await page.evaluate(() => {
    const tabs = document.querySelectorAll("[aria-selected]");
    tabs[0].setAttribute("aria-selected", "false");
    tabs[1].setAttribute("aria-selected", "true");
    globalThis.motionCheck.motion.sync();
  });
  check(await page.locator("[data-motion-marker]").evaluate(node => node.getAnimations().length === 1),
    "The marker moves after selection updates");
  check(await page.evaluate(() => {
    const { motion } = globalThis.motionCheck;
    const tabs = document.querySelectorAll("[aria-selected]");
    const marker = document.querySelector("[data-motion-marker]");
    tabs[1].setAttribute("aria-selected", "false");
    motion.sync();
    if (!marker.hidden) return false;
    tabs[1].setAttribute("aria-pressed", "true");
    motion.sync();
    if (marker.hidden) return false;
    tabs[1].setAttribute("aria-pressed", "false");
    tabs[0].setAttribute("aria-pressed", "true");
    motion.sync();
    const first = marker.getAnimations()[0];
    first.pause();
    first.currentTime = first.effect.getTiming().duration / 2;
    const before = marker.getBoundingClientRect().left;
    tabs[0].setAttribute("aria-pressed", "false");
    tabs[1].setAttribute("aria-pressed", "true");
    motion.sync();
    return marker.getAnimations().length === 1 && Math.abs(before - marker.getBoundingClientRect().left) < 1;
  }), "A cleared selection hides the marker and a pressed-state reversal starts at its visible position");
  check(await page.evaluate(() => document.documentElement.dataset.netState === "offline"),
    "A superseded reconnect cannot erase the offline state");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => !document.documentElement.hasAttribute("data-zigs-motion"));
  const still = () => page.evaluate(() => document.getAnimations().length === 0);
  check(await still(), "Changing the motion preference settles an in-flight selection");
  for (const action of [
    () => { globalThis.motionCheck.open(); },
    () => { globalThis.motionCheck.sheet.close(); },
    () => { globalThis.motionCheck.nav(); },
    () => { globalThis.motionCheck.motion.confirmCopy(document.querySelector("#copy")); },
    () => { globalThis.motionCheck.motion.confirmApproval(document.querySelector("#mark"), { observed: true }); },
  ]) {
    await page.evaluate(action);
    assert.ok(await still(), "Reduced motion must leave no animations after an interaction");
  }
  check(true, "Reduced motion leaves zero animations after every tested interaction");
  await page.evaluate(() => globalThis.motionCheck.motion.destroy());
} finally {
  await browser.close();
}
