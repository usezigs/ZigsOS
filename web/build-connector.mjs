import { build } from "esbuild";
import { mkdir, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
const output = new URL("extension-dist/", import.meta.url);
await mkdir(output, { recursive: true });
await build({ absWorkingDir: root, entryPoints: ["extension/background.js", "extension/content.js", "extension/inject.js", "extension/options.js"],
  outdir: "extension-dist", bundle: true, format: "iife", platform: "browser", target: "chrome120", minify: true,
  loader: { ".png": "dataurl" }, legalComments: "none" });
for (const name of ["manifest.json", "options.html", "options.css"]) await copyFile(new URL("extension/" + name, import.meta.url), new URL(name, output));
console.log("Zigs Connector built in web/extension-dist.");
