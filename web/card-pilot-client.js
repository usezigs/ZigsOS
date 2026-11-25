import { cardAccountLinkMessage, isCardAccountToken, validCardAccountAudience } from './card-account-link.js';
import { CARD_SOLANA_CHAIN } from './card-laso-signin.js';
import { CARD_USDC_MINT } from './card-payment-signer.js';
import { CARD_LIMITS, planCardFunding } from './cards-order.js';
import { base64Bytes, isAddress, toBase64 } from './sol/plain/guard.js';

const ROOT = '/api/cards/pilot';
const RELOADABLE = '/reloadable';
export const RELOADABLE_CARD_LIMITS = Object.freeze({ minCents: 500, maxCents: 1_000_000 });
const TOP_UP_STATES = new Set(['needsFunding', 'awaitingWithdrawal', 'funded', 'paymentReview',
  'dispatching', 'uncertain', 'deliveryPending', 'credited', 'issuerCredit', 'cancelled']);
const DELIVERY_STATES = new Set(['acknowledged', 'paid', 'bridging', 'delivered', 'credited', 'failed']);
const ISSUANCE_STATES = new Set(['unavailable', 'notStarted', 'pending', 'expired', 'ready']);
const ATOMIC = /^(?:0|[1-9][0-9]{0,19})$/;
const MAX_RESPONSE_BYTES = 24 * 1024;
const TIMEOUT_MS = 20_000;
const SUBMITTED_STATES = new Set(['dispatching', 'uncertain', 'issuing', 'ready', 'credit']);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const reference = (value) => typeof value === 'string' && /^[a-z0-9:_-]{1,160}$/i.test(value);
const ownerReference = (value) => reference(value) && value.length <= 128;
const validAmount = (value) => Number.isSafeInteger(value) && value >= CARD_LIMITS.minCents && value <= CARD_LIMITS.maxCents;
const validReloadableAmount = (value) => Number.isSafeInteger(value)
  && value >= RELOADABLE_CARD_LIMITS.minCents && value <= RELOADABLE_CARD_LIMITS.maxCents;
const encode = new TextEncoder();
// The API emits these errors before an order can claim a payment dispatch.
const PRE_DISPATCH_ERRORS = new Map([
  ['401/unauthenticated', 'sign_in'],
  ['403/ineligible', 'ineligible'],
  ['403/invalid_origin', 'request_rejected'],
  ['409/review_required', 'review_required'],
  ['409/insufficient_usdc', 'insufficient_usdc'],
  ['409/issuer_connection_required', 'issuer_connection_required'],
]);

const messages = {
  unavailable: 'Cards is unavailable right now. Try again in a moment.',
  sign_in: 'Sign in to your Cards account to continue.',
  ineligible: 'This account does not have access to Cards.',
  not_found: 'This Cards resource is unavailable.',
  request_rejected: 'Cards could not complete this request. Check the current step.',
  review_required: 'Review the current USDC payment before approving it.',
  insufficient_usdc: 'The card wallet needs more USDC. Check its balance before reviewing the payment.',
  issuer_connection_required: 'Reconnect the card account to Laso to continue.',
  approval_in_progress: 'A card payment approval is already in progress.',
  approval_failed: 'The wallet could not approve this card payment. Review the payment again.',
  payment_unknown: 'The card payment outcome is still unknown. Check this order before taking another action.',
};

export class CardPilotClientError extends Error {
  constructor(code, status) {
    super(messages[code]);
    this.name = 'CardPilotClientError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

const failure = (code, status) => new CardPilotClientError(code, status);

async function readJson(response) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const size = response.headers.get('content-length');
  if (type !== 'application/json' || !response.body
    || (size !== null && (!/^\d+$/.test(size) || Number(size) > MAX_RESPONSE_BYTES))) {
    if (response.body) void response.body.cancel().catch(() => {});
    throw failure('unavailable');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, json = '', doneReading = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw failure('unavailable');
      json += decoder.decode(value, { stream: true });
    }
    doneReading = true;
    const body = JSON.parse(json + decoder.decode());
    if (!object(body)) throw failure('unavailable');
    return body;
  } finally {
    if (!doneReading) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function orderPath(orderId, suffix = '') {
  if (!reference(orderId)) throw failure('request_rejected');
  return '/orders/' + encodeURIComponent(orderId) + suffix;
}

function checkedReloadable(result, { payer, orderId, faceCents } = {}) {
  const { order, issuance, quote } = result;
  if (!object(order) || !reference(order.id) || !isAddress(order.payer)
    || (payer !== undefined && order.payer !== payer) || (orderId !== undefined && order.id !== orderId)
    || (faceCents !== undefined && order.faceCents !== faceCents) || !validReloadableAmount(order.faceCents)
    || order.paymentUsdcAtomic !== String(BigInt(order.faceCents) * 10_000n)
    || typeof order.shortfallUsdcAtomic !== 'string' || !ATOMIC.test(order.shortfallUsdcAtomic)
    || BigInt(order.shortfallUsdcAtomic) > BigInt(order.paymentUsdcAtomic)
    || !TOP_UP_STATES.has(order.state)
    || (order.delivery !== undefined && !DELIVERY_STATES.has(order.delivery))
    || !object(issuance) || !ISSUANCE_STATES.has(issuance.state)
    || (issuance.state !== 'unavailable' && order.state !== 'credited')
    || (issuance.state === 'ready' && !reference(issuance.cardId))) throw failure('request_rejected');
  if (quote !== undefined && (!object(quote) || order.state !== 'paymentReview'
    || quote.network !== CARD_SOLANA_CHAIN || quote.providerFeeUsdcAtomic !== '0'
    || !Number.isSafeInteger(quote.validUntil) || quote.validUntil <= 0)) throw failure('request_rejected');
  return result;
}

function checkedFundingQuote(quote, faceCents, payer) {
  if (quote.state !== 'needsUsdc') return quote;
  const { paymentUsdcAtomic, availableUsdcAtomic, shortfallUsdcAtomic, receive } = quote;
  if (paymentUsdcAtomic !== String(BigInt(faceCents) * 10_000n)
    || !object(receive) || receive.network !== CARD_SOLANA_CHAIN || receive.mint !== CARD_USDC_MINT
    || !isAddress(receive.payer) || !isAddress(receive.tokenAccount) || receive.payer === receive.tokenAccount
    || (payer !== undefined && payer !== receive.payer) || typeof receive.accountInitialized !== 'boolean'
    || (!receive.accountInitialized && availableUsdcAtomic !== '0')) throw failure('request_rejected');
  let funding;
  try { funding = planCardFunding(paymentUsdcAtomic, availableUsdcAtomic); }
  catch { throw failure('request_rejected'); }
  if (shortfallUsdcAtomic !== funding.shortfallUsdcAtomic || shortfallUsdcAtomic === '0') {
    throw failure('request_rejected');
  }
  return quote;
}

function checkedReview(review, orderId, now) {
  const { order, approval: terms } = review;
  const { challenge } = order ?? {};
  if (order?.id !== orderId || order.state !== 'paymentReview' || !isAddress(order.payer)
    || !validAmount(order.faceCents) || order.providerFeeUsdcAtomic !== '0'
    || order.paymentUsdcAtomic !== String(BigInt(order.faceCents) * 10_000n)
    || !reference(challenge?.id) || !object(terms) || !Number.isSafeInteger(now) || terms.validUntil <= now
    || terms.faceCents !== order.faceCents || terms.providerFeeUsdcAtomic !== order.providerFeeUsdcAtomic
    || terms.paymentUsdcAtomic !== order.paymentUsdcAtomic || challenge.amountUsdcAtomic !== order.paymentUsdcAtomic
    || challenge.validUntil !== terms.validUntil || challenge.payee !== terms.payTo || challenge.feePayer !== terms.feePayer) {
    throw failure('review_required');
  }
  const amount = (terms.faceCents / 100).toFixed(2).replace(/\.?0+$/, '');
  if (terms.x402Version !== 2 || terms.product !== 'usa_prepaid_card'
    || terms.resourceUrl !== `https://laso.finance/get-card?amount=${amount}`
    || terms.scheme !== 'exact' || terms.network !== CARD_SOLANA_CHAIN || terms.asset !== CARD_USDC_MINT
    || !Number.isSafeInteger(terms.validUntil) || !Number.isInteger(terms.maxTimeoutSeconds)
    || terms.maxTimeoutSeconds < 1 || terms.maxTimeoutSeconds > 300
    || terms.validUntil - now > terms.maxTimeoutSeconds * 1000
    || !isAddress(terms.payTo) || !isAddress(terms.feePayer)
    || new Set([order.payer, terms.payTo, terms.feePayer]).size !== 3
    || (terms.recentBlockhash !== undefined && !isAddress(terms.recentBlockhash))) {
    throw failure('review_required');
  }
  return Object.freeze({ order: Object.freeze({ ...order, challenge: Object.freeze({ ...challenge }) }),
    approval: Object.freeze({ ...terms }) });
}

function checkExpiry(terms, now) {
  if (!Number.isSafeInteger(now) || now >= terms.validUntil) throw failure('review_required');
}

function paymentRequirements(terms) {
  const extra = Object.freeze({ feePayer: terms.feePayer,
    ...(terms.recentBlockhash === undefined ? {} : { recentBlockhash: terms.recentBlockhash }) });
  return Object.freeze({ scheme: terms.scheme, network: terms.network, asset: terms.asset,
    amount: terms.paymentUsdcAtomic, payTo: terms.payTo, maxTimeoutSeconds: terms.maxTimeoutSeconds, extra });
}

// The reviewed offline builder can assemble a transaction and invoke the local
// wallet signer. The resulting payment header only goes to the same-origin API.
export function createCardPilotClient({ origin = globalThis.location?.origin, fetchFn = fetch,
  accounts, buildPaymentPayload, now = Date.now } = {}) {
  if (!validCardAccountAudience(origin) || (globalThis.location?.origin && globalThis.location.origin !== origin)
    || typeof fetchFn !== 'function' || typeof now !== 'function') throw failure('unavailable');
  let currentReview = null, reviewing = false, submitting = false;

  async function request(path, { body, signal, payment } = {}) {
    signal?.throwIfAborted();
    const url = origin + ROOT + path;
    const headers = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const deadline = AbortSignal.timeout(TIMEOUT_MS);
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    let response, result;
    try {
      response = await fetchFn(url, {
        method: body === undefined ? 'GET' : 'POST',
        body: body === undefined ? undefined : JSON.stringify(body),
        headers, signal: requestSignal, credentials: 'same-origin', mode: 'same-origin',
        redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
      });
      if (response.redirected || (response.url && response.url !== url)) {
        if (response.body) void response.body.cancel().catch(() => {});
        throw failure('unavailable');
      }
      result = await readJson(response);
      requestSignal.throwIfAborted();
    } catch {
      if (payment) throw failure('payment_unknown');
      signal?.throwIfAborted();
      throw failure('unavailable');
    }
    if (response.ok) return result;
    const known = typeof result.error === 'string' && PRE_DISPATCH_ERRORS.get(`${response.status}/${result.error}`);
    if (known) throw failure(known, response.status);
    const code = payment ? 'payment_unknown'
      : response.status === 404 ? 'not_found' : response.status < 500 ? 'request_rejected' : 'unavailable';
    throw failure(code, response.status);
  }

  async function requestReloadableOrder(orderId, suffix, { payer, faceCents, signal } = {}) {
    if (!isAddress(payer)) throw failure('request_rejected');
    const result = await request(RELOADABLE + orderPath(orderId, suffix), { body: {}, signal });
    return checkedReloadable(result, { payer, orderId, faceCents });
  }

  const reloadable = Object.freeze({
    async bootstrap({ signal } = {}) {
      const result = await request(RELOADABLE, { signal });
      if ((result.payer !== null && !isAddress(result.payer)) || typeof result.issuerConnected !== 'boolean'
        || (result.payer === null && (result.issuerConnected || result.order != null))) throw failure('request_rejected');
      return result.order == null ? result : checkedReloadable(result, { payer: result.payer });
    },
    async quoteOrder(faceCents, { payer, signal } = {}) {
      if (!validReloadableAmount(faceCents) || !isAddress(payer)) throw failure('request_rejected');
      const result = await request(RELOADABLE + '/orders', { body: { faceCents }, signal });
      return checkedReloadable(result, { payer, faceCents });
    },
    reviewOrder: (orderId, options) => requestReloadableOrder(orderId, '/review', options),
    reconcileOrder: (orderId, options) => requestReloadableOrder(orderId, '/reconcile', options),
    createCard: (orderId, options) => requestReloadableOrder(orderId, '/card', options),
  });
  return Object.freeze({
    reloadable,
    bootstrap: ({ signal } = {}) => request('', { signal }),
    async beginLink(payer, { signal } = {}) {
      if (!isAddress(payer)) throw failure('request_rejected');
      const challenge = await request('/account/link/begin', { body: { payer }, signal });
      if (challenge?.payer !== payer || challenge.audience !== origin) throw failure('request_rejected');
      try { cardAccountLinkMessage(challenge); }
      catch { throw failure('request_rejected'); }
      return challenge;
    },
    async completeLink({ nonce, signature } = {}, { signal } = {}) {
      if (!isCardAccountToken(nonce) || typeof signature !== 'string' || !/^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature)) {
        throw failure('request_rejected');
      }
      const link = await request('/account/link/finish', { body: { nonce, signature }, signal });
      if (!isAddress(link.payer) || !Number.isSafeInteger(link.linkedAt) || link.linkedAt <= 0) throw failure('request_rejected');
      return link;
    },
    beginIssuerSignIn: ({ signal } = {}) => request('/issuer/connect/begin', { body: {}, signal }),
    completeIssuerSignIn(header, { signal } = {}) {
      if (typeof header !== 'string' || header.length > 4096 || !base64Bytes(header)) throw failure('request_rejected');
      return request('/issuer/connect/finish', { body: { header }, signal });
    },
    quoteOrder(faceCents, { payer, signal } = {}) {
      if (!validAmount(faceCents) || (payer !== undefined && !isAddress(payer))) throw failure('request_rejected');
      return request('/orders', { body: { faceCents }, signal }).then((quote) => checkedFundingQuote(quote, faceCents, payer));
    },
    readOrder: (orderId, { signal } = {}) => request(orderPath(orderId), { signal }),
    listCards(cursor, { signal } = {}) {
      if (cursor !== undefined && !reference(cursor)) throw failure('request_rejected');
      return request(cursor === undefined ? '/cards' : '/cards/before/' + encodeURIComponent(cursor), { signal });
    },
    async reviewOrder(orderId, { signal } = {}) {
      if (reviewing || submitting) throw failure('approval_in_progress');
      currentReview = null;
      reviewing = true;
      try {
        const review = await request(orderPath(orderId, '/review'), { body: {}, signal });
        currentReview = checkedReview(review, orderId, now());
        return currentReview;
      } finally {
        reviewing = false;
      }
    },
    async submitOrder(review, { ownerId, signal } = {}) {
      if (submitting) throw failure('approval_in_progress');
      if (!review || review !== currentReview || !ownerReference(ownerId)
        || typeof accounts?.paymentSigner !== 'function' || typeof buildPaymentPayload !== 'function') {
        throw failure('review_required');
      }
      signal?.throwIfAborted();
      const { order, approval: terms } = review;
      currentReview = null;
      submitting = true;
      try {
        let envelope;
        try {
          checkExpiry(terms, now());
          const signer = await accounts.paymentSigner(ownerId, order.payer,
            { order: Object.freeze({ ...order, ownerId }), terms }, { signal });
          signal?.throwIfAborted();
          const accepted = paymentRequirements(terms);
          const signed = await buildPaymentPayload({ signer, x402Version: 2, requirements: accepted, signal });
          const transaction = signed?.payload?.transaction;
          const bytes = base64Bytes(transaction);
          if (signed?.x402Version !== 2 || !bytes || bytes.length > 1232) throw failure('approval_failed');
          envelope = toBase64(encode.encode(JSON.stringify({ x402Version: 2, resource: { url: terms.resourceUrl },
            accepted, payload: { transaction } })));
          checkExpiry(terms, now());
          signal?.throwIfAborted();
        } catch (error) {
          signal?.throwIfAborted();
          throw error instanceof CardPilotClientError ? error : failure('approval_failed');
        }
        const outcome = await request(orderPath(order.id, '/submit'),
          { body: { challengeId: order.challenge.id, envelope }, signal, payment: true });
        if (outcome.order?.id !== order.id || outcome.order.payer !== order.payer
          || outcome.order.paymentUsdcAtomic !== order.paymentUsdcAtomic || !SUBMITTED_STATES.has(outcome.order.state)) {
          throw failure('payment_unknown');
        }
        return outcome;
      } finally {
        submitting = false;
      }
    },
    reconcileOrder: (orderId, { signal } = {}) => request(orderPath(orderId, '/reconcile'), { body: {}, signal }),
    cancelOrder(orderId, { signal } = {}) {
      if (reviewing || submitting) throw failure('approval_in_progress');
      if (currentReview?.order.id === orderId) currentReview = null;
      return request(orderPath(orderId, '/cancel'), { body: {}, signal });
    },
    readCard(orderId, { signal } = {}) {
      if (!reference(orderId)) throw failure('request_rejected');
      return request('/cards/' + encodeURIComponent(orderId), { signal });
    },
  });
}
