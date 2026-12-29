import { CARD_SOLANA_CHAIN } from './card-laso-signin.js';
import { assertCardPaymentTerms, CARD_USDC_MINT, RELOADABLE_TOP_UP_PRODUCT } from './card-payment-signer.js';
import { planCardFunding } from './cards-order.js';
import { base64Bytes, isAddress, toBase64 } from './sol/plain/guard.js';

const SPL_TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const PRODUCT = RELOADABLE_TOP_UP_PRODUCT;
const REF = /^[a-z0-9:_-]{1,160}$/i;
const STATES = new Set(['needsFunding', 'awaitingWithdrawal', 'funded', 'paymentReview',
  'dispatching', 'uncertain', 'deliveryPending', 'credited', 'issuerCredit', 'cancelled']);
const DISPATCHED = new Set(['dispatching', 'uncertain', 'deliveryPending', 'credited', 'issuerCredit']);
const WIRE_SIGNATURES = 129;
const ACTIONS = ['issuerStatus', 'latest', 'get', 'begin', 'withdrawalRequest', 'trackWithdrawal', 'checkFunding',
  'reviewPayment', 'submit', 'reconcile', 'cancel'];
const ENCODE = new TextEncoder();
const isRef = (value) => typeof value === 'string' && REF.test(value);
const isAmount = (value) => Number.isSafeInteger(value) && value >= 500 && value <= 1_000_000;
const includesBytes = (bytes, offset, expected) => expected.every((item, index) => bytes[offset + index] === item);
const messages = {
  unavailable: 'Reloadable cards are unavailable on this device.',
  invalid_request: 'This top-up could not be verified for the linked card wallet.',
  review_required: 'Review a current top-up before approving payment.',
  approval_in_progress: 'A top-up approval is already in progress.',
  approval_failed: 'The wallet could not approve the reviewed top-up.',
  payment_unknown: 'Payment may have been sent. Check this top-up before trying again.',
};

class TopUpError extends Error {
  constructor(code) {
    super(messages[code]);
    this.name = 'TopUpError';
    this.code = code;
  }
}

const error = (code) => new TopUpError(code);

function paymentRequirements(terms) {
  const { scheme, network, asset, paymentUsdcAtomic: amount, payTo, maxTimeoutSeconds, feePayer, recentBlockhash } = terms;
  return Object.freeze({ scheme, network, asset, amount, payTo, maxTimeoutSeconds,
    extra: Object.freeze({ feePayer, ...(recentBlockhash === undefined ? {} : { recentBlockhash }) }) });
}

async function signedEnvelope({ signer, payer, terms, buildPaymentPayload, signal }) {
  if (signer?.address !== payer || typeof signer.signTransactions !== 'function') throw error('approval_failed');
  let started = false, approvedMessage, approvedSignature;
  const boundSigner = Object.freeze({
    address: payer,
    async signTransactions(transactions, options) {
      signal?.throwIfAborted();
      const message = transactions?.[0]?.messageBytes;
      if (started || !Array.isArray(transactions) || transactions.length !== 1
        || !(message instanceof Uint8Array) || message[0] !== 0x80 || message.length > 1103) {
        throw error('approval_failed');
      }
      started = true;
      const messageCopy = Uint8Array.from(message);
      const signatures = await signer.signTransactions(transactions, options);
      const signature = signatures?.[0]?.[payer];
      if (!(signature instanceof Uint8Array) || signature.length !== 64 || !signature.some(Boolean)) {
        throw error('approval_failed');
      }
      approvedMessage = messageCopy;
      approvedSignature = Uint8Array.from(signature);
      return signatures;
    },
  });
  const requirements = paymentRequirements(terms);
  const result = await buildPaymentPayload({ signer: boundSigner, x402Version: 2, requirements, signal });
  const transaction = result?.payload?.transaction;
  const bytes = base64Bytes(transaction);
  if (result?.x402Version !== 2 || !approvedMessage || !approvedSignature || !bytes
    || bytes[0] !== 2 || bytes.length !== WIRE_SIGNATURES + approvedMessage.length
    || bytes.subarray(1, 65).some(Boolean) || !includesBytes(bytes, 65, approvedSignature)
    || !includesBytes(bytes, WIRE_SIGNATURES, approvedMessage)) throw error('approval_failed');
  return toBase64(ENCODE.encode(JSON.stringify({ x402Version: 2, resource: { url: terms.resourceUrl },
    accepted: requirements, payload: { transaction } })));
}

// The caller supplies an authenticated API scoped to one owner and its linked
// payer. The browser never sends providers a payment header itself.
export function createCardReloadableTopUp({ api, ownerId, payer, accounts, buildPaymentPayload,
  deriveAssociatedTokenAddress, payees, feePayers, now = Date.now } = {}) {
  if (!isRef(ownerId) || !isAddress(payer) || !ACTIONS.every((action) => typeof api?.[action] === 'function')
    || ![accounts?.reloadableTopUpSigner, buildPaymentPayload, deriveAssociatedTokenAddress, now]
      .every((call) => typeof call === 'function')
    || !Array.isArray(payees) || !payees.length || !payees.every(isAddress)
    || !Array.isArray(feePayers) || !feePayers.length || !feePayers.every(isAddress)) throw error('unavailable');

  const allowedPayees = new Set(payees), allowedFeePayers = new Set(feePayers);
  let currentReview = null, reviewing = false, submitting = false, unresolvedOrder;

  function validateOrder(order, id) {
    if (!isRef(order?.id) || (id !== undefined && order.id !== id) || order.product !== PRODUCT
      || order.payer !== payer || !STATES.has(order.state) || !isAmount(order.faceCents)
      || order.paymentUsdcAtomic !== String(BigInt(order.faceCents) * 10_000n)
      || order.providerFeeUsdcAtomic !== '0') throw error('invalid_request');
    return order;
  }

  function validateTerms(terms) {
    try {
      assertCardPaymentTerms({ payer, terms, payees: allowedPayees, feePayers: allowedFeePayers,
        now: now(), expectedProduct: PRODUCT });
    } catch {
      throw error('review_required');
    }
  }

  function captureReview(result, id) {
    const order = validateOrder(result?.order, id);
    const { challenge } = order;
    const returned = result?.approval;
    if (order.state !== 'paymentReview' || !isRef(challenge?.id) || !returned
      || order.faceCents !== returned.faceCents || order.paymentUsdcAtomic !== returned.paymentUsdcAtomic
      || challenge.amountUsdcAtomic !== returned.paymentUsdcAtomic || challenge.payee !== returned.payTo
      || challenge.feePayer !== returned.feePayer || challenge.validUntil !== returned.validUntil) {
      throw error('review_required');
    }
    const { faceCents, paymentUsdcAtomic, providerFeeUsdcAtomic, payTo, feePayer, validUntil,
      resourceUrl, network, asset, scheme, recentBlockhash, x402Version, product, maxTimeoutSeconds } = returned;
    const approval = Object.freeze({ faceCents, paymentUsdcAtomic, providerFeeUsdcAtomic, payTo, feePayer, validUntil,
      resourceUrl, network, asset, scheme, recentBlockhash, x402Version, product, maxTimeoutSeconds });
    validateTerms(approval);
    const scopedChallenge = Object.freeze({ id: challenge.id, payee: challenge.payee, feePayer: challenge.feePayer,
      amountUsdcAtomic: challenge.amountUsdcAtomic, validUntil: challenge.validUntil });
    return Object.freeze({
      order: Object.freeze({ id, product, payer, state: order.state, faceCents: order.faceCents,
        paymentUsdcAtomic: order.paymentUsdcAtomic, providerFeeUsdcAtomic: order.providerFeeUsdcAtomic,
        challenge: scopedChallenge }),
      approval,
    });
  }

  function checkAction(id) {
    if (!isRef(id)) throw error('invalid_request');
    if (reviewing || submitting) throw error('approval_in_progress');
    if (unresolvedOrder) throw error('payment_unknown');
  }

  return Object.freeze({
    issuerStatus: (...args) => api.issuerStatus(...args),
    async latest(options) {
      const order = await api.latest(options);
      return order === null ? null : validateOrder(order);
    },
    async get(id, options) {
      if (!isRef(id)) throw error('invalid_request');
      return validateOrder(await api.get(id, options), id);
    },
    async begin(faceCents, options) {
      if (reviewing || submitting) throw error('approval_in_progress');
      if (unresolvedOrder) throw error('payment_unknown');
      if (!isAmount(faceCents)) throw error('invalid_request');
      const order = validateOrder(await api.begin(faceCents, options));
      if (order.faceCents !== faceCents) throw error('invalid_request');
      return order;
    },
    async withdrawalRequest(id, options) {
      checkAction(id);
      const order = validateOrder(await api.get(id, options), id);
      const funding = order.funding;
      if (order.state !== 'needsFunding' || !funding) throw error('invalid_request');
      const amountUsdcAtomic = planCardFunding(order.paymentUsdcAtomic, funding.availableUsdcAtomic).shortfallUsdcAtomic;
      const tokenAccount = await deriveAssociatedTokenAddress({ owner: payer, mint: CARD_USDC_MINT, tokenProgram: SPL_TOKEN_PROGRAM });
      const request = await api.withdrawalRequest(id, options);
      if (!isAddress(tokenAccount) || tokenAccount === payer || funding.tokenAccount !== tokenAccount
        || funding.shortfallUsdcAtomic !== amountUsdcAtomic || amountUsdcAtomic === '0'
        || request?.network !== CARD_SOLANA_CHAIN || request.asset !== CARD_USDC_MINT
        || request.payer !== payer || request.tokenAccount !== tokenAccount
        || request.amountUsdcAtomic !== amountUsdcAtomic) throw error('invalid_request');
      return Object.freeze({ network: CARD_SOLANA_CHAIN, asset: CARD_USDC_MINT, tokenAccount, amountUsdcAtomic, payer });
    },
    async trackWithdrawal(id, proposalId, options) {
      checkAction(id);
      if (!isRef(proposalId)) throw error('invalid_request');
      return validateOrder(await api.trackWithdrawal(id, proposalId, options), id);
    },
    async checkFunding(id, options) {
      if (!isRef(id)) throw error('invalid_request');
      return validateOrder(await api.checkFunding(id, options), id);
    },
    async reviewPayment(id, { signal } = {}) {
      checkAction(id);
      signal?.throwIfAborted();
      currentReview = null;
      reviewing = true;
      try {
        const result = await api.reviewPayment(id, { signal });
        signal?.throwIfAborted();
        currentReview = captureReview(result, id);
        return currentReview;
      } finally {
        reviewing = false;
      }
    },
    async submit(review, { signal } = {}) {
      if (submitting || reviewing) throw error('approval_in_progress');
      if (unresolvedOrder) throw error('payment_unknown');
      if (!review || review !== currentReview) throw error('review_required');
      signal?.throwIfAborted();
      currentReview = null;
      submitting = true;
      try {
        const { order, approval: terms } = review;
        let envelope;
        try {
          validateTerms(terms);
          const signer = await accounts.reloadableTopUpSigner(ownerId, payer,
            { order: Object.freeze({ ...order, ownerId }), terms }, { signal });
          signal?.throwIfAborted();
          envelope = await signedEnvelope({ signer, payer, terms, buildPaymentPayload, signal });
          validateTerms(terms);
          signal?.throwIfAborted();
        } catch (cause) {
          signal?.throwIfAborted();
          throw cause instanceof TopUpError ? cause : error('approval_failed');
        }

        try {
          const result = validateOrder(await api.submit(order.id, { challengeId: order.challenge.id, envelope }, { signal }), order.id);
          signal?.throwIfAborted();
          if (result.paymentUsdcAtomic === order.paymentUsdcAtomic && result.state === 'funded' && result.dispatchSkipped === true) {
            return result;
          }
          if (result.paymentUsdcAtomic !== order.paymentUsdcAtomic || !DISPATCHED.has(result.state)) {
            throw error('payment_unknown');
          }
          if (result.state === 'uncertain' || result.state === 'dispatching') unresolvedOrder = order.id;
          return result;
        } catch {
          unresolvedOrder = order.id;
          throw error('payment_unknown');
        }
      } finally {
        submitting = false;
      }
    },
    async reconcile(id, options) {
      if (!isRef(id)) throw error('invalid_request');
      if (submitting || reviewing) throw error('approval_in_progress');
      const order = validateOrder(await api.reconcile(id, options), id);
      if (unresolvedOrder === id && !['dispatching', 'uncertain'].includes(order.state)) unresolvedOrder = undefined;
      return order;
    },
    async cancel(id, options) {
      checkAction(id);
      if (currentReview?.order.id === id) currentReview = null;
      return validateOrder(await api.cancel(id, options), id);
    },
  });
}
