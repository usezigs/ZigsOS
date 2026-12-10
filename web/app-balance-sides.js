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
  plainRead, plainShown, sharedMakePublic, sharedReady, sharedRead, sharedTools, solBalance, solOn, solUsdcUnits,
  solPortfolioHolding,
} from "./app-sol.js";
import { state, ui } from "./app-state.js";
import { sweepPart } from "./app-sweep.js";
import { groupTaddress, readTaddressBalance, taddressBalance } from "./app-taddress.js";
import { portfolioMoney } from "./portfolio-model.js";
import { formatUsdcUnits } from "./shielded-assets.js";
import { swapAtomic, swapDecimal } from "./swap-model.js";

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
}, items.map(([id, text]) => el("button", {
  class: "receive-tab" + (current === id ? " is-active" : ""), type: "button",
  "data-key": key + "-" + id, "aria-pressed": String(current === id), onclick: () => choose(id),
}, text)));

/** The Total / Private / Public switch of the balance card. */
export const sideSwitch = () => segment("Balance shown", SIDES, balanceSide(), chooseSide,
  "balance-side");

// The public ZEC address is read once for each address; the dialog reads it again on request.
const asked = new Set();
function publicZec() {
  const t = groupTaddress();
  if (!t.address) return { amount: 0, note: t.error || null, ready: false };
  const key = state.gid + ":" + t.address, b = taddressBalance();
  if (!b && !asked.has(key)) { asked.add(key); void readTaddressBalance(t.address); }
  if (!b) return { amount: null, note: "Reading the public ZEC balance", ready: true };
  if (b.error) return { amount: null, note: "Public ZEC balance unavailable", ready: true };
  return { amount: b.zat / 1e8, note: null, ready: true };
}

function zecSides() {
  const c = curChain(), b = c?.bal ? balanceNow(c.bal) : null, pub = publicZec();
  return { asset: "zec", unit: "ZEC", priv: b ? (b.spendable + b.pending) / 1e8 : null,
    pub: pub.amount, note: pub.note };
}

function publicSolana(asset, read) {
  const row = read?.rows?.[asset];
  return row?.state === "ready" ? row.amount : row?.state === "off" ? "0" : null;
}

function solanaSides(asset) {
  const unit = asset.toUpperCase(), plain = plainShown(), shared = plain ? null : sharedRead();
  const pubText = plain ? publicSolana(asset, plainRead())
    : shared ? publicSolana(asset, shared) : "0";
  const privText = plain ? "0" : asset === "sol" ? solBalance()?.split(" ")[0]
    : formatUsdcUnits(solUsdcUnits());
  return { asset, unit, priv: plain ? 0 : solOn() ? solPortfolioHolding(asset).amount : null,
    pub: pubText == null ? null : Number(pubText), privText, pubText, note: null };
}

/** The sides of one asset: {asset, unit, priv, pub, note}. An amount is null while unknown. */
export const assetSides = (asset) => (asset === "zec" ? zecSides() : solanaSides(asset));

const shownAssets = () => (globalThis.zigsPrivateSession && !globalThis.zigsPrivateSession.solana
  ? ["zec"] : ["zec", "sol", "usdc"]);
const amountText = (n, unit) => (n == null ? "—"
  : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 9 }) + " " + unit);
const isPortfolio = () => netName(state.g) === "mainnet" && !globalThis.zigsPrivateSession;

// The dollar value of one side of the wallet, or null when an amount or a price is unknown.
function sideValue(side) {
  const prices = portfolioSnapshot().prices ?? {};
  let value = 0;
  for (const asset of shownAssets()) {
    const amount = assetSides(asset)[side];
    if (amount == null) return null;
    if (amount === 0) continue;
    const usd = prices[asset]?.usd;
    if (!Number.isFinite(usd)) return null;
    value += amount * usd;
  }
  return value;
}

const shortNumber = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2, maximumFractionDigits: 9,
});
const shortNum = (n) => (n == null ? "—" : shortNumber.format(n));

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
function plainSplit(priv, pub, unknown) {
  if (unknown) return unknown;
  if (pub == null || priv == null) return "Balance split unavailable";
  if (pub === 0) return priv === 0 ? "" : "Everything is private";
  return priv === 0 ? "Everything is public" : null;
}

/** The split of the whole wallet under the balance: a bar and a legend, or one sentence. */
export function walletSplit() {
  const zec = assetSides("zec"), dollars = isPortfolio();
  const priv = dollars ? sideValue("priv") : zec.priv;
  const pub = dollars ? sideValue("pub") : zec.pub;
  const words = plainSplit(priv, pub, zec.pub == null ? zec.note : null);
  if (words === "") return null;
  const show = (n) => (dollars ? portfolioMoney(n) : amountText(n, "ZEC"));
  return el("div", { class: "side-split wallet-side-split", "data-key": "wallet-side-split" },
    words ? el("span", { class: "side-words" }, words)
      : [splitBar(priv, pub), legend(show(priv), show(pub))]);
}

const SIDE_TITLE = { private: "Private balance", public: "Public balance" };

/** The balance card content for the Private or Public position, or null for Total. */
export function sideHero() {
  const side = balanceSide();
  if (side === "total") return null;
  const key = side === "private" ? "priv" : "pub";
  const value = isPortfolio() ? portfolioMoney(sideValue(key))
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
  const state = pub > 0 && priv > 0 ? "mixed" : pub > 0 ? "all-public" : "all-private";
  return el("div", {
    class: "side-split asset-side-split",
    "data-key": "asset-side-" + asset,
    "data-privacy-state": state,
  },
  privacyDonut(priv, pub),
  legend(shortNum(s.privText ?? s.priv), shortNum(s.pubText ?? s.pub)),
  splitBar(s.priv, s.pub));
}

/**
 * The amount of one asset row for the chosen position. `privateNode` is the amount that the row
 * already shows; `unitAmount(text, unit)` builds another one in the same size.
 */
export function rowAmount(asset, privateNode, unitAmount) {
  const s = assetSides(asset), side = balanceSide();
  if (asset !== "zec" && side === "total") {
    if (plainShown() || !s.pub) return privateNode;
    const scale = { decimals: asset === "sol" ? 9 : 6 };
    const priv = swapAtomic(s.privText, scale), pub = swapAtomic(s.pubText, scale);
    return priv == null || pub == null ? privateNode : unitAmount(swapDecimal(priv + pub, scale), s.unit);
  }
  const fixed = (n) => String(Number(n.toFixed(9)));
  if (side === "public") return s.pub == null
    ? el("span", { class: "asset-balance unknown" }, "Unavailable") : unitAmount(s.pubText ?? fixed(s.pub), s.unit);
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
  return el("button", { "data-glass": "button", class: "btn", type: "button",
    "data-key": "overview-move", "data-motion-press": "", "aria-haspopup": "dialog",
    "aria-label": on ? "Make private" : "Make public", title: on ? "Make private"
      : "Make public", onclick: () => openMove() }, icon(on ? "security" : "unshield"),
  el("span", { class: "overview-action-label" }, on ? "Make private" : "Make public"));
}

/** The inline Make private and Make public buttons of an asset row. */
export function rowMove(asset) {
  if (globalThis.zigsPrivateSession) return null;
  const s = assetSides(asset);
  const privWhy = s.pub == null ? s.note || "Public balance unavailable."
    : s.pub > 0 ? capability(asset, "private").why
    : "No public " + s.unit + " to make private.";
  const pubWhy = s.priv == null ? "Private balance unavailable."
    : s.priv > 0 ? capability(asset, "public").why
    : "No private " + s.unit + " to make public.";
  return el("div", { class: "asset-side-actions" },
    el("button", { class: "btn sm asset-move-btn", type: "button",
      "data-key": "asset-make-private-" + asset, "aria-haspopup": "dialog",
      "aria-label": "Make private",
      disabled: !!privWhy, title: privWhy || "Make " + s.unit + " private",
      onclick: () => openMove(asset, "private", true) },
    icon("security"), el("span", { class: "asset-move-label" }, "Make private")),
    el("button", { class: "btn sm asset-move-btn", type: "button",
      "data-key": "asset-make-public-" + asset, "aria-haspopup": "dialog",
      "aria-label": "Make public",
      disabled: !!pubWhy, title: pubWhy || "Make " + s.unit + " public",
      onclick: () => openMove(asset, "public", true) },
    icon("unshield"), el("span", { class: "asset-move-label" }, "Make public")));
}

const DISCLOSURE = {
  private: "This move is public. The chain shows the amount leaving your public address. "
    + "After that, the funds are private.",
  public: "This move is public. The chain shows the amount and the public address that "
    + "receives it.",
};

const moveBox = (label, text) => el("div", { class: "move-box" },
  el("span", { class: "label" }, label), el("strong", {}, text));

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
