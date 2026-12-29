import { signedBusinessRequest } from "./business-auth.js";

const scopePattern = /^[a-f0-9]{32}$/;
const authHeaders = ["x-zigs-key", "x-zigs-time", "x-zigs-nonce", "x-zigs-signature"];
export function reachableReaderOrigin() {
  const { protocol, hostname } = location;
  return protocol === "https:" && !/^(localhost|.*\.localhost|127\..*|\[::1\])$/i.test(hostname);
}
export function devnetReaderAvailable() {
  const deployment = document.documentElement.dataset;
  return reachableReaderOrigin() && deployment.planNetwork === "devnet" && deployment.walletPlans === "1" && !!deployment.torGateway;
}

export async function authorizeSnapshot(scope, identity, origin) {
  if (!scopePattern.test(scope)) throw new Error("Invalid business");
  const req = await signedBusinessRequest(identity, origin + "/api/business/" + scope + "/access-count", { method: "GET" });
  return { scope, headers: Object.fromEntries(authHeaders.map((k) => [k, req.headers.get(k)])) };
}

// The capability stays in the URL fragment until the separate reader claims it. It only
// authorizes one signed GET for this business. No opener, wallet key or gate cookie is shared.
export function openBusinessReader(scope, identity) {
  if (!devnetReaderAvailable()) return;
  const id = crypto.randomUUID(), channel = new BroadcastChannel("zigs-tor-read-" + id);
  const cleanup = () => { clearTimeout(expiry); channel.close(); window.removeEventListener("pagehide", cleanup); };
  const expiry = setTimeout(cleanup, 240000);
  window.addEventListener("pagehide", cleanup, { once: true });
  channel.onmessage = async ({ data }) => {
    if (data !== "request-snapshot") return;
    channel.onmessage = null;
    try { channel.postMessage(await authorizeSnapshot(scope, await identity(), location.origin)); }
    catch { channel.postMessage(null); }
    finally { cleanup(); }
  };
  window.open("/#tor-business/" + id, "_blank", "noopener,noreferrer");
}

export function takeBusinessReader() {
  const match = /^#tor-business\/([a-f0-9-]{36})$/.exec(location.hash);
  if (!match) return null;
  history.replaceState(null, "", location.pathname + location.search);
  if (!devnetReaderAvailable()) return null;
  return () => new Promise((resolve, reject) => {
    const channel = new BroadcastChannel("zigs-tor-read-" + match[1]);
    const timeout = setTimeout(() => { channel.close(); reject(new Error("Authorization expired")); }, 8000);
    channel.onmessage = ({ data }) => {
      clearTimeout(timeout); channel.close();
      if (data?.headers && scopePattern.test(data.scope)) resolve(data);
      else reject(new Error("Authorization unavailable"));
    };
    channel.postMessage("request-snapshot");
  });
}

export function snapshotRequest(origin, authorization) {
  const { scope, headers } = authorization || {};
  if (!scopePattern.test(scope) || !headers || new URL(origin).protocol !== "https:"
    || !/^[a-f0-9]{64}$/.test(headers["x-zigs-key"]) || !/^[a-f0-9]{32}$/.test(headers["x-zigs-nonce"])
    || !/^\d{13}$/.test(headers["x-zigs-time"]) || !/^[A-Za-z0-9+/]{86}==$/.test(headers["x-zigs-signature"])) throw new Error("Invalid snapshot authorization");
  return { url: new URL("/api/business/" + scope + "/access-count", origin).href,
    headers: Object.fromEntries(authHeaders.map((k) => [k, headers[k]])) };
}
