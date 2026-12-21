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
async function actionInViewport(action) {
  assert.ok(await action.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth;
  }), "the primary action fits in the viewport");
}
async function inspectReviewContrast(page) {
  const rows = page.locator(".setup-review-summary :is(.review-row-label, .review-row-value)");
  const contrast = await rows.evaluateAll(nodes => {
    const luminance = color => {
      const rgb = color.match(/\d+/g).slice(0, 3).map(value => Number(value) / 255);
      const linear = rgb.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
      return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
    };
    return nodes.map(node => {
      let surface = node;
      while (surface && !getComputedStyle(surface).backgroundColor.startsWith("rgb(")) {
        surface = surface.parentElement;
      }
      if (!surface) return 0;
      const text = luminance(getComputedStyle(node).color);
      const fill = luminance(getComputedStyle(surface).backgroundColor);
      return (Math.max(text, fill) + .05) / (Math.min(text, fill) + .05);
    });
  });
  assert.ok(contrast.length >= 6 && contrast.every(value => value >= 4.5),
    "review text and metadata meet 4.5:1 in the rendered theme");
}
async function advance(page, label) {
  // Cross the UI's deliberate protection against two taps falling on different steps.
  await page.waitForTimeout(430);
  await button(page, label).press("Enter");
  await settleOverview(page);
}
async function chooseRadio(page, radio) {
  await radio.click();
  await settleOverview(page);
  await radio.and(page.locator(":checked")).waitFor();
}
async function checkRuleHelp(page, n, t, shared = false) {
  const help = page.locator(".rule-help");
  const text = await help.locator("#rule-help-text").innerText();
  const wording = new Map([
    ["1:1", "This device alone can approve each payment."],
    ["2:1", "Either device can approve a payment on its own."],
    ["2:2", "Each payment needs approval from both devices."],
    ["2:null", "Choose how many of the 2 devices must approve each payment."],
    ["3:2", "Each payment needs approval from any 2 of 3 devices."],
    ["4:2", "Each payment needs approval from any 2 of 4 devices."],
    ["4:3", "Each payment needs approval from any 3 of 4 devices."],
  ]);
  const group = shared && t !== null ? "Use one device per person. " : "";
  assert.equal(text, group + wording.get(n + ":" + t));
  assert.equal(await help.locator("svg polygon").count(), n);
  assert.equal(await help.locator(".zigs-emblem3d-plate-lit").count(), t ?? 0);
  assert.equal(await help.locator(".zigs-emblem3d-ember").count(), 0);
}
async function personalRules(page, width, label, capturePresets) {
  const choices = page.locator('input[name="intent-policy"]');
  const configuration = page.locator(".intent-rule-configuration");
  const illustration = configuration.locator(":scope > .intent-rule-preview");
  const counts = configuration.locator(":scope > .intent-rule-counts");
  const devices = counts.getByRole("spinbutton", { name: "Devices", exact: true });
  const approvals = counts.getByRole("spinbutton", { name: "Approvals needed", exact: true });
  const preset = (n, t) => page.locator('[data-key="rule-' + n + '-' + t + '"]');
  const custom = page.getByRole("radio", { name: "Custom configuration" });
  const acknowledge = page.locator("#g-margin-ack");
  const expectRule = async (n, t) => {
    await configuration.locator('[data-rule-preview="' + n + ':' + t + '"]').waitFor();
    assert.equal(await counts.locator("#g-n").inputValue(), String(n));
    assert.equal(await counts.locator("#g-t").inputValue(), String(t));
    assert.equal(await illustration.locator(".security-node").count(), n);
    assert.equal(await illustration.locator(".example-selected").count(), t);
    if (n > 1) {
      const explanation = await illustration.innerText();
      assert.ok(explanation.includes("All " + n + " devices must join setup"));
      assert.match(explanation, n === t ? /payments pause/ : /can (still )?approve/);
    }
    await checkRuleHelp(page, n, t);
  };

  assert.equal(await choices.count(), 4);
  for (const [n, t] of [[1, 1], [2, 2], [3, 2]]) {
    await chooseRadio(page, preset(n, t));
    await expectRule(n, t);
    assert.ok(await counts.isHidden(), "presets show a fixed rule and a Custom option");
    if (capturePresets) await inspect(page, "presets-" + t + "-of-" + n + "-" + label);
  }

  await chooseRadio(page, custom);
  assert.match(await counts.locator("#g-n-help").innerText(), /1 to 7 devices/);
  assert.match(await counts.locator("#g-t-help").innerText(), /1 to the device count/);
  await devices.press("ArrowUp");
  await expectRule(4, 2);
  assert.ok(await custom.isChecked(), "keyboard editing retains the custom rule");
  assert.ok(await devices.evaluate(node => node === document.activeElement),
    "changing the selected rule does not move focus from the edited field");
  await approvals.press("ArrowUp");
  await expectRule(4, 3);
  await inspect(page, "custom-" + label);

  // Both choices for reaching Custom use the same counters.
  await chooseRadio(page, preset(3, 2));
  await chooseRadio(page, custom);
  await expectRule(3, 2);
  assert.ok(await devices.isEditable() && await approvals.isEditable());
  const layout = await configuration.evaluate(node => {
    const choices = node.parentElement.querySelector(".intent-rules").getBoundingClientRect();
    const config = node.getBoundingClientRect();
    const diagram = node.querySelector(".intent-rule-preview").getBoundingClientRect();
    const controls = node.querySelector(".intent-rule-counts").getBoundingClientRect();
    return {
      besideChoices: config.left >= choices.right - 1,
      belowChoices: config.top >= choices.bottom - 1,
      belowDiagram: controls.top >= diagram.bottom - 1,
    };
  });
  assert.ok(layout.belowDiagram, "both counters are beneath the device illustration");
  assert.ok(width >= 800 ? layout.besideChoices : layout.belowChoices,
    "configuration sits beside the presets on desktop and underneath on mobile");

  if (capturePresets) {
    await chooseRadio(page, preset(2, 2));
    await expectRule(2, 2);
    await advance(page, "Use this arrangement");
    assert.match(await page.getByRole("alert").innerText(), /one lost device/i,
      "the edited layout preserves the unanimous-rule acknowledgment");
    await acknowledge.check();
    await chooseRadio(page, custom);
    await button(page, "More devices").press("Enter");
    await expectRule(3, 2);
    assert.ok(await custom.isChecked());
    assert.equal(await acknowledge.isChecked(), false, "changing the rule clears earlier consent");
    await chooseRadio(page, preset(2, 2));
    await expectRule(2, 2);
    assert.equal(await acknowledge.isChecked(), false, "returning to unanimity requires fresh consent");
    await chooseRadio(page, custom);
    await button(page, "Fewer approvals needed").press("Enter");
    await expectRule(2, 1);
    assert.ok(await custom.isChecked());
    assert.match(await page.locator("#margin-text").innerText(), /can spend all funds/i);
    await approvals.fill("3");
    assert.equal(await illustration.getAttribute("data-rule-preview"), "invalid");
    assert.match(await page.locator("#rule-help-text").innerText(), /^Choose 1 to 7 devices/);
    assert.equal(await page.locator(".rule-help .zigs-emblem3d-plate-lit").count(), 0);
    await advance(page, "Use this arrangement");
    assert.ok(await configuration.isVisible(), "an approval count above the number of devices blocks continuation");
    assert.ok(await page.getByRole("alert").isVisible());
  }
}
async function journey(ownership, count, width, height, theme, plans) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", colorScheme: theme });
  const revisit = plans === "revisit";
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
      ui.privateServed = true;
      Object.assign(document.documentElement.dataset, { theme, walletPlans: plans ? "1" : "0" });
      // Offline campaign snapshot for plan-enabled cases, with no billing mutation.
      const { planState } = await import("/app-plan-state.js");
      planState.campaign = { available: true, claimed: 0, reserved: 0 };
      planState.campaignAt = Date.now();
      (await import("/app-loop.js")).draw();
    }, { theme, plans });
    const label = ownership + "-" + count + "-" + width + "-" + theme + (revisit ? "-revisit" : "");
    if (count === 2) await inspect(page, "welcome-" + label);
    await button(page, "Create a wallet").press("Enter");
    await page.getByRole("heading", { name: "Who is this wallet for?" }).waitFor();
    await inspect(page, "ownership-" + label);
    await button(page, ownership === "personal" ? "Just Me" : "My Team").press("Enter");
    if (plans) {
      const plan = page.getByRole("dialog", { name: "Choose your wallet plan" });
      await plan.waitFor();
      const enterprise = plan.getByRole("region", { name: "Business", exact: true });
      assert.ok(await enterprise.getByText("For organizations. Set up with our sales team.", { exact: true }).isVisible());
      assert.equal(await enterprise.getByRole("link", { name: /Explore Business example/ }).getAttribute("href"),
        "/workspace.html#enterprise");
      assert.equal(await plan.getByRole("radio").count(), 1, "new wallets start on Individual");
      const individualPlan = plan.getByRole("radio", { name: /Personal wallet/ });
      assert.ok(await individualPlan.isChecked());
      assert.ok(await plan.getByRole("checkbox", { name: /Add Pro/ }).isDisabled());
      await inspect(page, "plan-" + label);
      if (revisit) {
        await advance(page, "Back");
        await button(page, "My Team").press("Enter");
        await individualPlan.and(page.locator(":checked")).waitFor();
        assert.equal(await plan.getByRole("radio", { name: /Business wallet/ }).count(), 0);
        assert.ok(await enterprise.getByRole("link", { name: "Contact sales" }).isVisible());
      }
      await advance(page, "Use this plan");
    }
    assert.equal(await button(page, "Protect this device").count(), 0,
      "the approval choice precedes device protection");
    if (ownership === "shared") {
      await page.locator("#people-count").selectOption(String(count));
      await inspect(page, "people-" + label);
      await advance(page, "Choose approval rule");
      if (count === 2) {
        await checkRuleHelp(page, count, null, true);
        await advance(page, "Use this arrangement");
        assert.ok(await page.getByRole("alert").filter({ hasText: /approval rule/ }).isVisible(),
          "changing the people count requires a fresh choice");
      }
    }
    await page.locator('input[name="intent-policy"]').first().waitFor();
    assert.equal(await page.getByRole("textbox", { name: "Wallet name" }).count(), 0);
    assert.equal(await page.getByRole("combobox").count(), 0);
    if (ownership === "personal") await personalRules(page, width, label, count === 2);
    const preset = page.locator('[data-key="rule-' + count + '-2"]');
    await chooseRadio(page, preset);
    await checkRuleHelp(page, count, 2, ownership === "shared");
    // Return the same numeric combination through a real counter edit to verify
    // that the explicitly edited rule survives moving forward and back.
    const edited = ownership === "personal" && width === 390 && count === 2;
    const policy = edited ? page.getByRole("radio", { name: "Custom configuration" }) : preset;
    if (edited) {
      await page.locator('[data-rule-preview="2:2"]').waitFor();
      await chooseRadio(page, policy);
      await button(page, "Fewer approvals needed").press("Enter");
      await page.locator('[data-rule-preview="2:1"]').waitFor();
      await button(page, "More approvals needed").press("Enter");
      await page.locator('[data-rule-preview="2:2"]').waitFor();
      assert.ok(await policy.isChecked());
    }
    await inspect(page, "policy-" + label);
    if (width === 390 && count === 2) {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.evaluate(() => {
        const sheet = [...document.styleSheets].find(sheet => sheet.href?.includes("setup-refinement.css"));
        sheet.insertRule(".intent-policy label strong,.intent-policy .muted, .intent-approval-example :is(h4, p, strong, .small) { font-size: 200% !important }", sheet.cssRules.length);
      });
      await inspect(page, "enlarged-policy-" + label);
      await page.setViewportSize({ width, height });
    }
    if (count === 2) await page.locator("#g-margin-ack").check();
    await advance(page, "Use this arrangement");
    await page.getByRole("heading", { name: "Get your devices ready", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Have " + count + " separate devices ready", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Protect this device with a passkey", exact: true }).waitFor();
    assert.ok(await page.getByText(/encrypts the signing access stored in this browser/).isVisible());
    const protect = button(page, "Protect this device");
    assert.ok(await protect.isVisible());
    if (width === 390 && count === 2) {
      await actionInViewport(protect);
      const learn = page.locator("details").filter({ has: page.getByText("How passkey protection works", { exact: true }) });
      assert.equal(await learn.evaluate(node => node.open), false);
      await learn.locator("summary").press("Enter");
      assert.equal(await learn.evaluate(node => node.open), true, "keyboard can expand passkey guidance");
      await learn.locator("summary").press("Enter");
    }
    if (revisit) {
      assert.ok(await button(page, "Skip for now").isVisible());
      assert.equal(await button(page, "Continue to review").count(), 0);
    }
    if (count === 2 && width === 390) {
      await inspect(page, "preparation-" + label);
      await advance(page, "Back");
      assert.ok(await policy.isChecked(), "returning from protection keeps the rule");
      assert.ok(await page.locator("#g-margin-ack").isChecked(), "the accepted consequence stays with the rule");
      await advance(page, "Use this arrangement");
    }
    await page.locator("#my-name").fill("Example device");
    assert.ok(await page.locator('[data-protection-visual="idle"]').isVisible());
    assert.equal(await page.locator('input[name="g-network"], select[name="g-network"]').count(), 0);
    await button(page, "Skip for now").press("Enter");
    await page.getByRole("dialog", { name: "Continue without passkey protection?" }).waitFor();
    if (count === 2) await inspect(page, "skip-" + label);
    await button(page, "Continue without protection").press("Enter");
    const review = page.locator(".intent-review");
    await review.waitFor();
    const createWallet = page.getByRole("dialog").getByRole("button", { name: "Start wallet setup", exact: true });
    assert.equal(await page.getByRole("heading", { name: "Review your plan", exact: true }).count(), 0);
    const summary = review.locator(".setup-review-summary");
    assert.match(await summary.innerText(), new RegExp("2 of " + count));
    const walletName = page.getByRole("textbox", { name: "Wallet name" });
    const named = ownership === "shared" ? "Example group" : "Example wallet";
    await settleOverview(page);
    await walletName.fill("");
    const notice = review.locator("#wallet-name-note");
    assert.equal(await walletName.getAttribute("aria-describedby"), "wallet-name-note");
    assert.ok((await notice.innerText()).includes(ownership === "shared" ? "Shared wallet" : "My wallet"));
    await page.evaluate(async () => {
      const { state } = await import("/app-state.js");
      state.groups.push({ id: "local-example", name: "Example duplicate" });
    });
    await walletName.fill(" example DUPLICATE ");
    assert.match(await notice.innerText(), /saved wallet already uses/);
    await page.evaluate(async () => {
      const { state } = await import("/app-state.js");
      state.groups = state.groups.filter(g => g.id !== "local-example");
    });
    await walletName.fill(named);
    assert.equal(await notice.textContent(), "");
    await page.waitForFunction(async (name) => {
      const { ui } = await import("/app-state.js");
      return document.querySelector("#g-name")?.value === name && ui.createDraft?.name === name;
    }, named);
    assert.match(await summary.innerText(), /mainnet/i);
    assert.match(await summary.innerText(), /private Solana/i);
    assert.match(await summary.innerText(), /No passkey protection/i);
    await inspectReviewContrast(page);
    assert.equal(await review.locator(".security-node").count(), 0, "review does not repeat the approval illustration");
    // Keep loss and privacy disclosures in the reading order ahead of the final action.
    await createWallet.scrollIntoViewIfNeeded();
    await actionInViewport(createWallet);
    if (await createWallet.isEnabled()) await createWallet.click({ trial: true });
    if (plans) {
      const planSummary = review.getByRole("region", { name: "Wallet plan" });
      assert.match(await planSummary.innerText(), /Individual wallet[\s\S]*Free \(0.1 SOL waived for launch\)/);
    }
    assert.equal(await button(page, "Create business profile").count(), 0);
    assert.ok(await createWallet.isEnabled());
    await inspect(page, "review-" + label);
    const details = review.locator(".setup-review-information");
    assert.ok(await details.evaluate(node => !node.open));
    await details.locator('[data-key="review-setup-details"]').click();
    assert.ok(await details.locator(":scope > dl.kv").getByText("Example device", { exact: true }).isVisible());
    await details.locator('[data-key="review-setup-details"]').click();
    if (width === 390) {
      await page.setViewportSize({ width: 320, height: 568 });
      await inspect(page, "review-small-" + label);
      await createWallet.scrollIntoViewIfNeeded();
      await actionInViewport(createWallet);
    }
    await advance(page, "Back");
    await page.locator("#my-name").waitFor();
    assert.equal(await page.locator("#my-name").inputValue(), "Example device");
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
        const address = missing ? "" : "utest1" + (privateSol ? "p" : "q").repeat(180);
        state.wallet = { network: wrongNetwork ? "mainnet" : "testnet", birthday: 4500000, address };
        state.seats[1].uid = "synthetic-device";
        const signPk = "11".repeat(32);
        state.seats[1].signPk = signPk;
        state.verify = { 2: { ok: true }, 3: { ok: true } };
        setSecrets({ [state.gid + ":1"]: { uid: "synthetic-device", checkedWallet: JSON.stringify(state.wallet),
          ...(privateSol ? { signPk, signSk: "synthetic-not-used" } : {}) } });
        ui.receive = false; ui.tab = "overview"; beginGuided(state.gid);
        if (!guidedState().protocolReady) throw new Error("Invalid completion fixture");
        draw();
      }, { moved, missing, files, wrongNetwork, privateSol });
      assert.equal(await page.locator(".wallet-reveal").count(), 0,
        "an unverified wallet or outstanding backup step cannot jump to the reveal");
      await settleOverview(page);
    }
    await formed({ files: true });
    assert.equal(await page.locator('[data-key="setup-add-assets"]').count(), 0,
      "completion does not introduce a separate first-deposit handoff");
    for (const values of [{ moved: true }, { missing: true }, { wrongNetwork: true }]) {
      await formed(values);
      assert.equal(await page.locator(".setup-destination-value").count(), 0,
        "completion does not expose an unverified destination");
      assert.equal(await page.locator('[data-key="setup-add-assets"]').count(), 0);
    }
    await formed();
    await page.getByText("Recovery progress and limits", { exact: true }).click();
    assert.match(await page.locator(".guided-recovery-progress").innerText(), /0 of 3 devices/);
    assert.ok(await page.getByRole("heading", { name: "Backup & recovery", exact: true }).isVisible(),
      "completion retains recovery guidance");
    await inspect(page, "completion-mobile");
    await formed({ privateSol: true });
    assert.equal(await page.locator('[data-key="setup-add-assets"]').count(), 0);
    assert.equal(await page.locator(".setup-destination-value").count(), 0);
    await inspect(page, "completion-both-assets-mobile");
    await page.locator('[data-key="completion-continue"]').click();
    await page.getByRole("alert").filter({ hasText: /No recovery file saved/ }).waitFor();
    await button(page, "Continue anyway").click();
    const preview = page.locator(".wallet-reveal");
    await preview.getByRole("heading", { name: "Meet your new wallet", exact: true }).waitFor();
    const artwork = preview.locator(".wallet-leather-mark");
    assert.equal(await artwork.getAttribute("aria-hidden"), "true");
    await artwork.locator(".wallet-leather-still").waitFor();
    assert.ok(!await artwork.evaluate(node => node.getAnimations({ subtree: true }).length));
    await inspect(page, "wallet-reveal-mobile");
    await button(page, "Open wallet").press("Enter");
    await page.locator("#panel-overview").waitFor();
    await page.locator('[data-key="overview-receive"]').click();
    await page.getByRole("dialog", { name: "Receive", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#tabbar-more").click();
    await button(page, "Show Security and Recovery").click();
    await page.locator("#tab-recovery").click();
    await page.locator("#panel-recovery").waitFor();
  } finally { await context.close(); }
}
try {
  for (const [width, height, theme] of [[390, 844, "light"], [1440, 900, "dark"]]) {
    for (const ownership of ["personal", "shared"]) for (const count of [2, 3]) {
      await journey(ownership, count, width, height, theme, count === 3);
    }
  }
  await journey("shared", 3, 1440, 900, "dark", "revisit");
  await completion();
  assert.deepEqual(errors, []);
  console.log("Desktop and mobile intent paths, compact wallet and plan review, enlarged policy text and verified-wallet completion actions passed.");
} finally { await browser.close(); }
