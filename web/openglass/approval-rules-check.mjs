// All inputs are local display values. No creation, authorization or submission.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

const browser = await launchTestBrowser(), failures = [];
async function arrange({ theme, large }) {
  const { state, ui } = await import("/app-state.js");
  (await import("/app-engine.js")).setZ({});
  (await import("/app-groups.js")).setDb({});
  Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
  Object.assign(ui, { tab: "overview", create: true, createStep: 1, intentEntry: null,
    peopleChosen: true, planTypeChosen: true, walletPlanKind: "individual" });
  Object.assign(document.documentElement.dataset, { theme, walletPlans: "0" });
  if (large) document.documentElement.style.fontSize = "200%";
  const { draw } = await import("/app-loop.js");
  window.prepare = (ownership, n, t, custom = false) => {
    ui.createDraft = { ownership, n, t, custom };
    draw();
  };
  window.prepare("personal", 3, 2, true);
}

function change({ n, t, legacy }) {
  if (legacy) window.prepare(undefined, 3, 2);
  for (const [id, value] of [["g-n", n], ["g-t", t]]) {
    const input = document.getElementById(id);
    input.focus();
    input.value = String(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    if (document.activeElement !== input) throw Error("Counter lost focus");
  }
}

function inspect() {
  const help = document.querySelector(".rule-help");
  const line = help.querySelector("#rule-help-text"), svg = help.querySelector("svg");
  const dialog = help.closest(".dialog");
  return {
    plates: svg.querySelectorAll("polygon").length,
    lit: svg.querySelectorAll(".zigs-emblem3d-plate-lit").length,
    ember: svg.querySelectorAll(".zigs-emblem3d-ember").length,
    text: line.textContent, caption: help.querySelector(".rule-caption").textContent,
    fits: line.scrollWidth <= line.clientWidth + 1 && dialog.scrollWidth <= dialog.clientWidth + 1
      && document.documentElement.scrollWidth <= innerWidth + 1,
    hidden: svg.closest(".zigs-emblem3d").getAttribute("aria-hidden"),
  };
}

function expected(n, t) {
  if (n === 1) return "This device alone";
  if (n === 2) return t === 1 ? "Either device" : "both devices";
  if (t === n) return "all " + n + " devices";
  if (t === 1) return "any one of the " + n + " devices";
  return "any " + t + " of " + n + " devices";
}

async function verify(page, n, t, shared = false) {
  const { plates, lit, ember, text, caption, fits, hidden } = await page.evaluate(inspect);
  assert.equal(plates, n);
  assert.equal(lit, t ?? 0);
  assert.equal(ember, 0);
  assert.equal(hidden, "true");
  assert.ok(fits, "Overflow for " + t + " of " + n);
  if (t === null) return assert.ok(text.includes("Choose how many of the " + n + " devices"));
  assert.equal(caption, "Approval example");
  assert.equal(text.includes("one device per person"), shared);
  assert.match(text, /approve|approval/);
  assert.match(text, /payment/);
  assert.ok(text.includes(expected(n, t)), text);
}

async function reopenExample(page) {
  const lesson = page.locator('[data-context-lesson="setup-rule"]');
  const summary = lesson.locator("summary").first();
  const result = lesson.locator(".intent-approval-result");
  for (const [n, t] of [[3, 2], [7, 5], [4, 3], [4, 5], [1, 1]]) {
    await page.evaluate(change, { n, t });
    await summary.press("Enter");
    await lesson.locator(".context-lesson-body").waitFor();
    if (t > n) assert.equal(await result.count(), 0);
    else {
      await result.waitFor();
      assert.equal(await lesson.locator(".intent-example-device").count(), n);
      assert.ok((await lesson.locator("#approval-example-title").textContent()).includes(t + " approval"));
      assert.ok((await result.textContent()).includes(n + " of " + n + " available"));
    }
    await summary.press("Escape");
    await lesson.locator(".context-lesson-body").waitFor({ state: "hidden" });
    // Native details dispatches toggle asynchronously after the body disappears.
    await page.waitForFunction(() => !document.getElementById("g-n").closest("[inert]"));
    await visibleFocus(summary);
  }
}

async function visibleFocus(node) {
  await node.page().evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.ok(await node.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    return document.activeElement === element && [rect.top + 4, rect.bottom - 4].every(y =>
      element.contains(document.elementFromPoint(x, y)));
  }), "The focused control must clear sticky content " + node);
}

async function teamExample(page) {
  await page.evaluate(() => window.prepare("shared", 7, 7));
  await settleOverview(page);
  const lesson = page.locator('[data-context-lesson="setup-rule"]');
  const summary = lesson.locator("summary").first();
  const buttons = lesson.locator(".intent-example-device");
  const result = lesson.locator(".intent-approval-result");
  await summary.press("Enter");
  await buttons.first().waitFor();
  await visibleFocus(summary);
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press("Tab");
    await visibleFocus(buttons.nth(i));
    await page.keyboard.press("Space");
    assert.equal(await buttons.nth(i).getAttribute("aria-pressed"), "false");
    assert.ok((await result.textContent()).includes((i + 1) + " more needed"));
    await visibleFocus(buttons.nth(i));
  }
  await page.keyboard.press("Escape");
  await visibleFocus(summary);
  await page.waitForFunction(() => !document.querySelector(".intent-rules").closest("[inert]"));
  await summary.press("Enter");
  await buttons.first().waitFor();
  const close = page.locator(".guided-plan .card-head button[aria-label=Close]");
  await close.press("Escape");
  await visibleFocus(summary);
  assert.equal(await lesson.getAttribute("open"), null);
  assert.ok(await page.locator('[data-key="rule-7-7"]').isChecked());
}

async function exercise(width, height, theme, forced = false, large = false) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme,
    forcedColors: forced ? "active" : "none", reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", e => failures.push(e.name));
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(arrange, { theme, large });
  await settleOverview(page);
  await reopenExample(page);
  for (let n = 1; n <= 7; n++) {
    for (let t = 1; t <= n; t++) {
      await page.evaluate(change, { n, t });
      await verify(page, n, t);
    }
  }
  for (const [n, t] of [[7, 8], [6, 2.5], [5, 0], [4, ""], ["", 2], [2.5, 2], [8, 2]]) {
    await page.evaluate(change, { n, t });
    const obs = await page.evaluate(inspect);
    assert.equal(obs.lit, 0);
    assert.match(obs.text, /^Choose 1 to 7/);
  }
  for (let n = 2; n <= 7; n++) {
    await page.evaluate(n => window.prepare("shared", n, null), n);
    await verify(page, n, null, true);
    for (let t = 1; t <= n; t++) {
      await page.locator('[data-key="rule-' + n + '-' + t + '"]').check();
      await settleOverview(page);
      await verify(page, n, t, true);
    }
  }
  await teamExample(page);
  for (const [n, t] of [[3, 2], [6, 3], [2, 2], [1, 1]]) {
    await page.evaluate(change, { n, t, legacy: true });
    await verify(page, n, t);
  }
  console.log(width, theme, "55 valid rules, 6 fresh, 7 invalid, 4 legacy and lesson changes passed");
  await context.close();
}

try {
  await exercise(320, 568, "dark", false, true);
  await exercise(390, 844, "light");
  await exercise(768, 900, "light", true);
  await exercise(1440, 900, "dark");
  assert.deepEqual(failures, []);
} finally { await browser.close(); }
