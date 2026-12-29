export { setupPath } from "../../web/tor-setup-policy.js";
import { relayNamespace, signedRelayCommand } from "../../web/relay-write-auth.js";
// A bounded HTTPS/relay compatibility check for a dedicated devnet deployment.
// This object holds one synthetic pulse. No caller can select a group, document or payload.
const name = "tor-devnet-pulse-v2", writeKey = "00".repeat(32); // Public synthetic probe only.
const marker = /^[a-f0-9]{32}$/;
const json = (value, status = 200) => Response.json(value, { status,
  headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });

export function torRelayEnabled(env) {
  return env.TOR_DEVNET_RELAY === "1" && env.PLANS_TEST_NETWORK === "devnet"
    && !!env.DEVNET_WALLET_PLANS && !env.WALLET_PLANS && !!env.STORE;
}

export async function torRelay(req, env, clientKey) {
  if (!torRelayEnabled(env)) return json({ error: "disabled" }, 404);
  if (req.headers.get("x-zigs-tor-probe") !== "1") return json({ error: "invalid" }, 400);
  const after = req.headers.get("x-zigs-after-pulse");
  // workerd can represent an explicit Content-Length: 0 as an empty stream.
  const payload = req.body !== null && req.headers.get("content-length") !== "0";
  if (!["GET", "POST"].includes(req.method) || payload || after !== null &&
    (req.method !== "GET" || after !== "empty" && !marker.test(after))) return json({ error: "invalid" }, 400);
  if (env.WS_PER_IP && !(await env.WS_PER_IP.limit({ key: clientKey })).success) return json({ error: "busy" }, 429);
  const gid = await relayNamespace(writeKey), path = "groups/" + gid + "/diagnostics/pulse";
  const result = await env.STORE.get(env.STORE.idFromName(name)).fetch("https://relay.internal/tor-pulse", {
    headers: { Upgrade: "websocket", "X-Group": gid } });
  const socket = result.webSocket;
  if (!socket) return json({ error: "unavailable" }, 503);
  const writing = req.method === "POST", token = writing ? crypto.randomUUID().replaceAll("-", "") : null;
  return new Promise((resolve) => {
    let done = false;
    const finish = (response) => {
      if (done) return;
      done = true; clearTimeout(timer); req.signal.removeEventListener("abort", cancel);
      try { socket.close(1000, "finished"); } catch { /* peer already closed */ }
      resolve(response);
    };
    const cancel = () => finish(json({ error: "unavailable" }, 503));
    const timer = setTimeout(() => finish(after !== null ? json({ timeout: true }) : json({ error: "unavailable" }, 503)), 15000);
    socket.addEventListener("error", cancel); socket.addEventListener("close", cancel);
    req.signal.addEventListener("abort", cancel, { once: true });
    let revision = 0;
    socket.addEventListener("message", async ({ data }) => {
      if (done) return;
      try {
        const event = JSON.parse(data);
        if (writing && event.type === "init") {
          revision = event.versions?.[path] ?? 0;
          socket.send(JSON.stringify({ op: "register-writer", rid: 1, writeKey }));
        } else if (writing && event.type === "reply" && event.rid === 1) {
          if (!event.ok) return cancel();
          const signed = await signedRelayCommand(writeKey, gid, { op: "set", path, data: { token }, revision });
          if (!done) socket.send(JSON.stringify({ ...signed, rid: 2 }));
        } else if (writing && event.type === "reply" && event.rid === 2) {
          finish(event.ok ? json({ pulse: token }) : json({ error: "unavailable" }, 503));
        } else if (!writing && (event.type === "init" || event.type === "put" && event.path === path)) {
          const value = event.type === "init" ? event.docs.find((doc) => doc.path === path)?.data : event.data;
          const pulse = value?.token || "empty";
          if (pulse !== "empty" && !marker.test(pulse)) return cancel();
          if (after !== pulse) finish(json({ pulse }));
        }
      } catch { cancel(); }
    });
    socket.accept();
    if (req.signal.aborted) cancel();
  });
}
