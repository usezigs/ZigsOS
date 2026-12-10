// Live host connector for the standalone Zigs U.S. Prepaid Cards Worker (cf-cards/).
// Keeps the regular Cards tab default-off unless /api/cards/config reports enabled: true.
import { installLiveCardsHost } from './app-cards-preview.js';
import {
  confirmCardRecoveryPhrase,
  connectLasoIssuer,
  createLiveCardAccounts,
  createLivePaymentBuilder,
  linkCardAccount,
  openLiveCardIdentity,
  readCardRecoveryPhrase,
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
  paymentReview: 'Quote ready',
  dispatching: 'Payment status pending',
  uncertain: 'Payment outcome unknown',
  issuing: 'Payment confirmed · issuance pending',
  ready: 'Card ready',
  credit: 'Provider credit recorded',
  cancelled: 'Order canceled',
};
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const dollars = (cents) => currency.format(cents / 100);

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

function renderSeedPhraseBox(words, onConfirm, busy) {
  const wrap = el('div', '', { class: 'stack' });
  const grid = el('ol', '', { class: 'card-seed-grid', 'aria-label': '24-word recovery phrase' });
  for (let i = 0; i < words.length; i++) {
    const item = el('li', '', { class: 'card-seed-word' });
    item.append(
      el('span', String(i + 1), { class: 'card-seed-index' }),
      el('code', words[i], { class: 'card-seed-text' }),
    );
    grid.append(item);
  }
  const actions = el('div', '', { class: 'row' });
  const copyBtn = el('button', 'Copy recovery phrase', { class: 'btn', type: 'button' });
  copyBtn.disabled = busy || !words.length;
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(words.join(' '));
      copyBtn.textContent = 'Copied';
      setTimeout(() => { copyBtn.textContent = 'Copy recovery phrase'; }, 2000);
    } catch { /* clipboard unavailable */ }
  });
  const confirm = el('button', 'I saved my 24 words · Continue', {
    class: 'btn pri', type: 'button',
  });
  confirm.disabled = busy || !words.length;
  confirm.addEventListener('click', () => onConfirm());
  actions.append(copyBtn, confirm);
  wrap.append(grid, actions);
  return wrap;
}

function renderRestoreDisclosure(onRestore, busy) {
  const box = el('details', '', { class: 'stack' });
  box.append(el('summary', 'Restore from 24-word recovery phrase'));
  const phrase = el('textarea', '', {
    class: 'input', rows: '3', autocomplete: 'off', spellcheck: 'false',
    placeholder: 'Paste your 24-word card recovery phrase separated by spaces',
  });
  const submit = el('button', 'Restore & sign in', { class: 'btn', type: 'button' });
  submit.disabled = busy;
  submit.addEventListener('click', () => onRestore(phrase.value));
  box.append(phrase, submit);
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
    el('p', `Card account: ${usdc(shortfall.availableUsdcAtomic)}`
      + ` · Still needed: ${usdc(shortfall.shortfallUsdcAtomic)}`, { class: 'small muted' }),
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
  }
  const ext = el('div', '', { class: 'cards-pay-with-row', 'data-pay-with': 'external-usdc' });
  const extCopy = el('div', '', { class: 'cards-pay-with-copy' });
  extCopy.append(
    el('strong', 'Another wallet'),
    el('span', `Send Solana Mainnet USDC to: ${payer}`, { class: 'mono small' }),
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

  async function run(action, label) {
    if (busy) return;
    busy = true;
    errLine.textContent = '';
    notice.textContent = `${label}…`;
    render();
    try {
      await action();
      notice.textContent = '';
    } catch (e) {
      if (e?.code === 'sign_in') session = null;
      if (e?.code === 'issuer_connection_required' && session) {
        session = { ...session, issuerConnected: false };
      }
      errLine.textContent = e?.message || 'Cards request failed.';
      notice.textContent = '';
    } finally {
      busy = false;
      render();
    }
  }

  async function refreshInventory() {
    if (!session?.payer) { issuedCards = []; cardsCursor = null; return; }
    try {
      const inv = await client.listCards();
      issuedCards = inv?.items ?? [];
      cardsCursor = inv?.cursor ?? null;
    } catch { /* keep existing inventory on transient error */ }
  }

  async function loadMoreCards() {
    if (!cardsCursor) return;
    const inv = await client.listCards(cardsCursor);
    issuedCards = [...issuedCards, ...(inv?.items ?? [])];
    cardsCursor = inv?.cursor ?? null;
  }

  async function inspectCard(item) {
    const summary = await client.readCard(item.orderId);
    selectedCard = { orderId: item.orderId, faceCents: item.faceCents, ...summary };
  }

  async function loadSession() {
    session = await client.bootstrap();
    try { await ensureIdentity(); } catch { /* identity optional when only reading */ }
    const latest = session.order ?? null;
    const keepNewForm = creatingNew && (!latest || TERMINAL_STATES.has(latest.state));
    order = keepNewForm ? null : latest;
    if (!order || currentReview?.order?.id !== order.id || order.state !== 'paymentReview') {
      currentReview = null;
    }
    shortfall = null;
    if (order?.state === 'ready') {
      try { maskedCard = await client.readCard(order.id); } catch { maskedCard = null; }
    }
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
    await signInOwnerSession(identity, { fetchFn, origin });
    await loadSession();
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
    const res = await client.quoteOrder(faceCents);
    if (res.state === 'needsUsdc') {
      shortfall = res;
      order = null;
    } else {
      shortfall = null;
      order = res.order;
    }
  }

  async function reviewCurrent() {
    currentReview = await client.reviewOrder(order.id);
    order = currentReview.order;
  }

  async function submitCurrent() {
    const id = await ensureIdentity();
    const review = currentReview;
    currentReview = null;
    const res = await client.submitOrder(review, { ownerId: id.ownerId });
    order = res.order;
    if (order.state === 'ready') {
      try { maskedCard = await client.readCard(order.id); } catch { maskedCard = null; }
      await refreshInventory();
    }
  }

  async function checkStatus() {
    const res = await client.reconcileOrder(order.id);
    order = res.order;
    if (order.state === 'ready') {
      maskedCard = await client.readCard(order.id);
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
      work.append(
        el('h2', 'Sign in to Cards'),
        el('p', 'Sign in with this device or restore a card wallet with your 24-word phrase.'),
        btn('Sign in to Cards', signIn, true),
        renderRestoreDisclosure((phrase) => void run(
          () => restoreAndSignIn(phrase), 'Restoring card wallet',
        ), busy),
      );
      return true;
    }
    if (identity && !identity.backupVerified) {
      work.append(
        el('h2', 'Save your card recovery phrase'),
        el('p', 'Write down these 24 words before funding this card wallet so you can'
          + ' recover USDC on any device if browser data is cleared.'),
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
    work.append(
      el('h2', LABELS[order.state] || order.state),
      el('p', `${dollars(order.faceCents)} prepaid card · ${usdc(order.paymentUsdcAtomic)}`),
    );
    if (maskedCard) {
      const summary = `Card ending in ${maskedCard.lastFour} · Expires ${maskedCard.expiry}`
        + ` · Balance ${dollars(maskedCard.balanceCents)}`;
      work.append(el('p', summary));
    }
    const actions = el('div', '', { class: 'row' });
    const hasReview = order.state === 'paymentReview' && currentReview?.order?.id === order.id;
    if (order.state === 'funded' || (order.state === 'paymentReview' && !hasReview)) {
      actions.append(btn('Review payment quote', reviewCurrent, true));
    }
    if (hasReview) {
      actions.append(btn('Approve & pay USDC', submitCurrent, true));
    }
    if (['ready', 'credit'].includes(order.state)) {
      actions.append(btn('Issue another card', startNewCard, true));
    }
    if (['dispatching', 'uncertain', 'issuing', 'ready'].includes(order.state)) {
      actions.append(btn('Check order status', checkStatus, order.state !== 'ready'));
    }
    if (['funded', 'paymentReview'].includes(order.state)) {
      actions.append(btn('Cancel order', cancelCurrent));
    }
    work.append(actions);
  }

  function renderInventory() {
    if (!issuedCards.length) return;
    const section = el('section', '', { class: 'stack' });
    section.append(el('h3', 'Your issued cards'));
    for (const item of issuedCards) {
      const row = el('div', '', { class: 'row' });
      row.append(
        el('span', `•••• ${item.lastFour} · ${dollars(item.faceCents)} · Exp ${item.expiry}`),
        btn('Check balance', () => inspectCard(item)),
      );
      section.append(row);
      if (selectedCard?.orderId === item.orderId) {
        const bal = selectedCard.status === 'ready'
          ? `Remaining balance: ${dollars(selectedCard.balanceCents)}`
            + ` · Status: ${selectedCard.displayState}`
          : 'Card status pending';
        section.append(el('p', bal, { class: 'small muted' }));
      }
    }
    if (cardsCursor) section.append(btn('Load older cards', loadMoreCards));
    work.append(section);
  }

  function render() {
    work.replaceChildren();
    work.setAttribute('aria-busy', String(busy));
    if (renderOnboarding()) return;
    if (order) { renderOrder(); renderInventory(); return; }
    work.append(el('h2', 'Issue a U.S. prepaid card'));
    const presets = el('div', '', { class: 'row' });
    for (const usd of PRESETS_USD) {
      const b = btn(`$${usd}`, async () => { chosenUsd = String(usd); }, chosenUsd === String(usd));
      presets.append(b);
    }
    work.append(presets, btn(`Continue with $${chosenUsd}`, requestOrder, true));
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
  return () => ac.abort();
}

export async function probeAndInstallLiveCards({
  fetchFn = globalThis.fetch,
  onInstalled,
} = {}) {
  if (typeof window === 'undefined' || typeof fetchFn !== 'function') return false;
  try {
    const res = await fetchFn('/api/cards/config', { credentials: 'omit', cache: 'no-store' });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    if (data?.enabled !== true || data.product !== 'usa_prepaid_card') return false;
    const installed = installLiveCardsHost((root) => mountLiveCards(root, { fetchFn, config: data }));
    if (installed && typeof onInstalled === 'function') onInstalled();
    return installed;
  } catch {
    return false;
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  void probeAndInstallLiveCards({
    onInstalled() {
      if (document.getElementById('panel-feature-personal-cards')) {
        void import('./app-loop.js').then((mod) => mod.render?.()).catch(() => {});
      }
    },
  });
}
