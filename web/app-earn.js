// Private-asset Earn workspace: Phase 1 live RHEA Finance (ZcashFi) ZEC supply
// with 2-of-3 FROST approval handoff, plus Phase 2 (Templar) & Phase 3 (Zenrock).
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { state, ui } from "./app-state.js";
import { icon } from "./app-icons.js";
import { portfolioSnapshot } from "./app-portfolio.js";
import { render } from "./app-loop.js";
import { openSend } from "./app-send.js";
import { netName } from "./app-chain.js";
import {
  EARN_STATUS_LABELS,
  estimateYearlyZec,
  fallbackEarnMarkets,
  fetchEarnMarkets,
  formatApy,
  formatZecTvl,
  loadEarnPositions,
  removeEarnPosition,
  saveEarnPosition,
  updateEarnPositionStatus,
  validateEarnDeposit,
} from "./earn-model.js";

const PRINCIPLES = [
  ["approvals", "Multi-device approval",
    "Every deposit goes through your wallet's FROST approval rule."],
  ["key", "Keys stay on your devices",
    "Zigs never holds your funds or your RHEA Multi-Chain Lending Account."],
  ["lock", "Isolated privacy boundary",
    "Shielded ZEC funds an isolated lending account—never linked to your Zigs history."],
];

const NOTIFY_KEY = "zigs.earn.notify";
const earnState = {
  data: fallbackEarnMarkets(),
  loaded: false,
  loading: false,
  drawerOpen: false,
  address: "",
  amount: "",
  error: "",
};

function loadNotify() {
  try { return new Set(JSON.parse(localStorage.getItem(NOTIFY_KEY) || "[]")); }
  catch { return new Set(); }
}

function toggleNotify(id) {
  const set = loadNotify();
  if (set.has(id)) set.delete(id); else set.add(id);
  try { localStorage.setItem(NOTIFY_KEY, JSON.stringify([...set])); } catch {}
  render();
}

function refreshMarkets(force = false) {
  if (earnState.loading || (earnState.loaded && !force)) return;
  earnState.loading = true;
  fetchEarnMarkets().then((data) => {
    earnState.data = data;
    earnState.loaded = true;
    earnState.loading = false;
    render();
  });
}

function fmtBalance(amount) {
  if (amount == null) return "—";
  return fmtZec(Math.round(amount * 1e8));
}

function startRheaDeposit(market, balanceZec) {
  const network = state.g ? netName(state.g) : "mainnet";
  const check = validateEarnDeposit({
    address: earnState.address,
    amount: earnState.amount,
    balanceZec,
    network,
  });
  if (!check.ok) {
    earnState.error = check.error;
    render();
    return;
  }
  earnState.error = "";
  saveEarnPosition(state.gid, {
    id: "rhea-" + Date.now(),
    protocol: market.protocol,
    asset: "zec",
    amountZec: check.amountZec,
    depositAddress: check.address,
    apyAtDeposit: market.metrics?.supplyApyPct ?? null,
    status: "pending_approval",
    createdAt: Date.now(),
  });
  openSend({
    pay: [{ k: ++ui.payKey, to: check.address, amt: String(check.amountZec), memo: "" }],
    note: "Zigs Earn · RHEA ZcashFi deposit",
    priority: false,
    sendFor: null,
    after: null,
    sendZecSide: "private",
  });
  earnState.drawerOpen = false;
  earnState.amount = "";
  render();
}

function metricCell(label, value) {
  return el("div", { class: "earn-metric" },
    el("span", { class: "earn-bal-label" }, label),
    el("strong", { class: "fig" }, value));
}

function rheaDepositDrawer(market, balanceZec) {
  if (!earnState.drawerOpen) return null;
  const est = estimateYearlyZec(earnState.amount, market.metrics?.supplyApyPct);
  const setPct = (ratio) => {
    if (balanceZec == null || balanceZec <= 0) return;
    earnState.amount = (Math.floor(balanceZec * ratio * 1e4) / 1e4).toString();
    earnState.error = "";
    render();
  };
  return el("div", { class: "earn-drawer" },
    el("p", { class: "small muted" },
      "1. Open ",
      el("a", { href: market.launchUrl, target: "_blank", rel: "noopener noreferrer" },
        "x.rhea.finance ↗"),
      " with a passkey to get your RHEA ZcashFi deposit address. 2. Paste it below to "
      + "approve a shielded ZEC deposit with your devices."),
    el("label", { class: "earn-field" },
      el("span", { class: "small" }, "RHEA ZcashFi ZEC deposit address"),
      el("input", {
        type: "text",
        value: earnState.address,
        placeholder: "u1… or t1… deposit address from x.rhea.finance",
        oninput: (e) => { earnState.address = e.target.value; earnState.error = ""; },
      })),
    el("label", { class: "earn-field" },
      el("span", { class: "small" }, "Amount (ZEC)"),
      el("div", { class: "earn-amt-row" },
        el("input", {
          type: "number",
          step: "any",
          min: "0",
          value: earnState.amount,
          placeholder: "0.00",
          oninput: (e) => { earnState.amount = e.target.value; earnState.error = ""; render(); },
        }),
        el("button", { class: "btn sm", type: "button", onclick: () => setPct(0.25) }, "25%"),
        el("button", { class: "btn sm", type: "button", onclick: () => setPct(0.5) }, "50%"),
        el("button", { class: "btn sm", type: "button", onclick: () => setPct(0.99) }, "Max"))),
    est != null ? el("p", { class: "small muted" },
      "Est. base yield at current rate: ~", est.toFixed(6), " ZEC / year (variable).") : null,
    earnState.error ? el("p", { class: "small earn-error", role: "alert" }, earnState.error) : null,
    el("p", { class: "small muted" }, market.privacyNote),
    el("div", { class: "earn-drawer-actions" },
      el("button", {
        class: "btn sm earn-cta-btn",
        type: "button",
        disabled: !state.g,
        onclick: () => startRheaDeposit(market, balanceZec),
      }, state.g ? "Review & Approve with FROST" : "Open a wallet first"),
      el("button", {
        class: "btn sm",
        type: "button",
        onclick: () => { earnState.drawerOpen = false; earnState.error = ""; render(); },
      }, "Cancel")));
}

function liveRheaCard(market, balanceZec) {
  const m = market.metrics;
  return el("article", { class: "earn-card earn-card-live", "data-in-view": "1" },
    el("div", { class: "earn-card-top" },
      el("span", { class: "pa-coin" }, icon("zec")),
      el("div", { class: "earn-card-title" },
        el("h3", {}, market.protocol),
        el("span", { class: "small muted" }, market.rail)),
      el("span", { class: "earn-pill " + (market.live ? "is-live" : "") },
        market.live ? "Phase 1 · Live" : "Connecting…")),
    el("p", { class: "small muted earn-card-copy" }, market.summary),
    el("div", { class: "earn-metrics-grid" },
      metricCell("Base Supply Rate", formatApy(m?.supplyApyPct)),
      metricCell("Total Supplied", formatZecTvl(m?.suppliedZec)),
      metricCell("Max Borrow LTV", m ? m.maxLtvPct + "%" : "70%"),
      metricCell("Your Shielded ZEC", fmtBalance(balanceZec))),
    el("div", { class: "earn-card-foot" },
      el("button", {
        class: "btn sm earn-cta-btn",
        type: "button",
        onclick: () => { earnState.drawerOpen = !earnState.drawerOpen; render(); },
      }, earnState.drawerOpen ? "Hide Deposit Form" : "Supply Shielded ZEC"),
      el("a", {
        class: "btn sm",
        href: market.launchUrl,
        target: "_blank",
        rel: "noopener noreferrer",
      }, "Open x.rhea.finance ↗")),
    rheaDepositDrawer(market, balanceZec));
}

function upcomingCard(market, notified) {
  return el("article", { class: "earn-card", "data-in-view": "1" },
    el("div", { class: "earn-card-top" },
      el("span", { class: "pa-coin" }, icon("zec")),
      el("div", { class: "earn-card-title" },
        el("h3", {}, market.protocol),
        el("span", { class: "small muted" }, "Phase " + market.phase + " · " + market.rail))),
    el("p", { class: "small muted earn-card-copy" }, market.summary),
    el("p", { class: "small muted" }, market.privacyNote),
    el("div", { class: "earn-card-foot" },
      el("span", { class: "small muted" }, market.assetLabel),
      el("button", {
        class: "btn sm earn-notify-btn" + (notified ? " is-notified" : ""),
        type: "button",
        "aria-pressed": String(notified),
        onclick: () => toggleNotify(market.id),
      }, notified ? "Notified ✓" : "Notify me")));
}

function positionRow(pos) {
  const nextStatus = pos.status === "pending_approval" ? "deposited"
    : pos.status === "deposited" ? "settled" : null;
  const nextLabel = pos.status === "pending_approval" ? "Mark earning"
    : pos.status === "deposited" ? "Mark withdrawn" : null;
  return el("div", { class: "earn-pos-row" },
    el("div", {},
      el("strong", {}, pos.amountZec + " ZEC · " + pos.protocol),
      el("p", { class: "small muted" },
        (EARN_STATUS_LABELS[pos.status] || pos.status)
        + " · " + pos.depositAddress.slice(0, 12) + "…" + pos.depositAddress.slice(-6))),
    el("div", { class: "earn-pos-actions" },
      nextStatus ? el("button", {
        class: "btn sm",
        type: "button",
        onclick: () => { updateEarnPositionStatus(state.gid, pos.id, nextStatus); render(); },
      }, nextLabel) : null,
      el("button", {
        class: "btn sm",
        type: "button",
        onclick: () => { removeEarnPosition(state.gid, pos.id); render(); },
      }, "Dismiss")));
}

function positionsSection() {
  const positions = loadEarnPositions(state.gid);
  if (!positions.length) return null;
  return el("section", { class: "card pa-card earn-positions", "aria-label": "Tracked Earn deposits" },
    el("div", { class: "pa-card-head" },
      el("h2", {}, "Your tracked Earn positions"),
      el("span", { class: "small muted" }, "Stored locally in this browser")),
    el("div", { class: "earn-pos-list" }, positions.map(positionRow)));
}

export function earnView() {
  refreshMarkets(false);
  const snap = state.g ? portfolioSnapshot() : { holdings: [] };
  const byId = new Map(snap.holdings.map((h) => [h.asset, h.amount]));
  const zecBal = byId.get("zec") ?? null;
  const notified = loadNotify();
  const markets = earnState.data?.markets || [];
  const rhea = markets.find((m) => m.id === "rhea-zec");
  const upcoming = markets.filter((m) => m.id !== "rhea-zec");

  return el("section", {
    class: "pa-page earn-page", id: "panel-earn", "data-key": "panel-earn",
    tabindex: "-1", "aria-labelledby": "earn-page-title",
  },
  el("header", { class: "earn-hero card" },
    el("div", { class: "earn-hero-copy" },
      el("span", { class: "earn-eyebrow" },
        el("span", { class: "earn-dot", "aria-hidden": "true" }),
        "Phase 1 Live · Zcash Yield"),
      el("h1", { id: "earn-page-title" }, "Earn on your private Zcash"),
      el("p", { class: "small muted" },
        "Supply shielded ZEC via RHEA Finance (ZcashFi) under your normal 2-of-3 FROST "
        + "approval rule—with Templar isolated borrowing and Zenrock zenZEC next.")),
    el("div", { class: "earn-hero-actions" },
      el("button", {
        class: "btn sm",
        type: "button",
        onclick: () => refreshMarkets(true),
      }, earnState.loading ? "Refreshing…" : "Refresh rates"),
      el("button", {
        class: "btn sm",
        type: "button",
        onclick: () => { ui.tab = "portfolio"; render(); },
      }, icon("portfolio"), "View Portfolio"))),
  rhea ? el("section", { class: "earn-section", "aria-labelledby": "earn-live-heading" },
    el("div", { class: "pa-card-head" },
      el("h2", { id: "earn-live-heading" }, "Live Zcash Yield"),
      el("span", { class: "small muted" }, "On-chain rate from NEAR mainnet")),
    liveRheaCard(rhea, zecBal)) : null,
  positionsSection(),
  el("section", { class: "earn-section", "aria-labelledby": "earn-roadmap-heading" },
    el("div", { class: "pa-card-head" },
      el("h2", { id: "earn-roadmap-heading" }, "Next Zcash Earn phases"),
      el("span", { class: "small muted" }, "Saved locally in this browser")),
    el("div", { class: "earn-grid earn-grid-two" },
      upcoming.map((item) => upcomingCard(item, notified.has(item.id))))),
  el("section", { class: "card pa-card earn-principles", "aria-labelledby": "earn-rules-heading" },
    el("h2", { id: "earn-rules-heading" }, "How Zigs Earn protects your assets"),
    el("div", { class: "earn-principles-grid" },
      PRINCIPLES.map(([glyph, title, body]) => el("div", { class: "earn-principle-col" },
        el("span", { class: "earn-principle-icon", "aria-hidden": "true" }, icon(glyph)),
        el("strong", {}, title),
        el("p", { class: "small muted" }, body))))));
}
