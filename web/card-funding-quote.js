// Use the wallet's existing authenticated NEAR route for a card shortfall.
// This prepares review data only. The native withdrawal owns approval and signing.
import { planCardFunding } from './cards-order.js';
import { NearIntentsSwapProvider } from './near-intents-swap-provider.js';
import { nearUsdcDepositPending } from './near-swap-policy.js';
import { POOL_SWAP_MARGIN_MS, poolUsdcAddress, poolUsdcAmounts } from './sol/swap.js';
import { SWAP_SLIPPAGES } from './swap-model.js';

const positiveLamports = (value) => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)
  && BigInt(value) <= (1n << 64n) - 1n;
const TERM_KEYS = ['recipient', 'refundTo', 'amountIn', 'amountOut', 'minAmountOut', 'deadline', 'confidentiality'];

export async function quoteCardShortfall({ payer, refundTo, paymentUsdcAtomic, sourceLamports, slippageBps }, {
  readSpendableBalance, provider = new NearIntentsSwapProvider(), now = Date.now,
} = {}) {
  if (!poolUsdcAddress(payer) || typeof readSpendableBalance !== 'function') {
    throw new Error('The verified card wallet is unavailable.');
  }
  const balance = async () => {
    const observed = await readSpendableBalance(payer);
    if (observed?.payer !== payer) throw new Error('Could not verify the card wallet’s Solana USDC balance.');
    return planCardFunding(paymentUsdcAtomic, observed.availableUsdcAtomic);
  };
  const funding = await balance();
  if (funding.shortfallUsdcAtomic === '0') return Object.freeze({ kind: 'existing-usdc', ...funding });
  if (!poolUsdcAddress(refundTo) || refundTo === payer || !positiveLamports(sourceLamports)
    || !SWAP_SLIPPAGES.includes(slippageBps)) throw new Error('Review the SOL amount and refund wallet.');

  const swap = await provider.openSwap({ from: 'sol', to: 'usdc', group: true, amountAtomic: sourceLamports,
    slippageBps, recipient: payer, refundTo, confidentiality: 'public' });
  const deadline = Date.parse(swap?.deadline);
  if (swap?.to !== 'usdc' || swap.confidentiality !== 'public' || swap.recipient !== payer
    || swap.refundTo !== refundTo || swap.amountIn !== sourceLamports || !poolUsdcAddress(swap.depositAddress)
    || [payer, refundTo].includes(swap.depositAddress) || !poolUsdcAmounts(swap.amountOut, swap.minAmountOut)
    || !Number.isFinite(deadline)) throw new Error('The card swap terms could not be verified.');
  if (BigInt(swap.minAmountOut) < BigInt(funding.shortfallUsdcAtomic)) {
    throw new Error('The minimum swap payout does not cover the USDC shortfall. Review the SOL amount.');
  }
  const status = await provider.swapStatus(swap.depositAddress);
  if (status?.swap?.from !== 'sol' || status.swap.to !== 'usdc' || status.swap.plain !== true
    || status.swap.fundingEnabled !== true || !nearUsdcDepositPending(status)
    || !TERM_KEYS.every((key) => status.swap[key] === swap[key])) {
    throw new Error('The card swap is no longer available for funding.');
  }
  const fresh = await balance();
  if (fresh.availableUsdcAtomic !== funding.availableUsdcAtomic) {
    throw new Error('The card wallet’s USDC balance changed. Review funding again.');
  }
  const validUntil = deadline - POOL_SWAP_MARGIN_MS;
  const at = now();
  if (!Number.isSafeInteger(at) || at >= validUntil) throw new Error('The card funding quote expired.');
  return Object.freeze({ kind: 'swap', ...funding, swap, validUntil });
}
