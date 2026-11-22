// Both ends enforce this finite command set. Callers cannot choose a destination,
// forward credentials, or ask the Tor frame to sign anything.
import { setupPath } from "./tor-setup-policy.js";
const mainChain = "https://zcash-mainnet.chainsafe.dev";
const chain = "https://zcash-testnet.chainsafe.dev";
const service = "/cash.z.wallet.sdk.rpc.CompactTxStreamer/";
const methods = new Set(["GetLatestBlock", "GetTreeState", "GetBlockRange", "GetTransaction",
  "GetMempoolTx", "GetAddressUtxos", "SendTransaction"]);
const groupId = /^[a-f0-9]{20}$/;

export function chainMethod(request, origin, network = "testnet") {
  const url = new URL(request.url);
  if (url.search || url.hash || url.username || url.password || request.method !== "POST") return null;
  if (network === "mainnet") return url.origin === mainChain && url.pathname === service + "GetLatestBlock" ? "GetLatestBlock" : null;
  if (network === "private-mainnet") {
    if (url.origin !== mainChain || !url.pathname.startsWith(service)) return null;
    const method = url.pathname.slice(service.length);
    return methods.has(method) ? method : null;
  }
  const prefix = url.origin === chain ? service : url.origin === origin ? "/lwd" + service : "";
  if (!prefix || !url.pathname.startsWith(prefix)) return null;
  const method = url.pathname.slice(prefix.length);
  return methods.has(method) ? method : null;
}

async function bounded(response, limit) {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw new Error("Tor response exceeds the wallet limit");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

export async function walletRpc(client, origin, msg, signal, ticket, network = "testnet") {
  let url, options, limit;
  if (msg.kind === "chain" && methods.has(msg.method) && msg.body instanceof Uint8Array
    && msg.body.length <= 2_100_000) {
    if (network === "mainnet" && (msg.method !== "GetLatestBlock" || msg.body.length !== 5 || msg.body.some(Boolean))) {
      throw new Error("Mainnet setup allows only the chain height");
    }
    url = (network === "mainnet" ? mainChain : chain) + service + msg.method;
    options = { method: "POST", headers: { "content-type": "application/grpc-web+proto", "x-grpc-web": "1" }, body: msg.body };
    limit = network === "mainnet" ? 4096 : 32 * 1024 * 1024;
  } else if (msg.kind === "group" && typeof msg.gid === "string" && groupId.test(msg.gid)
    && new URL(origin).protocol === "https:") {
    url = new URL("/api/tor-wallet/group/" + msg.gid, origin).href;
    options = { method: "GET", headers: { "x-zigs-wallet": "1" } };
    if (ticket && /^\d{1,12}\.[A-Za-z0-9_-]{43}$/.test(ticket)) options.headers["x-zigs-relay-ticket"] = ticket;
    if (msg.command !== null) {
      const registration = msg.command?.op === "register-writer" && /^[a-f0-9]{64}$/.test(msg.command.writeKey);
      let checked = msg.command;
      if (msg.command?.op === "authorized" && typeof msg.command.body === "string") {
        try { checked = JSON.parse(msg.command.body); } catch { throw new Error("Invalid group command"); }
      } else if (!registration) throw new Error("Relay write authorization required");
      const { op, path } = checked || {};
      if (!registration && network === "mainnet" && (op === "claim-broadcast" || !setupPath(msg.gid, path))) {
        throw new Error("This record is outside wallet setup");
      }
      const claim = op === "claim-broadcast" && typeof checked.token === "string"
        && /^[a-f0-9]{64}$/.test(checked.token);
      if (!registration && !claim && (!["set", "update", "acquire"].includes(op) || typeof path !== "string" ||
        !(path === "groups/" + msg.gid || path.startsWith("groups/" + msg.gid + "/")))) throw new Error("Invalid group command");
      const body = JSON.stringify(msg.command);
      if (new TextEncoder().encode(body).length > 300000) throw new Error("Group record too large");
      options.method = "POST"; options.body = body; options.headers["content-type"] = "application/json";
    }
    limit = 16 * 1024 * 1024;
  } else throw new Error("Unsupported Tor wallet operation");
  const res = await client.fetch(url, { ...options, signal, redirect: "error" });
  if (!res.ok) throw new Error("Wallet service unavailable");
  const headers = {};
  for (const key of ["content-type", "grpc-status", "grpc-message"]) {
    if (res.headers.has(key)) headers[key] = res.headers.get(key);
  }
  return { body: await bounded(res, limit), headers };
}

export function installWalletFetch(call, network = "testnet") {
  const native = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init), url = new URL(req.url);
    if (network === "private-mainnet" && url.href === location.origin + "/openglass-dist/file-setup-sol-worker.js" && req.method === "GET")
      return native(url.href,{redirect:"error",referrerPolicy:"no-referrer"});
    if ((url.href === location.origin + "/pkg/zigs_engine_bg.wasm" || (network !== "testnet"
      && url.href === location.origin + "/sol/wasm/sol_wasm_bg.wasm")) && req.method === "GET")
      return native(url.href, { credentials: "same-origin", redirect: "error", referrerPolicy: "no-referrer" });
    const method = chainMethod(req, location.origin, network);
    if (!method) throw new Error("This service is unavailable in the current Tor wallet session.");
    const body = await bounded(req, 2_100_000);
    req.signal.throwIfAborted();
    const res = await call({ kind: "chain", method, body }, req.signal);
    return new Response(res.body, { headers: res.headers, status: res.status ?? 200 });
  };
}
