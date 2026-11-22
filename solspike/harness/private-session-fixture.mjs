// Substitute only Tor's remote endpoints. Keep the sandbox, browser wallet and signatures real.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { WalletTestChain, waitForWallet } from "./tor-payment-fixture.mjs";
const web = createRequire(new URL("../../web/package.json",import.meta.url));
const fork = process.argv.includes("--sol-fork");
const frame = "/openglass-dist/file-setup-network.html";
function carrier() {
  const waiters = new Map();
  return async (url,body) => {
    assert.match(new URL(url).pathname,/^\/[a-f0-9]{64}$/);
    if (!waiters.has(url)) {
      return new Promise(resolve => waiters.set(url,{body,resolve}));
    }
    const first = waiters.get(url);
    waiters.delete(url);
    assert.notEqual(Boolean(body),Boolean(first.body));
    first.resolve(new Response(body ? Uint8Array.from(body) : ""));
    return new Response(first.body ? Uint8Array.from(first.body) : "");
  };
}
function solRead(body) {
  const raw = typeof body === "string" ? body : Buffer.from(body || []).toString();
  const request = JSON.parse(raw);
  const mainnet = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
  const result = request.method === "getGenesisHash" ? mainnet
    : request.method === "getBalance" ? {context:{slot:200},value:12345} : 200;
  return Response.json({id:request.id,jsonrpc:"2.0",result});
}
async function bindChain(page,chain,exchange) {
    await page.exposeBinding("privateEndpoint",async ({frame:source},url,body,range) => {
      assert.ok(source.url() === "about:srcdoc");
      let res;
      if (url === "https://check.torproject.org/api/ip") res = Response.json({IsTor:true});
      else if (new URL(url).origin === "https://ppng.io") res = await exchange(url,body);
      else if (new URL(url).origin === "https://mainnet.helius-rpc.com") {
        res = fork ? await (await import("./solana-fork.mjs")).route(url,body) : solRead(body);
      } else if (fork && new URL(url).hostname === "d3gbdb0egjwcw9.cloudfront.net") {
        res = await (await import("./solana-fork.mjs")).keyChunk(url,range);
        return {base64:Buffer.from(await res.arrayBuffer()).toString("base64"),status:res.status};
      } else if (url.endsWith("/GetLightdInfo")) {
        res = new Response(Uint8Array.of(0,0,0,0,6,34,4,109,97,105,110),
          {headers:{"content-type":"application/grpc-web+proto","grpc-status":"0"}});
      } else {
        res = chain.response(url,Uint8Array.from(body),"main");
      }
      return {bytes:[...new Uint8Array(await res.arrayBuffer())],status:res.status,
        headers:Object.fromEntries(res.headers)};
    });
  }

export async function privateFixture(sw) {
  const result = await web("esbuild").build({
    entryPoints:["web/private-wallet-frame.js"],bundle:true,write:false,format:"iife",
    plugins:[{name:"local",setup(b) {
      b.onResolve({filter:/^tor-js\/wasm-base64$/},() => ({path:"client",namespace:"fixture"}));
      b.onLoad({filter:/.*/,namespace:"fixture"},() => ({contents:`
        export class Log{}; export const storage={MemoryStorage:class{}};
        export class TorClient {close(){} async fetch(url,opts) {
          const body = opts.body instanceof Uint8Array ? [...opts.body] : opts.body;
          const r = await window.privateEndpoint(url,body,opts.headers?.range);
          if (r.base64) return new Response(Uint8Array.from(atob(r.base64),c=>c.charCodeAt(0)),
            {status:r.status});
          return new Response(new Uint8Array(r.bytes),{status:r.status,headers:r.headers});
        }}`}));
    }}],
  });
  const mock = result.outputFiles[0].text;
  const template = await readFile(new URL("../../web" + frame,import.meta.url),"utf8");
  const hash = bytes => createHash("sha256").update(bytes).digest("base64");
  const code = template.replace(/'sha256-[^']+'/,"'sha256-"+hash(mock)+"'")
    .replace(/<script>[\s\S]*<\/script>/,() => "<script>"+mock+"</script>");
  const entry = "/openglass-dist/file-setup.html";
  const shell = await readFile(new URL("../../web" + entry,import.meta.url),"utf8");
  const page = shell.replace(/'sha256-[^']+'/,"'sha256-"+hash(mock)+"'");
  const manifest = sw.replace(/("openglass-dist\/file-setup.html",")[^"]+("\])/,
    "$1"+hash(page)+"$2").replace(/("openglass-dist\/file-setup-network.html",")[^"]+("\])/,
    "$1"+hash(code)+"$2");
  assert.ok(manifest !== sw);
  const chain = new WalletTestChain();
  chain.tip = 3428147;
  const pin = "192.0.2.1:443:uEi" + "A".repeat(44);
  const connect = async p => {
    const gateway = p.getByLabel("Verified Tor gateway pin",{exact:true}).last();
    await gateway.fill("incomplete");
    await p.getByRole("button",{name:"Connect through Tor",exact:true}).click();
    assert.equal(await gateway.getAttribute("aria-invalid"), "true");
    assert.ok(await gateway.evaluate(field => document.activeElement === field));
    await gateway.fill(pin);
    await p.getByLabel("Solana provider key (optional)").fill("disposable-test");
    await p.getByRole("button",{name:"Connect through Tor",exact:true}).click();
    await p.waitForFunction(() => window.zigsPrivateSession?.online());
  };
  return {sw:manifest,frame,code,entry,page,run:devices => run(devices,chain,connect)};
}
async function run(devices,chain,connect) {
    const [a,b] = devices, exchange = carrier();
    for (const p of devices) {
      await p.context().setOffline(false); await bindChain(p,chain,exchange);
      await p.getByText("Open wallet through Tor",{exact:true}).click();
      await connect(p);
    }
    console.log("Independent private sessions connected");
    const sendFile = async (from,to) => {
      const button = from.getByRole("button",{name:"Export wallet update",exact:true});
      await button.scrollIntoViewIfNeeded();
      const [file] = await Promise.all([from.waitForEvent("download",{timeout:25000}),
        button.click({timeout:10000})]);
      await to.locator(".file-exchange input[type=file]").setInputFiles(await file.path());
      const status = to.locator(".file-exchange [role=status]");
      await status.getByText(/Imported wallet|acknowledgment/).waitFor();
    };
    for (const p of devices) await waitForWallet(p,async () => {
      const {sol} = await import("/app-sol.js");
      if (!sol?.ctl?.rpcUrl) return false;
      const {agreement} = await import("/sol/ceremony.js");
      const result = agreement(sol.ctl);
      if (result.state === "differ") throw new Error(result.why);
      return result.state === "agree";
    });
    if (fork) {
      await (await import("./solana-fork.mjs")).exercise(devices,sendFile,connect);
      return;
    }
    for (const p of devices) await waitForWallet(p, async () => {
      const {curChain,runSync} = await import("/app-chain.js");
      const c = curChain();
      if (c?.bal) return true;
      if (c && !c.syncing) runSync(c);
      return false;
    });
    for (const p of devices) {
      await waitForWallet(p,async () => {
        const {sol} = await import("/app-sol.js");
        const worker = await (await import("/sol/session.js")).ensureWorker(sol.ctl);
        const r = await worker.call("balance",{account:"11111111111111111111111111111111"});
        return String(r.lamports ?? r) === "12345";
      });
    }
    console.log("Private Solana workers verified wallet identities and queried RPC.");
    const openCarrier = p => p.getByText("Use a public carrier over Tor",{exact:true}).click();
    await Promise.all(devices.map(openCarrier));
    await Promise.all([a.getByRole("button",{name:"Send over Tor",exact:true}).click(),
      b.getByRole("button",{name:"Receive over Tor",exact:true}).click()]);
    await a.locator(".file-exchange [role=status]").getByText(/Sent/).waitFor();
    await b.locator(".file-exchange [role=status]").getByText(/Imported wallet|acknowledgment/)
      .waitFor();
    await sendFile(b,a);
    for (const p of devices) await waitForWallet(p,async () =>
      !!(await import("/app-taddress.js")).groupTaddress().keys);
    await a.evaluate(async () => {
      const {keys} = (await import("/app-taddress.js")).groupTaddress();
      await (await import("/app-sweep.js")).proposeSweep(keys,async () => ({
        utxos:[{txid:"ab".repeat(32),index:0,height:3428143,value:1000000}]}));
    });
    const action = (p,name) => waitForWallet(p,async text => {
      const {keys} = (await import("/app-taddress.js")).groupTaddress();
      const part = (await import("/app-sweep.js")).sweepPart(keys,null,null);
      const btn = [...(part?.querySelectorAll("button") || [])].find(n => n.textContent === text);
      if (btn) btn.click();
      return !!btn;
    },name);
    await action(a,"Approve as device 1");
    await waitForWallet(a,async () => (await import("/private-wallet-store.js"))
      .operationDocs(location.hash.slice(1)).then(rows=>rows.some(r=>r.path.endsWith("/sweep/1"))));
    await sendFile(a,b); await sendFile(a,b);
    await b.locator(".file-exchange [role=status]").getByText(/acknowledgment/).waitFor();
    await action(b,"Approve as device 2");
    await waitForWallet(b,async () => (await import("/private-wallet-store.js"))
      .operationDocs(location.hash.slice(1)).then(rows=>rows.some(r=>r.path.endsWith("/sweep/2"))));
    await sendFile(b,a); await action(a,"Send the move");
    await a.getByRole("button",{name:"Connect through Tor"}).waitFor({timeout:180000});
    assert.equal(chain.sends,1);
    await connect(a); await action(a,"Send the move");
    await waitForWallet(a,async () => (await import("/private-wallet-store.js"))
      .operationDocs(location.hash.slice(1)).then(rows=>rows.some(r=>
        r.path.endsWith("/sweep/sent"))),
      undefined,{timeout:180000});
    await sendFile(a,b);
    assert.equal(chain.sends,1);
    console.log("Two verified approvals, real shielded proof and lost-reply recovery passed.");
  }
