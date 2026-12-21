// Closed-wallet startup, isolated transport and explicit return to normal networking.
import assert from "node:assert/strict";
import { torWorkerFixture } from "./tor-worker-fixture.mjs";
import { launchTestBrowser } from "./browser-test.mjs";
import { validGateway } from "../../web/tor-transport.js";

const live = process.env.ZIGS_TOR_LIVE === "1";
const pin = live ? process.env.ZIGS_TOR_TEST_GATEWAY : "192.0.2.1:443:uEi" + "A".repeat(44);
assert.ok(validGateway(pin), "A valid pinned test gateway is required");
const paths = [], diagnostics = [];
const worker = await torWorkerFixture(pin, paths);
const origin = (await worker.ready).origin;
assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/);
const browser = await launchTestBrowser();
// Miniflare generates a self-signed certificate for this disposable local origin.
const localProfile = () => browser.newContext({ ignoreHTTPSErrors: true });
try {
  const context = await localProfile();
  const p = await context.newPage();
  const foreign = [], sockets = [];
  p.on("websocket", () => sockets.push(true));
  p.on("request", (req) => {
    if (new URL(req.url()).origin === origin) paths.push(new URL(req.url()).pathname);
    else if (/^https?:/.test(req.url())) foreign.push(true);
  });
  const b = (name) => p.getByRole("button", { name, exact: true });
  p.on("console", (msg) => {
    if (/content security policy|violates.*directive/i.test(msg.text())) diagnostics.push("CSP");
  });
  p.on("pageerror", () => diagnostics.push("runtime"));
  await p.setViewportSize({ width: 320, height: 568 });
  await p.goto(origin + "/#request/synthetic");
  await p.waitForFunction(() => document.title === "Fixture wallet started");
  assert.equal(await p.locator(".connection-picker").count(),0);
  assert.ok(!paths.includes("/tor-check.html"));
  paths.length = 0;
  const invite = "#"+"ab".repeat(10)+"."+"a".repeat(43)+"!file1."+"b".repeat(64);
  // Verify the private handoff separately from the offline installer's asset downloads.
  await p.route("**/openglass-dist/file-setup.html*", route =>
    route.fulfill({ contentType: "text/html", body: "<title>Private setup</title>" }));
  await p.goto(origin + "/" + invite);
  await p.waitForURL(url => url.pathname.includes("file-setup") && url.hash === invite);
  assert.ok(!paths.includes("/shim.js") && !paths.includes("/app.js"));
  await p.goto(origin + "/?reader#tor-check");
  await p.getByText(/Only this reader uses the test route/).waitFor();
  await b("Connect and check").click();
  const frame = p.frameLocator('iframe[sandbox="allow-scripts"]');
  await frame.locator("script[src*=tor-check]").waitFor({ state: "attached" });
  assert.ok(await frame.locator("body").evaluate(() => {
    try { localStorage.getItem("probe"); return false; }
    catch { return globalThis.origin === "null"; }
  }));
  assert.equal(foreign.length + sockets.length, 0);
  if (live) {
    await p.getByRole("heading", { name: /Tor (read-only session|check stopped)/ })
      .waitFor({ timeout: 130000 });
    const success = await p.getByRole("heading", { name: "Tor read-only session" }).count();
    console.log("Live route:", success ? "both devnet reads verified" : "stopped",
      "local diagnostic categories:", [...new Set(diagnostics)].join(",") || "none");
    assert.equal(success, 1, "Both fixed devnet reads must succeed");
    const fits = await p.locator(".connection-picker").evaluate((el) =>
      el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1);
    assert.ok(fits, "The read result fits the narrow phone viewport");
    await p.getByRole("button", { name: "Read through Tor" }).click();
    await p.getByRole("heading", { name: "Tor read-only session" })
      .waitFor({ timeout: 100000 });
    await context.setOffline(true);
    await p.getByRole("heading", { name: "Tor check stopped" }).waitFor();
    assert.equal(await p.locator("iframe").count(), 0);
    await context.setOffline(false);
    assert.ok(!paths.includes("/app.js") && !paths.includes("/shim.js"));
    assert.equal(foreign.length + sockets.length, 0);
    console.log("Live route: repeat read and offline shutdown verified");
  } else {
    await b("Cancel check").click();
    assert.equal(await p.locator("iframe").count(), 0);
    await p.goto(origin + "/?retry#tor-check"); await b("Connect and check").click();
    await p.keyboard.press("Escape"); await b("Return to standard wallet").waitFor();
    const walletPath = /^(\/api\/|\/ws$|\/lwd\/|\/sol\/|\/shim\.js$|\/app\.js$)/;
    assert.deepEqual([...new Set(paths.filter(path => walletPath.test(path)))], []);
    await b("Return to standard wallet").click();
    await p.waitForFunction(() => document.title === "Fixture wallet started");
    assert.ok(paths.includes("/app.js"));
  }

  // These two browser profiles exercise the private fixture's real Durable Object and
  // WebSockets over loopback. Public Tor exits cannot reach that service.
  const profile = async () => {
    const context = await localProfile();
    const page = await context.newPage();
    await page.goto(origin + "/");
    return { context, page };
  };
  const pulse = (page, method = "GET", after) => page.evaluate(async ({ method, after }) => {
    const headers = { "x-zigs-tor-probe": "1" };
    if (after) headers["x-zigs-after-pulse"] = after;
    const res = await fetch("/api/tor-devnet/relay", { method, headers });
    if (!res.ok) throw new Error("Relay returned " + res.status);
    return (await res.json()).pulse;
  }, { method, after });
  const a = await profile(), bPeer = await profile();
  assert.equal(await pulse(a.page), "empty");
  const [received, first] = await Promise.all([
    pulse(a.page, "GET", "empty"), pulse(bPeer.page, "POST"),
  ]);
  assert.match(first, /^[0-9a-f]{32}$/);
  assert.equal(received, first);
  await a.context.close();
  const second = await pulse(bPeer.page, "POST");
  const resumed = await profile();
  assert.notEqual(second, first);
  assert.equal(await pulse(resumed.page), second);
  const bad = await bPeer.page.evaluate(async () => {
    const res = await fetch("/api/tor-devnet/relay", { method: "POST", body: "custom data",
      headers: { "x-zigs-tor-probe": "1" } });
    return res.status;
  });
  assert.equal(bad, 400);
  console.log("Local relay: two profiles received and recovered synthetic pulses");
} finally { await browser.close(); await worker.dispose(); }
