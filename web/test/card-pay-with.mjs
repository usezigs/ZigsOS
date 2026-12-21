// Cards "Pay with" funding-source planner (Phase 4).
// Run: node web/test/card-pay-with.mjs   (Node 26)
import assert from 'node:assert/strict';
import {
  canSwapPrivateSolToUsdc,
  cardFundingSources,
  formatShortfallDecimal,
} from '../card-pay-with.js';

// Exact decimal formatting for shortfall prefill
assert.equal(formatShortfallDecimal('50000000'), '50');
assert.equal(formatShortfallDecimal('12340000'), '12.34');
assert.equal(formatShortfallDecimal('500000'), '0.5');
assert.equal(formatShortfallDecimal('1'), '0.000001');
assert.equal(formatShortfallDecimal('0'), '0');
assert.equal(formatShortfallDecimal('not-a-number'), '');

// Executable private SOL -> USDC swap gate
assert.equal(
  canSwapPrivateSolToUsdc({
    solOn: true,
    network: 'mainnet',
    dataset: { nearLive: '1', nearSolUsdc: '1', plans: '0', planSwaps: '0' },
  }),
  true,
);
assert.equal(
  canSwapPrivateSolToUsdc({
    solOn: true,
    network: 'mainnet',
    dataset: { nearLive: '1', nearSolUsdc: '1', plans: '1', planSwaps: '1' },
  }),
  false,
);
assert.equal(
  canSwapPrivateSolToUsdc({
    solOn: true,
    network: 'testnet',
    dataset: { nearLive: '1', nearSolUsdc: '1' },
  }),
  false,
);

// Full multi-asset wallet: only Public USDC is directly actionable when Swap is estimate-only
{
  const options = cardFundingSources({
    sides: {
      usdc: { priv: 20, pub: 75.5 },
      sol: { priv: 1.25, pub: 0.5 },
      zec: { priv: 2.0, pub: 0.4 },
    },
    shortfallUsdcAtomic: '50000000',
    hasPublicUsdc: true,
    hasPrivateSol: true,
    swapSolToUsdc: false,
  });
  assert.deepEqual(
    options.map((o) => o.id),
    ['public-usdc', 'private-usdc', 'private-sol', 'public-sol', 'private-zec', 'public-zec'],
  );
  assert.equal(options[0].covers, true);
  assert.equal(options[0].available, true);
  assert.equal(options[0].tag, 'Covers shortfall');
  assert.equal(options[0].actionLabel, 'Send public USDC');
  assert.equal(options[1].available, false);
  assert.equal(options[1].actionLabel, '');
  assert.equal(options[2].available, false);
  assert.equal(options[2].tag, 'Estimates only');
  assert.equal(options[2].actionLabel, '');
  assert.equal(options[3].available, false);
  assert.equal(options[3].actionLabel, '');
  assert.equal(options[4].available, false);
  assert.equal(options[4].actionLabel, '');
  assert.equal(options[5].available, false);
  assert.equal(options[5].actionLabel, '');
}

// When live private SOL -> USDC swap is enabled, Private SOL offers Open Swap
{
  const [opt] = cardFundingSources({
    sides: { sol: { priv: 1.5, pub: 0 } },
    shortfallUsdcAtomic: '50000000',
    hasPublicUsdc: false,
    hasPrivateSol: true,
    swapSolToUsdc: true,
  });
  assert.equal(opt.id, 'private-sol');
  assert.equal(opt.available, true);
  assert.equal(opt.tag, 'Swap to USDC');
  assert.equal(opt.actionLabel, 'Open Swap');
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
    hasPublicUsdc: false,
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
    hasPublicUsdc: true,
    hasPrivateSol: true,
  });
  assert.deepEqual(options, []);
}

// Exact threshold boundary: 50.00 public USDC covers 50_000_000 atomic USDC
{
  const [opt] = cardFundingSources({
    sides: { usdc: { priv: 0, pub: 50 } },
    shortfallUsdcAtomic: '50000000',
    hasPublicUsdc: true,
    hasPrivateSol: false,
  });
  assert.equal(opt.id, 'public-usdc');
  assert.equal(opt.covers, true);
  assert.equal(opt.available, true);
  assert.equal(opt.tag, 'Covers shortfall');
}

// Preserve the final base unit on both sides of the coverage boundary.
{
  const source = pub => cardFundingSources({
    sides: { usdc: { pub } }, shortfallUsdcAtomic: '16000002', hasPublicUsdc: true,
  })[0];
  assert.equal(source(16.000002).covers, true);
  assert.equal(source(16.000001).balance, '16.000001 USDC');
  assert.match(source(16.000001).note, /Another 0\.000001 USDC needed/);
  assert.equal(source(16.0000019).covers, false);
  assert.equal(source(Infinity), undefined);
}

console.log('card-pay-with: ok');
