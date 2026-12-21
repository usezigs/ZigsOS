import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const origin = "http://127.0.0.1:8809";
const root = new URL("../", import.meta.url);
const assets = new Set([
  "/dev/hardware/index.html", "/dev/hardware/probe.css", "/dev/hardware/review.html",
  "/dev/hardware/review.js", "/hardware-review.css", "/hardware-review-views.js",
  "/hardware-review-examples.js", "/design-system.css", "/favicon.png",
  "/theme.js",
]);

function routeReview(route) {
  const url = new URL(route.request().url());
  if (url.origin !== origin || !assets.has(url.pathname)) return route.abort();
  return route.fulfill({ path: fileURLToPath(new URL("." + url.pathname, root)) });
}

const text = (page, id) => page.locator("#" + id).textContent();
const focused = locator => locator.evaluate(element => element === document.activeElement);
const selectedDevices = page => Promise.all([
  text(page, "first-selected-device"), text(page, "second-selected-device"),
]);
const deviceNotes = page => Promise.all([
  text(page, "first-device-status"), text(page, "second-device-status"),
]);
const signingProgress = page => text(page, "payment-signing-progress");

async function checkPayment(page) {
  const payment = page.getByRole("combobox", { name: "Example payment" });
  const state = page.locator("#payment-state");
  const address = page.locator("#recipient-address");
  assert.equal(await text(page, "payment-network"), "Zcash Testnet");
  assert.equal(await text(page, "payment-amount"), "0.00100000 ZEC");
  assert.equal(await text(page, "payment-fee"), "0.00010000 ZEC");
  assert.deepEqual(await selectedDevices(page), ["Desktop", "Ledger Flex"]);

  await page.getByText("Show sample address", { exact: true }).press("Enter");
  assert.ok(await address.isVisible());
  const original = await address.textContent();
  assert.ok(original.length > 120);
  await page.getByRole("button", { name: "Copy sample address" }).click();
  await page.getByText("Sample address copied.", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copiedSampleAddress), original);

  await state.focus();
  const states = [
    ["pending", "Pending", "Waiting for approval", "Waiting for approval", 0],
    ["one-approved", "Pending", "Approved", "Waiting for approval", 0],
    ["disconnected", "Pending", "Waiting for approval", "Disconnected", 0],
    ["approved", "Approved", "Approved", "Approved", 0],
    ["signing", "Signing", "Share verified", "Signing", 1],
    ["submitted", "Submitted", "Share verified", "Share verified", 2],
    ["confirmed", "Confirmed", "Share verified", "Share verified", 2],
    ["rejected", "Rejected", "Approved", "Declined", 0],
    ["failed", "Failed", "Share verified", "Share unavailable", 1],
    ["unverified", "Unverified", "Share verified", "Share verified", 2],
  ];
  for (const [value, label, first, second, count] of states) {
    await state.selectOption(value);
    assert.ok(await focused(state));
    assert.equal(await text(page, "payment-status-label"), label);
    assert.equal(await signingProgress(page), `${count} of 2 signing shares verified`);
    assert.deepEqual(await deviceNotes(page), [first, second]);
    assert.equal(await text(page, "payment-amount"), "0.00100000 ZEC");
    assert.equal(await text(page, "payment-fee"), "0.00010000 ZEC");
    assert.equal(await address.textContent(), original);
  }

  await state.selectOption("confirmed");
  await payment.focus();
  await payment.selectOption("public-sol");
  assert.ok(await focused(payment));
  assert.equal(await state.inputValue(), "pending");
  assert.equal(await text(page, "payment-status-label"), "Pending");
  assert.equal(await text(page, "payment-network"), "Solana Devnet");
  assert.equal(await text(page, "payment-amount"), "0.012345678 SOL");
  assert.equal(await text(page, "payment-fee"), "0.000005000 SOL");
  await state.selectOption("disconnected");
  await payment.selectOption("spl");
  assert.equal(await state.inputValue(), "pending");
  assert.deepEqual(await deviceNotes(page), ["Waiting for approval", "Waiting for approval"]);
  assert.equal(await signingProgress(page), "0 of 2 signing shares verified");
  assert.equal(await text(page, "payment-amount"), "12.340000 USDC");
  assert.ok(await page.locator("#fee-payer-row").isVisible());
  await payment.selectOption("private-sol");
  const parts = page.locator("#recipient-parts code");
  const segments = await parts.allTextContents();
  assert.deepEqual(segments.map(part => part.length), [66, 66, 66]);
  assert.equal(segments.join(""), await address.textContent());
  assert.ok(await parts.first().isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole("button", { name: "Copy sample address" }).click();
  await page.getByText("Sample address copied.", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copiedSampleAddress), segments.join(""));
  assert.equal(await text(page, "payment-fee"), "Unavailable in this example");
  assert.ok(!await page.locator("#fee-payer-row").isVisible());
  await payment.selectOption("zcash");
  assert.equal(await parts.count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function checkPairChoices(page) {
  const status = page.locator("#payment-state");
  const toggle = page.getByText("Choose signing devices for the example", { exact: true });
  const payment = page.getByRole("combobox", { name: "Example payment" });
  const initial = page.getByRole("radio", { name: "Desktop and Ledger Flex", exact: true });
  const software = page.getByRole("radio", { name: "Desktop and Phone", exact: true });
  const phoneFlex = page.getByRole("radio", { name: "Phone and Ledger Flex", exact: true });
  const apply = page.getByRole("button", { name: "Open fresh sample review" });
  const disconnected = status.locator('option[value="disconnected"]');
  await payment.selectOption("public-sol");
  await status.selectOption("unverified");
  assert.equal(await text(page, "fee-payer"), "Desktop");
  await toggle.press("Enter");
  assert.ok(await apply.isDisabled());
  await initial.press("ArrowDown");
  assert.ok(await software.isChecked());
  assert.deepEqual(await selectedDevices(page), ["Desktop", "Ledger Flex"]);
  assert.equal(await text(page, "payment-status-label"), "Unverified");
  assert.equal(await signingProgress(page), "2 of 2 signing shares verified");

  await apply.press("Enter");
  assert.ok(await focused(toggle));
  assert.deepEqual(await selectedDevices(page), ["Desktop", "Phone"]);
  assert.equal(await text(page, "unselected-device"), "Ledger Flex is not selected");
  assert.equal(await text(page, "payment-status-label"), "Pending");
  assert.equal(await status.inputValue(), "pending");
  assert.ok(await disconnected.isDisabled());
  assert.equal(await signingProgress(page), "0 of 2 signing shares verified");
  assert.equal(await text(page, "fee-payer"), "Desktop");

  await toggle.press("Enter");
  assert.ok(await apply.isDisabled());
  await phoneFlex.check();
  await apply.click();
  assert.deepEqual(await selectedDevices(page), ["Phone", "Ledger Flex"]);
  assert.equal(await text(page, "unselected-device"), "Desktop is not selected");
  assert.ok(await disconnected.isEnabled());
  assert.equal(await text(page, "fee-payer"), "Phone");
  assert.equal(await text(page, "payment-fee"), "0.000005000 SOL");
  assert.equal(await signingProgress(page), "0 of 2 signing shares verified");
  await status.selectOption("signing");
  assert.deepEqual(await deviceNotes(page), ["Share verified", "Signing"]);
}

async function checkReplacement(page) {
  const state = page.locator("#replacement-state");
  const reason = page.locator("#replacement-reason");
  const solanaDetails = page.getByLabel("Solana Devnet transfer details", { exact: true });
  const solana = page.locator('[data-key="replacement-solana-transfer"]');
  const zcash = page.locator('[data-key="replacement-zcash-transfer"]');
  const transferStatus = details => details.locator(".hw-replacement-transfer-status");
  await reason.selectOption("reset");
  assert.equal(await text(page, "replacement-device"), "Ledger Flex was reset");
  assert.equal(await text(page, "replacement-wallet-name"), "Setting up");
  assert.equal(await text(page, "replacement-zcash"), "Waiting for setup");
  assert.ok(!await solanaDetails.isVisible());
  await state.focus();
  await state.selectOption("reconciling");
  assert.equal(await text(page, "replacement-wallet-name"), "Studio replacement");
  assert.equal(await text(page, "replacement-zcash"), "Reconciled");
  assert.equal(await text(page, "replacement-solana"), "Reconciling");
  assert.equal(await transferStatus(zcash).textContent(), "Confirmed");
  await solanaDetails.press("Enter");
  assert.ok(await focused(solanaDetails));
  assert.ok(await transferStatus(solana).isVisible());
  assert.equal(await transferStatus(solana).textContent(), "Submitted");
  assert.equal(await solana.locator(".hw-replacement-transfer-reference").textContent(),
    "SAMPLE-SOL-01");
  await state.focus();
  await state.selectOption("unverified");
  assert.equal(await text(page, "replacement-solana"), "Unverified");
  assert.equal(await text(page, "old-wallet-name"), "Studio test wallet");
  assert.equal(await text(page, "replacement-wallet-name"), "Studio replacement");
  assert.equal(await text(page, "replacement-zcash"), "Reconciled");
  assert.ok(await transferStatus(solana).isVisible());
  assert.equal(await transferStatus(solana).textContent(), "Unverified");
  await state.selectOption("complete");
  assert.equal(await text(page, "replacement-solana"), "Reconciled");
  assert.ok(await transferStatus(solana).isVisible());
  assert.equal(await transferStatus(solana).textContent(), "Confirmed");
  assert.ok(await focused(state));
  await reason.focus();
  await reason.selectOption("app-deleted");
  assert.ok(await focused(reason));
  assert.equal(await state.inputValue(), "setup");
  assert.equal(await text(page, "replacement-device"), "The Ledger app was deleted");
  assert.equal(await text(page, "replacement-wallet-name"), "Setting up");
  assert.equal(await text(page, "replacement-zcash"), "Waiting for setup");
  assert.equal(await text(page, "replacement-solana"), "Waiting for setup");
  assert.ok(!await solanaDetails.isVisible());
  await state.selectOption("reconciling");
  assert.ok(await solanaDetails.isVisible());
  assert.ok(!await transferStatus(solana).isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

export async function checkHardwareReview(browser) {
  for (const [width, height] of [[1200, 800], [320, 568]]) {
    for (const colorScheme of ["light", "dark"]) {
      const page = await browser.newPage({ viewport: { width, height }, colorScheme });
      try {
        await page.route("**/*", routeReview);
        await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: {
          writeText: async value => { window.copiedSampleAddress = value; },
        } }));
        await page.goto(origin + "/dev/hardware/index.html");
        const preview = page.getByRole("link", {
          name: "Preview payment review and wallet replacement",
        });
        await preview.click();
        await page.getByRole("heading", { name: "Review and replacement preview" }).waitFor();
        assert.equal(await page.locator("html").evaluate(el => getComputedStyle(el).colorScheme),
          colorScheme);
        await checkPayment(page);
        await checkPairChoices(page);
        await checkReplacement(page);
        const paymentActions = page.getByRole("button", { name: /approve|sign|send payment/i });
        assert.equal(await paymentActions.count(), 0);
      } finally {
        await page.context().close();
      }
    }
  }
}

export async function checkWalletReviewExamples(browser, walletOrigin) {
  for (const [width, height, colorScheme] of [[1200, 800, "dark"], [320, 568, "light"]]) {
    const page = await browser.newPage({ viewport: { width, height }, colorScheme });
    try {
      const examplePath = `${walletOrigin}/hardware-review-examples.js`;
      let exampleRequested = false;
      page.on("request", request => { exampleRequested ||= request.url().split("?")[0] === examplePath; });
      await page.route("**/*", route => new URL(route.request().url()).origin === walletOrigin
        ? route.continue() : route.abort());
      const create = page.locator('[data-key="welcome-create"]');
      const entry = page.getByRole("button", { name: "Preview payment review and replacement" });
      await page.goto(walletOrigin);
      await create.click();
      assert.equal(await entry.count(), 0);

      await page.goto(walletOrigin + "/?hardware=1");
      await create.click();
      if (width === 320) {
        const unavailable = route => route.abort();
        await page.route(examplePath, unavailable);
        await entry.click();
        await page.getByRole("alert").getByText("Couldn’t load the examples.", { exact: false })
          .waitFor();
        const retry = page.getByRole("button", { name: "Retry loading examples" });
        assert.ok(await focused(retry));
        await page.unroute(examplePath, unavailable);
        exampleRequested = false;
        await retry.press("Enter");
      } else {
        assert.equal(exampleRequested, false);
        await entry.click();
      }
      const dialog = page.getByRole("dialog", { name: "Hardware wallet examples" });
      const payment = dialog.getByRole("button", { name: "Payment review", exact: true });
      const replacement = dialog.getByRole("button", { name: "Wallet replacement", exact: true });
      await payment.waitFor();
      assert.equal(exampleRequested, true);
      assert.ok(await focused(payment));
      assert.equal(await payment.getAttribute("aria-pressed"), "true");
      assert.equal(await text(page, "payment-amount"), "0.00100000 ZEC");
      assert.ok(!await page.locator("#replacement").isVisible());
      await dialog.locator("#payment-state").selectOption("unverified");

      await replacement.press("Enter");
      assert.equal(await replacement.getAttribute("aria-pressed"), "true");
      assert.ok(!await page.locator("#payment").isVisible());
      await dialog.locator("#replacement-state").selectOption("reconciling");
      assert.equal(await text(page, "replacement-solana"), "Reconciling");
      await dialog.getByLabel("Solana Devnet transfer details", { exact: true }).press("Enter");
      const transfer = dialog.locator('[data-key="replacement-solana-transfer"]');
      await transfer.getByText("Submitted", { exact: true }).waitFor();
      await dialog.locator("#replacement-state").selectOption("unverified");
      await transfer.getByText("Unverified", { exact: true }).waitFor();
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
      await payment.press("Enter");
      assert.equal(await text(page, "payment-status-label"), "Unverified");
      await checkPairChoices(page);

      await dialog.getByRole("button", { name: "Back to wallet setup" }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.ok(await focused(entry));
      await entry.press("Enter");
      assert.equal(await text(page, "payment-status-label"), "Pending");
      assert.deepEqual(await selectedDevices(page), ["Desktop", "Ledger Flex"]);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    } finally {
      await page.context().close();
    }
  }
}
