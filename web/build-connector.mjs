import { build } from "esbuild";
import { mkdir, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
const output = new URL("extension-dist/", import.meta.url);
await mkdir(output, { recursive: true });
await build({ absWorkingDir: root, entryPoints: ["extension/background.js", "extension/content.js", "extension/inject.js", "extension/options.js", "extension/options.css"],
  outdir: "extension-dist", bundle: true, format: "iife", platform: "browser", target: "chrome120", minify: true,
  loader: { ".png": "dataurl", ".woff2": "file" }, legalComments: "none" });
for (const name of ["manifest.json", "options.html"]) await copyFile(new URL("extension/" + name, import.meta.url), new URL(name, output));
await copyFile(new URL("fonts/IBMPlexSans-OFL.txt", import.meta.url), new URL("IBMPlexSans-OFL.txt", output));
console.log("Zigs Connector built in web/extension-dist.");
