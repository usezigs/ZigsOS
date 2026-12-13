// Two independent browser stores. In the default test only the Tor library's remote
// transport is substituted. The wallet, WASM, Worker CSP and group store are real.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { createRequire } from "node:module";
import { torWorkerFixture } from "./tor-worker-fixture.mjs";
import { launchTestBrowser } from "./browser-test.mjs";
import { WalletTestChain, exerciseSweep, waitForWallet } from "./tor-payment-fixture.mjs";
import { createCeremonyWallet } from "./ceremony-browser.mjs";
import { startAndroidMainnetPeer } from "./tor-mainnet-android-peer.mjs";
import { relayNamespace, signedRelayCommand } from "../../web/relay-write-auth.js";
const web = createRequire(new URL("../../web/package.json", import.meta.url));
const { build } = web("esbuild");
const live = process.env.ZIGS_TOR_LIVE === "1";
const mainnet = process.env.ZIGS_TOR_MAINNET_SETUP === "1";
const androidPeer = process.env.ZIGS_TOR_ANDROID_PEER === "1";
assert.ok(!androidPeer || (mainnet && !live),
  "Android interop requires the isolated mainnet setup fixture");
const pin = live ? process.env.ZIGS_TOR_TEST_GATEWAY : "192.0.2.1:443:uEi" + "A".repeat(44);
const origin = "https://wallet.example.invalid";
const password = randomBytes(32).toString("hex");
const worker = await torWorkerFixture(pin, [], { wallet: true, mainnet, password });
const authorization = "Basic " + Buffer.from(":" + password).toString("base64");
const browser = await launchTestBrowser();
const paths = [], nativeServices = [], chain = new WalletTestChain();
let closing = false;
const hybrid = live && mainnet;
const frameCode = live && !hybrid ? null : (await build({ entryPoints: ["web/tor-frame.js"],
  write: false, bundle: true, format: "iife", platform: "browser",
  define: { "import.meta.url": '""' },
  external: ["fs", "fs/promises", "os", "path", "stream", "net", "@kpstreams/quic-client"],
  plugins: [{ name: "fixture", setup(b) {
    b.onResolve({ filter: /^tor-js\/wasm-base64$/ }, args =>
      args.pluginData?.real ? undefined : ({ path: "client", namespace: "qa" }));
    b.onResolve({ filter: /^fixture-real-tor$/ }, () => b.resolve("tor-js/wasm-base64", {
      kind: "import-statement", resolveDir: dirname(web.resolve("./package.json")),
      pluginData: { real: true },
    }));
    b.onLoad({ filter: /.*/, namespace: "qa" }, () => ({ contents: `
      ${hybrid ? `import { TorClient as RealTor, Log, storage } from "fixture-real-tor";
          export { Log, storage };`
        : "export class Log {} export const storage = {MemoryStorage: class {}};"}
      export class TorClient {
        ${hybrid ? `constructor(opts) {this.real = new RealTor(opts)}
          ready() {return this.real.ready()} close() {this.real.close()}` : "ready() {} close() {}"}
        async fetch(url, init={}) {
        ${hybrid ? `if (new URL(url).origin !== location.origin)
          return this.real.fetch(url, init);` : ""}
        const result=await window.transportFixture(url,init.method||"GET",init.headers,
          init.body instanceof Uint8Array ? Array.from(init.body) : init.body ?? null);
        return new Response(new Uint8Array(result.bytes),
          {headers:result.headers,status:result.status});
      }}` }));
  } }] })).outputFiles[0].text;

async function mainnetIdentity(page) {
  await waitForWallet(page, async () => (await import("/app-dkg.js")).myVerified()
    && (await import("/app-sol.js")).solSetup()?.status === "ready",
  undefined, { timeout: 120000 });
  const identity = await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { sol } = await import("/app-sol.js");
    const { shieldedReceiveInfo } = await import("/sol/view.js");
    const record = sol.ctl.docs.soldone[1];
    return {
      address: state.wallet.address, cluster: record.cluster,
      pda: record.pda, solanaAddress: shieldedReceiveInfo(sol.ctl)?.address,
    };
  });
  assert.ok(identity.address.startsWith("u1") && identity.cluster === "mainnet-private");
  assert.match(identity.pda, /^[a-f0-9]{64}$/);
  assert.match(identity.solanaAddress, /^solana-mainnet:[a-f0-9]{198}$/);
  return identity;
}

async function verifyMainnetPair(a, b) {
  const identities = await Promise.all([a, b].map(d => mainnetIdentity(d.page)));
  assert.deepEqual(identities[0], identities[1]);
  assert.equal(chain.sends, 0);
  assert.ok(paths.includes("/sol/wasm/sol_wasm_bg.wasm"));
  await finishMainnetSetup(a.page);
  console.log("Both devices verified the same mainnet Zcash address and private Solana wallet");
}

async function finishMainnetSetup(page) {
  const backup = page.locator(".setup-completion");
  const proceed = backup.getByRole("button", { name: "Continue", exact: true });
  const skip = backup.getByRole("button", { name: "Continue anyway", exact: true });
  const finish = page.getByRole("button", { name: "Finish setup", exact: true });
  const library = page.getByRole("heading", { name: "Your wallets", exact: true });
  await proceed.or(finish).first().waitFor();
  if (await proceed.isVisible()) {
    await proceed.click();
    await skip.or(finish).or(library).first().waitFor();
    if (await skip.isVisible()) await skip.click();
  }
  await finish.or(library).first().waitFor();
  if (await finish.isVisible()) await finish.click();
  await library.waitFor();
}

const safetyConfirmation = { name: "I compared all 30 digits on every device.", exact: true };

async function verifyAndroidPeer(page, invite) {
  const peer = await startAndroidMainnetPeer({ worker, origin, password, invite });
  try {
    const checkbox = page.getByRole("checkbox", safetyConfirmation);
    const [androidNumber] = await Promise.all([
      peer.safetyNumber(), checkbox.waitFor({ timeout: 105000 }),
    ]);
    const browserNumber = (await page.locator(".safety").innerText()).replace(/\D/g, "");
    assert.match(browserNumber, /^[0-9]{30}$/);
    assert.ok(browserNumber === androidNumber, "Android and browser safety numbers differ");
    peer.approveSafety(browserNumber);
    await checkbox.check();
    await page.getByRole("button", { name: "Codes match", exact: true }).click();
    const [browserIdentity, androidIdentity] = await Promise.all([
      mainnetIdentity(page), peer.result(),
    ]);
    assert.deepEqual(androidIdentity, browserIdentity);
    assert.equal(chain.sends, 0);
    await finishMainnetSetup(page);
    console.log("Android and web verified the same Zcash address and private Solana wallet");
  } finally { await peer.stop(); }
}

async function joinBrowser(a, b, invite) {
  await b.page.goto("about:blank"); await connect(b, invite);
  const btn = label => b.page.getByRole("button", { name: label, exact: true });
  if (!mainnet) await btn("Continue to device setup").click();
  await btn("Skip for now").click(); await btn("Continue without protection").click();
  await b.page.locator("#seat-name").fill("Test device");
  if (mainnet) await b.page.locator("#j-private").check();
  await btn("Join as device 2").click();
  await Promise.all([a, b].map(d =>
    d.page.getByRole("checkbox", safetyConfirmation).waitFor({ timeout: 120000 })));
  const codes = await Promise.all([a, b].map(d => d.page.locator(".safety").innerText()));
  assert.ok(codes[0] === codes[1] && codes[0].replace(/\D/g, "").length === 30);
  for (const d of [a, b]) {
    await d.page.getByRole("checkbox", safetyConfirmation).check();
    await d.page.getByRole("button", { name: "Codes match", exact: true }).click();
  }
  for (const d of [a, b]) {
    await waitForWallet(d.page, async () => !!(await import("/app-state.js")).state.wallet,
      undefined, { timeout: 120000 });
  }
}

function localSolAsset(req, url) {
  return mainnet && req.method() === "GET" &&
    (req.resourceType() === "script" || url.pathname === "/sol/wasm/sol_wasm_bg.wasm");
}
function blockedNativeService(req, url) {
  if (url.origin !== origin) return "foreign";
  const service = /^\/(ws|lwd|api|near|zns|portfolio|sol)(\/|$)/.exec(url.pathname)?.[1];
  return service === "sol" && localSolAsset(req, url) ? null : service;
}

// Intercepted requests bypass the browser connection pool. Bound static asset
// reads across the two pages so module imports do not exhaust loopback sockets.
// Relay messages and chain requests keep their own independent scheduling.
const assetQueue = [];
let assetSlots = 8;
async function readAsset(href) {
  if (assetSlots) assetSlots--;
  else await new Promise(resolve => assetQueue.push(resolve));
  try {
    const res = await worker.dispatchFetch(href, { headers: { authorization } });
    return { status: res.status, headers: Object.fromEntries(res.headers),
      body: Buffer.from(await res.arrayBuffer()) };
  } finally {
    const next = assetQueue.shift();
    if (next) next();
    else assetSlots++;
  }
}

async function device() {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  if (!live || hybrid) await page.exposeBinding("transportFixture", fixtureTransport);
  async function fixtureTransport({ frame }, url, method, headers, body) {
    assert.equal(new URL(frame.url()).pathname, "/tor-check.html");
    let res;
    if (url === "https://check.torproject.org/api/ip") res = Response.json({ IsTor: true });
    else if (url.startsWith(origin + "/api/tor-wallet/")) {
      assert.ok(headers["x-zigs-relay-ticket"]);
      assert.equal(headers.cookie, undefined);
      assert.equal(headers.authorization, undefined);
      res = await worker.dispatchFetch(url, { method, headers, body });
    } else {
      assert.equal(headers?.["x-zigs-relay-ticket"], undefined);
      if (mainnet) {
        assert.equal(new URL(url).origin, url.includes("solana.com") ?
          "https://api.mainnet-beta.solana.com" : "https://zcash-mainnet.chainsafe.dev");
        if (url.includes("solana.com")) {
          assert.deepEqual(JSON.parse(body), { jsonrpc: "2.0", id: 1, method: "getGenesisHash" });
          res = Response.json({ jsonrpc: "2.0", id: 1,
            result: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" });
        } else if (url.endsWith("/GetLightdInfo")) {
          res = new Response(Uint8Array.of(0,0,0,0,6,34,4,109,97,105,110),
            { headers: { "content-type": "application/grpc-web+proto", "grpc-status": "0" } });
        } else {
          assert.ok(url.endsWith("/GetLatestBlock"));
          res = chain.response(url.replace("zcash-mainnet", "zcash-testnet"), body);
        }
      } else res = chain.response(url, body);
    }
    return { status: res.status, headers: Object.fromEntries(res.headers),
      bytes: [...new Uint8Array(await res.arrayBuffer())] };
  }
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    const blocked = blockedNativeService(req, url);
    if (blocked) {
      nativeServices.push(blocked);
      return route.abort();
    }
    paths.push(url.pathname);
    if (frameCode && url.pathname === "/openglass-dist/tor-check.js")
      return route.fulfill({ contentType: "text/javascript", body: frameCode });
    try {
      return await route.fulfill(await readAsset(url.href));
    } catch (error) {
      if (!closing) throw error;
    }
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
  const status = await d.page.waitForFunction(() => {
    const dialog = document.querySelector(".connection-picker[open]");
    if (!dialog) return document.querySelector("#engine-dot.ok") ? "ready" : null;
    const note = dialog.querySelector("[role=status]").textContent;
    const failed = /^Could not verify (the Tor exit|the setup relay|Zcash mainnet|Solana mainnet)/;
    return failed.exec(note)?.[1] || (/timed out|route stopped/.test(note) ? "route" : null);
  }, undefined, { timeout: 150000 });
  const result = await status.jsonValue();
  assert.equal(result, "ready", "Independent route verification stopped at " + result);
}
const endpoint = mainnet ? "https://zcash-mainnet.chainsafe.dev"
  : "https://zcash-testnet.chainsafe.dev";
const readTip = p => p.evaluate(async url =>
  (await import("/pkg/zigs_engine.js")).latestHeight(url), endpoint);
try {
  const blocked = await worker.dispatchFetch(origin + "/api/tor-wallet/group/" + "a".repeat(20),
    { headers: { "x-zigs-wallet": "1" } });
  assert.equal(blocked.status, 401);
  if (mainnet) {
    const signedIn = { authorization };
    for (const path of ["/ws", "/sol/config.json", "/sol/config-mainnet.json",
      "/sol/worker-mainnet.js",
      "/tor-wallet-crypto.js", "/near/swap", "/api/tor-devnet/relay"]) {
      assert.equal((await worker.dispatchFetch(origin + path, { headers: signedIn })).status, 404);
    }
    assert.equal((await worker.dispatchFetch(origin + "/api/tor-wallet/ready")).status, 401);
    const writeKey = randomBytes(32).toString("hex");
    const gid = await relayNamespace(writeKey);
    const send = command => worker.dispatchFetch(origin + "/api/tor-wallet/group/" + gid, {
      method: "POST", headers: { authorization, "x-zigs-wallet": "1" },
      body: JSON.stringify(command),
    });
    const registration = await send({ op: "register-writer", writeKey });
    assert.equal(registration.status, 200);
    assert.equal((await registration.json()).ok, true);

    const document = { op: "set", data: { test: true }, revision: 0, path: `groups/${gid}` };
    assert.equal((await send(document)).status, 400, "The relay must reject a raw write");
    const allowed = await send(await signedRelayCommand(writeKey, gid, document));
    assert.equal(allowed.status, 200);
    assert.equal((await allowed.json()).ok, true, "An authorized setup document must succeed");

    for (const command of [{ ...document, path: `groups/${gid}/solsessions/1` },
      { op: "claim-broadcast", token: "b".repeat(64) }]) {
      const response = await send(await signedRelayCommand(writeKey, gid, command));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: false, code: "permission_denied" },
        `The setup-only relay must refuse ${command.op}`);
    }
  }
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
  if (!live || hybrid) {
    await createCeremonyWallet(a.page, 2, false, {
      network: mainnet ? "mainnet" : "testnet", protectionFirst: mainnet,
    });
    console.log("First wallet created; joining the second device");
    const invite = await a.page.evaluate(async () => {
      const { state } = await import("/app-state.js");
      return (await import("/app-links.js")).inviteLink(state.gid);
    });
    if (!androidPeer) await joinBrowser(a, b, invite);
    if (androidPeer) {
      await verifyAndroidPeer(a.page, invite);
    } else if (mainnet) {
      await verifyMainnetPair(a, b);
    } else {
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
    }
    console.log("Local relay and real two-device wallet formation passed");
  }
  if (nativeServices.length) console.log("Native request categories", [...new Set(nativeServices)]);
  assert.deepEqual([...new Set(nativeServices)], []);
  assert.ok(paths.includes("/pkg/zigs_engine_bg.wasm"));
  console.log(live ? "Two live independent Tor clients: WASM chain reads and reconnect passed"
    : "Isolated test transport: WASM chain reads and reconnect passed");
} finally {
  closing = true;
  await browser.close();
  await worker.dispose();
}
