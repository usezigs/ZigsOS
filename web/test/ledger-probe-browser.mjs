import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

import { createDevice, installFixture } from "./ledger-hid-fixture.mjs";

const origin = "http://127.0.0.1:8809";
const root = new URL("../", import.meta.url);
const dir = "dev/hardware";
const executablePath = process.env.CHROME_EXECUTABLE;
const browser = await chromium.launch({ executablePath, headless: true });
const requests = [];

async function routeProbe(route) {
  const url = new URL(route.request().url());
  if (url.origin !== origin || url.pathname.includes("..")) return route.abort();
  const type = {
    js: "text/javascript",
    html: "text/html",
    css: "text/css",
    png: "image/png",
    woff2: "font/woff2",
    wasm: "application/wasm",
  }[url.pathname.split(".").at(-1)];
  if (!type) return route.abort();
  requests.push(url.pathname);
  const bytes = await readFile(fileURLToPath(new URL("." + url.pathname, root)));
  return route.fulfill({ contentType: type, body: bytes });
}

async function exercise(page, screenshot) {
  await page.addInitScript({ content: `(${installFixture})(${createDevice})` });
  await page.route("**/*", routeProbe);
  await page.goto(origin + "/" + dir + "/index.html");
  await page.getByRole("button", { name: "Connect Ledger" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("status").getByText("Zigs Test 0.8.0 responding over USB.").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "probe-vectors");

  await page.keyboard.press("Enter");
  await page.getByRole("status").getByText("Confirm Run test on the Ledger.").waitFor();
  await page.locator("#probe-ed25519").getByText("Passed").waitFor();
  await page.getByRole("button", { name: "Run receiving checks" }).click();
  await page.locator("#probe-frost-zcash").getByText("Passed").waitFor();
  await page.locator("#probe-frost-solana").getByText("Failed").waitFor();
  await page.getByRole("button", { name: "Read counter" }).click();
  await page.locator("#probe-counter").getByText("1", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Write test record" }).click();
  await page.getByRole("alert").getByText("The test was cancelled on the Ledger.").waitFor();
  await page.getByRole("button", { name: "Start pairing check" }).click();
  const code = page.getByLabel("Pairing code");
  await code.waitFor();
  assert.match(await code.textContent(), /^([0-9A-F]{4} ){7}[0-9A-F]{4}$/);
  if (screenshot) await page.screenshot({ path: screenshot, fullPage: true });

  await page.getByRole("button", { name: "Review on Ledger" }).click();
  await page.getByText("The Ledger proved control of the test identity.").waitFor();
  const rosterCode = page.getByLabel("Roster code");
  await rosterCode.waitFor();
  assert.match(await rosterCode.textContent(), /^([0-9A-F]{4} ){7}[0-9A-F]{4}$/);
  await page.getByRole("button", { name: "Review test roster" }).click();
  await page.getByText("The Ledger verified all three test roster signatures.").waitFor();
  await page.getByRole("button", { name: "Run test key exchange" }).click();
  await page.locator("#probe-exchange-zcash").getByText("Failed").waitFor();
  await page.getByRole("alert").getByText("The test was cancelled on the Ledger.").waitFor();
  assert.equal(await page.locator("#probe-exchange-solana").textContent(), "Not run");
  await page.getByText("Test setup stopped. Start a new pairing check to try again.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Save disposable test keys" }).count(), 0);
  const phases = await page.evaluate(() => window.probeCommands);
  assert.deepEqual(phases, [1, 2, 5, 3, 4, 16, 17, 32, 33, 34, 35, 1]);
  await page.getByRole("button", { name: "Read saved test wallet" }).click();
  await page.getByText("No test wallet saved.", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

  await page.evaluate(() => window.unplugProbe());
  await page.getByRole("status").getByText("No device connected.").waitFor();
  await page.getByRole("alert").getByText("The Ledger disconnected.").waitFor();
  assert.equal(await page.locator("#probe-pallas").textContent(), "Not run");
  assert.ok(requests.some(url => url.endsWith("/hardware/ledger-hid.js")));
}

async function exerciseSigningJournal(page) {
  await page.addInitScript({ content: `(${installFixture})(${createDevice}, 8)` });
  await page.route("**/*", routeProbe);
  await page.goto(origin + "/" + dir + "/index.html");
  await page.getByRole("button", { name: "Connect Ledger" }).click();
  await page.getByRole("status").getByText("Zigs Test 0.9.0 responding over USB.").waitFor();
  await page.getByRole("heading", { name: "Saved signer check" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Verify signing pairs" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Run receiving checks" }).count(), 0);
  await page.getByRole("button", { name: "Read signing journals" }).click();
  await page.getByText("Attempt 1 consumed", { exact: true }).waitFor();
  await page.getByText("Attempt 2 abandoned", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.probeCommands), [1, 0x30, 0x30]);
  assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

try {
  const screens = [
    { width: 320, height: 568, colorScheme: "dark" },
    { width: 1024, height: 768, colorScheme: "light" },
  ];
  for (const { width, height, colorScheme } of screens) {
    const page = await browser.newPage({
      viewport: { width, height }, colorScheme, reducedMotion: "reduce",
    });
    const output = process.env.ZIGS_LEDGER_SCREENSHOT_DIR;
    await exercise(page, output && output + "/ledger-probe-" + colorScheme + ".png");
    await page.close();
  }
  const journal = await browser.newPage({ viewport: { width: 320, height: 568 } });
  await exerciseSigningJournal(journal);
  await journal.close();
  process.stdout.write("Ledger probe and signing journals passed browser checks.\n");
} finally {
  await browser.close();
}
