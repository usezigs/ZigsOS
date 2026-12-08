import { PlanError, atomicAmount, termsFingerprint } from "./wallet-plan-model.js";
export function encodePaymentRequest(request) {
  validatePaymentRequest(request);
  const compact = [request.id, request.network === "mainnet" ? "m" : "t", request.address, request.amountAtomic];
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(compact)))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
export function androidPaymentRequestIntent(request, page) {
  const encoded = encodePaymentRequest(request);
  const { origin, pathname } = new URL(page);
  const fallback = encodeURIComponent(origin + pathname + "#request/" + encoded);
  return "intent://pay/request/" + encoded + "#Intent;scheme=zigs;package=app.zigs.android;"
    + "S.browser_fallback_url=" + fallback + ";end";
}
export function decodePaymentRequest(encoded) {
  if (typeof encoded !== "string" || encoded.length > 1800 || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new PlanError("invalid_request", "This payment request is invalid.");
  let value;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(encoded.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0)))); }
  catch { throw new PlanError("invalid_request", "This payment request could not be read."); }
  if (Array.isArray(value) && value.length === 4 && ["m", "t"].includes(value[1])) value = {
    version: 1, id: value[0], asset: "ZEC", route: "zec-shielded", network: value[1] === "m" ? "mainnet" : "testnet",
    address: value[2], amountAtomic: value[3], memo: "Zigs request " + value[0],
  };
  validatePaymentRequest(value); return value;
}
export function validatePaymentRequest(request) {
  if (!request || request.version !== 1 || !/^[a-f0-9]{32}$/.test(request.id) || request.asset !== "ZEC"
    || request.route !== "zec-shielded" || !["testnet", "mainnet"].includes(request.network)
    || typeof request.address !== "string" || request.address.length > 300
    || !/^(u1|utest1|uregtest1)[a-z0-9]{40,298}$/.test(request.address)
    || request.memo !== "Zigs request " + request.id) throw new PlanError("invalid_request", "Check the asset, shielded destination, and request reference.");
  if (atomicAmount(request.amountAtomic, { positive: true }) > 2_100_000_000_000_000n) throw new PlanError("invalid_request", "The requested ZEC amount exceeds the supported supply.");
  return request;
}
export async function requestProposalId(request, walletId) {
  return (await termsFingerprint({ purpose: "payment-request", request, walletId })).slice(0, 20);
}
export function paymentRequestStatus(request, received, { current = false } = {}) {
  validatePaymentRequest(request);
  if (!current) return { status: "unknown", message: "Refresh the receiving wallet before checking payment status." };
  const exactMatch = (tx) => Number.isSafeInteger(tx.value) && String(tx.value) === request.amountAtomic
    && tx.memos?.some((memo) => memo.status === "text" && memo.text === request.memo);
  const matches = received.filter((tx) => tx.confirmed === true && exactMatch(tx));
  if (matches.length) return { status: "paid", settlementId: matches[0].txid,
    duplicatePayments: matches.length > 1, message: matches.length > 1 ? "More than one matching payment was received." : "A confirmed matching payment was received." };
  if (received.some((tx) => tx.confirmed === false && exactMatch(tx))) {
    return { status: "unpaid", message: "Matching payment is confirming." };
  }
  return { status: "unpaid", message: "No confirmed matching payment found. Pending transfers or unread memos may delay status." };
}
