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
