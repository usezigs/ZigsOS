// The private and public side of each asset on Overview: the switch of the balance card, the split
// line of each asset row and the dialog that moves funds between the sides. Presentation only:
// each amount comes from the existing reads, and a move runs the existing flow of its asset.
import { balanceNow, curChain, netName } from "./app-chain.js";
import { el } from "./app-dom.js";
import { icon } from "./app-icons.js";
import { render } from "./app-loop.js";
import { portfolioSnapshot } from "./app-portfolio.js";
import { openMakePublicZec } from "./app-send.js";
import {
  plainRead, plainShown, sharedMakePublic, sharedReady, sharedRead, sharedTools, solMode, solOn,
  solPortfolioHolding,
} from "./app-sol.js";
import { state, ui } from "./app-state.js";
import { sweepPart } from "./app-sweep.js";
import {
  groupTaddress, observeTaddressBalance, readTaddressBalance, taddressBalance,
} from "./app-taddress.js";
import { portfolioBalanceCurrent, portfolioMoney, publicSolanaHolding, valuePortfolio }
  from "./portfolio-model.js";

const SIDES = [["total", "Total"], ["private", "Private"], ["public", "Public"]];
const KEY = "zf-balance-side";
let remembered = false;

export function balanceSide() {
  return "total";
}

function chooseSide(id) {
  ui.balanceSide = id;
  try { globalThis.localStorage.setItem(KEY, id); } catch { /* no storage */ }
  render();
}

const segment = (label, items, current, choose, key) => el("div", {
  class: "receive-tabs side-switch", role: "group", "aria-label": label,
  "data-motion-selection": key,
}, el("span", { hidden: true, "data-motion-marker": "", "aria-hidden": "true" }),
items.map(([id, text]) => el("button", {
  class: "receive-tab" + (current === id ? " is-active" : ""), type: "button",
  "data-key": key + "-" + id, "aria-pressed": String(current === id), onclick: () => choose(id),
}, text)));

/** The Total / Private / Public switch of the balance card. */
export const sideSwitch = () => segment("Balance shown", SIDES, balanceSide(), chooseSide,
  "balance-side");

function publicZec() {
  const t = groupTaddress();
  if (!t.address) return { amount: 0, note: t.error || null, ready: false };
  const portfolio = isPortfolio(), b = observeTaddressBalance(t.address, portfolio);
  if (!b) return { amount: null, note: "Reading the public ZEC balance", ready: true };
  if (b.error) return { amount: null, note: "Public ZEC balance unavailable", ready: true };
  if (portfolio && !portfolioBalanceCurrent(b.at, Date.now())) {
    return { amount: null, note: "Public ZEC balance is out of date", ready: true };
  }
  return { amount: b.zat / 1e8, at: b.at, note: null, ready: true, partial: b.more === true };
}

function zecSides() {
  const c = curChain(), b = c?.bal ? balanceNow(c.bal) : null, pub = publicZec();
  return { asset: "zec", unit: "ZEC", priv: b ? (b.spendable + b.pending) / 1e8 : null,
    pub: pub.amount, note: pub.note, publicPartial: pub.partial };
}

function publicSolana(asset, read = plainRead()) {
  const row = read?.rows?.[asset];
  if (row?.state === "ready") return Number(row.amount);
  return row?.state === "off" ? 0 : null;
}

function solanaSides(asset) {
  const unit = asset.toUpperCase();
  if (plainShown()) return { asset, unit, priv: 0, pub: publicSolana(asset), note: null };
  // The public side of a private wallet: 0 until it opens, so that the total stays the private
  // amount, and unknown while a read of an open one has not come.
  const shared = sharedRead();
  return { asset, unit, priv: solOn() ? solPortfolioHolding(asset).amount : null,
    pub: shared ? publicSolana(asset, shared) : 0, note: null };
}

/** The sides of one asset: {asset, unit, priv, pub, note}. An amount is null while unknown. */
export const assetSides = (asset) => (asset === "zec" ? zecSides() : solanaSides(asset));

const shownAssets = () => (globalThis.zigsPrivateSession && !globalThis.zigsPrivateSession.solana
  ? ["zec"] : ["zec", "sol", "usdc"]);
const amountText = (n, unit) => (n == null ? "—"
  : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 9 }) + " " + unit);
const isPortfolio = () => netName(state.g) === "mainnet" && !globalThis.zigsPrivateSession;

// Reuse the chart observations and add the public balances outside the chart's scope.
function walletSideValues(zec) {
  const { holdings, prices, now } = portfolioSnapshot();
  const [privateZec, ...solana] = holdings;
  const plain = solMode() === "plain";
  const shared = !plain && solana.length ? sharedRead() : null;
  const publicSolana = plain ? solana : solana.map(({ asset }) => publicSolanaHolding(shared, asset));
  const publicHolding = { asset: "zec", amount: zec.ready && !zec.partial ? zec.amount : null,
    at: zec.at ?? null };
  const value = (rows) => valuePortfolio(rows, prices ?? {}, now).observation?.value ?? null;
  const note = zec.note || (zec.partial ? "Public ZEC balance is incomplete" : null);
  return { priv: value(plain ? [privateZec] : holdings),
    pub: value([publicHolding, ...publicSolana]), note };
}

const shortNum = (n) => (n == null ? "—"
  : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 9 }));

const splitBar = (priv, pub) => {
  const p = Math.max(priv ?? 0, 0), u = Math.max(pub ?? 0, 0), empty = p === 0 && u === 0;
  return el("span", { class: "side-bar" + (empty ? " is-empty" : ""), "aria-hidden": "true" },
    empty ? el("span", { class: "side-bar-track" }) : [
      p > 0 ? el("span", { class: "side-bar-private", style: "flex-grow:" + p }) : null,
      u > 0 ? el("span", { class: "side-bar-public", style: "flex-grow:" + u }) : null,
    ]);
};

const legend = (priv, pub) => el("span", { class: "side-legend" },
  "Private " + priv,
  el("span", { class: "side-sep", "aria-hidden": "true" }, "·"),
  "Public " + pub);

// One sentence when a side holds nothing or is unknown, else null.
function plainSplit(priv, pub, unknown, dollars) {
  if (unknown) return unknown;
  if (pub == null || priv == null) return "Balance split unavailable";
  if (pub === 0 && priv === 0) return "";
  if (pub === 0) return dollars ? "Everything is private in this total" : "All synced ZEC is private";
  if (priv === 0) return dollars ? "Everything is public in this total" : "All synced ZEC is public";
  return null;
}

/** The split of the whole wallet under the balance: a bar and a legend, or one sentence. */
export function walletSplit() {
  const dollars = isPortfolio(), split = dollars ? walletSideValues(publicZec()) : testnetWalletSplit();
  const { priv, pub, note } = split;
  const words = plainSplit(priv, pub, note, dollars);
  if (words === "") return null;
  const show = (n) => (dollars ? portfolioMoney(n) : amountText(n, "ZEC"));
  return el("div", { class: "side-split wallet-side-split", "data-key": "wallet-side-split" },
    dollars && !words ? el("span", { class: "wallet-side-caption" }, "Wallet balance split") : null,
    words ? el("span", { class: "side-words", "data-split-known": !note && priv != null && pub != null ? "" : null }, words)
      : [splitBar(priv, pub), legend(show(priv), show(pub))]);
}

function testnetWalletSplit() {
  const zec = zecSides();
  const note = zec.publicPartial ? "Public ZEC balance is incomplete"
    : zec.pub == null ? zec.note : null;
  return { ...zec, note };
}

const SIDE_TITLE = { private: "Private balance", public: "Public balance" };

/** The balance card content for the Private or Public position, or null for Total. */
export function sideHero() {
  const side = balanceSide();
  if (side === "total") return null;
  const key = side === "private" ? "priv" : "pub";
  const value = isPortfolio() ? portfolioMoney(walletSideValues(publicZec())[key])
    : amountText(assetSides("zec")[key], "ZEC");
  const other = side === "private" ? "Public funds are not included."
    : "Private funds are not included.";
  return el("div", { class: "side-hero", "data-key": "side-hero" },
    el("h2", { id: "total-balance-title", class: "label" }, SIDE_TITLE[side]),
    el("p", { class: "portfolio-value fig", "data-valuation-state": value === "—" ? "unknown"
      : "known" }, value),
    el("p", { class: "portfolio-network-note" }, other));
}

const privacyDonut = (priv, pub) => {
  const p = Math.max(priv ?? 0, 0), u = Math.max(pub ?? 0, 0), tot = p + u;
  const pct = tot > 0 ? Math.round((p / tot) * 100) : 100;
  return el("span", {
    class: "privacy-donut",
    "aria-hidden": "true",
    style: "--privacy-pct:" + pct + "%",
  });
};

/** The Private / Public readout and two-segment split bar of one asset row. */
export function rowSplit(asset) {
  const s = assetSides(asset);
  const pub = s.pub ?? 0, priv = s.priv ?? 0;
  const known = s.priv != null && s.pub != null;
  const state = !known ? "unavailable" : pub > 0 && priv > 0 ? "mixed" : pub > 0 ? "all-public" : "all-private";
  return el("div", {
    class: "side-split asset-side-split",
    "data-key": "asset-side-" + asset,
    "data-privacy-state": state,
  },
  known ? privacyDonut(priv, pub) : null,
  legend(shortNum(s.priv), shortNum(s.pub)),
  known ? splitBar(s.priv, s.pub) : splitBar(0, 0));
}

/**
 * The amount of one asset row for the chosen position. `privateNode` is the amount that the row
 * already shows; `unitAmount(text, unit)` builds another one in the same size.
 */
export function rowAmount(asset, privateNode, unitAmount) {
  const s = assetSides(asset), side = balanceSide();
  // SOL has 9 decimals, the most of the three assets.
  const fixed = (n) => String(Number(n.toFixed(9)));
  if (side === "public") return s.pub == null
    ? el("span", { class: "asset-balance unknown" }, "Unavailable") : unitAmount(fixed(s.pub), s.unit);
  if (side === "private" && s.priv === 0 && s.pub !== 0) return unitAmount("0", s.unit);
  if (side === "total" && s.pub && s.priv != null) return unitAmount(fixed(s.priv + s.pub), s.unit);
  return privateNode;
}

// What each move does today: the flow that runs it, or the sentence that says why it cannot run.
const NO_SHARED_SOLANA = "The public Solana balance of this wallet is not open on this "
  + "device yet, so there is nothing to move.";
// SOL moves both ways through the public side of a private wallet. USDC has no deposit into the
// private side and no withdrawal to a public address (docs/shared-public-solana.md).
function solanaCapability(asset, dir) {
  if (plainShown() || !sharedReady()) return { why: NO_SHARED_SOLANA };
  if (asset !== "sol") return { why: "Only SOL can move between the private and the public "
    + "balance today. USDC stays on the side that received it." };
  return { flow: dir === "private" ? () => sharedTools("move") : sharedMakePublic };
}
function makePublicZecCapability() {
  if (globalThis.zigsPrivateSession) {
    return { why: "Make public for ZEC is not available in this session mode." };
  }
  const t = groupTaddress();
  if (!t.address) {
    return { why: t.error || "The public ZEC address is ready when each device has opened this "
      + "wallet once." };
  }
  if (!(zecSides().priv > 0)) return { why: "No private ZEC to make public." };
  return {
    flow: () => el("div", { class: "dialog-actions" }, el("button", {
      class: "btn primary", type: "button", "data-key": "move-zec-make-public",
      onclick: () => { closeMove(); openMakePublicZec(t.address); render(); },
    }, "Continue to Make public")),
  };
}
function capability(asset, dir) {
  if (asset !== "zec") return solanaCapability(asset, dir);
  if (dir === "public") return makePublicZecCapability();
  const t = groupTaddress();
  if (!t.address) return { why: t.error || "The public ZEC address is ready when each device "
    + "has opened this wallet once." };
  return { flow: () => sweepPart(t.keys, taddressBalance(),
    () => readTaddressBalance(t.address)) };
}

/** True when the wallet holds public funds that an existing flow can make private. */
const movable = (asset) => (assetSides(asset).pub ?? 0) > 0
  && (asset === "zec" || (asset === "sol" && !plainShown() && sharedReady()));
export const canMakePrivate = () => movable("zec") || movable("sol");

export function openMove(asset = movable("zec") || !movable("sol") ? "zec" : "sol",
  dir = canMakePrivate() ? "private" : "public", focused = false) {
  ui.moveFunds = { gid: state.gid, asset, dir, focused };
  render();
}
export const hasMove = () => !!ui.moveFunds && ui.moveFunds.gid === state.gid;
export const closeMove = () => { ui.moveFunds = null; };

/** The fourth action of the balance card. */
export function moveAction() {
  const on = canMakePrivate();
  return el("button", { "data-glass": "button", class: "btn overview-move", type: "button",
    "data-key": "overview-move", "data-motion-press": "", "aria-haspopup": "dialog",
    "aria-label": on ? "Make private" : "Make public", title: on ? "Make private"
      : "Make public", onclick: () => openMove() }, icon(on ? "security" : "unshield"),
  el("span", { class: "overview-action-label" }, on ? "Make private" : "Make public"));
}

/** The inline Make private and Make public buttons of an asset row. */
export function rowMove(asset) {
  if (globalThis.zigsPrivateSession) return {};
  const s = assetSides(asset);
  const privWhy = s.pub == null ? s.note || "Public balance unavailable."
    : s.pub > 0 ? capability(asset, "private").why
    : "No public " + s.unit + " to make private.";
  const pubWhy = s.priv == null ? "Private balance unavailable."
    : s.priv > 0 ? capability(asset, "public").why
    : "No private " + s.unit + " to make public.";
  const notes = [];
  function move(side, label, glyph, why) {
    const action = label + " " + s.unit + " · Make " + side;
    if (why) {
      const empty = (side === "private" ? s.pub : s.priv) === 0;
      notes.push(el("p", { "data-empty-side": empty ? "" : null }, label + " · " + why));
    }
    return el("button", { class: "btn sm asset-move-btn", type: "button",
      "data-key": "asset-make-" + side + "-" + asset, "aria-haspopup": "dialog",
      "aria-label": action, title: why ? action + " (unavailable)" : action,
      disabled: !!why, onclick: why ? null : () => openMove(asset, side, true) },
    icon(glyph));
  }
  const actions = el("div", { class: "asset-side-actions" },
    move("private", "Shield", "security", privWhy),
    move("public", "Unshield", "unshield", pubWhy));
  return { actions, notes };
}

const DISCLOSURE = {
  private: "This move is public. The chain shows the amount leaving your public address. "
    + "After that, the funds are private.",
  public: "This move is public. The chain shows the amount and the public address that "
    + "receives it.",
};

const moveBox = (label, text) => el("div", { class: "move-box" },
  el("span", { class: "label" }, label), el("strong", { "data-balance": text === "—" ? null : "" }, text));

function moveBody(m) {
  const s = assetSides(m.asset), toPrivate = m.dir === "private";
  const from = toPrivate ? s.pub : s.priv, cap = capability(m.asset, m.dir);
  const boxes = el("div", { class: "move-boxes" },
    moveBox("From " + (toPrivate ? "public" : "private"), amountText(from, s.unit)),
    el("span", { class: "move-arrow", "aria-hidden": "true" }, icon("chevronRight")),
    moveBox("To " + (toPrivate ? "private" : "public"),
      amountText(toPrivate ? s.priv : s.pub, s.unit)));
  if (cap.why) return [boxes, el("p", { class: "callout move-why", role: "status" }, cap.why)];
  const part = cap.flow();
  return [boxes, el("p", { class: "small muted move-disclosure" }, DISCLOSURE[m.dir]),
    m.asset === "zec" && toPrivate ? el("p", { class: "small muted" },
      "The whole public ZEC balance moves in one step and needs " + state.g.t + " of "
      + state.g.n + " devices.") : null,
    part ?? el("p", { class: "callout move-why", role: "status" },
      from ? "Nothing to move right now." : toPrivate ? "No public " + s.unit
        + " to make private." : "No private " + s.unit + " to make public.")];
}

/** The dialog that moves funds between the private and the public side. */
export function moveDialog() {
  const m = ui.moveFunds;
  const set = (patch) => { ui.moveFunds = { ...m, ...patch }; render(); };
  const close = el("button", { class: "icon-btn receive-close-btn", type: "button",
    "aria-label": "Close", "data-first-focus": "", onclick: () => { closeMove(); render(); } },
  icon("close"));
  const title = m.focused
    ? "Make " + m.asset.toUpperCase() + (m.dir === "private" ? " private" : " public")
    : m.dir === "private" ? "Make private" : "Make public";
  return el("div", { class: "dialog move-dialog", role: "dialog", "aria-modal": "true",
    "aria-labelledby": "sides-move-title" },
  el("div", { class: "card-head" },
    el("h2", { id: "sides-move-title", "data-key": "sides-move-title", tabindex: "-1" },
      title), close),
  m.focused ? null : segment("Direction", [["private", "Make private"], ["public", "Make public"]],
    m.dir, (dir) => set({ dir }), "move-dir"),
  m.focused ? null : segment("Asset", shownAssets().map((a) => [a, a.toUpperCase()]), m.asset,
    (asset) => set({ asset }), "move-asset"),
  ...moveBody(m));
}


/** The name of an asset row: "ZEC", "SOL", or "USDC" (both sides are shown in the split bar). */
export function rowTitle(asset) {
  const side = balanceSide(), name = asset.toUpperCase();
  if (side === "public") return "Public " + name;
  return side === "private" ? "Private " + name : name;
}
