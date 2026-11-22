// Actual MV3 content scripts, service worker, and Wallet Standard registration.
// All sites and replies are synthetic; network requests are intercepted.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const extension = resolve("web/extension-dist");
const context = await chromium.launchPersistentContext("", { channel: "chromium", headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
context.setDefaultTimeout(10_000);
const errors = [];
try {
  await context.route("https://**/*", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><html><title>Synthetic connector test</title><body>Isolated fixture</body></html>" }));
  let [service] = context.serviceWorkers();
  service ??= await context.waitForEvent("serviceworker");
  await service.evaluate(() => chrome.storage.local.set({ walletOrigin: "https://wallet.example.com" }));
  const walletPage = await context.newPage();
  walletPage.on("pageerror", error => errors.push(error.message));
  await walletPage.addInitScript(() => {
    globalThis.__requests = [];
    window.addEventListener("message", event => {
      if (event.source !== window || event.data?.target !== "zigs-wallet-v1") return;
      if (event.data.type === "connector-ready") window.postMessage({ target: "zigs-content-v1", type: "ready" }, location.origin);
      if (["request", "cancel"].includes(event.data.type)) __requests.push(event.data);
    });
  });
  await walletPage.goto("https://wallet.example.com/");
  await walletPage.evaluate(() => window.postMessage({ target: "zigs-content-v1", type: "ready" }, location.origin));
  const website = await context.newPage();
  website.on("pageerror", error => errors.push(error.message));
  await website.goto("https://shop.example.com/");
  await website.evaluate(() => {
    window.__changes = [];
    window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: { register(wallet) {
      if (wallet.name === "Zigs") window.__wallet = wallet;
    } } }));
  });
  await website.waitForFunction(() => !!window.__wallet);
  assert.deepEqual(await website.evaluate(() => __wallet.features["solana:signAndSendTransaction"].supportedTransactionVersions), [1]);
  assert.equal(await website.evaluate(() => "solana:signMessage" in __wallet.features), false);
  await website.evaluate(() => {
    __wallet.features["standard:events"].on("change", value => __changes.push(value.accounts.length));
    void __wallet.features["standard:connect"].connect().then(result => { window.__connected = result; });
  });
  await walletPage.waitForFunction(() => __requests.some(request => request.method === "connect"));
  assert.equal(await walletPage.evaluate(() => __requests.find(request => request.method === "connect").origin), "https://shop.example.com");
  await walletPage.evaluate(() => {
    const request = __requests.find(request => request.method === "connect");
    window.postMessage({ target: "zigs-content-v1", type: "response", id: request.id,
      result: { accounts: [{ address: "11111111111111111111111111111111" }] } }, location.origin);
  });
  await website.waitForFunction(() => __connected?.accounts.length === 1);
  assert.equal(await website.evaluate(() => __connected.accounts[0].publicKey.length), 32);
  const message = readFileSync("wasm-sol/vectors/plain/mainnet-s2-send-sol.msg");
  const transaction = Buffer.concat([message, Buffer.alloc(message[1] * 64)]).toString("base64");
  await website.evaluate(() => {
    void __wallet.features["zigs:prepareTransfer"].prepareTransfer({ account: __connected.accounts[0],
      chain: "solana:mainnet", asset: "sol", amount: "1.5", recipient: "11111111111111111111111111111111" })
      .then(result => { window.__prepared = result; });
  });
  await walletPage.waitForFunction(() => __requests.some(request => request.method === "prepareTransfer"));
  await walletPage.evaluate(transaction => {
    const request = __requests.find(request => request.method === "prepareTransfer");
    window.postMessage({ target: "zigs-content-v1", type: "response", id: request.id,
      result: { transaction, expiresAt: Date.now() + 120000 } }, location.origin);
  }, transaction);
  await website.waitForFunction(() => !!__prepared);
  assert.equal(await website.evaluate(() => __prepared.transaction instanceof Uint8Array), true);
  await website.evaluate(() => {
    void __wallet.features["solana:signAndSendTransaction"].signAndSendTransaction({ account: __connected.accounts[0],
      chain: "solana:mainnet", transaction: __prepared.transaction }).then(result => { window.__sent = result; });
  });
  await walletPage.waitForFunction(() => __requests.some(request => request.method === "signAndSendTransaction"));
  assert.equal(await walletPage.evaluate(() => __requests.find(request => request.method === "signAndSendTransaction").params.transaction), transaction);
  await walletPage.evaluate(() => {
    const request = __requests.find(request => request.method === "signAndSendTransaction");
    window.postMessage({ target: "zigs-content-v1", type: "response", id: request.id,
      result: { signature: "1".repeat(64) } }, location.origin);
  });
  await website.waitForFunction(() => !!__sent);
  assert.equal(await website.evaluate(() => __sent[0].signature.length), 64);
  await walletPage.evaluate(() => window.postMessage({ target: "zigs-content-v1", type: "locked" }, location.origin));
  await website.waitForFunction(() => __wallet.accounts.length === 0);
  assert.deepEqual(await website.evaluate(async () => (await __wallet.features["standard:connect"].connect({ silent: true })).accounts), []);
  assert.ok(await website.evaluate(() => __changes.includes(0)));
  assert.deepEqual(errors, []);
  console.log("Connector: actual MV3 installation, origin binding, Wallet Standard discovery, account events, preparation, exact-byte request routing and lock revocation passed; all replies synthetic");
} finally { await context.close(); }
