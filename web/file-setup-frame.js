import { Log, TorClient, storage } from "tor-js/wasm-base64";
import { validGateway, verifyExit } from "./tor-transport.js";
import { maxPacket } from "./file-setup-store.js";

window.addEventListener("message", async function begin(event) {
  const { data, ports } = event, port = ports[0];
  if (window === parent || globalThis.origin !== "null" || event.source !== parent ||
    event.origin !== location.origin || !port || !validGateway(data?.gateway) ||
    !/^[0-9a-f]{64}$/.test(data.path)) return;
  const send = data.action === "send";
  if ((!send && data.action !== "receive") ||
    (send && (typeof data.packet !== "string" || data.packet.length > maxPacket))) return;
  window.removeEventListener("message", begin);
  let tor;
  try {
    tor = new TorClient({ gateway: data.gateway, storage: new storage.MemoryStorage(),
      log: new Log({ rawLog() {}, rawLogOnce() {} }) });
    const signal = AbortSignal.timeout(115000);
    await verifyExit(tor, signal);
    const res = await tor.fetch("https://ppng.io/" + data.path, {
      signal, redirect: "error", ...(send ? { method: "POST",
        headers: { "content-type": "application/octet-stream" }, body: new TextEncoder().encode(data.packet) } : {}),
    });
    if (!res.ok || !res.body) throw new Error();
    const reader = res.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0, packet = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > (send ? 8192 : maxPacket)) throw new Error();
        if (!send) packet += decoder.decode(value, { stream: true });
      }
    } finally { await reader.cancel().catch(() => {}); }
    port.postMessage({ ok: true, packet: packet + decoder.decode() });
  } catch { port.postMessage({ ok: false }); }
  finally { tor?.close(); port.close(); }
});
