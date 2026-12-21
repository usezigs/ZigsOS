import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("private-solana-requests");
const browser = await launchTestBrowser();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(7000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const h = "0231a9c34826" + "43".repeat(90) + "f074ac";
const receiver = "solana-mainnet:" + h;

async function seed(address) {
  await overviewFixture(context, page, { messaging: true });
  await context.route(OVERVIEW_ORIGIN + "/test/sol-receive-fixture.mjs", route =>
    route.fulfill({ path: "web/test/sol-receive-fixture.mjs", contentType: "text/javascript" }));
  await page.evaluate(async address => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { el, qrBox, receiveAddress } = await import("/app-dom.js");
    const { receiveFixture } = await import("/test/sol-receive-fixture.mjs");
    const { sendComposer } = await import("/sol/compose.js");
    const solana = await import("/app-sol.js");
    const { draw } = await import("/app-loop.js");
    state.g.network = "mainnet";
    state.wallet.network = "mainnet";
    signPins["confirmednet:" + state.gid] = "mainnet";
    signPins["solmode:" + state.gid] = "mainnet-private";
    ui.privateServed = true;
    solana.overviewFixtureSol();
    const c = receiveFixture(el, "private");
    Object.assign(c.host, { state, qrBox, receiveAddress });
    c.gid = state.gid;
    solana.sol.ctl = c;
    solana.sol.paymentRequests = await import("/private-solana-request.js");
    solana.sol.receiveInfo = () => ({ address, network: "Solana Mainnet", cluster: "mainnet" });
    solana.sol.sendComposer = asset => sendComposer(c, {}, asset);
    draw();
  }, address);
}

async function receiveLink() {
  await page.locator('[data-key="overview-receive"]').click();
  const receive = page.getByRole("dialog", { name: "Receive", exact: true });
  await receive.getByRole("tab", { name: "USDC", exact: true }).click();
  await receive.getByText("Request an amount").click();
  const amount = receive.getByRole("textbox", { name: "Request amount in USDC" });
  await amount.fill("89.1250071");
  assert.equal(await amount.getAttribute("aria-invalid"), "true");
  assert.ok(await receive.getByText(/up to 6 decimal places/).isVisible());
  await amount.fill("89.125007");
  assert.equal(await amount.getAttribute("aria-invalid"), "false");
  const link = await receive.locator(".receive-request-link").innerText();
  assert.equal(link, "solana:" + receiver + "?amount=89.125007&asset=USDC");
  assert.ok(await receive.getByText(/link requests 89\.125007 USDC/).isVisible());
  const switchTo = asset => receive.getByRole("tab", { name: asset, exact: true }).click();
  await switchTo("SOL");
  await switchTo("USDC");
  assert.equal(await amount.inputValue(), "");
  assert.equal(await receive.getByRole("button", { name: "Copy link" }).count(), 0);
  await receive.getByRole("button", { name: /Reuse previous amount/ }).press("Enter");
  assert.equal(await receive.locator(".receive-request-link").innerText(), link);
  await switchTo("SOL");
  await switchTo("USDC");
  await receive.getByRole("button", { name: "Clear amount" }).press("Enter");
  assert.equal(await amount.inputValue(), "");
  assert.ok(await amount.evaluate(field => field === document.activeElement));
  await switchTo("SOL");
  await switchTo("USDC");
  assert.equal(await receive.getByRole("button", { name: /previous amount/ }).count(), 0);
  await receive.getByRole("button", { name: "Close", exact: true }).click();
  return link;
}

async function openRequest(link) {
  const workspace = page.locator("#panel-send");
  const details = workspace.locator('details[data-disclosure-key^="sol-request:"]');
  if (!await details.evaluate(node => node.open)) await details.locator("summary").click();
  await details.getByLabel("Payment request link").fill(link);
  await details.getByRole("button", { name: "Check request" }).click();
  return details;
}

try {
  await seed(receiver);
  const usdc = await receiveLink();
  await seed("solana-mainnet:" + "ab".repeat(99));
  await page.locator('[data-key="overview-send"]').click();
  await page.locator("#panel-send").getByRole("button", { name: "SOL", exact: true }).click();
  await page.locator("#sol-compose-recipient").waitFor().catch(async error => {
    const panel = await page.locator("#panel-send").innerText();
    throw new Error(JSON.stringify({ panel, errors }), { cause: error });
  });
  const wrongChain = await openRequest(usdc.replace("solana-mainnet:", "solana-devnet:"));
  await wrongChain.getByText("Open a verified private wallet on Solana Devnet", { exact: false }).waitFor();
  assert.equal(await wrongChain.getByRole("button", { name: "Use request details" }).isEnabled(), false);
  const details = await openRequest(usdc);
  await details.getByText("89.125007 USDC", { exact: true }).waitFor();
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, "browser-request-review.png") });
  await details.getByRole("button", { name: "Use request details" }).click();
  await page.waitForFunction(value =>
    document.getElementById("sol-compose-recipient")?.value === value, receiver).catch(async error => {
    const snapshot = await page.evaluate(async () => {
      const { ui } = await import("/app-state.js");
      const { sol } = await import("/app-sol.js");
      const form = sol.ctl.compose;
      return { asset: ui.sendAsset, composerAsset: form?.asset, amount: form?.amount,
        previewKept: !!document.querySelector('[data-disclosure-key^="sol-request:"] code') };
    });
    throw new Error(JSON.stringify({ snapshot, errors }), { cause: error });
  });
  assert.equal(await page.locator("#sol-compose-recipient").inputValue(), receiver);
  assert.equal(await page.locator("#sol-compose-amount").inputValue(), "89.125007");
  const legacy = await openRequest("solana:" + receiver + "?amount=0.125");
  assert.equal(await legacy.getByRole("button", { name: "Use request details" }).isEnabled(), false);
  await legacy.getByLabel("Requested asset").selectOption("sol");
  await legacy.getByRole("button", { name: "Use request details" }).click();
  await page.waitForFunction(() => document.getElementById("sol-compose-amount")?.value === "0.125");
  assert.equal(await page.locator("#sol-compose-amount").inputValue(), "0.125");
  assert.deepEqual(errors, []);
  console.log("Private Solana browser Receive and Send checks passed");
} finally {
  await browser.close();
}
