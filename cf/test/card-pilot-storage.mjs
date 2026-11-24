import assert from 'node:assert/strict';
import test from 'node:test';
import { createCardPilotEvidence, createCardPilotStorageCodec } from '../src/card-pilot-storage.js';
import { LASO_CARD_PRODUCT, LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from '../src/laso-card-quotes.js';
import { base58 } from '../../web/sol/docs.js';

const rawKey = Uint8Array.from({ length: 32 }, (_, index) => index);
const codec = await createCardPilotStorageCodec(rawKey);
const ownerId = 'example-card-owner';
const payer = base58('11'.repeat(32)), payTo = base58('22'.repeat(32)), feePayer = base58('33'.repeat(32));
const fakeCard = 'example-issued-card';
const signature = base58('44'.repeat(64));
const transactionMessage = new Uint8Array([0x80, 1, 2, 3]);
const dispatchId = `sha256:${Buffer.from(await crypto.subtle.digest('SHA-256', transactionMessage)).toString('hex')}`;
const terms = { faceCents: 525, paymentUsdcAtomic: '5250000', payTo, feePayer, validUntil: 2000,
  resourceUrl: 'https://laso.finance/get-card?amount=5.25', network: LASO_SOLANA_NETWORK,
  asset: LASO_SOLANA_USDC, scheme: 'exact', x402Version: 2, product: LASO_CARD_PRODUCT,
  providerFeeUsdcAtomic: '0', maxTimeoutSeconds: 1, recentBlockhash: base58('55'.repeat(32)) };
const approval = { id: 'example-challenge', payee: payTo, feePayer,
  amountUsdcAtomic: terms.paymentUsdcAtomic, validUntil: terms.validUntil };
const order = { id: 'example-order', ownerId, payer, state: 'paymentReview', faceCents: terms.faceCents,
  providerFeeUsdcAtomic: '0', paymentUsdcAtomic: terms.paymentUsdcAtomic, challenge: approval };
const claimed = { ...order, state: 'dispatching', dispatchId };
const proof = { payer, dispatchId, challengeId: approval.id, transactionMessage,
  resourceUrl: terms.resourceUrl, paymentSignature: 'example-payment-header-never-retained' };

function memory() {
  let records = new Map(), tail = Promise.resolve();
  return {
    get records() { return records; },
    transaction(run) {
      const result = tail.then(async () => {
        const next = new Map(records);
        const value = await run({ get: (key) => next.get(key), put: (key, sealed) => next.set(key, sealed) });
        records = next;
        return value;
      });
      tail = result.catch(() => {});
      return result;
    },
  };
}

const evidence = (storage, options = {}) => createCardPilotEvidence({ storage, codec, ownerId, payer,
  now: () => 1000, ...options });

test('the codec authenticates context and contents with distinct nonces and bounded canonical wire', async () => {
  const context = 'example-storage-context', plaintext = '\ufeff"synthetic credential and \u00e9"';
  const first = await codec.seal(context, plaintext), second = await codec.seal(context, plaintext);
  const firstBytes = Buffer.from(first, 'base64'), secondBytes = Buffer.from(second, 'base64');
  assert.equal(firstBytes[0], 1);
  assert.notDeepEqual(firstBytes.subarray(1, 13), secondBytes.subarray(1, 13));
  assert.equal(await codec.open(context, first), plaintext);
  assert.ok(!firstBytes.includes(Buffer.from('synthetic credential')));
  await assert.rejects(codec.open(`${context}:other`, first), /could not be verified/);
  const otherCodec = await createCardPilotStorageCodec(Uint8Array.from(rawKey, (value) => value ^ 1));
  await assert.rejects(otherCodec.open(context, first), /could not be verified/);
  await assert.rejects(codec.open(context, `\n${first}`), /could not be verified/);
  firstBytes[0] = 2;
  await assert.rejects(codec.open(context, firstBytes.toString('base64')), /could not be verified/);
  firstBytes[0] = 1;
  firstBytes[firstBytes.length - 1] ^= 1;
  await assert.rejects(codec.open(context, firstBytes.toString('base64')), /could not be verified/);
  await assert.rejects(codec.seal(context, '\u00e9'.repeat(32_768)), /protected for storage/);
  await assert.rejects(codec.seal(context, '\ud800'), /protected for storage/);
  await assert.rejects(codec.open(context, 'a'.repeat(50_000)), /could not be verified/);
  await assert.rejects(createCardPilotStorageCodec(rawKey.subarray(0, 31)), /protected for storage/);
});

test('concurrent reviews retain matching terms by challenge and purge only expired candidates', async () => {
  let at = 1000;
  const storage = memory(), first = evidence(storage, { now: () => at });
  const next = { ...order, challenge: { ...approval, id: 'next-review', validUntil: 2200 } };
  const nextTerms = { ...terms, validUntil: 2200 };
  assert.equal(await first.readTerms(order), null);
  at = 1200;
  await Promise.all([first.saveTerms(order, { ...terms, token: 'example-token-never-retained' }),
    first.saveTerms(next, nextTerms)]);
  const reopened = evidence(storage, { now: () => at });
  assert.deepEqual(await reopened.readTerms(order), terms);
  assert.deepEqual(await reopened.readTerms(next), nextTerms);
  await reopened.saveTerms(order, terms);
  await assert.rejects(reopened.saveTerms(order, { ...terms, recentBlockhash: base58('66'.repeat(32)) }), /protected/);
  await assert.rejects(reopened.readTerms({ ...order, challenge: { ...approval, payee: payer } }), /verified/);
  await assert.rejects(reopened.readTerms({ ...order, ownerId: 'other-owner' }), /verified/);
  const otherOwner = evidence(storage, { ownerId: 'other-owner', now: () => at });
  assert.equal(await otherOwner.readTerms({ ...order, ownerId: 'other-owner' }), null);
  at = 2000;
  assert.equal(await reopened.readTerms(order), null);
  const third = { ...next, challenge: { ...next.challenge, id: 'third-review' } };
  await reopened.saveTerms(third, nextTerms);
  assert.deepEqual(await reopened.readTerms(next), nextTerms);
  assert.deepEqual(await reopened.readTerms(third), nextTerms);
  assert.equal(storage.records.size, 1);
  assert.ok([...storage.records.keys()].every((key) => !key.includes(ownerId) && !key.includes(order.id)));
});

test('pre-finality receipts survive reopening, never overwrite a claim, and retain only projected evidence', async () => {
  const storage = memory(), first = evidence(storage);
  const receipt = { signature, issuerCardId: fakeCard, order: claimed, proof,
    pan: 'example-card-number-never-retained' };
  assert.equal(await first.readReceipt(claimed), null);
  await assert.rejects(first.recordReceipt({ ...receipt, order }), /verified/);
  await assert.rejects(first.recordReceipt({ ...receipt, proof: { ...proof, challengeId: 'wrong-review' } }), /verified/);
  await assert.rejects(first.recordReceipt({ ...receipt, proof: { ...proof, transactionMessage: new Uint8Array([0x80]) } }), /verified/);
  await Promise.all([first.recordReceipt(receipt), first.recordReceipt(receipt)]);
  await assert.rejects(first.recordReceipt({ ...receipt, signature: base58('77'.repeat(64)) }), /protected/);
  const reopened = evidence(storage);
  const recovered = await reopened.readReceipt({ ...claimed, state: 'uncertain' });
  assert.deepEqual(recovered, { signature, issuerCardId: fakeCard, transactionMessage });
  const otherOrder = { ...claimed, id: 'another-order' };
  assert.equal(await reopened.readReceipt(otherOrder), null);
  assert.equal(await reopened.readReceipt({ ...claimed, challenge: { ...approval, id: 'another-review' } }), null);
  const [sealed] = storage.records.values();
  const context = JSON.stringify(['zigs-card-pilot-evidence', 1, 'receipt', ownerId, payer,
    claimed.id, approval.id, dispatchId]);
  const plaintext = await codec.open(context, sealed);
  assert.doesNotMatch(plaintext, /example-payment-header|example-card-number|example-card-owner/);
  await reopened.recordReceipt({ ...receipt, order: otherOrder });
  const keys = [...storage.records.keys()];
  storage.records.set(keys[1], storage.records.get(keys[0]));
  await assert.rejects(reopened.readReceipt(otherOrder), /could not be verified/);
});
