import { Log, TorClient, storage } from "tor-js/wasm-base64";
import { walletRpc } from "./tor-wallet-rpc.js";
import { readBusiness, readSolana, readZcash, testRelay, validGateway, verifyMainnetSetup, verifyExit } from "./tor-transport.js";

// The parent passes only a certificate-pinned gateway and a one-use channel. This frame
// accepts fixed test reads, an optional one-use Business read, and the devnet relay check.
window.addEventListener("message", async function start(event) {
  const port = event.ports[0];
  if (parent === window || globalThis.origin !== "null" || event.source !== parent
    || event.origin !== location.origin || !port || !validGateway(event.data?.gateway)) return;
  const mainnet = document.documentElement.dataset.torNetwork === "mainnet";
  if ((event.data.network === "mainnet") !== mainnet || (mainnet && event.data.mode !== "wallet")) return;
  window.removeEventListener("message", start);
  let client, busy = false;
  function close() { client?.close(); port.close(); }
  async function read(account) {
    if (busy) return;
    busy = true;
    try {
      await client.ready();
      await verifyExit(client, AbortSignal.timeout(30000));
      port.postMessage({ state: "exit" });
      const height = await readZcash(client, AbortSignal.timeout(30000));
      port.postMessage({ state: "zcash", value: height });
      const balance = await readSolana(client, AbortSignal.timeout(30000), account);
      port.postMessage({ state: "solana", value: balance });
      port.postMessage({ state: "complete" });
    } catch { port.postMessage({ state: "failed" }); close(); }
    finally { busy = false; }
  }
  try {
    client = new TorClient({ gateway: event.data.gateway, storage: new storage.MemoryStorage(),
      log: new Log({ rawLog() {}, rawLogOnce() {} }) });
    if (event.data.mode === "wallet") {
      const tasks = new Map();
      await client.ready();
      await verifyExit(client, AbortSignal.timeout(30000));
      const network = mainnet ? "mainnet" : "testnet";
      if (mainnet) await verifyMainnetSetup(client, AbortSignal.timeout(55000), location.origin,
        event.data.ticket, step => port.postMessage({ state: "checking", step }));
      port.onmessage = async ({ data }) => {
        if (data?.cancel) { tasks.get(data.cancel)?.abort(); return; }
        if (!Number.isSafeInteger(data?.id) || tasks.has(data.id) || tasks.size >= 32) return;
        const abort = new AbortController();
        tasks.set(data.id, abort);
        try {
          const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(55000)]);
          const reply = await walletRpc(client, location.origin, data.msg, signal, event.data.ticket, network);
          port.postMessage({ id: data.id, reply }, [reply.body.buffer]);
        } catch {
          if (abort.signal.aborted) return;
          port.postMessage({ state: "failed" }); close();
        }
        finally { tasks.delete(data.id); }
      };
      port.postMessage({ state: "ready" }); return;
    }
    port.onmessage = ({ data }) => {
      if (data?.action === "read") void read(data.account);
      else if (data?.action === "relay" && !busy && event.data.relay === true) {
        busy = true;
        void (async () => {
          await verifyExit(client, AbortSignal.timeout(30000));
          const pulse = await testRelay(client, AbortSignal.timeout(30000), location.origin, data.operation, data.previous);
          port.postMessage({ state: "relay", pulse });
        })().catch(() => { port.postMessage({ state: "failed" }); close(); }).finally(() => { busy = false; });
      } else if (data?.action === "business" && !busy && event.data.business === true) {
        busy = true;
        void (async () => {
          await verifyExit(client, AbortSignal.timeout(30000));
          const count = await readBusiness(client, AbortSignal.timeout(30000), location.origin, data.authorization);
          port.postMessage({ state: "business", value: count });
        })().catch(() => { port.postMessage({ state: "failed" }); close(); }).finally(() => { busy = false; });
      } else close();
    };
    await read();
  } catch { port.postMessage({ state: "failed" }); close(); }
});
