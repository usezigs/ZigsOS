// The guide runs against the wallet renderer with only synthetic records and blocked services.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_LESSON_BASELINE;
const output = browserOutput(baseline ? "lessons-before" : "lessons-after");
const topics = {
  privacy: { tab: "settings", opener: "Try the privacy example", journey: "Zcash & Solana",
    legacy: "Shield on Zcash", choices: ["Shielded recipient", "Transparent recipient"] },
  recovery: { tab: "recovery-files", opener: "Try a device loss example", journey: "Setup",
    legacy: "Recover", choices: ["B and C missing", "Copy A", "Restore original B"] },
};
const sizes = [[1440, 900], [390, 844], [320, 568]];
const themes = ["dark", "light"];
const browser = await launchTestBrowser();
let cases = 0;

const focused = node => node.evaluate(element => element === document.activeElement);
const waitForFocus = async (page, element) => {
  const handle = await element.elementHandle();
  await page.waitForFunction(node => document.activeElement === node, handle);
  await handle.dispose();
};
const press = node => node.press("Enter");
const selection = lesson => lesson.locator("[data-lesson-choice][aria-pressed=true]");
const waitForAttribute = async (page, locator, name, value) => {
  const handle = await locator.elementHandle();
  await page.waitForFunction(({ node, name, value }) => node.getAttribute(name) === value,
    { node: handle, name, value }, { timeout: 5000 });
  await handle.dispose();
};
const walletSnapshot = page => page.evaluate(async () => {
  const { state, ui } = await import("/app-state.js");
  const storage = store => Object.keys(store).sort().map(key => [key, store.getItem(key)]);
  return JSON.stringify({ tab: ui.tab, session: state.sid, wallet: state.gid,
    sessions: state.sessions.length, backup: ui.backup, restore: ui.restore,
    local: storage(localStorage), transient: storage(sessionStorage) });
});

async function mount(context, page, theme, tab) {
  if (baseline) {
    const old = new Set(["app-help.js", "app-recovery-files.js", "app-how-zigs-works.js",
      "how-zigs-works-journeys.js", "how-zigs-works.css"]);
    await page.route(url => old.has(url.pathname.slice(1)), async route => {
      const relative = new URL(route.request().url()).pathname.slice(1);
      const body = await readFile(resolve(baseline, relative), "utf8");
      await route.fulfill({ body, contentType: relative.endsWith(".js") ? "text/javascript" : "text/css" });
    });
  }
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async ({ theme, tab }) => {
    const { ui } = await import("/app-state.js");
    const { draw } = await import("/app-loop.js");
    ui.tab = tab;
    document.documentElement.dataset.theme = theme;
    draw();
  }, { theme, tab });
  await settleOverview(page);
}

async function capture(page, name) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, name + ".png"), animations: "disabled" });
}

async function captureBaseline(page, dialog, kind, width, theme) {
  const topic = topics[kind];
  await page.evaluate(async () => (await import("/app-how-zigs-works.js")).openHowZigsWorks());
  await dialog.getByRole("button", { name: "Explore the journeys" }).click();
  const picker = dialog.locator("#hw-journey-picker");
  if (await picker.isVisible()) {
    await picker.selectOption({ label: topic.journey });
  } else {
    await dialog.getByRole("button", { name: new RegExp(topic.journey) }).click();
  }
  const step = dialog.locator(".hw-step-controls").getByRole("button", { name: new RegExp(topic.legacy, "i") });
  await step.click();
  await dialog.locator(".hw-journey-stage").evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await capture(page, `${kind}-${theme}-${width}`);
}

async function verifyLesson(page, dialog, kind, width, theme) {
  const topic = topics[kind];
  const opener = page.getByRole("button", { name: topic.opener, exact: true });
  const snapshot = await walletSnapshot(page);
  await press(opener);
  const lesson = dialog.locator(`.hw-lesson[data-lesson=${kind}]`);
  const heading = lesson.locator(`#lesson-heading-${kind}`);
  await waitForFocus(page, heading);
  assert.ok(await heading.evaluate(node => {
    const content = node.closest(".home-how-content").getBoundingClientRect();
    const box = node.getBoundingClientRect();
    return box.top >= content.top - 1 && box.bottom <= content.bottom + 1;
  }), `${kind} heading lies inside the viewport after contextual entry`);
  assert.ok(await page.locator(".side").evaluate(node => node.inert));
  assert.equal(await selection(lesson).innerText(), topic.choices[0]);
  const targets = await lesson.locator("[data-lesson-choice], .hw-lesson-play").evaluateAll(elements =>
    elements.map(element => element.getBoundingClientRect().height));
  assert.ok(targets.every(height => height >= 48), `${kind} interactive targets are at least 48 CSS px`);
  await capture(page, `${kind}-${theme}-${width}`);

  const first = lesson.getByRole("button", { name: topic.choices[0], exact: true });
  const middle = lesson.getByRole("button", { name: topic.choices[1], exact: true });
  await first.focus();
  await page.keyboard.press("ArrowRight");
  assert.ok(await focused(middle));
  assert.equal(await selection(lesson).innerText(), topic.choices[1]);
  const outcome = lesson.locator(".hw-lesson-outcome");
  assert.match(await outcome.innerText(), kind === "privacy" ? /address[\s\S]*amount|amount[\s\S]*address/i : /same|one distinct/i);
  if (kind === "recovery") {
    assert.match(await outcome.innerText(), /1 of 2 required/);
    await page.keyboard.press("ArrowRight");
    assert.equal(await selection(lesson).innerText(), topic.choices[2]);
    assert.match(await outcome.innerText(), /passphrase/i);
    assert.match(await outcome.innerText(), /2 of 2 required/);
  } else {
    assert.match(await outcome.innerText(), /memo/i);
  }
  const scroll = await dialog.locator(".home-how-content").evaluate(node => node.scrollTop);
  const active = await selection(lesson).innerText();
  await page.evaluate(async () => (await import("/app-loop.js")).draw());
  assert.equal(await selection(lesson).innerText(), active);
  assert.ok(await focused(lesson.getByRole("button", { name: active, exact: true })));
  assert.ok(Math.abs(await dialog.locator(".home-how-content").evaluate(node => node.scrollTop) - scroll) <= 1);
  await capture(page, `${kind}-${theme}-${width}-changed`);

  for (const key of ["Home", "End", "Home", "End", "Home"]) await page.keyboard.press(key);
  assert.equal(await selection(lesson).innerText(), topic.choices[0]);
  assert.ok(await focused(first));
  assert.ok(await lesson.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await waitForFocus(page, opener);
  assert.deepEqual(await walletSnapshot(page), snapshot, "lesson releases focus without changing wallet or storage");
  cases++;
}

async function verifyPlayback(context, page) {
  await mount(context, page, "dark", "settings");
  const dialog = page.getByRole("dialog", { name: "How Zigs works" });
  await press(page.getByRole("button", { name: topics.privacy.opener }));
  const lesson = dialog.locator('.hw-lesson[data-lesson="privacy"]');
  const art = lesson.locator(".hw-lesson-art");
  const start = lesson.locator('[data-key="lesson-play-privacy"]');
  await art.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await waitForAttribute(page, start, "aria-disabled", "false");
  const cdp = process.env.ZIGS_LESSON_TRACE && browserName === "chromium" ? await context.newCDPSession(page) : null;
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics
    .filter(row => /^(Layout|RecalcStyle)(Count|Duration)$|^TaskDuration$|^ScriptDuration$/.test(row.name))
    .map(row => [row.name, row.value]));
  await cdp?.send("Performance.enable");
  const before = cdp && await metrics();
  await press(start);
  await lesson.getByRole("button", { name: "Pause playback" }).waitFor();
  await lesson.getByRole("button", { name: "Replay example" }).waitFor({ timeout: 12000 });
  if (cdp) {
    const after = await metrics();
    const delta = Object.fromEntries(Object.entries(after).map(([key, value]) => [key, value - before[key]]));
    await writeFile(resolve(output, "privacy-playback-performance.json"), JSON.stringify(delta, null, 2) + "\n");
    await cdp.detach();
  }
  assert.equal(await selection(lesson).innerText(), "Transparent recipient");
  assert.ok(await focused(start), "the same playback control retains focus across automatic progression");

  await press(start);
  await lesson.getByRole("button", { name: "Pause playback" }).waitFor();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await waitForAttribute(page, start, "aria-disabled", "true");
  assert.equal(await selection(lesson).innerText(), "Shielded recipient");
  assert.equal(await art.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
  await lesson.getByRole("button", { name: "Transparent recipient", exact: true }).press("Enter");
  assert.equal(await selection(lesson).innerText(), "Transparent recipient");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await waitForAttribute(page, start, "aria-disabled", "false");
  await press(start);
  await lesson.getByRole("button", { name: "Pause playback" }).waitFor();
  await dialog.getByRole("button", { name: "A payment walkthrough", exact: true }).click();
  await waitForAttribute(page, start, "aria-disabled", "true");
  assert.equal(await selection(lesson).textContent(), "Shielded recipient", "leaving the lesson stops the sequence");
  await dialog.getByRole("button", { name: "Complete guide" }).click();
  const diagram = dialog.locator(".hw-figure .dxa-art");
  await diagram.scrollIntoViewIfNeeded();
  await dialog.locator('.hw-figure[data-motion-suspended="false"]').waitFor();
  await dialog.getByRole("button", { name: "Pause diagrams" }).click();
  assert.ok(await diagram.evaluate(node => {
    const animations = node.getAnimations({ subtree: true });
    return animations.length > 0 && animations.every(effect =>
      effect.playState === "paused" && effect.effect.getTiming().iterations === 1);
  }), "reference diagrams pause together and play at most once");
  await dialog.getByRole("button", { name: "Resume diagrams" }).press("Enter");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await dialog.locator(".hw-pause").waitFor({ state: "hidden" });
  assert.equal(await diagram.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  cases++;
}

async function verifyScrollAway() {
  const context = await browser.newContext({ viewport: { width: 390, height: 568 } });
  try {
    const page = await context.newPage();
    await mount(context, page, "dark", topics.privacy.tab);
    const dialog = page.getByRole("dialog", { name: "How Zigs works" });
    await press(page.getByRole("button", { name: topics.privacy.opener }));
    const lesson = dialog.locator('.hw-lesson[data-lesson="privacy"]');
    const art = lesson.locator(".hw-lesson-art");
    const start = lesson.locator('[data-key="lesson-play-privacy"]');
    await art.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await waitForAttribute(page, start, "aria-disabled", "false");
    await press(start);
    await lesson.getByRole("button", { name: "Pause playback" }).waitFor();
    const scroller = dialog.locator(".home-how-content");
    await scroller.evaluate(node => node.scrollTo({ top: 0, behavior: "instant" }));
    assert.ok(await art.evaluate(node => node.getBoundingClientRect().top >= window.innerHeight));
    await waitForAttribute(page, start, "aria-disabled", "true");
    assert.equal(await selection(lesson).innerText(), "Shielded recipient");
    await art.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await waitForAttribute(page, start, "aria-disabled", "false");
    await lesson.getByRole("button", { name: "Replay example" }).waitFor();
    cases++;
  } finally { await context.close(); }
}

async function verifyGuideText() {
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await mount(context, page, "dark", topics.privacy.tab);
    await page.evaluate(async () => (await import("/app-how-zigs-works.js")).openHowZigsWorks());
    const dialog = page.getByRole("dialog", { name: "How Zigs works" });
    await dialog.locator(".hw-journey-figure").waitFor();
    const measure = () => dialog.evaluate(root => {
      const selectors = [".home-how-heading h2", ".hw-view-choices button", ".hw-journey-heading h3",
        ".hw-toolbar .hw-reduced-label", "#hw-journey-picker", ".hw-step-copy h4", ".hw-journey-caption"];
      return {
        sizes: selectors.map(selector => parseFloat(getComputedStyle(root.querySelector(selector)).fontSize)),
        clipped: [...root.querySelectorAll(".home-how-content, .hw-toolbar, .hw-toolbar button, .hw-step-choice, .hw-journey-panel, .hw-step-pagination")]
          .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className),
      };
    });
    const initial = await measure();
    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    const enlarged = await measure();
    assert.deepEqual(enlarged.clipped, []);
    assert.ok(enlarged.sizes.every((size, i) => size >= initial.sizes[i] * 1.9), JSON.stringify({ initial, enlarged }));
    assert.ok(await dialog.locator(".hw-toolbar .hw-reduced-label").isVisible());
    assert.match(await dialog.locator(".hw-journey-caption").innerText(), /Illustration/);
    await dialog.locator('[data-key="hw-step-next"]').press("Enter");
    assert.equal(await dialog.locator(".hw-step-copy h4:focus").innerText(), "Verify");
    const stepVisible = await dialog.locator(".hw-step-copy h4").evaluate(node => {
      const content = node.closest(".home-how-content").getBoundingClientRect();
      const title = node.getBoundingClientRect();
      return title.top >= content.top && title.bottom <= content.bottom;
    });
    assert.ok(stepVisible, "Next reveals the new step at doubled text size");
    await capture(page, "journey-enlarged-320");
    await dialog.locator('[data-key="hw-view-reference"]').click();
    const chapters = dialog.locator(".hw-chapters summary");
    await chapters.waitFor();
    await dialog.locator(".home-how-content").evaluate(node => {
      node.scrollTop = node.scrollHeight / 2;
    });
    assert.ok(await chapters.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }), "Complete guide chapter picker remains clickable when scrolled at double text");
    await chapters.click();
    await dialog.locator(".hw-chapters[open] .hw-tabs").waitFor();
    cases++;
  } finally { await context.close(); }
}

async function verifyStaticFallback() {
  const preferences = browserName === "chromium" ? { forcedColors: "active" } : { reducedMotion: "reduce" };
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, ...preferences });
  try {
    const page = await context.newPage();
    await mount(context, page, "light", topics.recovery.tab);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const dialog = page.getByRole("dialog", { name: "How Zigs works" });
    await press(page.getByRole("button", { name: topics.recovery.opener }));
    const lesson = dialog.locator('.hw-lesson[data-lesson="recovery"]');
    await press(lesson.getByRole("button", { name: "Restore original B", exact: true }));
    assert.equal(await selection(lesson).innerText(), "Restore original B");
    assert.ok(await lesson.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    assert.ok(await lesson.getByRole("button", { name: "Play example" }).isDisabled());
    assert.match(await lesson.locator(".hw-lesson-outcome").innerText(), /passphrase/i);
    await capture(page, "recovery-static-enlarged-320");
    cases++;
  } finally { await context.close(); }
}

async function verifyContextualReplays() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await mount(context, page, "dark", topics.privacy.tab);
    const dialog = page.getByRole("dialog", { name: "How Zigs works" });
    await press(page.getByRole("button", { name: topics.privacy.opener }));
    await dialog.getByRole("group", { name: "Zcash & Solana steps" }).getByRole("button", { name: /Receive ZEC/ }).click();
    const deposit = dialog.locator('.hw-lesson[data-lesson="deposit"]');
    await press(deposit.getByRole("button", { name: "Transparent source", exact: true }));
    assert.equal(await selection(deposit).innerText(), "Transparent source");
    await dialog.locator('[data-key="hw-journey-setup"]').click();
    await dialog.getByRole("group", { name: "Setup steps" }).getByRole("button", { name: /Approve/ }).click();
    const approval = dialog.locator('.hw-lesson[data-lesson="approval"]');
    await press(approval.getByRole("button", { name: "One unavailable", exact: true }));
    assert.equal(await selection(approval).innerText(), "One unavailable");
    cases++;
  } finally { await context.close(); }
}

try {
  if (!baseline) await verifyGuideText();
  for (const [width, height] of sizes) {
    for (const theme of themes) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(9000);
        const errors = [], externalRequests = [];
        page.on("pageerror", error => errors.push(error.message));
        page.on("request", request => {
          if (new URL(request.url()).origin !== OVERVIEW_ORIGIN) externalRequests.push(request.resourceType());
        });
        const dialog = page.getByRole("dialog", { name: "How Zigs works" });
        for (const [kind, topic] of Object.entries(topics)) {
          await mount(context, page, theme, topic.tab);
          if (baseline) await captureBaseline(page, dialog, kind, width, theme);
          else await verifyLesson(page, dialog, kind, width, theme);
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(externalRequests, []);
      } finally { await context.close(); }
    }
  }
  if (!baseline) {
    await verifyStaticFallback();
    await verifyScrollAway();
    await verifyContextualReplays();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try { await verifyPlayback(context, await context.newPage()); }
    finally { await context.close(); }
  }
  console.log(baseline ? `${browserName}: captured the original guide at three widths in both themes.`
    : `${browserName}: ${cases} lesson presentation cases passed.`);
} finally { await browser.close(); }
