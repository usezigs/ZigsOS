import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";

const merchant = "https://merchant.example.invalid";
const wallet = "https://wallet.example.invalid";
const protocol = "zigs-android-site-v1";
const syntheticAccount = "11111111111111111111111111111111";
const bridge = await readFile(new URL("../android-site-bridge.js", import.meta.url), "utf8");
const codec = await readFile(new URL("../site-codec.js", import.meta.url), "utf8");
const model = await readFile(new URL("../connected-sites-model.js", import.meta.url), "utf8");
const browser = await launchTestBrowser();
const context = await browser.newContext();

await context.route("**/*", route => {
  const url = new URL(route.request().url());
  if (![merchant, wallet].includes(url.origin)) return route.abort();
  const js = (body) => route.fulfill({ contentType: "text/javascript", body });
  if (url.pathname === "/android-site-bridge.js") return js(bridge);
  if (url.pathname === "/site-codec.js") return js(codec);
  if (url.pathname === "/connected-sites-model.js") return js(model);
  if (url.pathname === "/bridge-boot.js") return js(
    'const {acceptAndroidSiteConnection} = await import("/android-site-bridge.js");'
    + "acceptAndroidSiteConnection(" + JSON.stringify(wallet) + "); window.fixtureReady = true;");
  const start = url.pathname === "/connection" ? '<script type="module" src="/bridge-boot.js"></script>' : "";
  return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Synthetic website</title>" + start });
});

async function onlineRequest(method = "connect", params = { silent: false }) {
  const page = await context.newPage();
  await page.goto(merchant + "/begin");
  const link = await page.evaluate(async ({ method, params }) => {
    const bridge = await import("/android-site-bridge.js");
    let launch;
    window.outcome = { state: "waiting" };
    const open = url => { launch = url; };
    const calls = {
      connect: () => bridge.openAndroidSiteConnection("/connection", open),
      disconnect: () => bridge.disconnectAndroidSiteConnection("/connection", params.account, open),
      prepareTransfer: () => bridge.prepareAndroidSiteTransfer("/connection", params, open),
      signAndSendTransaction: () => bridge.signAndSendAndroidSiteTransaction("/connection", {
        ...params, transaction: Uint8Array.from(atob(params.transaction), c => c.charCodeAt(0)),
      }, open),
    };
    calls[method]().then(result => { window.outcome = { state: method, result }; },
      () => { window.outcome = { state: "ended" }; });
    return launch;
  }, { method, params });
  const parsed = new URL(link);
  assert.equal(parsed.origin, "null");
  assert.equal(parsed.host, "site");
  assert.equal(parsed.pathname, "/connect");
  assert.deepEqual([...parsed.searchParams.keys()], ["ticket", "url"]);
  const ticket = parsed.searchParams.get("ticket");
  const target = new URL(parsed.searchParams.get("url"));
  assert.equal(target.href, merchant + "/connection");
  target.hash = "zigs-site=" + ticket;
  return { page, target: target.href, ticket, method, params };
}

async function simulatedNative(request) {
  const producer = await context.newPage();
  await producer.goto(wallet + "/driver");
  const opened = producer.waitForEvent("popup");
  await producer.evaluate(url => { window.stage = open(url, "_blank"); }, request.target);
  const stage = await opened;
  await stage.waitForFunction(() => window.fixtureReady);
  assert.equal(stage.url(), merchant + "/connection");
  const challenge = "C".repeat(43);
  await stage.evaluate(({ ticket, challenge, protocol }) => {
    const untrusted = new MessageChannel();
    window.postMessage(JSON.stringify({ protocol, type: "hello", ticket, challenge }),
      location.origin, [untrusted.port2]);
  }, { ticket: request.ticket, challenge: "D".repeat(43), protocol });
  await producer.evaluate(({ ticket, challenge, protocol, merchant }) => {
    const channel = new MessageChannel();
    window.nativePort = channel.port1;
    window.received = [];
    window.nativePort.onmessage = ({ data }) => window.received.push(JSON.parse(data));
    const hello = { protocol, type: "hello", ticket, challenge };
    window.stage.postMessage(JSON.stringify(hello), merchant, [channel.port2]);
  }, { ticket: request.ticket, challenge, protocol, merchant });
  await producer.waitForFunction(() => window.received.length === 1);
  const messages = await producer.evaluate(() => window.received);
  const expected = { method: request.method, params: request.params };
  assert.deepEqual(messages, [{ protocol, type: "request", ticket: request.ticket, challenge, ...expected }]);
  return { producer, stage, challenge };
}

try {
  const first = await onlineRequest();
  const second = await onlineRequest();
  assert.notEqual(first.ticket, second.ticket);
  const native = await simulatedNative(first);
  const result = { accounts: [{ address: syntheticAccount }] };
  await native.producer.evaluate(({ protocol, ticket, challenge, result }) => {
    const reply = { protocol, type: "response", ticket, challenge, result };
    window.nativePort.postMessage(JSON.stringify({ ...reply, challenge: "B".repeat(43) }));
    window.nativePort.postMessage(JSON.stringify(reply));
  }, { protocol, ticket: first.ticket, challenge: native.challenge, result });
  await first.page.waitForFunction(() => window.outcome.state === "connect");
  assert.deepEqual(await first.page.evaluate(() => window.outcome.result), result);
  assert.equal(await second.page.evaluate(() => window.outcome.state), "waiting");

  const closing = await simulatedNative(second);
  await closing.stage.goto(merchant + "/end");
  await closing.producer.waitForFunction(() => window.received.some(value => value.type === "cancel"));
  await second.page.waitForFunction(() => window.outcome.state === "ended");

  const third = await onlineRequest();
  const leaving = await simulatedNative(third);
  await third.page.goto(merchant + "/other-document");
  await leaving.producer.waitForFunction(() => window.received.some(value => value.type === "cancel"));
  assert.equal(await third.page.evaluate(() => window.outcome), undefined);

  const unlink = await onlineRequest("disconnect", { account: syntheticAccount });
  const revocation = await simulatedNative(unlink);
  await revocation.producer.evaluate(({ protocol, ticket, challenge }) => {
    window.nativePort.postMessage(JSON.stringify({ protocol, type: "response", ticket, challenge, result: {} }));
  }, { protocol, ticket: unlink.ticket, challenge: revocation.challenge });
  await unlink.page.waitForFunction(() => window.outcome.state === "disconnect");
  assert.deepEqual(await unlink.page.evaluate(() => window.outcome.result), {});

  const account = { account: syntheticAccount, chain: "solana:mainnet" };
  const prepared = await onlineRequest("prepareTransfer", { ...account, asset: "usdc", amount: "1.025",
    recipient: syntheticAccount });
  const bytes = Uint8Array.of(0x81, 2, ...new Uint8Array(512));
  const transaction = Buffer.from(bytes).toString("base64");
  const expiresAt = Date.now() + 120_000;
  await respond(prepared, { transaction, expiresAt });
  const payment = await onlineRequest("signAndSendTransaction", { ...account, transaction });
  assert.deepEqual(await prepared.page.evaluate(() => Array.from(window.outcome.result.transaction)), [...bytes]);
  const signature = "1".repeat(64);
  await respond(payment, { signature });
  assert.deepEqual(await payment.page.evaluate(() => Array.from(window.outcome.result[0].signature)),
    [...new Uint8Array(64)]);
  console.log("Android website bridge: origin, document, cancellation, disconnect and payment checks passed.");
} finally {
  await browser.close();
}

async function respond(request, result) {
  const { producer, challenge } = await simulatedNative(request);
  await producer.evaluate(({ protocol, ticket, challenge, result }) => {
    window.nativePort.postMessage(JSON.stringify({ protocol, type: "response", ticket, challenge, result }));
  }, { protocol, ticket: request.ticket, challenge, result });
  await request.page.waitForFunction(method => window.outcome.state === method, request.method);
}
