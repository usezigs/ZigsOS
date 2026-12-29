// The isolated Tor frame reconstructs every destination. No caller supplies an upstream URL.
import { verifyExit, verifyZcashMainnet } from "./tor-transport.js";
import { CLUSTERS } from "./sol/clusters.js";
import { privateSolanaTarget } from "./private-solana-rpc.js";
import { chainMethod } from "./tor-wallet-rpc.js";
import { MAILBOX_PACKET_LIMIT, mailboxOrigins, mailboxTag } from "./wallet-mailbox.js";

const zcash = "https://zcash-mainnet.chainsafe.dev/cash.z.wallet.sdk.rpc.CompactTxStreamer/";
const solana = "https://" + CLUSTERS.mainnet.host;
const maxBody = 4_000_000;
const json = { "content-type": "application/json" };

export async function privateNetworks(client, signal, key, checking = () => {}) {
  checking("exit");
  await verifyExit(client, signal);
  checking("zcash");
  await verifyZcashMainnet(client, signal);
  if (!key) return false;
  checking("solana");
  const r = await client.fetch(solana + "/?api-key=" + encodeURIComponent(key), {
    signal, redirect:"error", method:"POST", headers:json,
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getGenesisHash"}),
  });
  if (!r.ok || r.headers.get("content-length") > 8192) throw new Error("Solana unavailable");
  const reply = JSON.parse(new TextDecoder().decode(await readLimited(r,8192)));
  if (reply.id !== 1 || reply.error || reply.result !== CLUSTERS.mainnet.genesis) throw new Error("Wrong network");
  // Match the local prover's deployment pin and the wallet's approval program. A provider
  // without shielded reads still serves ordinary RPC reads.
  return privateSolanaReady(client,signal,key).catch(() => false);
}

const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
async function privateSolanaReady(client,signal,key) {
  async function rpc(method,params,path="/") {
    const body = new TextEncoder().encode(JSON.stringify({jsonrpc:"2.0",id:1,method,params}));
    const target = privateSolanaTarget({kind:"provider",method:"POST",path,body},key,"mainnet",false);
    const res = await privateRequest(client,target,signal);
    if (res.status !== 200) throw new Error();
    const envelope = JSON.parse(new TextDecoder().decode(res.body));
    if (envelope.id !== 1 || envelope.error || !envelope.result) throw new Error();
    return envelope.result;
  }
  const programData = "CMV9fRyA66cwi1ce4bynyXR9zDU7f99gXZWCUNesp8xr";
  const config = {encoding:"base64",commitment:"confirmed",dataSlice:{offset:4,length:8}};
  const accounts = await rpc("getMultipleAccounts",[[CLUSTERS.mainnet.program,programData],config]);
  const [approval,pool] = accounts.value;
  if (!approval?.executable || approval.owner !== loader || pool?.owner !== loader) return false;
  const bytes = Uint8Array.from(atob(pool.data[0]), c => c.charCodeAt(0));
  if (bytes.length !== 8 || new DataView(bytes.buffer).getBigUint64(0,true) !== 484623741n) return false;
  const method = "getEncryptedUtxosByTags";
  const indexed = await rpc(method,{tags:["11111111111111111111111111111111"],limit:1},"/v1/spr/"+method);
  return Number.isSafeInteger(indexed.context?.slot) && Array.isArray(indexed.data);
}

async function readLimited(res, limit) {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader(), chunks = [];
  let length = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) throw new Error("Response too large");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk,at); at += chunk.length; }
  return bytes;
}

export function privateTarget(msg, key, payments = false, mailboxes = []) {
  if (!msg || !(msg.body instanceof Uint8Array) ||
    msg.body.length > (["peer", "mailbox"].includes(msg.kind) ? MAILBOX_PACKET_LIMIT : maxBody)) throw new Error("Invalid request");
  const post = { body:msg.body, method:"POST" };
  if (msg.kind === "peer" && /^[0-9a-f]{64}$/.test(msg.path)) {
    const url = "https://ppng.io/" + msg.path;
    if (msg.method === "GET" && !msg.body.length) return {url,options:{},limit:24_000_000};
    if (msg.method === "POST" && msg.body.length)
      return {url,options:{...post,headers:{"content-type":"application/octet-stream"}},limit:8192};
  }
  if (msg.kind === "mailbox" && mailboxOrigins(mailboxes) && Number.isInteger(msg.mailbox) &&
    msg.mailbox >= 0 && msg.mailbox < mailboxes.length &&
    typeof msg.slot === "string" && /^[0-9a-f]{64}$/.test(msg.slot)) {
    const url = mailboxes[msg.mailbox] + "/v1/packet";
    const headers = { authorization: "Bearer " + msg.slot };
    const { method } = msg;
    const options = { method, headers, anonOptions: { isolationKey: "wallet-mailbox-" + msg.mailbox } };
    if (!msg.body.length && method === "GET" && (msg.tag === undefined || mailboxTag(msg.tag))) {
      if (msg.tag) headers["if-none-match"] = msg.tag;
      return { url, options, limit: MAILBOX_PACKET_LIMIT, etag: true };
    }
    if (!msg.body.length && method === "HEAD" && msg.tag === undefined)
      return { url, options, limit: 0, etag: true };
    if (msg.body.length && method === "PUT" && (msg.tag === "*" || mailboxTag(msg.tag))) {
      headers[msg.tag === "*" ? "if-none-match" : "if-match"] = msg.tag;
      headers["content-type"] = "application/octet-stream";
      return { url, options: { ...options, body: msg.body }, limit: 0, etag: true };
    }
  }
  if (msg.kind === "chain" && typeof msg.method === "string") {
    const url = zcash + msg.method;
    if (chainMethod(new Request(url,{method:"POST"}),"","private-mainnet") === msg.method)
      return { url, options:{...post,headers:{"content-type":"application/grpc-web+proto","x-grpc-web":"1"}}, limit:32<<20 };
  }
  if (msg.kind === "provider" || msg.kind === "proving-key")
    return privateSolanaTarget(msg,key,"mainnet",payments);
  throw new Error("Unsupported private wallet request");
}

export async function privateRequest(client, {url,options,limit,etag}, signal) {
  const res = await client.fetch(url,{...options,signal,redirect:"error"});
  if (etag && (res.redirected || (res.status >= 300 && res.status < 400 && res.status !== 304)))
    throw new Error("Approval delivery redirected.");
  const headers = {};
  for (const name of ["content-type","grpc-status"]) {
    if (res.headers.has(name)) headers[name] = res.headers.get(name);
  }
  if (etag && mailboxTag(res.headers.get("etag"))) headers.etag = res.headers.get("etag");
  return {status:res.status,body:await readLimited(res,limit),headers};
}
