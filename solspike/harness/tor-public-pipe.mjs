// Opt-in feasibility probe. Only random test bytes visit the public service.
// Each phone profile loads its page from memory and creates an independent Tor client.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { launchTestBrowser } from "./browser-test.mjs";
import { validGateway } from "../../web/tor-transport.js";

const web = createRequire(new URL("../../web/package.json", import.meta.url));
const gateway = process.env.ZIGS_TOR_TEST_GATEWAY;
const fileMode = process.argv.includes("--files");
if (!fileMode && !validGateway(gateway)) throw new Error("Supply a verified test gateway pin");
const shell = "https://wallet.example.invalid";
const relay = "https://ppng.io/";
const root = new URL("../../web/", import.meta.url);
const allowed = new Set(["/file-setup-pipe.js","/openglass-dist/file-pipe.html",
  "/openglass-dist/file-pipe.js"]);
const browsers = [];
let stage = "mobile browser startup";
const native = [];
async function phone(useWebKit = false) {
  const browser = useWebKit ? await web("playwright").webkit.launch() : await launchTestBrowser();
  browsers.push(browser);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 },
    isMobile: true, hasTouch: true });
  if (fileMode) return offlinePhone(ctx);
  await ctx.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.href === shell + "/") return route.fulfill({ contentType:"text/html",
      body:'<!doctype html><html><body></body></html>' });
    if (url.origin === shell && allowed.has(url.pathname)) {
      return route.fulfill({ contentType:url.pathname.endsWith(".js")
        ? "text/javascript" : "text/html", body:await readFile(new URL("." + url.pathname,root)) });
    }
    native.push(true); return route.abort();
  });
  const page = await ctx.newPage();
  page.on("websocket", () => native.push(true));
  await page.goto(shell);
  return { page };
}

async function offlinePhone(ctx) {
  await ctx.route("**/*", route => {
    if (route.request().url() !== shell + "/") { native.push(true); return route.abort(); }
    return route.fulfill({ contentType: "text/html",
      headers: { "content-security-policy": "default-src 'none'; connect-src 'none'" },
      body: '<a download="encrypted-test.bin">Export test packet</a><input type="file">' });
  });
  const page = await ctx.newPage();
  await page.goto(shell);
  await ctx.setOffline(true);
  return { page };
}

async function fileExchange(sender, receiver, packet) {
  const link = sender.page.locator("a");
  await link.evaluate((a, bytes) => {
    URL.revokeObjectURL(a.href);
    a.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
  }, packet);
  const [download] = await Promise.all([sender.page.waitForEvent("download"), link.click()]);
  const input = receiver.page.locator('input[type="file"]');
  await input.setInputFiles(await download.path());
  return input.evaluate(async el => Array.from(new Uint8Array(await el.files[0].arrayBuffer())));
}

async function pipeExchange(sender, receiver, packet) {
  const path = randomBytes(32).toString("hex");
  const carry = (phone,action,body) => phone.page.evaluate(async request => {
    const { transferViaTor } = await import("/file-setup-pipe.js");
    return transferViaTor(request,new AbortController().signal);
  },{ action,path,gateway,packet:body });
  const [received] = await Promise.all([carry(receiver,"receive"),
    carry(sender,"send",Buffer.from(packet).toString("base64"))]);
  return [...Buffer.from(received,"base64")];
}

// The random shared key stands in for a private pairing channel. Each sender gets a fresh
// nonce. This probe does not implement production device enrollment or a ceremony protocol.
async function send(sender, receiver, secret, phase) {
  const { packet, digest } = await sender.page.evaluate(async ({ secret, phase }) => {
    const key = await crypto.subtle.importKey("raw", new Uint8Array(secret), "AES-GCM",
      false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const challenge = crypto.getRandomValues(new Uint8Array(32768));
    const digest = await crypto.subtle.digest("SHA-256", challenge);
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv,
      additionalData: new TextEncoder().encode(phase) }, key, challenge);
    return { packet: [...iv, ...new Uint8Array(cipher)], digest: [...new Uint8Array(digest)] };
  }, { secret, phase });
  const exchange = fileMode ? fileExchange : pipeExchange;
  const received = await exchange(sender, receiver, packet);
  const verified = await receiver.page.evaluate(async ({ secret, phase, received, digest }) => {
    const key = await crypto.subtle.importKey("raw", new Uint8Array(secret), "AES-GCM",
      false, ["decrypt"]);
    const bytes = Uint8Array.from(received);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12),
      additionalData: new TextEncoder().encode(phase) }, key, bytes.subarray(12));
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", plain));
    if (!digest.every((v, i) => hash[i] === v)) return false;
    bytes[bytes.length - 1] ^= 1;
    try {
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12),
        additionalData: new TextEncoder().encode(phase) }, key, bytes.subarray(12));
      return false;
    } catch (error) { return error.name === "OperationError"; }
  }, { secret, phase, received, digest });
  assert.ok(verified);
}

async function run() {
  const [a, b] = await Promise.all([phone(), phone(fileMode)]);
  const secret = [...randomBytes(32)];
  stage = "authenticated request";
  await send(a, b, secret, "synthetic request");
  stage = "authenticated acknowledgment";
  await send(b, a, secret, "synthetic acknowledgment");
  assert.equal(native.length, 0);
  console.log(fileMode ? "Authenticated offline exports and imports passed in both directions"
    : "Authenticated two-way exchange passed through " + new URL(relay).host);
}
let deadline;
try {
  await Promise.race([run(), new Promise((_, reject) => {
    deadline = setTimeout(() => reject(new Error("Test deadline")), 270000);
  })]);
} catch {
  // A provider error can include the gateway or the single-use transfer path.
  console.error("Public relay probe failed during " + stage);
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  await Promise.all(browsers.map(b => b.close()));
}
