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
  const shortestScreen = scene === "individual-review";
  if (shortestScreen) await action.scrollIntoViewIfNeeded();
  assert.ok(await action.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
  }), scene + (shortestScreen ? " keeps the action reachable" : " fits without scrolling to the primary action"));
}

async function checkoutJourney(kind, viewport) {
  const expired = kind === "business-expired";
  const blocked = kind === "business-unavailable";
  const business = kind === "business" || expired || blocked;
  const included = kind === "included";
  const invoice = { id: "a5".repeat(16), kind: business ? "pro" : "individual", network: "mainnet",
    amountLamports: business ? "1000000000" : "100000000", receiver: "Example private destination", status: "pending" };
  const calls = [], nonces = new Set();
  let businessId = "", paid = false, subscriptionRefreshFailed = false, individualReservation = null;
  const context = await browser.newContext({ viewport, reducedMotion: "reduce", colorScheme: business ? "light" : "dark" });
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
        return route.fulfill({ json: { available: true, claimed: blocked ? 0 : 10000, reserved: 0, billingReady: !blocked } });
      }
      const body = request.postData();
      const command = JSON.parse(body);
      const auth = await verifyBusinessRequest(new Request(request.url(), {
        method: request.method(), headers: await request.allHeaders(), body,
      }), body);
      assert.ok(!nonces.has(auth.nonce), "signed commands use a fresh nonce");
      nonces.add(auth.nonce);
      calls.push(command.type);
      if (command.type === "business.create") {
        assert.ok(business || included);
        assert.equal(command.label, "Example business");
        businessId = url.pathname.split("/")[3];
      }
      assert.equal(url.pathname, business || included ? "/api/business/" + businessId + "/commands" : "/api/plans/commands");
      const error = (status, code, message) => route.fulfill({ status, json: { error: { code, message } } });
      switch (command.type) {
        case "business.create":
          return route.fulfill({ json: { id: businessId } });
        case "business.snapshot":
          if (paid && !subscriptionRefreshFailed) {
            subscriptionRefreshFailed = true;
            return error(503, "temporarily_unavailable", "The example subscription status is temporarily unavailable.");
          }
          return route.fulfill({ json: { billingReady: !blocked, member: { role: "admin" }, wallets: [],
            business: { id: businessId, label: "Example business", walletCount: 1,
              subscription: paid || included ? { status: "active", periodEnd: Date.now() + 86400000 } : null } } });
        case "billing.invoice":
          assert.ok(business && !blocked);
          if (expired && calls.filter(call => call === "billing.invoice").length === 1) {
            return route.fulfill({ json: { invoice: { ...invoice, id: "a4".repeat(16), expiresAt: Date.now() + 2500 } } });
          }
          return route.fulfill({ json: { invoice } });
        case "creation.reserve": {
          assert.ok(!business && !included);
          assert.equal(command.expectedPriceLamports, invoice.amountLamports);
          assert.match(command.walletId, /^[a-f0-9]{20}$/);
          assert.match(command.creationId, /^[a-f0-9]{32}$/);
          if (individualReservation) {
            assert.deepEqual(command, individualReservation, "reloading reopens the same wallet reservation");
          } else individualReservation = command;
          return route.fulfill({ json: { claim: { status: "payment-pending", priceLamports: invoice.amountLamports }, invoice } });
        }
        case "billing.confirm":
          assert.equal(command.invoiceId, invoice.id);
          assert.equal(command.receiptHint, receipt);
          if (calls.filter(call => call === "billing.confirm").length === 1) {
            return error(409, "receipt_unverified", "The example receipt is still awaiting confirmation.");
          }
          paid = true;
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
    await picker.getByRole("radio", { name: business || included ? /Business wallet/ : /Individual wallet/ }).check();
    await picker.getByText(blocked ? "Free during the launch offer" : "0.1 SOL one-time", { exact: true }).waitFor();
    await settleOverview(page);
    await button(picker, "Use this plan").press("Enter");
    await button(page, "Use this arrangement").press("Enter");
    await page.locator("#my-name").fill("Example device");
    await button(page, "Skip for now").press("Enter");
    await button(page, "Continue without protection").press("Enter");

    const review = page.locator(".intent-review");
    const plan = review.getByRole("region", { name: "Wallet plan" });
    const reviewDialog = page.getByRole("dialog").filter({ has: review });
    await review.waitFor();
    await settleOverview(page);
    const walletName = review.getByRole("textbox", { name: "Wallet name" });
    await walletName.fill("Example wallet");
    await page.waitForFunction(async () => (await import("/app-state.js")).ui.createDraft?.name === "Example wallet");
    if (business || included) {
      assert.ok(await button(reviewDialog, "Start wallet setup").isDisabled());
      await plan.getByRole("textbox", { name: "New business name" }).fill("Example business");
      await button(plan, "Create business profile").click();
      await plan.getByRole("combobox", { name: "Business" }).waitFor();
      assert.match(await plan.innerText(), /1 of 10 wallet places used/);
    }
    if (blocked) {
      const alternate = button(reviewDialog, "Switch to Individual");
      await reviewDialog.getByText("Business billing is unavailable here.").waitFor();
      assert.equal(await button(reviewDialog, "Continue to payment").count(), 0);
      const networks = review.locator(".intent-review-network");
      assert.deepEqual(await networks.allTextContents(), ["Zcash Mainnet", "Private Solana Mainnet"]);
      const appearance = await networks.evaluateAll(nodes => nodes.map(node => {
        const { color, fontSize, fontWeight } = getComputedStyle(node);
        return { color, fontSize, fontWeight };
      }));
      assert.deepEqual(appearance[0], appearance[1]);
      const approvalSummary = await review.getByText("Payment approvals", { exact: true }).locator("..").innerText();
      await inspect(page, alternate, "business-billing-unavailable");
      await alternate.press("Enter");
      await plan.getByText("Free during the launch offer").waitFor();
      assert.equal(await review.getByRole("textbox", { name: "Wallet name" }).inputValue(), "Example wallet");
      assert.equal(await review.getByText("Payment approvals", { exact: true }).locator("..").innerText(), approvalSummary);
      assert.equal(await button(reviewDialog, "Start wallet setup").isEnabled(), true);
      assert.equal(calls.filter(call => call === "billing.invoice").length, 0);
      assert.deepEqual(errors, []);
      return;
    }
    if (included) {
      assert.match(await plan.innerText(), /Included in your plan/);
      assert.ok(await button(reviewDialog, "Start wallet setup").isEnabled());
      assert.equal(await button(reviewDialog, "Continue to payment").count(), 0);
      assert.equal(calls[0], "business.create");
      assert.ok(calls.length >= 2);
      assert.ok(calls.slice(1).every(call => call === "business.snapshot"));
      assert.deepEqual(errors, []);
      await inspect(page, button(reviewDialog, "Start wallet setup"), "business-included-review");
      return;
    }

    const continueToPayment = button(reviewDialog, "Continue to payment");
    assert.match(await plan.innerText(), business ? /1 SOL monthly/ : /0.1 SOL one-time/);
    await inspect(page, continueToPayment, kind + "-review");
    await continueToPayment.press("Enter");
    const checkout = dialog(page, "Plan checkout");
    await checkout.waitFor();
    assert.equal(await checkout.getByRole("textbox", { name: "Wallet name" }).count(), 0);
    assert.equal(await checkout.getByRole("button", { name: "Receive your first deposit" }).count(), 0);
    assert.equal(await checkout.locator(".plan-payment-amount").innerText(), business ? "1 SOL" : "0.1 SOL");
    assert.match(await checkout.innerText(), /Private SOL payment · Solana Mainnet/);
    const paymentStatus = checkout.locator(".plan-payment-status");
    assert.equal(await paymentStatus.innerText(), "Awaiting confirmation");
    const verifyPayment = button(checkout, "Check private payment");
    if (expired) {
      const destination = checkout.getByText("Private payment destination", { exact: true });
      await destination.waitFor();
      await page.clock.fastForward(2900);
      await checkout.getByText(/This payment window has closed/).waitFor();
      assert.equal(await destination.count(), 0);
      assert.ok(await verifyPayment.isEnabled(), "older receipts can still be checked");
      assert.equal(calls.filter(call => call === "billing.invoice").length, 1);
      await button(checkout, "Request a new invoice").press("Enter");
      await checkout.getByText("Private payment destination", { exact: true }).waitFor();
      assert.equal(calls.filter(call => call === "billing.invoice").length, 2);
      assert.equal(calls.filter(call => call === "billing.confirm").length, 0);
    }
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
    if (!business) assert.ok(await returnedName.evaluate(node => node.readOnly));
    await continueToPayment.press("Enter");
    await checkout.waitFor();
    assert.equal(await reference.inputValue(), receipt, "Back preserves the receipt reference on the current invoice");
    if (!business) {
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
      assert.equal(await paymentStatus.innerText(), "Awaiting confirmation");
    }

    await reference.fill(receipt);
    await verifyPayment.press("Enter");
    await checkout.getByRole("alert").filter({ hasText: "example receipt" }).waitFor();
    assert.equal(await reference.inputValue(), receipt);
    assert.equal(await paymentStatus.innerText(), "Awaiting confirmation");
    await verifyPayment.press("Enter");
    await checkout.getByText("Payment confirmed", { exact: true }).waitFor();
    assert.equal(await reference.count(), 0);
    if (business) {
      await checkout.getByRole("alert").filter({ hasText: "temporarily unavailable" }).waitFor();
      await button(checkout, "Refresh subscription status").press("Enter");
      await button(checkout, "Refresh subscription status").waitFor({ state: "detached" });
    }
    await inspect(page, button(checkout, "Continue to wallet review"), kind + "-checkout-confirmed");
    await button(checkout, "Continue to wallet review").press("Enter");
    await review.waitFor();
    assert.ok(await button(reviewDialog, "Start wallet setup").isEnabled());
    assert.match(await plan.innerText(), business ? /Included in your plan/ : /Payment confirmed/);
    assert.equal(await continueToPayment.count(), 0);
    assert.equal(await review.getByRole("textbox", { name: "Wallet name" }).inputValue(), "Example wallet");
    assert.equal(await page.evaluate(async () => (await import("/app-state.js")).state.groups.length), 0);
    if (business) {
      const billingAt = calls.indexOf("billing.invoice");
      assert.equal(calls[0], "business.create");
      assert.ok(billingAt >= 2);
      assert.ok(calls.slice(1, billingAt).every(call => call === "business.snapshot"));
      const initialInvoice = expired ? ["billing.invoice", "business.snapshot"] : [];
      assert.deepEqual(calls.slice(billingAt), [...initialInvoice, "billing.invoice", "billing.confirm",
        "billing.confirm", "business.snapshot", "business.snapshot"]);
    } else assert.deepEqual(calls, ["creation.reserve", "creation.reserve", "billing.confirm", "billing.confirm"]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

try {
  await checkoutJourney("individual", { width: 320, height: 568 });
  await checkoutJourney("business", { width: 390, height: 844 });
  await checkoutJourney("business-expired", { width: 390, height: 844 });
  await checkoutJourney("business-unavailable", { width: 390, height: 844 });
  await checkoutJourney("included", { width: 1440, height: 900 });
  console.log("Individual checkout reload, Business payment and expiry, receipt retry, subscription refresh, plan switching and included Business creation path passed.");
} finally { await browser.close(); }
