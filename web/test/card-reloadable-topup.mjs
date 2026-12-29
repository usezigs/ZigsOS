import assert from 'node:assert/strict';
import test from 'node:test';
import { createCardReloadableTopUp } from '../card-reloadable-topup.js';
import { CARD_SOLANA_CHAIN } from '../card-laso-signin.js';
import { CARD_USDC_MINT, RELOADABLE_TOP_UP_PRODUCT } from '../card-payment-signer.js';
import { toBase64 } from '../sol/plain/guard.js';

const ownerId = 'example-owner';
const orderId = 'example-top-up';
const proposalId = 'example-existing-proposal';
const payer = '8DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const payee = '9DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const feePayer = 'ADYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const tokenAccount = 'BDYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const now = 1_800_000_000_000;
const terms = Object.freeze({
  x402Version: 2, product: RELOADABLE_TOP_UP_PRODUCT, faceCents: 525,
  providerFeeUsdcAtomic: '0', resourceUrl: 'https://laso.finance/fund-card-balance?amount=5.25',
  scheme: 'exact', network: CARD_SOLANA_CHAIN, asset: CARD_USDC_MINT,
  paymentUsdcAtomic: '5250000', payTo: payee, feePayer, maxTimeoutSeconds: 30, validUntil: now + 30_000,
});
const challenge = Object.freeze({ id: 'example-challenge', payee, feePayer,
  amountUsdcAtomic: terms.paymentUsdcAtomic, validUntil: terms.validUntil });
const request = Object.freeze({ network: CARD_SOLANA_CHAIN, asset: CARD_USDC_MINT, tokenAccount,
  amountUsdcAtomic: '3250000', payer });
const order = Object.freeze({ id: orderId, product: terms.product, payer, state: 'paymentReview',
  faceCents: terms.faceCents, paymentUsdcAtomic: terms.paymentUsdcAtomic, providerFeeUsdcAtomic: '0', challenge });
const needsFunding = Object.freeze({ ...order, state: 'needsFunding', funding: Object.freeze({
  network: CARD_SOLANA_CHAIN, asset: CARD_USDC_MINT, tokenAccount,
  availableUsdcAtomic: '2000000', shortfallUsdcAtomic: '3250000',
}) });
const message = new Uint8Array([0x80, 5, 3]);
const signature = new Uint8Array(64).fill(8);
const transaction = toBase64(new Uint8Array([2, ...new Uint8Array(64), ...signature, ...message]));
const signedResult = Object.freeze({ x402Version: 2, payload: Object.freeze({ transaction }) });

function fixture({ review = { order, approval: terms }, submit, withdrawalRequest = request, build, reconcile } = {}) {
  let time = now, signatures = 0, signerRequests = 0;
  const calls = [];
  const signer = { address: payer, async signTransactions(batch) {
    assert.deepEqual(batch, [{ messageBytes: message }]);
    signatures += 1;
    return [{ [payer]: signature }];
  } };
  const controller = createCardReloadableTopUp({
    ownerId, payer, payees: [payee], feePayers: [feePayer], now: () => time,
    deriveAssociatedTokenAddress: async ({ owner, mint, tokenProgram }) => {
      assert.equal(owner, payer);
      assert.equal(mint, CARD_USDC_MINT);
      assert.equal(tokenProgram, 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
      return tokenAccount;
    },
    accounts: { async reloadableTopUpSigner(owner, address, approved) {
      signerRequests += 1;
      assert.equal(owner, ownerId);
      assert.equal(address, payer);
      assert.equal(approved.order.ownerId, ownerId);
      assert.equal(approved.order.product, RELOADABLE_TOP_UP_PRODUCT);
      assert.equal(approved.terms.resourceUrl, terms.resourceUrl);
      return signer;
    } },
    async buildPaymentPayload({ signer: local, x402Version, requirements, signal }) {
      assert.equal(x402Version, 2);
      assert.deepEqual(requirements, { scheme: 'exact', network: CARD_SOLANA_CHAIN, asset: CARD_USDC_MINT,
        amount: '5250000', payTo: payee, maxTimeoutSeconds: 30, extra: { feePayer } });
      if (build) return build(local, signal);
      await local.signTransactions([{ messageBytes: message }]);
      return signedResult;
    },
    api: {
      issuerStatus: () => ({ status: 'linked' }),
      latest: () => needsFunding,
      get: () => needsFunding,
      begin: () => needsFunding,
      withdrawalRequest(id) {
        calls.push(['withdrawalRequest', id]);
        return withdrawalRequest;
      },
      trackWithdrawal(id, proposal) {
        calls.push(['trackWithdrawal', id, proposal]);
        return { ...order, state: 'awaitingWithdrawal' };
      },
      checkFunding() { return { ...order, state: 'funded' }; },
      reviewPayment() { return review; },
      submit(id, details) {
        calls.push(['submit', id, details]);
        if (submit) return submit();
        return { ...order, state: 'deliveryPending' };
      },
      reconcile(id) {
        calls.push(['reconcile', id]);
        if (reconcile) return reconcile();
        return { ...order, state: 'credited' };
      },
      cancel() { return { ...order, state: 'cancelled' }; },
    },
  });
  return { controller, calls, expire: () => { time = terms.validUntil; },
    signatures: () => signatures, signerRequests: () => signerRequests };
}

test('checks the exact Solana USDC shortfall and tracks a separate existing withdrawal proposal', async () => {
  const { controller, calls, signerRequests } = fixture();
  assert.deepEqual(await controller.issuerStatus(), { status: 'linked' });
  assert.equal((await controller.latest()).state, 'needsFunding');
  assert.equal((await controller.get(orderId)).state, 'needsFunding');
  assert.equal((await controller.begin(525)).state, 'needsFunding');
  const checked = await controller.withdrawalRequest(orderId);
  assert.deepEqual(checked, request);
  assert.ok(Object.isFrozen(checked));
  assert.equal((await controller.trackWithdrawal(orderId, proposalId)).state, 'awaitingWithdrawal');
  assert.equal((await controller.checkFunding(orderId)).state, 'funded');
  assert.deepEqual(calls, [['withdrawalRequest', orderId], ['trackWithdrawal', orderId, proposalId]]);
  assert.equal(signerRequests(), 0);
});

test('refuses a changed funding destination, asset or amount', async () => {
  for (const requestChange of [{ tokenAccount: payee }, { asset: payee }, { payer: payee }, { amountUsdcAtomic: '4250000' }]) {
    const { controller } = fixture({ withdrawalRequest: { ...request, ...requestChange } });
    await assert.rejects(controller.withdrawalRequest(orderId), { code: 'invalid_request' });
  }
});

test('uses the frozen inspected review once and submits only canonical exact payment fields', async () => {
  const { controller, calls, signatures } = fixture();
  const review = await controller.reviewPayment(orderId);
  assert.ok(Object.isFrozen(review.order.challenge) && Object.isFrozen(review.approval));
  await assert.rejects(controller.submit({ ...review }), { code: 'review_required' });
  assert.equal((await controller.submit(review)).state, 'deliveryPending');
  assert.equal(signatures(), 1);
  assert.equal(calls.length, 1);
  const [operation, id, payload] = calls[0];
  assert.equal(operation, 'submit');
  assert.equal(id, orderId);
  assert.equal(payload.challengeId, challenge.id);
  assert.deepEqual(JSON.parse(atob(payload.envelope)), {
    x402Version: 2, resource: { url: terms.resourceUrl },
    accepted: { scheme: 'exact', network: CARD_SOLANA_CHAIN, asset: CARD_USDC_MINT,
      amount: terms.paymentUsdcAtomic, payTo: payee, maxTimeoutSeconds: 30, extra: { feePayer } },
    payload: { transaction },
  });
  await assert.rejects(controller.submit(review), { code: 'review_required' });
});

test('rejects a substituted product, payee, payer, public route, fee or stale quote before signing', async () => {
  const edits = [
    { approval: { ...terms, product: 'usa_prepaid_card' } },
    { approval: { ...terms, resourceUrl: 'https://laso.finance/get-card?amount=5.25' } },
    { approval: { ...terms, payTo: tokenAccount }, order: { ...order, challenge: { ...challenge, payee: tokenAccount } } },
    { order: { ...order, payer: tokenAccount } },
    { approval: { ...terms, providerFeeUsdcAtomic: '1' } },
  ];
  for (const edit of edits) {
    const { controller, signerRequests } = fixture({ review: { order, approval: terms, ...edit } });
    await assert.rejects(controller.reviewPayment(orderId));
    assert.equal(signerRequests(), 0);
  }
  const { controller, expire, signerRequests } = fixture();
  const review = await controller.reviewPayment(orderId);
  expire();
  await assert.rejects(controller.submit(review), { code: 'review_required' });
  assert.equal(signerRequests(), 0);
});

test('no API dispatch if builder did not obtain the signature or changed bytes after signing', async () => {
  const unsigned = fixture({ build: () => signedResult });
  await assert.rejects(unsigned.controller.submit(await unsigned.controller.reviewPayment(orderId)), { code: 'approval_failed' });
  assert.deepEqual(unsigned.calls, []);

  const changedWire = Uint8Array.from(atob(transaction), (byte) => byte.charCodeAt(0));
  changedWire[130] ^= 1;
  const changed = fixture({ build: async (signer) => {
    await signer.signTransactions([{ messageBytes: message }]);
    return { x402Version: 2, payload: { transaction: toBase64(changedWire) } };
  } });
  await assert.rejects(changed.controller.submit(await changed.controller.reviewPayment(orderId)), { code: 'approval_failed' });
  assert.deepEqual(changed.calls, []);
});

test('a lost response blocks another approval until explicit reconciliation finds the existing credit', async () => {
  const { controller, calls, signatures } = fixture({ submit() { throw new Error('synthetic response loss'); } });
  const review = await controller.reviewPayment(orderId);
  await assert.rejects(controller.submit(review), { code: 'payment_unknown' });
  await assert.rejects(controller.reviewPayment(orderId), { code: 'payment_unknown' });
  await assert.rejects(controller.submit(review), { code: 'payment_unknown' });
  assert.equal((await controller.reconcile(orderId)).state, 'credited');
  assert.deepEqual(calls.map(([method]) => method), ['submit', 'reconcile']);
  assert.equal(signatures(), 1);
});

test('an in-flight approval excludes concurrent attempts and abort before dispatch does not send', async () => {
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { controller, calls } = fixture({ build: async (signer) => {
    await signer.signTransactions([{ messageBytes: message }]);
    entered.resolve();
    await gate.promise;
    return signedResult;
  } });
  const review = await controller.reviewPayment(orderId);
  const abort = new AbortController();
  const pending = controller.submit(review, { signal: abort.signal });
  await entered.promise;
  await assert.rejects(controller.submit(review), { code: 'approval_in_progress' });
  await assert.rejects(controller.reviewPayment(orderId), { code: 'approval_in_progress' });
  abort.abort();
  gate.resolve();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(controller.submit(review), { code: 'review_required' });
  assert.deepEqual(calls, []);
});
