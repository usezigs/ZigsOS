import assert from 'node:assert/strict';
import test from 'node:test';
import { quoteCardShortfall } from '../card-funding-quote.js';

const now = 1_800_000_000_000;
const payer = '8DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const refundTo = '9DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const depositAddress = '7DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const request = { payer, refundTo, paymentUsdcAtomic: '5000000', sourceLamports: '20000000', slippageBps: 50 };
const terms = { to: 'usdc', confidentiality: 'public', recipient: payer, refundTo, depositAddress,
  amountIn: request.sourceLamports, amountOut: '3060000', minAmountOut: '3000000',
  deadline: new Date(now + 3_600_000).toISOString() };
const quote = (overrides = {}) => {
  const swap = { ...terms, ...overrides.swap };
  return quoteCardShortfall(request, {
    provider: { openSwap: (input) => {
      assert.deepEqual(input, { from: 'sol', to: 'usdc', group: true, amountAtomic: request.sourceLamports,
        slippageBps: request.slippageBps, recipient: payer, refundTo, confidentiality: 'public' });
      return swap;
    }, swapStatus: (address) => {
      assert.equal(address, depositAddress);
      return { status: 'PENDING_DEPOSIT', swap: { ...swap, from: 'sol', plain: true, fundingEnabled: true }, ...overrides.status };
    } }, readSpendableBalance: () => ({ payer, availableUsdcAtomic: '2000000' }), now: () => now,
    ...overrides.options,
  });
};

test('card account with enough USDC needs no swap, and an unavailable or wrong balance fails closed', async () => {
  const provider = { openSwap: () => assert.fail('No swap should be quoted.') };
  const input = { payer, paymentUsdcAtomic: '5000000' };
  const result = await quoteCardShortfall(input, { provider,
    readSpendableBalance: () => ({ payer, availableUsdcAtomic: '5000000' }) });
  assert.equal(result.kind, 'existing-usdc');
  await assert.rejects(quoteCardShortfall(input, { provider, readSpendableBalance: () => ({ payer }) }), /balance/);
  await assert.rejects(quoteCardShortfall(input, { provider,
    readSpendableBalance: () => ({ payer: refundTo, availableUsdcAtomic: '5000000' }) }), /balance/);
});

test('funding review binds a usable payout floor, exact source cost, balance and open deposit', async () => {
  const value = await quote();
  assert.equal(value.kind, 'swap');
  assert.equal(value.shortfallUsdcAtomic, '3000000');
  assert.equal(value.validUntil, now + 1_800_000);
  await assert.rejects(quote({ swap: { minAmountOut: '2999999' } }), /minimum swap payout/);
  await assert.rejects(quote({ swap: { recipient: refundTo } }), /could not be verified/);
  await assert.rejects(quote({ status: { depositedAmount: '1' } }), /no longer available/);
  await assert.rejects(quote({ options: { now: () => now + 1_800_000 } }), /expired/);
  let reads = 0;
  await assert.rejects(quote({ options: { readSpendableBalance: () => ({ payer,
    availableUsdcAtomic: ++reads === 1 ? '2000000' : '2000001' }) } }), /balance changed/);
});
