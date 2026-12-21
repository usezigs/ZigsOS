// The real checkout UI with an isolated payment-status service. No wallet or invoice is created on a network.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
const output = browserOutput("plan-checkout");
const syntheticDestination = "solana-devnet:" + "00".repeat(99);
const syntheticReceipt = "synthetic-receipt-reference";

try {
  for (const [width, height] of [[320, 568], [390, 844], [1440, 900]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      await page.route(OVERVIEW_ORIGIN + "/business-client.js", route => route.fulfill({
        contentType: "application/javascript",
        body: `export class BusinessClient {
          command(scope, command) { return window.planCheckoutFixture.command(scope, command); }
          campaign() { return Promise.resolve({ available: true, billingReady: true, claimed: 10000, reserved: 0 }); }
        }`,
      }));
      await overviewFixture(context, page);
      await page.evaluate(async (receiver) => {
        const { ui, state } = await import("/app-state.js");
        const { setZ } = await import("/app-engine.js");
        const { setDb } = await import("/app-groups.js");
        const { planState } = await import("/app-plan-state.js");
        const { draw } = await import("/app-loop.js");
        setZ({}); setDb({});
        (await import("/app-keystore.js")).acknowledgeUnprotectedSetup();
        Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
        document.documentElement.dataset.walletPlans = "1";
        document.documentElement.dataset.theme = innerWidth > 800 ? "dark" : "light";
        const draft = { name: "Example treasury", label: "Example device", n: 3, t: 2, ownership: "shared" };
        Object.assign(ui, { tab: "overview", create: true, createStep: 3, walletPlanKind: "individual",
          intentEntry: null, planTypeChosen: true, peopleChosen: true, createDraft: draft, net: "testnet" });
        planState.campaign = { available: true, billingReady: true, claimed: 10000, reserved: 0 };
        planState.campaignAt = Date.now();
        const original = { scope: "campaign", kind: "individual", id: "fixture-invoice", walletId: "fixture-wallet",
          amountLamports: "123456789", network: "devnet", route: "zolana-private", status: "pending",
          expiresAt: Date.now() + 120_000, receiver };
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
          writeText(value) { window.planCheckoutFixture.copied = value === receiver; return Promise.resolve(); },
        } });
        window.planCheckoutFixture = {
          calls: [], reply: "pending",
          async command(scope, command) {
            this.calls.push({ scope, type: command.type, id: command.invoiceId, hint: command.receiptHint });
            if (this.reply === "unknown") throw Object.assign(new Error("Synthetic unavailable"), { code: "verification_unavailable" });
            if (this.reply === "unverified") throw Object.assign(new Error("Synthetic rejected receipt"), { code: "payment_not_verified" });
            return { invoice: { ...original, status: this.reply === "paid" ? "paid" : "pending" },
              pending: this.reply !== "paid" };
          },
          show(overrides = {}) { planState.invoice = { ...original, ...overrides }; draw(); },
          business(active) {
            planState.invoice = active ? { ...original, kind: "pro", scope: "example-business" } : null;
            ui.walletPlanKind = "business"; planState.resume = null;
            planState.selectedBusiness = "example-business";
            planState.snapshots = { "example-business": { billingReady: false, member: { role: "admin" },
              business: { id: "example-business", label: "Example business", walletCount: 1,
                subscription: active ? { status: "active", periodEnd: Date.now() + 120_000 } : null } } };
            draw();
          },
          sameDraft() { return ui.createDraft === draft && ui.net === "testnet" && draft.n === 3 && draft.t === 2; },
          async resume() {
            const { writeCreationDraft } = await import("/business-store.js");
            const { resumePlanCreation } = await import("/app-plan-state.js");
            await writeCreationDraft({ status: "draft", kind: "individual", walletId: "fixture-wallet",
              setup: { ...draft, network: "testnet" }, invoice: original, claim: { invoiceId: original.id } });
            planState.invoice = null;
            await resumePlanCreation();
            return !planState.invoice && planState.resume?.invoice?.id === original.id && ui.createDraft.name === draft.name
              && ui.createDraft.n === draft.n && ui.createDraft.t === draft.t && ui.net === "testnet";
          },
        };
        planState.resume = { kind: "individual", walletId: original.walletId,
          setup: { ...draft, network: "testnet" }, invoice: original };
        ui.planCheckout = true;
        window.planCheckoutFixture.show();
      }, syntheticDestination);

      const dialog = page.getByRole("dialog", { name: "Plan checkout" });
      const invoice = dialog.getByRole("region", { name: "Private payment invoice" });
      const check = dialog.getByRole("button", { name: "Check private payment", exact: true });
      const reference = invoice.locator('[data-key="plan-checkout-receipt"]');
      const copy = invoice.getByRole("button", { name: "Copy destination", exact: true });
      const shot = async name => {
        await settleOverview(page);
        assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
        await page.screenshot({ path: resolve(output, name + "-" + width + ".png"),
          mask: [page.locator(".plan-invoice-destination, [data-key=plan-checkout-receipt]")], maskColor: "#343b45" });
      };
      await invoice.getByText("Awaiting payment", { exact: true }).waitFor();
      assert.ok(await invoice.getByText("0.123456789 SOL", { exact: true }).isVisible());
      assert.ok(await invoice.getByText("Private SOL payment · Solana Devnet", { exact: true }).isVisible());
      assert.ok(await check.evaluate(node => node.getBoundingClientRect().bottom <= innerHeight + 1),
        "the status action is visible beside the plan footer on short phones");
      await shot("awaiting");
      await check.click();
      assert.equal(await page.evaluate(() => globalThis.planCheckoutFixture.calls.length), 0, "a blank receipt makes no check request");
      await invoice.getByText("Paste the private receipt reference from the wallet you paid with.", { exact: true }).waitFor();
      await page.waitForFunction(() => document.activeElement?.dataset.key === "plan-checkout-receipt");
      await invoice.getByText("Private payment destination", { exact: true }).click();
      const cutoff = invoice.locator("time");
      const iso = await cutoff.getAttribute("datetime");
      const displayed = await cutoff.innerText();
      assert.ok(displayed.includes(iso.slice(0, 4)) && /\d{1,2}:\d{2}:\d{2}/.test(displayed));
      assert.match(await reference.getAttribute("aria-describedby"), /plan-receipt-help/);
      await invoice.getByText(/Never paste a recovery phrase or public transaction ID/).waitFor();
      await invoice.getByText("Invoice · fixture-invoice").waitFor();
      await copy.click();
      assert.ok(await page.evaluate(() => globalThis.planCheckoutFixture.copied));
      await reference.fill(syntheticReceipt);
      await reference.press("Enter");
      await invoice.getByText("Awaiting confirmation", { exact: true }).waitFor();
      assert.equal(await reference.inputValue(), syntheticReceipt);
      assert.equal(await copy.count(), 0);
      await page.evaluate(() => { globalThis.planCheckoutFixture.reply = "unknown"; });
      await check.click();
      await invoice.getByText("Payment status unknown", { exact: true }).waitFor();
      assert.equal(await copy.count(), 0);
      await shot("unknown");
      await page.evaluate(() => { globalThis.planCheckoutFixture.reply = "unverified"; });
      await check.click();
      await invoice.getByText("Receipt didn’t verify", { exact: true }).waitFor();
      await page.evaluate(() => globalThis.planCheckoutFixture.show({ network: "unknown" }));
      await invoice.getByText(/Incomplete invoice/).waitFor();
      assert.equal(await invoice.getByText(/Mainnet/).count(), 0);
      assert.equal(await copy.count(), 0);
      for (const change of [{ amountLamports: "0" }, { receiver: " " }, { route: "public" }, { expiresAt: null }]) {
        await page.evaluate(change => globalThis.planCheckoutFixture.show(change), change);
        await invoice.getByText(/Incomplete invoice/).waitFor();
        assert.equal(await invoice.locator(".plan-destination-details").count(), 0);
      }
      await page.evaluate((receiptHint) => globalThis.planCheckoutFixture.show({ expiresAt: Date.now() - 100, receiptHint }), syntheticReceipt);
      await invoice.getByText("Payment window expired", { exact: true }).waitFor();
      assert.ok(await invoice.getByText(/Payment cutoff was/).isVisible());
      assert.equal(await copy.count(), 0);
      await page.evaluate(() => { globalThis.planCheckoutFixture.reply = "paid"; });
      await check.click();
      await invoice.getByText("Payment confirmed", { exact: true }).waitFor();
      assert.equal(await reference.count(), 0);
      assert.ok(await dialog.getByRole("button", { name: "Continue to wallet review" }).isEnabled());
      assert.ok(await page.evaluate((receipt) => globalThis.planCheckoutFixture.calls.length === 4
        && globalThis.planCheckoutFixture.calls.every(c => c.scope === "campaign" && c.type === "billing.confirm"
          && c.id === "fixture-invoice" && c.hint === receipt), syntheticReceipt),
      "all retries check the original invoice and receipt alone");
      await dialog.getByRole("button", { name: "Continue to wallet review" }).press("Enter");
      const review = page.getByRole("region", { name: "Wallet plan" });
      await review.getByText("Payment confirmed", { exact: true }).waitFor();
      assert.match(await review.innerText(), /0\.123456789 SOL one-time/);
      await page.evaluate(() => globalThis.planCheckoutFixture.business(true));
      await review.getByText("Contact sales", { exact: true }).waitFor();
      assert.equal(await page.locator(".plan-invoice-review").count(), 0);
      assert.equal(await page.getByRole("button", { name: /Start wallet setup|Continue to payment/ }).count(), 0);
      assert.equal(await page.evaluate(async () => {
        const { preparePlanCreation } = await import("/app-plan-state.js");
        try { await preparePlanCreation({}); } catch (error) { return error.code; }
      }), "contact_sales");
      await page.evaluate(() => globalThis.planCheckoutFixture.business(false));
      await review.getByText("Contact sales", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Switch to Individual", exact: true }).click();
      await review.getByText("0.1 SOL once", { exact: true }).waitFor();
      assert.ok(await page.evaluate(() => globalThis.planCheckoutFixture.sameDraft()));
      assert.ok(await page.evaluate(() => globalThis.planCheckoutFixture.resume()),
        "resuming uses the stored invoice and original setup choices");
    } finally { await context.close(); }
  }
  console.log("Checkout state, receipt-only retries, sales-only Business and draft-preserving plan switch passed at three widths.");
} finally {
  await browser.close();
}
