import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { encodePaymentRequest } from "../payment-request-model.js";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));

const id = "32".repeat(16);
const encoded = encodePaymentRequest({
  version: 1, id, asset: "ZEC", route: "zec-shielded", network: "testnet",
  address: "utest1" + "q".repeat(180), amountAtomic: "7500000", memo: "Zigs request " + id,
});
const browser = await launchTestBrowser();
const output = browserOutput("android-payment-request");

async function openRequest(page) {
  await page.evaluate(async payload => {
    const { state } = await import("/app-state.js");
    const { routePaymentRequest } = await import("/app-shared-wallet-tools.js");
    const { draw } = await import("/app-loop.js");
    Object.assign(state, { gid: null, g: null, wallet: null, groups: [] });
    history.replaceState(null, "", "#request/" + payload);
    if (!routePaymentRequest()) throw new Error("The shared request did not open.");
    draw();
  }, encoded);
  const request = page.getByRole("region", { name: "Received payment request", exact: true });
  await request.getByText(/^0\.075 ZEC /).waitFor();
  return request;
}

async function checkPlatform(android) {
  const context = await browser.newContext({
    viewport: android ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    reducedMotion: "reduce",
    userAgent: android ? "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36"
      : undefined,
  });
  try {
    const page = await context.newPage();
    await overviewFixture(context, page, { messaging: true });
    const request = await openRequest(page);
    const app = request.getByRole("link", { name: "Open in Zigs", exact: true });
    assert.equal(await request.getByRole("button", { name: "Review request in Send" }).isDisabled(), true);
    if (!android) {
      assert.equal(await app.count(), 0);
      return;
    }
    const fallback = new URL(page.url());
    fallback.search = "";
    fallback.hash = "request/" + encoded;
    const expected = "intent://pay/request/" + encoded + "#Intent;scheme=zigs;package=app.zigs.android;"
      + "S.browser_fallback_url=" + encodeURIComponent(fallback.href) + ";end";
    await app.waitFor();
    assert.equal(await app.getAttribute("href"), expected);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await request.screenshot({ path: resolve(output, "open-in-zigs.png") });
    await app.evaluate(link => link.addEventListener("click", event => {
      event.preventDefault();
      globalThis.launchedPaymentRequest = link.getAttribute("href");
    }));
    await app.click();
    assert.equal(await page.evaluate(() => globalThis.launchedPaymentRequest), expected);
    await request.getByRole("heading", { name: "Received payment request" }).waitFor();
  } finally {
    await context.close();
  }
}

try {
  await checkPlatform(false);
  await checkPlatform(true);
  console.log("The Android web review links to the exact native request with a web fallback.");
} finally {
  await browser.close();
}
