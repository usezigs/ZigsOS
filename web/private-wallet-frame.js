import { Log, TorClient, storage } from "tor-js/wasm-base64";
import { validGateway } from "./tor-transport.js";
import { privateNetworks, privateTarget, privateRequest } from "./private-wallet-wire.js";
import { mailboxOrigin } from "./wallet-mailbox.js";

window.addEventListener("message", async function start(event) {
  const {gateway, key = "", mailbox = null} = event.data || {}, port = event.ports[0];
  if (parent === window || globalThis.origin !== "null" || event.source !== parent ||
    event.origin !== new URL(document.baseURI).origin || !port || !validGateway(gateway) ||
    typeof key !== "string" || !/^[\w-]{0,160}$/.test(key) ||
    (mailbox !== null && mailboxOrigin(mailbox) !== mailbox)) return;
  window.removeEventListener("message",start);
  const pending = new Map();
  let tor;
  function stop() {
    for (const abort of pending.values()) abort.abort();
    port.postMessage({failed:true}); port.close(); tor?.close();
  }
  try {
    tor = new TorClient({gateway,storage:new storage.MemoryStorage(),
      log:new Log({rawLog(){},rawLogOnce(){}})});
    const payments = await privateNetworks(tor,AbortSignal.timeout(90000),key,
      step => port.postMessage({checking:step}));
    port.onmessage = async ({data}) => {
      if (data.cancel) { pending.get(data.cancel)?.abort(); return; }
      if (!Number.isSafeInteger(data.id) || pending.has(data.id) || pending.size >= 32) return;
      let target;
      try { target = privateTarget(data.msg,key,payments,mailbox); }
      catch { port.postMessage({id:data.id,denied:true}); return; }
      const abort = new AbortController();
      pending.set(data.id,abort);
      try {
        const signal = AbortSignal.any([abort.signal,AbortSignal.timeout(target.etag ? 12_000 : 180_000)]);
        const reply = await privateRequest(tor,target,signal);
        port.postMessage({id:data.id,reply},[reply.body.buffer]);
      } catch {
        if (!abort.signal.aborted && target.etag) port.postMessage({id:data.id,denied:true});
        else if (!abort.signal.aborted) stop();
      }
      finally { pending.delete(data.id); }
    };
    port.postMessage({ready:true,payments});
  } catch { stop(); }
});
