import assert from "node:assert/strict";
import { resolve } from "node:path";
import { browserName, browserOutput, launchTestBrowser } from "../harness/browser-test.mjs";

const origin = "http://127.0.0.1:" + (process.env.ZIGS_CARDS_PORT || 18877);
const output = browserOutput("cards-" + browserName, process.env.ZIGS_CARDS_OUTPUT);
const browser = await launchTestBrowser();
try {
  async function check(scenario, viewport, theme, run, { automatic = false } = {}) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    const external = [], pageErrors = [];
    await context.route("**/*", (route) => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === origin && request.method() === "GET") return route.continue();
      external.push(url.origin);
      return route.abort();
    });
    // Exercise the copy control without touching the system clipboard.
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { async writeText(text) { window.demoClipboardLength = text.length; } },
      });
    });
    try {
      const page = await context.newPage();
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await page.goto(origin + "/__cards_fixture__?scenario=" + scenario + "&theme=" + theme
        + (automatic ? "" : "&progress=manual"));
      await page.getByRole("heading", { name: "Cards", exact: true }).waitFor();
      assert.deepEqual(await page.locator('#side-nav [aria-current="page"]').allTextContents(),
        ["Cards"]);
      const button = (text) => page.getByRole("button", { name: text, exact: true });
      const heading = (text) => page.getByRole("heading", { name: text, exact: true });
      const stage = (name) => page.locator(".cards-preview[data-card-stage='" + name +
        "']").waitFor();
      const term = (name) => page.getByText(name,
        { exact: true }).locator("xpath=following-sibling::dd[1]");
      const reviewDetails = async () => {
        const summary = page.locator("summary").filter({ hasText: "Transaction details" });
        const details = summary.locator("xpath=..");
        assert.equal(await details.getAttribute("open"), null);
        await summary.press("Enter");
        assert.notEqual(await details.getAttribute("open"), null);
        return summary;
      };
      const capture = async (name) => {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth +
          1));
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: resolve(output,
          name + "-" + viewport.width + "-" + theme + ".png"),
          fullPage: true });
      };
      const fund = async () => {
        await button("Create card").click();
        assert.equal(await button("Google Wallet instructions").count(), 0);
        await button("$50").press("Enter");
        await heading("Review funding").waitFor();
        assert.equal(await term("Card value").innerText(), "$50.00");
        assert.equal(await term("USDC shortfall").innerText(), "50 USDC");
        assert.ok(await page.getByText("Minimum USDC from swap", { exact: true }).isVisible());
        await button("Approve funding").click();
        await heading("Funding pending").waitFor();
        await button("Check status").click();
        await heading("Review card payment").waitFor();
      };
      await run({ page, button, heading, stage, term, reviewDetails, capture, fund });
      assert.deepEqual(external, [], "the wallet fixture is local-only");
      assert.deepEqual(pageErrors, [], "the fixture raised no browser errors");
    } finally {
      await context.close();
    }
  }

  for (const viewport of [{ width: 1440, height: 900 }, { width: 320, height: 568 }]) {
    for (const theme of ["light", "dark"]) {
      await check("ready", viewport, theme, async ({ page, button, heading, stage, capture,
        fund }) => {
        await heading("No cards yet").waitFor();
        await capture("empty");
        await fund();
        await capture("payment-review");
        await button("Approve card payment").click();
        await heading("Issuing your card").waitFor();
        await page.reload();
        await heading("Issuing your card").waitFor();
        assert.equal(await button("Approve card payment").count(), 0,
          "reload cannot offer a second charge");
        await button("Check status").click();
        await heading("Your cards").waitFor();
        await capture("card-masked");
        await button("Reveal details").click();
        assert.ok(await button("Simulate verification").isVisible());
        assert.equal(await button("Copy card number").count(), 0);
        await button("Simulate verification").click();
        await button("Copy card number").click();
        await page.getByText("Example card number copied.", { exact: true }).waitFor();
        assert.equal(await page.getByRole("timer").getAttribute("aria-live"), "off");
        await page.evaluate(() => {
          navigator.clipboard.writeText = async () => { throw new Error("Unavailable"); };
        });
        await button("Copy security code").click();
        await page.getByText(/Copy the example security code with Ctrl/).waitFor();
        assert.ok(await page.evaluate(() => window.getSelection().toString() ===
          document.querySelector('[data-example-field="cvv"]').textContent));
        assert.ok(await page.evaluate(() => window.demoClipboardLength > 4));
        assert.ok(await page.evaluate(() =>
          Object.values(sessionStorage).every((value) => !value.includes("4242 4242"))));
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
        await button("Reveal details").waitFor();
        assert.equal(await button("Copy card number").count(), 0,
          "page exit clears revealed details");
        const wallet = button("Google Wallet instructions");
        await page.getByText(/Preview the Android instructions/).waitFor();
        const guide = heading("Set up Google Wallet");
        assert.ok(await page.getByText("Apple Pay", { exact: true }).isVisible());
        assert.ok(await page.getByText("Coming soon", { exact: true }).isVisible());
        assert.equal(await page.getByRole("button", { name: /Apple Pay/ }).count(), 0);
        assert.equal(await wallet.getAttribute("aria-expanded"), "false");
        await wallet.press("Enter");
        await guide.waitFor();
        assert.equal(await wallet.getAttribute("aria-expanded"), "true");
        assert.ok(await guide.evaluate((node) => node === document.activeElement));
        assert.equal(await button("Copy card number").count(), 0,
          "opening setup keeps card details masked");
        assert.equal(await page.getByText("Example card number copied.", { exact: true }).count(),
          0);
        const help = page.getByRole("link", { name: "Google Wallet help (opens in a new tab)" });
        assert.equal(await help.getAttribute("href"),
          "https://support.google.com/wallet/answer/12058983?co=genie.platform%3Dandroid&hl=en");
        assert.equal(await help.getAttribute("rel"), "noopener noreferrer");
        assert.equal(await help.getAttribute("target"), "_blank");
        await capture("google-wallet-setup");
        await button("Go to card details").click();
        assert.ok(await button("Simulate verification").evaluate((node) => node ===
          document.activeElement));
        await button("Simulate verification").click();
        assert.ok(await button("Copy card number").isVisible());
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
        await button("Reveal details").waitFor();
        await guide.waitFor();
        await button("Go to card details").click();
        await button("Simulate verification").click();
        await button("Close setup").click();
        assert.equal(await wallet.getAttribute("aria-expanded"), "false");
        assert.ok(await wallet.evaluate((node) => node === document.activeElement));
        assert.equal(await button("Copy card number").count(), 0,
          "closing setup masks details again");
        await stage("home");
      });
      await check("usdc-ready", viewport, theme, async ({ page, button, heading, term,
        reviewDetails, capture }) => {
        await button("Create card").click();
        assert.equal(await term("Available in card wallet").innerText(), "60 USDC");
        assert.ok(await button("$50").evaluate((control) => control === document.activeElement));
        await button("$50").press("Enter");
        await heading("Review card payment").waitFor();
        assert.equal(await term("Payment to card issuer").innerText(), "50 USDC");
        assert.equal(await button("Approve funding").count(), 0);
        assert.ok(await heading("Review card payment").evaluate((node) => node ===
          document.activeElement));
        await capture("existing-usdc");
        await page.reload();
        assert.match(await page.locator("#cards-edit-terms").innerText(), /cancels this quote/);
        await button("Change card value").click();
        await heading("Choose a prepaid card").waitFor();
        assert.ok(await button("$50").evaluate((control) => control === document.activeElement));
        assert.equal(await term("Available in card wallet").innerText(), "60 USDC");
        await button("$100").click();
        await heading("Review funding").waitFor();
        assert.equal(await term("Available in card wallet").innerText(), "60 USDC");
        assert.equal(await term("USDC shortfall").innerText(), "40 USDC");
        assert.equal(await page.locator("meter").evaluate((bar) => bar.value / bar.max), 0.6);
        const steps = page.getByRole("list", { name: "Approval steps" });
        assert.equal(await steps.getByRole("listitem").count(), 2);
        assert.match(await steps.innerText(),
          /Sending wallet.*SOL plus network fee.*Card account.*100 USDC/s);
        assert.ok(await steps.getByText("Convert shielded SOL", { exact: true }).isVisible());
        assert.ok(await steps.getByText("Approve card payment", { exact: true }).isVisible());
        assert.equal(await button("Approve card payment").count(), 0);
        assert.equal(await term("Card provider fee").count(), 0);
        assert.equal(await term("Card account address").isVisible(), false);
        await capture("funding-review-split");
        const details = await reviewDetails();
        assert.ok(await term("Card account address").isVisible());
        assert.ok(await term("Review expires").isVisible());
        await capture("funding-transaction-details");
        await details.press("Space");
        assert.equal(await term("Card account address").isVisible(), false);
      });
      await check("partial-usdc", viewport, theme, async ({ page, button, heading, term,
        capture }) => {
        await button("Create card").click();
        await button("$50").click();
        await heading("Review funding").waitFor();
        assert.equal(await term("Available in card wallet").innerText(), "2 USDC");
        assert.equal(await term("USDC shortfall").innerText(), "48 USDC");
        assert.ok(await page.getByText("Minimum USDC from swap", { exact: true }).isVisible());
        assert.equal(await term("Total SOL cost").innerText(), "0.300005 SOL");
        await capture("usdc-shortfall");
        await button("Approve funding").click();
        await heading("Funding pending").waitFor();
        await button("Check status").click();
        await heading("Review card payment").waitFor();
        assert.equal(await term("Available in card wallet").innerText(), "50.05 USDC");
        assert.equal(await term("Payment to card issuer").innerText(), "50 USDC");
      });
      await check("funding-journey-interrupted", viewport, theme, async ({ page, button, heading,
        term, reviewDetails, capture }) => {
        await button("Create card").click();
        await button("$50").press("Enter");
        await heading("Choose how to fund your card").waitFor();
        assert.equal(await term("Card payment").innerText(), "50 USDC");
        assert.equal(await term("Available in example card account").innerText(), "10 USDC");
        assert.equal(await term("Still needed").innerText(), "40 USDC");
        const shieldedUsdc = page.getByRole("radio", { name: "Use private USDC", exact: true });
        assert.ok(await shieldedUsdc.isChecked());
        await page.getByText(/40 USDC plus 0\.000005 SOL network fee/).waitFor();
        assert.equal(await page.getByRole("radio", { name: "Use private ZEC",
          exact: true }).count(), 0);
        assert.equal(await button("Approve card payment").count(), 0);
        await capture("funding-choices");
        await page.getByRole("radio", { name: "Receive Solana USDC", exact: true }).check();
        await button("View deposit instructions").click();
        await heading("Receive Solana USDC").waitFor();
        assert.ok(await term("Example public USDC token account").isVisible());
        assert.equal(await button("Approve card payment").count(), 0);
        await shieldedUsdc.check();
        await button("Review USDC transfer").press("Enter");
        await heading("Review funding").waitFor();
        assert.equal(await term("Private USDC to make public").innerText(), "40 USDC");
        assert.equal(await term("Network fee from public SOL").innerText(), "0.000005 SOL");
        await capture("shielded-usdc-review");
        await reviewDetails();
        assert.ok(await term("Example USDC destination").isVisible());
        await button("Approve funding").click();
        await heading("Funding pending").waitFor();
        assert.equal(await term("Funding").innerText(), "USDC delivery unconfirmed");
        const orderRef = await term("Order reference").innerText();
        await page.reload();
        await heading("Funding pending").waitFor();
        assert.equal(await term("Order reference").innerText(), orderRef);
        await button("Check status").click();
        await heading("Funding confirmed").waitFor();
        await button("Review card payment").click();
        await heading("Review card payment").waitFor();
        assert.equal(await term("Payment to card issuer").innerText(), "50 USDC");
        assert.equal(await term("Approval").innerText(), "One card account approval");
        await capture("shielded-usdc-payment");
        await button("Approve card payment").click();
        await heading("Submitting card payment").waitFor();
        await page.reload();
        await heading("Payment outcome unknown").waitFor();
        assert.equal(await term("Order reference").innerText(), orderRef);
        assert.equal(await button("Approve card payment").count(), 0);
        await capture("funding-payment-unknown");
        await button("Check status").click();
        await heading("Issuing your card").waitFor();
        assert.equal(await term("Payment").innerText(), "Payment confirmed");
        assert.equal(await term("Issuer status").innerText(), "Preparing card");
        assert.equal(await term("Order reference").innerText(), orderRef);
        await button("Check status").click();
        await heading("Your cards").waitFor();
        assert.equal(await term("Card status").innerText(), "Ready");
        assert.equal(await page.evaluate(() => window.cardsFixture.snapshot().orders.length), 1);
      });
      await check("funding-journey-zec", viewport, theme, async ({ page, button, heading, term,
        reviewDetails, capture }) => {
        await button("Create card").click();
        await button("$50").press("Enter");
        await heading("Choose how to fund your card").waitFor();
        assert.equal(await term("Still needed").innerText(), "40 USDC");
        const zec = page.getByRole("radio", { name: "Use private ZEC", exact: true });
        assert.ok(await zec.isChecked());
        assert.ok(await page.getByText("1 ZEC available", { exact: true }).isVisible());
        assert.equal(await page.getByRole("radio", { name: /^Use shielded (SOL|USDC)$/ }).count(),
          0);
        await capture("zec-funding-choice");
        await button("Review ZEC swap").press("Enter");
        await heading("Review funding").waitFor();
        assert.equal(await term("Private ZEC to swap").innerText(), "0.8 ZEC");
        assert.equal(await term("Network fee").innerText(), "0.0001 ZEC");
        assert.equal(await term("Total ZEC cost").innerText(), "0.8001 ZEC");
        assert.equal(await term("USDC shortfall").innerText(), "40 USDC");
        assert.ok(await page.getByText("Minimum USDC from swap", { exact: true }).isVisible());
        assert.equal(await button("Approve card payment").count(), 0);
        await capture("zec-funding-review");
        await reviewDetails();
        assert.ok(await term("Zcash swap deposit").isVisible());
        assert.ok(await term("Zcash refund address").isVisible());
        await page.getByText(/check the refund address in the sending wallet/).waitFor();
        await button("Approve ZEC withdrawal").click();
        await button("Check status").waitFor();
        const orderRef = await term("Order reference").innerText();
        assert.equal(await button("Approve card payment").count(), 0);
        await button("Check status").click();
        await heading("ZEC swap pending").waitFor();
        assert.equal(await button("Approve card payment").count(), 0);
        await capture("zec-swap-pending");
        await page.reload();
        await heading("ZEC swap pending").waitFor();
        assert.equal(await term("Order reference").innerText(), orderRef);
        await button("Check status").click();
        await heading("Funding confirmed").waitFor();
        await button("Review card payment").click();
        await heading("Review card payment").waitFor();
        assert.equal(await term("Available in card wallet").innerText(), "50 USDC");
        assert.equal(await term("Payment to card issuer").innerText(), "50 USDC");
        assert.equal(await term("Approval").innerText(), "One card account approval");
        await button("Approve card payment").click();
        await heading("Issuing your card").waitFor();
        assert.equal(await term("Order reference").innerText(), orderRef);
        await button("Check status").click();
        await heading("Your cards").waitFor();
        assert.equal(await term("Card status").innerText(), "Ready");
      });
      await check("funding-journey-no-source", viewport, theme, async ({ page, button, heading,
        term, capture }) => {
        await button("Create card").click();
        await heading("Choose a prepaid card").waitFor();
        assert.equal(await page.getByRole("textbox").count(), 0);
        const labels = ["$50", "$100", "$250", "$500", "$1,000"];
        assert.deepEqual(await page.getByRole("button", { name: /^\$\d/ }).allTextContents(),
          labels);
        await capture("card-values");
        for (const label of labels.slice(1)) {
          await button(label).click();
          await heading("Receive Solana USDC").waitFor();
          assert.equal(await term("Card value").innerText(), label + ".00");
          assert.equal(await term("Still needed").innerText(), label.slice(1) + " USDC");
          assert.equal(await button("Approve card payment").count(), 0);
          await button("Change card value").click();
          await heading("Choose a prepaid card").waitFor();
        }
        await button("$50").press("Enter");
        await heading("Receive Solana USDC").waitFor();
        assert.equal(await term("Still needed").innerText(), "50 USDC");
        assert.equal(await page.getByRole("radio").count(), 0);
        assert.equal(await button("Approve card payment").count(), 0);
        await capture("receive-usdc-no-wallet-sources");
        await page.getByText("Why some sources are unavailable").press("Enter");
        assert.equal(await page.getByText(/balance can’t cover/).count(), 3);
        await button("Check USDC balance").click();
        await heading("Review card payment").waitFor();
      });
      await check("account-setup", viewport, theme, async ({ page, button, heading, term,
        capture }) => {
        await heading("Check card eligibility").waitFor();
        assert.equal(await button("Create card account").count(), 0);
        await capture("card-eligibility");
        await button("Use outside the U.S.").click();
        await heading("This card is U.S. only").waitFor();
        assert.equal(await button("Create card account").count(), 0);
        await page.reload();
        await heading("This card is U.S. only").waitFor();
        await button("Change answer").click();
        await button("Use in the U.S.").click();
        await heading("Set up your card account").waitFor();
        assert.equal(await button("Create card").count(), 0);
        await capture("account-setup");
        await button("Create card account").click();
        await heading("Verify your backup").waitFor();
        assert.ok(await heading("Verify your backup").evaluate((node) => node ===
          document.activeElement));
        await capture("account-backup");
        await page.reload();
        assert.equal(await button("Create card").count(), 0);
        await button("Simulate backup check").click();
        await button("Create card").click();
        await button("$50").click();
        await heading("Review card payment").waitFor();
        assert.equal(await term("Approval").innerText(), "One card account approval");
        assert.equal(await button("Approve funding").count(), 0);
        await button("Change card value").click();
        await button("$100").click();
        await heading("Choose how to fund your card").waitFor();
        assert.equal(await term("Still needed").innerText(), "40 USDC");
      });
    }
  }
  await check("account-setup", { width: 320, height: 568 }, "light", async ({ page, button,
    heading }) => {
    await button("Use outside the U.S.").click();
    await button("Change answer").click();
    await page.evaluate(() => {
      const original = window.cardsFixture.setEligibility;
      window.cardsFixture.setEligibility = async () => {
        window.cardsFixture.setEligibility = original;
        throw new Error("Save interrupted");
      };
    });
    await button("Use in the U.S.").press("Enter");
    await page.getByText(/Merchant location not saved · In the U.S./).waitFor();
    assert.ok(await button("Use in the U.S.").evaluate(el => el === document.activeElement));
    await page.keyboard.press("Enter");
    await heading("Set up your card account").waitFor();
  });
  await check("usdc-ready", { width: 320, height: 568 }, "dark", async ({ page, button,
    heading }) => {
    await button("Create card").click();
    await button("$50").click();
    await page.evaluate(() => {
      const original = window.cardsFixture.cancel;
      window.cardsFixture.cancel = async () => {
        window.cardsFixture.cancel = original;
        throw new Error("Cancellation interrupted");
      };
    });
    await button("Change card value").press("Enter");
    await page.getByText(/Could not change the card value/).waitFor();
    await heading("Review card payment").waitFor();
    for (let i = 0; i < 4; i++) {
      if (i) await button("$50").click();
      await button("Change card value").click();
      await page.getByText(/Selected value · \$50.00. No active quote/).waitFor();
    }
    await button("Back to cards").click();
    await page.getByText("Older orders (1)").press("Enter");
    assert.equal(await page.locator(".cards-preview-recent dd:visible").count(), 4);
  });
  await check("account-recovery", { width: 320, height: 568 }, "dark", async ({ page, button,
    heading, term }) => {
    await button("Use in the U.S.").click();
    await heading("Restore your card account").waitFor();
    assert.equal(await button("Create card").count(), 0);
    await button("Simulate restore").click();
    const restored = await term("Linked example card account").innerText();
    await page.reload();
    assert.equal(await term("Linked example card account").innerText(), restored);
    await button("Create card").click();
    await button("$50").click();
    await heading("Review funding").waitFor();
    assert.ok(await page.getByText("Convert shielded SOL", { exact: true }).isVisible());
    const store = await page.evaluate(async () => {
      const { openCardAccountStore } = await import("/card-account-store.js");
      const first = openCardAccountStore(), second = openCardAccountStore();
      const sample = { kind: "example-kind", payer: "example-wallet", backupChecked: false,
        vault: { v: 1, cred: "example-credential", salt: "example-salt", iv: "example-iv",
          box: "example-sealed" } };
      const creates = await Promise.allSettled([first.add("example-owner", sample),
        second.add("example-owner", sample)]);
      const next = { ...sample, backupChecked: true };
      await first.replace("example-owner", sample, next);
      const stale = await second.replace("example-owner", sample, sample).then(() => false,
        () => true);
      return { creates: creates.map(({ status }) => status).sort(), stale,
        stored: await second.get("example-owner") };
    });
    assert.deepEqual(store.creates, ["fulfilled", "rejected"]);
    assert.equal(store.stale, true);
    assert.equal(store.stored.backupChecked, true);
  });
  await check("passkey-unavailable", { width: 320, height: 568 }, "light", async ({ button,
    heading }) => {
    await button("Use in the U.S.").click();
    await heading("Passkey unavailable").waitFor();
    assert.equal(await button("Create card account").count(), 0);
    assert.equal(await button("Create card").count(), 0);
  });
  for (const scenario of ["usdc-ready", "partial-usdc", "interrupted-after-payment"]) {
    await check(scenario, { width: 390, height: 844 }, "dark", async ({ page, button, heading, term,
      capture }) => {
      await button("Create card").click();
      await button("$50").click();
      if (scenario !== "usdc-ready") {
        await button("Approve funding").click();
        await heading("Funding pending").waitFor();
      }
      await heading("Review card payment").waitFor();
      assert.equal(await term("Payment to card issuer").innerText(), "50 USDC");
      await button("Approve card payment").click();
      if (scenario === "interrupted-after-payment") {
        await heading("Submitting card payment").waitFor();
        await page.reload();
        await heading("Payment outcome unknown").waitFor();
        assert.equal(await button("Approve card payment").count(), 0);
      }
      await heading("Your cards").waitFor();
      assert.equal(await term("Card status").innerText(), "Ready");
      assert.ok(await term("Balance checked").isVisible());
      assert.ok(await term("Balance expires").isVisible());
      assert.ok(await page.getByRole("link",
        { name: "Laso’s general guide to declined payments (opens in a new tab)" }).isVisible());
      const receipts = await page.evaluate(() => window.cardsFixture.snapshot().orders);
      assert.equal(receipts.length, 1);
      assert.ok(receipts[0].dispatchId);
      assert.ok(receipts[0].settlementRef);
      await capture("auto-" + scenario);
    }, { automatic: true });
  }
  await check("interrupted-after-payment", { width: 390, height: 844 }, "light", async ({ page,
    fund }) => {
    await fund();
    const receiptUrl = page.url();
    const peers = page.context();
    const other = await peers.newPage();
    await other.goto(receiptUrl);
    await other.getByRole("heading", { name: "Review card payment", exact: true }).waitFor();
    const attempt = (tab) => tab.evaluate(() => {
      const flow = window.cardsFixture;
      return flow.approvePayment(flow.snapshot().activeOrder.id).then(() => true, () => false);
    });
    assert.deepEqual((await Promise.all([attempt(page), attempt(other)])).sort(), [false, true]);
    const dispatch = await page.evaluate(() => window.cardsFixture.snapshot().activeOrder
      .dispatchId);
    assert.ok(dispatch);
    await page.close();
    await other.close();
    const reopened = await peers.newPage();
    await reopened.goto(receiptUrl);
    await reopened.getByRole("heading", { name: "Payment outcome unknown", exact: true }).waitFor();
    assert.equal(await reopened.getByRole("button", { name: "Approve card payment",
      exact: true }).count(), 0);
    const checkStatus = reopened.getByRole("button", { name: "Check status", exact: true });
    await checkStatus.click();
    await reopened.getByRole("heading", { name: "Issuing your card", exact: true }).waitFor();
    await checkStatus.click();
    await reopened.getByRole("heading", { name: "Your cards", exact: true }).waitFor();
    const [order] = await reopened.evaluate(() => window.cardsFixture.snapshot().orders);
    assert.equal(order.dispatchId, dispatch);
    assert.equal(order.state, "ready");
  });
  for (const scenario of ["pending", "uncertain", "credit"]) {
    await check(scenario, { width: 390, height: 844 }, "light", async ({ page, button, heading,
      stage, fund }) => {
      await fund();
      await button("Approve card payment").click();
      await stage(scenario === "pending" ? "issuing" : "uncertain");
      await page.reload();
      await stage(scenario === "pending" ? "issuing" : "uncertain");
      await button("Check status").click();
      if (scenario === "credit") {
        await heading("Issuer credit recorded").waitFor();
        await page.getByText(/No issued card is confirmed/).waitFor();
      }
      else await stage(scenario === "pending" ? "issuing" : "uncertain");
      assert.equal(await button("Approve card payment").count(), 0);
      assert.equal(await button("Create card").count(), 0);
    });
  }
  await check("insufficient", { width: 320, height: 568 }, "dark", async ({ page, button, heading,
    term, stage }) => {
    await button("Create card").click();
    await button("$50").click();
    await page.locator("#cards-preview-error").waitFor();
    assert.match(await page.locator("#cards-preview-error").innerText(), /enough|could not/i);
    assert.ok(await heading("Add Solana USDC").isVisible());
    assert.equal(await term("Additional USDC needed").innerText(), "50 USDC");
    await stage("create");
    assert.equal(await button("Approve funding").count(), 0);
    await button("$100").click();
    assert.equal(await term("Additional USDC needed").innerText(), "100 USDC");
  });
  await check("balance-unavailable", { width: 320, height: 568 }, "light", async ({ page, button,
    heading, term, stage }) => {
    await button("Create card").click();
    await button("$50").click();
    await page.locator("#cards-preview-error").waitFor();
    assert.match(await page.locator("#cards-preview-error").innerText(), /check.*USDC balance/);
    assert.equal(await term("Available in card wallet").innerText(), "Unavailable");
    await page.getByText(/funding gap is unknown/).waitFor();
    assert.equal(await heading("Add Solana USDC").count(), 0);
    assert.equal(await button("Approve funding").count(), 0);
    await stage("create");
  });
  await check("payment-quote-unavailable", { width: 320, height: 568 }, "dark",
    async ({ page, button, heading, stage }) => {
      await button("Create card").click();
      await button("$50").click();
      await button("Approve funding").click();
      await button("Check status").click();
      await heading("Funding confirmed").waitFor();
      await page.reload();
      await stage("funded");
      assert.equal(await button("Approve funding").count(), 0);
      assert.equal(await button("Approve card payment").count(), 0);
      assert.ok(await button("Check status").isVisible());
    });
  console.log(browserName + ": Cards preview, consent, recovery and masking passed.");
} finally {
  await browser.close();
}
