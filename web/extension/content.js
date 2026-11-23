// The isolated world obtains the origin and tab identity from Chrome, never from page input.
const port = chrome.runtime.connect({ name: "zigs-connector-v1" });
let role = null, alive = true;
const post = value => window.postMessage({ target: role === "wallet" ? "zigs-wallet-v1" : "zigs-provider-v1", ...value }, location.origin);
port.onMessage.addListener(message => {
  if (message.type === "role") { role = message.role; post({ type: "connector-ready" }); return; }
  post(message);
});
port.onDisconnect.addListener(() => { alive = false; post({ type: "disconnected" }); });
window.addEventListener("message", event => {
  if (!alive || event.source !== window || event.origin !== location.origin) return;
  const message = event.data;
  if (!message || message.target !== "zigs-content-v1") return;
  if (message.type === "ready") {
    if (role === "wallet") { port.postMessage({ type: "ready" }); post({ type: "connector-confirmed" }); }
    return;
  }
  if (role === "wallet") {
    if (["response", "locked", "revoke"].includes(message.type)) port.postMessage(message);
  } else if (role === "website" && message.type === "call") port.postMessage(message);
});
const ping = setInterval(() => { if (alive) port.postMessage({ type: "ping" }); else clearInterval(ping); }, 20_000);
window.addEventListener("pagehide", () => { clearInterval(ping); port.disconnect(); }, { once: true });
