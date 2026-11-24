import assert from 'node:assert/strict';
import test from 'node:test';
import { CardOrderApprovalExpiredError, createCardOrderJournal, reserveCardPaymentDispatch } from '../src/card-order-journal.js';
import { RELOADABLE_TOP_UP_PRODUCT } from '../../web/card-payment-signer.js';
import { createCardPaymentProgress } from '../src/card-payment-progress.js';

function memoryStorage() {
  let records = new Map(), tail = Promise.resolve();
  return {
    records: () => new Map(records),
    transaction(run) {
      const result = tail.then(async () => {
        const next = new Map(records);
        const value = await run({ get: async (key) => next.get(key),
          put: async (key, body) => { next.set(key, body); } });
        records = next;
        return value;
      });
      tail = result.catch(() => {});
      return result;
    },
  };
}

// Synthetic codec exercises the journal contract and context binding. Base64 is not encryption.
const codec = {
  seal: async (context, plaintext) => Buffer.from(JSON.stringify({ context, plaintext })).toString('base64'),
  open: async (context, sealed) => {
    const result = JSON.parse(Buffer.from(sealed, 'base64').toString());
    if (result.context !== context) throw new Error('Synthetic context mismatch');
    return result.plaintext;
  },
};
const ownerId = 'example-owner', payer = 'example-payer';
const quote = { id: 'order:1', ownerId, payer, fundingQuoteId: 'funding:1', faceCents: 500,
  providerFeeUsdcAtomic: '0', paymentUsdcAtomic: '5000000', sourceLamports: '31250000',
  networkFeeLamports: '5000', validUntil: 1000 };
const balances = { availableLamports: '1000000000', availableFeeLamports: '100000' };
const approval = { id: 'challenge:1', payee: 'example-payee', feePayer: 'example-fee-payer',
  amountUsdcAtomic: quote.paymentUsdcAtomic, validUntil: 2000 };
const request = { dispatchId: 'dispatch:1', approval };
const receipt = { ...request, settlementRef: 'receipt:1', amountUsdcAtomic: approval.amountUsdcAtomic,
  challengeId: approval.id, payee: approval.payee };
const journalFor = (storage, options = {}) => createCardOrderJournal({
  storage, codec, ownerId, payer, now: () => 500, ...options,
});

async function funded(journal) {
  await journal.create(quote, balances);
  await journal.advance(quote.id, { type: 'beginFunding', approval: quote });
  const confirmed = await journal.advance(quote.id, { type: 'fundingConfirmed', fundingRef: 'confirmed:1',
    amountUsdcAtomic: quote.paymentUsdcAtomic });
  assert.equal(confirmed.state, 'funded');
  return journal.advance(quote.id, { type: 'preparePayment', challenge: approval });
}

test('simultaneous creates reserve one active order and exact repeated create is idempotent', async () => {
  const storage = memoryStorage(), first = journalFor(storage), second = journalFor(storage);
  const other = { ...quote, id: 'order:2', fundingQuoteId: 'funding:2' };
  const results = await Promise.allSettled([first.create(quote, balances), second.create(other, balances)]);
  assert.equal(results[0].status, 'fulfilled');
  assert.match(results[1].reason.message, /active card order/);
  assert.equal((await second.active()).id, quote.id);
  assert.deepEqual(await first.create(quote, balances), results[0].value);
  assert.deepEqual(await journalFor(storage, { now: () => 1100 }).create(quote, balances), results[0].value);
  await assert.rejects(first.create({ ...quote, faceCents: 501 }, balances), /different terms/);
  await first.advance(quote.id, { type: 'cancel' });
  assert.equal(await second.active(), null);
  assert.equal((await second.create(other, balances)).state, 'review');
  assert.equal((await first.get(quote.id)).state, 'cancelled');
});

test('a single committed dispatch claim survives concurrent calls and recovery', async () => {
  const storage = memoryStorage(), first = journalFor(storage), second = journalFor(storage);
  assert.equal((await funded(first)).state, 'paymentReview');
  await assert.rejects(first.claimDispatch(quote.id, { ...request,
    approval: { ...approval, amountUsdcAtomic: '4000000' } }), /changed/);
  assert.equal((await second.get(quote.id)).state, 'paymentReview');
  const claims = await Promise.all([first.claimDispatch(quote.id, request), second.claimDispatch(quote.id, request)]);
  assert.deepEqual(claims.map(({ claimed }) => claimed).sort(), [false, true]);
  const reopened = journalFor(storage);
  assert.equal((await reopened.get(quote.id)).state, 'dispatching');
  assert.equal((await reopened.recoverInterrupted(quote.id)).state, 'uncertain');
  assert.equal((await first.claimDispatch(quote.id, request)).claimed, false);
  await assert.rejects(first.claimDispatch(quote.id, { ...request, dispatchId: 'dispatch:2' }), /different dispatch/);
  await assert.rejects(first.advance(quote.id, { ...receipt, type: 'settled', challengeId: 'mismatched' }), /matched/);
  const readyForCard = await first.advance(quote.id, { ...receipt, type: 'settled' });
  assert.equal(readyForCard.state, 'issuing');
  const issued = await first.advance(quote.id, { type: 'cardReady', settlementRef: receipt.settlementRef,
    providerToken: 'example-token-not-for-storage', card: { id: 'card:1', lastFour: '4242',
      balanceCents: 500, expiry: '05/27', number: 'synthetic-number', cvv: 'synthetic-cvv' } });
  assert.deepEqual(issued.card, { id: 'card:1', lastFour: '4242', balanceCents: 500, expiry: '05/27' });
  assert.equal(await reopened.active(), null);
  for (const ciphertext of storage.records().values()) {
    const { plaintext } = JSON.parse(Buffer.from(ciphertext, 'base64'));
    assert.doesNotMatch(plaintext, /example-token-not-for-storage|synthetic-number|synthetic-cvv/);
  }
});

test('a near-expiry payment cannot reserve dispatch and still permits a fresh review', async () => {
  let now = 500;
  const journal = journalFor(memoryStorage(), { now: () => now, minApprovalRemainingMs: 100 });
  await funded(journal);
  now = 1900;
  await assert.rejects(journal.claimDispatch(quote.id, request), CardOrderApprovalExpiredError);
  const old = await journal.get(quote.id);
  assert.equal(old.state, 'paymentReview');
  assert.equal(old.dispatchId, undefined);
  const newApproval = { ...approval, id: 'challenge:refreshed', validUntil: 2300 };
  await journal.advance(quote.id, { type: 'refreshPayment', challenge: newApproval, expectedChallengeId: approval.id });
  assert.equal((await journal.claimDispatch(quote.id, { ...request, approval: newApproval })).claimed, true);
});

test('one signed payment cannot reserve a dispatch in both card products', async () => {
  const storage = memoryStorage(), prepaid = journalFor(storage);
  await funded(prepaid);
  await storage.transaction((tx) => reserveCardPaymentDispatch(tx, { codec, ownerId, payer,
    product: RELOADABLE_TOP_UP_PRODUCT, orderId: 'top-up:1', dispatchId: request.dispatchId }));
  await assert.rejects(prepaid.claimDispatch(quote.id, request), /already been used/);
  assert.equal((await prepaid.get(quote.id)).state, 'paymentReview');
  assert.equal((await prepaid.claimDispatch(quote.id, { ...request, dispatchId: 'dispatch:other' })).claimed, true);
  await assert.rejects(storage.transaction((tx) => reserveCardPaymentDispatch(tx, { codec, ownerId, payer,
    product: RELOADABLE_TOP_UP_PRODUCT, orderId: 'top-up:1', dispatchId: 'dispatch:other' })), /already been used/);
});

test('existing USDC persists without a swap and short funds cannot reserve a payment', async () => {
  const storage = memoryStorage(), first = journalFor(storage), second = journalFor(storage);
  const direct = { ...quote, fundingQuoteId: null, sourceLamports: '0', networkFeeLamports: '0',
    openingUsdcAtomic: quote.paymentUsdcAtomic, minimumOutUsdcAtomic: '0' };
  const availableUsdcAtomic = quote.paymentUsdcAtomic;
  assert.equal((await first.create(direct, { availableUsdcAtomic })).state, 'funded');
  assert.equal((await second.active()).minimumOutUsdcAtomic, '0');
  await second.advance(quote.id, { type: 'preparePayment', challenge: approval, availableUsdcAtomic });
  await assert.rejects(first.claimDispatch(quote.id, { ...request, availableUsdcAtomic: '4999999' }), /more USDC/);
  assert.equal((await second.active()).state, 'paymentReview');
  assert.equal((await second.claimDispatch(quote.id, { ...request, availableUsdcAtomic })).claimed, true);
  assert.equal((await first.claimDispatch(quote.id, { ...request, availableUsdcAtomic })).claimed, false);
});

test('polling uses the issuer card reference durably matched to the correct payment', async () => {
  const storage = memoryStorage(), first = journalFor(storage);
  const scope = { ownerId, payer, orderId: quote.id };
  await funded(first);
  await first.claimDispatch(quote.id, request);
  await first.advance(quote.id, { ...receipt, type: 'settled' });
  assert.equal(await first.resolveCard(scope), null);
  const acknowledged = { type: 'issuerCardRecorded', issuerCardId: 'example-issuer-card', settlementRef: receipt.settlementRef };
  await assert.rejects(first.advance(quote.id, { ...acknowledged, settlementRef: 'wrong-settlement' }), /could not be matched/);
  await first.advance(quote.id, acknowledged);
  const reopened = journalFor(storage);
  assert.equal((await reopened.advance(quote.id, acknowledged)).issuerCardId, acknowledged.issuerCardId);
  assert.deepEqual(await reopened.resolveCard(scope), { ...scope, cardId: acknowledged.issuerCardId,
    faceCents: quote.faceCents, settlementRef: receipt.settlementRef });
  assert.equal(await reopened.resolveCard({ ...scope, ownerId: 'another-owner' }), null);
  await assert.rejects(reopened.advance(quote.id, { type: 'cardReady', settlementRef: receipt.settlementRef,
    card: { id: 'wrong-card', lastFour: '4242', balanceCents: quote.faceCents, expiry: '05/27' } }), /could not be matched/);
  const ready = await reopened.advance(quote.id, { type: 'cardReady', settlementRef: receipt.settlementRef,
    card: { id: acknowledged.issuerCardId, lastFour: '4242', balanceCents: quote.faceCents, expiry: '05/27' } });
  assert.equal(ready.state, 'ready');
  assert.equal((await reopened.resolveCard(scope)).cardId, acknowledged.issuerCardId);
});

test('a connection lost after dispatch recovers by reading the matched settlement and never sends again', async () => {
  const storage = memoryStorage(), first = journalFor(storage);
  const order = { ...quote, fundingQuoteId: null, sourceLamports: '0', networkFeeLamports: '0',
    openingUsdcAtomic: quote.paymentUsdcAtomic, minimumOutUsdcAtomic: '0' };
  await first.create(order, { availableUsdcAtomic: order.paymentUsdcAtomic });
  await first.advance(order.id, { type: 'preparePayment', challenge: approval, availableUsdcAtomic: order.paymentUsdcAtomic });
  let sends = 0;
  const service = (orders) => createCardPaymentProgress({ orders,
    readSpendableBalance: async () => ({ payer, availableUsdcAtomic: order.paymentUsdcAtomic }),
    verifyPayment: async () => ({ dispatchId: request.dispatchId }),
    sendPayment: async () => { sends++; throw new Error('Example lost response.'); },
    readOutcome: async () => ({ status: 'settled', ...receipt, issuerCardId: 'example-issuer-card' }),
  });
  const input = { approval, envelope: 'example-signed-payment' };
  assert.equal((await service(first).submit(order.id, input)).state, 'uncertain');
  const reopened = service(journalFor(storage));
  assert.equal((await reopened.submit(order.id, input)).state, 'uncertain');
  const recovered = await reopened.checkStatus(order.id);
  assert.equal(recovered.state, 'issuing');
  assert.equal(recovered.issuerCardId, 'example-issuer-card');
  assert.equal(sends, 1);
});

test('rejects ownership or payer substitution and retains an unresolved provider credit', async () => {
  const storage = memoryStorage(), first = journalFor(storage);
  await funded(first);
  await assert.rejects(journalFor(storage, { ownerId: 'different-owner' }).get(quote.id), /verified/);
  await assert.rejects(journalFor(storage, { payer: 'different-payer' }).active(), /verified/);
  assert.throws(() => first.advance(quote.id, { type: 'dispatch', ...request }), /Claim/);
  assert.throws(() => first.claimDispatch(quote.id, { ...request, payer: 'different-payer' }), /different/);
  assert.throws(() => first.advance(quote.id, { type: 'cancel', orderId: 'order:2' }), /different/);
  await first.claimDispatch(quote.id, request);
  const credit = { ...receipt, type: 'credited', creditRef: 'provider-credit:1' };
  await assert.rejects(first.advance(quote.id, { ...credit, creditedUsdcAtomic: '1' }), /credit.*matched/);
  assert.equal((await first.advance(quote.id, { ...credit,
    creditedUsdcAtomic: quote.paymentUsdcAtomic })).state, 'credit');
  await assert.rejects(first.create({ ...quote, id: 'order:2' }, balances), /active card order/);
});

test('independent funding survives a quote outage and an expired provider challenge', async () => {
  const storage = memoryStorage(), first = journalFor(storage);
  await first.create(quote, balances);
  await first.advance(quote.id, { type: 'beginFunding', approval: quote });
  await first.advance(quote.id, { type: 'fundingConfirmed', fundingRef: 'confirmed:1',
    amountUsdcAtomic: quote.paymentUsdcAtomic });
  const reopened = journalFor(storage, { now: () => 2000 });
  const resumed = await reopened.active();
  assert.equal(resumed.state, 'funded');
  assert.equal(resumed.fundingRef, 'confirmed:1');
  await assert.rejects(reopened.claimDispatch(quote.id, request), /cannot/);
  await assert.rejects(reopened.advance(quote.id, { type: 'preparePayment', challenge: approval }), /expired/);
  assert.equal((await reopened.active()).state, 'funded');
  const fresh = { ...approval, id: 'challenge:2', validUntil: 3000 };
  assert.equal((await reopened.advance(quote.id, { type: 'preparePayment', challenge: fresh })).state, 'paymentReview');
});

test('verified funding, challenge, dispatch and settlement references cannot authorize another order', async () => {
  const first = journalFor(memoryStorage());
  await funded(first);
  await first.claimDispatch(quote.id, request);
  await first.advance(quote.id, { ...receipt, type: 'settled' });
  await first.advance(quote.id, { type: 'cardReady', settlementRef: receipt.settlementRef,
    card: { id: 'card:1', lastFour: '4242', balanceCents: 500, expiry: '05/27' } });

  const other = { ...quote, id: 'order:2', fundingQuoteId: 'funding:2' };
  await first.create(other, balances);
  await first.advance(other.id, { type: 'beginFunding', approval: other });
  const funding = { type: 'fundingConfirmed', fundingRef: 'confirmed:1', amountUsdcAtomic: other.paymentUsdcAtomic };
  await assert.rejects(first.advance(other.id, funding), /funding reference.*already/);
  assert.equal((await first.get(other.id)).state, 'sourcePending');
  await first.advance(other.id, { ...funding, fundingRef: 'confirmed:2' });
  await assert.rejects(first.advance(other.id, { type: 'preparePayment', challenge: approval }), /challenge reference.*already/);
  assert.equal((await first.get(other.id)).state, 'funded');
  const challenge = { ...approval, id: 'challenge:2' };
  await first.advance(other.id, { type: 'preparePayment', challenge });
  await assert.rejects(first.claimDispatch(other.id, { dispatchId: request.dispatchId, approval: challenge }), /dispatch reference.*already/);
  assert.equal((await first.get(other.id)).state, 'paymentReview');
  await first.claimDispatch(other.id, { dispatchId: 'dispatch:2', approval: challenge });
  const settlement = { ...receipt, type: 'settled', dispatchId: 'dispatch:2', challengeId: challenge.id };
  await assert.rejects(first.advance(other.id, settlement), /settlement reference.*already/);
  assert.equal((await first.get(other.id)).state, 'dispatching');
  assert.equal((await first.advance(other.id, { ...settlement, settlementRef: 'receipt:2' })).state, 'issuing');
});

test('a sealing failure rolls back the order and active reservation together', async () => {
  const storage = memoryStorage();
  const failingCodec = { ...codec, seal(context, plaintext) {
    if (context.includes('cards:v1:index')) throw new Error('Synthetic codec unavailable');
    return codec.seal(context, plaintext);
  } };
  const failed = journalFor(storage, { codec: failingCodec });
  await assert.rejects(failed.create(quote, balances), /protected for storage/);
  assert.equal(storage.records().size, 0);
  assert.equal(await failed.active(), null);
  assert.equal((await journalFor(storage).create(quote, balances)).state, 'review');
});
