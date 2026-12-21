// Load the real extension in a disposable Chromium profile with synthetic origins and accounts.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { browserOutput } from "../../solspike/harness/browser-test.mjs";
import { verifyInstalledWallet } from "./installed-wallet-check.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const { chromium } = createRequire(import.meta.url)("playwright");
const walletOrigin = "http://127.0.0.1:55921";
const siteOrigin = "http://127.0.0.1:55922";
const otherSiteOrigin = "http://127.0.0.1:55923";
const profile = await mkdtemp(resolve(tmpdir(), "zigs-isolated-connector-"));
const extension = resolve("web/extension-dist");
const output = browserOutput("installed-connector");

function walletFixture() {
  const status = document.getElementById("status");
  const approve = document.getElementById("approve");
  let request;
  const post = (value) => window.postMessage({ target: "zigs-content-v1", ...value }, location.origin);
  window.addEventListener("message", ({ source, origin, data }) => {
    if (source !== window || origin !== location.origin || data?.target !== "zigs-wallet-v1") return;
    if (data.type === "connector-ready") post({ type: "ready" });
    if (data.type === "connector-confirmed") status.textContent = "Wallet ready";
    if (data.type === "request" && data.method === "connect") {
      request = data;
      status.textContent = "Connection waiting";
      approve.disabled = false;
    }
  });
  post({ type: "ready" });
  approve.onclick = () => {
    if (!request) return;
    post({ type: "response", id: request.id, result: { accounts: [{ address: "1".repeat(32) }] } });
    request = null;
    approve.disabled = true;
    status.textContent = "Connection approved";
  };
  document.getElementById("revoke").onclick = () => post({
    type: "revoke", origin: "http://127.0.0.1:55922",
  });
  document.getElementById("lock").onclick = () => {
    request = null;
    approve.disabled = true;
    post({ type: "locked" });
  };
}

function registerFixtureProvider() {
  window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: {
    register: wallet => { globalThis.fixtureProvider = wallet; },
  } }));
}

let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension,
      "--proxy-server=http://127.0.0.1:9"],
  });
  context.setDefaultTimeout(10000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", { timeout: 8000 });
  const workerUrl = new URL(worker.url());
  assert.equal(workerUrl.protocol, "chrome-extension:");
  const extensionOrigin = workerUrl.protocol + "//" + workerUrl.host;
  assert.equal(await worker.evaluate(() => globalThis.chrome.runtime.getManifest().name), "Zigs Connector");
  await context.route("**/*", route => {
    const request = new URL(route.request().url()), origin = request.origin;
    if (request.protocol === workerUrl.protocol && request.host === workerUrl.host) return route.continue();
    if (origin === siteOrigin || origin === otherSiteOrigin)
      return route.fulfill({ contentType: "text/html", body: "<h1>Example shop</h1>" });
    if (origin !== walletOrigin) return route.abort();
    return route.fulfill({ contentType: "text/html", body: `
      <h1>Synthetic wallet</h1><p role="status" id="status"></p>
      <button id="approve" disabled>Approve connection</button>
      <button id="revoke">Disconnect website</button><button id="lock">Lock wallet</button>
      <script>(${walletFixture})();</script>` });
  });
  const options = await context.newPage();
  await options.goto(extensionOrigin + "/options.html");
  const field = options.getByRole("textbox", { name: "Zigs wallet website" });
  await field.fill(walletOrigin + "/example");
  await field.press("Enter");
  await options.getByText(/Enter only the wallet website/).waitFor();
  assert.equal(await field.getAttribute("aria-invalid"), "true");
  await field.fill(walletOrigin);
  assert.equal(await options.getByRole("status").textContent(), "");
  await options.getByRole("button", { name: "Save wallet website" }).click();
  await options.getByText(/Wallet website saved\./).waitFor();
  await options.screenshot({ path: resolve(output, "options-local-wallet.png") });
  await field.press("Enter");
  await options.getByText("This wallet website is already saved.").waitFor();

  const wallet = await context.newPage();
  await wallet.goto(walletOrigin);
  await wallet.getByText("Wallet ready", { exact: true }).waitFor();
  const website = await context.newPage();
  await website.goto(siteOrigin);
  await website.evaluate(registerFixtureProvider);
  await website.evaluate(() => {
    globalThis.accountSizes = [];
    globalThis.fixtureProvider.features["standard:events"].on("change", event => globalThis.accountSizes.push(event.accounts.length));
    globalThis.startConnection = () => {
      globalThis.connectionResult = undefined;
      globalThis.fixtureProvider.features["standard:connect"].connect().then(
        ({ accounts }) => { globalThis.connectionResult = { count: accounts.length }; },
        error => { globalThis.connectionResult = { error: error.message }; });
    };
  });

  const connectionOutcome = async () => {
    await website.waitForFunction(() => globalThis.connectionResult !== undefined);
    return website.evaluate(() => globalThis.connectionResult);
  };
  const silent = (page = website) => page.evaluate(async () =>
    (await globalThis.fixtureProvider.features["standard:connect"].connect({ silent: true })).accounts.length);
  assert.equal(await silent(), 0, "discovery discloses no account before approval");
  await website.evaluate(() => globalThis.startConnection());
  await wallet.getByText("Connection waiting", { exact: true }).waitFor();
  assert.equal(await website.evaluate(() => globalThis.fixtureProvider.accounts.length), 0);
  await wallet.getByRole("button", { name: "Approve connection" }).click();
  assert.deepEqual(await connectionOutcome(), { count: 1 });
  assert.equal(await silent(), 1);
  const otherSite = await context.newPage();
  await otherSite.goto(otherSiteOrigin);
  await otherSite.evaluate(registerFixtureProvider);
  assert.equal(await silent(otherSite), 0, "a connection is visible only to its website origin");
  await otherSite.close();

  await wallet.getByRole("button", { name: "Disconnect website" }).click();
  await website.waitForFunction(() => globalThis.fixtureProvider.accounts.length === 0);
  assert.equal(await silent(), 0);
  assert.deepEqual(await website.evaluate(() => globalThis.accountSizes), [1, 0]);

  await website.evaluate(() => globalThis.startConnection());
  await wallet.getByText("Connection waiting", { exact: true }).waitFor();
  await wallet.getByRole("button", { name: "Approve connection" }).click();
  assert.deepEqual(await connectionOutcome(), { count: 1 });
  await website.evaluate(() => globalThis.startConnection());
  await wallet.getByText("Connection waiting", { exact: true }).waitFor();
  await wallet.getByRole("button", { name: "Lock wallet" }).click();
  const locked = await connectionOutcome();
  assert.equal(locked.error, "The wallet locked. Unlock and connect again.");
  await website.waitForFunction(() => globalThis.fixtureProvider.accounts.length === 0);
  assert.deepEqual(await website.evaluate(() => globalThis.accountSizes), [1, 0, 1, 0]);
  assert.equal(await silent(), 0);
  console.log("Installed connector verified: settings, discovery, connection, origin isolation, revocation, and lock.");
  await website.close();
  await wallet.close();
  await verifyInstalledWallet(context, options, siteOrigin, registerFixtureProvider, output);
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
