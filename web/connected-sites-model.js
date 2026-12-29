import { isSiteAddress } from "./site-codec.js";

export const SITE_FEATURES = Object.freeze(["solana:signAndSendTransaction", "zigs:prepareTransfer"]);
export const SITE_CHAIN = "solana:mainnet";
export function siteOrigin(text) {
  const url = new URL(text);
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:"))
    || url.username || url.password || url.origin === "null" || url.hostname.length > 253)
    throw new Error("Use an HTTPS origin, or HTTP on localhost for development.");
  return url.origin;
}
const object = v => !!v && typeof v === "object" && !Array.isArray(v);
function shape(value, names) {
  if (!object(value) || Object.keys(value).some(k => !names.includes(k))) throw new Error("Unsupported request fields.");
}
export function siteRequest(method, params = {}) {
  if (method === "connect") {
    shape(params, ["silent"]);
    if (params.silent !== undefined && typeof params.silent !== "boolean") throw new Error("Invalid connection request.");
  } else if (method === "disconnect") shape(params, []);
  else if (method === "prepareTransfer") {
    shape(params, ["asset", "recipient", "amount", "account", "chain"]);
    if (!["sol", "usdc"].includes(params.asset) || !isSiteAddress(params.recipient)
      || typeof params.amount !== "string" || !/^(?:0|[1-9][0-9]{0,19})(?:\.[0-9]{1,9})?$/.test(params.amount))
      throw new Error("Enter a SOL or USDC transfer with an exact decimal amount and recipient address.");
  } else if (method === "signAndSendTransaction") {
    shape(params, ["transaction", "account", "chain"]);
    if (typeof params.transaction !== "string" || params.transaction.length > 5464
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(params.transaction)) throw new Error("Invalid transaction bytes.");
  } else throw new Error("This wallet does not support this signing method.");
  if (["prepareTransfer", "signAndSendTransaction"].includes(method)
    && (params.chain !== SITE_CHAIN || !isSiteAddress(params.account))) throw new Error("Choose the connected Solana Mainnet account.");
  return { method, params: structuredClone(params) };
}
export function readSiteGrant(value, gid) {
  if (!object(value) || Object.keys(value).some(k => !["origin", "walletId", "address", "chain", "siteOnly", "at"].includes(k))
    || value.walletId !== gid || siteOrigin(value.origin) !== value.origin || value.chain !== SITE_CHAIN
    || !isSiteAddress(value.address) || typeof value.siteOnly !== "boolean" || !Number.isSafeInteger(value.at) || value.at <= 0)
    throw new Error("The connected-site record is damaged. Its saved copy was kept.");
  return structuredClone(value);
}
export function grantAllows(grant, request, account) {
  return grant && grant.address === account && request.params.account === account && request.params.chain === grant.chain;
}
