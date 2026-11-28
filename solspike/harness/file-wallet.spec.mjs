// Two isolated browser stores. The host serves static application assets only.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { browserName, launchTestBrowser } from "./browser-test.mjs";
import { createCeremonyWallet } from "./ceremony-browser.mjs";

const root = new URL("../../web/", import.meta.url);
const serveOnly = process.argv.includes("--serve-only");
const liveMailbox = process.argv.includes("--mailbox-live");
const outageAccess = process.argv.includes("--outage-access");
const deliveryCutover = process.argv.includes("--delivery-cutover");
const outagePayment = process.argv.includes("--outage-payment");
const solanaOutage = process.argv.includes("--solana-outage");
const mailbox = liveMailbox || deliveryCutover || outagePayment ||
  process.argv.includes("--mailbox") || process.argv.includes("--mailbox-failover");
const privateMode = process.argv.includes("--operate") || process.argv.includes("--sol-fork") ||
  mailbox;
if (solanaOutage && (!process.argv.includes("--sol-fork") || mailbox ||
  process.argv.includes("--operate") || process.argv.includes("--live-read"))) {
  throw new Error("The Solana outage check requires only the isolated validator mode.");
}
if (serveOnly && (outageAccess || privateMode || process.argv.includes("--live-read"))) {
  throw new Error("Run the physical-device preview by itself.");
}
if (outageAccess && (privateMode || process.argv.includes("--live-read"))) {
  throw new Error("Run the outage access check by itself.");
}
if (outagePayment && (deliveryCutover ||
  ["--operate","--sol-fork","--live-read","--mailbox","--mailbox-failover","--mailbox-live"]
    .some(mode => process.argv.includes(mode)))) {
  throw new Error("Run the disposable outage payment check by itself.");
}
const harness = privateMode ? await import("./private-session-fixture.mjs") : null;
let live;
if (liveMailbox) {
  try {
    if (deliveryCutover ||
      ["--operate","--sol-fork","--live-read","--mailbox","--mailbox-failover"].some(
        mode => process.argv.includes(mode)))
      throw new Error("Run the live mailbox drill by itself.");
    live = harness.liveMailboxOptions(process.env);
    if (!process.stdin.isTTY) throw new Error(
      "Run the live mailbox drill in an interactive terminal.");
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
const sw = await readFile(new URL("openglass-dist/file-setup-sw.js", root), "utf8");
let fixture;
try {
  fixture = harness ? await harness.privateFixture(sw, live) : null;
} catch (error) {
  if (!live) throw error;
  console.error("Could not build the live mailbox browser fixture. Build the wallet and check " +
    "its locked dependencies.");
  process.exit(1);
}
const files = new Set(JSON.parse(sw.match(/const entries = (\[.*\]);/)[1]).map(e => "/" + e[1]));
files.add("/openglass-dist/file-setup-sw.js");
const types = { ".js": "text/javascript", ".wasm": "application/wasm", ".html": "text/html",
  ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const replacement = fixture ? new Map([[fixture.frame,fixture.code],[fixture.entry,fixture.page],
  ["/openglass-dist/file-setup-sw.js",fixture.sw]]) : new Map();
let requests = 0;
const server = createServer(async (req,res) => {
  requests++;
  const { pathname } = new URL(req.url, "http://localhost");
  if (req.method !== "GET" || !files.has(pathname)) { res.writeHead(404).end(); return; }
  res.setHeader("content-type", types[extname(pathname)] || "application/octet-stream");
  res.end(replacement.get(pathname) ?? await readFile(new URL("." + pathname, root)));
});
let port = serveOnly ? Number(process.env.ZIGS_PHONE_TEST_PORT || "8794") : 0;
if (!Number.isInteger(port) || port < 0 || port > 65535 || serveOnly && !port) {
  throw new Error("Choose a fixed valid port for physical-device testing.");
}
async function startServer() {
  await new Promise((resolve, reject) => {
    server.once("error",reject);
    server.listen(port,"127.0.0.1",() => {
      server.off("error",reject);
      port = server.address().port;
      resolve();
    });
  });
}
await startServer();
const origin = "http://" + (outageAccess || serveOnly ? "localhost" : "127.0.0.1") + ":" + port;
const entry = origin + "/openglass-dist/file-setup.html";
if (serveOnly) {
  console.log("Disposable file wallet ready at " + entry);
  await new Promise(resolve => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  await stopServer();
  process.exit(0);
}
const profiles = outageAccess
  ? await (await import("./file-wallet-outage-fixture.mjs")).outageProfiles(entry, {
    startHost:startServer, stopHost:stopServer, requestCount:() => requests,
  }) : null;
const browser = profiles ? null : await launchTestBrowser();
const other = process.env.ZIGS_FILE_SECOND_BROWSER;
const second = !profiles && other && other !== browserName ? await launchTestBrowser(other) :
  browser;
async function stopServer() {
  if (!server.listening) return;
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
}
const devices = [];
console.log("Wallet engine profiles:",profiles ? "persistent Chromium, desktop and phone viewport" :
  browserName + " " + (other || browserName));
let stage = "load";
try {
  for (let i = 0; i < 2; i++) {
    const mobile = (!mailbox && !solanaOutage) || i === 1;
    const ctx = profiles ? await profiles.open(i) : await [browser,second][i].newContext({
      isMobile:mobile, hasTouch:mobile, acceptDownloads:true,
      viewport:mobile ? {width:390,height:844} : {width:1440,height:900}, reducedMotion:"reduce" });
    const page = ctx.pages()[0] ?? await ctx.newPage();
    page.setDefaultTimeout(14000);
    await page.goto(entry);
    await page.getByRole("button", { name:"Create a wallet", exact:true }).waitFor();
    if (liveMailbox || profiles) await page.waitForFunction(() => !!navigator.serviceWorker
      .controller);
    await ctx.setOffline(true);
    devices.push(page);
  }
  const [a,b] = devices;
  await stopServer();
  const count = requests;
  stage = "create";
  await createCeremonyWallet(a,2,false,{ network:"mainnet" });
  const invitation = await a.evaluate(async () => (await import("/app-links.js")).inviteLink(
    (await import("/app-state.js")).state.gid));
  assert.ok(/#[a-f0-9]{20}\.[A-Za-z0-9_-]{43}!file1\.[a-f0-9]{64}$/.test(invitation));
  stage = "open invitation";
  if (process.argv.includes("--paste")) {
    await b.getByRole("button",{ name:"Join with an invite",exact:true }).click();
    await b.locator("#join-link").fill("Open this private setup invitation " + invitation);
    await b.locator("#join-link").press("Enter");
  } else if (liveMailbox || profiles) {
    await b.goto(invitation);
  } else {
    await b.goto("about:blank"); await b.goto(invitation);
  }
  const panel = page => page.getByRole("region",{ name:"Setup exchange" });
  const status = page => panel(page).getByRole("status");
  const btn = (p,name) => p.getByRole("button",{ name, exact:true });
  const deliver = async (from,to) => {
    const pending = from.waitForEvent("download");
    await panel(from).getByText("Export setup file",{ exact:true }).click();
    const file = await (await pending).path();
    await panel(to).locator("input[type=file]").setInputFiles(file);
    await status(to).getByText(/Imported the other|already imported/).waitFor();
    return file;
  };
  stage = "first file";
  const first = await deliver(a,b);
  const input = panel(b).locator("input[type=file]");
  await panel(a).locator("input[type=file]").setInputFiles(first);
  await status(a).getByText(/could not be authenticated/).waitFor();
  for (const p of devices) {
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.ok((await panel(p).getByText("Import setup file").boundingBox()).height >= 44);
  }
  await input.setInputFiles({ name:"changed.zigssetup", mimeType:"application/octet-stream",
    buffer:Buffer.from("damaged file") });
  await status(b).getByText(/could not be authenticated/).waitFor();
  await input.setInputFiles(first); await status(b).getByText(/already imported/).waitFor();
  stage = "join";
  await btn(b,"Skip for now").click(); await btn(b,"Continue without protection").click();
  await b.locator("#seat-name").fill("Test device 2");
  await b.locator("#j-private").check(); await btn(b,"Join as device 2").click();
  const progress = p => p.evaluate(async () => (await import("/file-setup-store.js")).progress(
    (await import("/app-state.js")).state.gid));
  const result = p => p.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { sol, solSetup } = await import("/app-sol.js");
    if (!(await import("/app-dkg.js")).myVerified() || solSetup()?.status !== "ready") return null;
    const { pda,cluster } = sol.ctl.docs.soldone[1];
    return {address:state.wallet.address,pda,cluster};
  });
  const verify = p => p.getByRole("checkbox",{ name:"I compared all 30 digits on every device." });
  let resumed = false, verified = false, wallets;
  stage = "exchange";
  for (let i = 0; i < 200; i++) {
    const [left,right] = await Promise.all(devices.map(progress));
    if (right.local > left.received) await deliver(b,a);
    if (left.local > right.received) await deliver(a,b);
    if (!resumed && left.received && right.local) {
      stage = "offline reload"; await Promise.all(devices.map(p => p.reload()));
      await Promise.all(devices.map(p => panel(p).waitFor()));
      resumed = true; stage = "exchange";
    }
    if (!verified && await verify(a).isVisible() && await verify(b).isVisible()) {
      const codes = await Promise.all(devices.map(p => p.locator(".safety").innerText()));
      assert.ok(codes[0] === codes[1] && codes[0].replace(/\D/g,"").length === 30);
      await Promise.all(devices.map(async p => {
        await verify(p).check(); await btn(p,"Codes match").click();
      }));
      verified = true;
    }
    wallets = await Promise.all(devices.map(result));
    if (wallets.every(Boolean)) break;
    await a.waitForTimeout(500);
  }
  stage = "ceremony completion";
  assert.ok(resumed && verified && wallets.every(Boolean));
  stage = "compare both public wallets";
  assert.ok(JSON.stringify(wallets[0]) === JSON.stringify(wallets[1]));
  assert.ok(wallets[0].address.startsWith("u1") && wallets[0].cluster === "mainnet-private"
    && /^[a-f0-9]{64}$/.test(wallets[0].pda));
  await input.setInputFiles(first); await status(b).getByText(/already imported/).waitFor();
  stage = "offline request count";
  assert.equal(requests,count,"Unexpected host traffic during offline wallet creation");
  if (profiles) {
    const [left,right] = await Promise.all(devices.map(progress));
    if (right.local > left.received) await deliver(b,a);
    if (left.local > right.received) await deliver(a,b);
    stage = "cold reopen and storage-loss recovery";
    if (!await profiles.verify(devices)) process.exitCode = 1;
  }
  if (fixture) {
    stage = "private wallet";
    await fixture.run(devices);
  }
  if (process.argv.includes("--live-read")) {
    stage = "live Tor mainnet read";
    await a.context().setOffline(false);
    await a.getByText("Open wallet through Tor",{exact:true}).click();
    await a.getByLabel("Verified Tor gateway pin",{exact:true}).last()
      .fill(process.env.ZIGS_TOR_TEST_GATEWAY || "");
    await btn(a,"Connect through Tor").click();
    await a.waitForFunction(() => window.zigsPrivateSession?.online(),null,{timeout:115000});
    const verified = await a.evaluate(async () => {
      const reply = await window.zigsPrivateSession.call({kind:"chain",method:"GetLatestBlock",
        body:new Uint8Array(5)},AbortSignal.timeout(55000));
      const {blockHeight} = await import("/tor-transport.js");
      const height = blockHeight(reply.body,reply.headers["grpc-status"] ?? null);
      return reply.status === 200 && height > 3428143;
    });
    assert.ok(verified);
    console.log("Live Zcash mainnet height verified in the reopened, cached wallet.");
  }
  console.log("Isolated browser profiles formed matching Zcash and private Solana wallets " +
    "offline.");
} catch (err) {
  // Errors from browser navigation can contain private invitation fragments. Report stages only.
  if (live) console.error("Live mailbox drill failed at", stage);
  else {
    console.error("Failed at",stage,String(err.name),String(err.message).split("\n")[0]
      .replace(/(?:https?:|file:|[a-f0-9]{20})\S*/gi,"[redacted]").slice(0,95));
    const location = /\b(private-session-fixture|tor-payment-fixture|file-wallet\.spec)\.mjs:(\d+)/
      .exec(String(err.stack));
    if (location) console.error("Fixture location:", location[1] + ".mjs:" + location[2]);
  }
  for (const p of devices) console.error(await p.evaluate(async () => ({
    offlineReady:!!navigator.serviceWorker?.controller,
    preparing:!!document.getElementById("file-start"),
    exchange:!!document.querySelector(".file-exchange"),
    frame:!!document.querySelector("iframe[srcdoc]"),
    cachedClientUnavailable:document.querySelector(".connection-picker [role=status]")
      ?.textContent.includes("unavailable"),
    dialog:!!document.querySelector(".connection-picker[open]"),
  })).catch(()=>({})));
  process.exitCode=1;
} finally {
  if (second !== browser) await second.close();
  await browser?.close();
  await profiles?.close();
  await stopServer();
}
