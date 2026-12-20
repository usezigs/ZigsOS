// Shared presentation ownership in a real browser; synthetic DOM and no wallet operations.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("motion-system"), checks = [], errors = [];
const browser = await launchTestBrowser();
const check = (value, label) => { assert.ok(value, label); checks.push(label); };
try {
  const context = await browser.newContext({ reducedMotion: "no-preference", viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await overviewFixture(context, page);
  await settleOverview(page);
  const initial = await page.evaluate(async () => {
    const { createInterfaceMotionScope, readInterfaceMotion } = await import("/interface-motion.js");
    const host = document.createElement("div"), mark = document.createElement("span");
    mark.setAttribute("aria-hidden", "true"); mark.textContent = "Decorative test mark";
    host.append(mark); document.body.append(host);
    const scope = createInterfaceMotionScope(host), records = [];
    const animate = (target, values, options) => {
      const control = globalThis.zigsGlass.animate(target, values, options);
      const record = { cancelled: 0, options }; records.push(record);
      return { cancel() { record.cancelled++; control.cancel(); },
        then(resolve, reject) { return Promise.resolve(control).then(resolve, reject); } };
    };
    globalThis.__motionCheck = { host, mark, scope, records, animate };
    const token = readInterfaceMotion(mark, "selection");
    const missing = readInterfaceMotion(mark, "nonexistent-role");
    scope.play(animate, mark, { transform: ["translateX(-2px)", "none"] }, "selection", { duration: 1 });
    scope.play(animate, mark, { transform: ["translateX(-1px)", "none"] }, "selection", { duration: 1 });
    scope.play(animate, mark, { opacity: [.5, 1] }, "hover", { duration: 1 });
    return { token, missing, cancelled: records.map(record => record.cancelled) };
  });
  check(initial.token.duration === .16 && initial.token.ease.join(",") === ".2,.8,.2,1".split(",").map(Number).join(","),
    "Imperative motion reads the actual shared CSS selection duration and curve");
  check(initial.missing.duration === 0, "Missing timing roles do not invent a parallel duration scale");
  check(initial.cancelled[0] === 1 && initial.cancelled[1] === 0 && initial.cancelled[2] === 0,
    "A replacement cancels overlapping properties while independent properties remain owned");
  const protection = await page.evaluate(() => {
    const { host, mark, scope, animate } = globalThis.__motionCheck;
    const money = document.createElement("span"); money.className = "money"; money.textContent = "12.34 ZEC";
    host.append(money);
    const documentBlocked = scope.play(animate, host, { transform: ["translateY(4px)", "none"] }, "content") === null;
    const moneyBlocked = scope.play(animate, money, { opacity: [0, 1] }, "content") === null;
    money.remove();
    const input = document.createElement("input"); input.setAttribute("aria-label", "Synthetic active field");
    host.append(input); input.focus();
    const focusedBlocked = scope.play(animate, host, { transform: ["translateY(4px)", "none"] }, "content") === null;
    input.remove();
    return { documentBlocked, moneyBlocked, focusedBlocked, allowed: scope.allowed(), markPresent: mark.isConnected };
  });
  check(protection.documentBlocked && protection.moneyBlocked && protection.focusedBlocked,
    "Financial content and focused fields protect themselves and their animated ancestors");
  check(protection.allowed && protection.markPresent, "Protection does not disable unrelated decorative owners");
  const changedTarget = await page.evaluate(() => {
    const { host, scope, records, animate } = globalThis.__motionCheck;
    scope.play(animate, host, { transform: ["translateY(2px)", "none"] }, "content", { duration: 10 });
    const money = document.createElement("span"); money.className = "money"; money.textContent = "12.34 ZEC";
    host.append(money); scope.prune();
    const cancelled = records.at(-1).cancelled === 1;
    money.remove(); return cancelled;
  });
  check(changedTarget, "Owner synchronization cancels a target that gains protected financial content");
  await page.evaluate(() => {
    const { scope, mark, animate } = globalThis.__motionCheck;
    scope.play(animate, mark, { opacity: [.5, 1] }, "hover", { duration: 10 });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  // The media query can match before the browser delivers its change event.
  await page.waitForFunction(() => {
    const { scope, records } = globalThis.__motionCheck;
    return !scope.allowed() && records.at(-1).cancelled === 1;
  }, null, { timeout: 2000 });
  const restricted = await page.evaluate(() => {
    const { scope, mark, records, animate } = globalThis.__motionCheck;
    return { cancelled: records.at(-1).cancelled === 1,
      blocked: scope.play(animate, mark, { opacity: [.5, 1] }, "hover") === null };
  });
  check(restricted.cancelled && restricted.blocked, "A live reduced-motion change settles owned effects and blocks new playback");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(() => globalThis.__motionCheck.scope.allowed());
  const lifecycle = await page.evaluate(async () => {
    const { scope, mark, host, animate, records } = globalThis.__motionCheck;
    let events = 0;
    scope.on(mark, "motion-check", () => events++);
    mark.dispatchEvent(new Event("motion-check"));
    scope.play(animate, mark, { opacity: [.5, 1] }, "hover", { duration: 1 });
    mark.remove(); scope.prune();
    const detachedCancelled = records.at(-1).cancelled === 1;
    host.append(mark);
    const before = records.length;
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    const suspended = !scope.allowed();
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    const resumedWithoutReplay = scope.allowed() && records.length === before;
    scope.destroy(); scope.destroy();
    mark.dispatchEvent(new Event("motion-check"));
    await Promise.resolve();
    const destroyed = !scope.allowed() && events === 1
      && scope.play(animate, mark, { opacity: [.5, 1] }, "hover") === null;
    host.remove(); delete globalThis.__motionCheck;
    return { detachedCancelled, suspended, resumedWithoutReplay, destroyed };
  });
  check(lifecycle.detachedCancelled, "Detached targets release playback ownership");
  check(lifecycle.suspended && lifecycle.resumedWithoutReplay,
    "Simulated persisted page transitions suspend and resume policy without replaying entrances");
  check(lifecycle.destroyed, "Repeated destruction removes listeners and prevents late playback");
  const sharedPolicy = await page.evaluate(async () => {
    const { createInterfaceMotionScope } = await import("/interface-motion.js");
    // The wallet document already has a long-lived owner. A fresh about:blank document
    // exercises registration and the final unsubscribe independently of that owner.
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const owner = frame.contentWindow, isolated = owner.document, original = owner.matchMedia;
    let added = 0, removed = 0;
    owner.matchMedia = function (query) {
      const media = original.call(owner, query);
      const add = media.addEventListener.bind(media), remove = media.removeEventListener.bind(media);
      media.addEventListener = (...args) => { added++; return add(...args); };
      media.removeEventListener = (...args) => { removed++; return remove(...args); };
      return media;
    };
    try {
      const a = createInterfaceMotionScope(isolated), b = createInterfaceMotionScope(isolated);
      const shared = added === 5;
      a.destroy();
      const retained = removed === 0 && b.allowed();
      b.destroy();
      const released = removed === 5;
      const c = createInterfaceMotionScope(isolated);
      const recreated = added === 10 && c.allowed();
      c.destroy();
      return { shared, retained, released, recreated, allReleased: removed === 10 };
    } finally { frame.remove(); }
  });
  check(Object.values(sharedPolicy).every(Boolean),
    "Shared preference listeners survive one owner, release at zero owners, and recreate cleanly");
  await page.setViewportSize({ width: 320, height: 140 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
    const ledger = document.createElement("div");
    ledger.className = "activity-ledger";
    ledger.innerHTML = '<button class="row-item" data-key="test-menu"><span data-address-preview="example">Payment</span></button>';
    document.body.append(ledger);
    ledger.firstElementChild.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  });
  await page.locator(".row-menu-item:focus").waitFor();
  await page.keyboard.press("End");
  await settleOverview(page);
  check(await page.locator(".row-menu").evaluate(menu =>
    menu.scrollTop > 0 && menu.scrollWidth <= menu.clientWidth + 1 &&
    document.activeElement === menu.querySelector(".row-menu-item:last-child")),
  "An enlarged Activity menu scrolls to the last action without dismissing");
  await page.keyboard.press("Escape");
  check(await page.locator('[data-key="test-menu"]:focus').count() === 1,
    "Escape restores the payment row after scrolling within its menu");
  await page.evaluate(() => {
    document.querySelector('[data-key="test-menu"]').parentElement.remove();
    document.documentElement.style.removeProperty("font-size");
  });
  for (const theme of ["dark", "light"]) for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width < 761 ? 844 : 900 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await settleOverview(page);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      `${theme} ${width}px retains fitting native presentation`);
    await page.screenshot({ path: resolve(output, `${theme}-${width}.png`), fullPage: true });
  }
  check(errors.length === 0, "No browser exceptions during lifecycle and preference changes");
  console.log(`Motion system: ${checks.length} real-browser checks passed`);
} finally {
  writeFileSync(resolve(output, "report.json"), JSON.stringify({ checks, errors,
    limitations: ["Persisted page transitions were simulated; physical-device and actual BFCache navigation are not established."] }, null, 2));
  await browser.close();
}
