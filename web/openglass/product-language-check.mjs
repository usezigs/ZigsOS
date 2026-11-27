// Exercise the real entry and navigation controls with a synthetic roster and blocked services.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("product-language");
const browser = await launchTestBrowser();
const button = (root, name) => root.getByRole("button", { name, exact: true });
const focused = locator => locator.evaluate(node => node === document.activeElement);
const visibleAtCenter = locator => locator.evaluate(node => {
  const box = node.getBoundingClientRect();
  return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
});
const privacy = /Account keys stay in this browser.*recovery file.*service can see transaction requests and when you send.*Message text is encrypted for the recipient/s;

async function capture(page, name) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, name + ".png"), animations: "disabled" });
}

async function show(page, tab, empty = false) {
  await page.evaluate(async ({ tab, empty }) => {
    const { state, ui } = await import("/app-state.js");
    if (empty) Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
    ui.tab = tab;
    (await import("/app-loop.js")).draw();
  }, { tab, empty });
}

async function installPasskeyCancellation(page) {
  await page.evaluate(() => {
    window.passkeyAttempts = 0;
    if (!window.PublicKeyCredential) window.PublicKeyCredential = class {};
    Object.defineProperty(navigator, "credentials", { value: {
      async create() {
        window.passkeyAttempts++;
        throw new DOMException("Synthetic platform cancellation", "NotAllowedError");
      },
    } });
  });
}

async function settings(page, selected, suffix) {
  await show(page, "settings", !selected);
  const group = page.getByRole("region", { name: "Messaging", exact: true });
  assert.equal(await group.getByRole("heading", { name: "Messaging", level: selected ? 3 : 2 }).count(), 1);
  await group.locator("summary").getByText("Zcash messaging account", { exact: true }).click();
  assert.ok(await group.getByRole("heading", { name: "Zcash messaging account", level: selected ? 4 : 3 }).isVisible());
  assert.match(await group.innerText(), privacy);
  assert.ok(await button(group, "Recover access").isVisible());
  assert.ok(await button(group, "Create account").isVisible());
  await group.locator("summary").evaluate(node => node.scrollIntoView({ block: "start", behavior: "instant" }));
  await capture(page, `settings-${selected ? "wallet" : "standalone"}-${suffix}`);
}

async function settingsRetry(page, selected, suffix) {
  await show(page, "settings", !selected);
  await installPasskeyCancellation(page);
  await button(page, "Enable passkey protection").press("Enter");
  const retry = button(page, "Retry passkey setup");
  await retry.waitFor();
  await settleOverview(page);
  assert.ok(await focused(retry), "Settings cancellation returns focus to the retry action");
  assert.ok(await visibleAtCenter(retry), "Settings keeps the focused retry action in view");
  assert.match(await page.locator("#banner").innerText(), /Choose Retry passkey setup/);
  await capture(page, `settings-retry-${selected ? "wallet" : "standalone"}-${suffix}`);
}

async function navigation(page, width, suffix) {
  await page.evaluate(async () => {
    (await import("/app-sol.js")).overviewFixtureSol("synced", [], [{ id: "example-proposal", title: "Example proposal" }]);
    (await import("/app-loop.js")).draw();
  });
  if (width <= 760) await page.locator("#wallet-menu").press("Enter");
  const requestsLink = button(page, "Payment requests");
  await requestsLink.press("Enter");
  const requests = page.locator("#panel-requests");
  await requests.getByRole("heading", { name: "Payment requests", exact: true }).waitFor();
  assert.ok(await focused(requests));
  assert.equal(await page.locator("#tab-requests").getAttribute("aria-current"), "page");
  assert.equal(await page.locator("#tab-approvals [aria-label='1 known proposal to approve']").count(), 1);
  await capture(page, "payment-requests-" + suffix);
  await show(page, "overview", true);
  if (width <= 760) await page.locator("#wallet-menu").press("Enter");
  await button(page, "Approvals").press("Enter");
  const approvals = page.locator("#panel-approvals");
  await approvals.getByRole("heading", { name: "Approvals", exact: true }).waitFor();
  assert.ok(await focused(approvals));
  assert.match(await approvals.innerText(), /Proposed payments.*No wallets yet.*review its payment proposals here/s);
  await capture(page, "approvals-" + suffix);
}

async function messaging(page, suffix) {
  await show(page, "chats");
  await page.getByRole("tab", { name: "On-chain messages", exact: true }).click();
  const setup = page.getByRole("region", { name: "Set up Zcash messages" });
  await setup.getByRole("heading", { name: "A small account for your messages", level: 2 }).waitFor();
  assert.ok(await setup.getByRole("heading", { name: "Zcash messaging account", level: 3 }).isVisible());
  assert.match(await setup.innerText(), privacy);
  assert.ok(await button(setup, "Recover access").isVisible());
  await capture(page, "messages-" + suffix);
}

async function filledInvitation(page, suffix) {
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    (await import("/app-engine.js")).setZ({});
    (await import("/app-groups.js")).setDb({});
    Object.assign(state, { wallet: null, seats: {
      1: { uid: "example-device-1", name: "Example first device" },
      2: { uid: "example-device-2", name: "Example second device" },
      3: { uid: "example-device-3", name: "Example third device" },
    } });
    ui.tab = "overview";
    (await import("/app-setup.js")).onLink({ state: "open" });
    (await import("/app-loop.js")).draw();
  });
  await page.getByRole("heading", { name: "Every device slot is taken" }).waitFor();
  const restore = button(page, "Restore from a recovery file");
  assert.equal(await restore.getAttribute("aria-describedby"), "setup-existing-device-recovery");
  assert.match(await page.locator("#setup-existing-device-recovery").innerText(), /Encrypted files .*passphrase.*unencrypted .*as soon as you select it/s);
  await capture(page, "full-invitation-" + suffix);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), restore.press("Enter")]);
  assert.equal(chooser.isMultiple(), false);
  assert.equal(await chooser.element().evaluate(node => node.hidden && !!node.closest(".setup-existing-device")), true);
  await chooser.setFiles([]);
  assert.equal(await page.getByRole("dialog", { name: "Restore a backup" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: /^Join as device/ }).count(), 0);
}

async function checkPasskey(page, business, suffix) {
  await show(page, "overview", true);
  await installPasskeyCancellation(page);
  await page.evaluate(async () => {
    (await import("/app-engine.js")).setZ({});
    (await import("/app-groups.js")).setDb({});
    document.documentElement.dataset.walletPlans = "1";
    const { planState } = await import("/app-plan-state.js");
    planState.campaign = { available: true, claimed: 0, reserved: 0 };
    planState.campaignAt = Date.now();
    (await import("/app-loop.js")).draw();
  });
  await button(page, "Create a wallet").press("Enter");
  await button(page, "Just me").press("Enter");
  await button(page, "This device and two others").press("Enter");
  // The native submit handler ignores an intentional rapid double activation between steps.
  await page.waitForTimeout(430);
  await button(page, "Use this arrangement").press("Enter");
  const plan = page.getByRole("dialog", { name: "Choose your wallet plan" });
  await plan.getByRole("radio", { name: business ? /Business wallet/ : /Individual wallet/ }).check();
  await page.waitForTimeout(430);
  await button(plan, "Use this plan").press("Enter");
  const protect = button(page, "Protect this browser");
  await protect.waitFor();
  await protect.press("Enter");
  const retry = button(page, "Retry passkey setup");
  await retry.waitFor();
  const alert = page.getByRole("alert").filter({ hasText: /Passkey setup was cancelled or timed out/ }).last();
  assert.match(await alert.innerText(), /Choose Retry passkey setup/);
  assert.doesNotMatch(await alert.innerText(), /Skip for now/);
  assert.ok(await retry.isEnabled());
  assert.equal(await button(page, "Skip for now").count(), business ? 0 : 1);
  await settleOverview(page);
  assert.ok(await focused(retry), "cancellation returns focus to the same protection action");
  assert.ok(await visibleAtCenter(retry), "the focused retry remains visible within the setup scroll area");
  await capture(page, `passkey-${business ? "business" : "individual"}-${suffix}`);
  await retry.press("Enter");
  await page.waitForFunction(() => window.passkeyAttempts === 2);
  await retry.waitFor();
  if (!business) {
    const skip = button(page, "Skip for now");
    await skip.press("Enter");
    const back = button(page, "Back to protection");
    await back.waitFor();
    await settleOverview(page);
    assert.ok(await focused(back));
    assert.ok(await visibleAtCenter(back), "the focused action in the Skip warning is visible");
    await capture(page, "passkey-skip-warning-" + suffix);
    await page.keyboard.press("Escape");
    await skip.waitFor();
    await settleOverview(page);
    assert.ok(await focused(skip));
    assert.ok(await visibleAtCenter(skip), "Escape restores a visible Skip action");
  }
  assert.equal(await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    const { secrets, vault, setupProtectionReady } = await import("/app-keystore.js");
    return state.groups.length === 0 && !state.gid && Object.keys(secrets).length === 0
      && !vault && !setupProtectionReady() && ui.createStep === 0;
  }), true, "cancellation and retry create no wallet or share and keep the protection gate closed");
}

async function withContext(viewport, theme, verify) {
  const context = await browser.newContext({ viewport, colorScheme: theme, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    const errors = [], external = [];
    page.on("pageerror", error => errors.push(error.name));
    page.on("request", request => {
      if (new URL(request.url()).origin !== OVERVIEW_ORIGIN) external.push(request.resourceType());
    });
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await verify(page);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
  } finally { await context.close(); }
}

try {
  for (const [width, height] of [[1440, 900], [320, 568]]) {
    for (const theme of ["dark", "light"]) {
      const viewport = { width, height }, suffix = `${width}-${theme}`;
      await withContext(viewport, theme, async page => {
        await settings(page, true, suffix);
        await messaging(page, suffix);
        await navigation(page, width, suffix);
        await settings(page, false, suffix);
      });
      await withContext(viewport, theme, page => filledInvitation(page, suffix));
      for (const business of [false, true])
        await withContext(viewport, theme, page => checkPasskey(page, business, suffix));
      for (const selected of [false, true])
        await withContext(viewport, theme, page => settingsRetry(page, selected, suffix));
    }
  }
  console.log(`${browserName}: product language, navigation, invitation restore and passkey retry passed.`);
} finally { await browser.close(); }
