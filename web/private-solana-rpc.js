// The Tor frame reconstructs the endpoint from the verified cluster and the command.
import { CLUSTERS } from "./sol/clusters.js";

const indexReads = new Set([
  "getEncryptedUtxosByTags", "getShieldedTransactionsByTags", "getShieldedTransactionsByNullifiers",
  "getShieldedTransactionsBySignature", "getMerkleProofs", "getNonInclusionProofs", "getUserRecords",
]);
const rpcReads = new Set([
  "getGenesisHash", "getSlot", "getBalance", "getAccountInfo", "getMultipleAccounts",
  "getLatestBlockhash", "getBlockHeight", "getSignatureStatuses", "getTransaction",
  "getSignaturesForAddress", "getProgramAccounts", "getMinimumBalanceForRentExemption",
  "getFeeForMessage", "isBlockhashValid",
]);
export const keyFolder = "https://d3gbdb0egjwcw9.cloudfront.net/proving-keys/78751f5d1c591777/";
const invalid = () => { throw new Error("Unsupported private Solana request"); };

export function allowedSolanaRpc(path, rpc, payments) {
  if (rpc?.jsonrpc !== "2.0" || typeof rpc.method !== "string") return false;
  if (path !== "/") return indexReads.has(rpc.method) && path === "/v1/spr/" + rpc.method;
  if (rpcReads.has(rpc.method)) return true;
  if (!payments || !["simulateTransaction","sendTransaction"].includes(rpc.method)) return false;
  const [tx, options] = Array.isArray(rpc.params) ? rpc.params : [];
  if (options?.encoding !== "base64" || typeof tx !== "string" || tx.length > 5464 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(tx)) return false;
  const raw = atob(tx);
  // These wallets use SIMD-0385 v1. Signatures follow the compiled message, payer first.
  const signatures = raw.charCodeAt(1), first = raw.length - 64 * signatures;
  if (raw.charCodeAt(0) !== 0x81 || raw.length > 4096 || ![1,2].includes(signatures) || first < 40)
    return false;
  return rpc.method === "simulateTransaction" || ((options.skipPreflight === undefined || options.skipPreflight === false) &&
    raw.slice(first,first+64) !== "\0".repeat(64));
}

export function privateSolanaTarget(msg, key, cluster, payments) {
  if (!key || !Object.hasOwn(CLUSTERS,cluster)) return invalid();
  if (msg.kind === "proving-key") {
    if (msg.method !== "GET" || msg.body.length || !/^transfer_confidential_[1-68]_2\.zopro$/.test(msg.file))
      return invalid();
    const range = /^bytes=(\d{1,10})-(\d{1,10})$/.exec(msg.range);
    if (!range) return invalid();
    const size = Number(range[2]) - Number(range[1]) + 1;
    if (size < 1 || size > 8 * 1024 * 1024) return invalid();
    return {url:keyFolder + msg.file, options:{method:"GET",headers:{range:msg.range}},limit:size};
  }
  if (msg.kind !== "provider" || msg.method !== "POST" || msg.query || msg.body.length > 4_000_000)
    return invalid();
  const payload = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(msg.body));
  const batch = Array.isArray(payload), rows = batch ? payload : [payload];
  if (!rows.length || rows.length > 64 || !rows.every(row => allowedSolanaRpc(msg.path,row,payments && !batch)))
    return invalid();
  return {url:"https://" + CLUSTERS[cluster].host + msg.path + "?api-key=" + encodeURIComponent(key),
    options:{method:"POST",headers:{"content-type":"application/json"},body:msg.body},limit:32<<20};
}
