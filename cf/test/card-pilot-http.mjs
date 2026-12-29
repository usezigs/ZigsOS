import assert from "node:assert/strict";
import test from "node:test";
import { base58 } from "../../web/sol/docs.js";
import { CardPilotHttpError, createCardPilotHttp } from "../src/card-pilot-http.js";
import { LASO_CARD_PRODUCT, LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from "../src/laso-card-quotes.js";

const origin = "https://wallet.example.invalid";
const base = "/api/cards/pilot";
const owner = { ownerId: "owner:one", sessionId: "session:one" };
const payer = base58("31".repeat(32));
const payTo = base58("32".repeat(32));
const feePayer = base58("33".repeat(32));
const id = "order:one";
const orderPath = `/orders/${encodeURIComponent(id)}`;
const cardPath = `/cards/${encodeURIComponent(id)}`;
const validUntil = 1_800_000_060_000;
const nonce = "A".repeat(43);
const signature = "A".repeat(86);
const envelope = btoa("synthetic proof");
const faceCents = 525;
const paymentUsdcAtomic = "5250000";
const providerFeeUsdcAtomic = "0";
const issuerAuth = "https://laso.finance/auth";
const sensitive = "SYNTHETIC_PRIVATE_MARKER";

const funded = { id, ...owner, payer, state: "funded", fundingQuoteId: null, validUntil, faceCents,
  openingUsdcAtomic: "5500000", minimumOutUsdcAtomic: "0", sourceLamports: "0", networkFeeLamports: "0",
  paymentUsdcAtomic, providerFeeUsdcAtomic, idToken: sensitive };
const challenge = { id: "challenge:one", payee: payTo, feePayer, amountUsdcAtomic: paymentUsdcAtomic,
  validUntil, rawHeader: sensitive };
const awaitingApproval = { ...funded, state: "paymentReview", challenge };
const approval = { faceCents, paymentUsdcAtomic, providerFeeUsdcAtomic, payTo, feePayer, validUntil,
  resourceUrl: "https://laso.finance/get-card?amount=5.25", scheme: "exact", product: LASO_CARD_PRODUCT,
  network: LASO_SOLANA_NETWORK, asset: LASO_SOLANA_USDC, x402Version: 2, maxTimeoutSeconds: 60, raw: sensitive };
const issuerInfo = { domain: "laso.finance", uri: issuerAuth, version: "1", statement: "Sign in to Laso Finance",
  nonce: "testnonce", issuedAt: new Date(validUntil - 60_000).toISOString(),
  expirationTime: new Date(validUntil).toISOString(), resources: [issuerAuth] };

const projectedOrder = { id, payer, state: "funded", validUntil, faceCents,
  openingUsdcAtomic: "5500000", paymentUsdcAtomic, providerFeeUsdcAtomic };

function fixture(overrides = {}) {
  const calls = [];
  const operations = {
    bootstrap: () => ({ payer, issuerConnected: true, order: funded, ownerId: owner.ownerId, refreshToken: sensitive }),
    beginLink: () => ({ payer, audience: origin, binding: nonce, nonce, expiresAt: validUntil, token: sensitive }),
    finishLink: () => ({ payer, ...owner, linkedAt: validUntil, token: sensitive }),
    beginIssuer: () => ({ expiresAt: validUntil, auth: sensitive, challenge: {
      info: { ...issuerInfo, secret: sensitive }, supportedChains: [{ chainId: LASO_SOLANA_NETWORK, type: "ed25519", auth: sensitive }],
    } }),
    finishIssuer: () => ({ expiresAt: validUntil, version: 1, idToken: sensitive, refreshToken: sensitive }),
    quoteOrder: () => ({ order: funded }),
    readOrder: () => ({ order: awaitingApproval }),
    reviewOrder: () => ({ order: awaitingApproval, approval }),
    submitOrder: () => ({ order: { ...awaitingApproval, state: "uncertain", dispatchId: sensitive } }),
    reconcileOrder: () => ({ order: { ...awaitingApproval, state: "issuing", settlementRef: sensitive } }),
    cancelOrder: () => ({ order: { ...funded, state: "cancelled" } }),
    listCards: () => ({ items: [{ ...awaitingApproval, state: "ready", issuerCardId: sensitive,
      card: { lastFour: "1234", expiry: "12/30", number: sensitive } }] }),
    readCard: () => ({ id: "issuer-card", status: "ready", displayState: "ready", observedAt: validUntil,
      lastFour: "1234", expiry: "12/30", balanceCents: 500, balanceAsOf: validUntil - 1,
      card_number: sensitive, cvv: sensitive, raw: { token: sensitive } }),
    ...overrides.operations,
  };
  const handle = createCardPilotHttp({ enabled: true, origin,
    authenticate: (req) => {
      calls.push(["authenticate", req.bodyUsed]);
      return overrides.authenticate ? overrides.authenticate(req) : { ...owner, unprojectedClaim: sensitive };
    },
    checkEligibility: (session) => {
      calls.push(["eligibility", session]);
      return overrides.checkEligibility ? overrides.checkEligibility(session) : true;
    },
    operations: Object.fromEntries(Object.entries(operations).map(([name, run]) => [name, run && ((scope) => {
      calls.push([name, scope]);
      return run(scope);
    })])),
    ...overrides.options,
  });
  return { handle, calls };
}

test("projects a masked owner-only inventory and rejects a foreign inventory cursor", async () => {
  const { handle } = fixture();
  await check(handle, request('/cards'), 200, { items: [{ orderId: id, faceCents, lastFour: '1234', expiry: '12/30' }] });
  const foreign = fixture({ operations: { listCards: () => null } });
  await check(foreign.handle, request('/cards/before/' + encodeURIComponent(id)), 404, { error: 'not_found' });
  assert.equal(foreign.calls.at(-1)[1].orderId, id);
});

function request(path = "", { method = "GET", headers = {}, json, body, host = origin } = {}) {
  return new Request(host + base + path, { method,
    headers: { ...(method === "POST" ? { origin, "content-type": "application/json" } : {}), ...headers },
    body: body ?? (json === undefined ? undefined : JSON.stringify(json)),
    ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
  });
}
const post = (path, json = {}) => request(path, { method: "POST", json });

async function check(handle, req, status, expected) {
  const reply = await handle(req);
  assert.equal(reply.status, status);
  assert.equal(reply.headers.get("cache-control"), "no-store");
  assert.equal(reply.headers.get("referrer-policy"), "no-referrer");
  assert.equal(reply.headers.get("x-content-type-options"), "nosniff");
  assert.equal(reply.headers.get("access-control-allow-origin"), null);
  const text = await reply.text();
  assert.ok(!text.includes(sensitive));
  const result = JSON.parse(text);
  if (expected !== undefined) assert.deepEqual(result, expected);
  return result;
}

test("disabled handler and unavailable endpoints do not inspect or invoke dependencies", async () => {
  let pulls = 0;
  const body = new ReadableStream({ pull() { pulls += 1; } }, { highWaterMark: 0 });
  const req = request("/orders", { method: "POST", body });
  const disabled = createCardPilotHttp({ enabled: "true", get authenticate() { assert.fail("disabled authenticator inspected"); } });
  await check(disabled, req, 404, { error: "not_found" });
  assert.equal(pulls, 0);
  assert.equal(req.bodyUsed, false);

  const { handle, calls } = fixture({ operations: { beginIssuer: undefined, finishIssuer: undefined } });
  for (const path of ["/missing", "/orders/id?owner=one", "/ORDERS/id", "/orders/id%2Fsecret",
    "/orders/id%253Achild", "/orders/id/reveal", "/issuer/connect/begin", "/cards/id/details"]) {
    await check(handle, request(path), 404, { error: "not_found" });
  }
  assert.equal((await handle(request("/orders"))).headers.get("allow"), "POST");
  await check(handle, request("/orders", { method: "OPTIONS" }), 405, { error: "method_not_allowed" });
  assert.deepEqual(calls, []);

  assert.throws(() => createCardPilotHttp({ enabled: true }), /explicit origin/);
  assert.throws(() => fixture({ operations: { finishIssuer: undefined } }), /explicit origin/);
});

test("the configured origin, owner session and explicit eligibility gate every operation", async () => {
  const { handle, calls } = fixture();
  await check(handle, request("/orders", { host: "https://other.example.invalid", method: "POST", json: { faceCents } }), 404);
  for (const headers of [{ origin: "null" }, { origin: "https://other.example.invalid", "x-forwarded-host": "wallet.example.invalid" },
    { origin: "" }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "cross-site" }]) {
    const req = request("/orders", { method: "POST", headers, json: { faceCents } });
    await check(handle, req, 403, { error: "invalid_origin" });
    assert.equal(req.bodyUsed, false);
  }
  await check(handle, request(orderPath, { headers: { "sec-fetch-site": "cross-site" } }), 403);
  assert.deepEqual(calls, []);

  const unauthenticated = fixture({ authenticate: () => ({ ownerId: owner.ownerId }) });
  await check(unauthenticated.handle, request(orderPath), 401, { error: "unauthenticated" });
  assert.deepEqual(unauthenticated.calls, [["authenticate", false]]);

  const ineligible = fixture({ checkEligibility: () => ({ eligible: true }) });
  const orderRequest = post("/orders", { faceCents });
  await check(ineligible.handle, orderRequest, 403, { error: "ineligible" });
  assert.deepEqual(ineligible.calls, [["authenticate", false], ["eligibility", owner]]);
  assert.equal(orderRequest.bodyUsed, false);
});

test("write input accepts only bounded UTF-8 JSON and the exact operation fields", async () => {
  const { handle, calls } = fixture();
  for (const req of [post("/orders", { faceCents, ownerId: owner.ownerId }), post("/orders", { faceCents, payer }),
    post("/orders", { faceCents: "525" }), post("/orders", { faceCents: 499 }), post("/orders", { faceCents: 100_001 }),
    post("/orders", [faceCents]), post("/orders", null), post(`${orderPath}/cancel`, { payer }),
    post(`${orderPath}/submit`, { challengeId: challenge.id, envelope, orderId: id }),
    post(`${orderPath}/submit`, { challengeId: challenge.id, envelope: "!!" }),
    post("/account/link/begin", { payer: "invalid" }), post("/account/link/finish", { nonce, signature: nonce }),
    request("/orders", { method: "POST", body: new Uint8Array([0xc3, 0x28]) }),
    request("/orders", { method: "POST", body: "{not json" })]) {
    await check(handle, req, 400, { error: "invalid_request" });
  }
  await check(handle, request("/orders", { method: "POST", headers: { "content-type": "text/plain" }, json: { faceCents } }),
    415, { error: "unsupported_media_type" });
  await check(handle, request("/orders", { method: "POST", headers: { "content-encoding": "gzip" }, json: { faceCents } }),
    415, { error: "unsupported_media_type" });
  const declared = request("/orders", { method: "POST", headers: { "content-length": "513" }, json: { faceCents } });
  await check(handle, declared, 413, { error: "body_too_large" });
  assert.equal(declared.bodyUsed, false);

  let cancelled = false;
  const body = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(513)); },
    cancel() { cancelled = true; } });
  await check(handle, request("/orders", { method: "POST", body }), 413, { error: "body_too_large" });
  assert.equal(cancelled, true);
  assert.ok(calls.every(([operation]) => ["authenticate", "eligibility"].includes(operation)));
});

test("the funded order journey returns owner-scoped reviews and masked summaries", async () => {
  const { handle, calls } = fixture();
  await check(handle, request(), 200, { payer, issuerConnected: true, order: projectedOrder });
  await check(handle, post("/account/link/begin", { payer }), 200, { payer, audience: origin, binding: nonce, nonce, expiresAt: validUntil });
  await check(handle, post("/account/link/finish", { nonce, signature }), 200, { payer, linkedAt: validUntil });
  await check(handle, post("/issuer/connect/begin"), 200, { expiresAt: validUntil,
    challenge: { info: issuerInfo, supportedChains: [{ chainId: LASO_SOLANA_NETWORK, type: "ed25519" }] } });
  await check(handle, post("/issuer/connect/finish", { header: envelope }), 200, { issuerConnected: true, expiresAt: validUntil });
  await check(handle, post("/orders", { faceCents }), 200, { order: projectedOrder });

  const { rawHeader, ...projectedChallenge } = challenge;
  const { raw, ...projectedApproval } = approval;
  const reviewedOrder = { ...projectedOrder, state: "paymentReview", challenge: projectedChallenge };
  await check(handle, request(orderPath), 200, { order: reviewedOrder });
  await check(handle, post(`${orderPath}/review`), 200, { order: reviewedOrder, approval: projectedApproval });
  await check(handle, post(`${orderPath}/submit`, { challengeId: challenge.id, envelope }), 200,
    { order: { ...reviewedOrder, state: "uncertain" } });
  await check(handle, post(`${orderPath}/reconcile`), 200, { order: { ...reviewedOrder, state: "issuing" } });
  await check(handle, post(`${orderPath}/cancel`), 200, { order: { ...projectedOrder, state: "cancelled" } });
  await check(handle, request(cardPath), 200, { status: "ready", displayState: "ready", observedAt: validUntil,
    lastFour: "1234", expiry: "12/30", balanceCents: 500, balanceAsOf: validUntil - 1 });
  assert.deepEqual(calls.filter(([name]) => name === "submitOrder"),
    [["submitOrder", { session: owner, orderId: id, challengeId: challenge.id, envelope }]]);
  assert.deepEqual(calls.filter(([name]) => name === "reconcileOrder"), [["reconcileOrder", { session: owner, orderId: id }]]);
});

test("shortfalls and trusted pre-dispatch errors are bounded while operation failures stay opaque", async () => {
  const shortfall = { state: "needsUsdc", availableUsdcAtomic: "250000", shortfallUsdcAtomic: "5000000", paymentUsdcAtomic };
  const receive = { payer, tokenAccount: base58("34".repeat(32)), accountInitialized: true };
  const { handle } = fixture({ operations: {
    quoteOrder: () => ({ ...shortfall, receive: { ...receive, data: sensitive }, data: sensitive }),
    readOrder: () => ({ order: { ...funded, ownerId: "owner:second" } }),
    reviewOrder: () => ({ order: awaitingApproval, approval: { ...approval, payTo: payer } }),
    submitOrder: () => { throw new CardPilotHttpError("review_required"); },
    reconcileOrder: () => null,
    readCard: () => { throw new Error(sensitive); },
  } });
  await check(handle, post("/orders", { faceCents }), 200, { ...shortfall,
    receive: { ...receive, network: LASO_SOLANA_NETWORK, mint: LASO_SOLANA_USDC } });
  await check(handle, request(orderPath), 503, { error: "temporarily_unavailable" });
  await check(handle, post(`${orderPath}/review`), 503, { error: "temporarily_unavailable" });
  await check(handle, post(`${orderPath}/submit`, { challengeId: challenge.id, envelope }), 409, { error: "review_required" });
  await check(handle, post(`${orderPath}/reconcile`), 404, { error: "not_found" });
  await check(handle, request(cardPath), 503, { error: "temporarily_unavailable" });

  const malformed = fixture({ operations: {
    quoteOrder: () => ({ ...shortfall, shortfallUsdcAtomic: "0" }),
    readOrder: () => ({ order: { ...funded, state: "review", sourceLamports: "100", fundingQuoteId: "swap:one" } }),
    reviewOrder: () => ({ order: awaitingApproval }),
    readCard: () => ({ id: "issuer-card", status: "ready", displayState: "ready", observedAt: validUntil,
      lastFour: "9999999999999999", expiry: "12/30", balanceCents: 500 }),
  } });
  await check(malformed.handle, post("/orders", { faceCents }), 503);
  await check(malformed.handle, request(orderPath), 503);
  await check(malformed.handle, post(`${orderPath}/review`), 503);
  await check(malformed.handle, request(cardPath), 503);
});
