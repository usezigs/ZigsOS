import assert from "node:assert/strict";
import { createLasoCardStatusReader, LasoCardStatusError } from "../src/card-laso-status.js";
import { nearBase58 } from "../../web/near-quote-signature.js";

const payer = nearBase58(new Uint8Array(32).fill(19));
const otherPayer = nearBase58(new Uint8Array(32).fill(20));
const session = { ownerId: "example-owner", sessionId: "example-session" };
const at = Date.UTC(2029, 3, 30, 12);
const order = { ownerId: session.ownerId, payer, orderId: "example-order", cardId: "example-card",
  faceCents: 525, settlementRef: "example-settlement" };
const pending = { card_id: order.cardId, country: "US", status: "pending", usd_amount: 5.25 };
const examplePan = "4242 4242 4242 4242";
const ready = { ...pending, status: "ready", last_updated_timestamp: at - 10_000,
  card_details: { card_number: examplePan, exp_month: 4, exp_year: 2029, cvv: "000", available_balance: "2.50",
    billing_address: { name: "Example card" } }, auth: { id_token: "synthetic-only" } };
const pair = { idToken: "synthetic.header.signature", refreshToken: "synthetic-refresh", expiresAt: at + 120_000 };

function example(options = {}) {
  const calls = [];
  const defaults = {
    ownership: { getLink: async (input) => (input.ownerId === session.ownerId && input.sessionId === session.sessionId
      ? { ownerId: session.ownerId, payer } : null) },
    credentials: { readForService: async (current, linkedPayer) => {
      assert.equal(current, session);
      assert.equal(linkedPayer, payer);
      return pair;
    } },
    resolveCard: async (scope) => {
      assert.deepEqual(scope, { ownerId: order.ownerId, payer, orderId: order.orderId });
      return order;
    },
    now: () => at,
  };
  const reader = createLasoCardStatusReader({ ...defaults, ...options,
    fetchFn: async (url, request) => {
      calls.push({ url, request });
      return options.fetchFn ? options.fetchFn() : Response.json(ready);
    },
  });
  return { reader, calls };
}

const fails = (code) => (error) => error instanceof LasoCardStatusError && error.code === code
  && !error.message.includes("synthetic") && !error.message.includes(examplePan) && error.cause === undefined;

{
  const { reader, calls } = example();
  const result = await reader.read(session, order.orderId);
  assert.deepEqual(result, { id: order.cardId, status: "ready", observedAt: at, balanceAsOf: at - 10_000,
    displayState: "ready", lastFour: "4242", balanceCents: 250, expiry: "04/29" });
  assert.equal(calls.length, 1);
  const [{ url, request }] = calls;
  assert.equal(url, "https://laso.finance/get-card-data?card_id=example-card");
  assert.equal(request.method, "GET");
  assert.equal(request.redirect, "error");
  assert.equal(request.cache, "no-store");
  assert.equal(request.credentials, "omit");
  assert.equal(request.referrerPolicy, "no-referrer");
  assert.ok(request.signal instanceof AbortSignal);
  assert.deepEqual(request.headers, { accept: "application/json", authorization: `Bearer ${pair.idToken}` });
}

for (const changed of [null, { ...order, ownerId: "another-owner" }, { ...order, payer: otherPayer },
  { ...order, orderId: "another-order" }, { ...order, settlementRef: undefined }, { ...order, cardId: "example&other=1" }]) {
  const { reader, calls } = example({ resolveCard: async () => changed });
  await assert.rejects(reader.read(session, order.orderId), fails("scope"));
  assert.equal(calls.length, 0);
}
{
  const { reader, calls } = example();
  await assert.rejects(reader.read({ ...session, ownerId: "another-owner" }, order.orderId), fails("scope"));
  await assert.rejects(reader.read({ ...session, sessionId: "another-session" }, order.orderId), fails("scope"));
  await assert.rejects(reader.read(session, "../other-cards"), fails("scope"));
  assert.equal(calls.length, 0);
}

for (const credentials of [{ readForService: async () => ({ ...pair, expiresAt: at }) },
  { readForService: async () => null }, { readForService: async () => { throw new Error(pair.idToken); } }]) {
  const { reader, calls } = example({ credentials });
  await assert.rejects(reader.read(session, order.orderId), fails("authentication"));
  assert.equal(calls.length, 0);
}

for (const [body, observedAt, displayState] of [
  [pending, at, "pending"],
  [{ ...ready, card_details: { ...ready.card_details, available_balance: 0 } }, at, "depleted"],
  [ready, Date.UTC(2029, 4, 1), "expired"],
]) {
  const { reader } = example({ now: () => observedAt,
    credentials: { readForService: async () => ({ ...pair, expiresAt: observedAt + 30_000 }) },
    fetchFn: async () => Response.json(body) });
  const result = await reader.read(session, order.orderId);
  assert.equal(result.displayState, displayState);
  assert.equal(result.status, body.status);
  assert.equal(result.observedAt, observedAt);
}
{
  const { reader } = example({ fetchFn: async () => Response.json({ ...ready, last_updated_timestamp: at + 10 }) });
  assert.equal((await reader.read(session, order.orderId)).balanceAsOf, undefined);
}

for (const [fetchFn, code] of [
  [async () => Response.json({ error: examplePan }, { status: 401 }), "authentication"],
  [async () => Response.json({ error: pair.idToken }, { status: 404 }), "unavailable"],
  [async () => Response.redirect("https://example.invalid/"), "unavailable"],
  [async () => { throw new Error(pair.idToken); }, "unavailable"],
  [async () => Response.json({ ...ready, card_id: "different-card" }), "response"],
  [async () => Response.json({ ...ready, usd_amount: 5.26 }), "response"],
  [async () => new Response(examplePan, { headers: { "content-type": "application/json" } }), "response"],
  [async () => Response.json(ready, { headers: { "content-length": "65537" } }), "response"],
]) {
  const { reader, calls } = example({ fetchFn });
  await assert.rejects(reader.read(session, order.orderId), fails(code));
  assert.equal(calls.length, 1);
}
{
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(32_769)); },
    cancel() { cancelled = true; },
  });
  const { reader } = example({ fetchFn: async () => new Response(stream, { headers: { "content-type": "application/json" } }) });
  await assert.rejects(reader.read(session, order.orderId), fails("response"));
  assert.equal(cancelled, true);
}

const refreshKey = "example-refresh-1";
{
  const responses = [Response.json({ success: true, message: pair.idToken, available_balance: 5.25 }), Response.json(ready)];
  const { reader, calls } = example({ fetchFn: async () => responses.shift() });
  const result = await reader.requestBalanceRefresh(session, order.orderId, refreshKey);
  assert.deepEqual(result, { status: "requested" });
  assert.equal(calls.length, 1);
  const [{ url, request }] = calls;
  assert.equal(url, "https://laso.finance/refresh-card-data");
  assert.equal(request.method, "POST");
  assert.equal(request.redirect, "error");
  assert.deepEqual(JSON.parse(request.body), { card_id: order.cardId, card_type: "Non-Reloadable U.S." });
  assert.deepEqual(request.headers, { accept: "application/json", authorization: `Bearer ${pair.idToken}`,
    "content-type": "application/json", "idempotency-key": refreshKey });
  const status = await reader.read(session, order.orderId);
  assert.equal(status.balanceCents, 250);
  assert.equal(status.balanceAsOf, at - 10_000);
  assert.equal(calls.length, 2);
}

for (const [status, retryAfter, expected] of [
  [409, undefined, { status: "pending" }],
  [429, "300", { status: "rate_limited", retryAfterSeconds: 300 }],
  [429, "86401", { status: "rate_limited" }],
  [429, "unparseable", { status: "rate_limited" }],
]) {
  const { reader, calls } = example({ fetchFn: async () => Response.json({ error: pair.idToken },
    { status, headers: retryAfter === undefined ? {} : { "retry-after": retryAfter } }) });
  assert.deepEqual(await reader.requestBalanceRefresh(session, order.orderId, refreshKey), expected);
  assert.equal(calls.length, 1);
}

{
  const { reader, calls } = example();
  for (const key of [undefined, "", "two words", "valid\n", "a".repeat(256)]) {
    await assert.rejects(reader.requestBalanceRefresh(session, order.orderId, key), fails("refresh"));
  }
  await assert.rejects(reader.requestBalanceRefresh({ ...session, ownerId: "another-owner" }, order.orderId, refreshKey), fails("scope"));
  assert.equal(calls.length, 0);
}

for (const [fetchFn, code] of [
  [async () => Response.json({ error: pair.idToken }, { status: 401 }), "authentication"],
  [async () => Response.redirect("https://example.invalid/"), "unavailable"],
  [async () => Response.json({ error: pair.idToken }, { status: 422 }), "unavailable"],
  [async () => Response.json({ success: false, error: pair.idToken }), "refresh"],
]) {
  const { reader, calls } = example({ fetchFn });
  await assert.rejects(reader.requestBalanceRefresh(session, order.orderId, refreshKey), fails(code));
  assert.equal(calls.length, 1);
}

console.log("Laso card status: verified owner and order scope, bounded reads, masked balances and queued refresh outcomes.");
