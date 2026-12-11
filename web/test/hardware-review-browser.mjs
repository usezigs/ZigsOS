import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const origin = "http://127.0.0.1:8809";
const root = new URL("../", import.meta.url);
const assets = new Set([
  "/dev/hardware/index.html", "/dev/hardware/probe.css", "/dev/hardware/review.html",
  "/dev/hardware/review.css", "/dev/hardware/review.js", "/design-system.css", "/favicon.png",
  "/theme.js",
]);

function routeReview(route) {
  const url = new URL(route.request().url());
  if (url.origin !== origin || !assets.has(url.pathname)) return route.abort();
  return route.fulfill({ path: fileURLToPath(new URL("." + url.pathname, root)) });
}

const text = (page, id) => page.locator("#" + id).textContent();
const focused = locator => locator.evaluate(element => element === document.activeElement);

async function checkPayment(page) {
  const payment = page.getByRole("combobox", { name: "Example payment" });
  const state = page.locator("#payment-state");
  const address = page.locator("#recipient-address");
  assert.equal(await text(page, "payment-network"), "Zcash Testnet");
  assert.equal(await text(page, "payment-amount"), "0.00100000 ZEC");
  assert.equal(await text(page, "payment-fee"), "0.00010000 ZEC");
  const devices = await page.getByRole("list", { name: "Selected devices" })
    .getByRole("listitem").allTextContents();
  assert.deepEqual(devices.map(value => value.trim()), ["Desktop", "Ledger Flex"]);

  await page.getByText("Show sample address", { exact: true }).press("Enter");
  assert.ok(await address.isVisible());
  const original = await address.textContent();
  assert.ok(original.length > 120);
  await page.getByRole("button", { name: "Copy sample address" }).click();
  await page.getByText("Sample address copied.", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copiedSampleAddress), original);

  await state.focus();
  for (const [value, label] of Object.entries({ pending: "Pending", disconnected: "Pending",
    approved: "Approved", signing: "Signing", submitted: "Submitted", confirmed: "Confirmed",
    rejected: "Rejected", failed: "Failed", unverified: "Unverified" })) {
    await state.selectOption(value);
    assert.ok(await focused(state));
    assert.equal(await text(page, "payment-status-label"), label);
    assert.equal(await text(page, "payment-amount"), "0.00100000 ZEC");
    assert.equal(await text(page, "payment-fee"), "0.00010000 ZEC");
    assert.equal(await address.textContent(), original);
    assert.equal(await page.locator("#ledger-status").isVisible(), value === "disconnected");
  }

  await payment.selectOption("public-sol");
  assert.equal(await text(page, "payment-network"), "Solana Devnet");
  assert.equal(await text(page, "payment-amount"), "0.012345678 SOL");
  assert.equal(await text(page, "payment-fee"), "0.000005000 SOL");
  await payment.selectOption("spl");
  assert.equal(await text(page, "payment-amount"), "12.340000 USDC");
  assert.ok(await page.locator("#fee-payer-row").isVisible());
  await payment.selectOption("private-sol");
  assert.equal(await text(page, "payment-fee"), "Unavailable in this example");
  assert.ok(!await page.locator("#fee-payer-row").isVisible());
  await payment.selectOption("zcash");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function checkReplacement(page) {
  const state = page.locator("#replacement-state");
  await page.locator("#replacement-reason").selectOption("reset");
  assert.equal(await text(page, "replacement-device"), "Ledger Flex was reset");
  assert.equal(await text(page, "replacement-wallet-name"), "Setting up");
  assert.equal(await text(page, "replacement-zcash"), "Waiting for setup");
  await state.focus();
  await state.selectOption("reconciling");
  assert.equal(await text(page, "replacement-wallet-name"), "Studio replacement");
  assert.equal(await text(page, "replacement-zcash"), "Reconciled");
  assert.equal(await text(page, "replacement-solana"), "Reconciling");
  await state.selectOption("unverified");
  assert.equal(await text(page, "replacement-solana"), "Unverified");
  await state.selectOption("complete");
  assert.equal(await text(page, "replacement-solana"), "Reconciled");
  assert.ok(await focused(state));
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
        await checkReplacement(page);
        const paymentActions = page.getByRole("button", { name: /approve|sign|send payment/i });
        assert.equal(await paymentActions.count(), 0);
      } finally {
        await page.context().close();
      }
    }
  }
}
