// Two independent browser stores. In the default test only the Tor library's remote
// transport is substituted. The wallet, WASM, Worker CSP and group store are real.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { torWorkerFixture } from "./tor-worker-fixture.mjs";
import { launchTestBrowser } from "./browser-test.mjs";
import { WalletTestChain, exerciseSweep, waitForWallet } from "./tor-payment-fixture.mjs";
import { createCeremonyWallet } from "./ceremony-browser.mjs";
const web = createRequire(new URL("../../web/package.json", import.meta.url));
const { build } = web("esbuild");
const live = process.env.ZIGS_TOR_LIVE === "1";
const pin = live ? process.env.ZIGS_TOR_TEST_GATEWAY : "192.0.2.1:443:uEi" + "A".repeat(44);
const origin = "https://wallet.example.invalid";
const password = randomBytes(32).toString("hex");
const worker = await torWorkerFixture(pin, [], { wallet: true, password });
const authorization = "Basic " + Buffer.from(":" + password).toString("base64");
const browser = await launchTestBrowser();
const paths = [], nativeServices = [], chain = new WalletTestChain();
const frameCode = live ? null : (await build({ entryPoints: ["web/tor-frame.js"],
  write: false, bundle: true, format: "iife", plugins: [{ name: "fixture", setup(b) {
    b.onResolve({ filter: /^tor-js\/wasm-base64$/ }, () => ({ path: "client", namespace: "qa" }));
    b.onLoad({ filter: /.*/, namespace: "qa" }, () => ({ contents: `
      export class Log {} export const storage = {MemoryStorage: class {}};
      export class TorClient { ready() {} close() {} async fetch(url, init={}) {
        const result=await window.transportFixture(url,init.method||"GET",init.headers,
          init.body instanceof Uint8Array ? Array.from(init.body) : init.body ?? null);
        return new Response(new Uint8Array(result.bytes),
          {headers:result.headers,status:result.status});
      }}` }));
  } }] })).outputFiles[0].text;

async function device() {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  if (!live) await page.exposeBinding("transportFixture", fixtureTransport);
  async function fixtureTransport({ frame }, url, method, headers, body) {
    assert.equal(new URL(frame.url()).pathname, "/tor-check.html");
    let res;
    if (url === "https://check.torproject.org/api/ip") res = Response.json({ IsTor: true });
    else if (url.startsWith(origin + "/api/tor-wallet/group/")) {
      assert.ok(headers["x-zigs-relay-ticket"]);
      assert.equal(headers.cookie, undefined);
      assert.equal(headers.authorization, undefined);
      res = await worker.dispatchFetch(url, { method, headers, body });
    } else {
      assert.equal(headers?.["x-zigs-relay-ticket"], undefined);
      res = chain.response(url, body);
    }
    return { status: res.status, headers: Object.fromEntries(res.headers),
      bytes: [...new Uint8Array(await res.arrayBuffer())] };
  }
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    const service = /^\/(ws|lwd|api|near|zns|portfolio|sol)(\/|$)/.exec(url.pathname);
    if (url.origin !== origin || service) {
      nativeServices.push(url.origin === origin ? service[1] : "foreign");
      return route.abort();
    }
    paths.push(url.pathname);
    if (frameCode && url.pathname === "/openglass-dist/tor-check.js")
      return route.fulfill({ contentType: "text/javascript", body: frameCode });
    const res = await worker.dispatchFetch(url.href, { headers: { authorization } });
    return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers),
      body: Buffer.from(await res.arrayBuffer()) });
  });
  page.on("websocket", () => nativeServices.push(true));
  return { page, context };
}
async function connect(d, url = origin + "/tor-wallet") {
  await d.page.goto(url);
  await resume(d);
}
async function resume(d) {
  await d.page.getByRole("button", { name: "Connect this device" }).click();
  await d.page.waitForFunction(() => document.getElementById("engine-dot")?.classList.contains("ok")
    && !document.querySelector(".connection-picker[open]"), undefined, { timeout: 150000 });
}
const readTip = p => p.evaluate(async () =>
  (await import("/pkg/zigs_engine.js")).latestHeight("https://zcash-testnet.chainsafe.dev"));
try {
  const blocked = await worker.dispatchFetch(origin + "/api/tor-wallet/group/" + "a".repeat(20),
    { headers: { "x-zigs-wallet": "1" } });
  assert.equal(blocked.status, 401);
  const a = await device(), b = await device();
  await Promise.all([connect(a), connect(b)]);
  const [first, second] = await Promise.all([readTip(a.page), readTip(b.page)]);
  assert.ok(first > 0 && second > 0);
  await a.context.setOffline(true);
  await a.page.locator(".connection-picker[open]").waitFor();
  await assert.rejects(() => readTip(a.page));
  assert.ok(await readTip(b.page) > 0);
  await a.context.setOffline(false); await resume(a);
  assert.ok(await readTip(a.page) > 0);
  if (!live) {
    await createCeremonyWallet(a.page, 2, false, { zcashOnly: true });
    console.log("First wallet created; joining the second device");
    const invite = await a.page.evaluate(async () => {
      const { state } = await import("/app-state.js");
      return (await import("/app-links.js")).inviteLink(state.gid);
    });
    await b.page.goto("about:blank"); await connect(b, invite);
    const btn = label => b.page.getByRole("button", { name: label, exact: true });
    await btn("Skip for now").click(); await btn("Continue without protection").click();
    await b.page.locator("#seat-name").fill("Test device"); await btn("Join as device 2").click();
    const verify = { name: "I compared all 30 digits on every device.", exact: true };
    await Promise.all([a, b].map(d =>
      d.page.getByRole("checkbox", verify).waitFor({ timeout: 120000 })));
    const codes = await Promise.all([a, b].map(d => d.page.locator(".safety").innerText()));
    assert.ok(codes[0] === codes[1] && codes[0].replace(/\D/g, "").length === 30);
    for (const d of [a, b]) {
      await d.page.getByRole("checkbox", verify).check();
      await d.page.getByRole("button", { name: "Codes match", exact: true }).click();
    }
    for (const d of [a, b]) {
      await waitForWallet(d.page, async () => !!(await import("/app-state.js")).state.wallet,
        undefined, { timeout: 120000 });
    }
    await exerciseSweep(a, b, chain, resume);
    assert.ok(paths.includes("/tor-wallet-crypto.js"));
    const claim = p => p.evaluate(async () => {
      const { state } = await import("/app-state.js");
      const { gkeys } = await import("/app-keystore.js");
      return window.zigsTorWallet.claimBroadcast(state.gid, gkeys[state.gid], "ab".repeat(32));
    });
    const claimed = await Promise.all([claim(a.page), claim(b.page)]);
    assert.equal(claimed.filter(Boolean).length, 1);
    await a.context.setOffline(true);
    assert.equal(await claim(b.page), false);
    await a.context.setOffline(false); await resume(a);
    assert.equal(await claim(a.page), false);
    console.log("Atomic submission claim survives disconnect and independent-device recovery");
    console.log("Local relay and real two-device wallet formation passed");
  }
  if (nativeServices.length) console.log("Native request categories", [...new Set(nativeServices)]);
  assert.deepEqual([...new Set(nativeServices)], []);
  assert.ok(paths.includes("/pkg/zigs_engine_bg.wasm"));
  console.log(live ? "Two live independent Tor clients: WASM chain reads and reconnect passed"
    : "Isolated test transport: WASM chain reads and reconnect passed");
} finally { await browser.close(); await worker.dispose(); }
