// Verify the only transaction shape this card product can submit. Codecs and
// RPC are server dependencies, never values supplied by the browser.
import { assertCardPaymentMessage, assertCardPaymentTerms } from '../../web/card-payment-signer.js';
import { base58Bytes, base64Bytes, GENESIS, isAddress, isSignature, toBase64 } from '../../web/sol/plain/guard.js';
import { keyOfBase58 } from '../../web/sol/docs.js';

const encode = new TextEncoder();
const decode = new TextDecoder('utf-8', { fatal: true });
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const sameBytes = (left, right) => !!left && !!right && left.length === right.length
  && left.every((byte, index) => byte === right[index]);
const invalid = () => new Error('The signed card payment could not be verified.');

function sameFields(actual, expected) {
  return actual && typeof actual === 'object' && !Array.isArray(actual)
    && Object.keys(actual).length === Object.keys(expected).length
    && Object.entries(expected).every(([key, value]) => Object.hasOwn(actual, key)
      && (typeof value === 'object' ? sameFields(actual[key], value) : actual[key] === value));
}

function splitCardWire(value) {
  const wire = base64Bytes(value);
  // A v0 packet has two 64-byte signature slots and the canonical one-byte
  // shortvec prefix. The signed message begins immediately after those slots.
  if (!wire || wire.length > 1232 || wire.length <= 129 || wire[0] !== 2 || wire[129] !== 0x80) {
    throw invalid();
  }
  return { sponsorSignature: wire.subarray(1, 65), payerSignature: wire.subarray(65, 129),
    transactionMessage: wire.subarray(129) };
}

export function createCardPilotPaymentVerifier({ readTerms, decodeMessage, encodeMessage,
  deriveAssociatedTokenAddress, verifyWalletSignatureStrict, payees, feePayers, now = Date.now, expectedProduct } = {}) {
  if (![readTerms, decodeMessage, encodeMessage, deriveAssociatedTokenAddress,
    verifyWalletSignatureStrict, now].every((call) => typeof call === 'function')
    || !Array.isArray(payees) || !payees.length || !Array.isArray(feePayers) || !feePayers.length) throw invalid();
  const allowedPayees = new Set(payees), allowedFeePayers = new Set(feePayers);

  return async function verifyPayment({ order, approval, envelope }) {
    try {
      if (order?.state !== 'paymentReview' || !order.challenge || !sameFields(approval, order.challenge)) throw invalid();
      const terms = await readTerms(order);
      if (!terms || terms.faceCents !== order.faceCents || terms.paymentUsdcAtomic !== order.paymentUsdcAtomic
        || terms.paymentUsdcAtomic !== approval.amountUsdcAtomic || terms.payTo !== approval.payee
        || terms.feePayer !== approval.feePayer || terms.validUntil !== approval.validUntil) throw invalid();
      const { payer } = order;
      const checkTerms = () => assertCardPaymentTerms({ payer, terms, payees: allowedPayees,
        feePayers: allowedFeePayers, now: now(), expectedProduct });
      checkTerms();

      const signed = JSON.parse(decode.decode(base64Bytes(envelope) ?? new Uint8Array()));
      const transaction = signed?.payload?.transaction;
      const accepted = { scheme: terms.scheme, network: terms.network, asset: terms.asset,
        amount: terms.paymentUsdcAtomic, payTo: terms.payTo, maxTimeoutSeconds: terms.maxTimeoutSeconds,
        extra: { feePayer: terms.feePayer,
          ...(terms.recentBlockhash ? { recentBlockhash: terms.recentBlockhash } : {}) } };
      const expected = { x402Version: terms.x402Version, resource: { url: terms.resourceUrl },
        accepted, payload: { transaction } };
      if (!sameFields(signed, expected)) throw invalid();
      const { sponsorSignature, payerSignature, transactionMessage } = splitCardWire(transaction);
      if (sponsorSignature.some(Boolean) || !payerSignature.some(Boolean)) throw invalid();

      const message = decodeMessage(transactionMessage);
      if (!sameBytes(transactionMessage, encodeMessage(message))) throw invalid();
      await assertCardPaymentMessage({ payer, terms, bytes: transactionMessage,
        decodeMessage: () => message, deriveAssociatedTokenAddress });
      if (await verifyWalletSignatureStrict(keyOfBase58(payer), transactionMessage, hex(payerSignature)) !== true) {
        throw invalid();
      }
      const digest = await crypto.subtle.digest('SHA-256', transactionMessage);
      checkTerms();
      return Object.freeze({ dispatchId: `sha256:${hex(new Uint8Array(digest))}`,
        payer, challengeId: approval.id, resourceUrl: terms.resourceUrl,
        paymentSignature: toBase64(encode.encode(JSON.stringify(expected))), transactionMessage,
        recentBlockhash: message.lifetimeToken });
    } catch {
      throw invalid();
    }
  };
}

export function finalizedCardPaymentMessage(result, signature) {
  if (!isSignature(signature) || !Number.isSafeInteger(result?.slot) || result.slot < 1
    || result.meta?.err !== null || result.version !== 0 || !Array.isArray(result.transaction)
    || result.transaction.length !== 2 || result.transaction[1] !== 'base64') return null;
  const { sponsorSignature, payerSignature, transactionMessage } = splitCardWire(result.transaction[0]);
  return payerSignature.some(Boolean) && sameBytes(sponsorSignature, base58Bytes(signature))
    ? transactionMessage : null;
}

export function createCardFinalityVerifier({ rpc } = {}) {
  if (typeof rpc !== 'function') throw new Error('A trusted Solana Mainnet RPC is required.');
  return async function verifyFinalizedPayment({ signature, proof }) {
    try {
      if (!isSignature(signature) || !(proof?.transactionMessage instanceof Uint8Array)
        || await rpc('getGenesisHash', []) !== GENESIS.mainnet) return false;
      const result = await rpc('getTransaction', [signature, {
        commitment: 'finalized', encoding: 'base64', maxSupportedTransactionVersion: 0,
      }]);
      return sameBytes(finalizedCardPaymentMessage(result, signature), proof.transactionMessage);
    } catch {
      return false;
    }
  };
}

export async function isCardPaymentBlockhashValid(rpc, blockhash) {
  const unavailable = () => new Error('Could not verify the card payment on Solana Mainnet.');
  if (!isAddress(blockhash) || await rpc('getGenesisHash', []) !== GENESIS.mainnet) throw unavailable();
  const result = await rpc('isBlockhashValid', [blockhash, { commitment: 'confirmed' }]);
  if (!Number.isSafeInteger(result?.context?.slot) || result.context.slot < 1 || typeof result.value !== 'boolean') {
    throw unavailable();
  }
  return result.value;
}
