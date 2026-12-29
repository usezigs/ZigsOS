// Isolated Spend UI. All invoice and catalog requests are intercepted locally.
import assert from "node:assert/strict";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

const browser = await launchTestBrowser();
const errors = [];

async function fits(panel) {
  const overflow = await panel.evaluate(root => {
    const boxes = [root, ...root.querySelectorAll(
      ".spend-options,.spend-stage,.spend-copy,.spend-brands,.spend-choice,.spend-search,.cards-pay-with,.cards-pay-with-row")];
    return boxes.filter(box => box.scrollWidth > box.clientWidth + 1).map(box => ({
      name: box.id || box.className, width: box.clientWidth, content: box.scrollWidth,
      elements: Array.from(box.querySelectorAll("*")).filter(child =>
        child.getBoundingClientRect().right > box.getBoundingClientRect().right + 1).map(child => child.className),
    }));
  });
  assert.deepEqual(overflow, []);
}

async function cards(page, panel, touch, disabled) {
  if (disabled) {
    await panel.getByText("Cards are not available yet", { exact: true }).waitFor();
    await panel.getByText("Personal cards require a supported card service.", { exact: false }).waitFor();
    assert.equal(await panel.getByRole("note").locator("button").count(), 0);
    await page.evaluate(async () => {
      const { installLiveCardsHost } = await import("/app-cards-preview.js");
      const { mountLiveCards } = await import("/card-live-host.js");
      installLiveCardsHost(root => mountLiveCards(root, { payWith: {} }));
      (await import("/app-loop.js")).draw();
    });
  } else {
    await panel.getByText("Couldn’t check Cards availability").waitFor();
    assert.equal(await panel.getByRole("button", { name: "Sign in to Cards" }).count(), 0);
    await panel.getByRole("button", { name: "Try again" }).press("Enter");
  }
  const button = panel.getByRole("button", { name: "Sign in to Cards", exact: true });
  await panel.locator('[aria-busy="false"]').waitFor();
  if (!disabled) assert.ok(await panel.locator('[data-key="spend-cards"]:focus').isVisible(),
    "Cards retains keyboard focus through the availability retry");
  assert.ok(await button.isEnabled());
  assert.ok(await button.evaluate(el => {
    const s = getComputedStyle(el);
    return s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== s.color;
  }));
  const art = panel.getByRole("img", { name: /Example Zigs prepaid/ });
  await art.waitFor();
  const finish = () => art.evaluate(el => getComputedStyle(el).backgroundColor);
  const initial = await finish();
  const picker = name => panel.getByRole("radio", { name });
  if (touch) await picker("Cobalt").tap();
  else await picker("Graphite").press("ArrowRight");
  assert.ok(await picker("Cobalt").isChecked());
  await art.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  assert.notEqual(await finish(), initial);
  if (!touch) {
    await art.hover();
    await page.waitForFunction(() => getComputedStyle(
      document.querySelector(".spend-face")).transform !== "none");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => getComputedStyle(
      document.querySelector(".spend-face")).transform === "none");
  }
  await panel.getByText("Restore existing card wallet").press("Enter");
  await panel.getByLabel("Card recovery phrase").waitFor();
  await panel.getByText(/Restore from legacy encrypted backup/).press("Enter");
  const restore = panel.getByRole("button", { name: "Restore backup file" });
  await restore.press("Enter");
  await panel.getByRole("alert").filter({ hasText: /Choose your encrypted card backup file/ }).waitFor();
  assert.ok(await restore.evaluate(node => node === document.activeElement));
  await panel.getByLabel("Encrypted card backup file", { exact: true }).evaluate(node => {
    Object.defineProperty(node, "files", { value: [{ text: async () => { throw new Error("Unreadable"); } }] });
  });
  await restore.press("Enter");
  await panel.getByRole("alert").filter({ hasText: /Couldn’t read the file/ }).waitFor();
  await fits(panel);
}

async function cardStatus(page) {
  await page.clock.install();
  await page.evaluate(async () => {
    const { mountLiveCards } = await import("/card-live-host.js");
    const { CARD_SOLANA_CHAIN } = await import("/card-laso-signin.js");
    const { CARD_USDC_MINT } = await import("/card-payment-signer.js");
    const root = document.createElement("div");
    root.id = "order-fixture";
    document.querySelector("#app").replaceChildren(root);
    const payer = "2".repeat(44), payee = "3".repeat(44), feePayer = "4".repeat(44);
    const order = { id: "fixture-order", state: "uncertain", payer, faceCents: 500,
      paymentUsdcAtomic: "5000000", providerFeeUsdcAtomic: "0" };
    let inventory = 0, checks = 0, quotes = 0;
    const fetchFn = async url => {
      const path = new URL(url).pathname.slice("/api/cards/pilot".length);
      if (!path) return Response.json({ payer, issuerConnected: true, order });
      if (path === "/cards") {
        if (!inventory++) return Response.json({}, { status: 503 });
        return Response.json({ items: [{ orderId: "older", lastFour: "4242", faceCents: 500, expiry: "12/30" }] });
      }
      if (path === "/cards/older") return Response.json({ status: "pending", displayState: "pending" });
      if (path.endsWith("/cancel")) return Response.json({ order: { ...order, state: "cancelled" } });
      if (path === "/orders") {
        quotes++;
        if (quotes === 3) return Response.json({}, { status: 503 });
        if (quotes === 5) return Response.json({ order: { ...order, payer: payee, faceCents: 10000 } });
        const amount = quotes === 1 ? 50 : 100;
        return Response.json({ state: "needsUsdc", availableUsdcAtomic: "10000001",
          shortfallUsdcAtomic: String(amount * 1000000 - 10000001), paymentUsdcAtomic: String(amount * 1000000),
          receive: { network: CARD_SOLANA_CHAIN, mint: CARD_USDC_MINT,
            payer: quotes === 4 ? payee : payer, tokenAccount: feePayer, accountInitialized: true } });
      }
      if (path.endsWith("/reconcile")) {
        if (!checks++) return Response.json({ order: { ...order, id: "other", state: "funded" } });
        return Response.json({ order: { ...order, state: "funded" } });
      }
      if (path.endsWith("/review")) {
        const validUntil = Date.now() + 30000;
        return Response.json({
          order: { ...order, state: "paymentReview", challenge: { id: "example", payee, feePayer,
            amountUsdcAtomic: order.paymentUsdcAtomic, validUntil } },
          approval: { x402Version: 2, product: "usa_prepaid_card", resourceUrl: "https://laso.finance/get-card?amount=5",
            scheme: "exact", network: CARD_SOLANA_CHAIN, asset: CARD_USDC_MINT, payTo: payee,
            paymentUsdcAtomic: order.paymentUsdcAtomic, faceCents: 500, providerFeeUsdcAtomic: "0",
            feePayer, validUntil, maxTimeoutSeconds: 60 },
        });
      }
      throw new Error("Unexpected card request");
    };
    mountLiveCards(root, { payWith: {}, indexedDB: null, fetchFn });
  });
  const panel = page.locator("#order-fixture");
  const action = name => panel.getByRole("button", { name, exact: true });
  await panel.getByText("Payment outcome unknown").waitFor();
  assert.equal(await action("Approve & pay USDC").count(), 0);
  await panel.getByText(/Couldn’t refresh issued cards/).waitFor();
  await action("Refresh issued cards").click();
  await action("Check balance").click();
  await panel.getByText(/Card details pending/).waitFor();
  assert.doesNotMatch(await panel.innerText(), /undefined|NaN|\$0\.00/);
  await action("Check order status").click();
  await panel.getByRole("alert").filter({ hasText: /match the status/ }).waitFor();
  assert.equal(await action("Review payment quote").count(), 0);
  await action("Check order status").click();
  await panel.getByText(/Status checked on this device/).waitFor();
  await action("Review payment quote").click();
  await action("Approve & pay USDC").waitFor();
  await panel.getByText("Provider fee 0 USDC").waitFor();
  assert.match(await panel.innerText(), /Network fee paid by 4{44}/);
  await fits(panel);
  await action("Approve & pay USDC").focus();
  await page.clock.fastForward(31000);
  await panel.getByRole("heading", { name: "Quote expired" }).waitFor();
  assert.equal(await action("Approve & pay USDC").count(), 0);
  assert.ok(await action("Review payment quote").evaluate(button => button === document.activeElement));
  await action("Cancel order").click();
  await action("Check price for $50").click();
  const funding = panel.getByRole("region", { name: "Pay with" });
  await funding.getByText(/Still needed · 39\.999999 USDC/).waitFor();
  await funding.getByText(/Balance checked on this device/).waitFor();
  await action("$100").press("Enter");
  assert.equal(await funding.count(), 0, "Old funding instructions must clear on a change of value");
  assert.ok(await action("$100").evaluate(button => button === document.activeElement));
  await action("Check price for $100").click();
  await funding.getByText(/Still needed · 89\.999999 USDC/).waitFor();
  await fits(panel);
  await action("Check balance again").click();
  await panel.getByRole("alert").filter({ hasText: /unavailable/ }).waitFor();
  assert.equal(await funding.count(), 0, "Failed balance read must clear the old shortfall");
  await action("Check price for $100").click();
  await panel.getByRole("alert").filter({ hasText: /could not complete/ }).waitFor();
  assert.equal(await funding.count(), 0, "Reject instructions for a different card account");
  await action("Check price for $100").click();
  await panel.getByRole("alert").filter({ hasText: /doesn’t match this card account/ }).waitFor();
  assert.equal(await action("Review payment quote").count(), 0);
}

async function check(width, height, colorScheme) {
  const touch = width < 600;
  const context = await browser.newContext({ viewport: { width, height }, colorScheme,
    hasTouch: touch, reducedMotion: touch ? "reduce" : "no-preference" });
  const page = await context.newPage();
  const disabled = width === 320;
  let probes = 0;
  const cardRequests = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path === "/card-live-host.js" || path === "/api/cards/config") cardRequests.push(path);
  });
  page.setDefaultTimeout(7500);
  page.on("pageerror", error => errors.push(error.name));
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  let catalog = 0;
  let failRead = false;
  const invoice = { id: "fixture-order", status: "unpaid", expiration: "2099-01-01T00:00:00Z", orders: [{ status: "created" }],
    payment: { method: "usdc_solana", amount: "25.050001", currency: "USDC", address: "2".repeat(44) } };
  await page.route("**/api/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/giftcards/invoices") {
      assert.equal(route.request().postDataJSON().package_id, "test");
      return route.fulfill({ json: { invoice } });
    }
    if (url.pathname === "/api/giftcards/invoices/fixture-order") {
      if (failRead) return route.fulfill({ status: 503, json: {} });
      return route.fulfill({ json: { invoice } });
    }
    if (route.request().method() === "GET") {
      if (url.pathname === "/api/cards/config") {
        if (disabled) return route.fulfill({ json: { enabled: false } });
        if (++probes === 1) return route.fulfill({ status: 503, json: {} });
        return route.fulfill({ json: { enabled: true, product: "usa_prepaid_card" } });
      }
      if (url.pathname === "/api/cards/pilot")
        return route.fulfill({ status: 401, json: { error: "unauthenticated" } });
      if (url.pathname === "/api/giftcards/products") {
        catalog++;
        if (catalog === 1) return route.fulfill({ status: 503, json: { configured: false } });
        if (catalog === 3) return route.fulfill({ json: { products: [null] } });
        if (catalog === 4) return route.fulfill({ json: { products: [
          { id: "custom", name: "Custom", currency: "USD", packages: [], range: { min: 10, max: 30, step: 5 } },
        ] } });
        if (catalog === 5) return route.fulfill({ json: { products: [
          { id: "increments", name: "Increments", currency: "USD", packages: [], range: { step: 5 } },
        ] } });
        const item = { name: "TestBrand".repeat(7), id: "fixture", currency: "USD",
          packages: [{ id: "test", value: 25 }] };
        return route.fulfill({ json: { products: catalog === 2 ? [] : [item] } });
      }
    }
    errors.push("unexpected API request");
    return route.abort();
  });
  assert.deepEqual(cardRequests, []);
  await page.evaluate(async () => {
    (await import("/app-state.js")).ui.tab = "feature-spend";
    (await import("/app-loop.js")).draw();
  });
  const panel = page.locator("#panel-feature-spend");
  const select = async id => {
    const button = panel.locator('[data-key="spend-' + id + '"]');
    if (touch) await button.tap();
    else await button.press("Enter");
    await settleOverview(page);
    assert.equal(await button.getAttribute("aria-pressed"), "true");
    assert.equal(await button.getAttribute("aria-controls"), "spend-content");
    assert.ok(await panel.locator("#spend-content").isVisible());
    if (!touch) assert.ok(await button.evaluate(node => node === document.activeElement));
    assert.equal(await panel.locator('.spend-choice[aria-pressed="true"]').count(), 1);
    await fits(panel);
  };
  await panel.getByRole("heading", { name: "Flexa checkout" }).waitFor();
  assert.deepEqual(cardRequests, []);
  if (width === 320) {
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await fits(panel);
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  }
  await select("cards");
  await cards(page, panel, touch, disabled);
  assert.deepEqual(cardRequests, disabled ? ["/api/cards/config", "/card-live-host.js"]
    : ["/api/cards/config", "/api/cards/config", "/card-live-host.js"]);
  await select("flexa");
  await panel.getByText(/amount and Flexa’s transparent address/).waitFor();
  assert.equal(await panel.locator(".spend-assets > span").count(), 3);
  await select("giftcards");
  await panel.getByText("Gift cards are unavailable right now.").waitFor();
  const uk = panel.getByRole("button", { name: "United Kingdom", exact: true });
  await uk.click();
  await panel.getByText(/No brands found/).waitFor();
  const search = panel.getByRole("searchbox");
  await search.fill("Test");
  await search.press("Enter");
  await panel.getByText("Could not load brands. Search again.").waitFor();
  assert.equal(await uk.getAttribute("aria-pressed"), "true");
  await search.press("Enter");
  await panel.locator(".spend-brand").click();
  const amount = panel.getByRole("spinbutton");
  for (const value of ["", "0", "9", "12", "31", "15"]) {
    await amount.fill(value);
    assert.equal(await amount.evaluate(node => node.checkValidity()), value === "15");
  }
  await panel.getByText("Redemption country · United Kingdom").waitFor();
  await panel.getByRole("button", { name: "United States", exact: true }).click();
  await panel.locator(".spend-brand").waitFor();
  assert.equal(await amount.count(), 0);
  assert.equal(catalog, 5);
  await panel.locator(".spend-brand").click();
  for (const value of ["0", "5.01", "5"]) {
    await amount.fill(value);
    assert.equal(await amount.evaluate(node => node.checkValidity()), value === "5");
  }
  await search.press("Enter");
  await panel.locator(".spend-brand").waitFor();
  await fits(panel);
  await panel.locator(".spend-brand").click();
  await panel.getByRole("button", { name: "25 USD" }).waitFor();
  await fits(panel);
  const action = name => panel.getByRole("button", { name, exact: true });
  assert.ok(await action("Create invoice").isDisabled());
  await action("25 USD").click();
  await action("Create invoice").click();
  await action("Open Send").waitFor();
  await panel.getByText(/25.050001 USDC/).waitFor();
  for (const expiration of [null, "invalid", "2099", "2099-02-30T00:00:00Z", "2000-01-01T00:00:00Z"]) {
    invoice.expiration = expiration;
    await action("Check delivery").click();
    await panel.getByText(/Payment details need verification/).waitFor();
    await panel.getByText("Awaiting payment", { exact: true }).waitFor();
    assert.equal(await action("Open Send").count(), 0);
  }
  invoice.expiration = "2099-01-01T00:00:00Z";
  await action("Check delivery").click();
  await action("Open Send").waitFor();
  await page.evaluate(async () => {
    const { ui, state } = await import("/app-state.js");
    Object.assign(ui, { sendPage: true, sendPageGid: state.gid, sendAsset: "zec",
      pay: [{ k: ++ui.payKey, to: "example-draft", amt: "1.25", memo: "" }] });
  });
  await action("Open Send").click();
  const reference = page.getByRole("complementary", { name: "Gift card invoice" });
  await reference.getByText(/25.050001 USDC/).waitFor();
  await reference.getByText(invoice.payment.address, { exact: true }).waitFor();
  assert.equal(await page.locator('#panel-send input[id^="s-to-"]').first().inputValue(), "example-draft");
  await page.evaluate(async () => {
    const { ui } = await import("/app-state.js");
    const { giftInvoiceReference } = await import("/app-giftcards.js");
    ui.sendReview = { requesting: true };
    if (giftInvoiceReference()) throw new Error("Invoice shown in an unrelated review");
    ui.sendReview = null;
    const { sol } = await import("/app-sol.js");
    const draft = sol.ctl.compose;
    sol.ctl.compose = { review: { asset: "sol" } };
    ui.sendAsset = "sol";
    if (giftInvoiceReference()) throw new Error("Invoice shown in a private Solana review");
    ui.sendAsset = "zec";
    if (!giftInvoiceReference()) throw new Error("Cached Solana review hid the invoice on ZEC");
    sol.ctl.compose = draft;
    if (!giftInvoiceReference()) throw new Error("Invoice missing after leaving review");
  });
  await reference.getByRole("button", { name: "Return to invoice" }).click();
  await panel.getByText(/Last known · Awaiting payment/).waitFor();
  assert.equal(await action("Open Send").count(), 0);
  failRead = true;
  await action("Check delivery").click();
  await panel.getByText(/Showing the last invoice/).waitFor();
  assert.equal(await action("Open Send").count(), 0);
  failRead = false;
  for (const [status, label] of [
    ["blocked", "Invoice blocked"], ["denied", "Payment rejected"], ["payment_error", "Payment issue"],
    ["payment_detected", "Payment detected · awaiting confirmation"],
    ["payment_confirmed", "Payment confirmed"], ["unknown", "Status unavailable"],
  ]) {
    invoice.status = status;
    await action("Check delivery").click();
    await panel.getByText(label, { exact: true }).waitFor();
    assert.equal(await action("Open Send").count(), 0);
  }
  invoice.status = "pending";
  await action("Check delivery").click();
  await panel.getByText("Preparing your gift card").waitFor();
  assert.equal(await action("Open Send").count(), 0);
  invoice.orders = [{ status: "delivered", redemption: { code: "example-only" } }, { status: "pending" }];
  await action("Check delivery").click();
  await panel.getByText("Item 2 · pending").waitFor();
  assert.equal(await action("Open Swap").count(), 0);
  assert.equal(await panel.getByText(/example-only/).isVisible(), false);
  await panel.getByText("Item 1 · Show redemption details").click();
  await panel.getByText(/example-only/).waitFor();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  assert.equal(await panel.getByText(/example-only/).isVisible(), false);
  invoice.status = "complete";
  const link = "https://example.invalid/redeem/example";
  invoice.orders[1] = { status: "delivered", redemption: { pin: "second-example", link } };
  await action("Check delivery").click();
  await panel.getByText("Order complete").waitFor();
  assert.equal(await action("Open Send").count(), 0);
  await action("Item 2 · Show redemption details").press("Enter");
  await panel.getByText(/second-example/).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async () => { throw new Error("Denied"); } },
    });
  });
  await panel.getByRole("button", { name: /Copy redemption link/ }).press("Enter");
  await page.waitForFunction(expected => window.getSelection().toString() === expected, link);
  await action("Item 2 · Hide details").click();
  assert.equal(await panel.getByText(link, { exact: true }).count(), 0);
  invoice.orders[1].redemption.link = "http://example.invalid/untrusted";
  await action("Check delivery").click();
  await action("Item 2 · Show redemption details").click();
  await panel.getByText(/Redemption link unavailable/).waitFor();
  assert.equal(await panel.getByRole("button", { name: /Copy redemption link/ }).count(), 0);
  assert.equal(await panel.getByText(/example-only/).count(), 0);
  await fits(panel);
  await select("cards");
  assert.ok(await panel.getByRole("radio", { name: "Cobalt" }).isChecked());
  await select("flexa");
  await panel.getByRole("button", { name: "Open Send for Flexa" }).click();
  await page.locator("#panel-send").waitFor();
  await cardStatus(page);
  await context.close();
}

try {
  await check(1440, 900, "dark");
  await check(390, 844, "light");
  await check(320, 568, "dark");
  assert.deepEqual(errors, []);
  console.log("Spend artwork, sign-in, catalog states, layout and Send navigation passed.");
} finally {
  await browser.close();
}
