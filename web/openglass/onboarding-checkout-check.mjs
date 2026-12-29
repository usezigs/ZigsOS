// Exercise signed plan requests against disposable local responses. No wallet is funded or created.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { verifyBusinessRequest } from "../business-auth.js";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
const output = browserOutput("onboarding-checkout");
const button = (view, name) => view.getByRole("button", { name, exact: true });
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const receipt = "synthetic-private-receipt";

async function inspect(page, action, scene) {
  await settleOverview(page);
  assert.ok(await page.evaluate(() => {
    const dialog = document.querySelector(".dialog");
    return dialog.scrollWidth <= dialog.clientWidth + 1;
  }), scene + " has no horizontal overflow");
  await page.screenshot({ path: resolve(output, scene + ".png"), animations: "disabled" });
  const shortestScreen = scene.endsWith("review");
  if (shortestScreen) await action.scrollIntoViewIfNeeded();
  assert.ok(await action.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
  }), scene + (shortestScreen ? " keeps the action reachable" : " fits without scrolling to the primary action"));
}

// Abort a single IndexedDB key write. All subsequent writes use the original store.
async function checkStorageRefusal(page, action, calls, clone) {
  await page.evaluate(failClone => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, name) {
      if (this.transaction.db.name === "zigs-wallet-plans"
          && name === "creation-identity") {
        IDBObjectStore.prototype.put = put;
        if (failClone) throw new DOMException("Synthetic storage refusal", "DataCloneError");
        this.transaction.abort();
        return;
      }
      return put.apply(this, arguments);
    };
  }, clone);
  await action.press("Enter");
  await page.getByRole("dialog").getByRole("alert")
    .filter({ hasText: clone ? "couldn’t save the setup key" : "wallet setup could not be saved" }).waitFor();
  assert.deepEqual(calls, [], "a failed write must stop before any signed command");
  assert.equal(await dialog(page, "Plan checkout").count(), 0);
  assert.ok(await action.isEnabled(), "the original action can be retried");
}

async function checkoutJourney(kind, viewport, refuseStorage = false) {
  const expired = kind === "individual-expired";
  const invoice = { id: "a5".repeat(16), kind: "individual", network: "mainnet",
    route: "zolana-private",
    amountLamports: "100000000", receiver: "Example private destination", status: "pending" };
  const calls = [], nonces = new Set();
  let individualReservation = null, elapsed = 0;
  const context = await browser.newContext({ viewport, reducedMotion: "reduce", colorScheme: expired ? "light" : "dark" });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    page.setDefaultTimeout(7000);
    if (expired) await page.clock.install({ time: new Date() });
    await overviewFixture(context, page, { messaging: true });
    await context.route(OVERVIEW_ORIGIN + "/api/**", async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.pathname === "/api/plans/campaign") {
        assert.equal(request.method(), "GET");
        return route.fulfill({ json: { available: true, claimed: 10000, reserved: 0, billingReady: true } });
      }
      const body = request.postData();
      const command = JSON.parse(body);
      const auth = await verifyBusinessRequest(new Request(request.url(), {
        method: request.method(), headers: await request.allHeaders(), body,
      }), body, Date.now() + elapsed);
      assert.ok(!nonces.has(auth.nonce), "signed commands use a fresh nonce");
      nonces.add(auth.nonce);
      calls.push(command.type);
      assert.equal(url.pathname, "/api/plans/commands");
      const error = (status, code, message) => route.fulfill({ status, json: { error: { code, message } } });
      switch (command.type) {
        case "creation.reserve": {
          assert.equal(command.expectedPriceLamports, invoice.amountLamports);
          assert.match(command.walletId, /^[a-f0-9]{20}$/);
          assert.match(command.creationId, /^[a-f0-9]{32}$/);
          if (individualReservation) {
            assert.deepEqual(command, individualReservation, "reloading reopens the same wallet reservation");
          } else individualReservation = command;
          invoice.expiresAt ??= Date.now() + (expired ? 120000 : 3600000);
          return route.fulfill({ json: { claim: { status: "payment-pending", priceLamports: invoice.amountLamports }, invoice } });
        }
        case "billing.confirm":
          assert.equal(command.invoiceId, invoice.id);
          assert.equal(command.receiptHint, receipt);
          if (calls.filter(call => call === "billing.confirm").length === 1) {
            return error(409, "receipt_unverified", "The example receipt is still awaiting confirmation.");
          }
          return route.fulfill({ json: { invoice: { ...invoice, status: "paid" } } });
        default:
          throw new Error("Unexpected setup or billing command");
      }
    });
    const initialize = () => page.evaluate(async () => {
      const { state, ui } = await import("/app-state.js");
      (await import("/app-engine.js")).setZ({});
      (await import("/app-groups.js")).setDb({});
      Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
      ui.tab = "overview";
      document.documentElement.dataset.walletPlans = "1";
      (await import("/app-loop.js")).draw();
    });
    await initialize();
    await button(page, "Create a wallet").press("Enter");
    await button(page, "Just Me").press("Enter");
    const picker = dialog(page, "Choose your wallet plan");
    assert.equal(await picker.getByRole("radio", { name: /Business wallet/ }).count(), 0);
    const sales = picker.getByRole("link", { name: "Contact sales", exact: true });
    assert.match(await sales.getAttribute("href"), /^mailto:/);
    assert.doesNotMatch(await picker.locator(".wallet-plan-enterprise").innerText(), /SOL|Upgrade to Business/);
    await picker.getByRole("radio", { name: /Personal wallet/ }).check();
    await picker.getByText("0.1 SOL once", { exact: true }).waitFor();
    await settleOverview(page);
    await button(picker, "Use this plan").press("Enter");
    await button(page, "Use this arrangement").press("Enter");
    await page.locator("#my-name").fill("Example device");
    await button(page, "Skip for now").press("Enter");
    await button(page, "Continue without protection").press("Enter");

    const review = page.locator(".guide-step").filter({ has: page.locator("#g-name") });
    const reviewDialog = page.getByRole("dialog").filter({ has: review });
    await review.waitFor();
    await settleOverview(page);
    const walletName = review.getByRole("textbox", { name: "Wallet name" });
    await walletName.fill("Example wallet");
    await review.getByRole("textbox", { name: "Name this device" }).fill("Example device");
    await page.waitForFunction(async () => (await import("/app-state.js")).ui.createDraft?.name === "Example wallet");

    const continueToPayment = button(reviewDialog, "Continue to payment");
    assert.deepEqual(await page.evaluate(async () =>
      (await import("/app-plans-setup.js")).planReviewState()), { action: "checkout", blocker: "" });
    const plan = review.getByRole("region", { name: "Wallet plan" });
    assert.match(await plan.innerText(), /0\.1 SOL once/);
    await inspect(page, continueToPayment, kind + "-review");
    if (refuseStorage) await checkStorageRefusal(page, continueToPayment, calls, refuseStorage === "clone");
    await continueToPayment.press("Enter");
    const checkout = dialog(page, "Plan checkout");
    await checkout.waitFor();
    assert.equal(await checkout.getByRole("textbox", { name: "Wallet name" }).count(), 0);
    assert.equal(await checkout.getByRole("button", { name: "Receive your first deposit" }).count(), 0);
    assert.equal(await checkout.locator(".plan-payment-amount").innerText(), "0.1 SOL");
    assert.match(await checkout.innerText(), /Private SOL payment · Solana Mainnet/);
    const paymentStatus = checkout.locator(".plan-payment-status");
    assert.equal(await paymentStatus.innerText(), "Awaiting payment");
    const verifyPayment = button(checkout, "Check private payment");
    await inspect(page, verifyPayment, kind + "-checkout-pending");
    await checkout.getByText("Private payment destination", { exact: true }).click();
    assert.ok(await checkout.getByText(invoice.receiver, { exact: true }).isVisible());
    const paymentCue = checkout.locator('[data-education-value="plan-receipt"]');
    assert.equal(await paymentCue.getAttribute("aria-hidden"), "true", "the receipt illustration does not replace payment instructions");
    assert.ok(await checkout.getByRole("button", { name: "Copy destination", exact: true }).isVisible());
    assert.equal(await paymentCue.locator("[data-education-mark]").count(), 3);
    assert.equal(await paymentCue.evaluate(node => node.getAnimations({ subtree: true }).length), 0,
      "the receipt illustration stays static with reduced motion");
    await checkout.getByText("Private payment destination", { exact: true }).click();
    const reference = checkout.getByRole("textbox", { name: "Private receipt reference" });
    await reference.fill(receipt);
    await page.evaluate(async () => (await import("/app-loop.js")).draw());
    assert.ok(await reference.evaluate(node => node === document.activeElement),
      "a checkout redraw retains receipt focus");
    await button(checkout, "Back to wallet review").press("Enter");
    await review.waitFor();
    await settleOverview(page);
    const returnedName = review.getByRole("textbox", { name: "Wallet name" });
    assert.equal(await returnedName.inputValue(), "Example wallet", "Back preserves the wallet name");
    assert.ok(await returnedName.evaluate(node => node.readOnly));
    await continueToPayment.press("Enter");
    await checkout.waitFor();
    assert.equal(await reference.inputValue(), receipt, "Back preserves the receipt reference on the current invoice");
    assert.deepEqual(calls, ["creation.reserve"], "returning to checkout does not reserve twice in the same page");
    await page.reload();
    await initialize();
    await button(page, "Resume unfinished wallet setup").press("Enter");
    await button(page, "Use this arrangement").press("Enter");
    assert.equal(await page.locator("#my-name").inputValue(), "Example device");
    await button(page, "Skip for now").press("Enter");
    await button(page, "Continue without protection").press("Enter");
    await review.waitFor();
    const resumedName = review.getByRole("textbox", { name: "Wallet name" });
    assert.equal(await resumedName.inputValue(), "Example wallet");
    assert.ok(await resumedName.evaluate(node => node.readOnly));
    await continueToPayment.press("Enter");
    await checkout.waitFor();
    assert.equal(await checkout.locator(".plan-payment-amount").innerText(), "0.1 SOL");
    assert.equal(await paymentStatus.innerText(), "Awaiting payment");
    if (expired) {
      // Advance the fixture verifier and browser together, preserving signature freshness checks.
      elapsed = 125000;
      await page.clock.fastForward(elapsed);
      await checkout.getByText("Payment window expired", { exact: true }).waitFor();
      assert.equal(await checkout.getByText("Private payment destination").count(), 0);
      assert.ok(await verifyPayment.isEnabled(), "older receipts can still be checked");
      assert.deepEqual(calls, ["creation.reserve", "creation.reserve"]);
    }

    await reference.fill(receipt);
    await verifyPayment.press("Enter");
    await checkout.getByRole("alert").filter({ hasText: "example receipt" }).waitFor();
    assert.equal(await reference.inputValue(), receipt);
    assert.equal(await paymentStatus.innerText(), expired ? "Payment window expired" : "Payment status unknown");
    await verifyPayment.press("Enter");
    await checkout.getByText("Payment confirmed", { exact: true }).waitFor();
    assert.equal(await reference.count(), 0);
    await inspect(page, button(checkout, "Continue to wallet review"), kind + "-checkout-confirmed");
    await button(checkout, "Continue to wallet review").press("Enter");
    await review.waitFor();
    assert.ok(await button(reviewDialog, "Start wallet setup").isEnabled());
    assert.equal(await page.evaluate(async () =>
      (await import("/app-plans-setup.js")).planCheckoutInvoice()?.status), "paid");
    assert.match(await plan.innerText(), /Payment confirmed/);
    assert.equal(await continueToPayment.count(), 0);
    assert.equal(await review.getByRole("textbox", { name: "Wallet name" }).inputValue(), "Example wallet");
    assert.equal(await page.evaluate(async () => (await import("/app-state.js")).state.groups.length), 0);
    assert.deepEqual(calls, ["creation.reserve", "creation.reserve", "billing.confirm", "billing.confirm"]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

try {
  await checkoutJourney("individual", { width: 320, height: 568 });
  await checkoutJourney("individual-desktop", { width: 1440, height: 900 });
  await checkoutJourney("individual-expired", { width: 390, height: 844 });
  await checkoutJourney("individual-retry", { width: 390, height: 844 }, true);
  await checkoutJourney("individual-clone", { width: 390, height: 844 }, "clone");
  console.log("Signed Individual checkout, reload, expiry, storage retry and sales-only access passed.");
} finally { await browser.close(); }
