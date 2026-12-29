import { feeBasisPoints, feeBreakdown } from "./wallet-plan-model.js";
import { swapRecoveryRecord, swapRecoveryText } from './swap-recovery.js';
// Live NEAR Intents quotes, the live swap from SOL to ZEC (paid from a wallet outside Zigs, or by a
// plain send of the Solana wallet of the group that app-swap-sol.js proposes), the live swap from
// ZEC to SOL (paid by a group payment that app-swap-zec.js opens in Send).
// No signing or payment APIs are imported.
import { copyBtn as nativeCopyBtn, el } from './app-dom.js';
import { interfaceIcon } from './sidebar-icons.js';
import { sculptedIcon } from './app-icons.js';
import { NearIntentsSwapProvider } from './near-intents-swap-provider.js';
import { createSwapPrivacyExplainer } from './app-swap-privacy.js';
import { heliusSwapCredit, nearSwapCredit } from './app-swap-branding.js';
import { swapRecordOf } from './swap-records.js';
import { swapProposalNotice } from './swap-proposal-presentation.js';
import { SWAP_ASSETS, SWAP_FINAL, SWAP_QUOTE_TTL_MS, SWAP_SLIPPAGES, SwapModel, swapAsset,
  swapDecimal, swapDestination, swapExecutablePair, swapInputError, swapPrivacyProblem, swapRate,
  swapSolAddress, swapTime, swapUsd }
  from './swap-model.js';
import { presentUtilityDetails } from './overview-popover.js';
import { nearRouteLabel } from './near-swap-policy.js';

export const SWAP_TAG = 'Mainnet swap';
const swapTag = () => el('span', { class: 'swap-context-tag' },
  interfaceIcon('swap'), el('span', { class: 'swap-tag-text' }, SWAP_TAG));
const [ZEC_ID, SOL_ID, USDC_ID] = SWAP_ASSETS.map(({ id }) => id);
const isSolUsdc = (from, to) => from === SOL_ID && to === USDC_ID;
const USDC_ESTIMATE_ONLY = 'SOL to USDC is available for estimates only.';
const privateRoute = (mode) => 'Private SOL balance → public SOL deposit → '
  + (mode === 'basic' ? 'Confidential NEAR Intents' : 'public NEAR Intents') + ' → private ZEC address.';
const PRIVATE_REFUND = 'A refund returns to this device’s public fee address. This device alone '
  + 'controls that SOL until it adds it back to the wallet’s private balance.';
export const UNTESTED = 'This Zigs route has not been verified with a funded shielded payout. '
  + 'A successful quote does not prove delivery. Start with a small amount.';
export const SWAP_PRIVACY = 'To open the swap, Zigs sends the amount, the ZEC address of the '
  + 'wallet and your refund address to NEAR Intents through the Zigs server. NEAR Intents checks '
  + 'both addresses and links them to the deposit. Your Solana payment, its amount and its time '
  + 'are public on Solana.';
export const SWAP_AGREE = 'I understand that this swap moves real funds and that the payout to a '
  + 'shielded address is untested.';
export const SWAP_EXPIRED = 'The deposit address is no longer active. Do not send SOL to it.';
// The texts of the live swap from ZEC to SOL.
export const ZEC_SWAP_PRIVACY = 'To open the swap, Zigs sends the amount, the Solana address of '
  + 'this wallet and its transparent refund address to NEAR Intents through the Zigs server. The '
  + 'payment leaves the shielded pool: the chain shows the deposit address and the amount to '
  + 'everyone, and NEAR Intents links the deposit to the two addresses of the wallet.';
export const ZEC_REFUND = 'Any ZEC refund goes to this wallet’s public transparent refund address. '
  + 'Keep that address and the quote ID so you can check a refund. No real swap has tested a refund to this address.';
export const ZEC_AGREE = 'I understand that this swap moves real funds, that its payment is '
  + 'public, and that a refund goes to a public transparent address of this wallet.';
const ZEC_EXPIRED = 'The deposit address is no longer active. Do not propose or send a payment '
  + 'to it.';
// The texts of the live swap from SOL that the plain Solana wallet of the group pays.
export const SOL_GROUP_PRIVACY = 'To open the swap, Zigs sends the amount, the ZEC address of the '
  + 'wallet and the Solana address of this wallet to NEAR Intents through the Zigs server. NEAR '
  + 'Intents links both addresses to the deposit. The send of this wallet, its amount and its time '
  + 'are public on Solana.';
export const SOL_GROUP_REFUND = 'A refund goes to the Solana address of this wallet, less the '
  + 'refund fee of NEAR Intents. No real swap has tested a refund to this address.';
export const SOL_GROUP_AGREE = 'I understand that this swap moves real funds, that the payout to a '
  + 'shielded address is untested, and that the send needs the approvals of this wallet before the '
  + 'deadline.';
const SOL_PROPOSE = 'The send needs the approvals of this wallet. Each device asks NEAR Intents '
  + 'for this swap before it approves, and approves only a swap that pays this wallet. No device '
  + 'approves or sends it in the last 30 minutes before the deadline. A send after the deadline '
  + 'is refunded, less a fee, or can be lost.';
// No device approves or sends the deposit of the group in this time before the deadline
// (SWAP_MARGIN_MS of web/sol/plain/sessions.js), so the page proposes none either.
export const GROUP_MARGIN_MS = 30 * 60_000;
const ZEC_PROPOSE = 'The payment needs the approvals of this wallet. Each device asks NEAR '
  + 'Intents for this swap before it approves, and approves only a swap that pays this wallet. '
  + 'Keep the note of the payment as it is: it marks the payment as this swap. No device sends '
  + 'it in the last 30 minutes before the deadline.';
const SWAP_KEEP = 'This swap continues independently of this page.';
// The words of the deposit screen of each origin.
const DEPOSIT_TEXT = Object.freeze({
  sol: { title: 'Live swap: SOL to ZEC', head: 'Untested payout', warn: UNTESTED,
    pay: 'Send exactly', unit: 'lamports', expired: SWAP_EXPIRED,
    txs: ['Solana transaction', 'Zcash transaction'] },
  zec: { title: 'Live swap: ZEC to SOL', head: 'Public payment', warn: ZEC_PROPOSE,
    pay: 'Pay exactly', unit: 'zatoshi', expired: ZEC_EXPIRED,
    txs: ['Zcash transaction', 'Solana transaction'] },
  group: { title: 'Live swap: SOL to ZEC', head: 'Send of this wallet', warn: SOL_PROPOSE,
    pay: 'Pay exactly', unit: 'lamports', expired: ZEC_EXPIRED,
    txs: ['Solana transaction', 'Zcash transaction'] },
  usdc: { title: 'Private SOL → public USDC', head: 'Public withdrawal and payout',
    pay: 'Withdraw exactly', unit: 'lamports', expired: ZEC_EXPIRED,
    txs: ['SOL withdrawal', 'USDC payout transaction'] },
});
const NO_PAYOUT = 'Choose a mainnet wallet to receive the ZEC.';
const SWAP_STATES = Object.freeze({
  unknown: 'NEAR Intents does not list this swap yet.',
  PENDING_DEPOSIT: 'Waiting for your deposit.',
  KNOWN_DEPOSIT_TX: 'Deposit seen. Waiting for its confirmation.',
  INCOMPLETE_DEPOSIT: 'NEAR Intents reports an incomplete deposit. Check the deposit and refund status before sending anything else.',
  PROCESSING: 'Swapping.',
  SUCCESS: 'Provider reports payout sent. Waiting for your wallet to detect and confirm the private ZEC.',
  REFUNDED: 'NEAR Intents reports a SOL refund. Check the refund address on Solana.',
  FAILED: 'NEAR Intents reports that the swap failed. Check the existing deposit and contact NEAR Intents support with the quote ID before trying again.',
  other: 'NEAR Intents gives a state that Zigs does not know. Do not send another deposit. Contact '
    + 'NEAR Intents support with the quote ID.',
});
// The end states of a swap from ZEC: the payout is SOL, and a refund is ZEC.
const ZEC_STATES = Object.freeze({
  SUCCESS: 'Provider reports SOL payout sent. Check the transaction and your wallet’s public SOL balance.',
  REFUNDED: 'NEAR Intents reports a ZEC refund. Check the refund address and any transaction reference on Zcash.',
});
const swapState = (live, uncertainProposal = false) => (live.statusError
  ? 'Provider status unavailable. Check the existing deposit before sending anything else.'
  : !live.status ? 'Asking NEAR Intents for the state of the swap…'
  : uncertainProposal && live.status.status === 'PENDING_DEPOSIT' ? 'The provider is still waiting for a deposit.'
  : swapDestination(live) === 'usdc' && live.status.status === 'SUCCESS'
    ? 'Provider reports USDC payout sent. Check the receiving Solana wallet to confirm it.'
  : (live.from === 'zec' && ZEC_STATES[live.status.status]) || SWAP_STATES[live.status.status] || SWAP_STATES.other);
const SWAP_ATTENTION = new Set(['FAILED', 'REFUNDED', 'INCOMPLETE_DEPOSIT', 'other']);
const SAVED_STATUS = new Map([
  ['PENDING_DEPOSIT', 'Provider was waiting for a deposit'],
  ['KNOWN_DEPOSIT_TX', 'Provider detected a deposit · confirmation pending'],
  ['INCOMPLETE_DEPOSIT', 'Provider reported an incomplete deposit'],
  ['PROCESSING', 'Provider was processing the swap'],
  ['SUCCESS', 'Provider payout sent · check wallet receipt'],
  ['REFUNDED', 'Provider reported a refund · check refund address'],
  ['FAILED', 'Provider reported a failed swap · check deposit'],
]);
const savedStatus = status => SAVED_STATUS.get(status) || 'Provider status unavailable';
const estimateTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const estimateExpiry = (until) => el('time', { datetime: new Date(until).toISOString() }, estimateTime.format(until));
const utc = (iso) => iso.slice(0, 10) + ' ' + iso.slice(11, 19) + ' UTC';
const localDate = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short',
  day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
function localTime(value) {
  if (value == null) return 'Time unavailable';
  const instant = new Date(value);
  return Number.isFinite(instant.getTime()) ? localDate.format(instant) : 'Time unavailable';
}
function deadlineText(iso) {
  return localTime(iso) + ' · ' + utc(iso);
}

function selectValue(event) {
  // Selecting the entire block can include a trailing newline in Chromium.
  const value = event.currentTarget.firstChild;
  window.getSelection().setBaseAndExtent(value, 0, value, value.length);
}
function selectAllValue(event) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'a') return;
  event.preventDefault();
  selectValue(event);
}
function transactionRows(ids) {
  if (!ids?.length) return 'Not supplied';
  return ids.map(id => el('bdi', { class: 'swap-deposit-address swap-tx-id', tabindex: '0',
    onfocus: selectValue, onkeydown: selectAllValue }, id));
}
const addressText = (value) => el('span', { class: 'swap-deposit-address' }, value);
const reviewAddress = (value, label) => el('div', { class: 'swap-address-context' },
  el('span', {}, label),
  el('details', { class: 'swap-review-address' },
    el('summary', { 'aria-label': label + ' · Show full address '
      + value.slice(0, 8) + '…' + value.slice(-8) },
      value.slice(0, 8) + '…' + value.slice(-8)),
    addressText(value)));
const token = (asset) => el('img', { class: 'swap-token ' + asset.tone,
  src: asset.icon, alt: '', width: 32, height: 32, 'aria-hidden': 'true' });
const text = (cls, value, tag = 'p') => el(tag, { class: cls }, value);

function matchingAssets(search) {
  const tokens = search.toLowerCase().trim().split(/\s+/);
  const exact = asset => tokens.includes(asset.symbol.toLowerCase());
  return SWAP_ASSETS.filter(asset => {
    const words = [asset.symbol, asset.name, asset.network].join(' ').toLowerCase();
    return tokens.every(token => words.includes(token));
  }).sort((a, b) => Number(exact(b)) - Number(exact(a)));
}

// A single-line decimal editor can scroll its trailing digits out of sight.
// Keep the native caret and expose a wrapping copy only when it cannot fit.
function payField(input) {
  const exact = el('span', { class: 'swap-exact', 'aria-hidden': 'true', hidden: true });
  const field = el('div', { class: 'swap-amount-field' }, input, exact);
  function fit() {
    exact.hidden = !input.clientWidth || input.scrollWidth <= input.clientWidth;
  }
  if (globalThis.ResizeObserver) new globalThis.ResizeObserver(fit).observe(input);
  let previous;
  return { field, update() {
    if (previous === input.value) return;
    previous = input.value;
    input.style.setProperty('--amount-length', String(Math.max(1, previous.length)));
    exact.textContent = previous;
    if (globalThis.requestAnimationFrame) globalThis.requestAnimationFrame(fit);
    else fit();
  } };
}
const copyBtn = (value, label, cls) => {
  const control = nativeCopyBtn(value, label, cls, null, interfaceIcon);
  control.setAttribute('data-interface-control', ''); return control;
};
const button = (label, cls, onclick, attrs = {}) => el('button', {
  type: 'button', class: cls, 'data-interface-control': '', onclick, ...attrs,
}, label);
const detail = (name, value) => el('div', { class: 'swap-detail-row' }, el('dt', {}, name), el('dd', {}, value));
const chevron = () => el('span', { class: 'swap-chevron', 'aria-hidden': 'true' }, interfaceIcon('chevronDown'));
export const ZEC_PRIVACY = 'A swap from ZEC leaves the shielded pool, because NEAR Intents takes '
  + 'ZEC only at a transparent deposit address, which is public. NEAR Intents accepts a shielded '
  + 'address as the recipient of a swap to ZEC, but this Zigs route has not had a funded payout test.';
export const QUOTE_PRIVACY = 'Zigs sends the pair, the amount and the slippage to NEAR Intents '
  + 'through the Zigs server, with sample addresses and no address of yours. NEAR Intents sees '
  + 'the Zigs server, not your IP address.';
const privacy = (zec) => (zec ? ZEC_PRIVACY
  : 'Solana deposits and payouts are public.') + ' ' + QUOTE_PRIVACY;
const ASKING = 'Asking NEAR Intents for a quote…';
const STATUS = { QUOTING: ASKING, INPUT_VALID: ASKING };
const IDLE = 'Enter an amount to get a price estimate.';
const LIVE_QUOTE = 'Mainnet price estimate · execution is quoted separately';
// A quote of the demo provider (the development harness) is no price of the market.
const quoteLabel = (q) => (q.source === 'demo' ? '' : LIVE_QUOTE);
function statusText(s) {
  if (s.quote) return quoteLabel(s.quote);
  return s.error && s.amount ? '' : STATUS[s.phase] ?? IDLE;
}
const money = (q, name, usd) => detail(name + ' (NEAR Intents estimate)', swapUsd(q?.[usd]));
// The rows of a quote: the same in the page, the details dialog and the review.
function planFeeRows(quote, asset, plan) {
  if (!quote || !plan) return [];
  const terms = feeBreakdown({ kind: plan.kind, action: 'swap', amountAtomic: quote.amountIn,
    asset: asset.symbol, decimals: asset.decimals });
  const formatted = (value) => swapDecimal(value, asset) + ' ' + asset.symbol;
  return [detail(plan.label + ' swap fee estimate (' + terms.rate + ' of input)', formatted(terms.zigsFeeAtomic)),
    detail('Input after estimated Zigs fee', formatted(terms.netAfterZigsFeeAtomic))];
}
const quoteRows = (q, from, to, plan, compact = false) => [
  detail('Rate', q ? '1 ' + from.symbol + ' ≈ ' + swapRate(q, from, to) + ' ' + to.symbol : '—'),
  detail(plan ? 'Provider minimum before Zigs fee'
    : isSolUsdc(from.id, to.id) ? 'Estimated minimum' : 'Minimum received',
    q ? swapDecimal(q.minAmountOut, to) + ' ' + to.symbol : '—'),
  ...planFeeRows(q, from, plan),
  ...(compact || !q ? [] : [
    detail('Estimated time', q.timeEstimate == null ? 'Unavailable' : swapTime(q.timeEstimate)),
    ...(q.amountInUsd == null ? [] : [money(q, 'Value you pay', 'amountInUsd')]),
    ...(q.amountOutUsd == null ? [] : [money(q, 'Value you receive', 'amountOutUsd')]),
    detail('Provider fees', 'No separate breakdown in this estimate'),
    detail('Network fees', isSolUsdc(from.id, to.id) ? 'Wallet network fees are not estimated here'
      : 'Checked when preparing the deposit payment'),
  ])];
// The quote block of the details dialog. update() draws it again, so it never shows an old quote.
const quoteBlock = (s, plan) => [text('swap-caption', statusText(s)),
  el('dl', { class: 'swap-quote-details' },
    ...quoteRows(s.quote, swapAsset(s.from), swapAsset(s.to), plan),
    ...(s.estimateValidUntil === null ? [] : [detail('Refresh estimate by', estimateExpiry(s.estimateValidUntil))]))];

// The deposit of the group: the open wallet (`source`) is the one that the swap refunds to and
// pays, no send was proposed from this screen, and 30 minutes are left at `now`.
const sameGroup = (source, w) => source.solGroup?.refundTo === w.refundTo
  && (w.to === 'usdc' ? source.usdcLive === true && source.solGroup?.mode === 'private'
    : source.payout?.address === w.recipient);
function groupPay(source, live, now) {
  const p = live.proposal ?? {};
  const left = Date.parse(live.swap.deadline) - now;
  return !!source.live && (!live.restored || live.verified)
    && !!source.solGroup?.pay && sameGroup(source, live.swap) && !p.id && !p.busy && !p.attempted
    && (swapDestination(live) !== 'usdc'
      || live.walletId === source.id && live.saved && typeof source.journal?.claimWithdrawal === 'function'
        && live.status?.status === 'PENDING_DEPOSIT')
    && (!source.solGroup.mode || !live.funding || source.solGroup.mode === live.funding)
    && !live.storageError
    && !swapPrivacyProblem(live)
    && left >= GROUP_MARGIN_MS;
}
// The words of the send `id` in the list of sends of the plain wallet.
function sendWords(group, id) {
  const row = group?.proposal?.(id);
  if (!row) return 'Open the wallet that pays this swap to see its send.';
  return row.error ? row.word + '. ' + row.error : row.word;
}
// The state of the send of the group that pays the deposit of `live`.
function proposalState(group, live) {
  const p = live.proposal;
  if (!live.group || !p) return null;
  return swapProposalNotice(p) ?? { kind: 'record', message: 'Send of this wallet: ' + sendWords(group, p.id) };
}

function proposalUncertainty(proposal, status) {
  const notice = swapProposalNotice(proposal);
  return notice?.kind === 'uncertain' && (!status || ['unknown', 'PENDING_DEPOSIT'].includes(status))
    ? notice.message : '';
}

/** The provider and clock arguments are for the isolated development harness and the tests. */
export function createSwap(context = {}, provider = new NearIntentsSwapProvider(), clock) {
  let source = context, modal = null, observer = null, trigger = null, detailBlock = null;
  const routeView = 'basic';
  let pickerSide = null, searchText = '';
  let liveReview = null, shown = null, depositCopy = null, depositState = null, depositClose = null;
  let depositProposalNotice, depositNodes = null, depositZecOpenAction = null;
  let depositTerms = [], depositWarning, depositFootnote;
  let records = [], historyWallet = null, historyError = '', historyLoading = false, historySeq = 0;
  // Connected wallet contexts always fund their own swaps. Legacy standalone receipts remain trackable.
  let solPayer = source.solGroup ? 'group' : 'outside';
  let recoveryError = '', savedRecovery = '', recoverySaved = false, recoveryScope = source.id;
  let recoveryBlocked = false;
  let historyActions = [];
  const model = new SwapModel(provider, update, clock);
  if (source.preferredFrom === 'sol') Object.assign(model.value, { from: SOL_ID, to: ZEC_ID });
  const journal = source.journal;
  model.journal = journal ? { save: async (record) => {
    const seq = historySeq;
    const next = await journal.save(record);
    if (source.id === record.walletId && historySeq === seq) { records = next; drawHistory(); }
  } } : null;
  const privateUsdcPair = (from = model.value.from, to = model.value.to) =>
    source.network === 'mainnet' && source.solGroup?.mode === 'private' && isSolUsdc(from, to);
  const liveUsdc = (from, to) => privateUsdcPair(from, to) && source.live && source.usdcLive === true
    && !source.feePlan && !source.planQuote && typeof journal?.claimWithdrawal === 'function';
  const canReviewUsdcEstimate = () => privateUsdcPair() && !liveUsdc();
  const executionProblem = () => {
    const { from, to } = model.value;
    if (from === to) return 'Choose two different assets to swap.';
    if (liveUsdc()) return '';
    if (canReviewUsdcEstimate()) return USDC_ESTIMATE_ONLY;
    if (!swapExecutablePair(from, to)) return 'USDC swaps are currently available for estimates only.';
    if (source.network !== 'mainnet') return 'Open a mainnet wallet to swap.';
    if (!source.live) return 'Swap execution is unavailable on this server.';
    return '';
  };
  const liveRoute = () => model.value.execution === (liveUsdc() ? 'public' : 'basic') && !executionProblem();
  const fromZec = () => model.value.from === ZEC_ID;
  // The payout of the live route: from SOL, the ZEC address of the wallet; from ZEC, its plain
  // Solana address.
  const routePayout = () => (fromZec() ? { address: source.zec?.recipient,
    reason: source.zec?.reason ?? 'Choose a mainnet wallet to swap its ZEC.' }
    : source.payout ?? {});
  const root = el('div', { class: 'page swap-page', id: 'panel-swap',
    'data-key': 'panel-swap', tabindex: '-1', role: 'region',
    'aria-labelledby': 'swap-page-title' });
  const historyBlock = el('details', { class: 'workflow-details', 'data-swap-history': '', hidden: true });
  const legacyReturn = button('Return to open swap', 'swap-secondary', () => deposit.focus());
  const pay = el('input', { id: 'swap-amount', class: 'swap-amount', type: 'text',
    inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', placeholder: '0.00',
    'aria-label': 'Amount you pay',
    oninput: (ev) => { model.type(ev.target.value); } });
  const payPrivacy = el('span', { class: 'swap-asset-privacy' });
  const receivePrivacy = el('span', { class: 'swap-asset-privacy' });
  const receive = el('output', { class: 'swap-amount swap-output', for: 'swap-amount',
    'aria-label': 'Amount you receive', tabindex: '0',
    onkeydown: selectAllValue }, '—');
  const paidAmount = payField(pay);
  const fromButton = button('', 'swap-asset-button', (ev) => openPicker('from', ev.currentTarget),
    { 'aria-label': 'Choose asset to pay', 'aria-haspopup': 'dialog', 'data-key': 'swap-from' });
  const toButton = button('', 'swap-asset-button', (ev) => openPicker('to', ev.currentTarget),
    { 'aria-label': 'Choose asset to receive', 'aria-haspopup': 'dialog', 'data-key': 'swap-to' });
  const fromNetwork = el('div', { class: 'swap-network' });
  const error = text('swap-error', ''); error.id = 'swap-error'; error.setAttribute('role', 'status');
  const quoteLine = text('swap-quote-status', statusText({}));
  quoteLine.setAttribute('role', 'status');
  const quoteDetails = el('dl', { class: 'swap-quote-details' });
  const quoteExpiry = el('p', { class: 'swap-quote-expiry', hidden: true });
  const payBalance = text('swap-balance', '');
  const reviewLabel = text('swap-action-label', 'Review swap', 'span');
  const review = button([interfaceIcon('swap'), reviewLabel],
    'swap-primary swap-initiate', (ev) => {
      const estimate = canReviewUsdcEstimate();
      if ((!estimate && !liveRoute()) || recoveryBlocked || !model.review()) return;
      openModal(estimate ? 'Review estimate' : 'Review swap', ev.currentTarget);
      modal.dataset.swapReview = 'true';
      if (privateUsdcPair()) drawUsdcReview(!estimate);
      else drawLiveReview();
    }, { disabled: true, 'data-key': 'swap-review', 'data-button-featured': '', 'aria-haspopup': 'dialog' });
  const privacyExplainer = createSwapPrivacyExplainer();
  const privacySupport = el('section', {
    class: 'swap-support', 'aria-label': 'Swap privacy explainer', hidden: true,
  }, privacyExplainer.element);
  // One plain sentence above the action; clicking expands the full route-privacy explainer.
  const privacyLink = button('What stays private?', 'swap-public-link', () => {
    const open = privacySupport.hidden;
    privacySupport.hidden = !open;
    privacyLink.setAttribute('aria-expanded', String(open));
    if (!open) return;
    const title = privacyExplainer.element.querySelector('#swap-privacy-title');
    if (!title) return;
    title.setAttribute('tabindex', '-1');
    title.scrollIntoView({ block: 'nearest' });
    title.focus({ preventScroll: true });
  }, { 'data-key': 'swap-what-stays-private', 'aria-expanded': 'false' });
  const publicNotice = el('span', {}, 'This swap is public once it leaves your wallet. ');
  const publicLine = el('p', { class: 'swap-public-line' }, publicNotice, privacyLink);
  const fundingNote = text('swap-caption swap-funding-note', '');
  const max = button('Max', 'swap-max', () => {
    const amount = source.solGroup?.balanceAtomic;
    if (solPayer === 'group' && /^\d+$/.test(amount || '')) void model.update({ amount: swapDecimal(amount, swapAsset(SOL_ID)) });
  }, { disabled: true, 'aria-label': 'Use available private SOL balance' });
  const nearCredit = nearSwapCredit();
  const networkTag = swapTag();
  const walletProvider = el('div', { class: 'swap-wallet-provider', hidden: true });
  const walletProviderNote = text('swap-caption', '');
  walletProvider.append(walletProviderNote, heliusSwapCredit());
  const executionHelp = el('div', { class: 'swap-execution-notice', role: 'status',
    id: 'swap-execution-help' });
  const executionMessage = el('span', {});
  executionHelp.append(interfaceIcon('info'), executionMessage);
  const executionChoices = [
    ['basic', 'Confidential NEAR Intents', 'Confidential routing', 'security'],
  ].map(([value, label, caption, art]) => el('label', {
    class: 'swap-execution-option', 'data-mode': value, 'data-interface-control': '', 'data-button-surface': '' },
    el('input', { type: 'radio', name: 'swap-execution', value, checked: true,
      'aria-label': label, 'aria-describedby': 'swap-route-' + value }),
    el('span', { class: 'swap-execution-art', 'aria-hidden': 'true' }, sculptedIcon(art)),
    el('span', { class: 'swap-execution-copy' }, text('', label, 'strong'),
      el('span', { class: 'swap-caption', id: 'swap-route-' + value }, caption)),
    el('span', { class: 'swap-execution-indicator', 'aria-hidden': 'true' }, interfaceIcon('check'))));
  const executionBox = el('fieldset', { class: 'swap-execution' }, el('legend', {}, 'Swap route'),
    el('div', { class: 'swap-execution-options' }, executionChoices));
  const deposit = el('section', { class: 'swap-deposit', id: 'swap-deposit', tabindex: '-1',
    'aria-labelledby': 'swap-deposit-title', 'data-key': 'swap-deposit', hidden: true });
  const history = el('section', { class: 'swap-history', 'aria-label': 'Saved swaps', hidden: true });
  const settings = el('details', { class: 'swap-settings' });
  const settingValue = el('span', {}, '0.5%');
  const SLIPPAGE_PRESETS = [10, 50, 100];
  const presets = SLIPPAGE_PRESETS.map((bps) => button(bps / 100 + '%', 'swap-preset', () => {
    void model.update({ slippageBps: bps });
  }, { 'aria-pressed': bps === 50 ? 'true' : 'false' }));
  const slippageSlider = globalThis.zigsGlass?.slider?.(
    { 'aria-label': 'Maximum slippage percentage' },
    { value: 0.5, min: 0.1, max: 3, step: 0.1, onChange: (pct) => {
      void model.update({ slippageBps: Math.round(pct * 100) });
    } },
  ) || null;
  const settingsPanel = el('div', { class: 'swap-settings-panel' }, text('', 'Maximum slippage', 'strong'),
    text('swap-caption', 'Sets the minimum quoted amount you receive.'),
    slippageSlider ? el('div', { class: 'swap-slippage-slider' }, slippageSlider) : null,
    el('div', { class: 'swap-presets' }, presets));
  settings.append(el('summary', { 'data-interface-control': '' }, interfaceIcon('sliders'), 'Slippage', settingValue),
    settingsPanel);
  presentUtilityDetails(settings, settingsPanel);
  const sourceLine = text('swap-source-context', '');
  const networkLine = text('', '');
  const flipBtn = button(interfaceIcon('swap'), 'swap-flip-btn', () => {
    const { from, to } = model.value;
    if (from && to && from !== to) {
      flipBtn.toggleAttribute('data-flipped');
      void model.reverse();
    }
  }, { 'aria-label': 'Swap pay and receive assets', title: 'Flip direction' });
  const rateLine = el('div', { class: 'swap-rate-bar', hidden: true });
  const composer = el('section', { class: 'swap-composer', 'aria-label': 'Swap composer' },
      el('div', { class: 'swap-amounts' },
        el('div', { class: 'swap-pane' },
          el('div', { class: 'swap-pane-label' }, el('label', { for: 'swap-amount' }, 'You pay'), payPrivacy),
          el('div', { class: 'swap-amount-row' }, paidAmount.field, fromButton),
          el('div', { class: 'swap-network-row' },
            el('div', { class: 'swap-source-facts' }, payBalance, fromNetwork), max),
          fundingNote),
        el('div', { class: 'swap-flip-row' }, flipBtn),
        el('div', { class: 'swap-pane swap-receive' },
          el('div', { class: 'swap-pane-label' }, el('span', {}, 'You receive · estimate'), receivePrivacy),
          el('div', { class: 'swap-amount-row' },
            el('div', { class: 'swap-amount-field' }, receive), toButton))),
      el('div', { class: 'swap-quote' }, rateLine, quoteLine, quoteDetails, quoteExpiry,
        el('div', { class: 'swap-provider-foot' }, nearCredit)), error,
      el('div', { class: 'swap-composer-tools' },
          button(['Quote details', el('span', { 'aria-hidden': 'true' }, interfaceIcon('info'))], 'swap-details-open',
            (ev) => { openModal('Swap details', ev.currentTarget); drawDetails(); },
            { 'aria-haspopup': 'dialog', 'data-key': 'swap-details' }), settings),
      el('div', { class: 'swap-composer-footer' }, publicLine, review));
  root.append(el('header', { class: 'swap-heading' },
    el('div', { class: 'swap-titleline' }, el('h1', { id: 'swap-page-title' }, 'Swap'), networkTag)),
  el('div', { class: 'swap-panel', id: 'swap-panel-private' },
    deposit, executionHelp, executionBox,
    el('div', { class: 'swap-grid' }, composer, privacySupport)),
  history);
  root.append(historyBlock);
  restoreRecovery();
  drawLegacyHistory();
  update();
  void loadHistory();

  function drawLegacyHistory() {
    historyActions = [];
    if (!source.recovery?.history) { historyBlock.hidden = true; return; }
    try {
      const records = source.recovery.history();
      historyBlock.hidden = !records.length;
      historyBlock.replaceChildren(el('summary', {}, 'Saved swap records · ' + records.length),
        legacyReturn,
        text('swap-caption', 'Historical provider reports, not proof of receipt. Records stay encrypted in this browser after Done, including failed swaps.'),
        ...records.map((record) => {
          const live = { swap: record.swap, from: record.from, group: record.group,
            wallet: record.wallet, savedProgress: record.progress,
            proposal: record.proposalId ? { id: record.proposalId }
              : record.proposalPending ? { busy: true, recovering: true } : undefined };
          const uncertainty = proposalUncertainty(live.proposal, record.progress?.status);
          const track = button('Check current status', 'swap-secondary', () => {
            if (model.value.live) return;
            if (model.restoreSwap(record)) deposit.focus();
          }, { disabled: !!model.value.live });
          historyActions.push(track);
          return el('details', { class: 'workflow-details' },
            el('summary', {}, record.from.toUpperCase() + ' → ' + swapDestination(record).toUpperCase()
              + ' · ' + localTime(record.swap.deadline) + ' · ' + savedStatus(record.progress?.status)),
            ...(uncertainty ? [text('swap-error', uncertainty)] : []),
            el('dl', { class: 'swap-review-details' },
              detail('Quote ID', record.swap.correlationId || 'Not supplied'),
              detail('Deposit cutoff', deadlineText(record.swap.deadline)),
              detail('Source transactions', transactionRows(record.progress?.originTxs)),
              detail('Destination transactions', transactionRows(record.progress?.destinationTxs))),
            copyBtn(() => swapRecoveryText(live), 'Copy recovery record', 'swap-secondary'), track);
        }));
    } catch (error) {
      historyBlock.hidden = false;
      historyBlock.replaceChildren(el('summary', {}, 'Swap history needs attention'),
        legacyReturn,
        text('swap-error', 'The saved history could not be read. Its encrypted copy was kept. Keep the current record open and check browser storage.'));
    }
  }

  function restoreRecovery() {
    if (!source.recovery) return;
    try {
      const record = source.recovery.load();
      if (record) { savedRecovery = JSON.stringify(record); recoverySaved = true; model.restoreSwap(record); }
    } catch { recoveryBlocked = true; recoveryError = 'The saved swap cannot be read. Its encrypted copy has been kept. Check browser storage before starting another swap.'; }
  }
  function persistRecovery(live) {
    if (!live?.swap || !source.recovery || recoveryBlocked
      || (journal && !live.restored)) return;
    try {
      const record = swapRecoveryRecord(live), stamp = JSON.stringify(record);
      if (stamp !== savedRecovery) source.recovery.save(record);
      savedRecovery = stamp; recoverySaved = true; recoveryError = '';
    } catch { recoverySaved = false; recoveryError = 'Swap recovery could not be saved. Keep this page open and keep the quote details.'; }
  }
  function update() {
    const s = model.value, from = swapAsset(s.from), to = swapAsset(s.to);
    solPayer = source.solGroup ? 'group' : 'outside';
    root.dataset.swapPhase = s.phase;
    root.dataset.route = routeView;
    composer.inert = false;
    const problem = executionProblem();
    networkTag.hidden = !liveRoute();
    composer.dataset.inactive = String(!!problem);
    executionMessage.textContent = problem;
    executionHelp.hidden = !problem;
    const publicRoute = s.execution === 'public';
    const routeName = publicRoute ? 'Public NEAR Intents' : 'Confidential NEAR Intents';
    const routeControl = executionChoices[0].querySelector('input');
    routeControl.value = s.execution;
    routeControl.setAttribute('aria-label', routeName);
    executionChoices[0].querySelector('strong').textContent = routeName;
    root.querySelector('#swap-route-basic').textContent = publicRoute
      ? 'Public routing' : 'Confidential routing';
    drawPair(from, to);
    if (pay.value !== s.amount) pay.value = s.amount;
    const invalidAmount = !recoveryBlocked && !!s.error && from !== to
      && (s.errorCode === 'too-low' || !!swapInputError(s, provider.fixture));
    pay.setAttribute('aria-invalid', String(invalidAmount));
    pay.setAttribute('aria-describedby', invalidAmount ? 'swap-error' : '');
    const quote = s.quote;
    const estimateText = quote ? swapDecimal(quote.amountOut, to) : '—';
    if (receive.value !== estimateText) {
      receive.value = estimateText;
      receive.style.setProperty('--amount-length', String(estimateText.length));
    }
    paidAmount.update();
    receive.setAttribute('aria-description', 'Estimate in ' + to.symbol + ' on ' + to.network);
    error.textContent = recoveryBlocked ? recoveryError : s.error;
    error.hidden = !error.textContent;
    const ready = !!s.quote && ['QUOTE_READY', 'REVIEW_CANCELLED'].includes(s.phase);
    if (s.phase === 'REVIEW_CANCELLED') model.resume();
    const estimate = canReviewUsdcEstimate();
    const actionLabel = estimate ? 'Review estimate' : 'Review swap';
    if (reviewLabel.textContent !== actionLabel) reviewLabel.textContent = actionLabel;
    review.disabled = !ready || (!estimate && !liveRoute()) || recoveryBlocked || !!s.live;
    publicNotice.hidden = privateUsdcPair();
    const rateText = quote ? swapRate(quote, from, to) : '';
    rateLine.hidden = !rateText;
    if (rateLine.hidden) rateLine.replaceChildren();
    else {
      const nextRate = rateText.replace('=', '≈');
      const changed = rateLine.dataset.prevRate && rateLine.dataset.prevRate !== nextRate;
      rateLine.dataset.prevRate = nextRate;
      rateLine.replaceChildren(
        el('span', { class: 'swap-rate-text' + (changed ? ' rate-flash' : '') }, nextRate),
        el('span', { class: 'swap-refresh-ring', 'aria-hidden': 'true', title: 'Quote expiry' }));
    }
    const reverseLabel = 'Pay ' + to.symbol + ' and receive ' + from.symbol;
    flipBtn.title = reverseLabel;
    flipBtn.setAttribute('aria-label', 'Swap pay and receive assets · ' + reverseLabel);
    const message = quote ? 'Estimated rate · ' + rateText : statusText(s);
    if (quoteLine.textContent !== message) quoteLine.textContent = message;
    quoteLine.className = quote ? 'sr-only' : 'swap-quote-status';
    quoteLine.hidden = !quoteLine.textContent;
    quoteDetails.replaceChildren(...quoteRows(quote, from, to, source.feePlan, true));
    quoteExpiry.hidden = s.estimateValidUntil === null;
    if (quoteExpiry.hidden) quoteExpiry.replaceChildren();
    else quoteExpiry.replaceChildren(el('span', {}, 'Updated '),
      estimateExpiry(s.estimateValidUntil - SWAP_QUOTE_TTL_MS),
      el('span', {}, ' · Refresh estimate by '), estimateExpiry(s.estimateValidUntil));
    detailBlock?.replaceChildren(...quoteBlock(s, source.feePlan));
    settingValue.textContent = s.slippageBps / 100 + '%';
    slippageSlider?.setValue?.(s.slippageBps / 100);
    presets.forEach((b, i) => b.setAttribute('aria-pressed', String(SLIPPAGE_PRESETS[i] === s.slippageBps)));
    privacyExplainer.update({ from: from.key, to: to.key,
      execution: s.execution, estimateOnly: estimate,
      privateSource: s.from === SOL_ID && source.solGroup?.mode === 'private'
        && solPayer === 'group' });
    drawFunding(s);
    drawDeposit(s);
    historyActions.forEach((b) => { b.disabled = !!s.live; });
    legacyReturn.hidden = !s.live?.swap;
    liveReview?.update(s);
    drawContext();
    drawRetry(s);
    syncModal(s);
    drawHistory();
  }
  function drawFunding(s) {
    const balance = source.solGroup?.balanceAtomic;
    const hasBalance = solPayer === 'group' && /^\d+$/.test(balance || '');
    const privateSource = source.solGroup?.mode === 'private';
    max.setAttribute('aria-label', privateSource ? 'Use available private SOL balance' : 'Use public SOL balance');
    max.hidden = !hasBalance || s.from !== SOL_ID;
    max.disabled = !hasBalance || !!s.live;
    payBalance.hidden = !hasBalance || s.from !== SOL_ID;
    payBalance.textContent = payBalance.hidden ? '' : (privateSource ? 'Available · ' : 'Balance · ')
      + swapDecimal(balance, swapAsset(SOL_ID)) + ' SOL · '
      + (privateSource ? 'Private' : 'Public') + ' Solana';
    const payout = routePayout();
    const why = !liveRoute() ? '' : !liveUsdc() && !payout.address ? payoutText(payout)
      : !fromZec() && solPayer === 'group'
        ? source.solGroup?.reason || (s.quote && source.solGroup?.ready?.(s.quote.amountIn)) || '' : '';
    fundingNote.textContent = why || '';
    fundingNote.hidden = !why;
  }
  async function loadHistory() {
    if (!journal || !source.id) {
      records = []; historyWallet = null; historyError = ''; historyLoading = false;
      drawHistory();
      return;
    }
    if (historyWallet === source.id) return;
    const gid = source.id, seq = ++historySeq;
    historyWallet = gid; historyLoading = true; records = []; historyError = ''; drawHistory();
    try {
      const got = await journal.load(gid);
      if (source.id !== gid || historySeq !== seq) return;
      records = got;
      const active = got.find((r) => !r.hidden);
      if (active && !model.value.live) model.restoreSwap(active);
    } catch {
      if (source.id === gid && historySeq === seq) {
        historyError = 'Saved swaps could not be read. The stored copy was kept. '
          + 'Unlock the wallet and reopen Swap to retry.';
      }
    } finally {
      if (source.id === gid && historySeq === seq) { historyLoading = false; drawHistory(); }
    }
  }
  function drawHistory() {
    if (!history) return;
    history.hidden = !journal || (!records.length && !historyError && !historyLoading);
    const active = model.value.live;
    history.replaceChildren(el('h2', {}, 'Saved swaps'),
      ...(active?.swap ? [button('Return to open swap', 'swap-secondary', () => deposit.focus()),
        text('swap-caption', 'Open here · ' + active.from.toUpperCase() + ' to '
          + swapDestination(active).toUpperCase() + ' · Quote ID · '
          + (active.swap.correlationId || 'Unavailable')),
        text('swap-caption', 'One swap can be open at a time. Check the current receipt '
          + 'before closing tracking to review another swap.')] : []),
      ...(historyLoading ? [text('swap-caption', 'Loading encrypted receipts…')] : []),
      ...(historyError ? [el('p', { class: 'swap-error', role: 'alert' }, historyError), button('Retry reading saved swaps', 'swap-secondary',
        () => { historyWallet = null; void loadHistory(); })] : []),
      ...records.map((r) => {
        const uncertainty = proposalUncertainty(r.proposal, r.status?.status);
        return el('div', { class: 'swap-history-row' },
          el('div', {}, text('', r.from.toUpperCase() + ' → ' + swapDestination(r).toUpperCase(), 'strong'),
            text('swap-caption', localTime(r.createdAt) + ' · ' + historyState(r)),
            text('swap-caption', 'Quote ID · ' + (r.swap.correlationId || 'Unavailable')),
            ...(uncertainty ? [text('swap-error', uncertainty)] : [])),
          active?.swap?.depositAddress === r.swap.depositAddress
            ? text('swap-caption', 'Tracking open')
            : button('Resume tracking', 'swap-secondary', () => {
              if (!model.value.live && model.restoreSwap(r)) deposit.focus();
            }, { disabled: !!active, 'aria-label': 'Resume tracking · ' + r.from.toUpperCase()
              + ' to ' + swapDestination(r).toUpperCase() + ' from ' + localTime(r.createdAt) }));
      }),
      text('swap-caption', 'Receipts are encrypted in this browser. Other devices keep their own swap history. Hiding tracking does not cancel a swap.'));
  }
  function drawPair(from, to) {
    fromButton.replaceChildren(token(from), el('span', {}, from.symbol), chevron());
    toButton.replaceChildren(token(to), el('span', {}, to.symbol), chevron());
    const privateSol = from.id === SOL_ID && source.solGroup?.mode === 'private' && solPayer === 'group';
    const confidentialFrom = from.key === 'zec' || privateSol;
    const confidentialTo = to.key === 'zec';
    payPrivacy.replaceChildren(interfaceIcon(confidentialFrom ? 'lock' : 'unshield'),
      el('span', {}, from.key === 'zec' ? 'Private ZEC' : (confidentialFrom ? 'Private ' : 'Public ') + from.symbol));
    receivePrivacy.replaceChildren(interfaceIcon(confidentialTo ? 'lock' : 'unshield'),
      el('span', {}, (confidentialTo ? 'Private ' : 'Public ') + to.symbol));
    const privateWallet = from.id === SOL_ID && source.solGroup?.mode === 'private';
    walletProvider.hidden = !privateWallet;
    walletProviderNote.hidden = privateSol;
    walletProviderNote.textContent = source.solGroup?.refundTo
      ? 'Private SOL wallet option' : 'Private SOL wallet · setup required';
    fromNetwork.replaceChildren(...(privateSol ? [] : [
      el('span', { class: 'swap-network-label' }, from.key === 'zec'
        ? 'Private Zcash balance' : 'Public ' + from.network + ' balance')]), walletProvider);
  }
  function historyState(record) {
    const receipt = swapDestination(record) === 'zec'
      && source.receipt?.(record.swap, record.status?.destinationTxs);
    if (receipt?.confirmed && receipt.meetsMinimum) return 'Private ZEC confirmed in wallet';
    return savedStatus(record.status?.status);
  }
  function drawContext() {
    sourceLine.textContent = 'Source wallet: ' + (source.name || 'no wallet selected') + '. '
      + (source.threshold || 'Approval requirements will be shown with a selected wallet.');
    networkLine.textContent = (source.networks || 'Zcash Testnet · Solana Devnet')
      + '. Estimates use mainnet prices.';
  }
  function drawRetry(s) {
    root.querySelectorAll('.swap-retry').forEach((n) => n.remove());
    const retry = s.error && s.amount && !swapInputError(s, provider.fixture)
      && ['QUOTE_ERROR', 'QUOTE_STALE'].includes(s.phase);
    if (retry) error.append(' ', button('Refresh quote', 'swap-retry', () => { void model.update(); }));
  }
  // Close the review when its estimate becomes stale.
  function syncModal(s) {
    const keeps = ['REVIEW_OPEN', 'REVIEW_CANCELLED'];
    if (modal && !pickerSide && modal.dataset.swapDetails !== 'true' && !keeps.includes(s.phase)) {
      closeModal(false);
    }
  }

  function closeModal(cancel = true) {
    if (!modal) return;
    observer?.disconnect(); observer = null;
    const old = modal, opener = trigger;
    modal = null; trigger = null; pickerSide = null; detailBlock = null; liveReview = null;
    old?.close(); old?.remove();
    if (cancel) { model.cancelReview(); model.resume(); }
    if (opener?.isConnected) {
      if (opener.disabled) pay.focus({ preventScroll: true });
      else opener.focus({ preventScroll: true });
    }
  }
  function openModal(title, opener) {
    privacyExplainer.pause();
    if (modal) closeModal(false);
    trigger = opener; modal = el('dialog', { class: 'swap-modal', 'aria-labelledby': 'swap-modal-title' });
    modal.addEventListener('cancel', (ev) => { ev.preventDefault(); closeModal(); });
    // The native dialog owns Escape; do not let the wallet's unrelated layer handler consume it.
    modal.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeModal(); }
      if (ev.key === 'Tab') {
        const stops = [...modal.querySelectorAll('button,input,select,textarea,summary,[tabindex="0"]')]
          .filter((n) => !n.disabled && n.getClientRects().length && n.checkVisibility());
        const at = stops.indexOf(document.activeElement), last = stops.length - 1;
        // Some WebKit configurations skip buttons during native Tab traversal. Own each step.
        ev.preventDefault(); ev.stopPropagation();
        const next = at < 0 ? (ev.shiftKey ? last : 0)
          : (at + (ev.shiftKey ? -1 : 1) + stops.length) % stops.length;
        stops[next]?.focus();
      }
    });
    modal.addEventListener('click', (ev) => { if (ev.target === modal) {
      const r = modal.getBoundingClientRect();
      if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) closeModal();
    } });
    modal.append(el('div', { class: 'swap-modal-heading' },
      el('div', {}, ...(liveRoute() ? [swapTag()] : []),
        el('h2', { id: 'swap-modal-title', tabindex: '-1' }, title)),
      button(interfaceIcon('close'), 'swap-close', () => closeModal(), { 'aria-label': 'Close dialog' })),
    el('div', { class: 'swap-modal-content' }));
    document.body.append(modal); modal.showModal();
    modal.querySelector('h2').focus();
    observer = new window.MutationObserver(() => { if (!root.isConnected) closeModal(); });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  function openPicker(side, opener) {
    openModal(side === 'from' ? 'Choose asset to pay' : 'Choose asset to receive', opener);
    pickerSide = side; searchText = '';
    const search = el('input', { class: 'swap-search', type: 'search', placeholder: 'Search asset or network',
      'aria-label': 'Search assets', oninput: (ev) => { searchText = ev.target.value; drawAssets(); } });
    const reset = button('Clear search', 'swap-secondary', () => {
      searchText = search.value = '';
      drawAssets();
      search.focus();
    });
    modal.querySelector('.swap-modal-content').append(search,
      el('div', { class: 'swap-asset-list' }),
      el('div', { class: 'swap-picker-empty' }, el('p', { role: 'status' }), reset));
    drawAssets(); search.focus();
  }
  function drawAssets() {
    const matches = matchingAssets(searchText);
    const empty = modal.querySelector('.swap-picker-empty');
    empty.hidden = matches.length > 0;
    const status = empty.querySelector('p');
    const message = matches.length ? '' : 'No assets match your search.';
    if (status.textContent !== message) status.textContent = message;
    const { from, to } = model.value;
    const opposite = pickerSide === 'from' ? to : from;
    const switchLabel = 'Switch to ' + swapAsset(to).symbol + ' → ' + swapAsset(from).symbol;
    modal.querySelector('.swap-asset-list').replaceChildren(...matches.map((asset) => {
      const switches = from !== to && asset.id === opposite;
      const label = asset.symbol + ' on ' + asset.network;
      const estimateOnly = asset.key === 'usdc' && (pickerSide !== 'to' || !liveUsdc(from, asset.id));
      const caption = switches ? switchLabel : asset.name + (estimateOnly ? ' · Estimates only' : '');
      return button([
        token(asset), el('span', {}, text('', asset.symbol + ' · ' + asset.network, 'strong'),
          text('swap-caption', caption, 'span')),
        el('span', { class: 'swap-choice-mark', 'aria-hidden': 'true' },
          interfaceIcon(switches ? 'swap' : asset.id === model.value[pickerSide] ? 'check' : 'chevronRight')),
      ], 'swap-asset-choice', () => {
        const side = pickerSide;
        closeModal(false);
        if (switches) void model.reverse();
        else void model.update({ [side]: asset.id });
      }, {
        'aria-label': switches ? label + ' · ' + switchLabel : label,
        'aria-pressed': String(asset.id === model.value[pickerSide]),
        'aria-description': estimateOnly ? 'Estimates only' : null,
      });
    }));
  }
  function drawDetails() {
    modal.dataset.swapDetails = 'true';
    const s = model.value, from = swapAsset(s.from), to = swapAsset(s.to);
    detailBlock = el('div', {}, quoteBlock(s, source.feePlan));
    const live = liveRoute();
    const zec = from.symbol === 'ZEC' || to.symbol === 'ZEC';
    modal.querySelector('.swap-modal-content').replaceChildren(
      el('ol', { class: 'swap-details-route', 'aria-label': 'Swap route' },
        el('li', {}, 'Pay · ' + from.symbol + ' on ' + from.network),
        el('li', {}, 'Via NEAR Intents'),
        el('li', {}, 'Receive · ' + to.symbol + ' on ' + to.network)),
      detailBlock,
      ...(live && !liveUsdc() ? [el('dl', { class: 'swap-review-details' },
        detail('Receive to', payoutText(routePayout())))] : []),
      text('swap-caption', sourceLine.textContent),
      el('div', { class: 'swap-review-warning' }, text('', 'Privacy & network context', 'strong'),
        text('', liveUsdc() ? 'The live quote uses the receiving Solana address and the proposing device’s public refund address. '
          + 'The SOL withdrawal and USDC payout are public.' : live
          ? (fromZec() ? ZEC_SWAP_PRIVACY : SWAP_PRIVACY) : privacy(zec)),
        text('', networkLine.textContent),
        text('', 'A swap through NEAR Intents would run through an external provider and a trusted swapping agent. Wallet approval protection would not extend to the whole route.')),
      button('Back to swap', 'swap-secondary', () => closeModal()));
  }
  // The address that a live swap pays to (from app-shell.js), or the reason why there is none.
  function payoutText(payout) {
    if (!payout.address) return payout.reason || NO_PAYOUT;
    return (source.name || 'Wallet') + ' · ' + payout.address;
  }
  function reviewPayout(payout) {
    if (!payout.address) return payoutText(payout);
    return reviewAddress(payout.address, (source.name || 'This wallet') + (fromZec() ? ' · Solana' : ' · Private Zcash'));
  }
  // Keep the minimum, wallet and addresses above the longer estimate breakdown.
  function liveSummary(s, from, to, rows) {
    const amount = (label, value, asset) => el('div', { class: 'swap-review-amount' },
      text('swap-caption', label), text('', value + ' ' + asset.symbol, 'strong'),
      text('swap-caption', asset.network));
    const [rate, minimum, ...terms] = quoteRows(s.quote, from, to, source.feePlan);
    return [el('div', { class: 'swap-review-pair' },
      amount('You pay', s.amount, from),
      interfaceIcon('forward'),
      amount('You receive · estimate', swapDecimal(s.quote.amountOut, to), to)),
    el('dl', { class: 'swap-review-details swap-review-essential' },
      minimum,
      ...(s.estimateValidUntil === null ? [] : [detail('Refresh estimate by', estimateExpiry(s.estimateValidUntil))]),
      ...rows),
    el('details', { class: 'swap-review-quote' },
      el('summary', {}, 'Rate, fees and slippage'),
      el('dl', { class: 'swap-review-details' }, rate, ...terms,
        detail('Maximum slippage', s.slippageBps / 100 + '%'),
        detail('Routing', nearRouteLabel(s.execution)),
        ...(s.quote.source === 'demo' ? [] : [detail('Quote', quoteLabel(s.quote)
          + (s.quote.quotedAt ? ' · ' + s.quote.quotedAt.slice(11, 19) + ' UTC' : ''))])))];
  }
  function usdcRecipientControls(group, amountIn) {
    const invalid = text('swap-caption swap-estimate-error', '', 'p');
    invalid.id = 'swap-estimate-recipient-error';
    invalid.setAttribute('role', 'status');
    invalid.hidden = true;
    const note = text('swap-caption',
      'Use a wallet address that can receive USDC on Solana Mainnet. Requesting a quote shares this address with NEAR Intents and moves no funds.');
    note.id = 'swap-estimate-recipient-note';
    const recipient = el('textarea', { id: 'swap-estimate-recipient', class: 'swap-search',
      rows: 2, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
      'aria-describedby': note.id + ' ' + invalid.id, oninput: (ev) => {
        const address = ev.target.value.trim();
        const same = !!address && address === group.refundTo;
        const bad = !!address && (!swapSolAddress(address) || same);
        ev.target.setAttribute('aria-invalid', String(bad));
        invalid.hidden = !bad;
        const message = same ? 'Use a receiving address separate from the SOL refund address.'
          : bad ? 'Enter one Solana address.' : '';
        if (invalid.textContent !== message) invalid.textContent = message;
        controls.resetConsent();
      } });
    const address = () => recipient.value.trim();
    const controls = liveControls(
      'I understand that the SOL withdrawal and the USDC payout are public on Solana.',
      () => swapSolAddress(address()) && address() !== group.refundTo && !!group.refundTo,
      () => ({ refundTo: group.refundTo, wallet: source.name || 'Wallet', group: true,
        funding: 'private', allowUsdc: true }),
      () => group.reason || (!group.refundTo ? 'Finish setting up this wallet’s Solana fee address.'
        : group.ready?.(amountIn) || ''),
      { readRecipient: address, input: recipient, action: 'Get live quote' });
    return { ...controls, field: el('div', { class: 'swap-estimate-recipient' },
      el('label', { for: recipient.id, class: 'swap-field-label' }, 'USDC recipient on Solana Mainnet'),
      recipient, note, invalid) };
  }
  function drawUsdcReview(live) {
    modal.dataset.swapUsdc = 'true';
    const s = model.value, group = source.solGroup;
    const controls = live ? usdcRecipientControls(group, s.quote.amountIn) : null;
    modal.querySelector('.swap-modal-content').replaceChildren(
      ...(live ? [] : [text('swap-next-action', USDC_ESTIMATE_ONLY)]),
      ...(s.quote.source === 'demo' ? [text('swap-caption', 'Example amounts')] : []),
      ...liveSummary(s, swapAsset(SOL_ID), swapAsset(USDC_ID), [
        detail('Source', 'Private SOL · ' + (source.name || 'Selected wallet')),
        detail('Wallet approvals', source.threshold || 'Required before any withdrawal'),
      ]),
      ...(controls ? [controls.field] : []),
      el('div', { class: 'swap-review-warning' }, text('', 'Public withdrawal and payout', 'strong'),
        text('', 'A live route would withdraw SOL publicly and deliver USDC on Solana. '
          + 'NEAR and chain observers could link the amounts, addresses, and timing.'),
        ...(group.refundTo ? [reviewAddress(group.refundTo,
          (live ? 'SOL refund · ' : 'Potential SOL refund · ') + (group.refundLabel || 'public fee address')),
        text('', 'The proposing device alone controls any returned SOL until it adds it back to the private balance.')] : [])),
      ...(controls ? controls.parts : [button('Back to swap', 'swap-secondary', () => closeModal())]));
    controls?.review.update(s);
  }
  // The agreement, the error line and the button of a live review. `ready()` says whether the
  // addresses allow a swap, and `where()` gives them to openSwap. `why()` gives the reason that the
  // payer cannot pay now, which the error line shows.
  function liveControls(agreeText, ready, where, why = () => '', custom) {
    let agreed = false, declined = '';
    // The review pins the active wallet and its payout. Refund inputs never choose the recipient.
    const walletId = source.id, fixedRecipient = routePayout().address;
    const readRecipient = custom?.readRecipient || (() => fixedRecipient);
    const samePayout = () => source.id === walletId && !!readRecipient()
      && (custom || routePayout().address === fixedRecipient);
    const errorLine = text('swap-error', ''); errorLine.setAttribute('role', 'alert');
    const go = button(custom?.action || 'Get deposit address', 'swap-primary', async () => {
      if (!liveRoute() || go.disabled || !samePayout() || !ready()) return;
      go.disabled = true;
      const details = { ...where(), recipient: readRecipient(), walletId };
      if (source.planQuote) Object.assign(details, { planQuote: source.planQuote,
        expectedFeeBps: feeBasisPoints(source.feePlan.kind, "swap") });
      declined = '';
      if (await model.openSwap(details)) deposit.focus();
      else if (liveReview === review) {
        declined = 'The quote could not be opened. Check the swap details and try again.';
        review.update(model.value);
      }
    }, { disabled: true, 'data-key': 'swap-open' });
    const agree = el('input', { id: 'swap-agree', type: 'checkbox', onchange: (ev) => {
      agreed = ev.target.checked; review.update(model.value);
    } });
    const review = { update(now) {
      const block = !now.quote ? '' : !custom && !fixedRecipient
        ? payoutText(routePayout()) : why() || '';
      if (custom) custom.input.disabled = !!now.live;
      go.disabled = !now.quote || !!now.live || !liveRoute() || !samePayout() || !ready()
        || !!block || !agreed || recoveryBlocked;
      errorLine.textContent = now.live?.swap ? 'Finish tracking the current swap before starting another.'
        : recoveryError || now.swapError || block || declined;
      errorLine.hidden = !errorLine.textContent;
    } };
    liveReview = review;
    const routingConsent = model.value.execution === 'basic'
      ? ' I choose confidential NEAR Intents routing.' : ' I choose public NEAR Intents routing. NEAR Intents can link the deposit, recipient and refund addresses.';
    return { review, resetConsent() {
      agreed = false;
      agree.checked = false;
      review.update(model.value);
    }, parts: [el('label', { class: 'swap-agree' }, agree,
      el('span', {}, agreeText + routingConsent)),
      errorLine, text('swap-next-action', 'Next, review the exact deposit amount and deadline from NEAR Intents.'),
      el('div', { class: 'swap-live-actions' },
        button('Back to swap', 'swap-secondary', () => closeModal()), go)] };
  }
  // The review of the live route from SOL: the real payout address, the refund address that the
  // person types, the untested payout and the button that asks NEAR Intents for a deposit address.
  function drawLiveReview() {
    if (fromZec()) { drawZecReview(); return; }
    if (solPayer === 'group') { drawGroupReview(); return; }
    const s = model.value, from = swapAsset(s.from), to = swapAsset(s.to);
    const payout = source.payout ?? {};
    let refundTo = '';
    const refundNote = text('swap-caption',
      'NEAR Intents uses this address for any SOL refund.');
    refundNote.id = 'swap-refund-note';
    const ctl = liveControls(SWAP_AGREE, () => swapSolAddress(refundTo),
      () => ({ refundTo, room: payout.room, wallet: source.name || 'Wallet', funding: 'outside' }));
    const refund = el('input', { id: 'swap-refund', class: 'swap-search', type: 'text',
      autocomplete: 'off', spellcheck: 'false', placeholder: 'Solana address',
      'aria-describedby': 'swap-refund-note', oninput: (ev) => {
        refundTo = ev.target.value.trim(); ctl.review.update(model.value);
      } });
    modal.querySelector('.swap-modal-content').replaceChildren(
      ...liveSummary(s, from, to, [detail('Your receiving wallet', reviewPayout(payout)),
        detail('Pay from', 'A Solana wallet outside Zigs')]),
      el('label', { for: 'swap-refund', class: 'swap-field-label' },
        'Refund address: the Solana address that you pay from. Use a wallet that you control, '
          + 'not an exchange.'),
      refund, refundNote,
      el('div', { class: 'swap-review-warning' }, text('', 'Real funds', 'strong'),
        text('', UNTESTED), text('', SWAP_PRIVACY)),
      ...ctl.parts);
    ctl.review.update(s);
  }
  // The button waits until the wallet can pay the amount (balance, rent, nonce account, fee).
  function drawGroupReview() {
    const s = model.value, from = swapAsset(s.from), to = swapAsset(s.to);
    const payout = source.payout ?? {}, group = source.solGroup ?? {};
    const privateSource = group.mode === 'private';
    const why = () => group.reason || (!group.refundTo
      ? 'Finish setting up Solana in this wallet to swap.'
      : typeof group.ready === 'function' ? group.ready(s.quote.amountIn)
        : 'Solana wallet readiness is unavailable. Reopen this wallet and retry.');
    const consent = privateSource ? 'I understand that private SOL leaves through a public deposit, that the private ZEC payout is untested, and that this device alone controls any public SOL refund.' : SOL_GROUP_AGREE;
    const ctl = liveControls(consent, () => !!group.refundTo,
      () => ({ refundTo: group.refundTo, room: payout.room,
        wallet: source.name || 'Wallet', funding: group.mode || 'plain', group: true }), why);
    modal.querySelector('.swap-modal-content').replaceChildren(
      ...liveSummary(s, from, to, [detail('Your receiving wallet', reviewPayout(payout)),
        detail('Pay from', (privateSource ? 'Private SOL balance' : 'Public SOL balance') + ' · ' + (source.name || 'This wallet')),
        detail('Wallet approvals', source.threshold || 'Required before the wallet can pay'),
        detail('Refund address', group.refundTo
          ? reviewAddress(group.refundTo, privateSource ? group.refundLabel || 'Public SOL refund address'
            : 'Public Solana address of this wallet') : '—')]),
      el('div', { class: 'swap-review-warning' }, text('', privateSource ? 'Private funds, public deposit' : 'Real funds, public send',
        'strong'), text('', UNTESTED), text('', privateSource ? PRIVATE_REFUND : SOL_GROUP_REFUND),
        el('details', {}, el('summary', {}, 'Provider visibility and approval deadline'),
          text('', SOL_GROUP_PRIVACY), text('', SOL_PROPOSE))),
      ...ctl.parts);
    ctl.review.update(s);
  }
  // The review of the live route from ZEC: the wallet pays, the plain Solana address of the
  // wallet receives, and a refund goes to the transparent address of the group. Nobody types an
  // address.
  function drawZecReview() {
    const s = model.value, from = swapAsset(s.from), to = swapAsset(s.to);
    const zec = source.zec ?? {};
    const ctl = liveControls(ZEC_AGREE, () => !!zec.refundTo,
      () => ({ refundTo: zec.refundTo, wallet: source.name || 'Wallet', funding: 'plain' }));
    modal.querySelector('.swap-modal-content').replaceChildren(
      ...liveSummary(s, from, to, [detail('Your receiving wallet', reviewPayout(routePayout())),
        detail('Pay from', (source.name || 'This wallet') + ' · Private Zcash balance'),
        detail('Wallet approvals', source.threshold || 'Required before the wallet can pay'),
        detail('Refund address', zec.refundTo
          ? reviewAddress(zec.refundTo, 'Public Zcash address') : '—')]),
      el('div', { class: 'swap-review-warning' }, text('', 'Real funds, public payment', 'strong'),
        text('', ZEC_SWAP_PRIVACY), text('', ZEC_REFUND)),
      ...ctl.parts);
    ctl.review.update(s);
  }
  // The deposit screen of the open live swap. It stays on the page, apart from any dialog, until
  // the person closes it: a wallet switch or an old quote does not remove an address in use.
  function drawDeposit(s) {
    const live = s.live?.swap ? s.live : null;
    const zecProposal = live?.from === 'zec' ? source.zec?.proposal?.(live.swap) : null;
    if (zecProposal) live.proposal = { id: zecProposal.id };
    persistRecovery(live);
    deposit.hidden = !live;
    if (!live) { shown = null; deposit.replaceChildren(); return; }
    if (live.restored && !live.verified) {
      shown = null;
      deposit.replaceChildren(el('h2', { id: 'swap-deposit-title' }, 'Checking your saved swap'),
        text('swap-caption', live.statusError || 'Verifying the saved route with NEAR Intents before showing payment details.'),
        text('swap-caption', 'Do not make another deposit while the outcome is unknown. The recovery record is historical, not a payment instruction.'),
        copyBtn(() => swapRecoveryText(live), 'Copy recovery record', 'swap-secondary'));
      return;
    }
    if (live.collapsed) {
      shown = null;
      const uncertainty = proposalUncertainty(live.proposal, live.status?.status);
      const attention = live.statusError || SWAP_ATTENTION.has(live.status?.status);
      const closed = model.swapExpired() || SWAP_FINAL.includes(live.status?.status);
      const busyMark = uncertainty || attention || closed ? null
        : globalThis.zigsGlass?.spinner?.({}, { size: 'sm' })
          || el('span', { class: 'ring-dots', 'aria-hidden': 'true' });
      const restore = deposit.contains?.(document.activeElement);
      const expand = button('View swap details', 'swap-secondary', () => {
        live.collapsed = false;
        update();
        if (depositNodes.heading.isConnected) depositNodes.heading.focus();
      });
      deposit.replaceChildren(el('h2', { id: 'swap-deposit-title' }, busyMark,
        attention || closed ? 'Swap status' : 'Swap in progress'),
        ...(uncertainty ? [text('swap-error', uncertainty)] : []),
        text('swap-caption', model.swapExpired()
          ? 'The deposit window closed. Check the status of any payment you already sent.'
          : swapState(live, !!uncertainty)),
        expand);
      if (restore) expand.focus();
      return;
    }
    if (live.group && live.proposal?.attempted && !live.proposal.id) {
      const found = source.solGroup?.proposalForDeposit?.(live.swap.depositAddress);
      if (found) { live.proposal = { id: found.id, attempted: true }; void model.keepSwap(live); }
    }
    if (shown !== live) { buildDeposit(live); shown = live; }
    depositClose.textContent =
      journal && !live.restored ? 'Hide tracking'
        : SWAP_FINAL.includes(live.status?.status) ? 'Done' : 'Hide details';
    const status = live.status?.status;
    const waiting = !live.status || ['unknown', 'PENDING_DEPOSIT'].includes(status);
    const expired = model.swapExpired(), words = DEPOSIT_TEXT[depositKind(live)];
    const historical = !waiting || expired;
    const routeIssue = swapPrivacyProblem(live, { tracking: historical });
    const blocked = !!routeIssue || status === 'unknown';
    const notice = waiting || live.proposal?.recovering ? proposalState(source.solGroup, live) : null;
    const uncertainProposal = notice?.kind === 'uncertain';
    const attention = SWAP_ATTENTION.has(status);
    const final = SWAP_FINAL.includes(status);
    depositWarning.hidden = historical && depositKind(live) !== 'sol' && live.funding !== 'private';
    depositFootnote.textContent = trackingNote(live, final);
    depositFootnote.hidden = !depositFootnote.textContent;
    for (const { label, action, reference } of depositTerms) {
      const value = historical || blocked || uncertainProposal ? reference : action;
      if (label.textContent !== value) label.textContent = value;
    }
    depositCopy.hidden = expired || !waiting;
    depositCopy.disabled = !payOn(live);
    const tx = (name, list) => (list?.length ? [detail(name, transactionRows(list))] : []);
    if (live.from === 'zec') depositCopy.textContent = zecProposal ? 'Open deposit payment' : 'Review deposit payment';
    if (live.group) depositCopy.textContent = live.proposal?.busy ? 'Preparing proposal…'
      : live.funding === 'private' ? 'Propose private SOL withdrawal' : 'Propose the payment';
    const destination = SWAP_ASSETS.find((a) => a.key === swapDestination(live));
    const receipt = destination.key === 'zec' && source.id === live.walletId
      ? source.receipt?.(live.swap, live.status?.destinationTxs) : null;
    const receiptWord = receipt?.confirmed && receipt.meetsMinimum
      ? 'Private ZEC received and confirmed in this wallet.'
      : receipt ? 'Private ZEC detected in this wallet. Waiting for confirmation or the rest of the payout.' : '';
    const statusText = expired ? 'The deposit window closed. Check the status of any payment you already sent.'
      : attention || !receiptWord ? swapState(live, uncertainProposal) : receiptWord;
    const proposalMessage = notice?.message ?? '';
    if (depositProposalNotice.textContent !== proposalMessage) {
      depositProposalNotice.hidden = !notice;
      depositProposalNotice.className = uncertainProposal || notice?.kind === 'stopped' ? 'swap-error'
        : notice?.kind === 'record' ? 'swap-deposit-status' : 'swap-caption';
      depositProposalNotice.textContent = proposalMessage;
    }
    const setText = (node, value) => {
      if (node.textContent !== value) node.textContent = value;
      return node;
    };
    const nextState = [setText(depositNodes.statusLine, 'Status: ' + statusText)];
    const caution = attention || expired || uncertainProposal || routeIssue || live.statusError;
    depositState.className = 'swap-deposit-state' + (caution ? ' needs-review' : '');
    if (waiting && !expired && live.checkedAt != null && !live.statusError) {
      const minutes = Math.floor((Date.parse(live.swap.deadline) - live.checkedAt) / 60000);
      const left = minutes < 1 ? 'Under one minute' : minutes + ' min';
      nextState.push(setText(depositNodes.timeLeft, left + ' to deposit cutoff at last check · '
        + localTime(live.checkedAt)));
    }
    const title = live.funding === 'private' && destination.key === 'zec'
      ? 'Private SOL → private ZEC' : words.title;
    setText(depositNodes.heading, historical || blocked ? title.replace(/^Live swap: /, '') : title);
    if (!attention && !expired && !blocked) {
      depositNodes.lifecycle.replaceChildren(...lifecycleSteps(live, receipt, uncertainProposal));
      nextState.push(depositNodes.lifecycle);
    }
    if (recoveryError || live.recoveryRemovalError) {
      nextState.push(setText(depositNodes.recoveryErr, recoveryError || live.recoveryRemovalError));
    }
    depositZecOpenAction = zecProposal ? zecProposal.open : null;
    if (zecProposal) {
      const exp = Number.isInteger(zecProposal.expiryHeight)
        ? 'block ' + zecProposal.expiryHeight : 'not known here';
      nextState.push(
        setText(depositNodes.zecExpiry, 'Zcash transaction expiry: ' + exp
          + '. This is separate from the swap deposit cutoff.'),
        depositNodes.zecOpen);
    }
    if (attention && receiptWord) {
      nextState.push(setText(depositNodes.attentionReceipt, receiptWord));
    }
    if (routeIssue) nextState.push(setText(depositNodes.routeIssue, routeIssue));
    if (live.storageError) {
      nextState.push(setText(depositNodes.storageErr, live.storageError), depositNodes.retrySave);
    }
    if (expired) nextState.push(setText(depositNodes.expiredErr, words.expired));
    if (live.statusError && !SWAP_FINAL.includes(live.status?.status)) {
      nextState.push(setText(depositNodes.statusErr, live.statusError));
    }
    const transfers = [
      ...(receipt ? [detail('Received in private balance',
        swapDecimal(receipt.amount, swapAsset(ZEC_ID)) + ' ZEC')] : []),
      ...(live.status?.amountOut ? [detail('Provider reports paid',
        swapDecimal(live.status.amountOut, destination) + ' ' + destination.symbol)] : []),
      ...(live.status?.refundedAmount ? [detail('Provider-reported refund amount',
        swapDecimal(live.status.refundedAmount,
          swapAsset(live.from === 'sol' ? SOL_ID : ZEC_ID))
          + (live.from === 'sol' ? ' SOL' : ' ZEC'))] : []),
      ...(live.status?.refundReason ? [detail('Refund reason',
        live.status.refundReason.replaceAll('_', ' ').toLowerCase())] : []),
      ...tx(words.txs[0], live.status?.originTxs),
      ...tx(words.txs[1], live.status?.destinationTxs)];
    // Keep a selected transaction intact across polls with the same evidence.
    const current = depositNodes.txDetails.children;
    if (current?.length !== transfers.length || transfers.some((row, i) => !row.isEqualNode?.(current[i]))) {
      depositNodes.txDetails.replaceChildren(...transfers);
    }
    nextState.push(depositNodes.txDetails);
    if (attention) nextState.push(depositNodes.reference, depositNodes.helpLink);
    syncDepositState(depositState, nextState);
    drawHistory();
  }
  function syncDepositState(parent, next) {
    const keep = new Set(next);
    const active = document.activeElement;
    const lostFocus = !!active && parent.contains?.(active) && !keep.has(active)
      && !next.some((n) => n.contains?.(active));
    if (typeof parent.insertBefore === 'function') {
      for (const child of [...parent.children]) {
        if (!keep.has(child)) child.remove();
      }
      let cursor = parent.firstChild;
      for (const node of next) {
        if (node === cursor) { cursor = cursor.nextSibling; continue; }
        parent.insertBefore(node, cursor);
      }
    } else {
      parent.replaceChildren(...next);
    }
    if (lostFocus) {
      deposit.focus?.({ preventScroll: true });
      depositNodes.heading.scrollIntoView?.({ block: 'center', behavior: 'instant' });
    }
  }
  function lifecycleSteps(live, receipt, uncertainProposal) {
    const state = live.status?.status;
    const confirmed = receipt?.confirmed && receipt.meetsMinimum;
    const step = receipt ? 4 : ({ SUCCESS: 3, PROCESSING: 2, KNOWN_DEPOSIT_TX: 1 })[state]
      ?? (live.proposal?.id ? 1 : 0);
    const walletPays = live.group || live.from === 'zec';
    const labels = [uncertainProposal ? 'Check wallet proposal' : walletPays ? 'Propose deposit' : 'Send deposit',
      walletPays ? 'Approvals and deposit confirmation' : 'Deposit confirmation', 'Provider processing',
      ...(swapDestination(live) === 'zec' ? ['Private ZEC detection', 'Wallet confirmation']
        : ['Verify public ' + swapDestination(live).toUpperCase() + ' in recipient wallet'])];
    return labels.map((label, i) => {
      const done = i < step || confirmed;
      return el('li', { class: done ? 'is-complete' : i === step ? 'is-current' : '',
        ...(i === step && !confirmed ? { 'aria-current': 'step' } : {}) },
        el('span', { 'aria-hidden': 'true' }, done ? '✓' : String(i + 1)),
        done ? el('span', { class: 'sr-only' }, 'Completed · ') : null, label);
    });
  }
  // From SOL, the person copies the address and pays from a wallet outside Zigs. From ZEC, the
  // button opens Send with the payment of the deposit, from the open wallet only when the swap pays
  // that wallet: the person can open another wallet while the deposit shows.
  function zecPay(w) {
    const z = source.zec;
    return z?.pay && z.recipient === w.recipient && z.refundTo === w.refundTo ? z.pay : null;
  }
  const groupOk = (live) => groupPay(source, live, model.clock.now());
  // A delayed interaction must still refer to the current, open funding window.
  function fundingOpen(live) {
    return model.value.live === live && !model.swapExpired()
      && (!live.status || live.status.status === 'PENDING_DEPOSIT');
  }
  function payOn(live) {
    if (!fundingOpen(live) || !source.live || live.restored && !live.verified) return false;
    if (swapPrivacyProblem(live)) return false;
    if (live.storageError || (model.journal && !live.saved)) return false;
    if (live.group) return groupOk(live);
    return live.from === 'zec' ? !!zecPay(live.swap)
      && (!live.proposal?.id || !!source.zec?.proposal?.(live.swap)) : true;
  }
  // A click can come after the margin and before the next redraw: it redraws the button as off.
  async function proposeGroup(live) {
    if (!payOn(live)) { update(); return; }
    const payer = source.solGroup, walletId = source.id;
    if (swapDestination(live) === 'usdc') {
      live.proposal = { busy: true };
      update();
      let claimed;
      try {
        claimed = await journal.claimWithdrawal(walletId, live.swap.depositAddress);
      } catch {
        live.proposal = { outcome: 'not-started', error: 'Browser storage couldn’t reserve the withdrawal. Check storage, then review the swap again.' };
        update();
        return;
      }
      if (!claimed) {
        live.proposal = { attempted: true, error: 'A withdrawal may already exist.' };
        update();
        return;
      }
    }
    live.proposal = { busy: true, attempted: true }; update();
    if (!await model.keepSwap(live)) {
      live.proposal = null; update(); return;
    }
    if (source.id !== walletId || source.solGroup?.refundTo !== payer.refundTo
      || !fundingOpen(live) || swapPrivacyProblem(live)
      || !sameGroup(source, live.swap) || Date.parse(live.swap.deadline) - model.clock.now() < GROUP_MARGIN_MS) {
      live.proposal = { outcome: 'not-started', error: 'The wallet or quote availability changed. Check the active wallet and quote.',
        attempted: swapDestination(live) === 'usdc' };
      await model.keepSwap(live); update(); return;
    }
    try {
      live.proposal = { id: await payer.pay(live.swap), attempted: true };
    } catch (e) {
      live.proposal = { error: String(e?.message ?? e), attempted: true };
    }
    await model.keepSwap(live);
    if (model.value.live === live) update();
  }
  const depositKind = (live) => (swapDestination(live) === 'usdc' ? 'usdc'
    : live.group ? 'group' : live.from);
  function depositAction(live) {
    const w = live.swap;
    if (live.group) {
      return button(live.funding === 'private' ? 'Propose private SOL withdrawal' : 'Propose the payment', 'swap-primary', () => { void proposeGroup(live); },
        { disabled: !groupOk(live), 'data-key': 'swap-propose' });
    }
    if (live.from !== 'zec') return copyBtn(w.depositAddress, 'Copy address', 'swap-secondary');
    return button('Review deposit payment', 'swap-primary', () => {
      const existing = source.zec?.proposal?.(w);
      if (existing) { existing.open(); return; }
      if (payOn(live) && !model.swapExpired()) zecPay(w)?.(w);
    },
      { disabled: !zecPay(w), 'data-key': 'swap-propose' });
  }
  function trackingNote(live, final) {
    if (!journal || live.restored) {
      const saved = recoverySaved ? 'Recovery record saved in this browser. ' : '';
      if (live.recoveryRemovalError) return saved + 'Keep tracking open until you can archive this record.';
      if (final) return saved;
      return saved + 'Hide details keeps tracking open. ' + SWAP_KEEP;
    }
    if (live.storageError) return 'Tracking is open here. Keep this page open and retry saving.';
    if (!live.saved) return 'Saving recovery receipt… Keep this page open.';
    return 'Receipt saved in this browser. Hiding tracking stops local checks. '
      + 'It does not cancel the swap. Return through Saved swaps → Resume tracking.';
  }
  function buildDeposit(live) {
    const w = live.swap, words = DEPOSIT_TEXT[depositKind(live)];
    const [paid, got] = [live.from, swapDestination(live)]
      .map((key) => SWAP_ASSETS.find((a) => a.key === key));
    const usdc = got.key === 'usdc';
    const amount = (value, asset) => swapDecimal(value, asset) + ' ' + asset.symbol;
    depositTerms = [];
    const depositTerm = (action, reference, value) => {
      const label = el('dt', {}, action);
      depositTerms.push({ label, action, reference });
      return el('div', { class: 'swap-detail-row' }, label, el('dd', {}, value));
    };
    depositCopy = depositAction(live);
    depositProposalNotice = el('p', { role: 'status', 'aria-atomic': 'true', hidden: true });
    depositState = el('div', { class: 'swap-deposit-state' });
    depositNodes = {
      heading: el('h2', { id: 'swap-deposit-title', tabindex: '-1' }),
      reference: el('p', { class: 'swap-caption' }, 'Quote ID · ',
        el('bdi', {}, w.correlationId || 'Unavailable')),
      lifecycle: el('ol', { class: 'swap-lifecycle', 'aria-label': 'Swap progress' }),
      recoveryErr: text('swap-error', ''),
      zecExpiry: text('swap-caption', ''),
      zecOpen: button('Open deposit payment', 'swap-secondary', () => { depositZecOpenAction?.(); }),
      statusLine: el('p', { class: 'swap-deposit-status', role: 'status' }),
      timeLeft: text('swap-caption', ''),
      attentionReceipt: text('swap-caption', ''),
      routeIssue: el('p', { class: 'swap-error', role: 'alert' }),
      storageErr: el('p', { class: 'swap-error', role: 'alert' }),
      retrySave: button('Retry saving receipt', 'swap-secondary', async () => {
        await model.keepSwap(live); update();
      }),
      expiredErr: text('swap-error', ''),
      statusErr: text('swap-caption', ''),
      txDetails: el('dl', { class: 'swap-review-details' }),
      helpLink: el('a', {
        class: 'swap-secondary', href: 'https://docs.near-intents.org/resources/faqs',
        target: '_blank', rel: 'noopener noreferrer',
      }, 'NEAR Intents help (opens external site)'),
    };
    depositWarning = el('div', { class: 'swap-review-warning' }, text('', words.head, 'strong'),
      text('', usdc ? 'NEAR Intents can link the public SOL deposit and USDC payout. Any SOL refund is controlled by the proposing device.'
        : live.funding === 'private' ? privateRoute(w.confidentiality) + ' ' + PRIVATE_REFUND : words.warn));
    if (usdc) depositWarning.append(text('',
      'Proposing creates a public record, pays a network fee, and reserves refundable rent. Device approvals authorize the SOL withdrawal.'));
    depositFootnote = text('swap-caption', '');
    depositClose = button('Hide details', 'swap-secondary', () => {
      if (journal && !live.restored) { void model.closeSwap(); return; }
      if (!SWAP_FINAL.includes(live.status?.status)) {
        live.collapsed = true;
        update();
        deposit.querySelector?.('button')?.focus?.();
        return;
      }
      persistRecovery(live);
      if (source.recovery && !recoverySaved) { update(); return; }
      try { source.recovery?.remove(); }
      catch { live.recoveryRemovalError = 'The recovery record could not be archived. Keep tracking open and copy the record before changing browser storage. Try Done again after storage is available.'; update(); return; }
      savedRecovery = ''; recoverySaved = false; model.closeSwap(); drawLegacyHistory();
    }, { 'data-key': 'swap-close-deposit' });
    deposit.replaceChildren(
      el('div', { class: 'swap-deposit-heading' },
        depositNodes.heading, swapTag()),
      depositProposalNotice, depositState,
      ...(usdc ? [] : [depositWarning]),
      el('dl', { class: 'swap-review-details' },
        depositTerm(words.pay, 'Quoted deposit', [
          el('strong', {}, amount(w.amountIn, paid)),
          text('swap-caption', 'Base units · ' + BigInt(w.amountIn).toLocaleString() + ' ' + words.unit),
        ]),
        depositTerm(got.key === 'usdc' ? 'SOL deposit to NEAR Intents' : 'To this address',
          'Deposit address for reference', addressText(w.depositAddress)),
        depositTerm('Pay before', 'Deposit cutoff', deadlineText(w.deadline)
          + '. A deposit after this time can be lost.'),
        ...((live.group || live.from === 'zec') ? [depositTerm('Complete wallet sending before', 'Wallet cutoff',
          deadlineText(new Date(Date.parse(w.deadline) - GROUP_MARGIN_MS).toISOString())
            + ' · wallet payments stop 30 minutes before the provider deadline.')] : []),
        detail('Refund address', addressText(w.refundTo)),
        detail('Routing', w.confidentiality === 'public' && live.routeChoice !== 'public'
          ? 'Tracking only · older public route' : nearRouteLabel(w.confidentiality)
            + ' · reported by NEAR Intents'),
        detail('Payout', 'About ' + amount(w.amountOut, got) + ', at least '
          + amount(w.minAmountOut, got)),
        detail(got.key === 'usdc' ? 'USDC recipient on Solana Mainnet' : 'Receive to',
          got.key === 'usdc' ? addressText(w.recipient) : [live.wallet + ' · ', addressText(w.recipient)])),
      ...(usdc ? [depositWarning] : []),
      depositCopy,
      el('details', { class: 'swap-recovery-details' }, el('summary', {}, 'Recovery receipt and provider reference'),
        el('dl', { class: 'swap-review-details' }, detail('Quote ID', w.correlationId || '—'),
          detail('Quote signature', w.signature ? addressText(w.signature) : '—')),
        text('swap-caption', 'The quote signature authenticates payment terms. It does not sign '
          + 'the confidentiality setting; routing relies on NEAR Intents and the Zigs connection.'),
        ...(live.restored || !journal
          ? [copyBtn(() => swapRecoveryText(live), 'Copy recovery record', 'swap-secondary')]
          : [copyBtn(() => JSON.stringify(swapRecordOf(live) || {}), 'Copy recovery receipt', 'swap-secondary')])),
      depositFootnote,
      depositClose);
  }
  // A change of any of these closes the dialogs and drops the quote. The addresses of a swap from
  // ZEC count only on that route.
  const where = (c) => [c.id, c.network, c.live, c.usdcLive, !!c.planQuote, c.feePlan?.kind, c.feePlan?.revision, c.threshold, c.networks, c.payout?.address, c.solGroup?.mode, c.solGroup?.refundTo,
    ...(fromZec() ? [c.zec?.recipient, c.zec?.refundTo] : [])].join('\n');
  return { element: root, model, setContext(next) {
    const changedWallet = recoveryScope !== next.id;
    if (changedWallet) {
      historySeq++;
      records = []; historyWallet = null; historyError = ''; historyLoading = false;
      model.clearLive(); savedRecovery = ''; recoverySaved = false; recoveryError = ''; recoveryBlocked = false;
    }
    if (where(source) !== where(next)) {
      closeModal(); model.stale();
    }
    source = next;
    if (changedWallet) { recoveryScope = next.id; restoreRecovery(); drawLegacyHistory(); }
    update(); void loadHistory();
  } };
}
