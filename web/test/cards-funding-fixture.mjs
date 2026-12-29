import assert from 'node:assert/strict';
import test from 'node:test';
import { createCardsFixture } from '../../solspike/harness/cards-fixture-controller.mjs';
import { deriveProgramAddress } from '../sol/pda.js';
import { deriveUsdcWithdrawalAccounts } from '../sol/usdc-withdraw-proof.js';

// Canonical Solana USDC account for the synthetic payer used in this fixture.
const examplePayer = '8DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const exampleTokenAccount = '5YfoL5RbuE2rLrYuwxYpz5ssT34rajLj9xdAXW3gC24S';

function fixture(scenario = 'funding-journey') {
  const records = new Map();
  const storage = { getItem: (key) => records.get(key), setItem: (key, value) => records.set(key, value) };
  const reload = () => createCardsFixture({ storage, scenario, now: () => 1_800_000_000_000 });
  return { reload, records };
}

test('checks available USDC before offering any shielded or receive route', async () => {
  const { reload } = fixture();
  const controller = reload();
  assert.equal(controller.snapshot().availableUsdcAtomic, '10000000');
  const stages = [];
  controller.subscribe((snap) => stages.push(snap.activeOrder?.state));
  const order = await controller.quote('10');
  assert.equal(order.state, 'paymentReview');
  assert.deepEqual(stages, ['paymentReview']);
  assert.equal(order.fundingSource, undefined);
  assert.equal(controller.snapshot().fundingPlan, null);
  assert.equal(controller.snapshot().availableUsdcAtomic, '10000000');
});

test('plans for the shortfall using only eligible wallet balances and keeps edited amounts unsubmitted', async () => {
  const { reload, records } = fixture();
  const controller = reload();
  const plan = await controller.quote('25');
  assert.equal(plan.paymentUsdcAtomic, '25000000');
  assert.equal(plan.availableUsdcAtomic, '10000000');
  assert.equal(plan.shortfallUsdcAtomic, '15000000');
  assert.deepEqual(plan.options, [
    { id: 'shielded-usdc', available: true, asset: 'USDC', decimals: 6, balanceAtomic: '1000000000',
      amountAtomic: '15000000', networkFeeAtomic: '5000', networkFeeAsset: 'SOL', feeDecimals: 9 },
    { id: 'shielded-sol', available: true, asset: 'SOL', decimals: 9, balanceAtomic: '10000000000',
      amountAtomic: '93750000', networkFeeAtomic: '5000', networkFeeAsset: 'SOL', feeDecimals: 9 },
    { id: 'receive-usdc', available: true, fallback: true },
  ]);
  await assert.rejects(controller.selectFunding('shielded-zec'), /cannot cover/);
  await controller.clearFundingPlan();
  assert.equal(controller.snapshot().fundingPlan, null);
  assert.equal(controller.snapshot().activeOrder, null);
  assert.equal(records.size, 0);
});

test('only offers receive when the wallet has no qualifying source', async () => {
  for (const [scenario, amount, shortfall] of [
    ['funding-journey-no-source', '25', '25000000'],
    ['funding-journey-zec', '60', '50000000'],
  ]) {
    const controller = fixture(scenario).reload();
    const plan = await controller.quote(amount);
    assert.equal(plan.shortfallUsdcAtomic, shortfall);
    assert.equal(plan.selected, 'receive-usdc');
    assert.deepEqual(plan.options, [{ id: 'receive-usdc', available: true, fallback: true }]);
    const order = await controller.recheckFunding();
    assert.equal(order.state, 'paymentReview');
    assert.equal(order.dispatchId, undefined);
    assert.equal(order.receivedUsdcAtomic, shortfall);
  }
});

for (const source of [{ id: 'shielded-usdc', asset: 'USDC', amount: '15000000', decimals: 6 },
  { id: 'shielded-sol', asset: 'SOL', amount: '93750000', decimals: 9 }]) {
  test(`${source.asset} review preserves its units and reloads each payment milestone`, async () => {
    const { reload } = fixture('funding-journey-interrupted');
    let controller = reload();
    const plan = await controller.quote('25');
    const review = await controller.selectFunding(source.id);
    assert.equal(review.state, 'review');
    assert.equal(review.minimumOutUsdcAtomic, '15000000');
    assert.equal(review.sourceLamports, source.asset === 'SOL' ? source.amount : '0');
    const { tokenAccount } = await deriveUsdcWithdrawalAccounts(deriveProgramAddress, review.payer);
    assert.equal(tokenAccount, exampleTokenAccount);
    assert.equal(review.payer, examplePayer);
    assert.equal(plan.tokenAccount, exampleTokenAccount);
    assert.deepEqual(review.fundingSource, { id: source.id, asset: source.asset, amountAtomic: source.amount,
      decimals: source.decimals, destination: exampleTokenAccount, networkFeeAtomic: '5000', networkFeeAsset: 'SOL', feeDecimals: 9 });

    controller = reload();
    const { id } = review;
    assert.deepEqual(controller.snapshot().activeOrder.fundingSource, review.fundingSource);
    assert.equal((await controller.begin(id)).state, 'sourcePending');
    await assert.rejects(controller.cancel(id), /cannot/);
    await assert.rejects(controller.approvePayment(id), /cannot/);
    assert.equal(controller.snapshot().availableUsdcAtomic, '10000000');

    controller = reload();
    assert.equal(controller.snapshot().activeOrder.state, 'sourcePending');
    const funded = await controller.checkStatus(id);
    assert.equal(funded.state, 'funded');
    assert.equal(funded.deliveredUsdcAtomic, '15000000');
    assert.equal(controller.snapshot().availableUsdcAtomic, '25000000');
    assert.equal(funded.dispatchId, undefined);

    controller = reload();
    const payment = await controller.checkStatus(id);
    assert.equal(payment.state, 'paymentReview');
    assert.equal(payment.fundingRef, funded.fundingRef);
    assert.equal((await controller.approvePayment(id)).state, 'dispatching');

    controller = reload();
    assert.equal(controller.snapshot().activeOrder.state, 'uncertain');
    assert.equal(controller.snapshot().cards.length, 0);
    assert.equal(controller.snapshot().availableUsdcAtomic, '0');
    await assert.rejects(controller.approvePayment(id), /cannot/);
    assert.equal((await controller.checkStatus(id)).state, 'issuing');
    assert.equal(controller.snapshot().cards.length, 0);
    assert.equal((await controller.checkStatus(id)).state, 'ready');
    assert.equal(reload().snapshot().cards[0].balanceCents, 2500);
    assert.equal(reload().snapshot().availableUsdcAtomic, '0');
  });
}

test('private ZEC requires the withdrawal and matching simulated swap payout before card payment review', async () => {
  const { reload, records } = fixture('funding-journey-zec');
  let controller = reload();
  const plan = await controller.quote('25');
  assert.deepEqual(plan.options, [
    { id: 'shielded-zec', available: true, asset: 'ZEC', decimals: 8, balanceAtomic: '100000000',
      amountAtomic: '30000000', networkFeeAtomic: '10000', networkFeeAsset: 'ZEC', feeDecimals: 8 },
    { id: 'receive-usdc', available: true, fallback: true },
  ]);
  const review = await controller.selectFunding('shielded-zec');
  const { id, fundingSource } = review;
  const { depositAddress, refundAddress } = fundingSource;
  assert.match(depositAddress, /^t1[1-9A-HJ-NP-Za-km-z]{33}$/);
  assert.match(refundAddress, /^t1[1-9A-HJ-NP-Za-km-z]{33}$/);
  assert.notEqual(depositAddress, refundAddress);
  assert.equal(review.minimumOutUsdcAtomic, '15000000');
  assert.equal(review.sourceLamports, '0');
  assert.equal(review.networkFeeLamports, '0');
  assert.deepEqual(fundingSource, {
    id: 'shielded-zec', asset: 'ZEC', amountAtomic: '30000000', decimals: 8,
    destination: plan.tokenAccount, depositAddress, refundAddress,
    networkFeeAtomic: '10000', networkFeeAsset: 'ZEC', feeDecimals: 8,
  });
  await assert.rejects(controller.approvePayment(id), /cannot/);

  assert.equal((await controller.begin(id)).fundingPhase, 'withdrawalPending');
  controller = reload();
  assert.equal(controller.snapshot().activeOrder.fundingPhase, 'withdrawalPending');
  assert.equal(controller.snapshot().availableUsdcAtomic, '10000000');
  await assert.rejects(controller.approvePayment(id), /cannot/);
  const pending = await controller.checkStatus(id);
  assert.equal(pending.state, 'sourcePending');
  assert.equal(pending.fundingPhase, 'swapPending');
  assert.equal(pending.withdrawalRef, `withdrawal:${id}`);

  controller = reload();
  assert.equal(controller.snapshot().activeOrder.id, id);
  assert.equal(controller.snapshot().activeOrder.fundingPhase, 'swapPending');
  assert.equal(controller.snapshot().availableUsdcAtomic, '10000000');
  await assert.rejects(controller.approvePayment(id), /cannot/);
  const funded = await controller.checkStatus(id);
  assert.equal(funded.state, 'funded');
  assert.equal(funded.swapRef, `swap:${id}`);
  assert.equal(funded.deliveredUsdcAtomic, '15000000');
  assert.equal(controller.snapshot().availableUsdcAtomic, '25000000');
  await assert.rejects(controller.approvePayment(id), /cannot/);

  controller = reload();
  const payment = await controller.checkStatus(id);
  assert.equal(payment.id, id);
  assert.equal(payment.state, 'paymentReview');
  assert.equal(payment.swapRef, funded.swapRef);
  assert.equal((await controller.approvePayment(id)).state, 'issuing');
  assert.equal((await controller.checkStatus(id)).state, 'ready');
  assert.equal(reload().snapshot().cards[0].balanceCents, 2500);
  assert.equal(reload().snapshot().availableUsdcAtomic, '0');

  const [key, text] = [...records][0];
  const saved = JSON.parse(text);
  saved.orders[0].swapRef = 'example-wrong-order';
  records.set(key, JSON.stringify(saved));
  assert.equal(reload().snapshot().cards.length, 0);
  assert.match(reload().snapshot().error, /could not be read/);
});

test('checking example USDC receipt unlocks separate payment and preserves funds after cancellation', async () => {
  const { reload } = fixture();
  let controller = reload();
  await controller.quote('25');
  assert.equal((await controller.selectFunding('receive-usdc')).selected, 'receive-usdc');
  assert.equal(controller.snapshot().availableUsdcAtomic, '10000000');
  const review = await controller.recheckFunding();
  assert.equal(review.state, 'paymentReview');
  assert.equal(review.fundingSource, undefined);
  assert.equal(review.receivedUsdcAtomic, '15000000');

  controller = reload();
  await controller.cancel(review.id);
  controller = reload();
  assert.equal(controller.snapshot().availableUsdcAtomic, '25000000');
  assert.equal((await controller.quote('25')).state, 'paymentReview');
  assert.equal(controller.snapshot().fundingPlan, null);
});
