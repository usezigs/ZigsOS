import assert from 'node:assert/strict';
import test from 'node:test';
import { createCardPilotClient } from '../card-pilot-client.js';
import { CARD_SOLANA_CHAIN } from '../card-laso-signin.js';
import { CARD_USDC_MINT } from '../card-payment-signer.js';

const origin = 'https://wallet.example.invalid';
const base = origin + '/api/cards/pilot';
const ownerId = 'example-owner';
const orderId = 'example:order';
const orderRoute = '/orders/example%3Aorder';
const payer = '8DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const payee = '9DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const feePayer = 'ADYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const now = 1_800_000_000_000;
const transaction = btoa('example local transaction');
const terms = Object.freeze({
  x402Version: 2, product: 'usa_prepaid_card', faceCents: 525,
  providerFeeUsdcAtomic: '0', resourceUrl: 'https://laso.finance/get-card?amount=5.25',
  scheme: 'exact', network: CARD_SOLANA_CHAIN, asset: CARD_USDC_MINT,
  paymentUsdcAtomic: '5250000', payTo: payee, feePayer, maxTimeoutSeconds: 30, validUntil: now + 30_000,
});
const order = Object.freeze({
  id: orderId, payer, state: 'paymentReview', validUntil: terms.validUntil, openingUsdcAtomic: '6250000',
  faceCents: terms.faceCents, paymentUsdcAtomic: terms.paymentUsdcAtomic, providerFeeUsdcAtomic: '0',
  challenge: Object.freeze({ id: 'example-challenge', payee, feePayer, amountUsdcAtomic: terms.paymentUsdcAtomic,
    validUntil: terms.validUntil }),
});
const review = { order, approval: terms };
const response = (body, status = 200) => Response.json(body, { status });
const issued = { order: { ...order, state: 'issuing' } };

function fixture({ fetchRoute, makePayload } = {}) {
  let time = now, signatures = 0, signerRequests = 0;
  const requests = [];
  const signer = { address: payer, async signTransactions() {
    signatures += 1;
    return [{ [payer]: new Uint8Array(64).fill(8) }];
  } };
  const client = createCardPilotClient({ origin, now: () => time,
    accounts: { async paymentSigner(owner, address, approved) {
      signerRequests += 1;
      assert.equal(owner, ownerId);
      assert.equal(address, payer);
      assert.deepEqual(approved, { order: { ...order, ownerId }, terms });
      return signer;
    } },
    buildPaymentPayload: async ({ signer: localSigner, x402Version, requirements, signal }) => {
      assert.equal(localSigner, signer);
      assert.equal(x402Version, 2);
      assert.deepEqual(requirements, { scheme: 'exact', network: CARD_SOLANA_CHAIN, asset: CARD_USDC_MINT,
        amount: '5250000', payTo: payee, maxTimeoutSeconds: 30, extra: { feePayer } });
      if (makePayload) return makePayload({ localSigner, signal });
      await localSigner.signTransactions([]);
      return { x402Version, payload: { transaction }, resource: { url: 'https://example.invalid/' } };
    },
    fetchFn: async (url, init) => {
      assert.ok(url.startsWith(base));
      assert.equal(init.credentials, 'same-origin');
      assert.equal(init.mode, 'same-origin');
      assert.equal(init.redirect, 'error');
      assert.equal(init.referrerPolicy, 'no-referrer');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.headers.accept, 'application/json');
      if (init.method === 'POST') assert.equal(init.headers['content-type'], 'application/json');
      const path = url.slice(base.length);
      const body = init.body === undefined ? undefined : JSON.parse(init.body);
      requests.push({ path, method: init.method, body });
      if (fetchRoute) return fetchRoute(path, body, init);
      if (path === orderRoute + '/review') return response(review);
      if (path === orderRoute + '/submit') return response(issued);
      assert.fail('Unexpected fixture request.');
    },
  });
  return { client, requests, signatures: () => signatures, signerRequests: () => signerRequests, expire: () => { time = terms.validUntil; } };
}

test('use same-origin account, issuer and order endpoints', async () => {
  const nonce = 'A'.repeat(43);
  const challenge = { audience: origin, binding: nonce, payer, nonce, expiresAt: now + 30_000 };
  const link = { payer, linkedAt: now };
  const publicStatus = { status: 'active', displayState: 'ready', observedAt: now, lastFour: '1234' };
  const paths = new Map([
    ['', { payer: null, issuerConnected: false }],
    ['/account/link/begin', challenge],
    ['/account/link/finish', link],
    ['/issuer/connect/begin', { challenge: {}, expiresAt: now + 30_000 }],
    ['/issuer/connect/finish', { issuerConnected: true, expiresAt: now + 30_000 }],
    ['/orders', { state: 'needsUsdc', availableUsdcAtomic: '0', shortfallUsdcAtomic: '5250000', paymentUsdcAtomic: '5250000',
      receive: { payer, tokenAccount: payee, accountInitialized: false, network: CARD_SOLANA_CHAIN, mint: CARD_USDC_MINT } }],
    [orderRoute, { order }],
    [orderRoute + '/reconcile', issued],
    [orderRoute + '/cancel', { order: { ...order, state: 'cancelled' } }],
    ['/cards/example%3Aorder', publicStatus],
  ]);
  const { client, requests } = fixture({ fetchRoute: (path) => response(paths.get(path)) });
  assert.deepEqual(await client.bootstrap(), paths.get(''));
  assert.deepEqual(await client.beginLink(payer), challenge);
  const proof = { nonce, signature: 'A'.repeat(86), unexpected: 'example discarded' };
  assert.deepEqual(await client.completeLink(proof), link);
  await client.beginIssuerSignIn();
  const header = btoa('example issuer proof');
  assert.equal((await client.completeIssuerSignIn(header)).issuerConnected, true);
  assert.deepEqual(await client.quoteOrder(525, { payer }), paths.get('/orders'));
  assert.equal((await client.readOrder(orderId)).order.id, orderId);
  assert.equal((await client.reconcileOrder(orderId)).order.state, 'issuing');
  assert.equal((await client.cancelOrder(orderId)).order.state, 'cancelled');
  assert.deepEqual(await client.readCard(orderId), publicStatus);
  assert.deepEqual(requests.map(({ path, method, body }) => [path, method, body]), [
    ['', 'GET', undefined], ['/account/link/begin', 'POST', { payer }],
    ['/account/link/finish', 'POST', { nonce, signature: proof.signature }],
    ['/issuer/connect/begin', 'POST', {}], ['/issuer/connect/finish', 'POST', { header }],
    ['/orders', 'POST', { faceCents: 525 }], [orderRoute, 'GET', undefined],
    [orderRoute + '/reconcile', 'POST', {}], [orderRoute + '/cancel', 'POST', {}],
    ['/cards/example%3Aorder', 'GET', undefined],
  ]);
  assert.throws(() => client.readOrder('../../other'), { code: 'request_rejected' });
  assert.throws(() => client.quoteOrder('5.25'), { code: 'request_rejected' });
});

test('do not show a shortfall address for the wrong wallet, network or amount', async () => {
  const quote = { state: 'needsUsdc', availableUsdcAtomic: '2250000', shortfallUsdcAtomic: '3000000',
    paymentUsdcAtomic: '5250000', receive: {
      payer, tokenAccount: payee, accountInitialized: true, network: CARD_SOLANA_CHAIN, mint: CARD_USDC_MINT,
    } };
  for (const altered of [
    { ...quote, receive: { ...quote.receive, payer: feePayer } },
    { ...quote, receive: { ...quote.receive, mint: feePayer } },
    { ...quote, receive: { ...quote.receive, accountInitialized: false } },
    { ...quote, shortfallUsdcAtomic: '1' },
  ]) {
    const { client } = fixture({ fetchRoute: () => response(altered) });
    await assert.rejects(client.quoteOrder(525, { payer }), { code: 'request_rejected' });
  }
});

test('construct the signed envelope from the immutable, exact review and send once', async () => {
  const f = fixture();
  const approved = await f.client.reviewOrder(orderId);
  assert.ok(Object.isFrozen(approved.approval));
  assert.ok(Object.isFrozen(approved.order.challenge));
  await assert.rejects(f.client.submitOrder({ ...approved }, { ownerId }), { code: 'review_required' });
  assert.deepEqual(await f.client.submitOrder(approved, { ownerId }), issued);
  await assert.rejects(f.client.submitOrder(approved, { ownerId }), { code: 'review_required' });
  assert.equal(f.signatures(), 1);
  const submit = f.requests[1];
  assert.equal(submit.path, orderRoute + '/submit');
  assert.equal(submit.body.challengeId, order.challenge.id);
  assert.deepEqual(JSON.parse(atob(submit.body.envelope)), {
    x402Version: 2, resource: { url: terms.resourceUrl },
    accepted: { scheme: 'exact', network: terms.network, asset: terms.asset, amount: terms.paymentUsdcAtomic,
      payTo: payee, maxTimeoutSeconds: 30, extra: { feePayer } },
    payload: { transaction },
  });
});

test('stale terms, edited review, and cancellation never dispatch', async () => {
  const edited = fixture({ fetchRoute: () => response({ order, approval: { ...terms, paymentUsdcAtomic: '5250001' } }) });
  await assert.rejects(edited.client.reviewOrder(orderId), { code: 'review_required' });
  assert.equal(edited.signerRequests(), 0);

  const stale = fixture();
  const approved = await stale.client.reviewOrder(orderId);
  stale.expire();
  await assert.rejects(stale.client.submitOrder(approved, { ownerId }), { code: 'review_required' });
  assert.equal(stale.signerRequests(), 0);
  assert.equal(stale.requests.length, 1);

  const controller = new AbortController();
  const cancelled = fixture({ makePayload: async ({ signal }) => {
    controller.abort();
    signal.throwIfAborted();
  } });
  const pending = await cancelled.client.reviewOrder(orderId);
  await assert.rejects(cancelled.client.submitOrder(pending, { ownerId, signal: controller.signal }), { name: 'AbortError' });
  assert.equal(cancelled.requests.length, 1);
});

test('interrupted dispatch remains unknown and reconciliation has no payment envelope', async () => {
  const f = fixture({ fetchRoute: (path) => {
    if (path.endsWith('/review')) return response(review);
    if (path.endsWith('/submit')) throw new TypeError('Example network failure.');
    if (path.endsWith('/reconcile')) return response(issued);
    assert.fail('Unexpected request.');
  } });
  const approved = await f.client.reviewOrder(orderId);
  const attempt = f.client.submitOrder(approved, { ownerId });
  await assert.rejects(f.client.submitOrder(approved, { ownerId }), { code: 'approval_in_progress' });
  await assert.rejects(attempt, { code: 'payment_unknown' });
  await assert.rejects(f.client.submitOrder(approved, { ownerId }), { code: 'review_required' });
  assert.deepEqual(await f.client.reconcileOrder(orderId), issued);
  assert.equal(f.signatures(), 1);
  assert.deepEqual(f.requests.map(({ path }) => path),
    [orderRoute + '/review', orderRoute + '/submit', orderRoute + '/reconcile']);
  assert.deepEqual(f.requests[2].body, {});
});

test('only typed pre-dispatch errors are definitive after a payment request', async () => {
  const cases = [
    [response({ error: 'unauthenticated' }, 401), 'sign_in'],
    [response({ error: 'insufficient_usdc' }, 409), 'insufficient_usdc'],
    [response({ error: 'order_locked' }, 409), 'payment_unknown'],
    [response({ error: 'temporarily_unavailable' }, 503), 'payment_unknown'],
    [new Response('untrusted failure', { status: 403 }), 'payment_unknown'],
    [response({ order: { ...issued.order, payer: payee } }), 'payment_unknown'],
  ];
  for (const [result, code] of cases) {
    const f = fixture({ fetchRoute: (path) => path.endsWith('/review') ? response(review) : result });
    const approved = await f.client.reviewOrder(orderId);
    await assert.rejects(f.client.submitOrder(approved, { ownerId }), { code });
    assert.equal(f.requests.length, 2);
  }
});

test('leaving during payment delivery does not indicate that the payment stopped', async () => {
  const controller = new AbortController();
  const f = fixture({ fetchRoute: (path, _, init) => {
    if (path.endsWith('/review')) return response(review);
    controller.abort();
    init.signal.throwIfAborted();
  } });
  const approved = await f.client.reviewOrder(orderId);
  await assert.rejects(f.client.submitOrder(approved, { ownerId, signal: controller.signal }), { code: 'payment_unknown' });
  assert.equal(f.requests.length, 2);
  assert.equal(f.signatures(), 1);
});
