// Run against a fresh loopback Worker. No request interception or cache substitution.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { launchTestBrowser } from "../solspike/harness/browser-test.mjs";

const runs = Number(process.argv[2] ?? 10);
assert.ok(Number.isInteger(runs) && runs > 0 && runs <= 100);
// Separate diagnostic runs can leave the entry untouched before choosing.
const pause = Number(process.argv[3] ?? 0);
assert.ok(Number.isInteger(pause) && pause >= 0 && pause <= 10000);
const profile = process.argv[4] ?? "constrained";
assert.ok(["constrained", "broadband"].includes(profile));
const html = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
const sheets = new Set(Array.from(html.matchAll(/<template data-workspace-style>[^>]*href="([^"?]+)/g),
  match => match[1]));
assert.ok(sheets.has("/wallet-plans.css"));
const workspaceFeature = /^(business|enterprise|messaging|messages|swap|portfolio|security|workspace|recovery|payment|solana|transaction|approvals|activity)[.-]/;
const workspaceCount = paths => paths.filter(path => sheets.has(path)
  || workspaceFeature.test(path.slice(1).replace(/^app-/, ""))).length;
const worker = spawn(process.execPath, ["audit-tests/isolated-worker.mjs"], {
  stdio: ["ignore", "pipe", "inherit"],
});
const lines = createInterface({ input: worker.stdout });
const rows = [];
let browser;

async function restrict(cdp, origin) {
  await cdp.send("Network.enable");
  const block = ["/near/*", "/lwd/*", "/portfolio/prices", "/zns", "/sol/config*.json"];
  await cdp.send("Network.setBlockedURLs", { urlPatterns: [
    ...block.map(path => ({ urlPattern: origin + path, block: true })),
    { urlPattern: origin + "/*", block: false },
    { urlPattern: origin.replace("http:", "ws:") + "/ws", block: false },
    ...["http", "https", "ws", "wss"].map(scheme =>
      ({ urlPattern: scheme + "://*:*/*", block: true })),
  ] });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, uploadThroughput: 100000,
    latency: profile === "constrained" ? 150 : 30,
    downloadThroughput: profile === "constrained" ? 250000 : 5000000,
  });
}

// Include already received bytes of unfinished transfers. On completion reconcile with
// the final encoded transfer size (including response headers). Cached reads cost zero.
function transfers(cdp) {
  const size = new Map();
  cdp.on("Network.responseReceived", e => {
    size.set(e.requestId, Math.max(0, e.response.encodedDataLength));
  });
  cdp.on("Network.dataReceived", e => {
    size.set(e.requestId, (size.get(e.requestId) || 0) + e.encodedDataLength);
  });
  cdp.on("Network.loadingFinished", e => size.set(e.requestId, e.encodedDataLength));
  return () => [...size.values()].reduce((sum, n) => sum + n, 0);
}

async function sample(context, origin, visit) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await restrict(cdp, origin);
  const bytes = transfers(cdp), errors = [], requests = [];
  cdp.on("Network.requestWillBeSent", ({ request }) => {
    const url = new URL(request.url);
    if (url.origin === origin) requests.push(url.pathname);
  });
  page.on("pageerror", e => errors.push(e.name));
  const failures = new Map();
  const record = key => failures.set(key, (failures.get(key) || 0) + 1);
  function category(request) {
    const url = new URL(request.url());
    const path = url.origin === origin ? url.pathname : "";
    if (path === "/sol/docs.js") return "disabled-docs";
    if (path === "/sol/plain/guard.js") return "disabled-guard";
    if (path === "/sol/net.js") return "sol-network";
    if (path.startsWith("/sol/")) return "sol-other";
    if (path.endsWith(".wasm")) return "engine";
    return path.startsWith("/pkg/") ? "loader" : "other";
  }
  page.on("response", response => {
    if (response.status() >= 400) record(category(response.request()) + "-" + response.status());
  });
  page.on("requestfailed", request => {
    const reason = request.failure()?.errorText || "";
    const code = /^net::ERR_[A-Z_]+$/.test(reason) ? reason.slice(5) : "failed";
    record(category(request) + "-" + code.replaceAll("_", " "));
  });
  page.on("websocket", socket => {
    if (socket.url() !== origin.replace("http:", "ws:") + "/ws") errors.push("Socket");
  });
  await page.addInitScript(() => {
    performance.setResourceTimingBufferSize(2000);
    globalThis.layoutShift = 0;
    globalThis.longTasks = [];
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) globalThis.longTasks.push(entry.duration);
    }).observe({ type: "longtask", buffered: true });
    // Observe the actual engine announcement without importing anything early.
    // Once the app graph is loaded, observe store readiness on successive frames.
    const watch = new MutationObserver(async () => {
      if (!document.querySelector("#engine-text")?.textContent.includes("ready")) return;
      watch.disconnect();
      globalThis.engineReady = Math.round(performance.now());
      const groups = await import("/app-groups.js");
      while (!groups.dbReady) await new Promise(resolve => requestAnimationFrame(resolve));
      globalThis.storeReady = Math.round(performance.now());
    });
    watch.observe(document, { subtree: true, childList: true, characterData: true });
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) globalThis.layoutShift += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  page.setDefaultTimeout(90000);
  await page.goto(origin, { waitUntil: "commit" });
  const button = name => page.getByRole("button", { name, exact: true });
  const stamp = () => page.evaluate(() => Math.round(performance.now()));
  await button("Create a wallet").waitFor();
  if (pause) await page.waitForTimeout(pause);
  const beforeClick = workspaceCount(requests);
  await button("Create a wallet").click();
  await button("Just Me").click();
  await page.waitForFunction(() => {
    const next = document.querySelector('#setup-intro[open] [data-choice="personal"][aria-pressed="true"]')
      || document.querySelector('[role="dialog"]:not(.intent-ownership)');
    return next && next.getBoundingClientRect().height > 0 && !next.closest("[hidden]");
  });
  const choice = await stamp(), choiceBytes = bytes();
  const featureRequests = requests.filter(path =>
    /^\/(?:business-|enterprise-|messaging\.|swap[.-]|portfolio-)/.test(path)).length;
  const workspaceRequests = workspaceCount(requests);
  const emblemRequests = requests.filter(path =>
    /\/(?:emblem-3d|homepage-scene|relight)\.js$/.test(path)).length;
  await page.waitForLoadState("domcontentloaded");
  try {
    await page.waitForFunction(() =>
      document.querySelector("#engine-text")?.textContent.includes("ready")
      && document.querySelector('[role="dialog"]:not(.intent-ownership)'));
  } catch (error) {
    // Preserve the failure without emitting paths, credentials, wallet IDs or user-entered text.
    const state = await page.evaluate(() => ({
      engineReady: Number.isFinite(globalThis.engineReady),
      storeReady: Number.isFinite(globalThis.storeReady),
      engineFailed: !!document.querySelector("#engine-text")?.textContent.includes("failed"),
      engines: performance.getEntriesByType("resource")
        .filter(r => r.name.endsWith(".wasm"))
        .map(r => [r.initiatorType, r.responseStatus, r.encodedBodySize, Math.round(r.duration)]),
      early: !!document.querySelector("#setup-intro[open]"),
      retry: !!document.querySelector('[data-key="welcome-retry"]'),
      dialogs: document.querySelectorAll('[role="dialog"]').length,
      failedResources: performance.getEntriesByType("resource").filter(r => r.responseStatus >= 400)
        .map(r => [r.initiatorType, r.responseStatus]),
    }));
    console.error(JSON.stringify({ visit, state, bytes: bytes(), errors: errors.length,
      responses: Object.fromEntries(failures) }));
    throw error;
  }
  assert.ok(await page.evaluate(async () => !!(await import("/app-engine.js")).Z
    && (await import("/app-groups.js")).dbReady));
  const handoff = await stamp();
  await page.waitForFunction(() => Number.isFinite(globalThis.storeReady));
  // This Chromium measurement must exercise reuse, not a missing hint.
  assert.equal(await page.locator('link[rel="preload"][as="fetch"][href="/pkg/zigs_engine_bg.wasm"]').count(), 1);
  const engineRequests = requests.filter(path => path.endsWith("/zigs_engine_bg.wasm")).length;
  assert.equal(engineRequests, 1);
  for (const path of ["/app-hardware-setup.js", "/card-live-host.js", "/api/cards/config"])
    assert.ok(!requests.includes(path), "Unexpected startup request for " + path);
  const facts = await page.evaluate(async () => {
    const { ui } = await import("/app-state.js");
    const timing = performance.getEntriesByType("resource");
    const encoded = pattern => timing.reduce((sum, entry) =>
      pattern.test(new URL(entry.name).pathname) ? sum + entry.encodedBodySize : sum, 0);
    return { selected: ui.createDraft?.ownership, dialogs: document.querySelectorAll(
      '[role="dialog"]:not([hidden])').length,
      engine: globalThis.engineReady, store: globalThis.storeReady,
      paint: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime),
      cls: +globalThis.layoutShift.toFixed(4),
      fontBytes: encoded(/\.woff2?$/), imageBytes: encoded(/\.(png|svg|webp|jpe?g|avif|ico)$/),
      engineBytes: encoded(/zigs_engine_bg\.wasm$/),
      longTasks: globalThis.longTasks.length, maxTaskMs: Math.max(0, ...globalThis.longTasks),
      cacheHits: timing.filter(r => r.transferSize === 0 && r.decodedBodySize > 0).length,
      resources: timing.length };
  });
  assert.equal(facts.selected, "personal");
  assert.equal(facts.dialogs, 1);
  assert.ok(Number.isFinite(facts.paint));
  assert.deepEqual(errors, []);
  const row = { visit, choice, choiceBytes, handoff, bytes: bytes(), ...facts,
    featureRequests, beforeClick, workspaceRequests, engineRequests, emblemRequests, responses: Object.fromEntries(failures) };
  console.log(JSON.stringify(row));
  rows.push(row);
  await page.keyboard.press("Escape");
  await button("Create a wallet").waitFor();
  await page.close();
}

try {
  const first = await lines[Symbol.asyncIterator]().next();
  const { origin } = JSON.parse(first.value);
  assert.match(origin, /^http:\/\/localhost:\d+$/);
  browser = await launchTestBrowser("chromium");
  for (let i = 0; i < runs; i++) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 },
      reducedMotion: "reduce", serviceWorkers: "block" });
    for (const visit of ["cold", "warm"]) await sample(context, origin, visit);
    await context.close();
  }
  for (const visit of ["cold", "warm"]) {
    const data = rows.filter(r => r.visit === visit);
    const summary = { visit, runs, pause, profile };
    for (const field of ["paint", "choice", "choiceBytes", "engine", "store", "handoff", "bytes",
      "cls", "fontBytes", "imageBytes", "engineBytes", "longTasks", "maxTaskMs",
      "resources", "cacheHits", "featureRequests",
      "beforeClick", "workspaceRequests", "engineRequests", "emblemRequests"]) {
      const sorted = data.map(r => r[field]).sort((a, b) => a - b);
      const median = (sorted[Math.floor((runs - 1) / 2)] + sorted[Math.floor(runs / 2)]) / 2;
      summary[field] = { median, p95: sorted[Math.ceil(runs * .95) - 1] };
    }
    console.log(JSON.stringify(summary));
  }
} finally {
  lines.close();
  if (worker.exitCode === null && worker.signalCode === null) {
    const stopped = once(worker, "exit");
    worker.kill("SIGTERM");
    await stopped;
  }
  await browser?.close();
}
