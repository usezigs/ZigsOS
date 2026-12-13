// The native setup and reveal render with local synthetic device facts.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

const output = browserOutput("setup-completion-glow"), browser = await launchTestBrowser();
const revealGlow = page => page.locator(".wallet-reveal .setup-completion-glow");

async function showSetup(page, complete, saved = complete) {
  return page.evaluate(async ({ complete, saved }) => {
    const { state, ui } = await import("/app-state.js");
    const { setSecrets, setGkeys } = await import("/app-keystore.js");
    const { setZ } = await import("/app-engine.js");
    const { setMe, setDb } = await import("/app-groups.js");
    const { guidedSetupView } = await import("/app-setup.js");
    const no = "12345 67890 12345 67890 12345 67890";
    const g = { id: "ab".repeat(10), name: "Example wallet", n: 3, t: 2, version: 1, network: "mainnet" };
    const wallet = { address: "u1" + "q".repeat(180), network: "mainnet", birthday: 4500000 };
    const seats = Object.fromEntries([1, 2, 3].map(i => [i, {
      uid: "synthetic-device-" + i, name: "Device " + i, boxPk: String(i).repeat(64),
    }]));
    const ready = value => complete ? Object.fromEntries([1, 2, 3].map(i => [i, value])) : {};
    setZ({ safetyNumber: () => no, normalizeAddress: a => a });
    setMe(seats[1].uid); setDb({});
    Object.assign(state, { g, gid: g.id, groups: [g], wallet: complete ? wallet : null,
      seats: complete ? seats : { 1: seats[1] }, seatsLoaded: true, seatsSettled: true,
      pending: false, dkg1: {}, dkg2: {}, abort: {},
      done: ready({ groupKey: "synthetic-group", publicKeyPackage: "{}" }),
      verify: ready({ ok: true }), confirm: ready({ number: no }) });
    setSecrets(Object.fromEntries((complete ? [1, 2, 3] : [1]).map(i => [g.id + ":" + i, {
      ...seats[i], confirmed: no, keyPackage: "synthetic-not-used", groupKey: "synthetic-group",
      backupSaved: saved, publicKeyPackage: {}, checkedWallet: complete ? JSON.stringify(wallet) : null,
    }])));
    setGkeys({ [g.id]: "synthetic" });
    const record = (await import("/guided-setup-model.js")).emptyGuidedRecord();
    localStorage.setItem("zf-guided-setup:" + g.id, JSON.stringify(record));
    ui.create = false; ui.tab = "overview"; ui.localDevicesReview = null;
    globalThis.__messagingView = () => guidedSetupView();
    (await import("/app-loop.js")).draw();
    const glow = document.querySelector(".wallet-reveal .setup-completion-glow");
    const controller = document.querySelector("[data-motion-watch=setup]");
    const playing = glow?.classList.contains("motion-complete-enter") ?? false;
    if (playing) {
      for (const effect of glow.getAnimations({ subtree: true })) effect.pause();
    }
    return { observed: controller?.getAttribute("data-motion-value"), playing,
      decorative: glow?.getAttribute("aria-hidden"),
      ready: document.querySelector(".wallet-reveal-page")?.dataset.onboardingStatus };
  }, { complete, saved });
}

async function captureCompletion(page, width, theme) {
  const glow = revealGlow(page);
  const evidence = await glow.evaluate(node => {
    const sparks = node.querySelector(".setup-completion-sparks");
    const points = [...sparks.children];
    const active = node.getAnimations().find(effect =>
      effect.animationName === "setup-completion-glow");
    const drifts = points.flatMap(point => point.getAnimations().filter(effect =>
      effect.animationName === "setup-completion-spark"));
    if (!active || drifts.length !== points.length) {
      throw new Error("Missing verified decoration animations");
    }
    const seek = time => { active.currentTime = time; drifts.forEach(drift => { drift.currentTime = time; }); };
    const distance = point => {
      const box = point.getBoundingClientRect(), mark = sparks.getBoundingClientRect();
      return Math.hypot(box.x + box.width / 2 - mark.x - mark.width / 2,
        box.y + box.height / 2 - mark.y - mark.height / 2);
    };
    seek(0);
    const initialOpacity = Number(getComputedStyle(node).opacity);
    const start = points.map(distance);

    seek(240);
    const scene = node.parentElement.getBoundingClientRect();
    let visible = true;
    for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      if (Number(style.opacity) === 0 || style.visibility === "hidden") visible = false;
    }
    return { initialOpacity, visible,
      outward: points.every((point, index) => distance(point) > start[index] + 4),
      contained: points.every(point => {
        const bounds = point.getBoundingClientRect();
        return bounds.left >= scene.left && bounds.right <= scene.right
          && bounds.top >= scene.top && bounds.bottom <= scene.bottom;
      }),
      points: points.length, pointer: getComputedStyle(sparks).pointerEvents,
      duration: drifts[0].effect.getComputedTiming().duration,
      glowDuration: active.effect.getComputedTiming().duration };
  });
  assert.deepEqual(evidence, { initialOpacity: 0, visible: true, outward: true,
    contained: true, points: 10, pointer: "none", duration: 480, glowDuration: 480 },
  "the ten metal points leave the mark with the glow, stay inside the scene and share its timing");
  await page.screenshot({ path: resolve(output, `reveal-${width}-${theme}.png`) });
}

async function settleCompletion(page, width, theme) {
  const glow = revealGlow(page);
  await glow.evaluate(node => {
    for (const effect of node.getAnimations({ subtree: true })) effect.play();
  });
  await page.waitForFunction(() => {
    const node = document.querySelector(".wallet-reveal .setup-completion-glow");
    return Number(getComputedStyle(node).opacity) === 0
      && node.getAnimations({ subtree: true }).every(effect => effect.playState === "finished");
  });
  await page.locator(".wallet-reveal-scene").evaluate(node => {
    for (const effect of node.getAnimations({ subtree: true })) effect.finish();
  });
  await page.screenshot({ path: resolve(output, `settled-${width}-${theme}.png`) });
  const repeated = await showSetup(page, true);
  assert.equal(repeated.playing, false, "completed setup redraw does not replay the mark");
}

async function completionCase(width, theme, preferences = {}) {
  const context = await browser.newContext({ viewport: { width, height: width === 320 ? 568 : 900 },
    colorScheme: theme, serviceWorkers: "block", ...preferences });
  try {
    const page = await context.newPage();
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    const pending = await showSetup(page, false);
    assert.equal(pending.observed, "off");
    assert.equal(pending.playing, false);

    const awaitingBackup = await showSetup(page, true, false);
    assert.equal(awaitingBackup.observed, "off");
    assert.equal(awaitingBackup.playing, false);
    const complete = await showSetup(page, true);
    const quiet = preferences.reducedMotion === "reduce" || preferences.forcedColors === "active";
    assert.deepEqual(complete, { observed: "on", playing: !quiet,
      decorative: "true", ready: "Your wallet is ready." });
    if (quiet) {
      const hidden = await revealGlow(page).evaluate(node => getComputedStyle(node).display === "none"
        && !node.getAnimations({ subtree: true }).length);
      assert.equal(hidden, true, "quiet preferences suppress the entire decoration");
    } else {
      await captureCompletion(page, width, theme);
      if (width === 1440) await settleCompletion(page, width, theme);
    }

    await page.evaluate(() => { delete globalThis.__messagingView; });
    const next = page.getByRole("button", { name: "Open wallet", exact: true });
    assert.equal(await next.isEnabled(), true);
    await next.press("Enter");
    await page.locator("#panel-overview").waitFor();
    assert.equal(await page.locator(".wallet-reveal-page").count(), 0);
    await settleOverview(page);
    assert.equal(await page.locator(".setup-completion-glow.motion-complete-enter").count(), 0);
  } finally { await context.close(); }
}

try {
  for (const width of [320, 1440]) {
    for (const theme of ["dark", "light"]) await completionCase(width, theme);
  }
  await completionCase(320, "dark", { reducedMotion: "reduce" });
  if (browserName === "chromium") await completionCase(320, "light", { forcedColors: "active" });
  console.log(`Setup completion glow and sparks: native reveal and immediate keyboard Open wallet pass in ${browserName}.`);
} finally { await browser.close(); }
