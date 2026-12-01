// Cards "Pay with" funding-source planner and wallet navigation bridge (Phase 4).
// Presentation and routing only: every preparation step uses the existing Send, Move, or Swap
// flow with its own review and approval rules. Card-payment signing is untouched.

const USDC_SCALE = 1_000_000;

/** Format atomic USDC (6 decimals) as a plain decimal string for Send amount prefill. */
export function formatShortfallDecimal(atomic) {
  if (typeof atomic !== 'string' || !/^\d{1,20}$/.test(atomic)) return '';
  const n = BigInt(atomic);
  const whole = n / 1_000_000n;
  const frac = String(n % 1_000_000n).padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

function formatAmount(amount, unit, maxFrac = 6) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '';
  return amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: maxFrac,
  }) + ' ' + unit;
}

function usdcCoverage(amount, shortfallUsdcAtomic) {
  if (typeof shortfallUsdcAtomic !== 'string' || !/^\d{1,20}$/.test(shortfallUsdcAtomic)) {
    return { covers: false, tag: '' };
  }
  const have = BigInt(Math.floor(amount * USDC_SCALE));
  const need = BigInt(shortfallUsdcAtomic);
  return have >= need
    ? { covers: true, tag: 'Covers shortfall' }
    : { covers: false, tag: 'Partial' };
}

function addUsdcOptions(out, usdc, shortfallUsdcAtomic, { hasPublicUsdc, hasPrivateSol }) {
  if (hasPublicUsdc && typeof usdc?.pub === 'number' && usdc.pub > 0) {
    const cov = usdcCoverage(usdc.pub, shortfallUsdcAtomic);
    out.push({
      id: 'public-usdc',
      label: 'Public USDC',
      balance: formatAmount(usdc.pub, 'USDC', 2),
      tag: cov.tag,
      covers: cov.covers,
      available: true,
      note: 'Send public USDC directly to your card account. Review and approvals apply.',
      actionLabel: 'Send public USDC',
    });
  }
  if (hasPrivateSol && typeof usdc?.priv === 'number' && usdc.priv > 0) {
    out.push({
      id: 'private-usdc',
      label: 'Private USDC',
      balance: formatAmount(usdc.priv, 'USDC', 2),
      tag: 'Not available yet',
      covers: false,
      available: false,
      note: 'Private USDC cannot be made public yet. Use public USDC or another wallet.',
      actionLabel: '',
    });
  }
}

/** True only when Swap can execute private SOL → public USDC (live, enabled, and not plan-quoted). */
export function canSwapPrivateSolToUsdc({ solOn = false, network = '', dataset = {} } = {}) {
  const plansBlock = dataset?.plans === '1' && dataset?.planSwaps === '1';
  return !!solOn && network === 'mainnet'
    && dataset?.nearLive === '1' && dataset?.nearSolUsdc === '1' && !plansBlock;
}

function addSwapOptions(out, sol, zec, { swapSolToUsdc }) {
  if (typeof sol?.priv === 'number' && sol.priv > 0) {
    out.push({
      id: 'private-sol',
      label: 'Private SOL',
      balance: formatAmount(sol.priv, 'SOL', 4),
      tag: swapSolToUsdc ? 'Swap to USDC' : 'Estimates only',
      covers: false,
      available: !!swapSolToUsdc,
      note: swapSolToUsdc
        ? 'Swap private SOL to public USDC first, then fund your card account.'
        : 'SOL to USDC swap is estimates only right now. Convert to public USDC externally or use another wallet.',
      actionLabel: swapSolToUsdc ? 'Open Swap' : '',
    });
  }
  if (typeof sol?.pub === 'number' && sol.pub > 0) {
    out.push({
      id: 'public-sol',
      label: 'Public SOL',
      balance: formatAmount(sol.pub, 'SOL', 4),
      tag: 'Swap not live',
      covers: false,
      available: false,
      note: 'Public SOL to USDC swap is not live yet. Convert to public USDC externally or use another wallet.',
      actionLabel: '',
    });
  }
  if (typeof zec?.priv === 'number' && zec.priv > 0) {
    out.push({
      id: 'private-zec',
      label: 'Private ZEC',
      balance: formatAmount(zec.priv, 'ZEC', 4),
      tag: 'Swap not live',
      covers: false,
      available: false,
      note: 'ZEC to USDC swap is not live yet. Convert to public USDC externally or use another wallet.',
      actionLabel: '',
    });
  }
  if (typeof zec?.pub === 'number' && zec.pub > 0) {
    out.push({
      id: 'public-zec',
      label: 'Public ZEC',
      balance: formatAmount(zec.pub, 'ZEC', 4),
      tag: 'Swap not live',
      covers: false,
      available: false,
      note: 'Make ZEC private is available on Overview, but ZEC to USDC swap is not live yet.',
      actionLabel: '',
    });
  }
}

/**
 * Ordered list of wallet funding sources for a card USDC shortfall.
 * Always ends with the external-wallet address option.
 */
export function cardFundingSources({
  sides = {},
  shortfallUsdcAtomic = '0',
  hasPublicUsdc = false,
  hasPrivateSol = false,
  swapSolToUsdc = false,
} = {}) {
  const out = [];
  addUsdcOptions(out, sides.usdc, shortfallUsdcAtomic, { hasPublicUsdc, hasPrivateSol });
  addSwapOptions(out, sides.sol, sides.zec, { swapSolToUsdc });
  return out;
}

/** Lazily bound wallet host for live Cards inside the main Zigs browser app. */
export async function loadWalletPayWithHost() {
  const [sidesMod, solMod, stateMod, loopMod, walletMod] = await Promise.all([
    import('./app-balance-sides.js'),
    import('./app-sol.js'),
    import('./app-state.js'),
    import('./app-loop.js'),
    import('./app-wallet.js'),
  ]);
  return {
    listSources(shortfallUsdcAtomic) {
      if (!stateMod.state.gid) return [];
      const dataset = globalThis.document?.documentElement?.dataset;
      return cardFundingSources({
        sides: {
          usdc: sidesMod.assetSides('usdc'),
          sol: sidesMod.assetSides('sol'),
          zec: sidesMod.assetSides('zec'),
        },
        shortfallUsdcAtomic,
        hasPublicUsdc: solMod.publicUsdcReady(),
        hasPrivateSol: solMod.solOn(),
        swapSolToUsdc: canSwapPrivateSolToUsdc({
          solOn: solMod.solOn(),
          network: stateMod.state.g?.network,
          dataset,
        }),
      });
    },
    choose(sourceId, { payer, shortfallUsdcAtomic }) {
      const amount = formatShortfallDecimal(shortfallUsdcAtomic);
      if (sourceId === 'public-usdc') {
        const target = solMod.prefillCardUsdcSend(payer, amount);
        if (target === 'plain') {
          solMod.openPublicSolana('send');
          return;
        }
        walletMod.openSendPage();
        stateMod.ui.sendAsset = 'usdc';
        loopMod.render();
        return;
      }
      if (sourceId === 'private-sol') {
        stateMod.ui.tab = 'swap';
        loopMod.render();
      }
    },
  };
}
