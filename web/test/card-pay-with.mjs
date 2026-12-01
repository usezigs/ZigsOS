// Cards "Pay with" funding-source planner (Phase 4).
// Run: node web/test/card-pay-with.mjs   (Node 26)
import assert from 'node:assert/strict';
import { cardFundingSources, formatShortfallDecimal } from '../card-pay-with.js';

// Exact decimal formatting for shortfall prefill
assert.equal(formatShortfallDecimal('50000000'), '50');
assert.equal(formatShortfallDecimal('12340000'), '12.34');
assert.equal(formatShortfallDecimal('500000'), '0.5');
assert.equal(formatShortfallDecimal('1'), '0.000001');
assert.equal(formatShortfallDecimal('0'), '0');
assert.equal(formatShortfallDecimal('not-a-number'), '');

// Full multi-asset wallet: Public USDC covers, Private USDC partial, SOL/ZEC route to Swap/Move
{
  const options = cardFundingSources({
    sides: {
      usdc: { priv: 20, pub: 75.5 },
      sol: { priv: 1.25, pub: 0.5 },
      zec: { priv: 2.0, pub: 0.4 },
    },
    shortfallUsdcAtomic: '50000000',
    hasSharedPublic: true,
    hasPrivateSol: true,
  });
  assert.deepEqual(
    options.map((o) => o.id),
    ['public-usdc', 'private-usdc', 'private-sol', 'public-sol', 'private-zec', 'public-zec'],
  );
  assert.equal(options[0].covers, true);
  assert.equal(options[0].available, true);
  assert.equal(options[0].tag, 'Covers shortfall');
  assert.equal(options[0].actionLabel, 'Send public USDC');
  assert.equal(options[1].covers, false);
  assert.equal(options[1].available, false);
  assert.equal(options[1].tag, 'Not available yet');
  assert.equal(options[1].actionLabel, '');
  assert.equal(options[2].actionLabel, 'Open Swap');
  assert.equal(options[3].actionLabel, 'Open Swap');
  assert.equal(options[4].actionLabel, 'Open Swap');
  assert.equal(options[5].actionLabel, 'Make ZEC private');
}

// Unavailable capabilities suppress their USDC options even if numbers were non-zero
{
  const options = cardFundingSources({
    sides: {
      usdc: { priv: 100, pub: 100 },
      sol: { priv: 0, pub: 0 },
      zec: { priv: 0, pub: 0 },
    },
    shortfallUsdcAtomic: '50000000',
    hasSharedPublic: false,
    hasPrivateSol: false,
  });
  assert.deepEqual(options, []);
}

// Empty wallet returns no wallet options (external wallet fallback stays in UI)
{
  const options = cardFundingSources({
    sides: {
      usdc: { priv: 0, pub: 0 },
      sol: { priv: 0, pub: 0 },
      zec: { priv: 0, pub: 0 },
    },
    shortfallUsdcAtomic: '50000000',
    hasSharedPublic: true,
    hasPrivateSol: true,
  });
  assert.deepEqual(options, []);
}

// Exact threshold boundary: 50.00 public USDC covers 50_000_000 atomic USDC
{
  const [opt] = cardFundingSources({
    sides: { usdc: { priv: 0, pub: 50 } },
    shortfallUsdcAtomic: '50000000',
    hasSharedPublic: true,
    hasPrivateSol: false,
  });
  assert.equal(opt.id, 'public-usdc');
  assert.equal(opt.covers, true);
  assert.equal(opt.available, true);
  assert.equal(opt.tag, 'Covers shortfall');
}

console.log('card-pay-with: ok');
