// Provider-inspired journeys, with external requests blocked and no wallet fixtures.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
const base = process.env.WORKSPACE_URL || "http://127.0.0.1:8787";
const output = browserOutput("enterprise"), browser = await launchTestBrowser(), checks = [], errors = [], requests = [];
const check = (condition, label) => { assert.ok(condition, label); checks.push(label); };
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
const page = await context.newPage(); page.setDefaultTimeout(6000);
page.on("pageerror", error => errors.push(error.message));
page.on("request", request => requests.push([request.method(), new URL(request.url()).pathname]));
await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
const nav = async id => {
  await page.evaluate(id => { location.hash = id; }, id);
  await page.locator(`.ws-nav a[href="#${id}"][aria-current]`).waitFor({ state: "attached" });
  if (await page.locator('.ws-access-status').count() && await page.locator('button[data-unavailable]').count()) {
    await page.locator('.ws-access-status').click();
    await page.getByRole('button', { name: 'Explore example flow', exact: true }).click();
  }
};
const next = async () => page.getByRole("button", { name: "Continue", exact: true }).click();
const shot = async name => { await page.evaluate(() => { document.querySelector('#workspace-status').hidden = true; document.activeElement?.blur(); }); await page.screenshot({ path: resolve(output, name + ".png"), fullPage: true }); };
try {
  await page.goto(base + "/workspace.html#enterprise");
  await page.getByRole("heading", { name: "Enterprise overview", level: 1, exact: true }).waitFor();
  for (const theme of ["dark", "light"]) for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: width > 760 ? 1000 : 844 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const id of ["enterprise", "company-cards", "virtual-accounts", "bank-payouts", "payee-portal", "api-and-webhooks", "dedicated-support"]) {
      await nav(id);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${id} fits ${width}px ${theme}`);
      check(await page.locator('.ent-provider .icon-object svg').count() === 1, `${id} uses original dimensional artwork`);
      if (id === "bank-payouts") {
        const route = page.locator(".ent-payout-route");
        check(await route.evaluate(element => Array.from(element.children).map(stop => stop.textContent.trim()).join(" → ")
          === "USDC treasury → Bridge → Bank account"), `Payout stages retain their names and order at ${width}px ${theme}`);
        check(await route.locator(".ent-payout-hop").evaluateAll(hops => hops.length === 2 && hops.every(hop => {
          const [arrow, label] = hop.children;
          const a = arrow.getBoundingClientRect(), b = label.getBoundingClientRect();
          return arrow.dataset.icon === "forward" && a.top < b.bottom && a.bottom > b.top;
        })), `Route arrows stay beside their destination at ${width}px ${theme}`);
      }
      if (id === "enterprise" || id === "company-cards") {
        const specimen = page.getByRole("img", { name: /^Example.*card ending.*Cannot be used to pay\.$/i });
        check(await specimen.getByText("Example card", { exact: true }).isVisible(),
          `${id}: example scope travels with the visible card at ${width}px ${theme}`);
      }
      if (id === 'company-cards') check(await page.locator('.ent-payment-card').evaluate(card => {
        const shape = card.getBoundingClientRect(), gallery = card.closest('.ent-card-gallery').getBoundingClientRect();
        return shape.left >= gallery.left + 4 && shape.right <= gallery.right - 4;
      }), `Dimensional card remains fully visible at ${width}px ${theme}`);
      if ([1440, 390, 320].includes(width)) await shot(`${id}-${theme}-${width}`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await nav("company-cards");
  await page.getByRole("button", { name: "Create card", exact: true }).click();
  await page.getByLabel("Card label", { exact: true }).fill("Project tools");
  await next();
  await page.getByLabel("Monthly limit · USD", { exact: true }).fill("250");
  await page.getByLabel("Per-transaction limit · USD", { exact: true }).fill("500");
  await next();
  check(await page.getByText("The per-transaction limit must fit within the monthly limit.", { exact: true }).isVisible(), "Issuance blocks contradictory limits");
  await page.getByLabel("Per-transaction limit · USD", { exact: true }).fill("100");
  await page.getByLabel("Usage", { exact: true }).selectOption("Single purchase");
  await next(); await shot("card-issuance-review");
  await page.setViewportSize({ width: 390, height: 844 }); await shot('card-issuance-review-mobile');
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Issuance review fits a phone');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Issue card", exact: true }).click();
  await page.getByRole("heading", { name: "Example card ready", exact: true }).waitFor();
  check(await page.locator('.ent-card-selector').getByRole('button', { name: /Project tools.*9015/ }).count() === 1, "Issued card has a distinguishing suffix");
  check(await page.locator(".ent-card-summary").innerText().then(text => text.includes("retires after one approved purchase")), "Single-use consequences appear with the card");
  await page.getByRole("button", { name: "Manage spending controls", exact: true }).click();
  check(await page.getByRole("checkbox").count() === 3, "Spending controls expose purchase rules");
  check(await page.getByLabel("Single-use card", { exact: false }).isChecked(), "Single-use choice survives issuance");
  const monthly = page.getByLabel("Monthly limit · USD", { exact: true });
  await monthly.fill("50");
  await page.getByRole("button", { name: "Save spending controls" }).click();
  check(await monthly.evaluate(node => document.activeElement === node
    && node.form.querySelectorAll('[aria-errormessage="card-limit-error"]').length === 2),
  "Both limits share the error and focus goes to the edited monthly limit");
  await monthly.fill("300");
  await page.getByRole("button", { name: "Save spending controls", exact: true }).click();
  check(await page.locator('.ent-card-summary').innerText().then(text => text.includes('$300.00')), "Card limit updates across workspace");
  await page.getByRole("button", { name: "Freeze card", exact: true }).click();
  check(await page.locator('.ent-card-frozen').isVisible(), "Frozen state appears on dimensional card");
  await page.getByRole("button", { name: "Unfreeze card", exact: true }).click();
  await page.getByRole("button", { name: "Card details", exact: true }).click();
  check(await page.locator('#workspace-detail').innerText().then(text => text.includes('DEMO')), "Card detail reveal remains non-spendable");
  await nav("company-cards");
  await page.getByRole("button", { name: "Create card", exact: true }).click();
  await page.getByLabel("Card label", { exact: true }).fill("Travel reserve");
  await page.getByLabel("Card type", { exact: true }).selectOption("Physical");
  const delivery = "Cardholder’s verified address";
  await page.getByLabel("Delivery destination", { exact: true }).selectOption(delivery);
  await next(); await next();
  await page.getByRole("button", { name: "Issue card", exact: true }).click();
  check(await page.getByRole("heading", { name: "Example physical card ordered", exact: true }).isVisible(), "Physical issuance shows shipping lifecycle");
  await page.getByRole('button', { name: 'Track delivery', exact: true }).click();
  const detail = page.locator('#workspace-detail');
  const currentExampleStage = detail.locator('[aria-current="step"]');
  const deliveryScope = detail.getByText(/This preview cannot ship or activate a card/);
  check(await detail.getByText(delivery, { exact: true }).isVisible(),
    'The physical delivery record keeps the reviewed destination');
  check(await deliveryScope.isVisible() && await currentExampleStage.getByText('Personalization', { exact: true }).isVisible(),
    'Physical delivery identifies the example and the current stage');
  await page.getByRole('button', { name: 'Preview next delivery stage', exact: true }).click();
  await page.getByRole('button', { name: 'Preview next delivery stage', exact: true }).click();
  check(await deliveryScope.isVisible() && await currentExampleStage.getByText('Delivery confirmed', { exact: true }).isVisible(),
    'The example scope stays visible at the activation decision');
  await shot('physical-card-example');
  await page.getByRole('button', { name: 'Activate example card', exact: true }).click();
  check(await detail.innerText().then(text => text.includes('Active'))
    && await deliveryScope.isVisible() && await currentExampleStage.count() === 0,
  'Physical delivery completes the example timeline with the scope still visible');
  await nav("company-cards");
  await page.getByRole('button', { name: 'Fund program', exact: true }).click();
  await page.getByLabel("Source wallet", { exact: true }).selectOption("Reserve · public USDC");
  await next();
  check(await page.getByText("3 of 5 signing devices", { exact: true }).isVisible(),
    "A Reserve allocation shows the Reserve signing rule");
  await page.getByRole('button', { name: 'Request funding approvals', exact: true }).click();
  await nav('approvals');
  check(await page.getByRole('cell', { name: 'Card program · Monthly card allocation', exact: true }).count() === 1, 'Program funding requires a separate approval');
  await page.getByRole("button", { name: "Review Card program · Monthly card allocation" }).click();
  check(await detail.getByText("3 of 5 devices", { exact: true }).isVisible()
    && await detail.getByText("0 of 3", { exact: true }).isVisible(),
    "Funding approval preserves the source and required threshold");
  await nav('company-cards');
  await page.locator('.ent-card-selector').getByRole('button', { name: /Software.*4242/ }).click();
  await page.getByRole('button', { name: 'Transactions', exact: true }).click();
  await page.getByRole('button', { name: 'View record 2', exact: true }).click();
  check(await detail.getByText('Example card transaction.', { exact: true }).isVisible()
    && await detail.getByText('Nov 21, 16:18', { exact: true }).isVisible()
    && await detail.locator('.ws-record-summary').getByText('Pending', { exact: true }).isVisible(),
  'The card record identifies its example scope, transaction date and pending status');
  await page.getByLabel('Receipt reference', { exact: true }).fill('INV-EXAMPLE-240');
  await page.getByRole('button', { name: 'Attach receipt reference', exact: true }).click();
  check(await page.getByRole('cell', { name: 'INV-EXAMPLE-240', exact: true }).isVisible()
    && await detail.getByText('INV-EXAMPLE-240', { exact: true }).isVisible(),
  'Attaching a receipt keeps the same card record open and updates the ledger');
  await page.setViewportSize({ width: 390, height: 844 });
  await detail.getByRole('heading', { name: 'Cloud infrastructure' }).scrollIntoViewIfNeeded();
  await shot('card-transaction-receipt-390');
  await detail.getByRole('button', { name: 'Close details', exact: true }).click();
  await detail.waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nav("virtual-accounts");
  await page.getByRole("button", { name: "Request account", exact: true }).click();
  await page.getByRole('checkbox', { name: 'I have reviewed this example Enterprise profile', exact: true }).check();
  await next();
  await page.getByLabel("Account label", { exact: true }).fill("Partner EUR");
  await page.getByLabel("Currency", { exact: true }).selectOption("EUR");
  await page.getByLabel("Settlement wallet", { exact: true }).selectOption("Reserve");
  await next(); await shot('account-opening-review');
  await page.getByRole("button", { name: "Create virtual account", exact: true }).click();
  check(await page.getByRole("heading", { name: "Partner EUR", exact: true }).isVisible(), "Account opening selects new currency account");
  check(await page.getByText("No transfers received on this account.").isVisible()
    && await page.getByText("INV-1208").count() === 0, "A new account has no inherited transfer history");
  check(await page.locator('.ent-account-main').innerText().then(text => text.includes('SEPA') && text.includes('EXAMPLE')), "Account instructions show rail and non-fundable identifier");
  await page.getByRole("button", { name: "Edit settlement route", exact: true }).click();
  await page.getByLabel("Settlement wallet", { exact: true }).selectOption("Payroll"); await next();
  await page.getByRole("button", { name: "Save settlement route", exact: true }).click();
  check(await page.locator('.ent-account-main').innerText().then(text => text.includes('Payroll')), "Settlement destination edit persists in page memory");
  await page.locator(".ent-account-selector button").first().click();
  check(await page.getByText("INV-1208", { exact: true }).isVisible(),
    "Returning to the existing account restores its incoming transfers");
  await nav("bank-payouts");
  await page.locator('.ws-head').getByRole("button", { name: "Prepare bank payout", exact: true }).click();
  await page.getByLabel("Currency", { exact: true }).selectOption("EUR"); await next();
  check(await page.getByText("Choose SEPA for EUR, or ACH / Wire for USD.", { exact: true }).isVisible(), "Bank payout blocks a rail/currency mismatch");
  await page.getByLabel("Bank rail", { exact: true }).selectOption("SEPA"); await next();
  await page.getByRole('checkbox', { name: 'I have checked the beneficiary and bank details', exact: true }).check();
  await page.setViewportSize({ width: 320, height: 700 });
  await next();
  const payoutReview = page.locator('.workspace-wizard-review');
  check(await payoutReview.getByRole('heading', { name: 'Review quote' }).evaluate(node => {
    const box = node.getBoundingClientRect();
    return node === document.activeElement && box.top >= 0 && box.bottom <= innerHeight;
  }), 'Payout review heading receives focus within the narrow viewport');
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Bank payout review fits a 320px phone');
  await shot('bank-payout-review-320');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await shot('bank-payout-review');
  check(await payoutReview.getByText('2 of 3 signing devices', { exact: true }).isVisible(), 'Review preserves approval requirement');
  check(await payoutReview.getByText('Studio partner', { exact: true }).isVisible()
    && await payoutReview.getByText('EXAMPLE · •••• 5720', { exact: true }).isVisible()
    && await payoutReview.getByText('November services', { exact: true }).isVisible(), 'The quote retains the reviewed destination and payment reference');
  await page.getByRole("button", { name: "Request payout approvals", exact: true }).click();
  check(await detail.innerText().then(text => text.includes('Needs review'))
    && await currentExampleStage.getByText('Wallet approvals', { exact: true }).isVisible(), 'Payout enters approval stage');
  const reviewedAmount = await page.evaluate(() => new Intl.NumberFormat("en-US", { style: "currency", currency: "EUR" }).format(2400));
  check(await detail.locator('.ws-record-summary').getByText(reviewedAmount, { exact: true }).count() === 1
    && await detail.getByText('November services', { exact: true }).isVisible()
    && await detail.getByText('SEPA', { exact: true }).isVisible()
    && await detail.getByText('EXAMPLE · •••• 5720', { exact: true }).isVisible(),
  'The bank payout record retains the reviewed amount, reference, bank rail and masked destination');
  await page.getByRole("button", { name: "Record example approval", exact: true }).click();
  await page.getByRole("button", { name: "Preview next settlement stage", exact: true }).click();
  await page.getByRole("button", { name: "Preview next settlement stage", exact: true }).click();
  check(await page.locator('#workspace-detail').innerText().then(text => text.includes('Completed') && text.includes('No bank or settlement provider is contacted')), 'Example scope remains visible in the completed payout');
  await page.getByRole('button', { name: 'Close details', exact: true }).press('Enter');
  check(await page.locator('#workspace-title').evaluate(node => node === document.activeElement), 'Closing the payout restores focus to the workspace title');
  await nav('payee-portal');
  await page.getByRole('button', { name: 'Preview payee experience', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 568 });
  await next();
  const destination = page.getByLabel("Example destination", { exact: true });
  await destination.selectOption({ index: 1 });
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByLabel("Payout method", { exact: true }).selectOption("Private SOL");
  await next();
  check(await destination.inputValue() === "EXAMPLE-SOL-01", "A new route resets the sample bank destination");
  await destination.selectOption("EXAMPLE-SOL-02");
  await next();
  check(await page.locator(".ent-wizard-form").evaluate(form =>
    form.innerText.includes("EXAMPLE-SOL-02") && form.innerText.includes("Use sample details only")
    && form.querySelector("h2") === document.activeElement
    && form.getBoundingClientRect().top >= 0 && form.getBoundingClientRect().top < innerHeight),
  "Review shows the selected synthetic destination and warning with the step in view");
  await page.getByRole('button', { name: 'Submit payout preference', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  check(await page.locator('[data-workspace-records="payee-portal"] tbody tr').first().innerText().then(text => text.includes('Needs review')), 'Payee destination requires company review');
  await nav('api-and-webhooks');
  await page.getByRole('button', { name: 'Bridge', exact: true }).click();
  await page.getByRole('button', { name: 'View Bridge', exact: true }).last().click();
  check(await page.locator('.ent-payload').innerText().then(text => text.includes('"example": true')), 'Provider event exposes illustrative payload');
  await page.getByRole('button', { name: 'Replay to example ledger', exact: true }).click();
  check(await page.locator('.ent-table').innerText().then(text => !text.includes('Retrying')), 'Replay updates example delivery state');
  await nav("enterprise");
  const receipts = page.getByRole("checkbox", { name: "Receipt required above $75" });
  await receipts.uncheck();
  check(await page.locator(".ent-rule-list").innerText().then(text =>
    text.includes("Cloud infrastructure") && text.includes("Receipt required above $75 disabled.")),
  "The policy shows applicable purchases and names the change");
  await receipts.check();
  check(await receipts.isChecked(), "A policy edit can be reversed");
  check(await page.locator(".ent-operation").last().innerText().then(text => text.includes("Webhook retries · 0")),
    "Operations reflects the replay");
  check(await page.locator(".ent-currency-rows").innerText().then(text => text.includes("2 of 3 accounts")),
    "The hub reports accounts beyond the preview");
  check(errors.length === 0, 'No browser exceptions: ' + errors.join(', '));
  check(requests.every(([method, path]) => method === 'GET' && !/\/sol\/|\/rpc|\/plans\/|\/account/.test(path)), 'All journeys avoid wallet and provider requests');
  console.log(`enterprise: ${checks.length} checks passed; Bridge/Rain-inspired flows stay local`);
} finally { await browser.close(); }
