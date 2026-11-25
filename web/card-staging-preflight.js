import { installStagingCardsPreflight } from './app-cards-preview.js';
import { createCardPilotClient, RELOADABLE_CARD_LIMITS } from './card-pilot-client.js';
import { CARD_LIMITS, parseCardCents } from './cards-order.js';
import { isSignature } from './sol/plain/guard.js';

const RECOVERABLE = new Set(['dispatching', 'uncertain', 'issuing']);
const REVIEWABLE = new Set(['funded', 'paymentReview']);
const LABELS = {
  funded: 'Ready to review', paymentReview: 'Quote ready', dispatching: 'Payment status pending',
  uncertain: 'Payment outcome unknown', issuing: 'Payment confirmed · issuance pending',
  ready: 'Card ready', credit: 'Provider credit recorded', cancelled: 'Order canceled',
};
const TOP_UP_LABELS = {
  needsFunding: 'Public Solana USDC needed', awaitingWithdrawal: 'Funding confirmation pending',
  funded: 'Ready to review', paymentReview: 'Ready to review',
  dispatching: 'Payment status pending', uncertain: 'Payment outcome unknown',
  deliveryPending: 'Issuer delivery pending', issuerCredit: 'Issuer delivery failed',
  cancelled: 'Order canceled',
};
const ISSUANCE_LABELS = {
  unavailable: 'Issuer credit confirmed', notStarted: 'Issuer credit confirmed',
  pending: 'Card creation pending', expired: 'Card creation remains unresolved', ready: 'Mock reloadable card ready',
};
const CHECK_TOP_UP = new Set(['needsFunding', 'awaitingWithdrawal', 'dispatching', 'uncertain', 'deliveryPending']);
const DELIVERY_LABELS = {
  acknowledged: 'Acknowledged', paid: 'Payment received', bridging: 'Transfer in progress',
  delivered: 'Delivered', credited: 'Credited', failed: 'Delivery failed',
};
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function node(tag, text, attrs = {}) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  return element;
}

const dollars = (cents) => currency.format(cents / 100);
function usdc(atomic) {
  if (typeof atomic !== 'string' || !/^\d{1,20}$/.test(atomic)) return 'Unavailable';
  const amount = BigInt(atomic);
  const fraction = String(amount % 1_000_000n).padStart(6, '0').replace(/0+$/, '');
  return `${amount / 1_000_000n}${fraction ? '.' + fraction : ''} USDC`;
}

function mount(root, client, reloadable) {
  const limits = reloadable ? RELOADABLE_CARD_LIMITS : CARD_LIMITS;
  const lifetime = new AbortController();
  const options = { signal: lifetime.signal };
  const page = node('section', '', { class: 'page', 'aria-labelledby': 'card-staging-title' });
  const work = node('div', '', { class: 'card card-pad' });
  const notice = node('p', '', { role: 'status', 'aria-live': 'polite' });
  const error = node('p', '', { role: 'alert' });
  page.append(node('h1', reloadable ? 'Reloadable Cards staging' : 'Cards staging', { id: 'card-staging-title' }),
    node('p', reloadable ? 'Laso reloadable card · public Solana USDC. Quotes, order recovery and mock card creation.'
      : 'Laso prepaid card · public Solana USDC. Quotes and order recovery only.'), work, notice, error);
  root.replaceChildren(page);
  let session, order, review, shortfall, maskedCard, paymentSignature, issuance;
  let pending = false, amount = String(limits.minCents / 100);

  function button(label, perform, type = 'button') {
    const control = node('button', label, { class: 'btn', type });
    control.disabled = pending;
    if (perform) control.addEventListener('click', () => void run(perform, label));
    return control;
  }

  function terms(rows) {
    const list = node('dl', '', { class: 'kv' });
    for (const [label, value, attrs] of rows) list.append(node('dt', label), node('dd', value, attrs));
    return list;
  }

  function render() {
    work.replaceChildren();
    work.setAttribute('aria-busy', String(pending));
    if (!session) {
      work.append(button('Check staging access', open));
      return;
    }
    if (!session.payer) {
      work.append(node('h2', 'Card account required', { tabindex: '-1' }),
        node('p', 'Set up a verified card account with the staging operator before requesting a quote.'),
        button('Check card account', open));
      return;
    }
    if (order && reloadable) {
      renderTopUp();
      return;
    }
    if (order) {
      const confirmed = order.state === 'uncertain' && paymentSignature;
      const heading = confirmed ? 'Payment confirmed · card issuance unverified' : LABELS[order.state];
      work.append(node('h2', heading || 'Order status unavailable', { tabindex: '-1' }), terms([
        ['Order reference', order.id], ['Card value', dollars(order.faceCents)],
        ['Payment amount', usdc(order.paymentUsdcAtomic)],
        ...(confirmed ? [['Solana transaction', paymentSignature, { class: 'hex' }]] : []),
      ]));
      if (RECOVERABLE.has(order.state)) {
        work.append(node('p', confirmed ? 'This order remains open and another charge is blocked.'
          : 'Check this order for the original payment and issuer outcome.'),
          button('Check original order', reconcile));
      } else if (REVIEWABLE.has(order.state)) {
        if (!session.issuerConnected) {
          work.append(node('p', 'Connect the verified card account to Laso before reviewing the quote.'),
            button('Check issuer connection', open));
        } else {
          work.append(button(review ? 'Refresh Laso quote' : 'Review Laso quote', fetchReview));
        }
        if (review) work.append(terms([
          ['Payment network', 'Solana mainnet'],
          ['Provider fee', usdc(review.approval.providerFeeUsdcAtomic)],
          ['Review expires', new Date(review.approval.validUntil).toLocaleTimeString()],
        ]));
      } else if (order.state === 'ready' || order.state === 'credit' || order.state === 'cancelled') {
        if (maskedCard) work.append(terms([['Card number', '•••• ' + maskedCard.lastFour]]));
        if (order.state === 'ready' && !maskedCard) {
          work.append(button('Check card summary', readMaskedCard));
        }
        work.append(button('Prepare another quote', () => { order = null; review = null; maskedCard = null; }));
      }
      return;
    }
    if (reloadable && !session.issuerConnected) {
      work.append(node('h2', 'Issuer connection required', { tabindex: '-1' }),
        node('p', 'Ask the staging operator to connect this verified card account before requesting a quote.'),
        button('Check issuer connection', open));
      return;
    }
    if (shortfall) work.append(terms([
      ['Available in the card account', usdc(shortfall.availableUsdcAtomic)],
      ['USDC shortfall', usdc(shortfall.shortfallUsdcAtomic)],
    ]));
    const form = node('form');
    const input = node('input', '', { type: 'text', inputmode: 'decimal', id: 'staging-card-value',
      class: 'input', required: '' });
    input.value = amount;
    input.disabled = pending;
    input.addEventListener('input', () => { amount = input.value; });
    form.append(node('label', reloadable ? 'Top-up value in USD' : 'Card value in USD', { for: input.id }), input, ' ',
      button('Check USDC and prepare quote', null, 'submit'));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void run(quote, 'Check USDC and prepare quote');
    });
    work.append(form);
  }

  function renderTopUp() {
    const credited = order.state === 'credited';
    const issuanceState = issuance?.state ?? 'unavailable';
    const heading = credited ? ISSUANCE_LABELS[issuanceState]
      : review ? (review.validUntil <= Date.now() ? 'Top-up quote expired' : 'Top-up quote') : TOP_UP_LABELS[order.state];
    work.append(node('h2', heading ?? 'Order status unavailable', { tabindex: '-1' }), terms([
      ['Order reference', order.id, { class: 'hex' }], ['Top-up value', dollars(order.faceCents)],
      ['Payment amount', usdc(order.paymentUsdcAtomic)], ['Payment network', 'Solana mainnet'],
      ['USDC shortfall', usdc(order.shortfallUsdcAtomic)],
      ...(order.delivery ? [['Issuer delivery', DELIVERY_LABELS[order.delivery]]] : []),
      ...(issuanceState === 'ready' ? [['Card reference', issuance.cardId, { class: 'hex' }]] : []),
    ]));
    if (review) work.append(terms([
      ['Provider fee', usdc(review.providerFeeUsdcAtomic)],
      ['Review expires', new Date(review.validUntil).toLocaleTimeString()],
    ]));
    if (credited && issuanceState === 'notStarted') {
      work.append(node('p', 'The top-up has been credited. Create a mock card from this order.'),
        button('Create mock card', createMockCard));
    } else if (credited && issuanceState === 'pending') {
      work.append(node('p', 'Check this order for the original card creation result.'),
        button('Check original order', reconcile));
    } else if (credited && issuanceState === 'expired') {
      work.append(node('p', 'The time to replay this request ended. The original card remains unverified. Share this order reference with the staging operator.'));
    } else if (order.state === 'issuerCredit') {
      work.append(node('p', 'Share this order reference with the staging operator to check the failed delivery.'));
    } else if (CHECK_TOP_UP.has(order.state)) {
      work.append(node('p', order.state === 'needsFunding' ? 'Check the original order for the current public USDC balance.'
        : 'Check this order for the original payment and issuer outcome.'),
        button('Check original order', reconcile));
    } else if (REVIEWABLE.has(order.state)) {
      if (session.issuerConnected) work.append(button(review ? 'Refresh Laso quote' : 'Review Laso quote', fetchReview));
      else work.append(node('p', 'Connect the verified card account to Laso before reviewing the quote.'),
        button('Check issuer connection', open));
    }
  }

  function applyTopUp(result) {
    order = result.order ?? null;
    review = result.quote;
    issuance = result.issuance;
  }

  function topUpOptions() {
    return { ...options, payer: session.payer, faceCents: order?.faceCents };
  }

  async function createMockCard() {
    if (order?.state !== 'credited' || issuance?.state !== 'notStarted') return;
    issuance = { state: 'pending' };
    applyTopUp(await client.createCard(order.id, topUpOptions()));
  }

  async function restoreOrder(next, chainPayment) {
    order = next ?? null;
    maskedCard = null;
    paymentSignature = next?.state === 'uncertain' && isSignature(chainPayment?.signature)
      ? chainPayment.signature : undefined;
    if (order?.state === 'ready') await readMaskedCard();
  }

  async function readMaskedCard() {
    const summary = await client.readCard(order.id, options);
    if (summary.status !== 'ready' || typeof summary.lastFour !== 'string' || !/^\d{4}$/.test(summary.lastFour)) {
      throw new Error('Masked card summary unavailable.');
    }
    maskedCard = summary;
  }

  async function open() {
    session = await client.bootstrap(options);
    review = null;
    shortfall = null;
    if (reloadable) applyTopUp(session);
    else await restoreOrder(session.order);
  }

  async function reconcile() {
    if (reloadable) {
      applyTopUp(await client.reconcileOrder(order.id, topUpOptions()));
      return;
    }
    const id = order.id;
    const result = await client.reconcileOrder(id, options);
    if (result.order?.id !== id || result.order.payer !== session.payer) throw new Error('Order reference mismatch');
    await restoreOrder(result.order, result.chainPayment);
  }

  async function fetchReview() {
    review = null;
    if (reloadable) {
      applyTopUp(await client.reviewOrder(order.id, topUpOptions()));
      return;
    }
    const next = await client.reviewOrder(order.id, options);
    order = next.order;
    review = next;
  }

  async function quote() {
    const faceCents = parseCardCents(amount, limits);
    const result = await client.quoteOrder(faceCents, { ...options, payer: session.payer });
    if (reloadable) {
      applyTopUp(result);
      if (session.issuerConnected && REVIEWABLE.has(order.state)) await fetchReview();
      return;
    }
    if (result.state === 'needsUsdc') { shortfall = result; return; }
    order = result.order;
    shortfall = null;
    if (session.issuerConnected && REVIEWABLE.has(order.state)) await fetchReview();
  }

  async function run(action, label) {
    if (pending || options.signal.aborted) return;
    pending = true;
    error.textContent = '';
    notice.textContent = 'Checking Cards…';
    render();
    try { await action(); }
    catch (failure) {
      if (!options.signal.aborted) error.textContent = safeMessage(failure?.code, order?.state, issuance?.state);
    }
    finally {
      if (!options.signal.aborted) {
        pending = false;
        notice.textContent = '';
        render();
        if (label) {
          const control = Array.from(work.querySelectorAll('button')).find(button => button.textContent === label);
          (control ?? work.querySelector('h2') ?? work.querySelector('input'))?.focus();
        }
      }
    }
  }

  void run(open);
  return () => lifetime.abort();
}

function safeMessage(code, state, issuanceState) {
  if (code === 'sign_in') return 'Sign in with your verified Cards staging account.';
  if (code === 'ineligible') return 'This account does not have Cards staging access.';
  if (code === 'issuer_connection_required') return 'Reconnect the staging card account to Laso.';
  if (code === 'insufficient_usdc') return 'The card account does not have enough public Solana USDC.';
  if (state === 'ready') return 'The card summary is temporarily unavailable.';
  if (issuanceState === 'pending' || issuanceState === 'expired') return 'The latest card status is unavailable. Check the original order.';
  if (RECOVERABLE.has(state) || CHECK_TOP_UP.has(state)) return 'The latest status is unavailable. Check this order again.';
  return 'Cards could not complete this check. Review the amount or reopen the existing order.';
}

// The staging host imports this entry only after configuring its owner-scoped API.
// There is no local key store, SDK signer, payment builder or submit action here.
export function startCardsStagingPreflight({ reloadable = false } = {}) {
  const showReloadable = reloadable === true;
  return installStagingCardsPreflight(root => {
    const client = createCardPilotClient();
    return mount(root, showReloadable ? client.reloadable : client, showReloadable);
  });
}
