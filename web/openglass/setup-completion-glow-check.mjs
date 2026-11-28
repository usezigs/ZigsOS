// The native setup and reveal render with local synthetic device facts.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

const output = browserOutput("setup-completion-glow"), browser = await launchTestBrowser();

async function showSetup(page, complete) {
  return page.evaluate(async (complete) => {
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
      publicKeyPackage: {}, checkedWallet: complete ? JSON.stringify(wallet) : null,
    }])));
    setGkeys({ [g.id]: "synthetic" });
    const record = (await import("/guided-setup-model.js")).emptyGuidedRecord();
    localStorage.setItem("zf-guided-setup:" + g.id, JSON.stringify(record));
    ui.create = false; ui.tab = "overview"; ui.localDevicesReview = null;
    globalThis.__messagingView = () => guidedSetupView();
    (await import("/app-loop.js")).draw();
    const glow = document.querySelector(".wallet-reveal .setup-completion-glow");
    const controller = document.querySelector("[data-motion-watch=setup]");
    return { observed: controller?.getAttribute("data-motion-value"),
      playing: glow?.classList.contains("motion-complete-enter") ?? false,
      decorative: glow?.getAttribute("aria-hidden"),
      ready: document.querySelector(".wallet-reveal-page")?.dataset.onboardingStatus };
  }, complete);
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

    const complete = await showSetup(page, true);
    const quiet = preferences.reducedMotion === "reduce" || preferences.forcedColors === "active";
    assert.deepEqual(complete, { observed: "on", playing: !quiet,
      decorative: "true", ready: "Your wallet is ready." });
    if (!quiet) {
      const visible = await page.locator(".wallet-reveal .setup-completion-glow").evaluate(node => {
        const active = node.getAnimations().find(x => x.animationName === "setup-completion-glow");
        if (!active) throw new Error("Missing completion animation on the decorative mark");
        active.pause(); active.currentTime = 85;
        for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
          const style = getComputedStyle(ancestor);
          if (Number(style.opacity) === 0 || style.visibility === "hidden") return false;
        }
        return true;
      });
      assert.equal(visible, true, "the glow remains visible through its ancestors");
      await page.screenshot({ path: resolve(output, `reveal-${width}-${theme}.png`) });
    }

    const next = page.getByRole("button", { name: "Continue to backup options", exact: true });
    assert.equal(await next.isEnabled(), true);
    await next.press("Enter");
    await page.waitForFunction(() => document.activeElement?.dataset.key === "setup-completion-title");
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
  console.log(`Setup completion glow: native reveal and immediate keyboard Continue pass in ${browserName}.`);
} finally { await browser.close(); }
