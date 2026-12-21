// Local fixture only. This module has no signer, funds, or provider transport.
const { CARD_LIMITS, advanceCardOrder, createCardOrder, parseCardCents, planCardFunding,
  recoverCardOrder } = await import(
  typeof window === 'undefined' ? '../../web/cards-order.js' : '/cards-order.js'
);

const OWNER = 'example-card-owner';
const PAYER = '8DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const PAYEE = '9DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const FEE_PAYER = '7DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
// Canonical Solana USDC token account for the synthetic card payer.
const TOKEN_ACCOUNT = '5YfoL5RbuE2rLrYuwxYpz5ssT34rajLj9xdAXW3gC24S';
// Synthetic mainnet-format transparent addresses. No keys or deposits exist in this fixture.
const ZEC_DEPOSIT = 't1TnoNGqQGtBgsvNjxtPAhZhdEWiPqZyhvh';
const ZEC_REFUND = 't1g7dtn3K6NSTXLtUBkF5bVsB594gmvUpQN';
const CLOSED = new Set(['ready', 'cancelled']);
const PRE_FUNDING = new Set(['review', 'cancelled', 'sourcePending']);
const HAS_DISPATCH = new Set(['dispatching', 'uncertain', 'issuing', 'ready', 'credit']);
const HAS_SETTLEMENT = new Set(['issuing', 'ready', 'credit']);
const STATES = new Set([...PRE_FUNDING, ...HAS_DISPATCH, 'funded', 'paymentReview']);
const MOCK_SOURCE = 10_000_000_000n;
const MOCK_SHIELDED_USDC = 1_000_000_000n;
const MOCK_FEE_BALANCE = 10_000_000n;
const MOCK_NETWORK_FEE = '5000';
const MOCK_ZEC_BALANCE = 100_000_000n;
const MOCK_ZEC_NETWORK_FEE = '10000';
const MAX_ATOMIC = '18446744073709551615';
const STARTING_USDC = new Map([
  ['usdc-ready', 60_000_000n], ['account-setup', 60_000_000n], ['partial-usdc', 2_000_000n],
  ['funding-journey', 10_000_000n], ['funding-journey-interrupted', 10_000_000n],
    ['funding-journey-zec', 10_000_000n],
]);
const FUNDING_JOURNEYS = new Set([
  'account-setup', 'funding-journey', 'funding-journey-interrupted', 'funding-journey-zec',
    'funding-journey-no-source',
  'local-pilot', 'local-pilot-interrupted',
]);
const ACCOUNT_ENTRY = new Map([
  ['account-setup', 'setup'], ['local-pilot', 'setup'], ['local-pilot-interrupted', 'setup'],
    ['account-recovery', 'recovery'], ['passkey-unavailable', 'passkey-unavailable'],
]);
const ELIGIBILITY_STATES = new Set(['required', 'eligible', 'ineligible']);

const identity = (order) => ({ orderId: order.id, ownerId: OWNER, payer: PAYER });
const advance = (order, event) => advanceCardOrder(order, { ...event, ...identity(order) });
const settlement = (order, settlementRef = `settlement:${order.id}`) => ({
  dispatchId: order.dispatchId, challengeId: order.challenge.id, payee: order.challenge.payee,
  amountUsdcAtomic: order.paymentUsdcAtomic, settlementRef,
});

// Fixed synthetic swap rates of 160 USDC/SOL and 50 USDC/ZEC. Round source amounts up.
const sourceLamportsFor = (shortfall) => (BigInt(shortfall) * 1_000_000_000n +
  159_999_999n) / 160_000_000n;
const sourceZatoshisFor = (shortfall) => (BigInt(shortfall) * 100_000_000n +
  49_999_999n) / 50_000_000n;

function reviewedFundingSource(id, shortfallUsdcAtomic) {
  const fee = { destination: TOKEN_ACCOUNT, networkFeeAtomic: MOCK_NETWORK_FEE,
    networkFeeAsset: 'SOL', feeDecimals: 9 };
  if (id === 'shielded-usdc') return { id, asset: 'USDC', amountAtomic: shortfallUsdcAtomic,
    decimals: 6, ...fee };
  if (id === 'shielded-sol') return { id, asset: 'SOL',
    amountAtomic: String(sourceLamportsFor(shortfallUsdcAtomic)), decimals: 9, ...fee };
  if (id === 'shielded-zec') return { id, asset: 'ZEC',
    amountAtomic: String(sourceZatoshisFor(shortfallUsdcAtomic)), decimals: 8,
    destination: TOKEN_ACCOUNT, depositAddress: ZEC_DEPOSIT, refundAddress: ZEC_REFUND,
    networkFeeAtomic: MOCK_ZEC_NETWORK_FEE, networkFeeAsset: 'ZEC', feeDecimals: 8 };
  throw new Error('This funding source is unavailable in the preview.');
}

function fundingAmounts(source) {
  return {
    sourceLamports: source.asset === 'SOL' ? source.amountAtomic : '0',
    networkFeeLamports: source.networkFeeAsset === 'SOL' ? source.networkFeeAtomic : '0',
  };
}

function fundingReview({ id, faceCents, paymentUsdcAtomic, openingUsdcAtomic, validUntil },
  sourceId) {
  if (!Number.isSafeInteger(faceCents) || faceCents < CARD_LIMITS.minCents ||
    faceCents > CARD_LIMITS.maxCents
    || String(BigInt(faceCents) * 10_000n) !== paymentUsdcAtomic
    || !Number.isSafeInteger(validUntil) ||
      validUntil < 1) throw new Error('The preview funding amount is invalid.');
  const { shortfallUsdcAtomic } = planCardFunding(paymentUsdcAtomic, openingUsdcAtomic);
  if (shortfallUsdcAtomic ===
    '0') throw new Error('The example card wallet already has enough USDC.');
  const fundingSource = reviewedFundingSource(sourceId, shortfallUsdcAtomic);
  return { id, ownerId: OWNER, payer: PAYER, faceCents, providerFeeUsdcAtomic: '0',
    paymentUsdcAtomic,
    openingUsdcAtomic, minimumOutUsdcAtomic: shortfallUsdcAtomic,
    ...fundingAmounts(fundingSource), validUntil, fundingSource, state: 'review' };
}

function sixMonthsAfter(issuedAt) {
  const expiry = new Date(issuedAt), day = expiry.getUTCDate();
  expiry.setUTCDate(1);
  expiry.setUTCMonth(expiry.getUTCMonth() + 6);
  const monthEnd = new Date(expiry);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  expiry.setUTCDate(Math.min(day, monthEnd.getUTCDate()));
  return expiry.getTime();
}

function displayExpiry(expiresAt) {
  const expiry = new Date(expiresAt);
  return `${String(expiry.getUTCMonth() + 1).padStart(2,
    '0')}/${String(expiry.getUTCFullYear()).slice(-2)}`;
}

function issuedSnapshot(order, now) {
  const { card, issuedAt } = order;
  const expiresAt = issuedAt === undefined ? null : sixMonthsAfter(issuedAt);
  const [month, year] = card.expiry.split('/').map(Number);
  // An old receipt does not establish the exact day, but a past expiry month is conclusive.
  const pastExpiry = now >= (expiresAt ?? Date.UTC(2000 + year, month, 1));
  const status = pastExpiry ? 'expired' : card.balanceCents === 0 ? 'depleted' : 'ready';
  return { ...card, status, expiresAt, balanceAsOf: issuedAt ?? null };
}

function pendingZecWithdrawal(value) {
  return value.state === 'sourcePending' && value.fundingPhase === 'withdrawalPending'
    && !value.withdrawalRef && !value.swapRef;
}

function pendingZecSwap(value) {
  return value.state === 'sourcePending' && value.fundingPhase === 'swapPending' && !value.swapRef;
}

function validZecSwapReceipt(value) {
  return !!value.fundingRef && value.swapRef === `swap:${value.id}` && value.fundingPhase ===
    undefined;
}

function restoreZecProgress(value) {
  if (value.state === 'review' || (value.state === 'cancelled' && !value.fundingRef)) return {};
  if (pendingZecWithdrawal(value)) return { fundingPhase: 'withdrawalPending' };
  if (value.withdrawalRef !==
    `withdrawal:${value.id}`) throw new Error('The preview ZEC withdrawal receipt is missing.');
  if (pendingZecSwap(value)) return { fundingPhase: 'swapPending',
    withdrawalRef: value.withdrawalRef };
  if (!validZecSwapReceipt(value)) {
    throw new Error('The preview ZEC swap receipt is missing.');
  }
  return { withdrawalRef: value.withdrawalRef, swapRef: value.swapRef };
}

function validReceivedAmount(value, order) {
  const received = BigInt(value.receivedUsdcAtomic);
  return String(received) === value.receivedUsdcAtomic && received > 0n
    && received <= BigInt(order.paymentUsdcAtomic) && order.openingUsdcAtomic ===
      order.paymentUsdcAtomic
    && order.minimumOutUsdcAtomic === '0';
}

function validFundingReceipt(value, review) {
  return value.fundingRef === `confirmed:${value.id}` && value.deliveredUsdcAtomic ===
    review.minimumOutUsdcAtomic
    && value.openingUsdcAtomic === review.paymentUsdcAtomic && value.minimumOutUsdcAtomic === '0'
    && value.fundingOpeningUsdcAtomic === review.openingUsdcAtomic
    && value.state !== 'review' && value.state !== 'sourcePending';
}

function validOwner(value) {
  return value?.ownerId === OWNER && value.payer === PAYER && STATES.has(value.state);
}

// Reapply the model's field checks to persisted fixture data. In particular, no stored
// card fields other than the safe summary can flow back to the dashboard.
function restore(value, fundingJourney) {
  if (!validOwner(value)) {
    throw new Error('The saved preview belongs to a different card wallet.');
  }
  if (fundingJourney && value.fundingSource) return restoreFundingJourney(value);
  const order = restoreOrder(value);
  if (!fundingJourney || value.receivedUsdcAtomic === undefined) return order;
  if (!validReceivedAmount(value, order)) {
    throw new Error('The preview USDC receipt does not match the order.');
  }
  return { ...order, receivedUsdcAtomic: value.receivedUsdcAtomic };
}

function restoreFundingJourney(value) {
  const review = fundingReview({ ...value,
    openingUsdcAtomic: value.fundingOpeningUsdcAtomic ?? value.openingUsdcAtomic },
    value.fundingSource.id);
  if (!Object.keys(review.fundingSource).every((key) => review.fundingSource[key] ===
    value.fundingSource[key])) {
    throw new Error('The preview funding terms changed.');
  }
  const zecProgress = review.fundingSource.asset === 'ZEC' ? restoreZecProgress(value) : {};
  if (!value.fundingRef && PRE_FUNDING.has(value.state)) return { ...review, ...zecProgress,
    state: value.state };
  if (!validFundingReceipt(value, review)) {
    throw new Error('The preview funding receipt does not match the reviewed order.');
  }
  return { ...restoreOrder(value), ...zecProgress, fundingSource: review.fundingSource,
    fundingOpeningUsdcAtomic: review.openingUsdcAtomic,
    fundingRef: value.fundingRef, deliveredUsdcAtomic: review.minimumOutUsdcAtomic };
}

function restoreOrderFunding(order, value) {
  if (value.state === 'cancelled' && !value.fundingRef) {
    return { order: advance(order, { type: 'cancel' }), done: true };
  }
  order = advance(order, { type: 'beginFunding', approval: order, now: order.validUntil - 1,
    availableUsdcAtomic: order.openingUsdcAtomic });
  if (value.state === 'sourcePending') return { order, done: true };
  if (value.fundingRef !==
    `confirmed:${order.id}`) throw new Error('The funding receipt is missing.');
  order = advance(order, { type: 'fundingConfirmed', fundingRef: value.fundingRef,
    amountUsdcAtomic: value.minimumOutUsdcAtomic === undefined ? value.paymentUsdcAtomic :
      value.deliveredUsdcAtomic });
  return { order, done: false };
}

function validIssuanceDate(value, ready) {
  return Number.isSafeInteger(value.issuedAt) && value.issuedAt >= 0
    && displayExpiry(sixMonthsAfter(value.issuedAt)) === ready.card.expiry;
}

function restoreSettlement(order, value) {
  if (!HAS_SETTLEMENT.has(value.state)) return recoverCardOrder(order);
  if (value.settlementRef !==
    `settlement:${order.id}`) throw new Error('The settlement receipt is missing.');
  if (value.state === 'credit') return advance(order, { type: 'credited',
    ...settlement(order, value.settlementRef), creditRef: value.creditRef,
    creditedUsdcAtomic: order.paymentUsdcAtomic });
  order = advance(order, { type: 'settled', ...settlement(order, value.settlementRef) });
  if (value.state !== 'ready') return order;
  const ready = advance(order, { type: 'cardReady', card: value.card,
    settlementRef: order.settlementRef });
  if (value.issuedAt === undefined) return ready; // Existing fixture receipts only stored MM/YY.
  if (!validIssuanceDate(value, ready)) {
    throw new Error('The saved card expiry does not match the issuance receipt.');
  }
  return { ...ready, issuedAt: value.issuedAt };
}

function restoreOrder(value) {
  let order = createCardOrder(value, { now: value.validUntil - 1, availableLamports: MAX_ATOMIC,
    availableFeeLamports: MAX_ATOMIC, availableUsdcAtomic: value.openingUsdcAtomic });
  if (value.state === 'review') return order;
  if (order.state === 'review') {
    const funding = restoreOrderFunding(order, value);
    order = funding.order;
    if (funding.done) return order;
  }
  if (value.state === 'cancelled') return advance(order, { type: 'cancel' });
  if (value.state === 'funded') return order;
  order = advance(order, { type: 'preparePayment', challenge: value.challenge,
    now: value.challenge?.validUntil - 1, availableUsdcAtomic: order.paymentUsdcAtomic });
  if (value.state === 'paymentReview') return order;
  order = advance(order, { type: 'dispatch', approval: order.challenge,
    dispatchId: value.dispatchId,
    now: order.challenge.validUntil - 1, availableUsdcAtomic: order.paymentUsdcAtomic });
  return restoreSettlement(order, value);
}

function restorePreviewOrders(saved, publicOnly, fundingJourney) {
  if (!Array.isArray(saved.orders) || !Number.isSafeInteger(saved.nextId) || saved.nextId < 1) {
    throw new Error('Invalid preview receipt.');
  }
  const restored = saved.orders.map((value) => {
    if (publicOnly && (value?.fundingSource || value?.fundingQuoteId ||
      value?.minimumOutUsdcAtomic !== '0')) {
      throw new Error('The local pilot only accepts simulated public USDC.');
    }
    return restore(value, fundingJourney);
  });
  if (new Set(restored.map(({ id }) => id)).size !== restored.length
    || restored.some(({ id }) => !/^example-[1-9]\d*$/.test(id) || Number(id.slice(8)) >=
      saved.nextId)
    || restored.filter(({ state }) => !CLOSED.has(state)).length > 1) {
    throw new Error('The preview receipts do not match.');
  }
  return restored;
}

function restorePreviewEligibility(saved, entryState) {
  const savedEligibility = saved.eligibility ?? (saved.cardAccountState === entryState ?
    'required' : 'eligible');
  if (!ELIGIBILITY_STATES.has(savedEligibility)
    || (savedEligibility !== 'eligible' && saved.cardAccountState !== entryState)) {
    throw new Error('The saved eligibility check could not be resumed.');
  }
  return savedEligibility;
}

function restorePreviewAccount(saved, entryState, restored) {
  if (![entryState, 'backup', 'ready'].includes(saved.cardAccountState)
    || (entryState === 'passkey-unavailable' && saved.cardAccountState !== entryState)
    || (saved.cardAccountState !== 'ready' &&
      restored.length)) throw new Error('The card account setup could not be resumed.');
  return restorePreviewEligibility(saved, entryState);
}

function requireCardAccountReady(entryState, eligibility, cardAccountState) {
  if (entryState && (eligibility !== 'eligible' || cardAccountState !== 'ready')) {
    throw new Error('Set up or restore your card account first.');
  }
}

function cardBalanceAfterOrder(amount, order) {
  if (order.fundingRef) amount += BigInt(order.deliveredUsdcAtomic ?? order.paymentUsdcAtomic);
  if (order.receivedUsdcAtomic) amount += BigInt(order.receivedUsdcAtomic);
  if (HAS_DISPATCH.has(order.state)) amount -= BigInt(order.paymentUsdcAtomic);
  return amount;
}

function interruptedCardPayment(scenario) {
  return scenario === 'interrupted-after-payment' || scenario === 'funding-journey-interrupted'
    || scenario === 'local-pilot-interrupted';
}

function cardFixtureScenario(scenario) {
  const zecOnly = scenario === 'funding-journey-zec';
  const publicOnly = scenario === 'local-pilot' || scenario === 'local-pilot-interrupted';
  return { fundingJourney: FUNDING_JOURNEYS.has(scenario), zecOnly, publicOnly,
    noShieldedSource: publicOnly || scenario === 'funding-journey-no-source',
    interruptedPayment: interruptedCardPayment(scenario) };
}

function initialFixtureBalances(scenario, zecOnly, noShieldedSource) {
  return { sol: zecOnly || noShieldedSource ? 0n : scenario === 'insufficient' ? 1n : MOCK_SOURCE,
    shieldedUsdc: zecOnly || noShieldedSource ? 0n : MOCK_SHIELDED_USDC,
    zec: zecOnly ? MOCK_ZEC_BALANCE : 0n };
}

function fundingBarrier(source, balance, publicFeeBalance) {
  const fee = BigInt(source.networkFeeAtomic);
  const amount = BigInt(source.amountAtomic);
  if (source.asset === 'ZEC') return balance < amount + fee ? 'balance' : null;
  if (publicFeeBalance < fee) return 'fee';
  return balance < amount ? 'balance' : null;
}

function createFundingReviewOps(env) {
  const { now, scenario, entryState, publicOnly, update, commit, usdcBalance, safeOrder,
    shieldedUsdcBalance, shieldedZecBalance, sourceBalance, feeBalance, emit, snapshot } = env;
  const freshChallenge = (order) => ({ id: `challenge:${order.id}:${now()}`, payee: PAYEE,
    feePayer: FEE_PAYER, validUntil: now() + 300_000, amountUsdcAtomic: order.paymentUsdcAtomic });
  const preparePayment = (order, type = 'preparePayment') => {
    if (scenario === 'payment-quote-unavailable') {
      throw new Error('The payment quote is unavailable. Your USDC is in the example card wallet.');
    }
    return update(order, { type, challenge: freshChallenge(order), now: now(),
      availableUsdcAtomic: usdcBalance() });
  };

  function progressAccount(from, next) {
    if (!entryState || env.eligibility !== 'eligible' || !from.includes(env.cardAccountState)) {
      throw new Error('Check the current card account setup first.');
    }
    commit(env.orders, env.nextId, next);
  }

  function orderTerms(faceCents, paymentUsdcAtomic) {
    return { id: `example-${env.nextId}`, ownerId: OWNER, payer: PAYER, faceCents,
      providerFeeUsdcAtomic: '0', paymentUsdcAtomic, validUntil: now() + 60_000 };
  }

  function paidFromBalance(terms, availableUsdcAtomic) {
    return createCardOrder({ ...terms, fundingQuoteId: null, openingUsdcAtomic: availableUsdcAtomic,
      minimumOutUsdcAtomic: '0', sourceLamports: '0', networkFeeLamports: '0' }, { now: now(),
        availableUsdcAtomic });
  }

  function reviewPayment(faceCents, paymentUsdcAtomic, availableUsdcAtomic, receivedUsdcAtomic) {
    const funded = paidFromBalance(orderTerms(faceCents, paymentUsdcAtomic), availableUsdcAtomic);
    const payment = advance(funded, { type: 'preparePayment', challenge: freshChallenge(funded),
      now: now(), availableUsdcAtomic });
    const order = { ...payment,
      ...(receivedUsdcAtomic ? { receivedUsdcAtomic } : {}) };
    commit([order, ...env.orders], env.nextId + 1);
    return safeOrder(order);
  }

  function reviewFundingOptions(faceCents, paymentUsdcAtomic, balance) {
    if (balance.shortfallUsdcAtomic === '0') return reviewPayment(faceCents, paymentUsdcAtomic,
      balance.availableUsdcAtomic);
    const sources = [
      { id: 'shielded-usdc', balance: shieldedUsdcBalance() },
      { id: 'shielded-sol', balance: sourceBalance() },
      { id: 'shielded-zec', balance: shieldedZecBalance() },
    ];
    const options = [];
    const unavailable = [];
    for (const { id, balance: sourceBalanceAtomic } of sources) {
      const source = reviewedFundingSource(id, balance.shortfallUsdcAtomic);
      const reason = fundingBarrier(source, sourceBalanceAtomic, feeBalance());
      if (!reason) options.push({ id, available: true, asset: source.asset,
        decimals: source.decimals, amountAtomic: source.amountAtomic,
        networkFeeAtomic: source.networkFeeAtomic, networkFeeAsset: source.networkFeeAsset,
        feeDecimals: source.feeDecimals, balanceAtomic: String(sourceBalanceAtomic) });
      else if (!publicOnly) unavailable.push({ id, reason });
    }
    const selected = options.length ? {} : { selected: 'receive-usdc' };
    options.push({ id: 'receive-usdc', available: true, fallback: true });
    env.fundingPlan = { faceCents, paymentUsdcAtomic, ...balance,
      tokenAccount: publicOnly ? null : TOKEN_ACCOUNT, options, unavailable, ...selected };
    emit();
    return snapshot().fundingPlan;
  }

  return { freshChallenge, preparePayment, progressAccount, orderTerms, paidFromBalance,
    reviewPayment, reviewFundingOptions };
}

function createFundingStatusOps({ now, scenario, interruptedPayment, usdcBalance, paidFromBalance,
  replace, update, preparePayment, safeOrder }) {
  function beginReviewedFunding(order) {
    if (order.state !== 'review') throw new Error('This order cannot take that action now.');
    if (now() >= order.validUntil) throw new Error('This quote expired. Review a new quote.');
    if (usdcBalance() !== order.openingUsdcAtomic) {
      throw new Error('The card wallet’s USDC balance changed. Review funding again.');
    }
    const phase = order.fundingSource.asset === 'ZEC' ? { fundingPhase: 'withdrawalPending' } : {};
    return replace(order, { ...order, ...phase, state: 'sourcePending' });
  }

  function confirmReviewedFunding(order) {
    const zecSwap = order.fundingSource.asset === 'ZEC';
    if (zecSwap && order.fundingPhase === 'withdrawalPending') {
      return replace(order, { ...order, fundingPhase: 'swapPending',
        withdrawalRef: `withdrawal:${order.id}` });
    }
    if (zecSwap && (order.fundingPhase !== 'swapPending' || order.withdrawalRef !==
      `withdrawal:${order.id}`)) {
      throw new Error('The preview ZEC withdrawal must confirm before funding can finish.');
    }
    const availableUsdcAtomic = String(BigInt(usdcBalance()) + BigInt(order.minimumOutUsdcAtomic));
    const funded = paidFromBalance({ ...order, validUntil: now() + 60_000 }, availableUsdcAtomic);
    const swap = zecSwap ? { withdrawalRef: order.withdrawalRef, swapRef: `swap:${order.id}` } : {};
    return replace(order, { ...funded, ...swap, fundingSource: order.fundingSource,
      fundingOpeningUsdcAtomic: order.openingUsdcAtomic,
      fundingRef: `confirmed:${order.id}`, deliveredUsdcAtomic: order.minimumOutUsdcAtomic });
  }

  function checkPaymentStatus(order, id) {
    if (order.state === 'funded') return preparePayment(order);
    if (order.state === 'paymentReview' && now() >= order.challenge.validUntil) {
      return preparePayment(order, 'refreshPayment');
    }
    if (order.state === 'uncertain' && scenario === 'credit') {
      return update(order, { type: 'credited', ...settlement(order),
        creditedUsdcAtomic: order.paymentUsdcAtomic, creditRef: `credit:${id}` });
    }
    if (order.state === 'uncertain' && interruptedPayment) {
      // A verified synthetic issuer receipt arrives after the interrupted response.
      return update(order, { type: 'settled', ...settlement(order) });
    }
    return finishIssuance(order, id);
  }

  function finishIssuance(order, id) {
    if (order.state !== 'issuing' || scenario === 'pending') return safeOrder(order);
    const issuedAt = now();
    return update(order, { type: 'cardReady', settlementRef: order.settlementRef,
      issuedAt,
      card: { id: `card:${id}`, lastFour: '4242', balanceCents: order.faceCents,
        expiry: displayExpiry(sixMonthsAfter(issuedAt)) } });
  }

  return { beginReviewedFunding, confirmReviewedFunding, checkPaymentStatus };
}

function createAccountApi(env) {
  const { snapshot, serialize, readStorage, emit, listeners, action, entryState, commit,
    progressAccount } = env;
  return {
    snapshot,
    sync() { if (serialize && readStorage()) emit(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    setEligibility: action((eligible) => {
      if (!entryState || env.cardAccountState !== entryState || typeof eligible !== 'boolean') {
        throw new Error('Check the current card account setup first.');
      }
      commit(env.orders, env.nextId, env.cardAccountState, eligible ? 'eligible' : 'ineligible');
    }),
    setupCardAccount: action(() => progressAccount(['setup'], 'backup')),
    verifyCardBackup: action(() => progressAccount(['backup'], 'ready')),
    restoreCardAccount: action(() => progressAccount(['setup', 'recovery'], 'ready')),
  };
}

function createFundingApi(env) {
  const { action, entryState, scenario, active, usdcBalance, fundingJourney,
    reviewFundingOptions, now, sourceBalance, feeBalance, commit, safeOrder, preparePayment,
    orderTerms, reviewPayment, emit, snapshot } = env;
  return {
    quote: action((amountText) => {
      requireCardAccountReady(entryState, env.eligibility, env.cardAccountState);
      if (active()) throw new Error('Continue the current order before creating another card.');
      env.fundingNeed = null;
      if (scenario === 'pricing-unavailable') throw new Error(
        'Card pricing is unavailable. Try again later.');
      const faceCents = parseCardCents(amountText);
      const payment = String(BigInt(faceCents) * 10_000n);
      const plan = planCardFunding(payment, usdcBalance());
      if (fundingJourney) return reviewFundingOptions(faceCents, payment, plan);
      const id = `example-${env.nextId}`;
      const shortfall = BigInt(plan.shortfallUsdcAtomic);
      const source = sourceLamportsFor(shortfall);
      if (shortfall) env.fundingNeed = { ...plan, input: amountText };
      const order = createCardOrder({ id, ownerId: OWNER, payer: PAYER, faceCents,
        fundingQuoteId: shortfall ? `funding:${id}` : null, providerFeeUsdcAtomic: '0',
          paymentUsdcAtomic: payment,
        openingUsdcAtomic: plan.availableUsdcAtomic, minimumOutUsdcAtomic: plan.shortfallUsdcAtomic,
        sourceLamports: String(source), networkFeeLamports: shortfall ? MOCK_NETWORK_FEE : '0',
          validUntil: now() + 60_000,
      }, { now: now(), availableLamports: String(sourceBalance()),
        availableFeeLamports: String(feeBalance()),
        availableUsdcAtomic: usdcBalance() });
      env.fundingNeed = null;
      commit([order, ...env.orders], env.nextId + 1);
      return shortfall ? safeOrder(order) : preparePayment(order);
    }),
    selectFunding: action((id) => {
      const option = env.fundingPlan?.options.find((value) => value.id === id);
      if (!option?.available) throw new Error(env.fundingPlan
        ? 'This source cannot cover the current USDC shortfall.' :
          'Check the card wallet’s USDC balance first.');
      if (id === 'receive-usdc') {
        env.fundingPlan = { ...env.fundingPlan, selected: id };
        emit();
        return snapshot().fundingPlan;
      }
      const { faceCents, paymentUsdcAtomic, availableUsdcAtomic } = env.fundingPlan;
      const order = fundingReview({ ...orderTerms(faceCents, paymentUsdcAtomic),
        openingUsdcAtomic: availableUsdcAtomic }, id);
      commit([order, ...env.orders], env.nextId + 1);
      return safeOrder(order);
    }),
    recheckFunding: action(() => {
      if (!env.fundingPlan) throw new Error('Check the card wallet’s USDC balance first.');
      const { faceCents, paymentUsdcAtomic, selected } = env.fundingPlan;
      const balance = planCardFunding(paymentUsdcAtomic, usdcBalance());
      if (selected !== 'receive-usdc' || balance.shortfallUsdcAtomic === '0') {
        return reviewFundingOptions(faceCents, paymentUsdcAtomic, balance);
      }
      // An example deposit becomes visible on the balance check. Persist it with the
      // order so an interrupted payment or an edited amount cannot count it twice.
      return reviewPayment(faceCents, paymentUsdcAtomic, paymentUsdcAtomic,
        balance.shortfallUsdcAtomic);
    }),
    clearFundingPlan: action(() => {
      env.fundingPlan = null;
      emit();
    }),
  };
}

function createPaymentApi(env) {
  const { action, find, beginReviewedFunding, update, now, usdcBalance, scenario, safeOrder,
    confirmReviewedFunding, checkPaymentStatus, interruptedPayment, replace, paid } = env;
  return {
    begin: action((id) => {
      const order = find(id);
      if (order.fundingSource) return beginReviewedFunding(order);
      return update(order, { type: 'beginFunding', approval: order, now: now(),
        availableUsdcAtomic: usdcBalance() });
    }),
    checkStatus: action((id) => {
      let order = find(id);
      if (order.state === 'dispatching') {
        return update(order, { type: 'uncertain', dispatchId: order.dispatchId });
      }
      if (order.state === 'sourcePending') {
        if (scenario === 'funding-pending') return safeOrder(order);
        if (order.fundingSource) return confirmReviewedFunding(order);
        const delivered = order.minimumOutUsdcAtomic ?? order.paymentUsdcAtomic;
        const extra = scenario === 'partial-usdc' ? 50_000n : 0n;
        order = update(order, { type: 'fundingConfirmed', fundingRef: `confirmed:${id}`,
          amountUsdcAtomic: String(BigInt(delivered) + extra) });
      }
      return checkPaymentStatus(order, id);
    }),
    approvePayment: action((id) => {
      const order = find(id);
      // Persist claiming the attempt before the synthetic provider result. If the second
      // write fails, reload resolves the unfinished attempt to uncertain, never unpaid.
      const dispatch = update(order, { type: 'dispatch', approval: order.challenge,
        dispatchId: `payment:${id}`, now: now(), availableUsdcAtomic: usdcBalance() });
      if (interruptedPayment) return dispatch;
      if (scenario === 'uncertain' || scenario === 'credit') {
        return update(dispatch, { type: 'uncertain', dispatchId: dispatch.dispatchId });
      }
      return update(dispatch, { type: 'settled', ...settlement(dispatch) });
    }),
    cancel: action((id) => {
      const order = find(id);
      if (order.fundingSource && order.state === 'review') return replace(order, { ...order,
        state: 'cancelled' });
      return update(order, { type: 'cancel' });
    }),
    reveal: action((id) => {
      const order = paid().find(({ card }) => card.id === id);
      if (!order || scenario ===
        'reveal-denied') throw new Error('Card details could not be verified for this wallet.');
      if (issuedSnapshot(order,
        now()).status !== 'ready') throw new Error(
          'This card is no longer available for payments.');
      return { number: '4242 4242 4242 4242', cvv: '000', expiry: order.card.expiry };
    }),
  };
}

function readFixtureStorage(env) {
  try {
    const text = env.storage?.getItem(env.storageKey) ?? null;
    if (text === env.savedText && !env.blocked) return false;
    const saved = text === null ? { orders: [], nextId: 1, cardAccountState: env.entryState }
      : JSON.parse(text);
    const restored = restorePreviewOrders(saved, env.publicOnly, env.fundingJourney);
    if (env.entryState) {
      env.eligibility = restorePreviewAccount(saved, env.entryState, restored);
      env.cardAccountState = saved.cardAccountState;
    }
    env.orders = restored;
    env.nextId = saved.nextId;
    env.savedText = text;
    env.blocked = false;
    env.error = '';
    env.fundingNeed = null;
    env.fundingPlan = null;
    return true;
  } catch {
    env.blocked = true;
    env.error = 'The saved preview could not be read. No new card can be created in this session.';
    return true;
  }
}

function fixtureAction(run, { serialize, readStorage, storeEnv, emit }) {
    return async (...args) => {
      const execute = () => {
        const refreshed = serialize ? readStorage() : false;
        if (storeEnv.blocked) {
          if (refreshed) emit();
          throw new Error(storeEnv.error);
        }
        const hadError = !!storeEnv.error;
        storeEnv.error = '';
        try {
          const result = run(...args);
          if (refreshed || hadError) emit();
          return result;
        } catch (failure) {
          storeEnv.error = failure.message;
          emit();
          throw failure;
        }
      };
      return serialize ? serialize(execute) : execute();
    };
  }

function fixtureBalances(env) {
  const { scenario, zecOnly, noShieldedSource } = env;
  const sum = (amount) => env.orders.filter((order) => order.fundingRef || order.state ===
    'sourcePending')
    .reduce((total, order) => total + BigInt(amount(order)), 0n);
  const initial = initialFixtureBalances(scenario, zecOnly, noShieldedSource);
  const initialSol = initial.sol, initialShieldedUsdc = initial.shieldedUsdc,
    initialZec = initial.zec;
  const sourceBalance = () => initialSol - sum((order) => {
    if (order.fundingSource?.asset === 'SOL') return order.fundingSource.amountAtomic;
    return order.sourceLamports;
  });
  const shieldedUsdcBalance = () => initialShieldedUsdc - sum((order) =>
    order.fundingSource?.asset === 'USDC' ? order.fundingSource.amountAtomic : '0');
  const shieldedZecBalance = () => initialZec - sum((order) => order.fundingSource?.asset === 'ZEC'
    ? BigInt(order.fundingSource.amountAtomic) + BigInt(order.fundingSource.networkFeeAtomic) : 0n);
  const feeBalance = () => MOCK_FEE_BALANCE - sum((order) => order.networkFeeLamports);
  const usdcBalance = () => {
    if (scenario === 'balance-unavailable') return null;
    const amount = env.orders.reduce(cardBalanceAfterOrder, STARTING_USDC.get(scenario) ?? 0n);
    return String(amount < 0n ? 0n : amount);
  };
  return { sourceBalance, shieldedUsdcBalance, shieldedZecBalance, feeBalance, usdcBalance };
}

export function createCardsFixture({ storage, serialize, scenario = 'ready', now = Date.now,
  autoProgress = false } = {}) {
  const storageKey = `zigs-cards-fixture:2:${scenario}`;
  const { fundingJourney, zecOnly, publicOnly, noShieldedSource, interruptedPayment } =
    cardFixtureScenario(scenario);
  const listeners = new Set();
  let orders = [], nextId = 1, error = '', blocked = false, fundingNeed = null, fundingPlan = null;
  const entryState = ACCOUNT_ENTRY.get(scenario);
  let cardAccountState = entryState, eligibility = 'required', savedText;

  const storeEnv = { storage, storageKey, entryState, publicOnly, fundingJourney,
    get orders() { return orders; }, set orders(value) { orders = value; },
    get nextId() { return nextId; }, set nextId(value) { nextId = value; },
    get error() { return error; }, set error(value) { error = value; },
    get blocked() { return blocked; }, set blocked(value) { blocked = value; },
    get savedText() { return savedText; }, set savedText(value) { savedText = value; },
    set fundingNeed(value) { fundingNeed = value; },
      set fundingPlan(value) { fundingPlan = value; },
    set eligibility(value) { eligibility = value; },
    set cardAccountState(value) { cardAccountState = value; } };
  const readStorage = () => readFixtureStorage(storeEnv);
  readStorage();

  const active = () => orders.find(({ state }) => !CLOSED.has(state)) || null;
  const paid = () => orders.filter(({ state }) => state === 'ready');
  const { sourceBalance, shieldedUsdcBalance, shieldedZecBalance, feeBalance, usdcBalance } =
    fixtureBalances({ scenario, zecOnly, noShieldedSource, get orders() { return orders; } });
  const safeOrder = (order) => ({ ...order, ...(order.card ? { cardId: order.card.id } : {}) });
  const snapshot = () => structuredClone({ orders: orders.map(safeOrder),
    activeOrder: active() ? safeOrder(active()) : null,
      cards: paid().map((order) => issuedSnapshot(order, now())),
    ...(entryState ? { eligibility: { state: eligibility }, cardAccount: { state: cardAccountState,
      ...(cardAccountState === 'ready' ? { address: PAYER } : {}) } } : {}),
    ...(autoProgress && interruptedPayment ? { autoReconcile: true } : {}),
    ...(fundingJourney ? { fundingPlan } : {}),
    limits: CARD_LIMITS, availableUsdcAtomic: usdcBalance(), fundingNeed, autoProgress, error });

  function emit() {
    for (const listener of listeners) listener(snapshot());
  }

  function commit(next, sequence = nextId, accountState = cardAccountState,
    nextEligibility = eligibility) {
    const text = JSON.stringify({ orders: next, nextId: sequence,
      ...(entryState ? { cardAccountState: accountState, eligibility: nextEligibility } : {}) });
    try { storage?.setItem(storageKey, text); }
    catch { throw new Error(
      'The preview could not save this step. Check storage before continuing.'); }
    savedText = text;
    orders = next;
    nextId = sequence;
    cardAccountState = accountState;
    eligibility = nextEligibility;
    if (active()) fundingPlan = null;
    emit();
  }

  function update(order, event) {
    let next = advance(order, event);
    if (event.type === 'cardReady') next = { ...next, issuedAt: event.issuedAt };
    return replace(order, next);
  }

  function replace(order, next) {
    commit(orders.map((value) => value.id === order.id ? next : value));
    return safeOrder(next);
  }

  function find(orderId) {
    const order = orders.find(({ id }) => id === orderId);
    if (!order) throw new Error('That order belongs to a different card wallet.');
    return order;
  }

  const action = run => fixtureAction(run, { serialize, readStorage, storeEnv, emit });

  const fundingEnv = { now, scenario, entryState, publicOnly, update, commit, usdcBalance,
    safeOrder,
    shieldedUsdcBalance, shieldedZecBalance, sourceBalance, feeBalance, emit, snapshot,
    get nextId() { return nextId; }, get orders() { return orders; },
    get eligibility() { return eligibility; }, get cardAccountState() { return cardAccountState; },
    set fundingPlan(value) { fundingPlan = value; } };
  const { preparePayment, progressAccount, orderTerms, paidFromBalance,
    reviewPayment, reviewFundingOptions } = createFundingReviewOps(fundingEnv);

  const { beginReviewedFunding, confirmReviewedFunding, checkPaymentStatus } =
    createFundingStatusOps({ now, scenario, interruptedPayment, usdcBalance, paidFromBalance,
      replace, update, preparePayment, safeOrder });

  const apiEnv = { snapshot, serialize, readStorage, emit, listeners, action, entryState, commit,
    progressAccount, scenario, active, usdcBalance, fundingJourney, reviewFundingOptions, now,
    sourceBalance, feeBalance, safeOrder, preparePayment, orderTerms, reviewPayment, find,
    beginReviewedFunding, update, confirmReviewedFunding, checkPaymentStatus, interruptedPayment,
    replace, paid,
    get orders() { return orders; }, get nextId() { return nextId; },
    get eligibility() { return eligibility; }, get cardAccountState() { return cardAccountState; },
    get fundingPlan() { return fundingPlan; }, set fundingPlan(value) { fundingPlan = value; },
    set fundingNeed(value) { fundingNeed = value; } };
  return { ...createAccountApi(apiEnv), ...createFundingApi(apiEnv), ...createPaymentApi(apiEnv) };
}
