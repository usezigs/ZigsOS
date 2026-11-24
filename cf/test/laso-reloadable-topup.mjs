import assert from "node:assert/strict";
import { test } from "node:test";
import { base58 } from "../../web/sol/docs.js";
import { createLasoReloadableTopUp, LASO_RELOADABLE_TOP_UP } from "../src/laso-reloadable-topup.js";
import { LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from "../src/laso-card-quotes.js";

const payer = base58("31".repeat(32)), payTo = base58("32".repeat(32)), feePayer = base58("33".repeat(32));
const signature = base58("34".repeat(64)), otherSignature = base58("35".repeat(64));
const transactionMessage = Uint8Array.of(0x80, 1, 2, 3), instant = 1_800_000_000_000;
const ownerId = "owner:fixture", session = { ownerId, sessionId: "session:fixture" };
const resource = "https://laso.finance/fund-card-balance?amount=5.25";
const history = "https://laso.finance/list-card-transactions?limit=20";
const issuer = "https://laso.finance/get-card-issuer-status";
const idToken = "fixture.bearer.token", faceCents = 525, topUpId = "topup:fixture";
const paymentUsdcAtomic = "5250000", encode = (body) => Buffer.from(JSON.stringify(body)).toString("base64");
const exact = { scheme: "exact", network: LASO_SOLANA_NETWORK, asset: LASO_SOLANA_USDC,
  amount: paymentUsdcAtomic, payTo, maxTimeoutSeconds: 300, extra: { feePayer } };
const quote = { x402Version: 2, resource: { url: resource }, accepts: [exact] };
const challenge = { id: "challenge:fixture", payee: payTo, feePayer, amountUsdcAtomic: paymentUsdcAtomic,
  validUntil: instant + 300_000 };
const order = { id: "order:fixture", state: "dispatching", ownerId, payer, faceCents, paymentUsdcAtomic,
  providerFeeUsdcAtomic: "0", dispatchId: "dispatch:fixture", challenge };
const proof = { payer, dispatchId: order.dispatchId, challengeId: challenge.id, transactionMessage, resourceUrl: resource,
  paymentSignature: encode({ x402Version: 2, resource: { url: resource }, accepted: exact,
    payload: { transaction: Buffer.from([2, ...new Uint8Array(128), ...transactionMessage]).toString("base64") } }) };
const expected = { ownerId, payer, faceCents, proof };
const historyRow = { top_up_id: topUpId, status: "credited", amount: 5.25, payer_address: payer,
  payment_network: "solana", payment_transaction_hash: signature, balance_after: 9999, failure_reason: "hidden body value" };
const paid = { top_up_id: topUpId, status: "paid", funded_usd: 5.25, deposit_address: "0x" + "ab".repeat(20),
  network: "base", asset: "USDC", payment_network: "solana" };
const paymentResponse = { success: true, network: LASO_SOLANA_NETWORK, transaction: signature, payer };
const quoteResponse = (terms = quote, headers = {}) => new Response(null, { status: 402, headers: {
  "payment-required": encode(terms), ...headers,
} });
const shield = (links = {}) => new Response(JSON.stringify({ status: "linked", ...links }), {
  headers: { "content-type": "application/json" },
});

function fixture(options = {}) {
  const requests = [], finality = [];
  const service = createLasoReloadableTopUp({ ownership: { getLink: async () => ({ ownerId, payer }) },
    credentials: { readForService: async () => ({ idToken, expiresAt: instant + 60_000, refreshToken: "fixture refresh" }) },
    payToAllowlist: [payTo], feePayerAllowlist: [feePayer], now: () => instant,
    verifyFinalizedPayment: async ({ signature: candidate, proof: dispatched }) => {
      finality.push(candidate);
      return candidate === signature && dispatched.transactionMessage === transactionMessage;
    },
    fetchFn: async (url, init) => {
      requests.push([url, init]);
      if (url === issuer) return shield(options.link);
      if (url === history) return Response.json({ top_ups: options.rows ?? [historyRow], transactions: [] });
      assert.equal(url, resource);
      if (init.headers["PAYMENT-SIGNATURE"]) return Response.json(paid, { headers: { "payment-response": encode(paymentResponse) } });
      return quoteResponse();
    }, ...options.services,
  });
  return { service, requests, finality };
}

const errorCode = (code) => (error) => error?.code === code && !error.message.includes(idToken);

test("requests an issuer-scoped reloadable quote without payment or bearer headers", async () => {
  const { service, requests } = fixture();
  const terms = await service.quote(session, faceCents);
  assert.deepEqual(terms, { x402Version: 2, product: LASO_RELOADABLE_TOP_UP, faceCents, providerFeeUsdcAtomic: "0",
    resourceUrl: resource, scheme: "exact", network: LASO_SOLANA_NETWORK, asset: LASO_SOLANA_USDC,
    paymentUsdcAtomic, payTo, feePayer, maxTimeoutSeconds: 300, validUntil: instant + 300_000 });
  assert.ok(Object.isFrozen(terms));
  assert.deepEqual(requests.map(([url, init]) => [url, init.headers]), [
    [issuer, { accept: "application/json", authorization: "Bearer " + idToken }],
    [resource, { accept: "application/json" }],
  ]);
  for (const [, init] of requests) {
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.equal(init.cache, "no-store");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.equal(init.body, undefined);
    assert.ok(init.signal instanceof AbortSignal);
  }
});

test("reports gated issuer setup without projecting identity links, codes, or contacts", async () => {
  const { service, requests } = fixture({ link: { status: "kyc_required", sent_to: "private contact",
    kyc_url: "https://example.invalid/identity-token", note: "private status" } });
  assert.deepEqual(await service.readIssuerStatus(session), { status: "kyc_required",
    setupUrl: "https://laso.finance/agent/dashboard/verified/card" });
  await assert.rejects(service.quote(session, faceCents), errorCode("issuer_link_required"));
  assert.deepEqual(requests.map(([url]) => url), [issuer, issuer]);
  assert.deepEqual(await fixture().service.readIssuerStatus(session), { status: "linked" });
});

test("rejects substituted product, parties, terms and cached or redirected challenges", async () => {
  for (const [change, code] of [
    [(body) => { body.resource.url = "https://laso.finance/get-card?amount=5.25"; }, "challenge"],
    [(body) => { body.resource.url += "&amount=5.25"; }, "challenge"],
    [(body) => { body.accepts[0].amount = "5250001"; }, "challenge"],
    [(body) => { body.accepts[0].payTo = payer; }, "challenge"],
    [(body) => { body.accepts.push(body.accepts[0]); }, "challenge"],
    [(body) => { body.extensions = { extra: {} }; }, "challenge"],
  ]) {
    const body = structuredClone(quote);
    change(body);
    const { service } = fixture({ services: { fetchFn: async (url) => url === issuer ? shield() : quoteResponse(body) } });
    await assert.rejects(service.quote(session, faceCents), errorCode(code));
  }
  for (const response of [quoteResponse(quote, { age: "1" }), Response.redirect("https://example.invalid")]) {
    const { service } = fixture({ services: { fetchFn: async (url) => url === issuer ? shield() : response } });
    await assert.rejects(service.quote(session, faceCents), errorCode("unavailable"));
  }
});

test("the claimed payment is sent once and its acknowledgement shows no credited balance", async () => {
  const { service, requests, finality } = fixture();
  assert.deepEqual(await service.sendTopUp(session, { order: { ...order, state: "paymentReview" }, proof }), { status: "notSent" });
  assert.deepEqual(await service.sendTopUp(session, { order, proof: { ...proof, resourceUrl: resource + "&twice=1" } }), { status: "notSent" });
  assert.deepEqual(await service.sendTopUp(session, { order, proof: { ...proof, dispatchId: "dispatch:other" } }), { status: "notSent" });
  assert.equal(requests.length, 0);
  assert.deepEqual(await service.sendTopUp(session, { order, proof }), { topUpId, paymentSignature: signature });
  assert.deepEqual(requests.map(([url, init]) => [url, init.headers]), [
    [resource, { accept: "application/json", "PAYMENT-SIGNATURE": proof.paymentSignature }],
  ]);
  assert.deepEqual(finality, []);

  let calls = 0;
  const interrupted = fixture({ services: { fetchFn: async () => { calls++; throw new Error(idToken); } } });
  assert.equal(await interrupted.service.sendTopUp(session, { order, proof }), null);
  assert.equal(calls, 1);
  const malformed = fixture({ services: { fetchFn: async () => Response.json(paid, {
    headers: { "payment-response": encode({ ...paymentResponse, payer: payTo }) },
  }) } });
  assert.equal(await malformed.service.sendTopUp(session, { order, proof }), null);
});

test("recovery identifies only a finalized payment matching the owner, amount, network and exact message", async () => {
  const { service, requests, finality } = fixture({ rows: [{ ...historyRow, payment_transaction_hash: otherSignature }, historyRow] });
  assert.deepEqual(await service.readTopUp(session, expected), { status: "credited", topUpId, paymentSignature: signature, faceCents });
  assert.deepEqual(finality, [otherSignature, signature]);
  assert.deepEqual(requests.map(([url, init]) => [url, init.headers]), [
    [history, { accept: "application/json", authorization: "Bearer " + idToken }],
  ]);
  const known = { ...expected, paymentSignature: signature, topUpId };
  for (const rows of [[{ ...historyRow, payer_address: payTo }], [{ ...historyRow, amount: 5.24 }],
    [{ ...historyRow, payment_network: "base" }], [{ ...historyRow, top_up_id: "topup:other" }],
    [{ ...historyRow, status: "unknown" }], [{ ...historyRow, status: "queued" }], [historyRow, historyRow], []]) {
    assert.equal(await fixture({ rows }).service.readTopUp(session, known), null);
  }
  for (const status of ["paid", "bridging", "delivered", "failed"]) {
    assert.deepEqual(await fixture({ rows: [{ ...historyRow, status }] }).service.readTopUp(session, known),
      { status, topUpId, paymentSignature: signature, faceCents });
  }
});

test("malformed or foreign scope fails before an offline issuer request", async () => {
  const { service, requests } = fixture();
  for (const cents of [499, 1_000_001, "525", 525.1]) await assert.rejects(service.quote(session, cents), errorCode("amount"));
  await assert.rejects(service.readTopUp(session, { ...expected, ownerId: "owner:other" }), errorCode("scope"));
  await assert.rejects(service.readTopUp(session, { ...expected, payer: payTo }), errorCode("scope"));
  await assert.rejects(service.readTopUp(session, { ...expected, proof: {} }), errorCode("scope"));
  assert.deepEqual(requests, []);
  const stale = fixture({ services: { credentials: { readForService: async () => ({ idToken, expiresAt: instant }) } } });
  await assert.rejects(stale.service.readIssuerStatus(session), errorCode("authentication"));
  assert.deepEqual(stale.requests, []);
});
