// The actual Worker serves its startup document, relay shim and CSP via local workerd.
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
const cf = createRequire(new URL("../../cf/package.json", import.meta.url));
const web = createRequire(new URL("../../web/package.json", import.meta.url));
const { Miniflare, convertV4MiniflareOptions, Log, LogLevel } = cf("miniflare");
const { build } = web("esbuild");
const root = resolve("web");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".woff2": "font/woff2", ".wasm": "application/wasm" };

function fixtureBindings(pin, wallet, mainnet, password) {
  const bindings = { TOR_GATEWAY_KPS: pin, DEV_NO_AUTH: password ? "0" : "1" };
  if (password) bindings.APP_PASSWORD = password;
  const durableObjects = { STORE: { className: "Store", useSQLite: true } };
  if (mainnet) return {
    bindings: { ...bindings, TOR_MAINNET_SETUP: "1" }, durableObjects,
    ratelimits: { WS_PER_IP: { namespace_id: "1010", simple: { limit: 240, period: 60 } } },
  };
  return {
    bindings: { ...bindings, PLANS_TEST_NETWORK: "devnet", PLANS_ENABLED: "1",
      TOR_DEVNET_RELAY: "1", TOR_DEVNET_WALLET: wallet ? "1" : "0" },
    durableObjects: { ...durableObjects,
      DEVNET_WALLET_PLANS: { className: "WalletPlans", useSQLite: true } },
  };
}

export async function torWorkerFixture(pin, paths, options = {}) {
  const { wallet = false, mainnet = false, password } = options;
  const result = await build({ entryPoints: ["cf/src/index.js"], write: false, bundle: true,
    format: "esm", platform: "browser", external: ["cloudflare:workers"], logLevel: "silent" });
  const opts = convertV4MiniflareOptions({
    // The route test loads the sandboxed frame over loopback. Keep the actual
    // browser scheme and the origin in the Worker's frame-src directive identical.
    https: !wallet,
    script: result.outputFiles[0].text, modules: true, compatibilityDate: "2026-09-15",
    ...fixtureBindings(pin, wallet, mainnet, password),
    serviceBindings: { ASSETS: async (req) => {
      const path = new URL(req.url).pathname;
      if (path === "/tor-check.html") return Response.redirect(new URL("/tor-check", req.url), 307);
      const file = resolve(root, "." + (path === "/tor-check" ? "/tor-check.html" : path));
      paths.push(path);
      if (!file.startsWith(root + sep)) return new Response(null, { status: 404 });
      const type = types[extname(file)] || "application/octet-stream";
      try {
        const body = !wallet && path === "/app.js" ? "document.title='Fixture wallet started'"
          : await readFile(file);
        return new Response(body, { headers: { "content-type": type } });
      } catch { return new Response(null, { status: 404 }); }
    } },
    outboundService: () => new Response(null, { status: 403 }), log: new Log(LogLevel.NONE),
  });
  opts.telemetry = { enabled: false };
  return new Miniflare(opts);
}
