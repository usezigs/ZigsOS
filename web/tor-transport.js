import { snapshotRequest } from "./tor-business-read.js";
import { publicSolAddress } from "./recipients.js";

// Only public network data crosses this interface. It has no native fetch fallback.
export function validGateway(value) {
  if (typeof value !== "string" || value.length > 160) return false;
  const match = /^(\[[a-fA-F0-9:]+\]|(?:\d{1,3}\.){3}\d{1,3}):([1-9]\d{0,4}):(uEi[A-Za-z0-9_-]{44})$/.exec(value);
  if (!match || Number(match[2]) > 65535) return false;
  try {
    if (new URL("https://" + match[1]).hostname !== match[1].toLowerCase()) return false;
    const hash = atob(match[3].slice(1).replaceAll("-", "+").replaceAll("_", "/"));
    return hash.length === 34 && hash.charCodeAt(0) === 18 && hash.charCodeAt(1) === 32;
  } catch { return false; }
}

async function readBytes(response, limit) {
  if (!response.ok || !response.body) throw new Error("Service unavailable");
  const reader = response.body.getReader(), data = new Uint8Array(limit);
  let used = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return data.subarray(0, used);
      if (value.length > limit - used) throw new Error("Response too large");
      data.set(value, used); used += value.length;
    }
  } finally { await reader.cancel().catch(() => {}); }
}
const readJson = async (response) => JSON.parse(new TextDecoder().decode(await readBytes(response, 8192)));

export async function verifyExit(client, signal) {
  const body = await readJson(await client.fetch("https://check.torproject.org/api/ip", { signal, redirect: "error" }));
  if (body.IsTor !== true) throw new Error("Tor exit unverified");
}

// GetLatestBlock returns one binary gRPC-web data frame containing a protobuf BlockID,
// followed by a successful gRPC trailer. Height is field 1 and hash is field 2.
export function blockHeight(bytes, headerStatus) {
  let height = 0, offset = 0, ended = false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (offset + 5 <= bytes.length) {
    const flag = bytes[offset], length = view.getUint32(offset + 1);
    offset += 5;
    if (length > bytes.length - offset || ended) throw new Error("Invalid block response");
    const frame = bytes.subarray(offset, offset + length); offset += length;
    if (flag === 128) {
      const statuses = new TextDecoder().decode(frame).split("\r\n").filter((v) => /^grpc-status:/i.test(v));
      if (statuses.length !== 1 || !/^grpc-status:\s*0\s*$/i.test(statuses[0])) throw new Error("Block query failed");
      ended = true; continue;
    }
    if (flag !== 0 || height || frame[0] !== 8) throw new Error("Invalid block ID");
    let i = 1, shift = 0;
    for (; i < frame.length && shift <= 49; i++, shift += 7) {
      const byte = frame[i]; height += (byte & 127) * 2 ** shift;
      if (byte < 128) break;
    }
    if (i >= frame.length || frame[i] >= 128 || !Number.isSafeInteger(height) || height <= 0) throw new Error("Invalid height");
    // A hash, when provided, is exactly 32 bytes.
    if (++i !== frame.length && !(frame[i] === 18 && frame[i + 1] === 32 && frame.length === i + 34)) throw new Error("Invalid block hash");
  }
  if (offset !== bytes.length || !height || (headerStatus !== null && headerStatus !== "0") || (!ended && headerStatus !== "0")) throw new Error("Incomplete block response");
  return height;
}

export async function readZcash(client, signal) {
  const url = "https://zcash-testnet.chainsafe.dev/cash.z.wallet.sdk.rpc.CompactTxStreamer/GetLatestBlock";
  const response = await client.fetch(url, { method: "POST", signal, redirect: "error",
    headers: { "content-type": "application/grpc-web+proto", "x-grpc-web": "1" }, body: new Uint8Array(5) });
  if (!/^application\/grpc-web(?:\+proto)?(?:;|$)/i.test(response.headers.get("content-type") || "")) throw new Error("Invalid Zcash response");
  return blockHeight(await readBytes(response, 4096), response.headers.get("grpc-status"));
}

export const PUBLIC_TEST_ACCOUNT = "11111111111111111111111111111111";
export async function readSolana(client, signal, account = PUBLIC_TEST_ACCOUNT) {
  if (typeof account !== "string" || !publicSolAddress(account)) throw new Error("Invalid public address");
  const response = await client.fetch("https://api.devnet.solana.com", { method: "POST", signal, redirect: "error",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0",
      id: 1, method: "getBalance", params: [account, { commitment: "finalized" }] }) });
  const body = await readJson(response);
  if (body.jsonrpc !== "2.0" || body.id !== 1 || body.error || !Number.isSafeInteger(body.result?.value)
    || body.result.value < 0 || !Number.isSafeInteger(body.result.context?.slot) || body.result.context.slot < 1) throw new Error("Invalid Solana response");
  return body.result.value;
}

export async function readBusiness(client, signal, origin, authorization) {
  const { url, headers } = snapshotRequest(origin, authorization);
  const res = await client.fetch(url, { method: "GET", headers, signal, redirect: "error" });
  const { assignedWalletCount } = await readJson(res);
  if (!Number.isSafeInteger(assignedWalletCount) || assignedWalletCount < 0) throw new Error("Invalid Business access count");
  return assignedWalletCount;
}

export async function testRelay(client, signal, origin, operation, previous) {
  if (new URL(origin).protocol !== "https:" || !["snapshot", "wait", "pulse"].includes(operation)) throw new Error("Invalid devnet relay");
  const headers = { "x-zigs-tor-probe": "1" };
  if (operation === "wait") {
    if (previous !== "empty" && !/^[a-f0-9]{32}$/.test(previous)) throw new Error("Invalid cursor");
    headers["x-zigs-after-pulse"] = previous;
  }
  const res = await client.fetch(new URL("/api/tor-devnet/relay", origin).href,
    { method: operation === "pulse" ? "POST" : "GET", signal, headers, redirect: "error" });
  const data = await readJson(res);
  if (data.timeout === true && operation === "wait") return previous;
  if (data.pulse !== "empty" && !/^[a-f0-9]{32}$/.test(data.pulse)) throw new Error("Unexpected relay response");
  return data.pulse;
}

// LightdInfo.chainName is protobuf field 4. Parse the one unary gRPC-web message and
// its status, skipping other length-delimited and integer fields in LightdInfo.
function mainnetLightd(bytes, status) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 5 || bytes[0] !== 0) return false;
  const end = 5 + view.getUint32(1);
  if (end > bytes.length || (status !== null && status !== "0")) return false;
  if (end === bytes.length) { if (status !== "0") return false; }
  else {
    if (end + 5 > bytes.length || bytes[end] !== 128 || end + 5 + view.getUint32(end + 1) !== bytes.length) return false;
    const trailers = new TextDecoder().decode(bytes.subarray(end + 5)).split("\r\n");
    const codes = trailers.filter(row => /^grpc-status:/i.test(row));
    if (codes.length !== 1 || !/^grpc-status:\s*0\s*$/i.test(codes[0])) return false;
  }
  let pos = 5, name;
  function integer() {
    let value = 0;
    for (let shift = 0; shift <= 49 && pos < end; shift += 7) {
      const b = bytes[pos++]; value += (b & 127) * 2 ** shift;
      if (b < 128 && Number.isSafeInteger(value)) return value;
    }
    throw new Error("Invalid network response");
  }
  while (pos < end) {
    const tag = integer();
    if (tag === 0) return false;
    if (tag % 8 === 0) { integer(); continue; }
    if (tag % 8 !== 2) return false;
    const length = integer();
    if (length > end - pos) return false;
    if (tag === 34) {
      if (name !== undefined) return false;
      name = new TextDecoder().decode(bytes.subarray(pos, pos + length));
    }
    pos += length;
  }
  return name === "main";
}

export async function verifyMainnetSetup(client, signal, origin, ticket, checking = () => {}) {
  checking("relay");
  if (new URL(origin).protocol !== "https:" || !/^\d{1,12}\.[A-Za-z0-9_-]{43}$/.test(ticket || "")) {
    throw new Error("An authenticated HTTPS relay is required");
  }
  const opts = { signal, redirect: "error" };
  const relay = await readJson(await client.fetch(origin + "/api/tor-wallet/ready", {
    ...opts, headers: { "x-zigs-wallet": "1", "x-zigs-relay-ticket": ticket },
  }));
  if (relay.network !== "mainnet" || relay.setup !== true) throw new Error("Mainnet relay unavailable");
  checking("zcash");
  await verifyZcashMainnet(client, signal);
  checking("solana");
  await verifySolanaMainnet(client, signal);
}
export async function verifyZcashMainnet(client, signal) {
  const opts = { signal, redirect: "error" };
  const info = await client.fetch("https://zcash-mainnet.chainsafe.dev/cash.z.wallet.sdk.rpc.CompactTxStreamer/GetLightdInfo", {
    ...opts, method: "POST", headers: { "content-type": "application/grpc-web+proto", "x-grpc-web": "1" },
    body: new Uint8Array(5),
  });
  if (!/^application\/grpc-web(?:\+proto)?(?:;|$)/i.test(info.headers.get("content-type") || "")
    || !mainnetLightd(await readBytes(info, 8192), info.headers.get("grpc-status"))) throw new Error("Zcash mainnet unverified");
}

async function verifySolanaMainnet(client, signal) {
  const endpoints = ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"];
  for (const endpoint of endpoints) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(15000);
    let reply;
    try {
      reply = await readJson(await client.fetch(endpoint, {
        method: "POST", headers: { "content-type": "application/json" }, redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getGenesisHash" }),
      }));
    } catch { continue; }
    if (reply?.error && reply.result === undefined) continue;
    if (reply?.jsonrpc !== "2.0" || reply.id !== 1 || reply.error ||
      reply.result !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw new Error("Solana mainnet unverified");
    return;
  }
  throw new Error("Solana mainnet unavailable");
}
