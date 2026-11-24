// Order decisions only. Callers supply verified provider and chain evidence and persist
// the dispatch claim before sending a payment request.
export const CARD_LIMITS = Object.freeze({ minCents: 500, maxCents: 100_000 });
const ATOMIC = /^(?:0|[1-9]\d{0,19})$/;
const UINT64_MAX = (1n << 64n) - 1n;
const CARD_EXPIRY = /^(?:0[1-9]|1[0-2])\/\d{2}$/;

export function parseCardCents(input, limits = CARD_LIMITS) {
  const value = typeof input === 'string' ? input.trim() : '';
  const amount = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value);
  if (!amount) throw new Error('Enter a dollar amount with up to two decimal places.');
  const cents = Number(amount[1]) * 100 + Number((amount[2] || '').padEnd(2, '0'));
  if (cents < limits.minCents || cents > limits.maxCents) {
    const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
    throw new Error(`Enter an amount between ${dollars.format(limits.minCents / 100)} and ${dollars.format(limits.maxCents / 100)}.`);
  }
  return cents;
}

function atomic(value, label) {
  if (typeof value !== 'string' || !ATOMIC.test(value) || BigInt(value) > UINT64_MAX) {
    throw new Error(`${label} is invalid.`);
  }
  return BigInt(value);
}

const reference = (value) => typeof value === 'string' && /^[a-z0-9:_-]{1,160}$/i.test(value);
const timestamp = (value) => Number.isSafeInteger(value) && value >= 0;
const frozen = (value) => Object.freeze(value);

export function planCardFunding(paymentUsdcAtomic, availableUsdcAtomic) {
  if (availableUsdcAtomic == null) throw new Error('Could not check the card wallet’s USDC balance. Try again.');
  const payment = atomic(paymentUsdcAtomic, 'Card payment');
  const available = atomic(availableUsdcAtomic, 'Available USDC');
  return frozen({ availableUsdcAtomic, shortfallUsdcAtomic: String(payment > available ? payment - available : 0n) });
}

function checkedQuote(quote) {
  if (!reference(quote.id) || !reference(quote.ownerId) || !reference(quote.payer)
    || !timestamp(quote.validUntil)
    || !Number.isSafeInteger(quote.faceCents) || quote.faceCents < CARD_LIMITS.minCents
    || quote.faceCents > CARD_LIMITS.maxCents) throw new Error('The card quote is invalid.');
  const providerFee = atomic(quote.providerFeeUsdcAtomic, 'Provider fee');
  const payment = atomic(quote.paymentUsdcAtomic, 'Card payment');
  if (payment !== BigInt(quote.faceCents) * 10_000n + providerFee) {
    throw new Error('The card payment differs from the card value and provider fee.');
  }
  const source = atomic(quote.sourceLamports, 'Source amount');
  const networkFee = atomic(quote.networkFeeLamports, 'Network fee');
  if (source + networkFee > UINT64_MAX) throw new Error('The funding cost is invalid.');
  return { source, networkFee };
}

export function createCardOrder(quote, { now, availableLamports, availableFeeLamports, availableUsdcAtomic }) {
  const { source, networkFee } = checkedQuote(quote);
  requireFresh(quote.validUntil, now);
  const { id, ownerId, payer, fundingQuoteId, faceCents, providerFeeUsdcAtomic, paymentUsdcAtomic,
    sourceLamports, networkFeeLamports, validUntil, openingUsdcAtomic, minimumOutUsdcAtomic } = quote;
  const balanceFirst = minimumOutUsdcAtomic !== undefined || openingUsdcAtomic !== undefined;
  const fromBalance = balanceFirst && minimumOutUsdcAtomic === '0';
  if (balanceFirst) {
    const { shortfallUsdcAtomic } = planCardFunding(paymentUsdcAtomic, availableUsdcAtomic);
    const minimum = atomic(minimumOutUsdcAtomic, 'Minimum USDC payout');
    if (openingUsdcAtomic !== availableUsdcAtomic || fromBalance !== (shortfallUsdcAtomic === '0')
      || minimum < BigInt(shortfallUsdcAtomic)) {
      throw new Error('The USDC balance or minimum payout changed. Review the funding again.');
    }
  }
  if (fromBalance) {
    if (source !== 0n || networkFee !== 0n || fundingQuoteId !== null) {
      throw new Error('A card paid from USDC cannot include a SOL withdrawal.');
    }
  } else {
    if (source === 0n || !reference(fundingQuoteId)) throw new Error('The funding cost is invalid.');
    if (source > atomic(availableLamports, 'Available shielded SOL')) {
      throw new Error('The wallet does not have enough available shielded SOL.');
    }
    if (networkFee > atomic(availableFeeLamports, 'Available fee balance')) {
      throw new Error('The fee wallet does not have enough public SOL.');
    }
  }
  return frozen({ id, ownerId, payer, fundingQuoteId, faceCents, providerFeeUsdcAtomic,
    paymentUsdcAtomic, sourceLamports, networkFeeLamports, validUntil,
    ...(balanceFirst ? { openingUsdcAtomic, minimumOutUsdcAtomic } : {}),
    state: fromBalance ? 'funded' : 'review' });
}

function requireFresh(expiry, now) {
  if (!timestamp(now) || now >= expiry) throw new Error('This quote expired. Review a new quote.');
}

function requireState(order, ...states) {
  if (!states.includes(order.state)) throw new Error('This order cannot take that action now.');
}

function checkedChallenge(order, challenge, now) {
  if (!challenge || !reference(challenge.id) || !reference(challenge.payee)
    || !reference(challenge.feePayer) || challenge.payee === order.payer
    || challenge.payee === challenge.feePayer || challenge.feePayer === order.payer
    || challenge.amountUsdcAtomic !== order.paymentUsdcAtomic || !timestamp(challenge.validUntil)) {
    throw new Error('The payment quote changed. The order needs review.');
  }
  requireFresh(challenge.validUntil, now);
  const { id, payee, feePayer, amountUsdcAtomic, validUntil } = challenge;
  return frozen({ id, payee, feePayer, amountUsdcAtomic, validUntil });
}

function matches(left, right, keys) {
  return !!left && !!right && keys.every((key) => left[key] === right[key]);
}

function requirePaymentBalance(order, event) {
  if (order.minimumOutUsdcAtomic === undefined) return; // Previously saved exact-funding orders.
  const plan = planCardFunding(order.paymentUsdcAtomic, event.availableUsdcAtomic);
  if (plan.shortfallUsdcAtomic !== '0') {
    throw new Error('The card wallet now needs more USDC. Edit the amount or add USDC to continue.');
  }
}

function checkedSettlement(order, event) {
  if (event.dispatchId !== order.dispatchId || event.challengeId !== order.challenge.id
    || event.payee !== order.challenge.payee || event.amountUsdcAtomic !== order.paymentUsdcAtomic
    || !reference(event.settlementRef) || (order.settlementRef && order.settlementRef !== event.settlementRef)) {
    throw new Error('The settlement could not be matched to the approved payment.');
  }
}

function checkedCard(order, event) {
  const { id, lastFour, balanceCents, expiry } = event.card || {};
  if (event.settlementRef !== order.settlementRef || !reference(id) || (order.issuerCardId && id !== order.issuerCardId)
    || typeof lastFour !== 'string'
    || !/^\d{4}$/.test(lastFour) || !Number.isSafeInteger(balanceCents)
    || balanceCents < 0 || balanceCents > order.faceCents
    || typeof expiry !== 'string' || !CARD_EXPIRY.test(expiry)) {
    throw new Error('The issued card could not be matched to this order.');
  }
  return frozen({ id, lastFour, balanceCents, expiry });
}

const issuerReference = (value) => typeof value === 'string' && /^[a-z0-9_-]{1,128}$/i.test(value);

export function advanceCardOrder(order, event) {
  if (!order || event?.orderId !== order.id || event.ownerId !== order.ownerId || event.payer !== order.payer) {
    throw new Error('That order belongs to a different card wallet.');
  }

  switch (event.type) {
    case 'beginFunding':
      requireState(order, 'review');
      requireFresh(order.validUntil, event.now);
      if (order.minimumOutUsdcAtomic !== undefined && event.availableUsdcAtomic !== order.openingUsdcAtomic) {
        throw new Error('The card wallet’s USDC balance changed. Review funding again.');
      }
      if (!matches(order, event.approval, ['fundingQuoteId', 'sourceLamports', 'networkFeeLamports',
        'paymentUsdcAtomic', 'openingUsdcAtomic', 'minimumOutUsdcAtomic'])) {
        throw new Error('The approved funding terms changed. Review a new quote.');
      }
      return frozen({ ...order, state: 'sourcePending' });
    case 'fundingConfirmed': {
      requireState(order, 'sourcePending');
      const minimum = order.minimumOutUsdcAtomic;
      if (!reference(event.fundingRef)) throw new Error('The confirmed funding reference is invalid.');
      if (minimum === undefined) {
        if (event.amountUsdcAtomic !== order.paymentUsdcAtomic) {
          throw new Error('Confirmed funding does not match the exact payment amount.');
        }
        return frozen({ ...order, state: 'funded', fundingRef: event.fundingRef });
      }
      if (atomic(event.amountUsdcAtomic, 'Confirmed USDC delivery') < BigInt(minimum)) {
        throw new Error('The confirmed USDC delivery is below the reviewed minimum.');
      }
      return frozen({ ...order, state: 'funded', fundingRef: event.fundingRef,
        deliveredUsdcAtomic: event.amountUsdcAtomic });
    }
    case 'preparePayment':
      requireState(order, 'funded');
      requirePaymentBalance(order, event);
      return frozen({ ...order, state: 'paymentReview',
        challenge: checkedChallenge(order, event.challenge, event.now) });
    case 'refreshPayment': {
      requireState(order, 'paymentReview');
      requirePaymentBalance(order, event);
      const challenge = checkedChallenge(order, event.challenge, event.now);
      if (challenge.id === order.challenge.id) throw new Error('This payment quote was already reviewed.');
      return frozen({ ...order, challenge });
    }
    case 'dispatch':
      requireState(order, 'paymentReview');
      requirePaymentBalance(order, event);
      requireFresh(order.challenge.validUntil, event.now);
      if (!reference(event.dispatchId) || !matches(order.challenge, event.approval,
        ['id', 'payee', 'feePayer', 'amountUsdcAtomic', 'validUntil'])) {
        throw new Error('The approved payment terms changed. Check the new quote.');
      }
      return frozen({ ...order, state: 'dispatching', dispatchId: event.dispatchId });
    case 'uncertain':
      requireState(order, 'dispatching');
      if (event.dispatchId !== order.dispatchId) throw new Error('No matching payment attempt was found.');
      return frozen({ ...order, state: 'uncertain' });
    case 'settled':
      requireState(order, 'dispatching', 'uncertain');
      checkedSettlement(order, event);
      if (event.issuerCardId !== undefined && !issuerReference(event.issuerCardId)) {
        throw new Error('The issuer’s card reference is invalid.');
      }
      return frozen({ ...order, state: 'issuing', settlementRef: event.settlementRef,
        ...(event.issuerCardId ? { issuerCardId: event.issuerCardId } : {}) });
    case 'credited':
      requireState(order, 'dispatching', 'uncertain', 'issuing');
      checkedSettlement(order, event);
      if (event.creditedUsdcAtomic !== order.paymentUsdcAtomic || !reference(event.creditRef)) {
        throw new Error('The provider credit could not be matched to this payment.');
      }
      return frozen({ ...order, state: 'credit', settlementRef: event.settlementRef,
        creditRef: event.creditRef });
    case 'issuerCardRecorded':
      requireState(order, 'issuing');
      if (event.settlementRef !== order.settlementRef || !issuerReference(event.issuerCardId)
        || (order.issuerCardId && order.issuerCardId !== event.issuerCardId)) {
        throw new Error('The issuer’s card reference could not be matched to this settlement.');
      }
      return order.issuerCardId ? order : frozen({ ...order, issuerCardId: event.issuerCardId });
    case 'cardReady':
      requireState(order, 'issuing');
      return frozen({ ...order, state: 'ready', card: checkedCard(order, event) });
    case 'cancel':
      if (order.minimumOutUsdcAtomic === undefined) requireState(order, 'review');
      else requireState(order, 'review', 'funded', 'paymentReview');
      return frozen({ ...order, state: 'cancelled' });
    default:
      throw new Error('This order action is not supported.');
  }
}

// On reload, a persisted authorization with no receipt has an unknown outcome.
export function recoverCardOrder(order) {
  return order.state === 'dispatching' ? frozen({ ...order, state: 'uncertain' }) : order;
}
