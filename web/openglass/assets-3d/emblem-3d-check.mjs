// Browser checks for the emblems: loading ladder, disposal, render policy and stills.
// Run after `npm ci --prefix web`: node web/openglass/assets-3d/emblem-3d-check.mjs
// Screenshots go to EMBLEM_CHECK_OUTPUT (default /tmp/zigs-emblem-check).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { extname, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { CONTEXT_ATTRIBUTES } from "./gl.js";
import { EMBLEM_BUDGET_BYTES, emblemGzipBytes } from "./build.mjs";

const web = fileURLToPath(new URL("../../", import.meta.url));
const output = resolve(process.env.EMBLEM_CHECK_OUTPUT || "/tmp/zigs-emblem-check");
mkdirSync(output, { recursive: true });

const bundle = await build({
  absWorkingDir: web, entryPoints: ["openglass/assets-3d/check/harness.jsx"],
  outdir: "harness", entryNames: "harness", bundle: true, minify: true, format: "esm",
  target: "es2022", write: false, define: { "process.env.NODE_ENV": '"production"' },
});
const built = Object.fromEntries(bundle.outputFiles.map(file =>
  ["/__emblem__/harness" + extname(file.path), file.contents]));
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".html": "text/html", ".woff2": "font/woff2" };
// The same script and style policy as the wallet document: no inline code or styles.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
  + "font-src 'self'; connect-src 'self'";
const page = theme => `<!doctype html><html lang="en" data-theme="${theme}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Emblem check</title><link rel="stylesheet" href="/design-system.css">
<link rel="stylesheet" href="/__emblem__/harness.css"></head>
<body><div id="app"></div><script type="module" src="/__emblem__/harness.js"></script>
</body></html>`;

const requests = [];
const server = createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  requests.push(url.pathname);
  const send = (body, type) => {
    response.writeHead(200, { "content-type": type, "content-security-policy": CSP });
    response.end(body);
  };
  if (url.pathname === "/") {
    return send(page(url.searchParams.get("theme") === "light" ? "light" : "dark"), TYPES[".html"]);
  }
  if (built[url.pathname]) return send(built[url.pathname], TYPES[extname(url.pathname)]);
  try {
    const file = normalize(web + url.pathname);
    if (!file.startsWith(web)) throw new Error("outside root");
    send(readFileSync(file), TYPES[extname(file)] || "application/octet-stream");
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = "http://127.0.0.1:" + server.address().port;

const browser = await chromium.launch({ headless: true,
  executablePath: process.env.CHROME_EXECUTABLE || undefined,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const checks = [];
const check = (condition, label) => { assert.ok(condition, label); checks.push(label); };

// Headless Chromium renders with a software rasteriser, which the production attribute
// `failIfMajorPerformanceCaveat` correctly refuses. The check records the attributes the
// product asked for and then lets the software context through, so the pipeline can run.
function instrument(mode) {
  const real = HTMLCanvasElement.prototype.getContext;
  window.emblemProbe = { attributes: [], contexts: [], frames: 0 };
  HTMLCanvasElement.prototype.getContext = function (type, attributes) {
    if (type !== "webgl2") return real.call(this, type, attributes);
    if (attributes) window.emblemProbe.attributes.push({ ...attributes });
    if (mode === "none") return null;
    const context = real.call(this, type, { ...attributes, failIfMajorPerformanceCaveat: false });
    if (attributes) window.emblemProbe.contexts.push(context);
    return context;
  };
  const frame = window.requestAnimationFrame;
  window.requestAnimationFrame = callback => {
    window.emblemProbe.frames++;
    return frame.call(window, callback);
  };
}

async function open({ mode = "software", reducedMotion = "no-preference", query = "",
  viewport = { width: 1440, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion });
  await context.addInitScript(instrument, mode);
  const tab = await context.newPage(), errors = [];
  tab.setDefaultTimeout(20000);
  tab.on("pageerror", error => errors.push(error.message));
  tab.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await tab.goto(origin + "/" + query);
  await tab.waitForFunction(() => window.emblemHarness);
  return { context, tab, errors };
}
const state = (tab, kind) => tab.locator(`[data-emblem-kind="${kind}"]`)
  .getAttribute("data-emblem-state");
const live = (tab, kind) => tab.waitForSelector(
  `[data-emblem-kind="${kind}"][data-emblem-state="live"]`);
const canvases = tab => tab.locator("canvas").count();
const liveCount = tab => tab.evaluate(() => globalThis.__zigsEmblemLive || 0);
const frames = tab => tab.evaluate(() => window.emblemProbe.frames);
const pause = (tab, ms) => tab.waitForTimeout(ms);
const chunkRequests = () => requests.filter(path => path.endsWith("/emblem-3d.js")).length;

async function reducedMotion() {
  const before = chunkRequests();
  const { context, tab, errors } = await open({ reducedMotion: "reduce" });
  await tab.evaluate(() => window.emblemHarness.go("welcome"));
  await pause(tab, 2500);
  check(chunkRequests() === before, "Reduced motion never requests emblem-3d.js");
  check(await tab.locator(".zigs-emblem3d > svg").count() === 1, "Reduced motion shows the SVG");
  check(await canvases(tab) === 0, "Reduced motion creates no canvas");
  check(errors.length === 0, "Reduced motion logs no errors: " + errors.join(" | "));
  await context.close();
}

async function lifecycle() {
  const { context, tab, errors } = await open();
  // The harness mounts synchronously. Inspect the still in the same task,
  // before the optional renderer can finish during a browser round trip.
  const first = await tab.evaluate(() => {
    window.emblemHarness.go("welcome");
    const node = document.querySelector('[data-emblem-kind="monolith"]');
    return node.dataset.emblemState === "fallback" && !!node.querySelector(":scope > svg");
  });
  check(first, "The still is in place before any upgrade");
  const box = await tab.locator(".zigs-emblem3d").boundingBox();
  check(box.width === 240 && box.height === 240, "Welcome geometry is reserved at 240 px");
  await live(tab, "monolith");
  check(await canvases(tab) === 1, "One canvas per host after reveal");
  const after = await tab.locator(".zigs-emblem3d").boundingBox();
  check(after.width === box.width && after.y === box.y, "The upgrade causes no layout shift");
  const asked = await tab.evaluate(() => window.emblemProbe.attributes[0]);
  assert.deepEqual(asked, { ...CONTEXT_ATTRIBUTES });
  checks.push("Context is requested with the production attributes");
  const size = await tab.locator("canvas").evaluate(node => [node.width, node.height]);
  check(size[0] <= 512 && size[1] <= 512 && size[0] >= 240, "Backing store is capped: " + size);
  check(await tab.locator(".zigs-emblem3d > svg").count() === 1, "The SVG stays under the canvas");

  // Settle, then idle: no frames may be requested.
  await pause(tab, 2500);
  const idle = await frames(tab);
  await pause(tab, 1500);
  check(await frames(tab) === idle, "No frames requested for 1.5 s after settle");
  await tab.mouse.move(box.x + 200, box.y + 60);
  await pause(tab, 300);
  check(await frames(tab) > idle, "Pointer movement renders on demand");
  await tab.mouse.move(5, 5);
  await pause(tab, 2500);
  const rested = await frames(tab);
  await pause(tab, 1500);
  check(await frames(tab) === rested, "Rendering stops again after the pointer leaves");

  // Context loss returns to the still; one restore brings the canvas back.
  await tab.evaluate(() => {
    window.emblemLoss = window.emblemProbe.contexts.at(-1).getExtension("WEBGL_lose_context");
    window.emblemLoss.loseContext();
  });
  await tab.waitForSelector('[data-emblem-kind="monolith"][data-emblem-state="fallback"]');
  checks.push("Context loss returns to the SVG");
  await tab.evaluate(() => window.emblemLoss.restoreContext());
  await live(tab, "monolith");
  checks.push("One context restore re-renders");

  // Owner re-renders without the host.
  await tab.evaluate(() => {
    window.emblemHost = document.querySelector(".zigs-emblem3d");
    window.emblemHarness.go("none");
  });
  check(await canvases(tab) === 0, "No canvas after navigating away");
  check(await tab.evaluate(() => window.emblemHost.dataset.emblemState) === "disposed",
    "The host records disposal");
  check(await liveCount(tab) === 0, "No live context after navigating away");
  check(errors.length === 0, "Lifecycle logs no errors: " + errors.join(" | "));
  await context.close();
}

async function quorum() {
  const { context, tab, errors } = await open();
  await tab.evaluate(() => window.emblemHarness.go("rule"));
  await live(tab, "quorum");
  const size = await tab.locator("canvas").evaluate(node => [node.width, node.height]);
  check(size[0] <= 320 && size[1] <= 320, "Quorum backing store is capped: " + size);
  check(await tab.locator(".zigs-emblem3d-plate-lit").count() === 2
    && await tab.locator(".zigs-emblem3d > svg polygon").count() === 3,
  "The rule alone shows 2 of 3 plates seated and no ember");
  await pause(tab, 2500);
  const idle = await frames(tab);
  await tab.evaluate(() => {
    window.emblemCanvas = document.querySelector("canvas");
    window.emblemHarness.rule({ devices: 3, required: 2, approved: 1 });
  });
  await pause(tab, 1200);
  check(await frames(tab) > idle, "A data change redraws");
  check(await tab.evaluate(() => window.emblemCanvas === document.querySelector("canvas")),
    "A data change keeps the same canvas");
  check(await tab.locator(".zigs-emblem3d-ember").count() === 1,
    "One approval shows one ember inlay");
  await tab.evaluate(() => window.emblemHarness.rule({ devices: 3, required: 2, approved: 2 }));
  check(await tab.locator(".zigs-emblem3d-ember").count() === 0
    && await tab.locator(".zigs-emblem3d-plate-lit").count() === 2,
  "A complete payment turns the approved plates silver");
  const quiet = await (await pause(tab, 2500), frames(tab));
  await pause(tab, 1500);
  check(await frames(tab) === quiet, "Quorum holds still when its data is unchanged");

  // Interrupt a data transition before the first frame. The old arc must not return.
  const count = await tab.evaluate(async () => {
    window.emblemHarness.rule({ devices: 3, required: 2, approved: 1 });
    window.emblemHarness.rule({ devices: 1, required: 1 });
    await new Promise(requestAnimationFrame);
    const gl = window.emblemProbe.contexts[0], program = gl.getParameter(gl.CURRENT_PROGRAM);
    return gl.getUniform(program, gl.getUniformLocation(program, "uCount"));
  });
  check(count === 1 && await tab.locator(".zigs-emblem3d-plate-lit").count() === 1,
    "A single-device rule replaces the previous arc in the first WebGL frame and the still");

  // A live preference change removes the canvas.
  await tab.emulateMedia({ reducedMotion: "reduce" });
  await tab.waitForFunction(() => document.querySelectorAll("canvas").length === 0);
  check(await state(tab, "quorum") === "fallback" && await liveCount(tab) === 0,
    "A live reduced-motion change disposes the canvas and restores the SVG");
  check(errors.length === 0, "Quorum logs no errors: " + errors.join(" | "));
  await context.close();
}

async function churn() {
  const { context, tab, errors } = await open();
  for (let round = 0; round < 20; round++) {
    const kind = round % 2 ? "quorum" : "monolith";
    await tab.evaluate(kind => {
      window.emblemRaw = window.emblemHarness.raw(kind, { devices: 5, required: 3 });
    }, kind);
    // Half the rounds dispose before the upgrade lands, half after the first frame.
    if (round % 4 < 2) await live(tab, kind);
    await tab.evaluate(() => window.emblemRaw.dispose());
  }
  await pause(tab, 2000);
  check(await liveCount(tab) === 0 && await canvases(tab) === 0,
    "20 mounts and unmounts leave no live context");
  await tab.evaluate(() => {
    window.emblemPair = [1, 2].map(() => window.emblemHarness.raw("monolith"));
  });
  await tab.waitForFunction(() => window.emblemPair.every(item =>
    item.host.dataset.emblemState === "live" || item.host.querySelector("canvas") === null)
    && document.querySelectorAll("canvas").length === 1);
  check(await liveCount(tab) === 1, "A second mount of one kind retires the older context");
  check(errors.length === 0, "Churn logs no errors: " + errors.join(" | "));
  await context.close();
}

async function noWebgl() {
  const { context, tab, errors } = await open({ mode: "none" });
  await tab.evaluate(() => window.emblemHarness.go("welcome"));
  await tab.waitForFunction(() => window.emblemProbe.attributes.length > 0);
  await pause(tab, 300);
  check(await canvases(tab) === 0 && await state(tab, "monolith") === "fallback",
    "A null context leaves the SVG");
  check(errors.length === 0, "A null context logs no errors: " + errors.join(" | "));
  await context.close();
}

async function stills() {
  for (const theme of ["dark", "light"]) for (const width of [1440, 390]) {
    const { context, tab, errors } = await open({ query: `?emblem=still&t=900&theme=${theme}`,
      viewport: { width, height: 900 } });
    for (const [view, kind] of [["welcome", "monolith"], ["rule", "quorum"]]) {
      await tab.evaluate(view => window.emblemHarness.go(view), view);
      await live(tab, kind);
      await pause(tab, 500);
      await tab.locator(".emblem-stage").screenshot({
        path: `${output}/${kind}-${theme}-${width}.png` });
      await tab.locator(".zigs-emblem3d").evaluate(node => {
        node.dataset.emblemState = "fallback";
      });
      await pause(tab, 400);
      await tab.locator(".emblem-stage").screenshot({
        path: `${output}/${kind}-${theme}-${width}-still.png` });
    }
    if (width === 390) {
      const size = await tab.locator("canvas").evaluate(node => node.width);
      check(size <= 192, `Phone backing store is capped at 192 (${theme}): ${size}`);
    }
    await tab.evaluate(() => window.emblemHarness.go("empty"));
    await tab.locator(".emblem-stage").screenshot({
      path: `${output}/empty-${theme}-${width}.png` });
    check(errors.length === 0, `Stills log no errors (${theme} ${width}): ` + errors.join(" | "));
    await context.close();
  }
}

try {
  check(emblemGzipBytes <= EMBLEM_BUDGET_BYTES, `emblem-3d.js is ${emblemGzipBytes} B gzip`);
  for (const run of [reducedMotion, lifecycle, quorum, churn, noWebgl, stills]) await run();
  console.log(checks.map(label => "ok  " + label).join("\n"));
  console.log(`emblem-3d check: ${checks.length} checks passed; screenshots in ${output}`);
} finally {
  await browser.close();
  server.close();
}
