import assert from "node:assert/strict";
import { base58 } from "../../web/sol/docs.js";
import { getLasoCardPricing, getLasoUnsignedCardQuote, normalizeLasoCardPricing,
  LASO_CARD_PRODUCT, LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from "../src/laso-card-quotes.js";

const payTo = base58("31".repeat(32)), feePayer = base58("32".repeat(32));
const other = base58("33".repeat(32)), now = 1_800_000_000_000;
const face = 525;
const resource = "https://laso.finance/get-card?amount=5.25";
const product = { product: LASO_CARD_PRODUCT, route: "/get-card", amount_currencies: ["USD"],
  min_amount: 5, max_amount: 1000, fee_rate: 0, min_fee: 0 };
const priceFeed = { products: [{ product: "other_prepaid_card" }, product] };
const pricing = normalizeLasoCardPricing(priceFeed);
const policy = { pricing, payToAllowlist: [payTo], feePayerAllowlist: [feePayer], now: () => now };
const exact = { scheme: "exact", network: LASO_SOLANA_NETWORK, amount: "5250000",
  asset: LASO_SOLANA_USDC, payTo, maxTimeoutSeconds: 300, extra: { feePayer } };
const challenge = { x402Version: 2, resource: { url: resource, mimeType: "application/json",
  description: "Example card quote" }, accepts: [
  { scheme: "exact", network: "eip155:8453", amount: "5250000" }, exact,
], extensions: { bazaar: { info: { example: {} }, schema: {} } } };
const payload = (body) => Buffer.from(JSON.stringify(body), "utf8").toString("base64");
const responseWith = (body = challenge, headers = {}) => new Response(null, {
  status: 402, headers: { "payment-required": payload(body), ...headers },
});
const shows = (code) => (error) => error?.code === code;
const modified = (change, body = challenge) => {
  const copy = structuredClone(body);
  change(copy);
  return copy;
};

function unsignedRequest(url, init, expectedUrl) {
  assert.equal(url, expectedUrl);
  assert.equal(init.method, "GET");
  assert.equal(init.redirect, "error");
  assert.equal(init.credentials, "omit");
  assert.equal(init.referrerPolicy, "no-referrer");
  assert.equal(init.cache, "no-store");
  assert.ok(init.signal instanceof AbortSignal);
  assert.deepEqual([...new Headers(init.headers)], [["accept", "application/json"]]);
  assert.equal(init.body, undefined);
}

assert.deepEqual(await getLasoCardPricing({ fetchFn: async (url, init) => {
  unsignedRequest(url, init, "https://laso.finance/get-pricing");
  return Response.json(priceFeed);
} }), { product: LASO_CARD_PRODUCT, minCents: 500, maxCents: 100_000, providerFeeUsdcAtomic: "0" });
assert.equal(normalizeLasoCardPricing({ products: [{ ...product, min_amount: "5.25" }] }).minCents, 525);
for (const bad of [
  { products: [] }, { products: [product, product] },
  { products: [{ ...product, route: "/order-intl-card" }] },
  { products: [{ ...product, amount_currencies: ["CAD"] }] },
  { products: [{ ...product, fee_rate: 0.001 }] },
  { products: [{ ...product, min_fee: 0.01 }] },
  { products: [{ ...product, min_amount: 5.251 }] },
  { products: [{ ...product, min_amount: 0 }] },
  { products: [{ ...product, min_amount: [5] }] },
  { products: [{ ...product, max_amount: 4 }] },
]) assert.throws(() => normalizeLasoCardPricing(bad), shows("pricing_invalid"));

let cancelled = false;
const huge = new ReadableStream({
  pull(controller) { controller.enqueue(new Uint8Array(40 * 1024)); },
  cancel() { cancelled = true; },
});
await assert.rejects(() => getLasoCardPricing({
  fetchFn: async () => new Response(huge, { headers: { "content-type": "application/json" } }),
}), shows("pricing_invalid"));
assert.ok(cancelled, "an oversized streaming response is cancelled");
for (const badResponse of [
  new Response("not-json", { headers: { "content-type": "application/json" } }),
  new Response(JSON.stringify(priceFeed), { headers: { "content-type": "text/plain" } }),
  new Response(JSON.stringify(priceFeed), { headers: {
    "content-type": "application/json", "content-length": "65537",
  } }),
  Response.redirect("https://example.invalid/get-pricing"),
]) await assert.rejects(() => getLasoCardPricing({ fetchFn: async () => badResponse }), shows("pricing_invalid"));

const unsigned = await getLasoUnsignedCardQuote(face, { ...policy, fetchFn: async (url, init) => {
  unsignedRequest(url, init, resource);
  return responseWith();
} });
assert.deepEqual(unsigned, {
  x402Version: 2, product: LASO_CARD_PRODUCT, faceCents: face, providerFeeUsdcAtomic: "0",
  resourceUrl: resource, scheme: "exact", network: LASO_SOLANA_NETWORK, asset: LASO_SOLANA_USDC,
  paymentUsdcAtomic: "5250000", payTo, feePayer, maxTimeoutSeconds: 300, validUntil: now + 300_000,
});
assert.ok(Object.isFrozen(unsigned));

const whole = modified((copy) => {
  copy.resource.url = "https://laso.finance/get-card?amount=5";
  copy.accepts[1].amount = "5000000";
  copy.accepts[1].extra.recentBlockhash = other;
});
const wholeQuote = await getLasoUnsignedCardQuote(500, { ...policy, fetchFn: async (url, init) => {
  unsignedRequest(url, init, whole.resource.url);
  return responseWith(whole, { age: "0" });
} });
assert.equal(wholeQuote.recentBlockhash, other);

let requests = 0;
const counted = async () => { requests++; return responseWith(); };
for (const amount of [499, 100_001, 5.25, Infinity, "525"]) {
  await assert.rejects(getLasoUnsignedCardQuote(amount, { ...policy, fetchFn: counted }), shows("amount_out_of_range"));
}
await assert.rejects(getLasoUnsignedCardQuote(face, { ...policy, pricing: null, fetchFn: counted }), shows("pricing_invalid"));
for (const options of [
  { payToAllowlist: [] }, { feePayerAllowlist: [] }, { feePayerAllowlist: [new Array(32).fill(0)] },
  { payToAllowlist: ["11111111111111111111111111111111"] },
]) await assert.rejects(getLasoUnsignedCardQuote(face, { ...policy, ...options, fetchFn: counted }), shows("party_policy_missing"));
assert.equal(requests, 0, "invalid inputs and allowlists cause no outbound request");

for (const edit of [
  (b) => { b.x402Version = 1; },
  (b) => { delete b.resource; },
  (b) => { b.resource.url = "https://laso.finance/get-card"; },
  (b) => { b.resource.url = resource + "&amount=5.25"; },
  (b) => { b.resource.url = "https://laso.finance@elsewhere.invalid/get-card?amount=5.25"; },
  (b) => { b.resource.url = resource + "#amount=5.25"; },
  (b) => {
    const url = new URL(resource);
    url.username = "example";
    b.resource.url = url.href;
  },
  (b) => { b.resource.url = "https://laso.finance/get-card?amount=5.26"; },
  (b) => { b.resource.url = "https://laso.finance/order-intl-card?amount=5.25"; },
  (b) => { b.accepts.push({ ...exact }); },
  (b) => { b.accepts[1].network = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1"; },
  (b) => { b.accepts[1].scheme = "upto"; },
  (b) => { b.accepts[1].asset = other; },
  (b) => { b.accepts[1].amount = 5250000; },
  (b) => { b.accepts[1].amount = "5250001"; },
  (b) => { b.accepts[1].amount = "5249999"; },
  (b) => { b.accepts[1].extra.feePayer = "malformed"; },
  (b) => { b.accepts[1].extra.recentBlockhash = "malformed"; },
  (b) => { b.accepts[1].extra.memo = "unrecognized policy"; },
  (b) => { b.accepts[1].extra.paymentFlow = "settle"; },
  (b) => { b.accepts[1].maxTimeoutSeconds = 301; },
  (b) => { b.accepts[1].maxTimeoutSeconds = 0; },
  (b) => { b.extensions.unrecognized = {}; },
]) {
  await assert.rejects(getLasoUnsignedCardQuote(face, {
    ...policy, fetchFn: async () => responseWith(modified(edit)),
  }), shows("challenge_invalid"));
}

for (const edit of [
  (b) => { b.accepts[1].payTo = other; },
  (b) => { b.accepts[1].extra.feePayer = other; },
]) {
  await assert.rejects(getLasoUnsignedCardQuote(face, {
    ...policy, fetchFn: async () => responseWith(modified(edit)),
  }), shows("party_not_allowed"));
}

const badChallengeResponses = [
  new Response(JSON.stringify(challenge), { status: 402 }),
  new Response(null, { status: 402, headers: { "x-payment-required": payload(challenge) } }),
  new Response(null, { status: 402, headers: { "payment-required": "bad, values" } }),
  new Response(null, { status: 402, headers: { "payment-required": "A".repeat(17 * 1024) } }),
  Response.redirect("https://example.invalid/get-card?amount=5.25"),
  Response.json(challenge, { status: 200 }),
  responseWith(challenge, { age: "1" }),
];
for (const bad of badChallengeResponses) {
  await assert.rejects(getLasoUnsignedCardQuote(face, { ...policy, fetchFn: async () => bad }),
    shows("challenge_invalid"));
}
for (const end of [now - 1, now + 300_000, NaN]) {
  let reads = 0;
  await assert.rejects(getLasoUnsignedCardQuote(face, {
    ...policy, fetchFn: async () => responseWith(), now: () => ++reads === 1 ? now : end,
  }), shows("challenge_invalid"));
}

console.log("Laso card quotes: unsigned scope, bounded reads, exact terms and fail-closed policy passed");
