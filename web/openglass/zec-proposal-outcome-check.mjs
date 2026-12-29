// Reviewed Zcash Send with a disposable wallet and a proposal store that never writes.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_ZEC_PROPOSAL_BASELINE === "1";
const output = browserOutput(baseline ? "zec-proposal-before" : "zec-proposal-after");
const browser = await launchTestBrowser();

async function mount(page, theme) {
  await page.evaluate(async theme => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { setDb, setMe } = await import("/app-groups.js");
    const { setSecrets } = await import("/app-keystore.js");
    const { setZ } = await import("/app-engine.js");
    const { curChain } = await import("/app-chain.js");
    const { openSend, openSendPage } = await import("/app-send.js");
    const { draw } = await import("/app-loop.js");
    state.g.version = 1;
    delete signPins["version:" + state.gid];
    const recipient = "utest1" + "r".repeat(180), amount = 25_000_000, fee = 10_000;
    state.wallet.orchard_fvk = "synthetic-display-fixture";
    state.seats[1].uid = "synthetic-verified-device";
    setMe(state.seats[1].uid);
    setSecrets({ [state.gid + ":1"]: { uid: state.seats[1].uid, checkedWallet: JSON.stringify(state.wallet) } });
    Object.assign(curChain().bal, { spendable: 100_000_000, max_send: 99_990_000 });
    setZ({
      normalizeAddress: address => address, payeeAddress: address => address,
      inspect: () => JSON.stringify({
        txid: "ab".repeat(32), sighash: "synthetic-proposal", fee, standard_fee: fee,
        expiry_height: 4528700, lines: [
          { kind: "spend", value: amount + fee },
          { kind: "output", pool: "Orchard", who: recipient, value: amount, memo_status: "empty" },
        ],
      }),
      expiryState: () => JSON.stringify({ expired: false, seconds_left: 900 }),
    });
    curChain().balAt = Date.now();
    openSendPage();
    ui.pay = [{ k: 0, to: recipient, amt: "0.25", memo: "" }];
    ui.note = "Example invoice";
    const prepare = () => {
      const prep = { gid: state.gid, payees: [{ to: recipient, amount }],
        t: { amount, fee, change: 0, pczt: "synthetic-reviewed-payment" }, at: Date.now() };
      ui.sendReview = { prep, note: "Example invoice", own: true };
      draw();
    };
    const fixture = globalThis.zecOutcomeFixture = { calls: [], refusal: "unavailable", prepare,
      prepareModal() {
        openSend({ pay: ui.pay, note: "Example invoice" });
        ui.tab = "overview";
        fixture.refusal = "unavailable";
        prepare();
      },
    };
    const collection = {
      doc: () => ({ id: "ab".repeat(10), set: async fields => {
        fixture.reviewed = fields.pczt === "synthetic-reviewed-payment";
        fixture.calls.push(fixture.refusal);
        if (fixture.pause) await fixture.pause;
        throw Object.assign(new Error("Synthetic proposal store unavailable"), { code: fixture.refusal });
      } }),
    };
    setDb({ collection: () => collection });
    document.documentElement.dataset.theme = theme;
    prepare();
  }, theme);
}

async function capture(page, name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true, animations: "disabled" });
}

async function checkReviewDocument(review, columns, { inline = true } = {}) {
  const terms = review.getByRole("region", { name: "Exact payment terms", exact: true });
  const summary = inline ? review.getByRole("region", { name: "Exact payment summary", exact: true }) : terms;
  const effects = review.getByRole("region", { name: "Payment effects and next steps", exact: true });
  assert.ok(await terms.getByText("utest1" + "r".repeat(180), { exact: true }).isVisible(),
    "the complete recipient remains in the exact terms");
  assert.match(await summary.innerText(), /Leaves the wallet.*0\.2501ZEC.*Network fee.*0\.0001ZEC/is);
  assert.match(await effects.innerText(), /does not sign or send the payment/);
  const structure = await review.evaluate((node, inline) => {
    const document = node.querySelector(".payment-review-document");
    const children = [...document.children];
    const summary = inline ? children.shift() : null;
    const [terms, effects] = children;
    const columns = getComputedStyle(document).gridTemplateColumns.split(" ").length;
    const footer = node.querySelector(":scope > .dialog-actions");
    const action = footer.querySelector('[aria-describedby="proposal-help"]');
    const order = children.length === 2 && (!inline || summary.matches(".send-ledger"))
      && terms.matches(".payment-review-terms") && effects.matches(".payment-review-effects");
    const fits = [node, document, ...document.children].every(el => el.scrollWidth <= el.clientWidth + 1);
    return { columns, order, fits, action: action instanceof HTMLButtonElement };
  }, inline);
  assert.deepEqual(structure, { columns, order: true, fits: true, action: true },
    "review preserves reading order, exact terms and the native action across layouts");
}

async function checkPending(status, repeatedTap = false) {
  await status.waitFor();
  await status.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
    requestAnimationFrame(() => resolve()))));
  const result = await status.evaluate((node, repeated) => {
    const { top, bottom, left, width } = node.getBoundingClientRect();
    const seen = y => node.contains(document.elementFromPoint(left + width / 2, y));
    return { focused: node === document.activeElement || repeated && document.activeElement.id === "panel-send", top: seen(top + 2), bottom: seen(bottom - 2) };
  }, repeatedTap);
  assert.deepEqual(result, { focused: true, top: true, bottom: true });
}

async function checkAssetShortcuts(page, review, pending) {
  await page.evaluate(async pending => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { overviewFixtureSol, overviewFixturePlain } = await import("/app-sol.js");
    state.g.version = 3;
    signPins["version:" + state.gid] = "3";
    Object.assign(ui.sendReview, { requesting: pending, outcomeUncertain: !pending });
    ui.balanceScope = "all";
    overviewFixturePlain(false);
    overviewFixtureSol("synced", [], [
      { id: "example-review", title: "Example payment", pub: true, by: 1 },
    ]);
  }, pending);
  for (const asset of ["sol", "usdc"]) {
    await chooseSection(page, "overview");
    const details = page.locator("#" + asset + "-asset-details");
    if (!await details.evaluate(node => node.open)) await details.locator("summary").click();
    await details.getByRole("button", { name: "Check ZEC request" }).click();
    if (pending) await checkPending(review.locator("#proposal-progress"));
    else {
      const warning = review.getByRole("heading", { name: "Proposal outcome unknown" });
      await warning.waitFor();
      assert.ok(await warning.evaluate(node => node === document.activeElement));
    }
    const calls = await page.evaluate(() => globalThis.zecOutcomeFixture.calls.length);
    assert.equal(calls, 3);
  }
  await chooseSection(page, "approvals");
  const row = page.locator('#panel-approvals [data-key="sol-example-review"]');
  await row.waitFor();
  assert.match(await row.innerText(), /Awaiting your approval/);
  assert.match(await row.innerText(), /Check ZEC request/);
  assert.match(await row.innerText(), /return to review this Solana proposal/);
  await row.click();
  if (pending) await checkPending(review.locator("#proposal-progress"));
  else await review.getByRole("heading", { name: "Proposal outcome unknown" }).waitFor();
  assert.equal(await page.evaluate(() => globalThis.zecOutcomeFixture.calls.length), 3);
}

async function chooseSection(page, tab) {
  const bar = page.locator(`#tabbar-${tab}`);
  if (await bar.isVisible()) return bar.click();
  const menu = page.locator(":is(#wallet-menu,#tabbar-more):visible");
  if (await menu.count()) await menu.click();
  if (tab === "approvals") {
    await page.locator("#tab-activity").click();
    return page.getByRole("group", { name: "Activity view" }).getByRole("button", { name: /^Approvals/ }).click();
  }
  await page.locator(`#tab-${tab}`).click();
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"], [320, 700, "light"], [320, 568, "dark"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", hasTouch: width < 400 });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await overviewFixture(context, page, { messaging: true, staticChain: true });
    await mount(page, theme);
    const review = page.locator(".payment-review");
    const propose = review.getByRole("button", { name: "Request approvals", exact: true });
    await propose.waitFor();
    if (!baseline) {
      assert.match(await review.locator(".payment-review-scope").innerText(), /Zcash Testnet/);
      assert.match(await review.getByRole("region", { name: "Next step", exact: true }).innerText(),
        /Follow the proposal in Approvals/);
      const columns = width >= 1440 ? 2 : 1;
      await checkReviewDocument(review, columns);
      const recap = review.locator(".review-confirm-recap");
      assert.match(await recap.innerText(), /Total including network fee.*0\.2501ZEC.*Recipient/s);
      assert.match(await review.locator(".payment-impact").innerText(), /0\.7499 ZEC/);
      await page.evaluate(async () => {
        const c = (await import("/app-chain.js")).curChain();
        c.bal.tip = c.bal.height + 5;
        (await import("/app-loop.js")).draw();
      });
      assert.match(await review.locator(".payment-impact").innerText(), /Refresh balance to estimate/);
      await page.evaluate(async () => {
        const c = (await import("/app-chain.js")).curChain();
        c.bal.tip = c.bal.height;
        (await import("/app-loop.js")).draw();
      });
      const toggle = page.locator("#zigs-privacy-mode-toggle");
      await toggle.click();
      assert.doesNotMatch(await review.innerText(), /0\.7499/);
      assert.doesNotMatch(await review.ariaSnapshot(), /0\.7499/);
      assert.match(await review.locator(".review-row").innerText(), /0\.25ZEC/);
      await checkReviewDocument(review, columns);
      await toggle.click();
      assert.match(await review.locator(".payment-impact").innerText(), /0\.7499 ZEC/);
      await page.evaluate(theme => {
        document.documentElement.dataset.theme = theme === "dark" ? "light" : "dark";
      }, theme);
      await settleOverview(page);
      await checkReviewDocument(review, columns);
      await capture(page, "review-alternate-theme", width);
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      if (width === 320) {
        await page.emulateMedia({ forcedColors: "active" });
        await checkReviewDocument(review, 1);
        await page.emulateMedia({ forcedColors: "none" });
        const restoreSizes = await review.evaluateHandle(node => {
          const elements = [node, ...node.querySelectorAll("*")];
          const sizes = elements.map(element => {
            const style = getComputedStyle(element);
            return [element, Number.parseFloat(style.fontSize), Number.parseFloat(style.lineHeight),
              element.style.fontSize, element.style.lineHeight];
          });
          for (const [element, font, line] of sizes) {
            if (Number.isFinite(font)) element.style.fontSize = font * 2 + "px";
            if (Number.isFinite(line)) element.style.lineHeight = line * 2 + "px";
          }
          return () => {
            for (const [element, , , font, line] of sizes) {
              element.style.fontSize = font;
              element.style.lineHeight = line;
            }
          };
        });
        try {
          await checkReviewDocument(review, 1);
          await capture(page, "review-enlarged-text", width);
        } finally {
          await restoreSizes.evaluate(restore => restore());
          await restoreSizes.dispose();
        }
      }
    }
    await capture(page, "review", width);

    if (!baseline) await page.evaluate(() => {
      const fixture = globalThis.zecOutcomeFixture;
      fixture.pause = new Promise(resolve => { fixture.finish = resolve; });
    });
    if (!baseline && width === 320 && height === 568) {
      await propose.scrollIntoViewIfNeeded();
      const box = await propose.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x, y);
    } else await propose.press("Enter");
    if (!baseline) {
      const pending = review.locator("#proposal-progress");
      await checkPending(pending, width === 320 && height === 568);
      assert.match(await pending.innerText(), /Leaving this page does not cancel/);
      const back = review.getByRole("button", { name: "Back to edit" });
      assert.ok(await back.isDisabled());
      const request = review.getByRole("button", { name: "Requesting approvals…" });
      assert.ok(await request.isDisabled());
      await request.evaluate(node => node.click());
      await back.evaluate(node => node.click());
      await page.waitForFunction(() => globalThis.zecOutcomeFixture.calls.length === 1);
      const leave = width === 320 || width === 1440;
      if (leave) {
        await chooseSection(page, "activity");
        await page.locator("#panel-activity").waitFor();
      }
      if (width === 1440 && leave) {
        await chooseSection(page, "send");
        await checkPending(pending);
        await chooseSection(page, "activity");
      }
      await page.evaluate(() => globalThis.zecOutcomeFixture.finish());
      await page.waitForFunction(async () => {
        const { ui } = await import("/app-state.js");
        return ui.sendReview?.outcomeUncertain && !ui.sendReview.requesting;
      });
      if (leave) {
        assert.ok(await page.locator("#panel-activity").isVisible());
        await chooseSection(page, "send");
      }
    }
    if (baseline) {
      const error = review.locator("#send-error");
      await error.waitFor();
      assert.equal(await error.innerText(), "Synthetic proposal store unavailable");
      assert.ok(await propose.isEnabled());
    } else {
      const notice = review.getByRole("heading", { name: "Proposal outcome unknown", exact: true });
      await notice.waitFor();
      assert.equal(await propose.count(), 0);
      assert.ok(await notice.evaluate(node => node === document.activeElement));
      assert.ok(await notice.evaluate(node => {
        const box = node.getBoundingClientRect();
        const chrome = document.querySelector(".wallet-context-header")?.getBoundingClientRect().bottom ?? 0;
        return box.top >= Math.max(0, chrome) - 1 && box.bottom <= innerHeight + 1;
      }), "the outcome heading is visible below the wallet header");
      for (const key of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
        await page.keyboard.press(key);
        await settleOverview(page);
        assert.ok(await page.evaluate(() => {
          const n = document.activeElement, box = n.getBoundingClientRect();
          return n.tagName === "BUTTON" && n.contains(document.elementFromPoint(
            box.x + box.width / 2, box.y + box.height / 2));
        }), "Outcome actions clear the wallet header and dock in both directions");
      }
      assert.ok(await review.getByText("Example invoice", { exact: true }).isVisible());
      assert.match(await review.locator("#zec-outcome-message").innerText(), /A missing entry does not confirm failure/);
      assert.ok(await review.getByRole("button", { name: "Open Approvals", exact: true }).evaluate(node => node.classList.contains("primary")));
    }
    assert.equal(await page.evaluate(() => globalThis.zecOutcomeFixture.calls.length), 1);
    await page.screenshot({ path: resolve(output, `store-unavailable-viewport-${width}.png`), animations: "disabled" });
    await capture(page, "store-unavailable", width);

    if (!baseline) {
      await page.evaluate(async () => { (await import("/app-state.js")).ui.chainFilter = "sol"; });
      await review.getByRole("button", { name: "Open Approvals", exact: true }).press("Enter");
      const approvals = page.locator("#panel-approvals");
      await approvals.waitFor();
      assert.ok(await approvals.evaluate(node => node === document.activeElement));
      assert.equal(await page.evaluate(async () => (await import("/app-state.js")).ui.chainFilter), "sol");
      await chooseSection(page, "activity");
      await page.locator("#panel-activity").waitFor();
      await chooseSection(page, "send");
      await review.getByRole("heading", { name: "Proposal outcome unknown" }).waitFor();
      await review.getByRole("button", { name: "Open Activity", exact: true }).press("Enter");
      await page.locator("#panel-activity").waitFor();
      assert.equal(await page.evaluate(async () => (await import("/app-state.js")).ui.chainFilter), "zec");
      await chooseSection(page, "send");
      await review.getByRole("button", { name: "Return to draft", exact: true }).press("Enter");
      await page.getByRole("button", { name: "Review payment", exact: true }).waitFor();
      assert.equal(await page.locator('input[id^="s-amt-"]').first().inputValue(), "0.25");
      assert.equal(await page.locator('input[id^="s-to-"]').first().inputValue(), "utest1" + "r".repeat(180));
      assert.equal(await page.evaluate(() => globalThis.zecOutcomeFixture.calls.length), 1);

      await page.evaluate(() => {
        globalThis.zecOutcomeFixture.refusal = "permission-denied";
        globalThis.zecOutcomeFixture.prepare();
      });
      await propose.press("Enter");
      await review.getByText("Synthetic proposal store unavailable", { exact: true }).waitFor();
      assert.equal(await review.locator("#send-error").getAttribute("aria-describedby"), "send-error-help");
      assert.match(await review.locator("#send-error-help").innerText(), /go back to edit the draft/);
      assert.ok(await propose.isEnabled(), "a definitive refusal keeps the ordinary review action");
      assert.deepEqual(await page.evaluate(() => globalThis.zecOutcomeFixture.calls), ["unavailable", "permission-denied"]);

      await page.evaluate(() => globalThis.zecOutcomeFixture.prepareModal());
      const dialog = page.getByRole("dialog", { name: "Review the payment", exact: true });
      await dialog.waitFor();
      await checkReviewDocument(dialog, width >= 1440 ? 2 : 1, { inline: false });
      await settleOverview(page);
      await page.screenshot({ path: resolve(output, `review-modal-${width}.png`), animations: "disabled" });
      if (width === 320) await page.evaluate(() => {
        const fixture = globalThis.zecOutcomeFixture;
        fixture.pause = new Promise(resolve => { fixture.finish = resolve; });
      });
      const modalRequest = dialog.getByRole("button", { name: "Request approvals", exact: true });
      if (width === 320 && height === 568) await modalRequest.tap();
      else await modalRequest.press("Enter");
      if (width === 320) {
        await checkPending(dialog.locator("#proposal-progress"));
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "detached" });
        if (height === 568) {
          await page.locator('[data-key="overview-send"]').click();
          await checkPending(review.locator("#proposal-progress"));
        }
        await page.evaluate(() => globalThis.zecOutcomeFixture.finish());
        await page.waitForFunction(async () =>
          (await import("/app-state.js")).ui.sendReview?.outcomeUncertain);
        if (height !== 568) await chooseSection(page, "send");
        const unknown = review.getByRole("heading", { name: "Proposal outcome unknown" });
        await unknown.waitFor();
        assert.ok(await unknown.evaluate(node => node === document.activeElement));
        await review.getByRole("button", { name: "Open Approvals", exact: true }).press("Enter");
      } else {
        await dialog.getByRole("heading", { name: "Proposal outcome unknown" }).waitFor();
        await dialog.getByRole("button", { name: "Open Approvals", exact: true }).press("Enter");
      }
      await dialog.waitFor({ state: "detached" });
      await approvals.waitFor();
      await page.evaluate(async () => {
        (await import("/app-send.js")).openSendPage();
        (await import("/app-loop.js")).draw();
      });
      await review.getByRole("heading", { name: "Proposal outcome unknown" }).waitFor();
      assert.equal(await page.evaluate(() => globalThis.zecOutcomeFixture.calls.length), 3);
      // No more writes. Present the same synthetic document in a multi-asset
      // wallet, first waiting for a response, then with an uncertain result.
      await checkAssetShortcuts(page, review, true);
      await checkAssetShortcuts(page, review, false);
    }
    if (!baseline) {
      await mount(page, theme);
      await page.evaluate(async () => {
        const { ui } = await import("/app-state.js");
        const { curChain } = await import("/app-chain.js");
        const fixture = globalThis.zecOutcomeFixture;
        const transaction = ui.sendReview.prep.t;
        fixture.builds = [];
        curChain().cw = { createSpend: async (_payees, _priority, after) => {
          fixture.builds.push(after);
          return JSON.stringify(transaction);
        } };
        Object.assign(ui, { sendReview: null, after: "expired-example" });
        (await import("/app-loop.js")).draw();
      });
      await page.getByRole("button", { name: "Review payment", exact: true }).press("Enter");
      await propose.waitFor();
      assert.match(await review.innerText(), /replaces an expired payment/);
      assert.deepEqual(await page.evaluate(() => globalThis.zecOutcomeFixture.calls), []);
      await propose.press("Enter");
      await review.getByRole("heading", { name: "Proposal outcome unknown" }).waitFor();
      assert.deepEqual(await page.evaluate(() => {
        const { reviewed, builds, calls } = globalThis.zecOutcomeFixture;
        return { reviewed, builds, count: calls.length };
      }), { reviewed: true, builds: ["expired-example"], count: 1 });
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Captured the old proposal error with Request approvals still enabled."
    : "Verified Zcash proposal outcome, history navigation and return to draft.");
} finally {
  await browser.close();
}
