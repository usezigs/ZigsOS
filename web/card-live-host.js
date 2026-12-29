// Live host connector for the standalone Zigs U.S. Prepaid Cards Worker (cf-cards/).
// Keeps the regular Cards tab default-off unless /api/cards/config reports enabled: true.
import { spendCardExample } from './spend-card-art.js';
export { probeAndInstallLiveCards } from './app-cards-preview.js';
import {
  confirmCardRecoveryPhrase,
  connectLasoIssuer,
  createLiveCardAccounts,
  createLivePaymentBuilder,
  linkCardAccount,
  openLiveCardIdentity,
  readCardRecoveryPhrase,
  restoreCardIdentityBackup,
  restoreCardRecoveryPhrase,
  signInOwnerSession,
} from './card-live-wallet.js';
import { createCardPilotClient } from './card-pilot-client.js';
import { loadWalletPayWithHost } from './card-pay-with.js';
import { CARD_LIMITS, parseCardCents } from './cards-order.js';

const PRESETS_USD = [50, 100, 250, 500, 1000];
const TERMINAL_STATES = new Set(['ready', 'credit', 'cancelled']);
const LABELS = {
  funded: 'Ready to review',
  paymentReview: 'Review required',
  dispatching: 'Payment status pending',
  uncertain: 'Payment outcome unknown',
  issuing: 'Payment confirmed · issuance pending',
  ready: 'Card issued',
  credit: 'Provider credit recorded',
  failed: 'Order stopped',
  cancelled: 'Order canceled',
};
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const dollars = (cents) => currency.format(cents / 100);

function cardSummary(card) {
  if (card?.status !== 'ready') return 'Card details pending. Check again before using this card.';
  const name = 'Card ending in ' + card.lastFour + ' · Card number expiry ' + card.expiry;
  if (card.displayState === 'expired') return name + ' · Expired';
  if (card.displayState === 'depleted') return name + ' · Balance spent';
  if (card.displayState !== 'ready' || !Number.isSafeInteger(card.balanceCents)) return name + ' · Balance unavailable';
  const asOf = card.balanceAsOf || card.observedAt;
  return name + ' · Last reported balance ' + dollars(card.balanceCents)
    + (asOf ? ' · ' + new Date(asOf).toLocaleString() : '');
}

function usdc(atomic) {
  if (typeof atomic !== 'string' || !/^\d{1,20}$/.test(atomic)) return 'Unavailable';
  const amount = BigInt(atomic);
  const frac = String(amount % 1_000_000n).padStart(6, '0').replace(/0+$/, '');
  return `${amount / 1_000_000n}${frac ? '.' + frac : ''} USDC`;
}

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  return node;
}

function createHeader() {
  const header = el('header', '', { class: 'business-page-title' });
  const wrap = el('div', '', {});
  wrap.append(
    el('h1', 'Cards', { id: 'personal-cards-title' }),
    el('p', 'Zigs U.S. Prepaid · Solana Mainnet USDC', { class: 'small muted' }),
  );
  header.append(wrap);
  return header;
}

function buildWordGrid(words) {
  const grid = el('ol', '', { class: 'card-seed-grid', 'aria-label': 'Recovery phrase words' });
  for (let i = 0; i < words.length; i++) {
    const item = el('li', '', { class: 'card-seed-word' });
    item.append(
      el('span', String(i + 1).padStart(2, '0'), { class: 'card-seed-index' }),
      el('code', words[i], { class: 'card-seed-text' }),
    );
    grid.append(item);
  }
  return grid;
}

function attachCopyHandler(copyBtn, words, warnEl) {
  copyBtn.addEventListener('click', async () => {
    const phrase = words.join(' ');
    try {
      await navigator.clipboard.writeText(phrase);
      copyBtn.textContent = 'Copied';
      warnEl.textContent = 'Copied to clipboard — paste somewhere safe and clear your '
        + 'clipboard afterward. Apps with clipboard access can read copied phrases.';
      setTimeout(async () => {
        copyBtn.textContent = 'Copy phrase';
        try {
          if (await navigator.clipboard.readText() === phrase) {
            await navigator.clipboard.writeText('');
          }
        } catch { /* clipboard read denied; avoid erasing newer clipboard content */ }
      }, 30_000);
    } catch { /* clipboard unavailable */ }
  });
}

function renderSeedPhraseBox(words, onConfirm, busy) {
  const wrap = el('div', '', { class: 'card-seed-vault' });
  const top = el('div', '', { class: 'card-seed-top' });
  const meta = el('div', '', { class: 'card-seed-meta' });
  meta.append(
    el('span', `${words.length || 12}-word recovery phrase`, { class: 'card-seed-badge' }),
    el('span', 'Stored only on this device', { class: 'small muted' }),
  );
  const toggleBtn = el('button', 'Hide words', { class: 'btn sm', type: 'button' });
  top.append(meta, toggleBtn);
  const grid = buildWordGrid(words);
  let hidden = false;
  toggleBtn.addEventListener('click', () => {
    hidden = !hidden;
    grid.classList.toggle('is-hidden', hidden);
    toggleBtn.textContent = hidden ? 'Reveal words' : 'Hide words';
  });
  const warnEl = el('p', 'Write these words down offline. Apps with clipboard access '
    + 'can read copied phrases.', { class: 'card-seed-warn small muted' });
  const actions = el('div', '', { class: 'card-seed-actions' });
  const copyBtn = el('button', 'Copy phrase', { class: 'btn', type: 'button' });
  copyBtn.disabled = busy || !words.length;
  attachCopyHandler(copyBtn, words, warnEl);
  const confirm = el('button', `I saved these ${words.length || 12} words · Continue`, {
    class: 'btn pri', type: 'button',
  });
  confirm.disabled = busy || !words.length;
  confirm.addEventListener('click', () => onConfirm());
  actions.append(copyBtn, confirm);
  wrap.append(top, grid, warnEl, actions);
  return wrap;
}

function renderRestoreDisclosure(onRestorePhrase, onRestoreFile, busy, retry) {
  const box = el('details', '', { class: 'stack', open: !!retry });
  box.append(el('summary', 'Restore existing card wallet'));
  box.append(el('p', 'Use the recovery phrase for your card account. If you saved an older encrypted card backup, use the file and its passphrase below.'));
  const phrase = el('textarea', '', {
    class: 'input', rows: '3', autocomplete: 'off', spellcheck: 'false',
    'aria-label': 'Card recovery phrase',
    placeholder: 'Paste your 12-word (or 24-word) card recovery phrase',
  });
  const submit = el('button', 'Restore & sign in', { class: 'btn', type: 'button' });
  submit.disabled = busy;
  submit.addEventListener('click', () => onRestorePhrase(phrase.value));
  const legacy = el('details', '', { class: 'stack', open: retry === 'Encrypted card backup' });
  legacy.append(el('summary', 'Restore from legacy encrypted backup file (.json)'));
  const fileInput = el('input', '', { class: 'input', type: 'file', accept: '.json',
    'aria-label': 'Encrypted card backup file' });
  const pass = el('input', '', {
    class: 'input', type: 'password', autocomplete: 'current-password',
    placeholder: 'Backup passphrase', 'aria-label': 'Backup passphrase',
  });
  const legacyBtn = el('button', 'Restore backup file', { class: 'btn', type: 'button' });
  legacyBtn.disabled = busy;
  legacyBtn.addEventListener('click', () => onRestoreFile(fileInput.files?.[0], pass.value));
  legacy.append(fileInput, pass, legacyBtn);
  box.append(phrase, submit, legacy);
  return box;
}

function renderPayWithRow(opt, onChoose, busy, signal) {
  const row = el('div', '', { class: 'cards-pay-with-row', 'data-pay-with': opt.id });
  const copy = el('div', '', { class: 'cards-pay-with-copy' });
  const head = el('div', '', { class: 'cards-pay-with-head' });
  head.append(el('strong', opt.label), el('span', opt.balance, { class: 'small muted' }));
  if (opt.tag) head.append(el('span', opt.tag, { class: 'cards-pay-with-tag' }));
  copy.append(head, el('span', opt.note, { class: 'small muted' }));
  row.append(copy);
  if (opt.available !== false && opt.actionLabel) {
    const act = el('button', opt.actionLabel, {
      class: opt.covers ? 'btn pri' : 'btn', type: 'button', 'data-pay-with-action': opt.id,
    });
    act.disabled = busy;
    act.addEventListener('click', () => onChoose(opt.id), { signal });
    row.append(act);
  }
  return row;
}

function renderShortfallSection(shortfall, payWithHost, { onRecheck, busy, signal }) {
  const section = el('section', '', { class: 'cards-pay-with', 'aria-label': 'Pay with' });
  section.append(
    el('h3', 'Pay with'),
    el('p', `Card payment · ${usdc(shortfall.paymentUsdcAtomic)}`
      + ` · In card account · ${usdc(shortfall.availableUsdcAtomic)}`),
    el('strong', `Still needed · ${usdc(shortfall.shortfallUsdcAtomic)}`),
    el('p', 'Balance checked on this device · ' + new Date(shortfall.checkedAt).toLocaleString(),
      { class: 'small muted' }),
    el('p', 'Funding is public on Solana. Review transfer or swap fees in the sending wallet. '
      + 'Once the USDC arrives, you’ll approve the card payment separately.', { class: 'small muted' }),
  );
  const payer = shortfall.receive?.payer || '';
  const sources = payWithHost?.listSources?.(shortfall.shortfallUsdcAtomic) ?? [];
  if (sources.length) {
    const list = el('div', '', { class: 'cards-pay-with-list' });
    const choose = (id) => payWithHost.choose(id, {
      payer, shortfallUsdcAtomic: shortfall.shortfallUsdcAtomic,
    });
    for (const opt of sources) list.append(renderPayWithRow(opt, choose, busy, signal));
    section.append(list);
  } else {
    section.append(el('p', 'No wallet funding options shown. Check the active wallet and its public USDC balance, then check again.', { class: 'small muted' }));
  }
  const ext = el('div', '', { class: 'cards-pay-with-row', 'data-pay-with': 'external-usdc' });
  const extCopy = el('div', '', { class: 'cards-pay-with-copy' });
  extCopy.append(
    el('strong', 'Another wallet'),
    el('span', `Send ${usdc(shortfall.shortfallUsdcAtomic)} on Solana Mainnet to`),
    el('span', payer, { class: 'mono small' }),
  );
  const recheck = el('button', 'Check balance again', { class: 'btn', type: 'button' });
  recheck.disabled = busy;
  recheck.addEventListener('click', onRecheck, { signal });
  ext.append(extCopy, recheck);
  section.append(ext);
  return section;
}

export function mountLiveCards(root, {
  fetchFn = globalThis.fetch,
  origin = globalThis.location.origin,
  indexedDB = globalThis.indexedDB,
  config = {},
  now = Date.now,
  payWith = null,
} = {}) {
  const ac = new AbortController();
  const page = el('section', '', {
    class: 'page', id: 'panel-feature-personal-cards', tabindex: '-1',
  });
  const work = el('div', '', { class: 'card card-pad' });
  const sample = spendCardExample();
  const notice = el('p', '', { class: 'small muted', role: 'status', 'aria-live': 'polite' });
  const errLine = el('p', '', { class: 'err', role: 'alert' });
  page.append(createHeader(), work, notice, errLine);
  root.replaceChildren(page);

  let identity = null;
  let recoveryWords = [];
  let session = null;
  let order = null;
  let currentReview = null;
  let shortfall = null;
  let maskedCard = null;
  let issuedCards = [];
  let cardsCursor = null;
  let selectedCard = null;
  let inventoryFailed = false;
  let submissionUnknown = false;
  let lastCheck = null;
  let restoreStep = null;
  let reviewTimer;
  let creatingNew = false;
  let busy = false;
  let payWithHost = payWith;
  if (!payWithHost && typeof window !== 'undefined') {
    void loadWalletPayWithHost().then((host) => {
      if (ac.signal.aborted) return;
      payWithHost = host;
      if (shortfall) render();
    }).catch(() => {});
  }
  let chosenUsd = '50';

  async function ensureIdentity() {
    if (!identity) identity = await openLiveCardIdentity({ indexedDB });
    if (!identity.backupVerified && !recoveryWords.length) {
      const rec = await readCardRecoveryPhrase({ indexedDB });
      recoveryWords = rec.words;
    }
    return identity;
  }

  const client = createCardPilotClient({
    origin,
    fetchFn,
    now,
    accounts: {
      async paymentSigner(ownerId, payer, review, options) {
        const id = await ensureIdentity();
        const liveAccounts = createLiveCardAccounts(id, {
          payees: config.payees ?? [],
          feePayers: config.feePayers ?? [],
          now,
        });
        return liveAccounts.paymentSigner(ownerId, payer, review, options);
      },
    },
    buildPaymentPayload: createLivePaymentBuilder({ fetchFn, origin }),
  });

  function btn(label, onClick, primary = false) {
    const b = el('button', label, { class: primary ? 'btn pri' : 'btn', type: 'button' });
    b.disabled = busy;
    b.addEventListener('click', () => void run(onClick, label), { signal: ac.signal });
    return b;
  }

  async function run(action, label, recovery = null) {
    if (busy) return;
    restoreStep = recovery;
    const origin = document.activeElement;
    const restoreFocus = work.contains(origin);
    if (action === requestOrder) shortfall = null;
    busy = true;
    errLine.textContent = '';
    notice.textContent = `${label}…`;
    render();
    try {
      await action();
      restoreStep = null;
      notice.textContent = action === checkStatus ? 'Status checked.' : '';
    } catch (e) {
      if (e?.code === 'sign_in') {
        session = null;
        issuedCards = [];
        selectedCard = maskedCard = currentReview = null;
        submissionUnknown = false;
      }
      if (e?.code === 'issuer_connection_required' && session) {
        session = { ...session, issuerConnected: false };
      }
      const message = e?.message || 'Cards request failed.';
      errLine.textContent = restoreStep ? restoreStep + ' · ' + message : message;
      notice.textContent = '';
    } finally {
      busy = false;
      render();
      if (restoreFocus && document.activeElement === document.body && !ac.signal.aborted) {
        const matching = [...work.querySelectorAll('button')].filter(b => b.textContent === origin.textContent);
        const target = matching.length === 1 ? matching[0] : work.querySelector('h2');
        if (target?.tagName === 'H2') target.tabIndex = -1;
        target?.focus();
      }
    }
  }

  async function refreshInventory() {
    inventoryFailed = false;
    if (!session?.payer) { issuedCards = []; cardsCursor = null; return; }
    try {
      const inv = await client.listCards();
      if (!Array.isArray(inv?.items)) throw new Error('Card list unavailable.');
      issuedCards = inv.items;
      cardsCursor = inv?.cursor ?? null;
    } catch (error) {
      if (error.code === 'sign_in') throw error;
      inventoryFailed = true;
    }
  }

  async function loadMoreCards() {
    if (!cardsCursor) return;
    const inv = await client.listCards(cardsCursor);
    issuedCards = [...issuedCards, ...(inv?.items ?? [])];
    cardsCursor = inv?.cursor ?? null;
  }

  async function inspectCard(item) {
    selectedCard = null;
    if (item.orderId === order?.id) maskedCard = null;
    const summary = await client.readCard(item.orderId);
    if (item.orderId === order?.id) maskedCard = summary;
    selectedCard = { orderId: item.orderId, faceCents: item.faceCents, ...summary };
  }

  async function refreshIssuedCard() {
    maskedCard = null;
    if (selectedCard?.orderId === order.id) selectedCard = null;
    try { maskedCard = await client.readCard(order.id); }
    catch (error) { if (error.code === 'sign_in') throw error; }
  }

  async function loadSession() {
    session = await client.bootstrap();
    lastCheck = null;
    try { await ensureIdentity(); } catch { /* identity optional when only reading */ }
    const latest = session.order ?? null;
    const keepNewForm = creatingNew && (!latest || TERMINAL_STATES.has(latest.state));
    order = keepNewForm ? null : latest;
    if (!order || currentReview?.order?.id !== order.id || order.state !== 'paymentReview') {
      currentReview = null;
    }
    shortfall = null;
    if (order?.state === 'ready') await refreshIssuedCard();
    await refreshInventory();
  }

  async function signIn() {
    const id = await ensureIdentity();
    await signInOwnerSession(id, { fetchFn, origin });
    await loadSession();
  }

  async function confirmSeedPhrase() {
    await ensureIdentity();
    identity = await confirmCardRecoveryPhrase({ indexedDB });
    recoveryWords = [];
  }

  async function restoreAndSignIn(phrase) {
    identity = await restoreCardRecoveryPhrase(phrase, { indexedDB });
    recoveryWords = [];
    restoreStep = 'Card wallet restored. Sign in to check your orders';
    await signIn();
  }

  async function restoreLegacyAndSignIn(file, passphrase) {
    if (!file) throw new Error('Choose your encrypted card backup file.');
    let fileText;
    try { fileText = await file.text(); }
    catch { throw new Error('Couldn’t read the file. Choose a readable copy of the card backup.'); }
    identity = await restoreCardIdentityBackup(fileText, passphrase, { indexedDB });
    recoveryWords = [];
    restoreStep = 'Card wallet restored. Sign in to check your orders';
    await signIn();
  }

  async function linkAccount() {
    const id = await ensureIdentity();
    await linkCardAccount(id, client);
    await loadSession();
  }

  async function connectIssuer() {
    const id = await ensureIdentity();
    await connectLasoIssuer(id, client, { now });
    await loadSession();
  }

  async function startNewCard() {
    creatingNew = true;
    order = null;
    currentReview = null;
    maskedCard = null;
    shortfall = null;
  }

  async function requestOrder() {
    const faceCents = parseCardCents(chosenUsd, CARD_LIMITS);
    if (!faceCents) throw new Error('Choose a card value between $5 and $1,000.');
    creatingNew = false;
    const res = await client.quoteOrder(faceCents, { payer: session.payer });
    if (res.state === 'needsUsdc') {
      shortfall = { ...res, checkedAt: now() };
      order = null;
    } else {
      shortfall = null;
      if (res.order?.payer !== session.payer || res.order.faceCents !== faceCents) {
        throw new Error('The quote doesn’t match this card account and value. Reopen Cards to check the order.');
      }
      order = res.order;
    }
  }

  async function reviewCurrent() {
    currentReview = null;
    const review = await client.reviewOrder(order.id);
    if (review.order.payer !== order.payer || review.order.faceCents !== order.faceCents
      || review.order.paymentUsdcAtomic !== order.paymentUsdcAtomic) {
      throw new Error('The quote doesn’t match this order. Reopen Cards to check the payment.');
    }
    currentReview = review;
    order = review.order;
  }

  async function submitCurrent() {
    const id = await ensureIdentity();
    const review = currentReview;
    currentReview = null;
    try {
      const res = await client.submitOrder(review, { ownerId: id.ownerId });
      order = res.order;
    } catch (error) {
      submissionUnknown = error.code === 'payment_unknown';
      throw error;
    }
    if (order.state === 'ready') {
      await refreshIssuedCard();
      await refreshInventory();
    }
  }

  async function checkStatus() {
    const res = submissionUnknown ? await client.readOrder(order.id) : await client.reconcileOrder(order.id);
    if (res.order?.id !== order.id || res.order.payer !== order.payer
      || res.order.paymentUsdcAtomic !== order.paymentUsdcAtomic || res.order.faceCents !== order.faceCents) {
      throw new Error('Couldn’t match the status to this order. Check again before paying.');
    }
    order = res.order;
    submissionUnknown = false;
    lastCheck = { id: order.id, state: order.state, at: now() };
    if (order.state === 'ready') {
      await refreshIssuedCard();
      await refreshInventory();
    }
  }

  async function cancelCurrent() {
    currentReview = null;
    const res = await client.cancelOrder(order.id);
    order = res.order.state === 'cancelled' ? null : res.order;
  }

  function renderOnboarding() {
    if (!session) {
      const copy = el('div', '', { class: 'spend-copy' });
      work.append(sample, copy);
      copy.append(
        el('h2', 'Zigs U.S. Prepaid'),
        el('p', 'Solana Mainnet USDC', { class: 'small muted' }),
        el('p', 'Sign in to use this device’s card wallet or create one. Already have a card wallet on another device? Restore it to reach the same balance and orders.'),
        btn('Sign in to Cards', signIn, true),
        renderRestoreDisclosure(
          (phrase) => void run(() => restoreAndSignIn(phrase), 'Restoring card wallet', 'Card recovery phrase'),
          (file, pass) => void run(() => restoreLegacyAndSignIn(file, pass),
            'Restoring encrypted backup', 'Encrypted card backup'),
          busy, restoreStep,
        ),
      );
      return true;
    }
    if (identity && !identity.backupVerified) {
      work.append(
        el('h2', 'Save your card recovery phrase'),
        el('p', 'Keep these 12 words somewhere private before funding your card wallet so '
          + 'you can recover USDC on any device if browser data is cleared.'),
        renderSeedPhraseBox(recoveryWords, () => void run(
          () => confirmSeedPhrase(), 'Confirming recovery phrase',
        ), busy),
      );
      return true;
    }
    if (!session.payer) {
      work.append(
        el('h2', 'Link a Solana card account'),
        el('p', 'Link your dedicated Solana USDC card account before requesting a card.'),
        btn('Link Solana card account', linkAccount, true),
      );
      return true;
    }
    if (!session.issuerConnected) {
      work.append(
        el('h2', 'Activate card account'),
        el('p', 'Activate your linked card account to request quotes and issue cards.'),
        btn('Activate card account', connectIssuer, true),
      );
      return true;
    }
    return false;
  }

  function renderOrder() {
    const state = submissionUnknown ? 'uncertain' : order.state;
    const terms = state === 'paymentReview' && currentReview?.order?.id === order.id ? currentReview.approval : null;
    const remaining = terms ? terms.validUntil - now() : 0;
    const heading = el('h2', LABELS[state] || 'Check order status');
    work.append(
      heading,
      el('p', `${dollars(order.faceCents)} prepaid card · ${usdc(order.paymentUsdcAtomic)}`),
      el('p', 'Solana Mainnet · Card account ' + order.payer, { class: 'mono small' }),
      el('p', 'Order reference ' + order.id, { class: 'mono small' }),
    );
    if (state === 'ready') {
      work.append(el('p', maskedCard ? cardSummary(maskedCard) : 'Card details unavailable. Check order status to refresh.'));
    } else if (state === 'failed') {
      work.append(el('p', 'Check the sending wallet and card account for a debit or return. Contact the issuer with the order reference before retrying.'));
    } else if (state === 'credit') {
      work.append(el('p', 'The issuer recorded credit for this payment. No issued card is confirmed for this order. '
        + 'Check with the issuer about using the credit before starting a separate purchase.'));
    } else if (state === 'uncertain' || state === 'dispatching') {
      work.append(el('p', 'This payment may have settled. Check this order before making another payment. '
        + 'Checking status does not send a payment.'));
    }
    if (lastCheck?.id === order.id && lastCheck.state === state) {
      work.append(el('p', 'Status checked on this device · ' + new Date(lastCheck.at).toLocaleString(), { class: 'small muted' }));
    }
    const actions = el('div', '', { class: 'row' });
    if (terms && remaining <= 0) heading.textContent = 'Quote expired';
    if (state === 'funded' || (state === 'paymentReview' && remaining <= 0)) {
      actions.append(btn('Review payment quote', reviewCurrent, true));
    }
    if (terms && remaining > 0) {
      heading.textContent = 'Review payment';
      const pay = btn('Approve & pay USDC', submitCurrent, true);
      reviewTimer = setTimeout(() => {
        if (busy || !pay.isConnected) return;
        const focused = document.activeElement === pay;
        const refresh = btn('Review payment quote', reviewCurrent, true);
        heading.textContent = 'Quote expired';
        notice.textContent = 'Quote expired. Review a new quote before paying.';
        pay.replaceWith(refresh);
        if (focused) refresh.focus();
      }, remaining);
      work.append(
        el('p', 'Recipient ' + terms.payTo, { class: 'mono small' }),
        el('p', 'Provider fee ' + usdc(terms.providerFeeUsdcAtomic)),
        el('p', 'Network fee paid by ' + terms.feePayer, { class: 'mono small' }),
        el('p', 'Quote expires ' + new Date(terms.validUntil).toLocaleString()),
        el('p', 'Approval submits this USDC payment. A confirmed transfer cannot be reversed.'),
      );
      actions.append(pay);
    }
    if (['ready', 'credit'].includes(state)) {
      actions.append(btn('Issue another card', startNewCard, true));
    }
    if (['dispatching', 'uncertain', 'issuing', 'ready'].includes(state)) {
      actions.append(btn('Check order status', checkStatus, state !== 'ready'));
    }
    if (['funded', 'paymentReview'].includes(state)) {
      work.append(el('p', 'Canceling ends this order. Changing the value requires a new quote. '
        + 'Any USDC already transferred stays in the card account.', { class: 'small muted' }));
      actions.append(btn('Cancel order', cancelCurrent));
    }
    work.append(actions);
  }

  function renderInventory() {
    if (inventoryFailed) {
      work.append(el('p', 'Couldn’t refresh issued cards. The list may be incomplete.', { role: 'status' }),
        btn('Refresh issued cards', refreshInventory));
    }
    if (!issuedCards.length) return;
    const section = el('section', '', { class: 'stack' });
    section.append(el('h3', 'Your issued cards'));
    for (const item of issuedCards) {
      const row = el('div', '', { class: 'row' });
      row.append(
        el('span', `•••• ${item.lastFour} · ${dollars(item.faceCents)} · Card number expiry ${item.expiry}`),
        btn('Check balance', () => inspectCard(item)),
      );
      section.append(row);
      if (selectedCard?.orderId === item.orderId) {
        section.append(el('p', cardSummary(selectedCard), { class: 'small muted' }));
      }
    }
    if (cardsCursor) section.append(btn('Load older cards', loadMoreCards));
    work.append(section);
  }

  function render() {
    clearTimeout(reviewTimer);
    if (ac.signal.aborted) return;
    work.replaceChildren();
    work.setAttribute('aria-busy', String(busy));
    if (renderOnboarding()) return;
    if (order) { renderOrder(); renderInventory(); return; }
    work.append(el('h2', 'Issue a U.S. prepaid card'),
      el('p', 'For eligible U.S. merchants. When shopping online, check where the merchant processes payments.'),
      el('p', 'Check the price and your card account balance first. You’ll review the payment before approval.'));
    const presets = el('div', '', { class: 'row' });
    for (const usd of PRESETS_USD) {
      const selected = chosenUsd === String(usd);
      const b = btn(`$${usd}`, async () => {
        if (!selected) shortfall = null;
        chosenUsd = String(usd);
      }, selected);
      b.setAttribute('aria-pressed', String(selected));
      presets.append(b);
    }
    work.append(presets, btn(`Check price for $${chosenUsd}`, requestOrder, true));
    if (shortfall) {
      work.append(renderShortfallSection(shortfall, payWithHost, {
        onRecheck: () => void run(requestOrder, 'Checking card account balance'),
        busy,
        signal: ac.signal,
      }));
    }
    renderInventory();
  }

  render();
  void run(loadSession, 'Checking Cards session');
  return () => { clearTimeout(reviewTimer); ac.abort(); };
}
