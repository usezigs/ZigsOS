// Read the account the approved Solana x402 signer would debit. Callers supply the
// cardholder's verified payer, trusted RPC and canonical ATA derivation. No routes or signing.
import { keyOfBase58 } from '../../web/sol/docs.js';
import { LASO_SOLANA_USDC } from './laso-card-quotes.js';

const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const MAX_AMOUNT = (1n << 64n) - 1n;
const address = (value) => typeof value === 'string' && keyOfBase58(value) !== null;

export async function readCardUsdcBalance({ payer, rpc, deriveAssociatedTokenAddress }) {
  if (!address(payer) || typeof rpc !== 'function' || typeof deriveAssociatedTokenAddress !== 'function') {
    throw new Error('The card funding wallet is unavailable.');
  }
  const account = await deriveAssociatedTokenAddress({ owner: payer, mint: LASO_SOLANA_USDC, tokenProgram: TOKEN_PROGRAM });
  if (!address(account) || account === payer || await rpc('getGenesisHash', []) !== MAINNET_GENESIS) {
    throw new Error('Could not verify the card wallet on Solana Mainnet.');
  }
  const response = await rpc('getAccountInfo', [account, { commitment: 'finalized', encoding: 'jsonParsed' }]);
  const slot = response?.context?.slot;
  if (!Number.isSafeInteger(slot) || slot < 0 || !Object.hasOwn(response, 'value')) {
    throw new Error('Could not confirm the card wallet’s USDC balance.');
  }
  const value = response.value;
  if (value === null) return { payer, account, slot, initialized: false, availableUsdcAtomic: '0' };
  const { program, parsed } = value?.data || {};
  const info = parsed?.info;
  const amount = info?.tokenAmount?.amount;
  if (value?.owner !== TOKEN_PROGRAM || value.executable !== false || program !== 'spl-token'
    || parsed?.type !== 'account' || info?.mint !== LASO_SOLANA_USDC || info?.owner !== payer
    || info?.state !== 'initialized' || info?.isNative !== false || info?.tokenAmount?.decimals !== 6
    || typeof amount !== 'string' || !/^(?:0|[1-9]\d{0,19})$/.test(amount) || BigInt(amount) > MAX_AMOUNT) {
    throw new Error('The card wallet’s USDC account could not be verified for payments.');
  }
  return { payer, account, slot, initialized: true, availableUsdcAtomic: amount };
}
