// Exercise the staging route, owner journal and browser client with in-process issuer calls.
import assert from 'node:assert/strict';
import { createCardAccountOwnership } from '../../cf/src/card-account-ownership.js';
import { createCardLasoCredentials } from '../../cf/src/card-laso-credentials.js';
import { createCardStagingPreflight } from '../../cf/src/card-staging-preflight.js';
import { createCardPilotClient } from '../../web/card-pilot-client.js';

const ISSUER = 'https://issuer.example.invalid';
const REPLAY_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function connectReloadableStaging({
  payer, session, accountSigner, storage, codec, now, idToken, origin, options,
}) {
  const ownerStorage = storage;
  const ownership = createCardAccountOwnership({ storage: ownerStorage, codec, now,
    audience: origin, verifyWalletSignatureStrict: options.verifyWalletSignatureStrict });
  const challenge = await ownership.beginLink(session, payer);
  await ownership.completeLink(session, await accountSigner.signLink(session.ownerId, challenge));
  await createCardLasoCredentials({ storage: ownerStorage, codec, ownership, now }).save(session, {
    payer, expectedVersion: 0, response: { user_id: payer.toLowerCase(), id_token: idToken,
      refresh_token: 'fixture-refresh-token', expires_in: '3600' },
  });

  return (overrides = {}, caller = session) => {
    const handler = createCardStagingPreflight({ ...options, origin, now, enabled: true,
      reloadable: true, reloadableReadFetch: options.fetchFn, ownerStorage, codec,
      payerStorage: () => storage, authenticate: () => caller,
      checkEligibility: () => true, ...overrides });
    const fetchFn = (url, init) => {
      const headers = new Headers(init?.headers);
      if (init?.method === 'POST') headers.set('origin', origin);
      return handler(new Request(url, { ...init, headers }));
    };
    return { cards: createCardPilotClient({ origin, fetchFn }).reloadable, fetchFn };
  };
}

function issuanceFixture({ funding, cardId, unrelatedId, cardTerms, storage, codec, key, scope }) {
  const fixture = { issuerCards: new Map([[unrelatedId, { card_id: unrelatedId, ...cardTerms }]]),
    requests: [], reads: [], issuerBalanceCents: funding.faceCents, issuerHoldCount: 0,
    original: undefined, replyReady: false, conflict: false, wrongRead: false,
    missingReplayMarker: false, wrongCreateAmount: false };
  fixture.fetch = async (input, init) => {
    const request = new Request(input, init);
    assert.equal(request.headers.get('authorization'), 'Bearer staging.synthetic.issuer');
    assert.equal(request.headers.has('payment-signature'), false);
    if (request.method === 'GET') {
      fixture.reads.push(request.url);
      assert.equal(request.url, `${ISSUER}/get-card-data?card_id=${cardId}`);
      return Response.json({ ...fixture.issuerCards.get(fixture.wrongRead ? unrelatedId : cardId),
        balance: 1.25, details_error: 'fixture-private-details-marker' });
    }
    assert.equal(request.method, 'POST');
    assert.equal(request.url, ISSUER + '/create-reloadable-card');
    const actionKey = request.headers.get('idempotency-key');
    const body = await request.text();
    assert.match(actionKey, /^[0-9a-f-]{36}$/);
    fixture.requests.push({ key: actionKey, body });
    if (fixture.original) {
      assert.equal(actionKey, fixture.original.key);
      assert.equal(body, fixture.original.body);
      if (fixture.conflict) {
        return Response.json({ code: 'idempotency_key_reused' }, { status: 422 });
      }
      if (!fixture.replyReady) {
        return Response.json({ code: 'idempotency_key_in_progress' }, { status: 409 });
      }
      const card = fixture.wrongCreateAmount ? { ...fixture.original.card, balance: 5 }
        : fixture.original.card;
      return Response.json({ card }, { headers: fixture.missingReplayMarker ? {}
        : { 'Idempotency-Replayed': 'true' } });
    }
    const saved = JSON.parse(await codec.open(scope, await storage.transaction(tx => tx.get(key))));
    assert.equal(saved.key, actionKey, 'reserve the exact key before making the issuer request');
    assert.equal(saved.body, body);
    assert.deepEqual(JSON.parse(body), { usd_amount: funding.faceCents / 100, reusable: true });
    const card = { card_id: cardId, ...cardTerms };
    fixture.issuerBalanceCents -= funding.faceCents;
    fixture.issuerHoldCount++;
    fixture.issuerCards.set(cardId, card);
    fixture.original = { key: actionKey, body, card };
    throw new Error('Synthetic lost response after card issuance.');
  };
  return fixture;
}

async function initialIssuanceChecks({ origin, id, payer, funding, launch, fixture, credit }) {
  const path = origin + '/api/cards/pilot/reloadable';
  assert.equal((await launch({ reloadable: false }).fetchFn(path)).status, 404);
  assert.equal((await launch({ reloadableReadFetch: undefined }).fetchFn(path)).status, 404);
  assert.equal((await launch({ origin: 'https://zigs.app' }).fetchFn(path)).status, 404);
  assert.equal((await launch({}, null).fetchFn(path)).status, 401);
  assert.equal((await launch({ checkEligibility: () => false }).fetchFn(path)).status, 403);
  const first = launch();
  const orderPath = path + '/orders/' + id;
  assert.equal((await first.fetchFn(orderPath + '/submit', { method: 'POST' })).status, 404);
  assert.equal((await first.fetchFn(origin + '/api/cards/pilot/orders/' + id + '/submit',
    { method: 'POST' })).status, 404);
  const initial = await first.cards.bootstrap();
  assert.equal(initial.order.id, id);
  assert.equal(initial.issuerConnected, true);
  assert.deepEqual(initial.issuance, { state: 'unavailable' });
  const orderOptions = { payer, faceCents: funding.faceCents };
  await assert.rejects(first.cards.createCard(id, orderOptions));
  await assert.rejects(launch({},
    { ownerId: 'test:another-owner', sessionId: 'test:another-session' })
    .cards.reconcileOrder(id, orderOptions));
  assert.equal(fixture.requests.length, 0);

  credit();
  const credited = await first.cards.reconcileOrder(id, orderOptions);
  assert.equal(credited.order.state, 'credited');
  assert.deepEqual(credited.issuance, { state: 'notStarted' });
  await assert.rejects(first.cards.quoteOrder(funding.faceCents + 1, { payer }));
  const withoutMock = launch({ reloadableMockFetch: undefined }).cards;
  assert.deepEqual((await withoutMock.bootstrap()).issuance, { state: 'unavailable' });
  await assert.rejects(withoutMock.createCard(id, orderOptions));
  assert.equal(fixture.requests.length, 0);

  return { first, orderOptions };
}

export async function rehearseReloadableIssuance({
  funding, credit, session, storage, codec, now, origin, openStaging,
}) {
  const { payer, id } = funding;
  const cardId = 'fixture-original-card';
  const unrelatedId = 'fixture-same-value-card';
  const cardTerms = { card_type: 'Reloadable', reusable: true, balance: funding.faceCents / 100 };
  const key = 'cards:staging:reloadable-issuance:v1:' + id;
  const scope = JSON.stringify([key, session.ownerId, payer]);
  const fixture = issuanceFixture({ funding, cardId, unrelatedId, cardTerms,
    storage, codec, key, scope });

  const launch = (overrides, caller) => openStaging(
    { reloadableMockFetch: fixture.fetch, ...overrides }, caller);
  const { first, orderOptions } = await initialIssuanceChecks({ origin, id, payer,
    funding, launch, fixture, credit });

  const legacyKey = crypto.randomUUID();
  await storage.transaction(async tx => tx.put(key, await codec.seal(scope, JSON.stringify({
    binding: JSON.stringify([funding.topUpId, funding.paymentSignature]),
    body: JSON.stringify({ amount: funding.faceCents / 100, reusable: true }),
    key: legacyKey, startedAt: now(),
  }))));
  assert.deepEqual((await first.cards.reconcileOrder(id, orderOptions)).issuance,
    { state: 'unavailable' });
  assert.deepEqual((await first.cards.createCard(id, orderOptions)).issuance,
    { state: 'unavailable' });
  assert.equal(fixture.requests.length, 0,
    'changing the contract neither replays nor replaces the legacy action');
  await storage.transaction(tx => tx.delete(key));

  const runCreate = () => first.cards.createCard(id, orderOptions);
  for (const pending of await Promise.all([runCreate(), runCreate()])) {
    assert.equal(pending.issuance.state, 'pending');
  }
  assert.equal(fixture.requests.length, 1, 'only the first creation sends a request');
  const restarted = launch().cards;
  assert.equal((await restarted.bootstrap()).issuance.state, 'pending');
  assert.equal(fixture.requests.length, 1, 'opening the card page does not replay the request');
  assert.equal((await restarted.reconcileOrder(id, orderOptions)).issuance.state, 'pending',
    '409 leaves the original action pending');
  assert.equal(fixture.requests.length, 2);
  const expired = launch({ now: () => now() + REPLAY_WINDOW_MS }).cards;
  assert.equal((await expired.reconcileOrder(id, orderOptions)).issuance.state, 'expired');
  assert.equal(fixture.requests.length, 2, 'expiration stops automatic replays');

  fixture.replyReady = true;
  fixture.conflict = true;
  assert.equal((await restarted.reconcileOrder(id, orderOptions)).issuance.state, 'pending');
  fixture.conflict = false;
  fixture.missingReplayMarker = true;
  assert.equal((await restarted.reconcileOrder(id, orderOptions)).issuance.state, 'pending',
    'a successful response without confirmed replay cannot identify the original card');
  assert.equal(fixture.reads.length, 0);
  fixture.missingReplayMarker = false;
  fixture.wrongCreateAmount = true;
  assert.equal((await restarted.reconcileOrder(id, orderOptions)).issuance.state, 'pending');
  assert.equal(fixture.reads.length, 0,
    'wrong amount on the creation receipt cannot verify a card');
  fixture.wrongCreateAmount = false;
  fixture.wrongRead = true;
  assert.equal((await restarted.reconcileOrder(id, orderOptions)).issuance.state, 'pending',
    'an unrelated card with the same amount is never accepted');
  fixture.wrongRead = false;
  const recovered = { state: 'ready', cardId };
  for (const result of await Promise.all([restarted.reconcileOrder(id, orderOptions),
    launch().cards.reconcileOrder(id, orderOptions)])) {
    assert.deepEqual(result.issuance, recovered);
    assert.ok(!JSON.stringify(result).includes('fixture-private-details-marker'));
  }
  assert.deepEqual((await expired.bootstrap()).issuance, recovered);
  assert.deepEqual((await expired.reconcileOrder(id, orderOptions)).issuance, recovered);
  assert.equal(fixture.requests.length, 8);
  assert.equal(fixture.reads.length, 3);
  assert.ok(fixture.requests.every(request =>
    request.key === fixture.original.key && request.body === fixture.original.body));
  assert.equal(fixture.issuerCards.size, 2);
  assert.equal(fixture.issuerHoldCount, 1);
  assert.equal(fixture.issuerBalanceCents, 0);
  assert.ok(!(await storage.transaction(tx => tx.get(key))).includes(cardId));
}
