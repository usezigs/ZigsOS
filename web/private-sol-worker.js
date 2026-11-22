// This worker is served by the offline cache with an HTTP CSP. Its only remote transport is
// the MessagePort to the verified Tor session. The SDK keeps its normal schema and proof gate.
const native = globalThis.fetch.bind(globalThis);
let next = 0, pending = new Map();
self.onmessage = async function attach({ports}) {
  const port = ports[0];
  if (!port) return;
  self.onmessage = null;
  port.onmessage = ({data}) => {
    const done = pending.get(data.id);
    if (done) done(data.reply);
  };
  globalThis.fetch = async (input,init) => {
    const req = new Request(input,init), u = new URL(req.url);
    const scoped = "/openglass-dist/file-setup-local/sol/";
    const asset = u.pathname === "/sol/prover/selftest-1x2.json" ||
      ["light_wasm_hasher_bg.wasm","hasher_wasm_simd_bg.wasm"].some(name => u.pathname === scoped + name);
    if (u.origin === location.origin && req.method === "GET" && !u.search && asset)
      return native(req);
    const msg = {method:req.method,body:new Uint8Array(await req.arrayBuffer())};
    if (u.origin === "https://mainnet.helius-rpc.com") {
      u.searchParams.delete("api-key");
      Object.assign(msg,{kind:"provider",path:u.pathname,query:u.searchParams.toString()});
    } else if (u.origin === "https://d3gbdb0egjwcw9.cloudfront.net" && !u.search &&
      u.pathname.startsWith("/proving-keys/78751f5d1c591777/")) {
      Object.assign(msg,{kind:"proving-key",file:u.pathname.slice("/proving-keys/78751f5d1c591777/".length),
        range:req.headers.get("range")});
    } else throw new Error("Service unavailable on the private connection.");
    return new Promise((ok,bad) => {
      const id = ++next;
      const abort = () => {port.postMessage({cancel:id}); finish();};
      const timer = setTimeout(abort,185000);
      function finish(reply) {
        pending.delete(id); clearTimeout(timer); req.signal.removeEventListener("abort",abort);
        if (!reply) bad(new Error("Tor request interrupted."));
        else ok(new Response(reply.body,{headers:reply.headers,status:reply.status}));
      }
      pending.set(id,finish);
      if (req.signal.aborted) {abort(); return;}
      req.signal.addEventListener("abort",abort,{once:true});
      port.postMessage({id,msg},[msg.body.buffer]);
    });
  };
  try {
    await import("/openglass-dist/file-setup-local/sol/worker.js");
    port.postMessage({ready:true});
  } catch {port.postMessage({failed:true});}
};
