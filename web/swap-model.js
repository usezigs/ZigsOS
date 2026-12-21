import { readSwapRecovery } from "./swap-recovery.js";
// The state of the swap page. Optional injected storage keeps encrypted recovery receipts; no
// wallet signer is imported. A provider gives the quotes: NEAR Intents for the page and
// MockSwapProvider for tests. The view injects external, plain-wallet or private-pool funding.
/**
 * @typedef {'IDLE'|'INPUT_VALID'|'QUOTING'|'QUOTE_READY'|'QUOTE_ERROR'|'QUOTE_STALE'|'REVIEW_OPEN'
 *   |'REVIEW_CANCELLED'} SwapUiState
 * @typedef {{originAssetId:string, destinationAssetId:string, amountAtomic:string,
 *   slippageBps:number}} SwapQuoteInput
 * @typedef {{amountIn:string, amountOut:string, minAmountOut:string, amountInUsd?:number,
 *   amountOutUsd?:number, timeEstimate?:number, quotedAt?:string}} SwapQuote
 * @typedef {{supportedAssets:()=>Promise<readonly object[]>,
 *   previewQuote:(input:SwapQuoteInput)=>Promise<SwapQuote>}} SwapProvider
 */
import { readSwapRecord, swapRecordOf } from './swap-records.js';
import { NEAR_CONFIDENTIAL_UNAVAILABLE, NEAR_ROUTING_UNAVAILABLE,
  nearExecutionMode, nearUsdcDepositPending } from './near-swap-policy.js';

/** Older receipts stay trackable, but cannot authorize a new deposit. */
const permittedReceipt = (live) => nearExecutionMode(live.swap.confidentiality)
  && (live.routeChoice ? live.routeChoice === live.swap.confidentiality
    : live.swap.confidentiality === 'basic');
function usdcRouteUnconfirmed(live, tracking) {
  if (!verifiedRecovery(live, live.status)) return true;
  return !tracking && (live.status.swap.fundingEnabled !== true ||
    !nearUsdcDepositPending(live.status));
}
function unsupportedReceiptMessage(tracking) {
  if (tracking) return 'This receipt uses an older or unsupported route. Keep the quote ID and ' +
    'track the existing deposit.';
  return 'This receipt uses an older or unsupported route. Tracking is available. Do not send '
    + 'more funds; review a new swap and choose its routing mode.';
}
function unavailableRouteMessage(tracking, mode) {
  return tracking
    ? 'The route could not be confirmed. Keep the quote ID and check the provider’s report ' +
      'before taking another action.'
    : mode === 'public' ? NEAR_ROUTING_UNAVAILABLE : NEAR_CONFIDENTIAL_UNAVAILABLE;
}
function routeStatusUnconfirmed(live, mode, tracking) {
  if (live.statusError) return true;
  if (swapDestination(live) === 'usdc' && usdcRouteUnconfirmed(live, tracking)) return true;
  return !!live.status && live.status.swap?.confidentiality !== mode;
}
export function swapPrivacyProblem(live, { tracking = false } = {}) {
  const mode = live.swap.confidentiality;
  if (!permittedReceipt(live)) return unsupportedReceiptMessage(tracking);
  const unavailable = unavailableRouteMessage(tracking, mode);
  if (routeStatusUnconfirmed(live, mode, tracking)) return unavailable;
  return '';
}

// The ids are the asset ids of NEAR Intents. Never key on a symbol: ZEC has five ids there.
export const SWAP_ASSETS = Object.freeze([
  { id: 'nep141:zec.omft.near', key: 'zec', symbol: 'ZEC', name: 'Zcash', network: 'Zcash',
    decimals: 8, icon: '/assets/zcash.svg', tone: 'zec' },
  { id: 'nep141:sol.omft.near', key: 'sol', symbol: 'SOL', name: 'Solana', network: 'Solana',
    decimals: 9, icon: '/assets/solana.svg', tone: 'sol' },
  { id: 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near', key: 'usdc',
    symbol: 'USDC', name: 'USD Coin', network: 'Solana', decimals: 6, icon: '/assets/usdc.svg',
    tone: 'usdc' },
].map(Object.freeze));
export const swapAsset = (id) => SWAP_ASSETS.find((a) => a.id === id);
const scale = (asset) => 10n ** BigInt(asset.decimals);
export const SWAP_SLIPPAGES = Object.freeze([10, 50, 100, 200]);
export const SWAP_QUOTE_TTL_MS = 60_000; // a quote older than this is cleared
export const SWAP_TYPING_MS = 400; // the wait after the last key before a quote request
const OLD_QUOTE = 'The quote is older than 60 seconds. Refresh the quote to continue.';
const CLEARED_QUOTE = 'The quote was cleared. Refresh the quote to continue.';
export const SWAP_STATUS_MS = 10_000; // the wait between two reads of the state of a live swap
export const SWAP_STATUS_MAX_MS = 60_000; // the longest wait: after errors and after the deadline
// A swap that the group pays waits hours for its approvals, so its state is read once a minute.
export const SWAP_GROUP_STATUS_MS = SWAP_STATUS_MAX_MS;
export const SWAP_FINAL = Object.freeze(['SUCCESS', 'REFUNDED', 'FAILED']);
const SWAP_WAITING = ['unknown', 'PENDING_DEPOSIT'];
const STATUS_DOWN = 'The state of the swap is not available now. Zigs asks again.';
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const swapExecutablePair = (from, to) => {
  const [zec, sol] = SWAP_ASSETS;
  return (from === sol.id && to === zec.id) || (from === zec.id && to === sol.id);
};
export const swapDestination = (live) => live.swap?.to === 'usdc' ? 'usdc'
  : live.from === 'sol' ? 'zec' : 'sol';
const isUsdcPair = (s) => s.from === SWAP_ASSETS[1].id && s.to === SWAP_ASSETS[2].id;
function validUsdcFunding(where, journal) {
  return where.allowUsdc === true && where.group === true && where.funding === 'private'
    && !where.planQuote && typeof journal?.save === 'function';
}
function validUsdcDestination(where) {
  return typeof where.walletId === 'string' && where.walletId.length > 0
    && swapSolAddress(where.recipient) && swapSolAddress(where.refundTo)
    && where.recipient !== where.refundTo;
}
function canOpenSwap(s, where, journal) {
  if (s.live || s.phase !== 'REVIEW_OPEN' || !s.quote || !nearExecutionMode(s.execution)) {
    return false;
  }
  if (!isUsdcPair(s)) return swapExecutablePair(s.from, s.to);
  return s.execution === 'public' && validUsdcFunding(where,
    journal) && validUsdcDestination(where);
}
// The asks for the existing SOL↔ZEC routes retain their wire shape.
function swapAsk(s, from, where) {
  const ask = { from, amountAtomic: s.quote.amountIn, slippageBps: s.slippageBps,
    recipient: where.recipient, refundTo: where.refundTo, confidentiality: s.execution };
  if (isUsdcPair(s)) ask.to = 'usdc';
  if (where.planQuote) Object.assign(ask, { planQuote: where.planQuote,
    expectedFeeBps: where.expectedFeeBps });
  return from === 'sol' && where.group === true ? { ...ask, group: true } : ask;
}
function swapReplyProblem(swap, ask) {
  if (swap.confidentiality !== ask.confidentiality) {
    return 'The provider returned a different routing mode. No payment was proposed.';
  }
  if (swap.to !== ask.to) return 'The provider returned a different payout asset.';
  return '';
}

// The state of an open live swap. A swap that the group pays is read less often.
function liveOf(swap, from, group, wallet) {
  const base = group ? SWAP_GROUP_STATUS_MS : SWAP_STATUS_MS;
  return { swap, from, group, wallet, status: null, statusError: '', base, wait: base,
    timer: null };
}

function verifiedRecovery(live, status) {
  const got = status?.swap ?? {}, expected = live.swap;
  const to = swapDestination(live);
  return [got.from === live.from, got.to === to,
    ['recipient', 'refundTo', 'amountIn', 'amountOut'].every((k) => got[k] === expected[k]),
    to !== 'usdc' || (got.minAmountOut === expected.minAmountOut
      && got.confidentiality === 'public'),
    Date.parse(got.deadline) === Date.parse(expected.deadline),
    !live.group || got.plain === true].every(Boolean);
}
function applySwapStatus(live, status, now) {
  if (live.restored) live.verified = verifiedRecovery(live, status);
  if (swapDestination(live) === 'usdc' && !verifiedRecovery(live, status)) {
    // The receipt's pair and payout floor remain authoritative after the open quote.
    // Don't show an unmatched response as progress or permit it to stop polling.
    live.status = null;
    throw new Error('The USDC swap terms could not be confirmed.');
  }
  const statusError = live.restored && !live.verified
    ? 'NEAR Intents has not confirmed the saved route. Payment details remain hidden.' : '';
  Object.assign(live, { status, statusError, wait: live.base, checkedAt: now });
}

function fundedLive(swap, from, where, now, journal) {
  const live = liveOf(swap, from, where.group === true, where.wallet);
  return Object.assign(live, { walletId: where.walletId,
    funding: where.funding || (where.group ? 'plain' : 'outside'),
    createdAt: now, saved: !journal });
}

/** True when `text` is base58 of exactly 32 bytes: the form of a Solana address. */
export function swapSolAddress(text) {
  if (typeof text !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text)) return false;
  let value = 0n;
  for (const c of text) value = value * 58n + BigInt(BASE58.indexOf(c));
  const zeros = /^1*/.exec(text)[0].length;
  return zeros + (value ? Math.ceil(value.toString(16).length / 2) : 0) === 32;
}

// Integer arithmetic keeps precision validation and tiny outputs honest.
export function swapAtomic(text, asset) {
  if (typeof text !== 'string' || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || text.length > 60) {
    return null;
  }
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > asset.decimals) return null;
  return BigInt(whole || '0') * scale(asset) + BigInt(fraction.padEnd(asset.decimals, '0'));
}
export function swapDecimal(atomic, asset) {
  const value = BigInt(atomic), base = scale(asset);
  const fraction = (value % base).toString().padStart(asset.decimals, '0').replace(/0+$/, '');
  return (value / base).toString() + (fraction ? '.' + fraction : '');
}
// The rate of a quote, from the amounts in and out: how much `to` one `from` buys.
export function swapRate(quote, from, to) {
  const paid = BigInt(quote.amountIn);
  if (paid === 0n) return '';
  const places = 12;
  const fixed = BigInt(quote.amountOut) * scale(from) * 10n ** BigInt(places) / (paid * scale(to));
  return swapDecimal(fixed, { decimals: places });
}
export const swapUsd = (value) => (typeof value === 'number'
  ? '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : '—');
export function swapTime(seconds) {
  if (typeof seconds !== 'number') return '—';
  return seconds < 90 ? 'about ' + Math.round(seconds) + ' seconds'
    : 'about ' + Math.round(seconds / 60) + ' minutes';
}

export function swapInputError(s, fixture) {
  const from = swapAsset(s.from), to = swapAsset(s.to);
  if (!from || !to) return 'Choose an asset on each side.';
  if (s.from === s.to) return 'Choose different assets or networks.';
  if (!s.amount) return '';
  return amountError(s.amount, from) || fixtureBalanceError(s.amount, from, fixture);
}
function amountError(text, from) {
  const amount = swapAtomic(text, from);
  if (amount === null) {
    return 'Enter a decimal amount with up to ' + from.decimals + ' decimal places.';
  }
  if (amount <= 0n) return 'Enter an amount greater than zero.';
  if (amount > 1000000000n * scale(from)) return 'This amount is above the limit of this page.';
  return '';
}
function fixtureBalanceError(text, from, fixture = {}) {
  if (fixture.staleBalance) return 'The fixture balance is out of date. Refresh the fixture first.';
  if (fixture.balanceAtomic != null && swapAtomic(text, from) > BigInt(fixture.balanceAtomic)) {
    return 'Insufficient fixture balance. No real wallet balance is used.';
  }
  return '';
}

// The fake prices of the demos. They give no price of the real market.
const MOCK_BASIS = Object.freeze({ zec: 80, sol: 160, usdc: 1 });
function validMockInput(input) {
  const from = swapAsset(input.originAssetId), to = swapAsset(input.destinationAssetId);
  return !!from && !!to && from.id !== to.id && SWAP_SLIPPAGES.includes(input.slippageBps)
    && /^\d+$/.test(input.amountAtomic) && BigInt(input.amountAtomic) > 0n;
}

/** Deterministic fixtures only. Scenario injection is for the isolated test harness. */
export class MockSwapProvider {
  constructor(fixture = {}) { this.fixture = fixture; }
  async supportedAssets() { return SWAP_ASSETS; }
  async previewQuote(input) {
    if (this.fixture.fail) throw Error('The demo quote is unavailable. Try again.');
    if (this.fixture.unsupported) throw Error('This demo pair has no route. Choose another pair.');
    if (!validMockInput(input)) throw Error('Invalid demo input. No quote was requested.');
    const from = swapAsset(input.originAssetId), to = swapAsset(input.destinationAssetId);
    const worth = BigInt(input.amountAtomic) * BigInt(MOCK_BASIS[from.key]) * scale(to);
    const output = worth / (BigInt(MOCK_BASIS[to.key]) * scale(from));
    const minimum = output * BigInt(10000 - input.slippageBps) / 10000n;
    if (minimum <= 0n) throw Error('This amount is too small for the demo destination precision.');
    return Object.freeze({ source: 'demo', amountIn: input.amountAtomic,
      amountOut: String(output), minAmountOut: String(minimum) });
  }
}

const realClock = () => ({ now: () => Date.now(), set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id) });

export class SwapModel {
  /** `clock` is { now, set, clear }; the tests give it fake time. */
  constructor(provider = new MockSwapProvider(), changed = () => {}, clock = realClock()) {
    this.provider = provider; this.changed = changed; this.clock = clock; this.revision = 0;
    this.timers = { typing: null, expiry: null };
    this.value = { from: SWAP_ASSETS[0].id, to: SWAP_ASSETS[1].id, amount: '',
      execution: 'basic',
      slippageBps: 50, quote: null, estimateValidUntil: null, error: '', errorCode: '',
      phase: 'IDLE', live: null, swapError: '' };
  }
  emit() { this.changed(this.value); }
  applyInput(patch = {}) {
    const wasUsdc = isUsdcPair(this.value);
    for (const key of ['from', 'to', 'amount', 'slippageBps'])
      if (Object.hasOwn(patch, key)) this.value[key] = patch[key];
    const s = this.value;
    if (wasUsdc !== isUsdcPair(s)) s.execution = wasUsdc ? 'basic' : 'public';
    s.quote = null; s.estimateValidUntil = null; s.error = swapInputError(s, this.provider.fixture);
    s.errorCode = '';
    s.phase = s.error ? 'QUOTE_ERROR' : s.amount ? 'INPUT_VALID' : 'IDLE';
    this.emit();
  }
  // Ends the open work: the wait, the expiry and any answer in flight. Returns the new revision.
  drop() {
    for (const name of ['typing', 'expiry']) {
      this.clock.clear(this.timers[name]); this.timers[name] = null;
    }
    return ++this.revision;
  }
  begin(patch) {
    const revision = this.drop();
    this.applyInput(patch);
    return revision;
  }
  async update(patch) { await this.request(this.begin(patch)); }
  async chooseExecution(mode) {
    if (this.value.live || !nearExecutionMode(mode)) return false;
    this.value.execution = mode;
    await this.update();
    return true;
  }
  // Typing: the input shows at once and the quote request waits for the last key.
  type(amount) {
    const revision = this.begin({ amount });
    if (this.value.error || !this.value.amount) return;
    this.timers.typing = this.clock.set(() => { void this.request(revision); }, SWAP_TYPING_MS);
  }
  async request(revision) {
    const s = this.value;
    if (revision !== this.revision || s.error || !s.amount) return;
    s.phase = 'QUOTING'; this.emit();
    try {
      const quote = await this.provider.previewQuote({ originAssetId: s.from,
        destinationAssetId: s.to, amountAtomic: String(swapAtomic(s.amount, swapAsset(s.from))),
        slippageBps: s.slippageBps });
      if (revision !== this.revision) return;
      s.quote = quote; s.phase = 'QUOTE_READY';
      // A demo quote is no price, so it does not age.
      if (quote.source !== 'demo') {
        s.estimateValidUntil = this.clock.now() + SWAP_QUOTE_TTL_MS;
        this.timers.expiry = this.clock.set(() => this.expire(revision), SWAP_QUOTE_TTL_MS);
      }
    } catch (error) {
      if (revision !== this.revision) return;
      s.error = this.failure(error);
      s.errorCode = error.code;
      s.phase = 'QUOTE_ERROR';
    }
    this.emit();
  }
  failure(error) {
    if (error.code !== 'too-low') return error.message;
    const from = swapAsset(this.value.from);
    return 'NEAR Intents needs at least ' + swapDecimal(error.minAmount, from) + ' ' + from.symbol
      + ' for this route.';
  }
  expire(revision) {
    this.timers.expiry = null;
    if (revision === this.revision) this.stale(OLD_QUOTE);
  }
  reverse() { return this.update({ from: this.value.to, to: this.value.from }); }
  stale(message = CLEARED_QUOTE) {
    this.drop();
    Object.assign(this.value, { quote: null, estimateValidUntil: null, phase: 'QUOTE_STALE',
      error: message, errorCode: '' });
    this.emit();
  }
  review() {
    if (!this.value.quote || this.value.phase !== 'QUOTE_READY') return false;
    this.value.phase = 'REVIEW_OPEN'; this.value.swapError = ''; this.emit(); return true;
  }
  cancelReview() {
    if (this.value.phase === 'REVIEW_OPEN') { this.value.phase = 'REVIEW_CANCELLED'; this.emit(); }
  }
  resume() {
    if (this.value.phase === 'REVIEW_CANCELLED') { this.value.phase = 'QUOTE_READY'; this.emit(); }
  }
  // The live swap: one active receipt at a time, optionally saved by the encrypted journal.
  // It lives apart from the quote: the expiry of
  // the quote, typing and stale() keep it. Only closeSwap() ends it. `where` holds the payout
  // address (recipient), the name of the wallet and the refund address. `group` marks
  // a SOL deposit which needs wallet approvals rather than a separate outside payment.
  async openSwap(where = {}) {
    const s = this.value;
    if (!canOpenSwap(s, where, this.journal)) return false;
    const from = swapAsset(s.from).key;
    const asking = { asking: true };
    s.live = asking; s.swapError = ''; this.emit();
    const ask = swapAsk(s, from, where);
    const swap = await this.provider.openSwap(ask).catch((error) => error);
    if (s.live !== asking) return false;
    if (swap instanceof Error) return this.swapFailed(this.failure(swap));
    const problem = swapReplyProblem(swap, ask);
    if (problem) return this.swapFailed(problem);
    s.live = fundedLive(swap, from, where, this.clock.now(), this.journal);
    s.live.routeChoice = ask.confidentiality;
    await this.keepSwap(s.live);
    if (s.live?.swap !== swap) return false;
    this.startLiveDeadline(s, swap);
    this.emit();
    void this.readSwap(s.live);
    return true;
  }
  startLiveDeadline(s, swap) {
    // The page must hide the address at the deadline, also when no read falls on it.
    const left = Math.max(0, Date.parse(swap.deadline) - this.clock.now());
    s.live.end = this.clock.set(() => this.emit(), left);
    if (s.phase === 'REVIEW_OPEN') s.phase = 'QUOTE_READY';
  }
  // Resume tracking only. A fresh provider response must verify the saved route before
  // the page exposes a deposit address or enables any existing payment action.
  restoreLegacySwap(value) {
    if (this.value.live) return false;
    let record;
    try { record = readSwapRecovery(value); } catch { return false; }
    const live = liveOf(record.swap, record.from, record.group, record.wallet);
    Object.assign(live, { restored: true, verified: false, savedProgress: record.progress });
    if (record.proposalId) live.proposal = { id: record.proposalId };
    else if (record.proposalPending) live.proposal = { busy: true, recovering: true };
    this.value.live = live;
    const from = SWAP_ASSETS.find((a) => a.key === record.from);
    const to = SWAP_ASSETS.find((a) => a.key === swapDestination(live));
    Object.assign(this.value, { from: from.id, to: to.id,
      amount: swapDecimal(record.swap.amountIn, from) });
    const left = Math.max(0, Date.parse(record.swap.deadline) - this.clock.now());
    live.end = this.clock.set(() => this.emit(), left);
    this.emit();
    void this.readSwap(live);
    return true;
  }
  swapFailed(message) {
    Object.assign(this.value, { live: null, swapError: message });
    this.emit();
    return false;
  }
  // Reads the state until it is final. An error doubles the wait, up to SWAP_STATUS_MAX_MS.
  async readSwap(live) {
    this.clock.clear(live.timer);
    live.timer = null;
    const read = (live.read ?? 0) + 1;
    live.read = read;
    const current = () => this.value.live === live && live.read === read;
    try {
      const status = await this.provider.swapStatus(live.swap.depositAddress);
      if (!current()) return;
      applySwapStatus(live, status, this.clock.now());
    } catch {
      if (!current()) return;
      Object.assign(live, { statusError: STATUS_DOWN,
        wait: Math.min(live.wait * 2, SWAP_STATUS_MAX_MS) });
    }
    this.scheduleSwapRead(live);
    await this.keepSwap(live);
    if (!current()) return;
    this.emit();
  }
  scheduleSwapRead(live) {
    if (SWAP_FINAL.includes(live.status?.status)) {
      this.clock.clear(live.end);
    } else {
      const late = this.clock.now() >= Date.parse(live.swap.deadline);
      live.timer = this.clock.set(() => { void this.readSwap(live); },
        late ? SWAP_STATUS_MAX_MS : live.wait);
    }
  }
  async keepSwap(live) {
    if (!this.journal || !live?.swap || live.restored) return true;
    try {
      const record = swapRecordOf(live);
      if (!record) throw new Error('Invalid recovery receipt');
      await this.journal.save(record);
      live.saved = true; live.storageError = '';
      return true;
    } catch {
      live.storageError = "This swap could not be saved. Keep this page open and copy its " +
        "recovery receipt. Funding is paused until saving works.";
      return false;
    }
  }
  restoreSwap(value) {
    const record = readSwapRecord(value);
    if (!record) return this.restoreLegacySwap(value);
    if (this.value.live) return false;
    const live = liveOf(record.swap, record.from, record.group, record.wallet);
    Object.assign(live, record, { saved: true, hidden: false });
    if (swapDestination(live) === 'usdc') {
      this.drop();
      live.status = null;
      const from = SWAP_ASSETS.find((a) => a.key === live.from);
      const to = SWAP_ASSETS.find((a) => a.key === 'usdc');
      Object.assign(this.value, { from: from.id, to: to.id, quote: null, phase: 'IDLE',
        estimateValidUntil: null, error: '', errorCode: '',
        amount: swapDecimal(live.swap.amountIn, from) });
    }
    this.value.live = live;
    live.end = this.clock.set(() => this.emit(), Math.max(0,
       Date.parse(live.swap.deadline) - this.clock.now()));
    this.emit();
    void this.readSwap(live);
    return true;
  }
  /** True when the deadline of the open swap has passed and NEAR Intents saw no deposit. */
  swapExpired() {
    const live = this.value.live;
    if (!live?.swap || this.clock.now() < Date.parse(live.swap.deadline)) return false;
    return SWAP_WAITING.includes(live.status?.status ?? 'unknown');
  }
  closeSwap() {
    if (this.journal && this.value.live?.swap && !this.value.live.restored) {
      return this.hideSavedSwap(this.value.live);
    }
    this.clearLive();
  }
  async hideSavedSwap(live) {
    live.hidden = true;
    if (!await this.keepSwap(live)) { live.hidden = false; this.emit(); return false; }
    if (this.value.live === live) this.clearLive();
    return true;
  }
  clearLive() {
    this.clock.clear(this.value.live?.timer);
    this.clock.clear(this.value.live?.end);
    Object.assign(this.value, { live: null, swapError: '' });
    this.emit();
  }
}
