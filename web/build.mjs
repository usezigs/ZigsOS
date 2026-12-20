import { scopedGlass } from "./build-glass.mjs";
import { build } from "esbuild";
import { stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { torBodylessResponses } from "./build-tor-response.mjs";

await build({
  absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
  entryPoints: ["openglass/app.jsx"],
  plugins: [scopedGlass],
  outdir: "openglass-dist",
  entryNames: "app",
  bundle: true,
  minify: true,
  format: "esm",
  target: ["es2022"],
  define: { "process.env.NODE_ENV": '"production"' },
  legalComments: "linked",
  logLevel: "info",
});

// Limit parse and style work on every visit, independent of transport compression.
for (const [file, limitKiB] of [["app.js", 560], ["app.css", 256]]) {
  const { size } = await stat(new URL("./openglass-dist/" + file, import.meta.url));
  if (size > limitKiB * 1024) throw new Error(file + " exceeds " + limitKiB + " KiB");
}

// WebRTC is a window API. The opaque sandbox hosts an inline-WASM build so its CSP
// can prohibit native HTTP and sockets. Node-only dynamic imports are unreachable there.
await build({
  absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
  entryPoints: ["tor-frame.js"], outfile: "openglass-dist/tor-check.js",
  bundle: true, minify: true, format: "iife", platform: "browser", target: "es2022",
  external: ["fs", "fs/promises", "os", "path", "stream", "net", "@kpstreams/quic-client"],
  define: { "import.meta.url": '""' }, legalComments: "linked", plugins: [torBodylessResponses],
});

// One self-contained worker lets the protected document permit a single worker URL.
// The engine binary is fetched separately under the worker's connect-src policy.
await build({
  absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
  entryPoints: ["worker.js"], outfile: "openglass-dist/tor-wallet-crypto.js",
  bundle: true, minify: true, format: "esm", platform: "browser", target: "es2022",
});

await import("./build-file-setup.mjs");
await import("./openglass/assets-3d/build.mjs");
