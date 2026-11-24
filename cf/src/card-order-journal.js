// Persistence boundary for one authenticated card owner and dedicated payer. The
// service must assign exactly one transactional namespace per payer and supply an
// authenticated encryption codec that needs no external I/O. This journal does not authenticate users, sign,
// verify chain evidence, call providers, or register any route.
import { advanceCardOrder, createCardOrder, recoverCardOrder } from '../../web/cards-order.js';
import { PREPAID_CARD_PRODUCT } from '../../web/card-payment-signer.js';

const INDEX = 'cards:v1:index';
const VERSION = 1;
const CLOSED = new Set(['ready', 'cancelled']);
const STATES = new Set(['review', 'sourcePending', 'funded', 'paymentReview', 'dispatching',
  'uncertain', 'issuing', 'ready', 'credit', 'cancelled']);
const QUOTE_KEYS = ['id', 'ownerId', 'payer', 'fundingQuoteId', 'faceCents',
  'providerFeeUsdcAtomic', 'paymentUsdcAtomic', 'sourceLamports', 'networkFeeLamports', 'validUntil',
  'openingUsdcAtomic', 'minimumOutUsdcAtomic'];
const CHALLENGE_KEYS = ['id', 'payee', 'feePayer', 'amountUsdcAtomic', 'validUntil'];
const CARD_KEYS = ['id', 'lastFour', 'balanceCents', 'expiry'];
const ORDER_KEYS = [...QUOTE_KEYS, 'state', 'fundingRef', 'deliveredUsdcAtomic', 'dispatchId', 'settlementRef', 'creditRef', 'issuerCardId'];
const REFERENCE = /^[a-z0-9:_-]{1,160}$/i;
const isRef = (value) => typeof value === 'string' && REFERENCE.test(value);
const same = (left, right, keys) => !!left && !!right && keys.every((key) => left[key] === right[key]);
const pick = (value, keys) => Object.fromEntries(keys.filter((key) => Object.hasOwn(value, key))
  .map((key) => [key, value[key]]));
const byId = (orderId) => `cards:v1:order:${orderId}`;
const readyById = (orderId) => `cards:v1:ready:${orderId}`;

export class CardOrderApprovalExpiredError extends Error {}

// A Solana signature covers the compiled message. Reserve its digest across
// product routes which may use the same payee and sponsor in the same payer store.
export async function reserveCardPaymentDispatch(tx, { codec, ownerId, payer, product, orderId, dispatchId }) {
  const context = JSON.stringify(['zigs-card-payment-dispatch-v1', ownerId, payer, dispatchId]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(context));
  const key = 'cards:v1:payment-dispatch:' + Array.from(new Uint8Array(hash),
    (byte) => byte.toString(16).padStart(2, '0')).join('');
  const existing = await tx.get(key);
  if (existing != null) throw new Error('This dispatch reference has already been used.');
  const sealed = await codec.seal(context, JSON.stringify({ product, orderId }));
  if (!sealed) throw new Error('The card dispatch reference could not be protected.');
  await tx.put(key, sealed);
}

function safeOrder(order) {
  return { ...pick(order, ORDER_KEYS), ...(order.challenge ? { challenge: pick(order.challenge, CHALLENGE_KEYS) } : {}),
    ...(order.card ? { card: pick(order.card, CARD_KEYS) } : {}) };
}

function evidenceOf(order) {
  return { fundingQuote: order.state === 'review' || order.state === 'cancelled' ? undefined : order.fundingQuoteId ?? undefined,
    funding: order.fundingRef, challenge: order.challenge?.id, dispatch: order.dispatchId,
    settlement: order.settlementRef, credit: order.creditRef, card: order.issuerCardId };
}

export function createCardOrderJournal({ storage, codec, ownerId, payer, now = Date.now, minApprovalRemainingMs = 0 }) {
  if (typeof storage?.transaction !== 'function' || typeof codec?.seal !== 'function'
    || typeof codec?.open !== 'function' || typeof now !== 'function' || !isRef(ownerId) || !isRef(payer)
    || !Number.isSafeInteger(minApprovalRemainingMs) || minApprovalRemainingMs < 0) {
    throw new Error('Card orders require a transactional encrypted namespace for the card wallet.');
  }
  const context = (key) => JSON.stringify(['zigs-card-order-journal', VERSION, ownerId, payer, key]);

  async function read(tx, key) {
    const ciphertext = await tx.get(key);
    if (ciphertext === undefined || ciphertext === null) return null;
    try {
      const value = JSON.parse(await codec.open(context(key), ciphertext));
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
      return value;
    } catch {
      throw new Error('The saved card order could not be verified.');
    }
  }

  async function write(tx, key, record) {
    let ciphertext;
    try {
      ciphertext = await codec.seal(context(key), JSON.stringify(record));
      if (!ciphertext) throw new Error();
    } catch {
      throw new Error('The card order could not be protected for storage.');
    }
    await tx.put(key, ciphertext);
  }

  async function readIndex(tx) {
    const index = await read(tx, INDEX);
    if (index && (index.version !== VERSION || index.ownerId !== ownerId || index.payer !== payer
      || (index.activeId !== null && !isRef(index.activeId))
      || (index.latestId !== undefined && !isRef(index.latestId))
      || (index.latestReadyId !== undefined && !isRef(index.latestReadyId)))) {
      throw new Error('The saved card orders do not belong to this card wallet.');
    }
    return index;
  }

  async function readOrder(tx, index, orderId) {
    if (!isRef(orderId)) throw new Error('The card order reference is invalid.');
    const order = await read(tx, byId(orderId));
    if (!order) {
      if (index?.activeId === orderId) throw new Error('The active card order could not be verified.');
      return null;
    }
    const shouldBeActive = !CLOSED.has(order.state);
    if (!index || order.id !== orderId || order.ownerId !== ownerId || order.payer !== payer
      || !STATES.has(order.state) || (index.activeId === orderId) !== shouldBeActive) {
      throw new Error('The saved card order does not match this card wallet.');
    }
    return safeOrder(order);
  }

  async function requiredOrder(tx, index, orderId) {
    const order = await readOrder(tx, index, orderId);
    if (!order) throw new Error('The card order was not found for this wallet.');
    return order;
  }

  function checkScope(orderId, input) {
    if (!input || (input.orderId !== undefined && input.orderId !== orderId)
      || (input.ownerId !== undefined && input.ownerId !== ownerId)
      || (input.payer !== undefined && input.payer !== payer)) {
      throw new Error('That action belongs to a different card order or wallet.');
    }
  }

  function apply(order, event, at = now()) {
    checkScope(order.id, event);
    return advanceCardOrder(order, { ...event, orderId: order.id, ownerId, payer, now: at });
  }

  async function reserveEvidence(tx, previous, order) {
    const old = evidenceOf(previous);
    for (const [kind, reference] of Object.entries(evidenceOf(order))) {
      if (reference === undefined || old[kind] === reference) continue;
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(
        context(JSON.stringify([kind, reference]))));
      const key = `cards:v1:evidence:${Array.from(new Uint8Array(hash),
        (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
      if (await read(tx, key)) throw new Error(`This ${kind} reference has already been used.`);
      await write(tx, key, { orderId: order.id });
    }
  }

  async function storeTransition(tx, index, previous, order) {
    await reserveEvidence(tx, previous, order);
    await write(tx, byId(order.id), safeOrder(order));
    if (order.state === 'ready') await write(tx, readyById(order.id), { previousId: index.latestReadyId ?? null });
    if (CLOSED.has(order.state)) {
      await write(tx, INDEX, { ...index, activeId: null,
        ...(order.state === 'ready' ? { latestReadyId: order.id } : {}) });
    }
    return safeOrder(order);
  }

  return Object.freeze({
    create(quote, balances) {
      if (quote?.ownerId !== ownerId || quote?.payer !== payer || !isRef(quote.id)) {
        throw new Error('The quote does not belong to this card wallet.');
      }
      const terms = pick(quote, QUOTE_KEYS);
      const funds = pick(balances, ['availableLamports', 'availableFeeLamports', 'availableUsdcAtomic']);
      return storage.transaction(async (tx) => {
        const index = await readIndex(tx);
        const existing = await readOrder(tx, index, terms.id);
        if (existing) {
          if (!same(existing, terms, QUOTE_KEYS)) throw new Error('This card order already has different terms.');
          return existing;
        }
        if (index?.activeId) {
          await requiredOrder(tx, index, index.activeId);
          throw new Error('Resolve the active card order before creating another.');
        }
        const order = createCardOrder(terms, { ...funds, now: now() });
        await write(tx, byId(order.id), safeOrder(order));
        await write(tx, INDEX, { ...index, version: VERSION, ownerId, payer, activeId: order.id, latestId: order.id });
        return safeOrder(order);
      });
    },
    get(orderId) {
      return storage.transaction(async (tx) => readOrder(tx, await readIndex(tx), orderId));
    },
    resolveCard(scope) {
      if (scope?.ownerId !== ownerId || scope.payer !== payer || !isRef(scope.orderId)) return Promise.resolve(null);
      return storage.transaction(async (tx) => {
        const order = await readOrder(tx, await readIndex(tx), scope.orderId);
        if (!order?.issuerCardId || !order.settlementRef || !['issuing', 'ready'].includes(order.state)) return null;
        return { ownerId, payer, orderId: order.id, cardId: order.issuerCardId,
          faceCents: order.faceCents, settlementRef: order.settlementRef };
      });
    },
    active() {
      return storage.transaction(async (tx) => {
        const index = await readIndex(tx);
        return index?.activeId ? requiredOrder(tx, index, index.activeId) : null;
      });
    },
    latest() {
      return storage.transaction(async (tx) => {
        const index = await readIndex(tx);
        const orderId = index?.activeId ?? index?.latestReadyId ?? index?.latestId;
        return orderId ? requiredOrder(tx, index, orderId) : null;
      });
    },
    listReady(before) {
      return storage.transaction(async (tx) => {
        const index = await readIndex(tx);
        async function previousId(orderId) {
          const entry = await read(tx, readyById(orderId));
          if (!entry || (entry.previousId !== null && !isRef(entry.previousId))) {
            throw new Error('The saved card inventory could not be verified.');
          }
          return entry.previousId;
        }
        let next = index?.latestReadyId ?? null;
        if (before !== undefined) {
          if ((await readOrder(tx, index, before))?.state !== 'ready') return null;
          next = await previousId(before);
        }
        const items = [], seen = new Set(before === undefined ? [] : [before]);
        while (next && items.length < 20) {
          const order = await requiredOrder(tx, index, next);
          if (seen.has(next) || order.state !== 'ready') throw new Error('The saved card inventory could not be verified.');
          items.push(order);
          seen.add(next);
          next = await previousId(next);
        }
        return { items, ...(next ? { cursor: items.at(-1).id } : {}) };
      });
    },
    advance(orderId, event) {
      checkScope(orderId, event);
      if (event.type === 'dispatch') throw new Error('Claim the card payment before dispatching it.');
      return storage.transaction(async (tx) => {
        const index = await readIndex(tx);
        const order = await requiredOrder(tx, index, orderId);
        if (event.type === 'refreshPayment' && event.expectedChallengeId !== undefined
          && order.challenge?.id !== event.expectedChallengeId) {
          throw new Error('The payment quote already changed. Review the current quote.');
        }
        const next = apply(order, event);
        return next === order ? order : storeTransition(tx, index, order, next);
      });
    },
    claimDispatch(orderId, request) {
      checkScope(orderId, request);
      return storage.transaction(async (tx) => {
        const index = await readIndex(tx);
        const order = await requiredOrder(tx, index, orderId);
        if (order.dispatchId) {
          if (request.dispatchId !== order.dispatchId || !same(request.approval, order.challenge, CHALLENGE_KEYS)) {
            throw new Error('This card payment already has a different dispatch attempt.');
          }
          return { claimed: false, order };
        }
        const at = now();
        if (order.state === 'paymentReview' && order.challenge.validUntil - at <= minApprovalRemainingMs) {
          throw new CardOrderApprovalExpiredError('This payment quote expired. Review a new quote.');
        }
        const next = apply(order, { ...request, type: 'dispatch' }, at);
        await reserveCardPaymentDispatch(tx, { codec, ownerId, payer, product: PREPAID_CARD_PRODUCT,
          orderId, dispatchId: next.dispatchId });
        const saved = await storeTransition(tx, index, order, next);
        return { claimed: true, order: saved };
      });
    },
    recoverInterrupted(orderId) {
      return storage.transaction(async (tx) => {
        const index = await readIndex(tx);
        const order = await requiredOrder(tx, index, orderId);
        const next = recoverCardOrder(order);
        return next === order ? order : storeTransition(tx, index, order, next);
      });
    },
  });
}
