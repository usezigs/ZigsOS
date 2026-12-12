// Native balance explainers with synthetic assets and blocked external requests.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
const output = browserOutput("balance-privacy");
const keys = { ironwood: "What’s private about private ZEC?", rings: "What’s private about private SOL?" };
const trigger = (page, kind) => page.getByRole("button", { name: keys[kind], exact: true });
const dialog = (page, kind) => page.locator(`[data-balance-privacy-dialog="${kind}"]`);
const step = (panel, index) => panel.locator(`[data-privacy-step="${index}"]`);
const play = (panel) => panel.locator("[data-privacy-play]");
const stage = (panel) => panel.locator("[data-privacy-stage]");
const scene = (panel) => panel.locator("[data-balance-privacy-art]");
const draw = (page) => page.evaluate(async () => (await import("/app-loop.js")).draw());
const focused = (node) => node.evaluate(el => el === document.activeElement);
const hit = (node) => node.evaluate(el => {
  const box = el.getBoundingClientRect();
  return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
});

async function mode(page, next, theme) {
  await page.evaluate(async ({ next, theme }) => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { overviewFixtureSol, overviewFixturePlain } = await import("/app-sol.js");
    const { curChain } = await import("/app-chain.js");
    const g = state.g;
    g.network = next === "testnet" ? "testnet" : "mainnet";
    signPins["confirmednet:" + g.id] = g.network;
    signPins["solmode:" + g.id] = next === "plain" ? "mainnet-plain" : "mainnet-private";
    ui.privateServed = next === "private";
    ui.balanceScope = "all";
    overviewFixturePlain(next === "plain");
    if (next !== "plain") overviewFixtureSol();
    const c = curChain();
    if (c) Object.assign(c.bal, { spendable: 234567891, pending: 3125 });
    document.documentElement.dataset.theme = theme;
    (await import("/app-loop.js")).draw();
  }, { next, theme });
}

async function contextFor({ width, height, theme, reducedMotion, forcedColors = "none" }) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, reducedMotion,
    forcedColors, hasTouch: width < 500, serviceWorkers: "block" });
  const badRequests = [], errors = [];
  context.on("request", (request) => {
    if (!request.url().startsWith(OVERVIEW_ORIGIN + "/") || request.method() !== "GET") badRequests.push(request.method());
  });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on("pageerror", error => errors.push(error.name));
  await overviewFixture(context, page, { messaging: true });
  await mode(page, "testnet", theme);
  return { context, page, badRequests, errors };
}

async function capture(page, label) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${label}.png`), animations: "disabled",
    mask: [page.locator(".qr,.secret-link,.safety,.addr-full")] });
}

async function open(page, kind, touch = false) {
  const entry = trigger(page, kind);
  await entry.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await settleOverview(page);
  if (touch) await entry.tap();
  else await entry.press("Enter");
  const panel = dialog(page, kind);
  const close = panel.getByRole("button", { name: "Close privacy explainer", exact: true });
  await close.waitFor();
  assert.ok(await focused(close) && await hit(close), "Opening places visible focus in the panel");
  assert.ok(await hit(panel.locator(".balance-privacy-intro")), "The takeaway sits in the first viewport");
  assert.ok(await scene(panel).evaluate((node) => {
    const box = node.getBoundingClientRect();
    return Math.abs(box.width - box.height) <= 2 && box.width >= 260
      && box.top >= 0 && box.bottom <= innerHeight + 1;
  }), "The first view contains a large, complete square scene");
  assert.equal(await panel.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
  assert.equal(await stage(panel).getAttribute("data-privacy-stage"), "0");
  return panel;
}

async function manual(device) {
  const { width, theme, reducedMotion, forcedColors } = device;
  const { context, page, badRequests, errors } = await contextFor(device);
  try {
    await trigger(page, "ironwood").waitFor();
    await trigger(page, "rings").waitFor();
    assert.equal(await page.locator("[data-balance-privacy-dialog]").count(), 0);
    const balances = () => page.locator("#wallet-asset-rows .asset-balance-block").allTextContents();
    const original = await balances();
    assert.match(original.join(" "), /2\.34567891.*0\.00003125/s);
    const label = `${width}-${theme}-${forcedColors || reducedMotion}`;
    for (const kind of ["ironwood", "rings"]) {
      // open() centers the trigger. Capture the position at activation, after any tap scrolling.
      await trigger(page, kind).evaluate(el => {
        el.addEventListener("click", () => { window.scrollAtOpen = scrollY; },
          { capture: true, once: true });
      });
      const panel = await open(page, kind, width < 500 && theme === "light");
      const scroll = await page.evaluate(() => window.scrollAtOpen);
      assert.ok(Number.isFinite(scroll), "Captured the position when the trigger was activated");
      assert.ok(Math.abs(await page.evaluate(() => scrollY) - scroll) <= 1, "Opening keeps the Overview in place");
      const intro = await panel.locator(".balance-privacy-intro").innerText();
      assert.match(intro, kind === "ironwood" ? /sender, recipient, amount and memo/ : /asset and amount.*addresses stay public/s);
      assert.equal(await panel.locator(".balance-privacy-example-label").innerText(), "Example payment");
      await capture(page, `${label}-${kind}-open`);
      if (reducedMotion === "reduce" || forcedColors === "active") {
        assert.equal(await play(panel).getAttribute("aria-disabled"), "true");
      } else {
        await panel.getByRole("button", { name: "Pause playback", exact: true }).press("Enter");
      }
      await step(panel, 1).press("Enter");
      assert.equal(await stage(panel).getAttribute("data-privacy-stage"), "1");
      assert.equal(await step(panel, 1).getAttribute("aria-pressed"), "true");
      assert.equal(await step(panel, 0).getAttribute("aria-pressed"), "false");
      assert.match(await stage(panel).innerText(), kind === "ironwood"
        ? /(?:proof.*(?:verify|check)|(?:verify|check).*proof)/is
        : /(?:asset.*amount|amount.*asset).*?(?:hidden|encrypted).*?addresses.*?public/is);
      assert.equal(await scene(panel).getAttribute("data-packet-state"), "sealed");
      assert.deepEqual(await scene(panel).locator('[data-privacy-field="private"]').allTextContents(),
        kind === "ironwood" ? ["Sender", "Recipient", "Amount", "Memo"] : ["Asset", "Amount"]);
      if (width === 320) assert.ok(await hit(scene(panel).locator('[data-privacy-field="private"]').first()),
        "The changing privacy fields stay readable after a manual step on a short handset");
      if (kind === "rings") {
        for (const endpoint of ["sender", "destination"]) {
          assert.match(await scene(panel).locator(`[data-scene-node="${endpoint}"]`).innerText(), /Public address/);
        }
      }
      if (reducedMotion === "reduce" || forcedColors === "active") {
        assert.equal(await scene(panel).evaluate(el => el.getAnimations({ subtree: true }).length), 0);
      }
      if (width === 320) await capture(page, `${label}-${kind}-step-2`);
      await draw(page);
      assert.equal(await stage(panel).getAttribute("data-privacy-stage"), "1", "Redraw retains the example state");
      assert.ok(await focused(step(panel, 1)), "Redraw retains focus");
      await step(panel, 2).press("Enter");
      assert.match(await stage(panel).innerText(), kind === "ironwood" ? /transaction and its fee/ : /recipient.*asset and amount stay encrypted/is);
      assert.equal(await scene(panel).getAttribute("data-packet-state"), kind === "ironwood" ? "proof" : "sealed");
      assert.deepEqual(await scene(panel).locator('[data-privacy-field="public"]').allTextContents(),
        kind === "ironwood" ? ["Proof", "Fee"] : []);
      if (kind === "rings") assert.match(await panel.locator(".balance-privacy-boundary").innerText(), /deposits and withdrawals show the asset and amount/i);
      await step(panel, 0).press("Enter");
      const detail = panel.getByText("What wallet members and services can see", { exact: true });
      await detail.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
      await detail.press("Enter");
      assert.match(await panel.locator(".balance-privacy-details").innerText(), kind === "ironwood" ? /private invite link/ : /on your device/);
      if (width < 500) assert.ok(await hit(panel.getByRole("button", { name: "Close privacy explainer" })),
        "The Close control stays reachable while reading the expanded disclosure");
      await detail.press("Escape");
      await panel.waitFor({ state: "detached" });
      await settleOverview(page);
      assert.ok(Math.abs(await page.evaluate(() => scrollY) - scroll) <= 1, "Closing returns to the original Overview position");
      assert.ok(await focused(trigger(page, kind)) && await hit(trigger(page, kind)), "Escape restores a visible balance control");
      assert.deepEqual(await balances(), original);
    }
    assert.deepEqual(badRequests, []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

async function playbackAndGates() {
  const { context, page, errors } = await contextFor({ width: 1440, height: 900, theme: "dark", reducedMotion: "no-preference" });
  try {
    const panel = await open(page, "rings");
    const pause = panel.getByRole("button", { name: "Pause playback", exact: true });
    await pause.waitFor();
    await panel.locator('[data-privacy-stage="1"]').waitFor();
    assert.ok(await scene(panel).locator(".balance-privacy-packet").evaluate((packet) => packet.getAnimations()
      .some(animation => animation.effect.getKeyframes().filter(frame => frame.transform).length >= 3)),
    "Playback animates the capsule along a path through the ring");
    await pause.press("Enter");
    const resume = panel.getByRole("button", { name: "Play example", exact: true });
    await resume.waitFor();
    await draw(page);
    await panel.locator('[data-privacy-stage="2"]').waitFor({ timeout: 5700 }).then(
      () => assert.fail("Paused playback advanced to the next step"),
      error => assert.equal(error.name, "TimeoutError"),
    );
    assert.equal(await stage(panel).getAttribute("data-privacy-stage"), "1");
    await resume.press("Enter");
    assert.equal(await stage(panel).getAttribute("data-privacy-stage"), "1", "Playback resumes at the selected step");
    await panel.locator('[data-privacy-stage="2"]').waitFor();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await panel.locator('[data-privacy-play][aria-disabled="true"][hidden]').waitFor({ state: "attached" });
    assert.ok(await focused(step(panel, 2)), "A live motion preference moves focus to the selected manual step");
    assert.equal(await scene(panel).evaluate(el => el.getAnimations({ subtree: true }).length), 0);
    await step(panel, 2).press("Enter");
    assert.equal(await stage(panel).getAttribute("data-privacy-stage"), "2");
    await panel.getByRole("button", { name: "Close privacy explainer", exact: true }).press("Enter");
    await panel.waitFor({ state: "detached" });
    await mode(page, "private", "dark");
    await trigger(page, "rings").waitFor();
    const mainnet = await open(page, "rings");
    await mode(page, "plain", "dark");
    await mainnet.waitFor({ state: "detached" });
    assert.equal(await trigger(page, "rings").count(), 0, "Public Solana never offers the Rings explainer");
    assert.ok(await trigger(page, "ironwood").isVisible());
    await mode(page, "unsupported", "dark");
    assert.equal(await trigger(page, "rings").count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

try {
  await manual({ width: 320, height: 568, theme: "light", reducedMotion: "no-preference" });
  await manual({ width: 320, height: 568, theme: "dark", reducedMotion: "reduce" });
  await manual({ width: 1440, height: 900, theme: "light", reducedMotion: "reduce" });
  await manual({ width: 1440, height: 900, theme: "dark", reducedMotion: "no-preference" });
  if (browserName === "chromium") await manual({ width: 390, height: 650, theme: "light", forcedColors: "active" });
  await playbackAndGates();
  console.log(`${browserName}: balance privacy explainers verified at phone and desktop sizes, both themes, with manual and timed playback.`);
} finally { await browser.close(); }
