import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_REQUESTS_BASELINE === "1";
const visibilityBaseline = process.env.ZIGS_VISIBILITY_BASELINE === "1";
const receiptBaseline = process.env.ZIGS_REQUEST_RECEIPT_BASELINE === "1";
const reviewBaseline = process.env.ZIGS_REQUEST_REVIEW_BASELINE === "1";
const output = browserOutput(baseline ? "requests-before" : "requests-after");
const visibilityOutput = browserOutput(visibilityBaseline ? "visibility-before" : "visibility-after");
const receiptOutput = browserOutput(receiptBaseline ? "request-receipt-before" : "request-receipt-after");
const reviewOutput = browserOutput(reviewBaseline ? "request-review-before" : "request-review-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));
if (baseline && process.env.ZIGS_REQUESTS_BEFORE_FILE) {
  const source = await readFile(process.env.ZIGS_REQUESTS_BEFORE_FILE, "utf8");
  await page.route("**/app-shared-wallet-tools.js", route => route.fulfill({ body: source, contentType: "text/javascript" }));
}

async function mount(theme) {
  // This fixture supplies balance snapshots and an address-only engine.
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  await page.evaluate(async theme => {
    const { state, ui } = await import("/app-state.js");
    const { setDb } = await import("/app-groups.js");
    const { draw } = await import("/app-loop.js");
    const { routePaymentRequest } = await import("/app-shared-wallet-tools.js");
    const { encodePaymentRequest } = await import("/payment-request-model.js");
    const { signPins } = await import("/app-filter.js");
    const { curChain, readsMemos, setChain, setMemoReading } = await import("/app-chain.js");
    const id = "1".repeat(32);
    const request = { version: 1, id, network: "testnet", asset: "ZEC", route: "zec-shielded",
      address: "utest1" + "q".repeat(180), amountAtomic: "12500000", memo: "Zigs request " + id };
    const { g, wallet } = state;
    const main = { ...state.groups[1], name: "Mainnet wallet", network: "mainnet" };
    const groups = [g, main];
    state.groups = groups;
    signPins["version:" + main.id] = "3";
    signPins["confirmednet:" + main.id] = "mainnet";
    const fixture = globalThis.requestFixture = { reads: [], stopped: 0, copies: [], lookups: [], failCopy: true };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async value => {
      if (fixture.delayCopy) await new Promise((_, reject) => {
        fixture.rejectCopy = () => reject(new Error("Delayed synthetic clipboard refusal"));
      });
      if (fixture.failCopy) throw new Error("Synthetic clipboard refusal");
      fixture.copies.push(value);
    } } });
    setDb({ doc: path => ({ onSnapshot: () => () => {}, get: async () => {
      fixture.lookups.push(path);
      if (fixture.delayLookup) return new Promise(resolve => { fixture.finishLookup = resolve; });
      return { exists: false };
    } }),
      collection: path => ({ onSnapshot(next, error) {
        if (!path.endsWith("/payment-requests")) return () => {};
        fixture.reads.push({ path, next, error });
        if (fixture.cached) next({ docs: [] });
        return () => { fixture.stopped++; };
      } }) });
    fixture.reply = result => {
      const pending = fixture.reads.at(-1);
      if (result === "failure") pending.error(new Error("Synthetic request store failure"));
      else pending.next({ docs: result === "saved" ? [{ data: () => request }] : [] });
    };
    const initialChain = curChain(), initialMemos = readsMemos(g.id);
    const receipt = { txid: "a".repeat(64), height: 4528665, confirmed: false,
      value: Number(request.amountAtomic), memos: [{ status: "text", text: request.memo }] };
    fixture.setReceipt = ({ fresh = true, readMemos = true, ...facts } = {}) => {
      setChain({ gid: g.id, bal: initialChain.bal, balAt: fresh ? Date.now() : 0,
        received: [{ ...receipt, ...facts }], sent: new Set() });
      setMemoReading(g.id, readMemos);
      draw();
    };
    fixture.resetReceipt = () => {
      setMemoReading(g.id, initialMemos); setChain(initialChain); draw();
    };
    fixture.incoming = (network, payer, matching = true) => {
      state.groups = matching ? groups : [g];
      state.g = payer ? g : null; state.gid = payer ? g.id : null; state.wallet = payer ? wallet : null;
      history.replaceState(null, "", "#request/" + encodePaymentRequest({ ...request, network,
        address: network === "testnet" ? request.address : "u1" + "q".repeat(180) }));
      if (!routePaymentRequest()) throw new Error("Fixture request was not routed");
      draw();
    };
    fixture.finishOpening = () => {
      if (state.gid !== main.id || state.wallet) throw new Error("Mainnet Wallet did not start opening");
      state.g = main; state.wallet = { ...wallet, address: "u1" + "r".repeat(180) };
      draw();
    };
    fixture.enableSendPreview = async () => {
      (await import("/app-engine.js")).setZ({ normalizeAddress: address => address, payeeAddress: address => address });
    };
    fixture.finishReviewRead = (found, showInWallet = false) => {
      const payees = [{ to: request.address, amount: Number(request.amountAtomic), memo: request.memo }];
      if (found && showInWallet) {
        const id = fixture.lookups.at(-1).split("/").at(-1);
        state.sessions = [{ id, pczt: "synthetic-proposal", status: "collecting", createdAt: Date.now(),
          by: 1, amount: payees[0].amount, fee: 10_000, payees }];
      }
      fixture.finishLookup({ exists: found, data: () => ({ payees }) });
      fixture.finishLookup = null;
    };
    fixture.manualBatch = () => { ui.tab = "manual-batch"; draw(); };
    fixture.mainId = main.id;
    fixture.link = location.origin + location.pathname + "#request/" + encodePaymentRequest(request);
    document.documentElement.dataset.theme = theme;
    ui.tab = "requests";
    draw();
  }, theme);
  await page.getByRole("heading", { name: "Payment requests", exact: true }).waitFor();
}

async function capture(name, width, fullPage = true, directory = output) {
  await settleOverview(page);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: resolve(directory, `${name}-${width}.png`), fullPage, animations: "disabled" });
}

// A wallet redraw can replace the selected DOM node between resolving a locator
// and evaluating its handle. Check the live target and focus in one query.
async function assertFocus(control, expected = true) {
  if (!expected) assert.equal(await control.count(), 1);
  assert.equal(await control.and(page.locator(":focus")).count(), expected ? 1 : 0);
}

async function checkReviewScope(width) {
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const more = page.locator("#tabbar-more");
  const hasTabBar = await more.isVisible();
  const mobileMenu = hasTabBar ? more : menu;
  const hasMobileMenu = await mobileMenu.isVisible();
  const request = page.getByRole("region", { name: "Received payment request" });
  const review = request.getByRole("button", { name: "Review request in Send", exact: true });
  const send = page.getByRole("dialog", { name: "Send ZEC", exact: true });
  const activity = page.locator("#panel-activity");
  for (const found of [false, true]) {
    const readsBefore = await page.evaluate(async () => {
      globalThis.requestFixture.incoming("testnet", true);
      await globalThis.requestFixture.enableSendPreview();
      globalThis.requestFixture.delayLookup = true;
      return globalThis.requestFixture.lookups.length;
    });
    await settleOverview(page);
    await review.focus(); await page.keyboard.press("Enter");
    await page.waitForFunction(() => typeof globalThis.requestFixture.finishLookup === "function");
    if (!reviewBaseline) {
      await request.getByText("Looking for an existing proposal…", { exact: true }).waitFor();
      await settleOverview(page);
      assert.equal(await review.getAttribute("aria-disabled"), "true");
      await assertFocus(review);
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => globalThis.requestFixture.lookups.length), readsBefore + 1);
    }
    await capture(found ? "matching-proposal-reading" : "request-reading", width, true, reviewOutput);
    if (hasMobileMenu && !hasTabBar) await mobileMenu.click();
    await page.locator(hasTabBar ? "#tabbar-activity" : '[data-sidebar-nav="activity"]').click();
    await activity.waitFor();
    // Reopening the link may start a new review. It must not reopen the old one.
    if (found && !reviewBaseline) {
      await page.evaluate(() => { location.hash = new URL(globalThis.requestFixture.link).hash; });
      await review.waitFor();
      assert.equal(await review.getAttribute("aria-disabled"), null);
    }
    await page.evaluate(found => globalThis.requestFixture.finishReviewRead(found), found);
    if (reviewBaseline && !found) await send.waitFor();
    if (reviewBaseline && found) await page.waitForFunction(async () => !!(await import("/app-state.js")).state.sid);
    await capture(found ? "matching-proposal-after-navigation" : "request-after-navigation", width, true, reviewOutput);
    if (reviewBaseline && !found) {
      await page.keyboard.press("Escape"); await send.waitFor({ state: "detached" });
    } else if (!reviewBaseline) {
      assert.equal(await send.count(), 0, "a completed read cannot reopen Send after leaving Requests");
      assert.deepEqual(await page.evaluate(async () => {
        const { state, ui } = await import("/app-state.js");
        return [state.sid, ui.send, ui.tab];
      }), [null, false, found ? "requests" : "activity"]);
    }
  }
  if (reviewBaseline) return;

  if (hasMobileMenu) {
    await review.click();
    await page.waitForFunction(() => typeof globalThis.requestFixture.finishLookup === "function");
    await mobileMenu.click();
    const walletNav = page.locator(".side.menu-open #side-nav");
    await walletNav.waitFor();
    await page.evaluate(() => globalThis.requestFixture.finishReviewRead(false));
    await settleOverview(page);
    assert.equal(await send.count(), 0, "a completed read cannot open Send behind the mobile menu");
    assert.equal(await page.evaluate(async () => (await import("/app-state.js")).ui.send), false);
    assert.equal(await walletNav.evaluate(node => node.closest("[inert]") === null), true);
    await page.keyboard.press("Escape");
    await review.waitFor();
  }

  await review.click();
  await page.waitForFunction(() => typeof globalThis.requestFixture.finishLookup === "function");
  await page.evaluate(() => globalThis.requestFixture.finishReviewRead(true, true));
  const details = page.getByRole("dialog", { name: "Payment details", exact: true });
  await details.getByRole("heading", { name: "Review payment", exact: true }).waitFor();
  assert.equal(await send.count(), 0, "a matching proposal still opens in place of Send");
  assert.equal(await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    return globalThis.requestFixture.lookups.at(-1).endsWith("/" + state.sid);
  }), true);
  await page.keyboard.press("Escape");
  await details.waitFor({ state: "detached" });
  await assertFocus(review);

  await review.click();
  await page.waitForFunction(() => typeof globalThis.requestFixture.finishLookup === "function");
  await page.getByRole("button", { name: "Switch wallet", exact: true }).click();
  await page.getByRole("menuitemradio", { name: /^Mainnet wallet/ }).click();
  await page.evaluate(() => {
    globalThis.requestFixture.finishOpening();
    globalThis.requestFixture.finishReviewRead(false);
  });
  await settleOverview(page);
  assert.equal(await send.count(), 0, "changing wallets cancels the old review navigation");
  assert.equal(await page.evaluate(async () => (await import("/app-state.js")).state.gid === globalThis.requestFixture.mainId), true);

  await page.evaluate(() => globalThis.requestFixture.incoming("testnet", true));
  await review.click();
  await page.waitForFunction(() => typeof globalThis.requestFixture.finishLookup === "function");
  await page.evaluate(async () => {
    (await import("/app-keystore.js")).setLocked({});
    (await import("/app-loop.js")).draw();
    globalThis.requestFixture.finishReviewRead(true);
  });
  await page.getByRole("heading", { name: "Zigs is locked", exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    return [state.sid, ui.send];
  }), [null, false]);
}

async function checkReceipt(width) {
  const saved = page.getByRole("region", { name: "Saved requests", exact: true });
  const noMatch = saved.getByText(/No confirmed matching payment found/);
  const confirming = saved.getByText("Matching payment is confirming.", { exact: true });
  const paid = saved.getByText("Already fulfilled · A confirmed matching payment was received.", { exact: true });
  const settlement = saved.getByText("a".repeat(64), { exact: true });
  await page.evaluate(() => globalThis.requestFixture.setReceipt());
  await (receiptBaseline ? noMatch : confirming).waitFor();
  assert.equal(await paid.count(), 0, "A matching unconfirmed receipt is never paid");
  assert.equal(await settlement.count(), 0, "A pending receipt has no settlement ID");
  if (width === 1440 || width === 390) await capture("confirming", width, true, receiptOutput);
  await page.evaluate(() => globalThis.requestFixture.setReceipt({ confirmed: true }));
  await paid.waitFor();
  assert.equal(await settlement.isVisible(), true);
  if (width === 1440 || width === 390) await capture("paid", width, true, receiptOutput);
  if (!receiptBaseline) {
    for (const facts of [{ memos: [] }, { value: 12000000 }, { confirmed: undefined }]) {
      await page.evaluate(facts => globalThis.requestFixture.setReceipt(facts), facts);
      await noMatch.waitFor();
      assert.equal(await confirming.count(), 0, "Missing exact receipt evidence cannot establish a confirming match");
    }
    await page.evaluate(() => globalThis.requestFixture.setReceipt({ fresh: false }));
    await saved.getByText("Refresh the receiving wallet before checking payment status.", { exact: true }).waitFor();
    await page.evaluate(() => globalThis.requestFixture.setReceipt({ readMemos: false }));
    await saved.getByText("Payment status unavailable while memo retrieval is off.", { exact: true }).waitFor();
    assert.equal(await confirming.count(), 0, "Memo matching stays off for opted-out wallets");
    if (width === 1440 || width === 390) await capture("memos-off", width, true, receiptOutput);
  }
  await page.evaluate(() => globalThis.requestFixture.resetReceipt());
}

async function checkVisibility(width) {
  await page.evaluate(() => globalThis.requestFixture.incoming("testnet", true));
  const incomingPanel = page.getByRole("region", { name: "Received payment request" }).locator(".visibility-preview");
  const createPanel = page.getByRole("region", { name: "Create a shielded Zcash request" }).locator(".visibility-preview");
  const audience = panel => panel.getByRole("combobox", { name: "Audience" });
  await audience(incomingPanel).focus();
  await audience(incomingPanel).selectOption("provider");
  await incomingPanel.getByText("Connection metadata and requested chain data", { exact: true }).waitFor();
  await assertFocus(audience(incomingPanel), !visibilityBaseline);
  if (!visibilityBaseline) {
    assert.equal(await incomingPanel.getByRole("list").getAttribute("aria-live"), null);
    assert.match(await incomingPanel.getByRole("status").textContent(), /Service providers.*Connection metadata/);
  }
  if (!visibilityBaseline) {
    await audience(createPanel).focus();
    await audience(createPanel).selectOption("recipient");
    await createPanel.getByText("Their received amount and any memo", { exact: true }).waitFor();
  }
  await page.evaluate(async () => (await import("/app-loop.js")).draw());
  assert.equal(await audience(incomingPanel).inputValue(), visibilityBaseline ? "outside" : "provider");
  assert.equal(await audience(createPanel).inputValue(), visibilityBaseline ? "outside" : "recipient");
  await capture("request-audiences-after-redraw", width, true, visibilityOutput);
  if (!visibilityBaseline) {
    await page.evaluate(() => globalThis.requestFixture.incoming("mainnet", true));
    assert.equal(await audience(incomingPanel).inputValue(), "outside");
    assert.equal(await audience(createPanel).inputValue(), "recipient");
  }
  await page.evaluate(() => globalThis.requestFixture.manualBatch());
  const batchPanel = page.locator("#panel-manual-batch .visibility-preview");
  await audience(batchPanel).focus();
  await audience(batchPanel).selectOption("wallet-members");
  await batchPanel.getByRole("list").getByText(/recipients, amounts, and approval activity/).waitFor();
  await assertFocus(audience(batchPanel), !visibilityBaseline);
  await capture("manual-batch-wallet-members", width, true, visibilityOutput);
}

try {
  const viewports = [[1440, 1000, "dark"], [390, 844, "light"]];
  if (!baseline && !receiptBaseline && !reviewBaseline) viewports.push([1024, 768, "dark"], [320, 800, "light"]);
  for (const [width, height, theme] of viewports) {
    await page.setViewportSize({ width, height });
    await mount(theme);
    if (reviewBaseline) { await checkReviewScope(width); continue; }
    if (visibilityBaseline) { await checkVisibility(width); continue; }
    const load = page.getByRole("button", { name: /load saved requests|refresh saved requests|retry loading requests/i });
    const saved = page.getByRole("region", { name: "Saved requests", exact: true });
    if (receiptBaseline) {
      await load.click(); await page.waitForFunction(() => globalThis.requestFixture.reads.length === 1);
      await page.evaluate(() => globalThis.requestFixture.reply("saved"));
      await page.getByRole("heading", { name: "0.125 ZEC request", exact: true }).waitFor();
      await checkReceipt(width);
      continue;
    }
    await capture("default", width);
    if (!baseline && width === 1440) {
      const box = await load.boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= height, "Saved requests is reachable in the first desktop viewport");
    }
    await load.focus(); await page.keyboard.press("Enter");
    await page.waitForFunction(() => globalThis.requestFixture.reads.length === 1);
    if (!baseline) {
      await saved.getByText("Loading saved requests…", { exact: true }).waitFor();
      assert.equal(await load.getAttribute("aria-disabled"), "true");
      await assertFocus(load);
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => globalThis.requestFixture.reads.length), 1);
    }
    await capture("loading", width);
    await page.evaluate(() => globalThis.requestFixture.reply("failure"));
    if (!baseline) {
      await saved.getByText(/Saved requests could not be loaded/).waitFor();
      await page.waitForFunction(() => globalThis.requestFixture.stopped === 1);
      await assertFocus(load);
    }
    await capture("error", width);
    await load.click(); await page.waitForFunction(() => globalThis.requestFixture.reads.length === 2);
    await page.evaluate(() => globalThis.requestFixture.reply("empty"));
    if (!baseline) {
      await saved.getByRole("heading", { name: "No payment requests", exact: true }).waitFor();
      await page.waitForFunction(() => globalThis.requestFixture.stopped === 2);
    }
    await capture("empty", width);
    await load.click(); await page.waitForFunction(() => globalThis.requestFixture.reads.length === 3);
    await page.evaluate(() => globalThis.requestFixture.reply("saved"));
    await page.getByRole("heading", { name: "0.125 ZEC request", exact: true }).waitFor();
    if (!baseline) {
      const qr = page.getByRole("img", { name: "Payment request QR", exact: true });
      assert.equal(await qr.evaluate(element => {
        const box = element.getBoundingClientRect();
        const card = element.closest(".business-section").getBoundingClientRect();
        return box.width > 100 && box.left >= card.left && box.right <= card.right;
      }), true, "Saved request QR fits its card");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    }
    await capture("saved", width);
    if (!baseline) await checkReceipt(width);
    if (!baseline) await page.evaluate(() => { globalThis.requestFixture.delayCopy = true; });
    await page.getByRole("button", { name: "Copy request link", exact: true }).click();
    if (!baseline) {
      await page.waitForFunction(() => typeof globalThis.requestFixture.rejectCopy === "function");
      await page.evaluate(async () => {
        (await import("/app-loop.js")).draw();
        globalThis.requestFixture.rejectCopy(); globalThis.requestFixture.delayCopy = false;
      });
      const link = page.getByRole("textbox", { name: "Full request link", exact: true });
      await link.waitFor();
      assert.equal(await link.inputValue(), await page.evaluate(() => globalThis.requestFixture.link));
      await assertFocus(link);
      assert.equal(await link.evaluate(element => element.selectionEnd - element.selectionStart), (await link.inputValue()).length);
    }
    await capture("clipboard-refused", width);
    if (!baseline) {
      await page.evaluate(() => { globalThis.requestFixture.failCopy = false; });
      await page.getByRole("button", { name: "Copy request link", exact: true }).click();
      await page.waitForFunction(() => globalThis.requestFixture.copies[0] === globalThis.requestFixture.link);
      await load.click(); await page.waitForFunction(() => globalThis.requestFixture.reads.length === 4);
      await page.evaluate(() => globalThis.requestFixture.reply("failure"));
      await page.waitForFunction(() => globalThis.requestFixture.stopped === 4);
      assert.equal(await page.getByRole("heading", { name: "0.125 ZEC request", exact: true }).isVisible(), true);
      // Some stores call the first snapshot before returning the unsubscribe handle.
      await page.evaluate(() => { globalThis.requestFixture.cached = true; });
      await load.click(); await page.waitForFunction(() => globalThis.requestFixture.stopped === 5);
      await saved.getByRole("heading", { name: "No payment requests", exact: true }).waitFor();
      await page.evaluate(() => { globalThis.requestFixture.cached = false; });
      await load.click(); await page.waitForFunction(() => globalThis.requestFixture.reads.length === 6);
      await page.evaluate(async () => {
        (await import("/app-shared-wallet-tools.js")).clearSharedWalletTools();
        globalThis.requestFixture.reply("saved");
        (await import("/app-loop.js")).draw();
      });
      await page.waitForFunction(() => globalThis.requestFixture.stopped === 6);
      assert.equal(await page.getByRole("heading", { name: "0.125 ZEC request", exact: true }).count(), 0);
    }
    await page.evaluate(() => globalThis.requestFixture.incoming("testnet", true));
    if (!baseline) {
      const incomingHeading = page.getByRole("heading", { name: "Received payment request", exact: true });
      await page.waitForFunction(() => document.activeElement?.id === "incoming-request-title").catch(async error => {
        const focus = await incomingHeading.evaluate(element => ({
          active: document.activeElement?.id || document.activeElement?.tagName, target: element.tabIndex,
        }));
        throw new Error(`Incoming request focus did not settle (${JSON.stringify(focus)}).`, { cause: error });
      });
    }
    await capture("incoming-matching", width);
    await page.evaluate(() => globalThis.requestFixture.incoming("mainnet", true));
    await capture("incoming-mismatched", width);
    if (baseline) {
      if (width < 500) await page.getByRole("button", { name: "Menu", exact: true }).click();
      const choice = page.locator(".side button.wallet-context").filter({ hasText: "Mainnet wallet" });
      await choice.click();
      await page.evaluate(() => globalThis.requestFixture.finishOpening());
      assert.equal(await page.getByRole("heading", { name: "Received payment request", exact: true }).count(), 0);
    } else {
      const request = page.getByRole("region", { name: "Received payment request" });
      const review = request.getByRole("button", { name: "Review request in Send", exact: true });
      assert.equal(await review.isDisabled(), true);
      const choice = request.getByRole("button", { name: "Open Mainnet wallet", exact: true });
      await choice.focus(); await page.keyboard.press("Enter");
      await request.getByText("Waiting for wallet details before you can review this request.", { exact: true }).waitFor();
      const payerHeading = request.getByRole("heading", { name: "Payer wallet", exact: true });
      await assertFocus(payerHeading);
      assert.equal(await review.isDisabled(), true);
      await capture("incoming-opening-wallet", width);
      await page.evaluate(() => globalThis.requestFixture.finishOpening());
      await request.getByText(/Mainnet wallet.*Zcash Mainnet/i).first().waitFor();
      assert.equal(await review.isEnabled(), true);
      await capture("incoming-wallet-open", width);
      await page.evaluate(() => globalThis.requestFixture.enableSendPreview());
      await review.click();
      const send = page.getByRole("dialog", { name: "Send ZEC", exact: true });
      await send.waitFor();
      assert.equal(await send.locator('input[id^="s-to-"]').inputValue(), "u1" + "q".repeat(180));
      assert.equal(await send.locator('input[id^="s-amt-"]').inputValue(), "0.125");
      assert.equal(await send.getByText(/This is the address of this wallet/).count(), 0);
      assert.equal(await page.evaluate(() => globalThis.requestFixture.lookups.length === 1
        && globalThis.requestFixture.lookups[0].startsWith(`groups/${globalThis.requestFixture.mainId}/sessions/`)), true);
      await capture("incoming-send-preview", width, false);
      await page.keyboard.press("Escape");
      await send.waitFor({ state: "detached" });
      await assertFocus(review);
    }
    await page.evaluate(() => globalThis.requestFixture.incoming("testnet", false));
    if (!baseline) {
      const payer = page.getByRole("region", { name: "Payer wallet", exact: true });
      assert.equal(await payer.getByText("No wallet selected", { exact: true }).isVisible(), true);
      assert.equal(await payer.getByRole("button", { name: "Open Everyday wallet", exact: true }).isVisible(), true);
    }
    await capture("incoming-no-wallet", width);
    await page.evaluate(() => globalThis.requestFixture.incoming("mainnet", false, false));
    if (!baseline) {
      const payer = page.getByRole("region", { name: "Payer wallet", exact: true });
      assert.equal(await payer.getByText("No available Zcash Mainnet wallet was found in this browser.", { exact: true }).isVisible(), true);
      assert.equal(await payer.getByRole("button").count(), 0);
    }
    await capture("incoming-no-match", width);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    if (!baseline) {
      await page.evaluate(async () => {
        history.replaceState(null, "", "#request/invalid");
        (await import("/app-shared-wallet-tools.js")).routePaymentRequest();
      });
      const invalid = page.getByRole("alert").filter({ hasText: "Ask the sender for a new link" });
      await invalid.waitFor();
      assert.equal(await page.evaluate(() => location.hash.includes("invalid")), false);
      assert.equal(await page.getByRole("region", { name: "Payer wallet", exact: true }).count(), 0);
      await checkVisibility(width);
      await checkReviewScope(width);
    }
  }
  assert.deepEqual(errors, []);
  console.log(receiptBaseline ? "Captured Saved Requests before showing confirming receipts."
    : reviewBaseline ? "Captured delayed request review after navigation."
    : visibilityBaseline ? "Captured visibility preview behavior before the fix."
    : baseline ? "Captured the Payment requests baseline." : "Verified Payment requests and visibility previews.");
} finally {
  await browser.close();
}
