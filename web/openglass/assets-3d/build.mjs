// Builds the lazy WebGL chunk and the poster stills. `web/build.mjs` runs this with
//   await import("./openglass/assets-3d/build.mjs");
// and it also runs on its own: node web/openglass/assets-3d/build.mjs
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { posterMarkup } from "./fallback.js";

const web = fileURLToPath(new URL("../../", import.meta.url));
const posters = fileURLToPath(new URL("./posters/", import.meta.url));
export const EMBLEM_CHUNK = "openglass-dist/emblem-3d.js";
export const EMBLEM_BUDGET_BYTES = 12 * 1024;

await build({
  absWorkingDir: web,
  entryPoints: ["openglass/assets-3d/entry.js"], outfile: EMBLEM_CHUNK,
  bundle: true, minify: true, format: "esm", target: "es2022",
});
export const emblemGzipBytes = gzipSync(readFileSync(web + EMBLEM_CHUNK), { level: 9 }).length;
console.log(`  ${EMBLEM_CHUNK}  ${emblemGzipBytes} B gzip (budget ${EMBLEM_BUDGET_BYTES} B)`);
if (emblemGzipBytes > EMBLEM_BUDGET_BYTES) throw new Error("emblem-3d.js is over its gzip budget");

// Poster stills come from the same shapes as the inline fallback, with a fixed rule.
// Only write when content changes so file watchers on web/openglass/ don't loop on rebuild.
const writeIfChanged = (path, content) => {
  try { if (readFileSync(path, "utf8") === content) return; } catch {}
  writeFileSync(path, content);
};
mkdirSync(posters, { recursive: true });
writeIfChanged(posters + "emblem-monolith.svg", posterMarkup("monolith"));
writeIfChanged(posters + "emblem-quorum.svg", posterMarkup("quorum", { devices: 3, required: 2 }));
