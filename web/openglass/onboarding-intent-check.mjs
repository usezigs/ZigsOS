// Walk the public Create entry in disposable contexts. No wallet creation or chain calls.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
const output = browserOutput("intent-onboarding");
const button = (p, name) => p.getByRole("button", { name, exact: true });
const errors = [];
async function inspect(page, scene) {
  await settleOverview(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1
    && [...document.querySelectorAll(".dialog")].every(n => n.scrollWidth <= n.clientWidth + 1)),
  scene + " fits its viewport");
  await page.screenshot({ path: resolve(output, scene + ".png"), animations: "disabled" });
}
async function advance(page, label) {
  // Cross the UI's deliberate protection against two taps falling on different steps.
  await page.waitForTimeout(430);
  await button(page, label).press("Enter");
  await settleOverview(page);
}
async function journey(ownership, count, width, height, theme, plans) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", colorScheme: theme });
  const business = plans === "business";
  try {
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.name));
    page.setDefaultTimeout(6000);
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(async ({ theme, plans }) => {
      const { state, ui } = await import("/app-state.js");
      (await import("/app-engine.js")).setZ({});
      (await import("/app-groups.js")).setDb({});
      Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
      ui.tab = "overview";
      Object.assign(document.documentElement.dataset, { theme, walletPlans: plans ? "1" : "0" });
      // Offline campaign snapshot for plan-enabled cases, with no billing mutation.
      const { planState } = await import("/app-plan-state.js");
      planState.campaign = { available: true, claimed: 0, reserved: 0 };
      planState.campaignAt = Date.now();
      (await import("/app-loop.js")).draw();
    }, { theme, plans });
    const label = ownership + "-" + count + "-" + width + "-" + theme + (business ? "-business" : "");
    if (count === 2) await inspect(page, "welcome-" + label);
    await button(page, "Create wallet").press("Enter");
    await page.getByRole("heading", { name: "Who is this wallet for?" }).waitFor();
    await inspect(page, "ownership-" + label);
    await button(page, ownership === "personal" ? "Just me" : "Me and other people").press("Enter");
    if (plans) {
      const plan = page.getByRole("dialog", { name: "Choose your wallet plan" });
      await plan.waitFor();
      if (business) await plan.getByRole("radio", { name: /Business wallet/ }).check();
      else assert.ok(await plan.getByRole("radio", { name: /Individual wallet/ }).isChecked());
      await advance(page, "Continue");
    }
    assert.equal(await button(page, "Protect this browser").count(), 0,
      "the approval choice precedes browser protection");
    if (ownership === "shared") {
      await page.locator("#shared-wallet-name").fill("Example group");
      await page.locator("#people-count").selectOption(String(count));
      await inspect(page, "people-" + label);
      await advance(page, "Choose approval rule");
      if (count === 2) {
        await advance(page, "Use this arrangement");
        assert.ok(await page.getByRole("alert").filter({ hasText: /approval rule/ }).isVisible(),
          "changing the people count requires a fresh choice");
      }
    }
    const policy = page.locator('[data-key="rule-' + count + '-2"]');
    await policy.check();
    await inspect(page, "policy-" + label);
    if (width === 390 && count === 2) {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.evaluate(() => {
        const sheet = [...document.styleSheets].find(sheet => sheet.href?.includes("setup-refinement.css"));
        sheet.insertRule(".intent-policy label strong,.intent-policy .muted { font-size: 200% !important }", sheet.cssRules.length);
      });
      await inspect(page, "enlarged-policy-" + label);
      await page.setViewportSize({ width, height });
    }
    if (count === 2) await page.locator("#g-margin-ack").check();
    await advance(page, "Use this arrangement");
    await page.getByRole("heading", { name: "Get your devices ready", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Have " + count + " separate devices ready", exact: true }).waitFor();
    if (business) {
      assert.ok(await button(page, "Protect this browser").isVisible());
      assert.ok(await button(page, "Skip for now").isVisible());
      assert.equal(await button(page, "Continue to wallet details").count(), 0);
      return;
    }
    if (count === 2 && width === 390) {
      await inspect(page, "preparation-" + label);
      await advance(page, "Back");
      assert.ok(await policy.isChecked(), "returning from protection keeps the rule");
      assert.ok(await page.locator("#g-margin-ack").isChecked(), "the accepted consequence stays with the rule");
      await advance(page, "Use this arrangement");
    }
    await button(page, "Skip for now").press("Enter");
    await button(page, "Continue without protection").press("Enter");
    if (ownership === "personal") await page.locator("#g-name").fill("Example wallet");
    await page.locator("#my-name").fill("Example device");
    await advance(page, "Continue");
    if (plans) await advance(page, "Review wallet setup");
    await button(page, "Start wallet setup").waitFor();
    const summary = page.locator(".setup-review-summary");
    assert.match(await summary.innerText(), new RegExp("2 of " + count));
    assert.ok(await page.getByRole("dialog").getByText(ownership === "shared" ? "Example group" : "Example wallet", { exact: true }).isVisible());
    assert.match(await summary.innerText(), /mainnet/i);
    assert.ok(await button(page, "Start wallet setup").isVisible());
    await inspect(page, "review-" + label);
    await advance(page, "Back");
    await (plans ? page.getByRole("heading", { name: "Review your plan" })
      : page.locator("#my-name")).waitFor();
  } finally { await context.close(); }
}
async function completion() {
  const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    await overviewFixture(context, page, { messaging: true });
    async function formed({ moved = false, missing = false, files = false, wrongNetwork = false, privateSol = false } = {}) {
      await page.evaluate(async ({ moved, missing, files, wrongNetwork, privateSol }) => {
        const { state, ui } = await import("/app-state.js");
        const { setSecrets } = await import("/app-keystore.js");
        const { signPins } = await import("/app-filter.js");
        const { beginGuided, guidedState } = await import("/app-guided-setup.js");
        const { draw } = await import("/app-loop.js");
        globalThis.zigsFileSetup = files ? { panel: () => null } : undefined;
        // Supply synthetic verified records for the current private mode or legacy Zcash-only format.
        state.g.version = privateSol ? 3 : 1;
        if (privateSol) {
          const number = "11111 22222 33333 44444 55555 66666";
          (await import("/app-engine.js")).setZ({ safetyNumber: () => number });
          for (const seat of [1, 2, 3]) {
            Object.assign(state.seats[seat], { uid: "synthetic-device-" + seat, boxPk: "fixture" });
            state.confirm[seat] = { number };
          }
          signPins["version:" + state.gid] = "3";
          const { sol } = await import("/app-sol.js");
          sol.receiveInfo = () => ({ address: "solana-devnet:" + "01".repeat(99),
            network: "Solana Devnet", cluster: "devnet" });
        } else delete signPins["version:" + state.gid];
        state.g.movedTo = moved ? "cd".repeat(10) : null;
        state.wallet = { network: wrongNetwork ? "mainnet" : "testnet", birthday: 4500000, address: missing ? "" : "utest1" + "q".repeat(180) };
        state.seats[1].uid = "synthetic-device";
        state.verify = { 2: { ok: true }, 3: { ok: true } };
        setSecrets({ [state.gid + ":1"]: { uid: "synthetic-device", checkedWallet: JSON.stringify(state.wallet) } });
        ui.receive = false; ui.tab = "overview"; beginGuided(state.gid);
        if (!guidedState().protocolReady) throw new Error("Invalid completion fixture");
        draw();
      }, { moved, missing, files, wrongNetwork, privateSol });
      const reveal = button(page, "Continue to backup options");
      if (await reveal.isVisible()) await reveal.click();
      await settleOverview(page);
    }
    await formed({ files: true });
    assert.equal(await page.locator('[data-key="setup-add-assets"]').count(), 0);
    assert.equal(await page.locator(".setup-destination-value").count(), 0);
    for (const values of [{ moved: true }, { missing: true }, { wrongNetwork: true }]) {
      await formed(values);
      assert.ok(await page.locator('[data-key="setup-add-assets"]').isDisabled());
      assert.equal(await page.locator(".setup-destination-value").count(), 0);
    }
    await formed();
    const value = page.locator(".setup-destination-value");
    assert.equal(await value.innerText(), "utest1" + "q".repeat(180));
    await page.getByText("Which devices can approve?", { exact: true }).click();
    assert.equal(await page.locator(".setup-approval-pairs li").count(), 3);
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async () => { throw new Error("Synthetic clipboard denial"); },
    } }));
    await button(page, "Copy ZEC address").click();
    await page.waitForFunction(() => document.activeElement?.classList.contains("setup-destination-value"));
    assert.equal(await page.evaluate(() => document.getSelection().toString()), await value.innerText());
    await inspect(page, "completion-mobile");
    await page.locator('[data-key="setup-add-assets"]').click();
    await page.getByRole("dialog").waitFor();
    assert.ok(await page.evaluate(async () => (await import("/app-state.js")).ui.receive));
    await page.keyboard.press("Escape");
    await formed({ privateSol: true });
    const assets = page.locator("#setup-receive-network");
    assert.deepEqual(await assets.getByRole("heading").allTextContents(),
      ["Private SOL · Solana Devnet", "Shielded ZEC · Zcash Testnet"]);
    assert.equal(await value.count(), 0);
    await inspect(page, "completion-both-assets-mobile");
    await page.locator('[data-key="setup-add-assets"]').click();
    await page.getByRole("dialog", { name: "Receive your first deposit" }).waitFor();
    await page.keyboard.press("Escape");
    await formed();
    await page.locator('[data-key="setup-security"]').click();
    await page.locator("#panel-recovery").waitFor();
  } finally { await context.close(); }
}
try {
  for (const [width, height, theme] of [[390, 844, "light"], [1440, 900, "dark"]]) {
    for (const ownership of ["personal", "shared"]) for (const count of [2, 3]) {
      await journey(ownership, count, width, height, theme, count === 3);
    }
  }
  await journey("shared", 3, 1440, 900, "dark", "business");
  await completion();
  assert.deepEqual(errors, []);
  console.log("Desktop and mobile intent paths, enlarged policy text and verified-wallet completion actions passed.");
} finally { await browser.close(); }
