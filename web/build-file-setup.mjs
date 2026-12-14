import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { torBodylessResponses } from "./build-tor-response.mjs";

const root = fileURLToPath(new URL(".", import.meta.url)), dist = "openglass-dist";
const write = (name, data) => writeFile(join(root, dist, name), data);
const escape = text => JSON.stringify(text);
const html = (await readFile(join(root,"index.html"),"utf8"))
  .replace('<html lang="en">','<html lang="en" data-file-setup="1">')
  .replace('<meta charset="utf-8">','<meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'wasm-unsafe-eval\'; style-src \'self\'; img-src \'self\' data: blob:; font-src \'self\'; worker-src \'self\'; frame-src \'self\'; connect-src \'self\'; form-action \'none\'; base-uri \'none\'">')
  .replace('<script type="module" src="/openglass-dist/app.js"></script>',
    '<div class="notice" role="status" id="file-start">Preparing this phone for offline wallet setup…</div><script type="module" src="/file-setup-bootstrap.js"></script>')
  .replace('<script type="module" src="/homepage-motion.js"></script>','');

await write("file-pipe.html", '<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'wasm-unsafe-eval\'; worker-src \'none\'; connect-src \'none\'; base-uri \'none\'"></head><body><script src="/openglass-dist/file-pipe.js"></script></body></html>');
await build({ absWorkingDir:root, entryPoints:["file-setup-frame.js"], outfile:dist+"/file-pipe.js",
  bundle:true,minify:true,format:"iife",platform:"browser",target:"es2022",
  external:["fs","fs/promises","os","path","stream","net","@kpstreams/quic-client"],
  define:{"import.meta.url":'""'},legalComments:"linked",plugins:[torBodylessResponses] });

await build({ absWorkingDir:root, entryPoints:["private-wallet-frame.js"],
  outfile:dist+"/private-wallet-frame.js",bundle:true,minify:true,format:"iife",platform:"browser",
  target:"es2022",external:["fs","fs/promises","os","path","stream","net","@kpstreams/quic-client"],
  define:{"import.meta.url":'""'},legalComments:"linked",plugins:[torBodylessResponses] });
// The cached frame is a self-contained document inside the file wallet's scope. An opaque
// iframe cannot rely on a service worker for subresources, so give it no script URL to load.
const script = (await readFile(join(root,dist,"private-wallet-frame.js"),"utf8"))
  .replace(/<\/script/gi,"<\\/script");
const scriptHash = createHash("sha256").update(script).digest("base64");
await write("file-setup.html",html.replace("script-src 'self'","script-src 'self' 'sha256-" + scriptHash + "'"));
await write("file-setup-network.html", `<!doctype html><meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHash}' 'wasm-unsafe-eval'; connect-src 'none'; worker-src 'none'; base-uri 'none'">
<script>${script}</script>`);
await copyFile(join(root,"private-sol-worker.js"),join(root,dist,"file-setup-sol-worker.js"));

const paths = [];
async function visit(folder, accept, recursive = false) {
  for (const entry of await readdir(join(root,folder),{withFileTypes:true})) {
    const rel = join(folder,entry.name);
    if (entry.isDirectory() && recursive) await visit(rel,accept,true);
    if (entry.isFile() && accept.test(entry.name)) paths.push(rel);
  }
}
await visit("",/\.(js|css|ico|png)$/);
// Follow the setup controller's import graph. RPC workers and SDKs never enter this cache.
const graph = await build({ absWorkingDir:root, write:false, bundle:true, metafile:true,
  entryPoints:["sol/main.js","sol/view.js","sol/docs.js","sol/net.js","sol/backup.js"],
  format:"esm", outdir:"offline-graph", logLevel:"silent" });
paths.push(...Object.keys(graph.metafile.inputs).filter(p => p.startsWith("sol/")));
await visit("pkg",/\.(wasm|js)$/);
await visit("sol/wasm",/\.wasm$/);
await visit("assets",/\.(png|svg|webp|jpe?g|woff2)$/i,true);
await visit("fonts",/\.woff2$/);
await copyFile(join(root,dist,"tor-wallet-crypto.js"),join(root,dist,"file-setup-crypto.js"));
paths.push(dist+"/file-setup-sol-worker.js",dist+"/file-setup-network.html");
paths.push(dist+"/file-setup.html",dist+"/app.js",dist+"/app.css",dist+"/file-setup-crypto.js");
const hash = createHash("sha256");
const entries = [];
for (const rel of paths.sort()) {
  const bytes = await readFile(join(root,rel));
  hash.update(rel).update(bytes);
  // These static copies are available even on a host whose online Solana provider is disabled.
  const url = rel.startsWith("sol/") ? dist + "/file-assets/" + rel : rel;
  if (url !== rel) {
    await mkdir(dirname(join(root,url)),{recursive:true});
    await copyFile(join(root,rel),join(root,url));
  }
  entries.push([rel,url,createHash("sha256").update(bytes).digest("base64")]);
}
// Worker modules and nested prover workers share the file wallet's service-worker scope.
const modules = new Set(["sol/hasher_wasm_simd_bg.wasm","sol/light_wasm_hasher_bg.wasm","sol/worker.js","sol/zolana.bundle.js","sol/guard.js","sol/localprover.js","sol/program-pin.js",
  "sol/prepare.js","sol/transfer.js","sol/owned.js","sol/plain/signature-status.js",
  "sol/pda.js","sol/usdc-withdraw-proof.js","sol/plain/guard.js","signed.js","solana-asset-mints.js",
  ...paths.filter(p => p.startsWith("sol/"))]);
// Keep only the helpers the scoped worker imports from modules shared with other flows.
const workerExports = new Map([
  ["sol/guard.js", "CLUSTERS,checkCommand,makeRedactor,onClusterHost"],
  ["signed.js", "docFields"],
]);
async function includeTree(dir) {
  for (const e of await readdir(join(root,dir),{withFileTypes:true})) {
    const p = join(dir,e.name);
    if (e.isDirectory()) await includeTree(p);
    else if (/\.(?:json|js|wasm)$/.test(p)) modules.add(p);
  }
}
await includeTree("sol/prover");
for (const path of modules) {
  const source = await readFile(join(root,path));
  // Only this offline build changes absolute module imports to scoped asset URLs.
  let bytes = source;
  if (path === "sol/worker.js" || path === "sol/localprover.js") {
    bytes = Buffer.from(source.toString().replaceAll('from "/sol/', 'from "/'+dist+'/file-setup-local/sol/'));
  }
  if (workerExports.has(path)) {
    const out = await build({absWorkingDir:root,write:false,bundle:true,format:"esm",
      stdin:{contents:`export {${workerExports.get(path)}} from "./${path}"`,resolveDir:root}});
    bytes = out.outputFiles[0].contents;
  }
  const v = dist+"/file-setup-local/"+path;
  await mkdir(dirname(join(root,v)),{recursive:true}); await writeFile(join(root,v),bytes);
  const digest = createHash("sha256").update(bytes).digest("base64");
  entries.push([v,v,digest]); hash.update(v).update(bytes);
  if (path === "sol/prover/selftest-1x2.json") entries.push([path,v,digest]);
}
const template = await readFile(join(root,"file-setup-sw.template"),"utf8");
await write("file-setup-sw.js",template.replace("BUILD_VERSION",escape(hash.update(template).digest("hex")))
  .replace("BUILD_ENTRIES",escape(entries)));
