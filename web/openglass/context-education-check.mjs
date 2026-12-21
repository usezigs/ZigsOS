// Run the contextual lessons against the native views. All records and values are synthetic.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("context-education");
const browser = await launchTestBrowser();
const draw = page => page.evaluate(async () => (await import("/app-loop.js")).draw());
const button = (page, name) => page.getByRole("button", { name, exact: true });
const focused = node => node.evaluate(element => element === document.activeElement);
const hittable = node => node.evaluate(element => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
});
const disclosure = (page, placement) => page.locator(`[data-context-lesson="${placement}"]`);
const selected = lesson => lesson.locator("[data-lesson-choice][aria-pressed=true]");
const verifyPlayback = process.env.ZIGS_CONTEXT_PLAYBACK === "1";
const verifyVisibilityOnly = process.env.ZIGS_ZEC_VISIBILITY_ONLY === "1";
const passed = [];

async function picture(page, name) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}.png`), animations: "disabled",
    mask: [page.locator(".qr,.safety,.secret-link,.receive-address-preview,.receive-full-address,.addr-full,input[type=password]")] });
}

async function openExample(page, placement, secondChoice, name, { capture = true } = {}) {
  const lesson = disclosure(page, placement);
  const summary = lesson.locator(":scope > summary");
  await summary.waitFor();
  assert.equal(await lesson.getAttribute("open"), null);
  assert.equal(await lesson.locator(".hw-lesson-art").count(), 0, "The first offer mounts no artwork");
  if (capture) await picture(page, name + "-collapsed");
  await summary.press("Space");
  const play = button(lesson, "Play example");
  await play.waitFor();
  assert.ok(await focused(summary), "Expanding the lesson keeps native focus on its summary");
  const choice = button(lesson, secondChoice);
  await choice.press("Enter");
  assert.equal(await selected(lesson).innerText(), secondChoice);
  if (capture) await picture(page, name + "-expanded");
  await choice.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  assert.ok(await hittable(choice));
  await draw(page);
  await settleOverview(page);
  assert.ok(await focused(choice), "Unrelated redraw keeps the selected lesson control focused");
  assert.ok(await hittable(choice), "That focused choice stays in the visible part of the sheet");
  assert.equal(await selected(lesson).innerText(), secondChoice);
  if (verifyPlayback) {
    const playback = lesson.locator(".hw-lesson-play");
    const artwork = lesson.locator(".hw-lesson-art");
    await playback.focus();
    await lesson.locator('.hw-lesson-play[aria-disabled="false"]').waitFor();
    await playback.press("Enter");
    await button(lesson, "Pause playback").waitFor();
    const artView = await artwork.evaluate(art => {
      const { left, top, width, height } = art.getBoundingClientRect();
      const atCenter = document.elementFromPoint(left + width / 2, top + height / 2);
      return { visible: art.parentElement.contains(atCenter), top, height, hit: atCenter?.className };
    });
    if (capture) await picture(page, name + "-playing");
    assert.ok(artView.visible, `${placement}: artwork stays in view during playback ${JSON.stringify(artView)}`);
    assert.ok(await hittable(lesson.locator('.hw-lesson-state[aria-hidden="false"] .hw-lesson-result')),
      "The result stays readable during playback");
  } else {
    assert.equal(await play.getAttribute("aria-disabled"), "true", "Reduced motion leaves manual steps usable and disables playback");
  }
  await page.keyboard.press("Escape");
  assert.ok(await focused(summary), "Escape closes only the lesson and returns to its summary");
  assert.ok(await hittable(summary), "The returned focus is visible above any sticky headers");
  assert.equal(await lesson.getAttribute("open"), null);
}

async function seedPayment(page, drawer, mixed = false) {
  await page.evaluate(async ({ drawer, mixed }) => {
    const { state, ui } = await import("/app-state.js");
    const { setZ } = await import("/app-engine.js");
    const { signPins } = await import("/app-filter.js");
    const { setMe } = await import("/app-groups.js");
    const { setSecrets } = await import("/app-keystore.js");
    const { curChain } = await import("/app-chain.js");
    const { openSendPage } = await import("/app-send.js");
    const recipient = "utest1" + "r".repeat(180), fee = 10_000;
    const payees = [{ to: recipient, amount: 25_000_000, memo: "" }];
    if (mixed) payees.push({ to: "tmBsTi2xWTjUdEXnuTceL7fecEQKeWaPDJd", amount: 5_000_000, memo: "" });
    const amount = payees.reduce((total, payee) => total + payee.amount, 0);
    const outputs = payees.map(({ to, amount }) => ({ kind: "output",
      pool: to === recipient ? "Orchard" : "Transparent", who: to, value: amount, memo_status: "empty" }));
    state.g.version = 1;
    delete signPins["version:" + state.gid];
    state.wallet.orchard_fvk = "synthetic-display-only";
    state.seats[1].uid = "fixture-approver";
    setMe(state.seats[1].uid);
    setSecrets({ [state.gid + ":1"]: { uid: state.seats[1].uid, keyPackage: "fixture-only",
      checkedWallet: JSON.stringify(state.wallet) } });
    Object.assign(curChain().bal, { spendable: 100_000_000, max_send: 99_990_000 });
    setZ({ normalizeAddress: address => address, payeeAddress: address => address,
      inspect: () => JSON.stringify({ txid: "ab".repeat(32), sighash: "fixture-review", fee, standard_fee: fee,
        expiry_height: 4528700, lines: [{ kind: "spend", value: amount + fee }, ...outputs] }),
      expiryState: () => JSON.stringify({ expired: false, seconds_left: 900 }),
    });
    if (drawer) {
      ui.tab = "approvals";
      const payment = { id: "fixture-approval", createdAt: Date.now(), by: 2, status: "collecting",
        amount, fee, pczt: "fixture-only", payees };
      Object.assign(state, { sid: payment.id, sessions: [payment], commits: {}, commitsLoaded: true });
    } else {
      openSendPage();
      ui.sendReview = { own: true, note: "Fixture payment", prep: { gid: state.gid, payees,
        t: { amount, fee, change: 0, pczt: mixed ? "fixture-mixed" : "fixture-only" }, at: Date.now() } };
    }
    (await import("/app-loop.js")).draw();
  }, { drawer, mixed });
}

async function checkMixedVisibility(page) {
  await seedPayment(page, false, true);
  const review = page.locator('[data-payment-view="review"]');
  await review.locator("summary").filter({ hasText: /See what’s public|Payment privacy details/ }).click();
  const preview = review.locator(".visibility-preview");
  await preview.getByText("Public and private Zcash outputs", { exact: true }).waitFor();
  await preview.getByText("Public destinations and their amounts", { exact: true }).waitFor();
  await preview.getByLabel("Audience").selectOption("recipient");
  await preview.getByText("Private recipients can read their own received amounts and memos",
    { exact: true }).waitFor();
  await preview.screenshot({ path: resolve(output, "mixed-review.png"), animations: "disabled" });
  await page.evaluate(async () => {
    (await import("/app-state.js")).ui.sendReview.prep.payees[0].amount += 1;
    (await import("/app-loop.js")).draw();
  });
  await review.getByText(/The transaction that this browser built does not match the form/).waitFor();
  assert.equal(await preview.count(), 0, "A review with unchecked outputs has no route preview");
}

try {
  const sizes = verifyVisibilityOnly ? [[390, 844, "light"]]
    : verifyPlayback ? [[320, 568, "light"]]
    : [[320, 568, "dark"], [390, 844, "light"], [1440, 900, "dark"], [1440, 900, "light"]];
  for (const [width, height, theme] of sizes) {
    const context = await browser.newContext({ viewport: { width, height },
      reducedMotion: verifyPlayback ? "no-preference" : "reduce", colorScheme: theme });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    const suffix = `${width}-${theme}`;
    await overviewFixture(context, page, { messaging: true });
    if (verifyVisibilityOnly) {
      await checkMixedVisibility(page);
      assert.deepEqual(errors, []);
      passed.push(suffix);
      await context.close();
      continue;
    }
    await page.evaluate(async theme => {
      document.documentElement.dataset.theme = theme;
      (await import("/app-send.js")).openFirstReceive();
    }, theme);
    const chooseZec = async () => {
      const choice = page.locator('[data-key="first-receive-asset-zec"]');
      await page.locator(".first-receive").waitFor();
      if (await choice.isVisible()) await choice.click();
    };
    await chooseZec();
    const deposit = disclosure(page, "first-receive-zec");
    assert.notEqual(await deposit.getAttribute("data-first-offer"), null);
    await openExample(page, "first-receive-zec", "Transparent source", "deposit-" + suffix);
    await button(page, "Close").click();
    await page.evaluate(async () => (await import("/app-send.js")).openFirstReceive());
    await chooseZec();
    await deposit.waitFor();
    assert.equal(await deposit.getAttribute("data-first-offer"), null, "A repeated visit offers quiet replay");
    await button(page, "Close").click();

    await seedPayment(page, false);
    const reviewState = () => page.evaluate(async () => {
      const { state, ui } = await import("/app-state.js");
      const { payees, t, gid } = ui.sendReview.prep;
      return { gid, payees, t, note: ui.sendReview.note, sessions: state.sessions.length };
    });
    const beforeExample = await reviewState();
    await openExample(page, "send-review-zec", "Transparent recipient", "send-" + suffix);
    const privacySummary = disclosure(page, "send-review-zec").locator(":scope > summary");
    await privacySummary.press("Space");
    assert.ok(await focused(privacySummary));
    assert.deepEqual(await reviewState(), beforeExample, "Exiting the example preserves the reviewed payment");
    assert.ok(await button(page, "Request approvals").isEnabled());
    await page.evaluate(async () => {
      (await import("/app-state.js")).ui.sendReview.prep.at = 0;
      (await import("/app-loop.js")).draw();
    });
    assert.equal(await disclosure(page, "send-review-zec").count(), 0, "A stale payment review offers no example");
    if (width === 390) await checkMixedVisibility(page);

    await seedPayment(page, true);
    await openExample(page, "approve-zec", "One unavailable", "approve-" + suffix);
    assert.ok(await button(page, "Approve payment").isEnabled());
    await page.evaluate(async () => {
      const { state, ui } = await import("/app-state.js");
      (await import("/app-groups.js")).setDownloads(true);
      state.sid = null;
      ui.tab = "recovery-files";
      (await import("/app-backups.js")).openBackup(1);
      (await import("/app-loop.js")).draw();
    });
    const passphrase = page.getByLabel("Passphrase", { exact: true });
    await passphrase.fill("synthetic browser check value");
    await openExample(page, "device-backup", "Copy A", "backup-" + suffix);
    assert.equal(await passphrase.inputValue(), "synthetic browser check value");
    assert.ok(await button(page, "Encrypt and save file").isDisabled(), "The lesson cannot satisfy passphrase validation");
    await button(page, "Cancel").click();

    await page.evaluate(async () => {
      const { state, ui } = await import("/app-state.js");
      Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
      ui.tab = "overview";
      (await import("/app-engine.js")).setZ({});
      (await import("/app-groups.js")).setDb({});
      (await import("/app-loop.js")).draw();
    });
    await button(page, "Create a wallet").press("Enter");
    await button(page, "Just Me").press("Enter");
    await page.locator('[data-key="rule-3-2"]').check();
    await openExample(page, "setup-rule", "One unavailable", "setup-" + suffix);
    assert.ok(await page.locator('[data-key="rule-3-2"]').isChecked(), "The example cannot change the proposed setup rule");
    const stored = await page.evaluate(() => localStorage.getItem("zf-context-lessons-v1").split(",").sort());
    assert.deepEqual(stored, ["approve-zec", "device-backup", "first-receive-zec", "send-review-zec", "setup-rule"]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(errors, []);
    passed.push(suffix);
    await context.close();
  }
  const coverage = verifyVisibilityOnly ? "mixed and unchecked Zcash visibility"
    : "contextual setup, deposit, send, approval and backup";
  console.log(`${browserName}: ${coverage} checks passed at ${passed.join(", ")}.`);
} finally { await browser.close(); }
