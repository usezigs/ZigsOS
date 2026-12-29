// Real unfunded Testnet/Mainnet formation in fresh browser stores. No chain services or payments.
// Requires the local Worker relay (npm run build, then wrangler dev on port 8788).
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser, openBrowserWallet } from "../../solspike/harness/browser-test.mjs";
import { continueCeremonyAsset, waitForCeremonyResult, readyCeremonyOverview } from "../../solspike/harness/ceremony-browser.mjs";
import { installAuthenticator } from "../../solspike/harness/passkey-ui.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const web = resolve(root, "web");
const origin = new URL(process.env.ZIGS_SINGLE_BROWSER_ORIGIN || "http://localhost:8788").origin;
assert.equal(new URL(origin).hostname, "localhost",
  "Use http://localhost:<port> for this local relay check; the passkey flow cannot use a numeric IP address");
const out = browserOutput("formation", process.env.OPENGLASS_SINGLE_BROWSER_OUTPUT);
const browser = await launchTestBrowser();
const checks = [], errors = [];
const check = (value, label) => { assert.ok(value, label); checks.push(label); };
const button = (page, name) => page.getByRole("button", { name, exact: true });
const demoLabel = "Trying Zigs alone? Play the other devices in this browser";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".wasm": "application/wasm", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml",
  ".webp": "image/webp" };

async function bindModules(page) {
  await openBrowserWallet(page);
  await page.evaluate(async () => {
    const [engine, groups, seats, dkg, keys, app] = await Promise.all([
      import("/app-engine.js"), import("/app-groups.js"), import("/app-seats.js"),
      import("/app-dkg.js"), import("/app-keystore.js"), import("/app-state.js"),
    ]);
    globalThis.__solo = { engine, groups, seats, dkg, keys, app };
  });
}

// Exercise the real private key setup with local JS/WASM and no provider access.
// A single temporary outage must recover without switching to public Solana.
async function fresh(privateSetup = false) {
  let checksRemaining = 1;
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 },
    colorScheme: "dark", reducedMotion: "reduce" });
  // Permit only local build assets. HTTP chain/provider proxies never reach the Worker.
  // Only the same-origin WebSocket relay handles this run's newly generated wallet IDs.
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (privateSetup && url.pathname === "/sol/worker-mainnet.js"
      && route.request().method() === "HEAD") {
      return route.fulfill({ status: checksRemaining-- > 0 ? 503 : 200, body: "" });
    }
    if (privateSetup && ["/sol/config.json", "/sol/config-mainnet.json"].includes(url.pathname)) {
      return route.fulfill({ json: { rpcUrl: origin + "/blocked-rpc" } });
    }
    const file = resolve(web, url.pathname === "/" ? "index.html" : "." + decodeURIComponent(url.pathname));
    if (!file.startsWith(web + "/") || !existsSync(file) || !types[extname(file)])
      return route.fulfill({ status: 503, body: "No chain or provider service in this test." });
    if (privateSetup && file.startsWith(resolve(web, "sol") + "/")
      && [".js", ".wasm"].includes(extname(file))) {
      return route.fulfill({ path: file, contentType: types[extname(file)] });
    }
    return continueCeremonyAsset(route);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("websocket", socket => {
    socket.on("framereceived", ({ payload }) => {
      const reply = JSON.parse(payload);
      if (reply.type === "reply" && reply.code === "conflict")
        errors.push("Wallet setup sent competing writes to the relay");
    });
    const url = new URL(socket.url());
    check(url.host === new URL(origin).host && url.pathname === "/ws",
      "Wallet ceremony uses only the local relay socket");
  });
  await page.goto(origin);
  await bindModules(page);
  await page.waitForFunction(() => !!globalThis.__solo.engine.Z && globalThis.__solo.groups.dbReady);
  await page.evaluate(async () => {
    const engine = await import("/app-engine.js");
    // A fixed birthday replaces the only chain fact formation needs. Cryptography stays real.
    engine.setZ({ ...engine.Z, latestHeight: async () => 4500000 });
  });
  return { context, page };
}

async function next(page, name) {
  // Retain the wallet's existing accidental double-tap guard between plan steps.
  await page.waitForTimeout(430);
  await page.getByRole("dialog").getByRole("button", { name, exact: true }).click();
}

async function formWallet(network, n, protectedBrowser, threshold = 2) {
  const privateSetup = n === 1 && network === "mainnet";
  const { context, page } = await fresh(privateSetup);
  const label = `${network} ${threshold}-of-${n}`;
  try {
    await button(page, "Create a wallet").click();
    await button(page, "Just Me").click();
    const arrangement = page.locator(`[data-key="rule-${n}-${threshold}"]`);
    await arrangement.check();
    await arrangement.and(page.locator(":checked")).waitFor();
    if (threshold === 1) {
      const warning = page.locator("#margin-text").filter({ hasText: /can spend all wallet funds/ });
      await warning.waitFor();
      check(await warning.isVisible(), `${label}: the threshold warning is visible`);
      check(!await page.locator("#g-margin-ack").isVisible(), `${label}: the warning needs no checkbox`);
    } else if (n === threshold) await page.locator("#g-margin-ack").check();
    await next(page, "Use this arrangement");
    await page.locator("#my-name").fill("Demo device 1");
    await page.evaluate(async (net) => { (await import("/app-state.js")).ui.net = net; }, network);
    if (protectedBrowser) {
      await installAuthenticator(page);
      await button(page, "Protect this device").click();
      await page.waitForFunction(() => globalThis.__solo.keys.passkeyProtected());
      await next(page, "Continue to review");
    } else {
      await button(page, "Skip for now").click();
      await button(page, "Continue without protection").click();
    }
    await page.locator("#g-name").fill("Single-browser " + network + " review");
    // The review derives the chain selection from the network and availability probe.
    assert.equal(await page.locator("#g-sol").count(), 0);
    if (privateSetup && network === "mainnet") {
      await button(page, "Try again").click();
      await page.getByText("Zcash · Private Solana").waitFor();
    }
    await next(page, "Start wallet setup");
    if (n > 1) {
      const demo = page.locator("details.testing");
      await demo.getByText(demoLabel, { exact: true }).waitFor();
      check(await demo.locator("summary").isVisible(), `${label}: solo-browser option remains visible`);
      if (network === "mainnet") {
        await demo.locator("summary").click();
        check((await demo.innerText()).includes("real mainnet payments by itself")
          && !(await demo.innerText()).includes("For a demo or a review only"),
        `${label}: mainnet explains that local shares can authorize real payments`);
        check(await button(page, "Play device 2").isDisabled(),
          `${label}: passkey/skip alone does not acknowledge mainnet local devices`);
        await button(page, "Review single-browser mainnet setup").click();
        await button(page, "Keep devices separate").click();
        check(await button(page, "Play device 2").isDisabled(), `${label}: cancellation keeps gate`);
        await button(page, "Review single-browser mainnet setup").click();
        await button(page, "Allow multiple shares in this browser").click();
      }

      // Check the actual disclosure/controls across both palettes and the narrowest layout.
      for (const theme of ["dark", "light"]) for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: width === 320 ? 844 : 1000 });
        await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
        if (!await demo.getAttribute("open").then(value => value !== null))
          await demo.locator("summary").click();
        const play = button(page, "Play device 2");
        await play.and(page.locator(":enabled")).waitFor({ state: "visible" });
        check(await play.isVisible() && await play.isEnabled(),
          `${label} ${theme} ${width}: Play device 2 is usable`);
        check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          `${label} ${theme} ${width}: no horizontal overflow`);
      }
      await page.screenshot({ path: resolve(out, `${network}-solo-2-of-${n}.png`), fullPage: true,
        mask: [page.locator(".qr,.secret-link,.safety,.safety-quick")] });
      // Keyboard activation exercises the native handlers under the glass/hover bridge.
      for (let seat = 2; seat <= n; seat++) {
        await button(page, "Play device " + seat).focus();
        await page.keyboard.press("Enter");
        await page.waitForFunction(expected => globalThis.__solo.seats.localSeats().includes(expected), seat);
        check(true, `${label}: keyboard joins device ${seat} in the same tab`);
      }
    }
    await page.waitForFunction(() => {
      const { app: { state }, seats: { localSeats, keysAgree }, dkg: { seatCheck } } = globalThis.__solo;
      return !!state.wallet && keysAgree() && localSeats().length === state.g.n
        && localSeats().every(seat => seatCheck(seat) === true);
    }, null, { timeout: 90000 });
    await page.waitForFunction((expectSolana) => {
      const { g } = globalThis.__solo.app.state;
      return (expectSolana ? g?.solana === true : !g?.solana) && !!g.room;
    }, network === "testnet" || privateSetup);
    check(!errors.length, `${label}: both setup and messaging saved without a version conflict`);
    const facts = await page.evaluate(async () => {
      const { state } = await import("/app-state.js");
      const { localSeats } = await import("/app-seats.js");
      return { network: state.g.network, n: state.g.n, t: state.g.t,
        seats: localSeats(), address: state.wallet.address?.startsWith(
          state.g.network === "mainnet" ? "u1" : "utest1") };
    });
    check(facts.network === network && facts.n === n && facts.t === threshold && facts.address,
      `${label}: real engine forms and verifies an unfunded wallet on the selected network`);
    check(facts.seats.length === n && context.pages().length === 1,
      `${label}: every device stays in one browser tab`);
    check(await page.locator(".safety").count() === 0,
      `${label}: no impossible cross-device code comparison blocks solo setup`);
    if (privateSetup) {
      await page.waitForFunction(async () => {
        const { guidedState } = await import("/app-guided-setup.js");
        const { solMode } = await import("/app-sol.js");
        return solMode() === "private" && guidedState().complete;
      }, null, { timeout: 30000 });
      check(!await button(page, "Continue with Zcash").isVisible(),
        "Private Solana completes automatically after a temporary service failure");
    }
    const { backup } = await waitForCeremonyResult(page);
    if (await backup.isVisible()) check(await backup.getByRole("heading", {
      name: "Backup & recovery" }).isVisible(), `${label}: recovery precedes the wallet reveal`);
    if (n > 1) {
      // Zcash can be ready while optional Solana setup still shows the device list.
      const warning = backup.or(page.locator(".setup-wallet-status"))
        .getByText(`This browser holds ${n} of ${n} signing shares`);
      await warning.waitFor();
      check(await warning.isVisible(),
        `${label}: setup identifies shares held together in this browser`);
    }
    await readyCeremonyOverview(page);
    check(await page.locator(".overview-hero").isVisible(),
      `${label}: solo setup reaches the normal wallet Overview`);
    if (network === "mainnet" && n > 1) check(await page.locator('[data-local-devices-warning="threshold"]')
      .isVisible(), `${label}: a persistent warning identifies the held approval threshold`);

    // No proposal is made. Exercise the actual approval renderer against the verified local
    // seats, then test recovery of those same seats from the browser's saved store on reload.
    await page.evaluate(async () => {
      const { nextAction } = await import("/app-drawer.js");
      const { el } = await import("/app-dom.js");
      const section = el("section", { id: "solo-approval-check" });
      section.append(...nextAction({ id: "synthetic-unsubmitted-review", status: "collecting" },
        { sighash: "synthetic-unsubmitted-review" }, { match: true, rows: [], extra: [] }));
      // Background wallet updates can redraw #app while the fixture is inspected.
      document.body.append(section);
      globalThis.zigsGlass.flush();
    });
    for (let seat = 1; seat <= n; seat++) check(
      await button(page, n === 1 ? "Approve payment" : "Approve as device " + seat).isVisible()
        && await button(page, n === 1 ? "Approve payment" : "Approve as device " + seat).isEnabled(),
      `${label}: separate approval for local device ${seat} remains available`);
    await page.reload();
    await bindModules(page);
    if (protectedBrowser) await button(page, "Unlock").click();
    await page.waitForFunction(expected => {
      const { seats: { localSeats }, dkg: { seatCheck } } = globalThis.__solo;
      return localSeats().length === expected && localSeats().every(seat => seatCheck(seat) === true);
    }, n, { timeout: 30000 });
    check(true, `${label}: all local devices survive reload${protectedBrowser ? " and passkey unlock" : ""}`);
    if (network === "mainnet" && n > 1) check(await page.locator('[data-local-devices-warning="threshold"]')
      .isVisible(), `${label}: warning survives reload and unlock`);
  } catch (error) {
    const facts = await page.evaluate(async () => {
      const { state, ui, banner } = await import("/app-state.js");
      return { network: state.g?.network, walletSelected: !!state.g, pending: state.pending,
        seats: Object.keys(state.seats), createError: ui.createError,
        banner: banner?.text, headings: [...document.querySelectorAll("h1,h2")].map(n => n.textContent),
        demo: !!document.querySelector("details.testing") };
    });
    console.error(JSON.stringify(facts));
    await page.screenshot({ path: resolve(out, `${network}-failure-${threshold}-of-${n}.png`), fullPage: true,
      mask: [page.locator(".qr,.secret-link,.safety,.safety-quick")] });
    throw error;
  } finally {
    await context.unrouteAll({ behavior: "ignoreErrors" });
    await context.close();
  }
}

try {
  await formWallet("mainnet", 1, false, 1);
  for (const network of ["testnet", "mainnet"]) {
    await formWallet(network, 2, false);
    await formWallet(network, 3, true);
  }
  assert.deepEqual(errors, [], "No browser runtime errors");
  console.log(`Single-browser Testnet and Mainnet: ${checks.length} checks passed`);
} catch (error) {
  errors.push(error.message);
  throw error;
} finally {
  writeFileSync(resolve(out, "report.json"), JSON.stringify({ checks, errors,
    scope: "Fresh stores; real unfunded Zcash Testnet/Mainnet formation; local relay only; no funding, proposal, approval or broadcast." }, null, 2));
  await browser.close();
}
