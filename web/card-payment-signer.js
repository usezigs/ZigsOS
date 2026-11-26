import { CARD_SOLANA_CHAIN } from './card-laso-signin.js';
import { isAddress } from './sol/plain/guard.js';
import { MAINNET_USDC_MINT as CARD_USDC_MINT } from './solana-asset-mints.js';

export { CARD_USDC_MINT };
export const PREPAID_CARD_PRODUCT = 'usa_prepaid_card';
export const RELOADABLE_TOP_UP_PRODUCT = 'reloadable_card_top_up';
const productTerms = new Map([
  [PREPAID_CARD_PRODUCT, { path: 'get-card', maxCents: 100_000 }],
  [RELOADABLE_TOP_UP_PRODUCT, { path: 'fund-card-balance', maxCents: 1_000_000 }],
]);
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const COMPUTE = 'ComputeBudget111111111111111111111111111111';
const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const text = new TextDecoder('utf-8', { fatal: true });

function invalid() { return new Error('The card payment differs from the approved USDC transaction.'); }

export function assertCardPaymentTerms({ payer, terms, payees, feePayers, now, expectedProduct = PREPAID_CARD_PRODUCT }) {
  const { faceCents, paymentUsdcAtomic, payTo, feePayer, validUntil, resourceUrl,
    network, asset, scheme, recentBlockhash, x402Version, product, providerFeeUsdcAtomic, maxTimeoutSeconds } = terms;
  const known = productTerms.get(expectedProduct);
  if (!known || !Number.isSafeInteger(faceCents) || faceCents < 500 || faceCents > known.maxCents
    || !Number.isSafeInteger(now) || !Number.isSafeInteger(validUntil) || validUntil <= now
    || !Number.isInteger(maxTimeoutSeconds) || maxTimeoutSeconds < 1 || maxTimeoutSeconds > 300
    || validUntil - now > maxTimeoutSeconds * 1000
    || scheme !== 'exact' || x402Version !== 2 || product !== expectedProduct || providerFeeUsdcAtomic !== '0'
    || network !== CARD_SOLANA_CHAIN || asset !== CARD_USDC_MINT
    || paymentUsdcAtomic !== String(BigInt(faceCents) * 10_000n)
    || resourceUrl !== `https://laso.finance/${known.path}?amount=${(faceCents / 100).toFixed(2).replace(/\.?0+$/, '')}`
    || ![payer, payTo, feePayer].every(isAddress) || new Set([payer, payTo, feePayer]).size !== 3
    || !payees.has(payTo) || !feePayers.has(feePayer)
    || (recentBlockhash !== undefined && !isAddress(recentBlockhash))) throw invalid();
}

function checkCompute(instruction, option, size, getValue, expected) {
  const bytes = instruction.data;
  if (instruction.accounts.length || bytes?.length !== size || bytes[0] !== option
    || new DataView(bytes.buffer, bytes.byteOffset, size)[getValue](1, true) !== expected) throw invalid();
}

// Shared by the local signer and the server-side verifier after each has
// checked its own trusted approval terms.
export async function assertCardPaymentMessage({ payer, terms, bytes, decodeMessage, deriveAssociatedTokenAddress }) {
  if (!(bytes instanceof Uint8Array) || bytes.length > 1103 || bytes[0] !== 0x80) throw invalid();
  const decoded = decodeMessage(bytes);
  const { header, staticAccounts: keys, instructions: encoded, lifetimeToken } = decoded;
  if (decoded.version !== 0 || decoded.addressTableLookups?.length || header?.numSignerAccounts !== 2
    || header.numReadonlySignerAccounts !== 1 || !Array.isArray(keys) || keys.length !== 8
    || new Set(keys).size !== 8 || keys[0] !== terms.feePayer || keys[1] !== payer
    || header.numReadonlyNonSignerAccounts !== 4 || !isAddress(lifetimeToken)
    || (terms.recentBlockhash && lifetimeToken !== terms.recentBlockhash)
    || !Array.isArray(encoded) || encoded.length !== 4) throw invalid();
  const [source, destination] = await Promise.all([payer, terms.payTo].map((owner) =>
    deriveAssociatedTokenAddress({ owner, mint: CARD_USDC_MINT, tokenProgram: TOKEN })));
  if (!isAddress(source) || !isAddress(destination) || source === destination
    || !keys.slice(2, 4).includes(source) || !keys.slice(2, 4).includes(destination)) throw invalid();
  const instructions = encoded.map((ix) => ({ program: keys[ix.programAddressIndex], data: ix.data,
    accounts: Array.from(ix.accountIndices ?? [], (index) => keys[index]) }));
  const [limit, price, transfer, memo] = instructions;
  if (limit.program !== COMPUTE || price.program !== COMPUTE || transfer.program !== TOKEN || memo.program !== MEMO) throw invalid();
  checkCompute(limit, 2, 5, 'getUint32', 20_000);
  checkCompute(price, 3, 9, 'getBigUint64', 1n);
  if (transfer.accounts.length !== 4 || [source, CARD_USDC_MINT, destination, payer]
    .some((key, index) => transfer.accounts[index] !== key) || transfer.data?.length !== 10
    || transfer.data[0] !== 12 || transfer.data[9] !== 6
    || new DataView(transfer.data.buffer, transfer.data.byteOffset, 10).getBigUint64(1, true) !== BigInt(terms.paymentUsdcAtomic)
    || memo.accounts.length || memo.data?.length !== 32 || !/^[a-f0-9]{32}$/.test(text.decode(memo.data))) throw invalid();
}

// The reviewed x402 SDK supplies the v0 decoder and ATA derivation. The account
// independently checks message bytes before the passkey can unlock its signing key.
export function createCardPaymentSigner({ payer, approval, policy, sign, now = Date.now, expectedProduct }) {
  if (typeof policy?.decodeMessage !== 'function' || typeof policy?.deriveAssociatedTokenAddress !== 'function'
    || !Array.isArray(policy.payees) || !Array.isArray(policy.feePayers)) throw invalid();
  const terms = Object.freeze({ ...approval });
  const payees = new Set(policy.payees), feePayers = new Set(policy.feePayers);
  const { decodeMessage, deriveAssociatedTokenAddress } = policy;
  const check = () => assertCardPaymentTerms({ payer, terms, payees, feePayers, now: now(), expectedProduct });
  check();
  let used = false;
  return Object.freeze({ address: payer, async signTransactions(transactions) {
    if (used || !Array.isArray(transactions) || transactions.length !== 1) throw invalid();
    used = true;
    const { messageBytes: message, signatures } = transactions[0] ?? {};
    if (!(message instanceof Uint8Array) || message.length > 1103 || message[0] !== 0x80
      || !signatures || Object.keys(signatures).length !== 2
      || signatures[payer] !== null || signatures[terms.feePayer] !== null) throw invalid();
    const bytes = Uint8Array.from(message);
    await assertCardPaymentMessage({ payer, terms, bytes, decodeMessage, deriveAssociatedTokenAddress });
    check();
    return [{ [payer]: await sign(bytes, check) }];
  } });
}
