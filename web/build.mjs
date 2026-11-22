import { build } from "esbuild";
import { fileURLToPath } from "node:url";

await build({
  absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
  entryPoints: ["openglass/app.jsx"],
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

// WebRTC is a window API. The opaque sandbox hosts an inline-WASM build so its CSP
// can prohibit native HTTP and sockets. Node-only dynamic imports are unreachable there.
await build({
  absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
  entryPoints: ["tor-frame.js"], outfile: "openglass-dist/tor-check.js",
  bundle: true, minify: true, format: "iife", platform: "browser", target: "es2022",
  external: ["fs", "fs/promises", "os", "path", "stream", "net", "@kpstreams/quic-client"],
  define: { "import.meta.url": '""' }, legalComments: "linked",
});
