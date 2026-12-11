import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createDevice, installFixture } from "./ledger-hid-fixture.mjs";
import { checkHardwareReview, checkWalletReviewExamples } from "./hardware-review-browser.mjs";

import { exchange } from "./ledger-speculos-fixture.mjs";

const useFlex = process.env.ZIGS_BROWSER_LEDGER_SPECULOS === "1";
const root = new URL("../../", import.meta.url);
const flexStatus = new WeakMap();

async function localPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function startWorker() {
  const directory = await mkdtemp(join(tmpdir(), "zigs-hardware-browser-"));
  const [port, inspector] = await Promise.all([localPort(), localPort()]);
  const config = join(directory, "wrangler.json");
  const path = name => fileURLToPath(new URL(name, root));
  await writeFile(config, JSON.stringify({
    name: "zigs-hardware-browser", main: path("cf/src/index.js"), compatibility_date: "2026-09-15",
    observability: { enabled: false },
    vars: { SOL: "1", SOL_MAINNET: "0", SOL_POOL_MAINNET: "0", NEAR_LIVE: "0", DEV_NO_AUTH: "1" },
    assets: { directory: path("web"), binding: "ASSETS", run_worker_first: true },
    durable_objects: { bindings: [{ name: "STORE", class_name: "Store" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["Store"] }],
  }));
  const worker = spawn(process.execPath, [path("cf/node_modules/wrangler/bin/wrangler.js"), "dev",
    "--config", config, "--local", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port",
    String(inspector), "--persist-to", join(directory, "state"), "--log-level", "error"], {
    cwd: directory, stdio: "ignore", env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  const origin = "http://localhost:" + port;
  return { origin, worker, async close() {
    if (worker.exitCode === null) {
      worker.kill("SIGTERM");
      await Promise.race([new Promise(resolve => worker.once("exit", resolve)), pause(3000)]);
    }
    await rm(directory, { recursive: true, force: true });
  } };
}

async function waitForWorker({ origin, worker }) {
  for (let count = 0; count < 60; count++) {
    if (worker.exitCode !== null) throw new Error("The isolated Worker stopped.");
    try {
      if ((await fetch(origin, { signal: AbortSignal.timeout(600) })).ok) return;
    } catch { /* Wait for the loopback Worker to listen. */ }
    await pause(250);
  }
  throw new Error("The isolated Worker did not become ready.");
}

async function readyBrowser(browser, origin, role, options) {
  const page = await browser.newPage(options);
  await page.context().route("**/*", route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  if (!useFlex) {
    await page.route(origin + "/app-hardware-setup.js", async route => {
      const response = await route.fetch();
      // Inject display state only into this test page after the real enrollment flow.
      const body = await response.text() + `
export function showSetupFixture({ stage, progress, verifiedNetworks, error }) {
  if (active.stage !== stage) updateStage(active, stage);
  Object.assign(active, { progress, verifiedNetworks, error });
  render();
}
`;
      await route.fulfill({ response, body });
    });
  }
  await page.addInitScript(() => {
    const rawId = crypto.getRandomValues(new Uint8Array(24));
    const first = crypto.getRandomValues(new Uint8Array(32));
    const credential = { rawId,
      getClientExtensionResults: () => ({ prf: { enabled: true, results: { first } } }) };
    navigator.credentials.create = async () => credential;
    navigator.credentials.get = async () => credential;
  });
  if (role === "desktop") {
    if (useFlex) {
      const statuses = new Map();
      flexStatus.set(page, statuses);
      await page.exposeFunction("exchangeWithFlexEmulator", async command => {
        const reply = await exchange(Uint8Array.from(command), 120_000);
        statuses.set(command[1].toString(16), reply.slice(-2).toHex());
        return Array.from(reply);
      });
    }
    await page.addInitScript({ content: `(${installFixture})(${createDevice}, 9)` });
  }
  return page;
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const header = (page, name) => page.getByRole("heading", { name, exact: true });

async function checkSetupStep(page, expected) {
  const progress = page.getByRole("list", { name: "Hardware wallet setup progress" });
  await progress.waitFor();
  assert.deepEqual(await progress.getByRole("listitem").allTextContents(),
    ["Devices", "Pairing", "Wallet", "Recovery"]);
  assert.deepEqual(await progress.locator('[aria-current="step"]').allTextContents(), [expected]);
  assert.ok(await progress.evaluate(list => list.scrollWidth <= list.clientWidth));
  const dialog = page.getByRole("dialog", { name: "Hardware wallet preview" });
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
}

async function checkStageFocus(page, name) {
  const title = header(page, name);
  await title.waitFor();
  assert.ok(await title.evaluate(el => el === document.activeElement), `Focus on ${name}`);
}

async function checkDeviceProgress(page, expected) {
  const roster = page.getByRole("list", { name: "Signing devices" });
  await roster.waitFor();
  assert.equal(await roster.getByRole("listitem").count(), 3);
  assert.deepEqual(await roster.locator(".hardware-seat-status").allTextContents(), expected);
  assert.ok(await roster.evaluate(el => el.scrollWidth <= el.clientWidth));
}

async function showSetupFixture(page, state) {
  await page.evaluate(async state => {
    const setup = await import("/app-hardware-setup.js");
    setup.showSetupFixture(state);
  }, state);
}

async function checkNetworkRows(page, zcash, solana) {
  const rows = page.getByRole("list", { name: "Network verification" }).getByRole("listitem");
  await rows.nth(1).getByText(solana, { exact: true }).waitFor();
  assert.deepEqual(await rows.allTextContents(), ["Zcash Testnet" + zcash, "Solana Devnet" + solana]);
}

async function checkSetupPresentation(page, interrupted) {
  const finish = button(page, "Finish preview");
  assert.equal(await finish.count(), 0);
  await showSetupFixture(page, { stage: "ceremony", progress: "zcash" });
  await checkStageFocus(page, "Preparing test wallet");
  await checkNetworkRows(page, "Checking", "Waiting");
  await showSetupFixture(page, { stage: "ceremony", progress: "solana",
    verifiedNetworks: ["zcash"] });
  await checkNetworkRows(page, "Verified", "Checking");
  await page.getByRole("status").filter({ hasText: "Checking the Solana keys" }).waitFor();

  if (interrupted === "ceremony") {
    await showSetupFixture(page, { stage: "ceremony", progress: "solana",
      verifiedNetworks: ["zcash"],
      error: "The Ledger disconnected. Reconnect it to continue." });
    await checkNetworkRows(page, "Verified", "Incomplete");
    await page.getByRole("alert").filter({ hasText: "The Ledger disconnected" }).waitFor();
    assert.equal(await finish.count(), 0);
    await page.keyboard.press("Escape");
    return;
  }

  const verifiedNetworks = ["zcash", "solana"];
  await showSetupFixture(page, { stage: "saved", verifiedNetworks });
  await checkStageFocus(page, "Test wallet verified");
  await checkNetworkRows(page, "Verified", "Verified");
  await checkDeviceProgress(page, ["Test keys saved", "Test keys saved", "Test keys saved"]);
  await button(page, "Set up recovery").press("Enter");
  await checkStageFocus(page, "Save your recovery file");
  await showSetupFixture(page, { stage: "recovery-rehearsal", verifiedNetworks });
  await checkStageFocus(page, "Checking recovery on both devices");
  assert.equal(await finish.count(), 0);
  if (interrupted === "recovery") {
    await showSetupFixture(page, { stage: "recovery-interrupted", verifiedNetworks });
    await checkStageFocus(page, "Recovery check interrupted");
    await page.getByRole("status").filter({ hasText: "The two-device rehearsal could not finish" })
      .waitFor();
    assert.equal(await finish.count(), 0);
    assert.equal(await page.getByText("Preview ready", { exact: true }).count(), 0);
    await page.keyboard.press("Escape");
    return;
  }
  await showSetupFixture(page, { stage: "recovery-checked", verifiedNetworks });
  await checkStageFocus(page, "Recovery check complete");
  await checkSetupStep(page, "Recovery");
  await checkNetworkRows(page, "Verified", "Verified");
  await checkDeviceProgress(page, ["Preview ready", "Preview ready", "Preview ready"]);
  await finish.press("Enter");
}

async function protect(page) {
  assert.equal(await button(page, "Start setup").isDisabled(), true);
  assert.equal(await button(page, "Skip for now").count(), 0);
  await button(page, "Protect this browser").click();
  await page.getByText("This browser’s shares are protected by its passkey.").waitFor();
  await button(page, "Start setup").click();
}

async function pair(page) {
  await button(page, "Check for phone").click();
  assert.deepEqual(await page.evaluate(() => Array.from(globalThis.probeCommands)), []);
  await button(page, "Connect Ledger").click();
  await header(page, "Test app compatibility checked").waitFor();
  await checkSetupStep(page, "Pairing");
  await checkDeviceProgress(page, ["Joined", "Joined", "Detected"]);
  await page.getByText("Zigs Test 0.9.0 is compatible with this preview.", { exact: false }).waitFor();
  assert.deepEqual(await page.evaluate(() => Array.from(globalThis.probeCommands)), [1]);
  assert.equal(await page.getByLabel("Ledger pairing code").count(), 0);

  await page.evaluate(() => globalThis.unplugProbe());
  await page.getByRole("alert").filter({ hasText: "The Ledger disconnected" }).waitFor();
  await checkStageFocus(page, "Connect your Ledger");
  await checkSetupStep(page, "Devices");
  assert.equal(await page.getByText("Detected", { exact: true }).count(), 0);
  await button(page, "Connect Ledger").click();
  await header(page, "Test app compatibility checked").waitFor();
  await button(page, "Start pairing").click();
  const code = await page.getByLabel("Ledger pairing code").textContent();
  assert.match(code, /^([0-9A-F]{4} ){7}[0-9A-F]{4}$/);
  await button(page, "Show code on Ledger").click();
  await header(page, "Match the roster code").waitFor();
  await page.getByText("Ledger identity verified.", { exact: false }).waitFor();
  await checkDeviceProgress(page, ["Joined", "Joined", "Identity verified"]);
}

async function readSavedBrowserWallet(page, seat) {
  return page.evaluate(async seat => {
    const zcash = await import("/pkg/zigs_engine.js");
    const solana = await import("/sol/wasm/sol_wasm.js");
    const { loadHardwareSoftwareSeat } = await import("/app-hardware-seat-store.js");
    const record = await loadHardwareSoftwareSeat({ walletId: "42".repeat(10), seat,
      engines: { zcash, solana } });
    return record && ["zcash", "solana"].map(chain => record[chain].receipt);
  }, seat);
}

async function prepareBothNetworks(desktop, phone) {
  const networks = page => page.getByRole("list", { name: "Network verification" });
  await button(phone, "Prepare test keys").click();
  await networks(phone).getByText("Checking", { exact: true }).waitFor();
  assert.deepEqual(await networks(phone).getByRole("listitem").allTextContents(),
    ["Zcash TestnetChecking", "Solana DevnetWaiting"]);
  await button(desktop, "Prepare test keys").click();
  await Promise.all([desktop, phone].map((page, index) => Promise.race([
    header(page, "Test wallet verified").waitFor({ timeout: 110_000 }),
    page.locator(".hardware-setup-body [role=alert]").waitFor({ timeout: 110_000 }).then(async () => {
      const status = await networks(page).getByRole("listitem").allTextContents();
      const codes = [...flexStatus.get(desktop)].map(([apdu, code]) => apdu + "/" + code);
      throw new Error("Hardware preview stopped on " + (index === 0 ? "desktop" : "phone")
        + " at " + status.join(", ") + ". USB results " + codes.join(","));
    }),
  ])));
  for (const page of [desktop, phone]) {
    assert.deepEqual(await networks(page).getByRole("listitem").allTextContents(),
      ["Zcash TestnetVerified", "Solana DevnetVerified"]);
  }
  const [desktopReceipt, phoneReceipt] = await Promise.all([
    readSavedBrowserWallet(desktop, 1), readSavedBrowserWallet(phone, 2),
  ]);
  assert.equal(desktopReceipt?.length, 2);
  assert.deepEqual(desktopReceipt, phoneReceipt);
  assert.notDeepEqual(desktopReceipt[0], desktopReceipt[1]);
  const device = await exchange(Uint8Array.of(0xe7, 0x2f, 0, 0, 0));
  assert.equal(device.length, 35);
  assert.equal(device[0], 1);
  assert.equal(device.slice(-2).toHex(), "9000");
}

async function saveRecovery(page, passphrase, role) {
  await button(page, "Set up recovery").click();
  await header(page, "Save your recovery file").waitFor();
  await page.getByLabel("Recovery passphrase", { exact: true }).fill(passphrase);
  await page.getByLabel("Confirm passphrase", { exact: true }).fill(passphrase);
  const downloading = page.waitForEvent("download");
  await button(page, "Save recovery file").click();
  const download = await downloading;
  await header(page, "Check your saved file").waitFor();
  assert.equal(download.suggestedFilename(), "zigs-test-" + role + ".zigsbackup");
  const buffer = await readFile(await download.path());
  assert.equal(JSON.parse(buffer).kind, "zigs-backup");
  assert.doesNotMatch(buffer.toString(), /keyPackage|receivingAddressesHash|software-seat/);
  return { name: download.suggestedFilename(), mimeType: "application/json", buffer };
}

async function submitSavedFile(page, file, passphrase) {
  await page.getByLabel("Saved recovery file").setInputFiles(file);
  await page.getByLabel("Recovery passphrase", { exact: true }).fill(passphrase);
  await button(page, "Check recovery file").click();
}

async function verifyRecoveryFiles(desktop, phone) {
  const commands = await desktop.evaluate(() => Array.from(globalThis.probeCommands));
  assert.ok(commands.includes(0x33));
  await desktop.evaluate(() => globalThis.unplugProbe());
  const desktopPhrase = "Example copper chair 42";
  const phonePhrase = "Example cobalt book 57";
  const desktopFile = await saveRecovery(desktop, desktopPhrase, "desktop");
  const phoneFile = await saveRecovery(phone, phonePhrase, "phone");
  await submitSavedFile(phone, desktopFile, desktopPhrase);
  await phone.getByRole("alert").filter({ hasText: "could not be opened for this wallet" }).waitFor();
  assert.equal(await phone.getByLabel("Recovery passphrase", { exact: true }).inputValue(), "");
  await submitSavedFile(phone, phoneFile, phonePhrase);
  await header(phone, "Checking recovery on both devices").waitFor();
  assert.equal(await header(phone, "Recovery check complete").count(), 0);
  await submitSavedFile(desktop, desktopFile, desktopPhrase);
  await Promise.all([desktop, phone].map(page => header(page, "Recovery check complete").waitFor()));
  await Promise.all([desktop, phone].map(page => checkSetupStep(page, "Recovery")));
  for (const page of [desktop, phone]) {
    const networks = page.getByRole("list", { name: "Network verification" });
    assert.deepEqual(await networks.getByRole("listitem").allTextContents(),
      ["Zcash TestnetVerified", "Solana DevnetVerified"]);
  }
  assert.deepEqual(await desktop.evaluate(() => Array.from(globalThis.probeCommands)), commands);
}

async function checkEnrollment(browser, origin, alternate = false) {
  const desktopTheme = alternate ? "dark" : "light";
  const phoneTheme = alternate ? "light" : "dark";
  const reducedMotion = alternate ? "no-preference" : "reduce";
  const desktop = await readyBrowser(browser, origin, "desktop", {
    viewport: { width: 1200, height: 800 }, colorScheme: desktopTheme, reducedMotion,
  });
  const phone = await readyBrowser(browser, origin, "phone", {
    viewport: { width: 320, height: 568 }, colorScheme: phoneTheme, reducedMotion,
  });
  await desktop.goto(origin);
  await desktop.locator('[data-key="welcome-create"]').click();
  assert.equal(await desktop.locator('[data-key="ownership-hardware"]').count(), 0);
  await desktop.goto(origin + "/?hardware=1");
  await desktop.locator('[data-key="welcome-create"]').click();
  await button(desktop, /Hardware wallet preview/).click();
  await checkSetupStep(desktop, "Devices");
  await protect(desktop);
  await checkStageFocus(desktop, "Invite your phone");
  await desktop.keyboard.press("Tab");
  const copy = button(desktop, "Copy phone invite");
  assert.ok(await copy.evaluate(el => el === document.activeElement));
  await desktop.keyboard.press("Tab");
  const disclosure = desktop.getByText("Show QR code and link", { exact: true });
  assert.ok(await disclosure.evaluate(el => el === document.activeElement));
  await desktop.keyboard.press("Enter");
  const invite = await desktop.getByLabel("Phone setup link").inputValue();
  await phone.goto(invite);
  await header(phone, "Set up a hardware wallet").waitFor();
  await checkSetupStep(phone, "Devices");
  assert.equal(new URL(phone.url()).hash.length, 0);
  await protect(phone);
  await checkStageFocus(phone, "Waiting for your desktop");
  await checkSetupStep(phone, "Pairing");
  await pair(desktop);
  await button(phone, "Check for roster").click();
  await header(phone, "Match the roster code").waitFor();
  await checkDeviceProgress(phone, ["Joined", "Joined", "Identity verified"]);
  assert.equal(await phone.getByLabel("Signing roster code").textContent(),
    await desktop.getByLabel("Signing roster code").textContent());
  await button(desktop, "Confirm signing devices").click();
  await button(phone, "Confirm signing devices").click();
  await button(phone, "Check confirmations").click();
  assert.equal(await header(phone, "Signing roster verified").count(), 0);
  await button(desktop, "Check confirmations").click();
  await header(desktop, "Signing roster verified").waitFor();
  await button(phone, "Check confirmations").click();
  await header(phone, "Signing roster verified").waitFor();
  await Promise.all([desktop, phone].map(page => checkSetupStep(page, "Wallet")));
  await Promise.all([desktop, phone].map(page => checkDeviceProgress(page,
    ["Enrolled", "Enrolled", "Enrolled"])));
  if (useFlex) {
    await prepareBothNetworks(desktop, phone);
    await verifyRecoveryFiles(desktop, phone);
  }
  for (const [page, theme] of [[phone, phoneTheme], [desktop, desktopTheme]]) {
    assert.equal(await page.locator("html").evaluate(el => getComputedStyle(el).colorScheme), theme);
    assert.equal(await page.getByRole("button", { name: /Receive|Send payment/ }).count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (useFlex) await button(page, "Finish preview").click();
    else await checkSetupPresentation(page, alternate && (page === desktop ? "ceremony" : "recovery"));
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    if (!useFlex && !alternate && page === desktop) {
      const create = page.locator('[data-key="welcome-create"]');
      assert.ok(await create.evaluate(el => el === document.activeElement),
        "Focus returns to Create a wallet");
    }
  }
  await Promise.all([desktop.context().close(), phone.context().close()]);
}

const runtime = await startWorker();
let browser;
try {
  await waitForWorker(runtime);
  browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE, headless: true });
  await checkEnrollment(browser, runtime.origin);
  if (!useFlex) {
    await checkEnrollment(browser, runtime.origin, true);
    await checkHardwareReview(browser);
    await checkWalletReviewExamples(browser, runtime.origin);
    console.log("Sample payment review and replacement passed on desktop and phone in both themes.");
  }
  console.log(useFlex
    ? "The recovered desktop and phone keys signed both network tests with no Ledger connection."
    : "Enrollment and setup presentation passed on desktop and phone in both themes.");
} finally {
  await browser?.close();
  await runtime.close();
}
