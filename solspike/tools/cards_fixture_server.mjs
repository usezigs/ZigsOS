// Loopback-only Cards workbench. It never boots the wallet engine or exposes API routes.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const pilot = process.argv.includes("--pilot");
const pagePath = pilot ? "/__cards_pilot__" : "/__cards_fixture__";
const entryPath = pilot ? "/__cards_pilot_entry__.mjs" : "/__cards_harness__.mjs";
const web = fileURLToPath(new URL("../../web", import.meta.url));
const harness = new Map([
  [entryPath, new URL(pilot ? "../harness/cards-pilot-entry.mjs" : "../harness/cards-fixture.mjs",
    import.meta.url)],
  ["/__cards_controller__.mjs", new URL("../harness/cards-fixture-controller.mjs",
    import.meta.url)],
]);
const html = readFileSync(resolve(web, "index.html"), "utf8")
  .replace("<title>Zigs</title>", "<title>Cards preview · Zigs</title>")
  .replace(/<link rel="(?:modulepreload|preload)" href="\/pkg[^>]*>/g, "")
  .replace('<script type="module" src="/homepage-motion.js"></script>', "")
  .replace('<div id="openglass-root">',
    '<link rel="stylesheet" href="/cards-preview.css"><div id="openglass-root">');
const mime = new Map(Object.entries({
  ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".webp": "image/webp", ".woff2": "font/woff2",
}));
const cache = "no-store";
const security = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
  + "img-src 'self' data:; font-src 'self'; connect-src 'none'; form-action 'none'; base-uri " +
    "'none'; frame-ancestors 'none'";

function serveBundle(response) {
  const bundle = readFileSync(resolve(web, "openglass-dist/app.js"), "utf8");
  const entry = "/network-privacy-demo-entry.js";
  if (!bundle.includes(entry)) throw new Error(
    "Build the wallet shell before opening the Cards fixture.");
  response.writeHead(200, { "Content-Type": "text/javascript" }).end(bundle.replaceAll(entry,
    entryPath));
}

function serveReadyGroups(response) {
  const source = readFileSync(resolve(web, "app-groups.js"), "utf8");
  const pending = "dbReady = false;";
  if (source.split(pending).length !==
    2) throw new Error("The local Cards shell needs a readiness fixture.");
  response.writeHead(200, { "Content-Type": "text/javascript" }).end(source.replace(pending,
    "dbReady = true;"));
}

function serveStatic(response, path) {
  const file = resolve(web, "." + decodeURIComponent(path));
  const type = mime.get(extname(file));
  if (!file.startsWith(web + sep) || !type) throw new Error("Unsupported preview asset.");
  const asset = readFileSync(file);
  response.writeHead(200, { "Content-Type": type }).end(asset);
}

const server = createServer((request, response) => {
  response.setHeader("Cache-Control", cache);
  response.setHeader("Content-Security-Policy", security);
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end();
    return;
  }
  try {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path === pagePath) {
      response.writeHead(200, { "Content-Type": "text/html" }).end(html);
    } else if (path === "/openglass-dist/app.js") {
      serveBundle(response);
    } else if (pilot && path === "/app-groups.js") {
      // Establish the empty synthetic wallet shell without opening the wallet database.
      serveReadyGroups(response);
    } else if (harness.has(path)) {
      const module = readFileSync(harness.get(path));
      response.writeHead(200, { "Content-Type": "text/javascript" }).end(module);
    } else {
      serveStatic(response, path);
    }
  } catch {
    response.writeHead(404).end("Not found");
  }
});

server.listen(Number(process.env.ZIGS_CARDS_PORT || 18877), "127.0.0.1", () => {
  console.log("Cards preview: http://127.0.0.1:" + server.address().port + pagePath);
});
