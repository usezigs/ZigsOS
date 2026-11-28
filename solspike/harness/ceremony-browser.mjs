// Fresh local-only browser stores, real Zcash crypto/relay, fixed birthday, no chain/provider I/O.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openBrowserWallet } from "./browser-test.mjs";
import { installAuthenticator } from "./passkey-ui.mjs";

const web = fileURLToPath(new URL("../../web/", import.meta.url));
const types = new Set([".html", ".js", ".css", ".wasm", ".woff2", ".png", ".svg", ".webp"]);
export const ceremonyButton = (p, name) => p.getByRole("button", { name, exact: true });
export const ceremonyOrigin = process.env.ZIGS_CEREMONY_ORIGIN || "http://localhost:8788";
assert.equal(new URL(ceremonyOrigin).hostname, "localhost", "Virtual passkeys need localhost");

export async function bindCeremony(page) {
  await openBrowserWallet(page);
  await page.evaluate(async () => {
    const [engine, groups, seats, dkg, keys, app] = await Promise.all([
      import("/app-engine.js"), import("/app-groups.js"), import("/app-seats.js"),
      import("/app-dkg.js"), import("/app-keystore.js"), import("/app-state.js"),
    ]);
    globalThis.__ceremony = { engine, groups, seats, dkg, keys, app };
  });
}

export async function ceremonyPage(browser, errors, unsupported = false) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 },
    colorScheme: "dark", reducedMotion: "reduce" });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ceremonyOrigin) return route.abort();
    const file = resolve(web, url.pathname === "/" ? "index.html" : "." + url.pathname);
    if (!file.startsWith(web) || !existsSync(file) || !types.has(extname(file))) {
      return route.fulfill({ status: 503, body: "No chain/provider service in this test." });
    }
    return route.continue();
  });
  if (unsupported) await context.addInitScript(() => {
    Object.defineProperty(window, "PublicKeyCredential", { value: undefined });
  });
  const page = await context.newPage(); page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message.replace(/https?:\/\/\S+/g, "[service URL]")));
  page.on("websocket", (socket) => {
    const url = new URL(socket.url());
    if (url.host !== new URL(ceremonyOrigin).host || url.pathname !== "/ws") {
      errors.push("A ceremony attempted a non-local relay socket");
    }
  });
  await page.goto(ceremonyOrigin); await bindCeremony(page);
  await page.waitForFunction(() => globalThis.__ceremony.engine.Z
    && globalThis.__ceremony.groups.dbReady);
  await fixedBirthday(page);
  return { context, page };
}

export async function fixedBirthday(page) {
  await page.evaluate(async () => {
    const engine = await import("/app-engine.js");
    engine.setZ({ ...engine.Z, latestHeight: async () => 4500000 });
  });
}

export async function protectCeremonyPage(page) {
  await ceremonyButton(page, "Create a wallet").click();
  await ceremonyButton(page, "Just Me").click();
  await ceremonyNext(page, "Use this arrangement");
  await protectPreparedBrowser(page);
}
const preparationProtection = (page) => ceremonyButton(page, "Protect this device")
  .or(ceremonyButton(page, "Protect this browser"));
async function protectPreparedBrowser(page) {
  await installAuthenticator(page);
  await preparationProtection(page).click();
  await page.waitForFunction(() => globalThis.__ceremony.keys.passkeyProtected());
}

export async function ceremonyNext(page, name) {
  await page.waitForTimeout(430);
  await page.getByRole("dialog").getByRole("button", { name, exact: true }).click();
}

async function setRule(page, n) {
  const preset = page.locator('[data-key="rule-' + n + '-2"]');
  await preset.click();
  await preset.and(page.locator(":checked")).waitFor();
  if (await page.locator(".intent-rule-configuration").count()) {
    await page.locator('[data-rule-preview="' + n + ':2"]').waitFor();
  }
}

async function protectCeremonyWallet(page, protectedBrowser, next) {
  if (protectedBrowser) {
    await protectPreparedBrowser(page);
    await ceremonyNext(page, next);
  } else {
    await ceremonyButton(page, "Skip for now").click();
    await ceremonyButton(page, "Continue without protection").click();
  }
}

async function selectCeremonyParticipants(page, n, protectionFirst) {
  if (protectionFirst) await page.locator("#shared-wallet-name").fill("Disposable QA wallet");
  await page.locator("#people-count").selectOption(String(n));
  await ceremonyNext(page, "Choose approval rule");
}

async function nameCeremonyWallet(page, { shared, protectionFirst, protectedBrowser, network }) {
  if (!shared && protectionFirst) await page.locator("#g-name").fill("Disposable QA wallet");
  await page.locator("#my-name").fill("QA device 1");
  // Keep these local ceremonies on their assigned test network without changing the public UI.
  await page.evaluate(async (net) => { (await import("/app-state.js")).ui.net = net; }, network);
  if (protectionFirst) await ceremonyNext(page, "Review wallet");
  else {
    await protectCeremonyWallet(page, protectedBrowser, "Continue to review");
    await page.locator("#g-name").fill("Disposable QA wallet");
  }
}

async function openCeremonyArrangement(page, shared) {
  const ownership = shared ? "My Team" : "Just Me";
  await ceremonyButton(page, "Create a wallet").click();
  await ceremonyButton(page, ownership).click();
  const protection = preparationProtection(page);
  const arrangement = ceremonyButton(page,
    shared ? "Choose approval rule" : "Use this arrangement");
  await protection.or(arrangement).first().waitFor();
  return protection.isVisible();
}

async function chooseCeremonyRule(page, n) {
  await setRule(page, n);
  if (n === 2) await page.locator("#g-margin-ack").check();
  await ceremonyNext(page, "Use this arrangement");
}

export async function createCeremonyWallet(page, n, protectedBrowser = false,
  { network = "testnet", shared = false } = {}) {
  const protectionFirst = await openCeremonyArrangement(page, shared);
  if (protectionFirst) {
    await protectCeremonyWallet(page, protectedBrowser, "Continue to approval rule");
  }
  if (shared) await selectCeremonyParticipants(page, n, protectionFirst);
  await chooseCeremonyRule(page, n);
  await nameCeremonyWallet(page, { shared, protectionFirst, protectedBrowser, network });
  assert.equal(await page.locator("#g-sol").count(), 0);
  await ceremonyNext(page, "Start wallet setup");
  await page.getByRole("heading", { name: shared ? "Invite the other participants" :
    "Connect your second device", exact: true }).waitFor();
}

export async function continueCeremonyReveal(page, following) {
  const reveal = ceremonyButton(page, "Continue to backup options");
  await reveal.or(following).first().waitFor({ timeout: 90000 });
  if (!await reveal.count()) return false;
  assert.ok(await reveal.isEnabled(), "wallet artwork never blocks the backup action");
  await reveal.click();
  await following.first().waitFor({ timeout: 60000 });
  return true;
}

export async function readyCeremonyOverview(page) {
  await page.bringToFront();
  const overview = ceremonyButton(page, "Open Overview")
    .or(ceremonyButton(page, "Continue with Zcash"));
  await continueCeremonyReveal(page, overview);
  await overview.click({ timeout: 60000 });
  await page.locator(".overview-hero").waitFor({ timeout: 60000 });
}

export async function safeCeremonyCapture(page, path) {
  await page.screenshot({ path, fullPage: true, maskColor: "#343b45",
    mask: [page.locator(
      ".safety,.safety-quick,.tutorial-safety-number,.qr,.secret-link,.setup-destination-value," +
      "#bk-pass,#bk-again,#bc-pass,#rs-pass,"
      + "input[type=password],input[type=file]")] });
}
