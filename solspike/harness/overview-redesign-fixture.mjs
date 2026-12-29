// Isolated renderer fixture: no wallet boot, keys, funds, writes or external requests.
import { openBrowserWallet } from "./browser-test.mjs";
import { readFileSync, existsSync } from "node:fs";
import { resolve, extname } from "node:path";

export const OVERVIEW_ORIGIN = "http://127.0.0.1:55846";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp",
  ".wasm": "application/wasm", ".woff2": "font/woff2" };
const solFixture = (
  "\nexport function overviewFixtureSol(mode = 'synced', rows = [], pending = []) "
  + "{\n  collections=[]; setupSummary=()=>({status:'ready'})"
  + "; pendingCount=()=>pending.length;\n  pendingRows=()=>pending; "
  + "loadingCount=()=>0; olderCount=()=>0; "
  + "activityRows=typeof rows==='function'?rows:()=>rows;\n  activityWaits=()=>false;\n  "
  + "sol={ctl:{gid:state.gid,loaded:{},wait:0,sync:{\n    "
  + "balance:mode==='unsynced'?null:'0 SOL',lamports:mode==='unsynced'?null:'0',"
  + "usdcUnits:mode==='unsynced'?null:'0',at:Date.now(),\n    "
  + "text:mode==='stale'?'failed: synthetic "
  + "offline':'',busy:mode==='resync'}},observe(){},close(){"
  + "}};\n}\n"
  + "export function overviewFixtureConfidential() {\n"
  + "fixturePins['solmode:'+state.gid]='mainnet-private'; ui.privateServed=true;"
  + "overviewFixtureSol();\n}\n"
  + "export function overviewFixturePlain(enabled=true) {\n"
  + "if(!enabled){plainSol=null;ui.plainServed=false;return;}\n"
  + "ui.plainServed=true; plainSol={ctl:{gid:state.gid,loaded:{solstart:true,solsessions:true},"
  + "docs:{solstart:{}}},observe(){},close(){},setup:()=>({status:'ready'}),"
  + "activity:()=>[],activityWaits:()=>false,"
  + "pending:()=>0,pendingRows:()=>[],read:()=>({at:Date.now(),error:'',rows:{"
  + "sol:{state:'ready',amount:'0',unit:'SOL',text:'0 SOL'},"
  + "usdc:{state:'ready',amount:'0',unit:'USDC',text:'0 USDC'}},fees:{},nonces:null})};\n}\n"
);

// A long layout run can cross a real refresh tick. The renderer-only fixtures
// have no chain client to poll. Leave explicit sync calls and handlers intact.
function withoutBackgroundPolling(source) {
  const timers = source.match(/^setInterval\(\(\) => \{/gm);
  if (timers?.length !== 2) throw Error("Review synthetic chain refresh isolation");
  return source.replace(/^setInterval\(\(\) => \{/gm, "skipFixturePoll(() => {")
    + "\nfunction skipFixturePoll() {}"
    + '\ndocument.removeEventListener("visibilitychange", syncOnReturn);'
    + '\nwindow.removeEventListener("focus", syncOnReturn);';
}

function fixtureBody(relative, bytes, messaging, staticChain) {
  if (!relative.endsWith(".js")) return bytes;
  const source = bytes.toString();
  if (staticChain && relative === "app-chain.js") return withoutBackgroundPolling(source);
  return fixtureModule(relative, source, messaging);
}

function fixtureModule(relative, content, messaging) {
  if (relative === "app.js") return "// Isolated fixture; no wallet boot.";
  if (relative === "network-privacy-demo-entry.js") return content.replace(
    "installPrivacyPopup();", "installPrivacyPopup({ autoOpen: false });");
  if (relative === "app-sol.js") return content +
    "\nimport { signPins as fixturePins } from \"./app-filter.js\";" + solFixture;
  if (relative === "app-groups.js") return content.replace("dbReady = false;", "dbReady = true;");
  if (relative === "app-loop.js") return fixtureLoop(content, messaging);
  if (relative === "app-wallet.js") return content + "\nexport { balanceOverview };";
  return content;
}

function fixtureLoop(content, messaging) {
  const source = content.replace("if (!dbReady) return loadingView();",
    "if (!dbReady && !state.g) return loadingView();");
  if (!messaging) return source;
  // The existing synthetic conversation fixtures supply their renderer. Suppress background
  // engine/relay work, as the standalone messaging harness does; no submissions are tested here.
  return source.replace("export function react() {", "export function react() { return;")
    .replace("function pageView() {", "function pageView() { "
      + "if (globalThis.__messagingView) return globalThis.__messagingView();");
}

export async function overviewFixture(context, page, { messaging = false, walletOriginOnly = false,
  origin = OVERVIEW_ORIGIN, staticChain = false } = {}) {
  const web = resolve("web");
  await context.route(walletOriginOnly ? origin + "/**" : "**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const relative = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const file = resolve(web, relative);
    if (!file.startsWith(web + "/") || !existsSync(file))
      return route.fulfill({ status: 404, body: "" });
    const bytes = readFileSync(file);
    const body = fixtureBody(relative, bytes, messaging, staticChain);
    // Exercise the deployed inline-style restriction, which can change layout even when
    // identical fixture markup looks correct in an unrestricted document.
    return route.fulfill({ body, contentType: types[extname(file)] || "application/octet-stream",
      headers: relative === "index.html" ? { "Content-Security-Policy":
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; "
        + "img-src 'self' data:; connect-src 'self'; worker-src 'self' blob:" } : {} });
  });
  await page.goto(origin);
  await openBrowserWallet(page);
  await page.locator("#app").waitFor({ state: "attached" });
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const chain = await import("/app-chain.js");
    const g = { id: "ab".repeat(10), name: "Everyday wallet", n: 3, t: 2,
      version: 3, network: "testnet" };
    Object.assign(state, { g, gid: g.id, groups: [g, { ...g, id: "ac".repeat(10),
      name: "Travel wallet" }], seats: { 1: { name: "Phone" }, 2: { name: "Laptop" },
      3: { name: "Reserve" } }, seatsLoaded: true, seatsSettled: true,
    sessionsLoaded: true, sessionsSettled: true, sessionsFailed: false, sessions: [],
    wallet: { address: "utest1" + "q".repeat(180), birthday: 4528000 }, pending: false });
    signPins["version:" + g.id] = "3";
    signPins["confirmednet:" + g.id] = "testnet";
    ui.tab = "overview";
    ui.overviewActivity = "pending";
    chain.setChain({ gid: g.id, birthday: 4528000, cw: { free() {} }, bal: { spendable: 0,
      pending: 0,
      height: 4528665, tip: 4528665 }, sent: new Set(), received: [] });
    await (await import("/app-sol.js")).overviewFixtureSol();
    (await import("/app-loop.js")).draw();
    document.getElementById("engine-dot").className = "dot ok";
    document.getElementById("engine-text").textContent = "Crypto engine ready (WebAssembly)";
  });
}

export async function settleOverview(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}
