import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceCardOrder, createCardOrder, parseCardCents, planCardFunding, recoverCardOrder } from '../cards-order.js';
import { createCardsFixture } from '../../solspike/harness/cards-fixture-controller.mjs';

const sample = { id: 'example-1', ownerId: 'example-owner', payer: 'example-payer',
  fundingQuoteId: 'funding:example-1', faceCents: 500, providerFeeUsdcAtomic: '10000',
  paymentUsdcAtomic: '5010000', sourceLamports: '31312500', networkFeeLamports: '5000', validUntil: 1000 };
const balances = { now: 100, availableLamports: '1000000000', availableFeeLamports: '100000' };
const challenge = { id: 'challenge:1', payee: 'example-payee', feePayer: 'example-fee-payer',
  amountUsdcAtomic: '5010000', validUntil: 4000 };
const info = { orderId: sample.id, ownerId: sample.ownerId, payer: sample.payer, now: 500 };
const event = (order, type, fields = {}) => advanceCardOrder(order, { ...info, type, ...fields });

test('amount, balances, and fee-inclusive amount remain exact integers', () => {
  assert.equal(parseCardCents('5.01'), 501);
  assert.equal(parseCardCents('1000'), 100000);
  for (const amount of ['5.001', '4.99', '1000.01', '5e1', 'Infinity', '$5']) {
    assert.throws(() => parseCardCents(amount));
  }
  assert.throws(() => createCardOrder(sample, { ...balances, availableLamports: '1' }), /shielded SOL/);
  assert.throws(() => createCardOrder(sample, { ...balances, availableFeeLamports: '0' }), /public SOL/);
  assert.throws(() => createCardOrder({ ...sample, paymentUsdcAtomic: '5.01' }, balances), /invalid/);
  assert.throws(() => createCardOrder({ ...sample, paymentUsdcAtomic: '5000000' }, balances), /differs/);
});

test('reviewed terms, owner, payer and exact confirmed funding bind the payment', () => {
  const order = createCardOrder(sample, balances);
  assert.throws(() => event(order, 'beginFunding', { ownerId: 'other-owner', approval: order }), /different/);
  assert.throws(() => event(order, 'beginFunding', { payer: 'other-payer', approval: order }), /different/);
  assert.throws(() => event(order, 'beginFunding', { approval: order, now: 1000 }), /expired/);
  assert.throws(() => event(order, 'beginFunding', { approval: { ...order, sourceLamports: '2' } }), /changed/);
  const funding = event(order, 'beginFunding', { approval: order });
  assert.throws(() => event(funding, 'cancel'), /cannot/);
  const evidence = { fundingRef: 'confirmed:example-1', amountUsdcAtomic: sample.paymentUsdcAtomic };
  assert.throws(() => event(funding, 'fundingConfirmed', { ...evidence, amountUsdcAtomic: '5009999' }), /exact/);
  assert.throws(() => event(funding, 'fundingConfirmed', { ...evidence, amountUsdcAtomic: '5010001' }), /exact/);
  const fundedOrder = event(funding, 'fundingConfirmed', evidence);
  assert.equal(fundedOrder.state, 'funded');
  assert.throws(() => event(fundedOrder, 'dispatch', { approval: challenge, dispatchId: 'dispatch:1' }), /cannot/);
  const payment = event(fundedOrder, 'preparePayment', { challenge });
  assert.equal(payment.state, 'paymentReview');
  assert.throws(() => event(payment, 'dispatch', { approval: { ...challenge, payee: 'different-payee' },
    dispatchId: 'dispatch:1' }), /changed/);
  assert.throws(() => event(payment, 'dispatch', { approval: challenge, dispatchId: 'dispatch:1', now: 4000 }), /expired/);
  const dispatched = event(payment, 'dispatch', { approval: challenge, dispatchId: 'dispatch:1' });
  assert.equal(recoverCardOrder(dispatched).state, 'uncertain');
  assert.throws(() => event(dispatched, 'dispatch', { approval: challenge, dispatchId: 'dispatch:2' }), /cannot/);
  const receipt = { dispatchId: 'dispatch:1', challengeId: challenge.id, payee: challenge.payee,
    amountUsdcAtomic: challenge.amountUsdcAtomic, settlementRef: 'settlement:1' };
  assert.throws(() => event(dispatched, 'settled', { ...receipt, dispatchId: 'dispatch:2' }), /matched/);
  assert.throws(() => event(dispatched, 'settled', { ...receipt, challengeId: 'challenge:other' }), /matched/);
  const issuing = event(recoverCardOrder(dispatched), 'settled', receipt);
  assert.equal(issuing.state, 'issuing');
  const summary = { id: 'card:1', lastFour: '4242', balanceCents: 500, expiry: '05/27',
    number: 'synthetic-number-should-not-persist', cvv: 'not-a-summary-field' };
  assert.throws(() => event(issuing, 'cardReady', { settlementRef: 'settlement:2', card: summary }), /matched/);
  const ready = event(issuing, 'cardReady', { settlementRef: receipt.settlementRef, card: summary });
  assert.deepEqual(ready.card, { id: 'card:1', lastFour: '4242', balanceCents: 500, expiry: '05/27' });
});

test('existing USDC can fund a card and must still cover the charge at dispatch', () => {
  assert.throws(() => planCardFunding(sample.paymentUsdcAtomic, null), /could not check/i);
  assert.equal(planCardFunding(sample.paymentUsdcAtomic, '5009999').shortfallUsdcAtomic, '1');
  const order = createCardOrder({ ...sample, fundingQuoteId: null, sourceLamports: '0',
    networkFeeLamports: '0', openingUsdcAtomic: sample.paymentUsdcAtomic, minimumOutUsdcAtomic: '0' },
  { now: balances.now, availableUsdcAtomic: sample.paymentUsdcAtomic });
  assert.equal(order.state, 'funded');
  assert.throws(() => event(order, 'beginFunding', { approval: order }), /cannot/);
  assert.throws(() => event(order, 'preparePayment', { challenge, availableUsdcAtomic: '0' }), /more USDC/);
  const review = event(order, 'preparePayment', { challenge, availableUsdcAtomic: sample.paymentUsdcAtomic });
  assert.throws(() => event(review, 'dispatch', { approval: challenge, dispatchId: 'dispatch:1',
    availableUsdcAtomic: '5009999' }), /more USDC/);
  assert.equal(event(review, 'dispatch', { approval: challenge, dispatchId: 'dispatch:1',
    availableUsdcAtomic: sample.paymentUsdcAtomic }).state, 'dispatching');
});

test('an exact-input quote must cover the remaining balance and binds its minimum', () => {
  const partial = { ...sample, openingUsdcAtomic: '2010000', minimumOutUsdcAtomic: '3000000' };
  const funds = { ...balances, availableUsdcAtomic: partial.openingUsdcAtomic };
  assert.throws(() => createCardOrder({ ...partial, minimumOutUsdcAtomic: '2999999' }, funds), /minimum payout/);
  const order = createCardOrder(partial, funds);
  assert.throws(() => event(order, 'beginFunding', { approval: order, availableUsdcAtomic: '2010001' }), /balance changed/);
  assert.throws(() => event(order, 'beginFunding', { approval: { ...order, minimumOutUsdcAtomic: '1' },
    availableUsdcAtomic: partial.openingUsdcAtomic }), /approved funding/);
  const pending = event(order, 'beginFunding', { approval: order, availableUsdcAtomic: partial.openingUsdcAtomic });
  assert.throws(() => event(pending, 'fundingConfirmed', { fundingRef: 'confirmed:1', amountUsdcAtomic: '2999999' }), /reviewed minimum/);
  const confirmed = event(pending, 'fundingConfirmed', { fundingRef: 'confirmed:1', amountUsdcAtomic: '3000001' });
  assert.equal(confirmed.deliveredUsdcAtomic, '3000001');
  assert.equal(confirmed.paymentUsdcAtomic, sample.paymentUsdcAtomic);
});

function storage() {
  const map = new Map();
  return { getItem: (key) => map.get(key) || null, setItem: (key, value) => map.set(key, value), map };
}

async function funded(controller) {
  const quote = await controller.quote('25');
  assert.equal(quote.paymentUsdcAtomic, '25000000');
  assert.equal(quote.sourceLamports, '156250000');
  await controller.begin(quote.id);
  assert.equal((await controller.checkStatus(quote.id)).state, 'paymentReview');
  return quote.id;
}

test('synthetic happy path resumes, reveals only explicitly, and supports another card', async () => {
  const saved = storage();
  let controller = createCardsFixture({ storage: saved });
  const id = await funded(controller);
  controller = createCardsFixture({ storage: saved });
  assert.equal(controller.snapshot().activeOrder.state, 'paymentReview');
  assert.equal((await controller.approvePayment(id)).state, 'issuing');
  await assert.rejects(controller.reveal('card:other-wallet'), /verified/);
  controller = createCardsFixture({ storage: saved });
  const ready = await controller.checkStatus(id);
  assert.equal(ready.state, 'ready');
  const card = controller.snapshot().cards[0];
  assert.equal(card.id, ready.cardId);
  assert.equal(card.balanceCents, 2500);
  const detail = await controller.reveal(card.id);
  assert.equal(detail.number.replaceAll(' ', '').slice(-4), card.lastFour);
  for (const text of saved.map.values()) {
    assert.ok(!text.includes(detail.number));
    assert.ok(!text.includes('"cvv"'));
  }
  assert.equal(controller.snapshot().activeOrder, null);
  assert.notEqual((await controller.quote('10')).id, id);
});

test('an uncertain dispatch blocks another charge and can reconcile to provider credit', async () => {
  for (const scenario of ['uncertain', 'credit']) {
    const saved = storage();
    let controller = createCardsFixture({ storage: saved, scenario });
    const id = await funded(controller);
    assert.equal((await controller.approvePayment(id)).state, 'uncertain');
    controller = createCardsFixture({ storage: saved, scenario });
    await assert.rejects(controller.approvePayment(id), /cannot/);
    await assert.rejects(controller.quote('25'), /current order/);
    assert.deepEqual(controller.snapshot().cards, []);
    assert.equal((await controller.checkStatus(id)).state, scenario);
    assert.equal(controller.snapshot().activeOrder.id, id);
  }
});

test('funding survives a provider quote outage and stays resumable without a new withdrawal', async () => {
  const saved = storage(), scenario = 'payment-quote-unavailable';
  let controller = createCardsFixture({ storage: saved, scenario });
  const quote = await controller.quote('25');
  await controller.begin(quote.id);
  await assert.rejects(controller.checkStatus(quote.id), /quote is unavailable/);
  controller = createCardsFixture({ storage: saved, scenario });
  const resumed = controller.snapshot().activeOrder;
  assert.equal(resumed.state, 'funded');
  assert.equal(resumed.fundingRef, `confirmed:${quote.id}`);
  await assert.rejects(controller.approvePayment(quote.id), /cannot/);
  await assert.rejects(controller.quote('25'), /current order/);
  await assert.rejects(controller.begin(quote.id), /cannot/);
});

test('storage failure after a reserved attempt leaves an unknown outcome and protects against retry', async () => {
  const saved = storage(), success = saved.setItem;
  saved.setItem = (key, value) => {
    if (JSON.parse(value).orders[0].state === 'issuing') throw new Error('Synthetic storage failure');
    success(key, value);
  };
  let controller = createCardsFixture({ storage: saved });
  const id = await funded(controller);
  await assert.rejects(controller.approvePayment(id), /could not save/);
  assert.equal(controller.snapshot().activeOrder.state, 'dispatching');
  assert.equal((await controller.checkStatus(id)).state, 'uncertain');
  controller = createCardsFixture({ storage: saved });
  assert.equal(controller.snapshot().activeOrder.state, 'uncertain');
  await assert.rejects(controller.approvePayment(id), /cannot/);
});

test('expired funding can be cancelled, and expired payment requires a new approval', async () => {
  let time = 100;
  const controller = createCardsFixture({ now: () => time });
  const quote = await controller.quote('25');
  time = quote.validUntil;
  await assert.rejects(controller.begin(quote.id), /expired/);
  await controller.cancel(quote.id);
  const id = await funded(controller);
  const old = controller.snapshot().activeOrder.challenge;
  time = old.validUntil;
  await assert.rejects(controller.approvePayment(id), /expired/);
  const fresh = await controller.checkStatus(id);
  assert.equal(fresh.state, 'paymentReview');
  assert.notEqual(fresh.challenge.id, old.id);
  assert.equal((await controller.approvePayment(id)).state, 'issuing');
});

test('a cancelled purchase keeps confirmed swap funds for the next card after reload', async () => {
  const saved = storage(), scenario = 'partial-usdc';
  let controller = createCardsFixture({ storage: saved, scenario });
  const order = await controller.quote('5.25');
  assert.equal(order.minimumOutUsdcAtomic, '3250000');
  await controller.begin(order.id);
  assert.equal((await controller.checkStatus(order.id)).state, 'paymentReview');
  await controller.cancel(order.id);
  controller = createCardsFixture({ storage: saved, scenario });
  assert.equal(controller.snapshot().availableUsdcAtomic, '5300000');
  const next = await controller.quote('5.25');
  assert.equal(next.state, 'paymentReview');
  assert.equal(next.fundingQuoteId, null);
  await controller.approvePayment(next.id);
  assert.equal(controller.snapshot().availableUsdcAtomic, '50000');
});
