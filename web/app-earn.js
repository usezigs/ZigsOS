// White-labeled Zigs Earn workspace: interactive SVG yield simulator, segmented
// vault stage, visual confidential routing diagram, and native FROST handoff.
import { clearEarnQuote, earnQuoteActions, zecReserve } from "./app-earn-quote.js";
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { state, ui } from "./app-state.js";
import { icon } from "./app-icons.js";
import { portfolioSnapshot } from "./app-portfolio.js";
import { focusAfter, render } from "./app-loop.js";
import { positionsSection, reviewEarnDeposit } from "./app-earn-notes.js";
import { netName } from "./app-chain.js";
import { creditCockpitView } from "./app-earn-credit.js";
import { composableCockpitView } from "./app-earn-composable.js";
import { clearStakeQuote, solCockpitView } from "./app-earn-sol.js";
import { solUsdCockpitView } from "./app-earn-sol-usd.js";
import { confidentialCockpitView } from "./app-earn-confidential.js";
import { capacityRing, hapticTap, scrubbableChart } from "./app-earn-fx.js";
import {
  EARN_HORIZONS,
  EARN_OPTION_PROFILES,
  MARKET_REFRESH_MS,
  marketFresh,
  earnHeadline,
  estimateYieldZec,
  formatProjection,
  fallbackEarnMarkets,
  fetchEarnMarkets,
  formatApy,
  formatZecTvl,
  projectionSeries,
  requestVaultRoute,
  validateBoundVaultRoute,
} from "./earn-model.js";

const PRESETS = [5, 25, 100];
const ROUTE_STEPS = [
  ["01", "approvals", "Shielded Wallet", "Approved locally by your devices"],
  ["02", "lock", "Private Routing", "Uses a separate deposit address"],
  ["03", "key", "Isolated Vault", "Withdrawals depend on available liquidity"],
];
const SOL_ROUTE_STEPS = [
  ["01", "lock", "Private Ring Exit", "A separate address receives a standard amount of SOL"],
  ["02", "approvals", "Stake SOL", "The pool reinvests rewards automatically"],
  ["03", "key", "Staking balance", "The value of your share can rise or fall"],
];
const USD_ROUTE_STEPS = [
  ["01", "lock", "Standard amount", "USDC leaves through a separate address"],
  ["02", "approvals", "Vault Share Mint", "You receive shares with a variable USDC value"],
  ["03", "key", "Ring-Shielded Shares", "Withdrawal timing depends on available cash"],
];
const CONF_ROUTE_STEPS = [
  ["01", "lock", "Local ZK Proof", "Devices prove balance without revealing amount"],
  ["02", "approvals", "Encrypted Vault State", "The design aims to conceal changes in value"],
  ["03", "key", "Silent Private Exit", "Principal and yield return inside your Private Ring"],
];

const earnState = {
  data: null,
  checkedAt: 0,
  failed: false,
  loading: false,
  activeId: "zigs-zec-yield",
  horizonId: "1y",
  simAmount: 25,
};

let marketTimer;

function refreshVisibleMarkets() {
  if (ui.tab === "earn" && !document.hidden && document.getElementById("panel-earn")) render();
}

document.addEventListener("visibilitychange", refreshVisibleMarkets);

function refreshMarkets(force = false) {
  clearTimeout(marketTimer);
  if (document.hidden) return;
  const untilRefresh = earnState.checkedAt + MARKET_REFRESH_MS - Date.now();
  const expiry = Date.parse(earnState.data?.updatedAt) + 2 * MARKET_REFRESH_MS;
  const untilExpiry = expiry - Date.now();
  if (earnState.loading || (!force && untilRefresh > 0)) {
    const delay = earnState.loading ? Infinity : untilRefresh;
    const next = untilExpiry > 0 ? Math.min(untilExpiry, delay) : delay;
    if (Number.isFinite(next)) marketTimer = setTimeout(refreshVisibleMarkets, next);
    return;
  }
  earnState.loading = true;
  if (untilExpiry > 0) marketTimer = setTimeout(refreshVisibleMarkets, untilExpiry);
  if (force) render();
  fetchEarnMarkets().then((data) => {
    earnState.checkedAt = Date.now();
    earnState.failed = !marketFresh(data);
    if (!earnState.failed) earnState.data = data;
    earnState.loading = false;
    refreshVisibleMarkets();
  });
}

function marketStatus(fresh) {
  const { data, loading, checkedAt, failed } = earnState;
  const updated = data ? "Updated " + new Date(data.updatedAt).toLocaleString() + ". " : "";
  const checked = checkedAt ? "Checked " + new Date(checkedAt).toLocaleTimeString() + ". " : "";
  if (loading) return updated + "Checking markets…";
  if (!fresh || failed) {
    const reason = data && !fresh ? "Rates expired. " : "Market update unavailable. ";
    return updated + checked + reason + "Select Refresh to try again.";
  }
  return updated + "Estimates can change. Examples use illustrative rates.";
}

function fmtBalance(amount) {
  if (amount == null) return "—";
  return fmtZec(Math.round(amount * 1e8));
}

function activeHorizon() {
  return EARN_HORIZONS.find((h) => h.id === earnState.horizonId) || EARN_HORIZONS[2];
}

function requestYieldRoute() {
  return requestVaultRoute({
    endpoint: "/earn/yield/route",
    strategyId: "zigs-zec-yield",
    amountZec: earnState.simAmount,
    network: state.g ? netName(state.g) : "mainnet",
  });
}

function submitVaultDeposit(market, balanceZec, route) {
  const network = state.g ? netName(state.g) : "mainnet";
  const check = validateBoundVaultRoute({
    route,
    strategyId: "zigs-zec-yield",
    amountZec: earnState.simAmount,
    balanceZec,
    network,
  });
  if (!check.ok) return check.error;
  const pos = {
    id: "zigs-earn-" + check.quoteId,
    title: market.title,
    asset: "zec",
    amountZec: check.amountZec,
    depositAddress: check.address,
    apyAtDeposit: market.metrics?.supplyApyPct ?? null,
    status: "draft",
    createdAt: Date.now(),
  };
  reviewEarnDeposit(pos, "Zigs Earn · Shielded ZEC Yield · #" + check.quoteId.slice(0, 8));
}

function riskMeter(score) {
  return el("div", { class: "earn-risk-meter", "aria-hidden": "true" },
    [1, 2, 3, 4, 5].map((i) => el("span", {
      class: "earn-risk-seg" + (i <= score ? " is-on is-lvl-" + score : ""),
    })));
}

function optionIntelSection(market) {
  const p = EARN_OPTION_PROFILES[market.id];
  if (!p) return null;
  return el("section", { class: "earn-intel-grid", "aria-label": "Yield, risk, and privacy" },
    el("article", { class: "earn-intel-card card" },
      el("div", { class: "earn-intel-top" },
        el("span", { class: "earn-bal-label" }, "HOW IT WORKS"),
        el("span", { class: "earn-pill" }, "Risk model")),
      el("strong", {}, p.yieldTitle),
      el("p", { class: "small muted" }, p.yieldNote)),
    el("article", { class: "earn-intel-card card" },
      el("div", { class: "earn-intel-top" },
        el("span", { class: "earn-bal-label" }, "RISK PROFILE"),
        riskMeter(p.riskScore)),
      el("strong", {}, p.riskLabel),
      el("p", { class: "small muted" }, p.riskNote)),
    el("article", { class: "earn-intel-card card" },
      el("div", { class: "earn-intel-top" },
        el("span", { class: "earn-bal-label" }, "PRIVACY BOUNDARY"),
        el("span", { class: "earn-pill" }, p.privacyTier)),
      el("strong", {}, "What others may see"),
      el("p", { class: "small muted" }, p.privacyNote)));
}

export function closeEarnQuotes() {
  clearStakeQuote();
  clearEarnQuote();
}

function selectVault(id) {
  if (earnState.activeId === id) return;
  earnState.activeId = id;
  closeEarnQuotes();
  render();
}

function moveVault(event, markets, index) {
  const count = markets.length;
  const keys = {
    Home: 0, End: count - 1,
    ArrowLeft: (index + count - 1) % count, ArrowRight: (index + 1) % count,
  };
  if (!Object.hasOwn(keys, event.key)) return;
  event.preventDefault();
  const next = markets[keys[event.key]].id;
  if (next === earnState.activeId) return;
  focusAfter("earn-tab-" + next, true);
  selectVault(next);
}

function vaultTabs(markets, active) {
  return el("div", { class: "earn-tabs", role: "tablist", "aria-label": "Yield vaults" },
    markets.map((m, index) => {
      const selected = m.id === active.id;
      const { rate, badge } = earnHeadline(m);
      return el("button", {
        class: "earn-tab" + (selected ? " is-active" : ""),
        type: "button",
        role: "tab",
        id: "earn-tab-" + m.id,
        "data-key": "earn-tab-" + m.id,
        tabindex: selected ? "0" : "-1",
        "aria-controls": "earn-vault",
        "aria-selected": String(selected),
        onkeydown: event => moveVault(event, markets, index),
        onclick: () => { hapticTap(10); selectVault(m.id); },
      },
      el("div", { class: "earn-tab-top" },
        el("span", { class: "earn-tab-title" }, m.title),
        selected ? icon("check") : null),
      el("div", { class: "earn-tab-bot" },
        el("strong", { class: "earn-tab-rate fig" },
          rate === "—" ? earnState.loading ? "Checking" : "No rate" : rate),
        el("span", { class: "earn-tab-badge" }, badge)));
    }));
}

function projectionChart(amountZec, apyPct, horizon) {
  const series = projectionSeries(amountZec, apyPct, horizon.days, 24);
  return scrubbableChart({
    series,
    width: 460,
    height: 148,
    gradId: "earnAreaGrad",
    horizonLabel: horizon.label,
  });
}

function visualizerPane(market) {
  const m = market.metrics;
  const horizon = activeHorizon();
  const apy = Number.isFinite(m?.supplyApyPct) ? m.supplyApyPct : null;
  const earned = apy != null ? estimateYieldZec(earnState.simAmount, apy, horizon.days) : null;
  const totalOut = earned == null ? "—" : formatProjection(earnState.simAmount + earned, "ZEC");
  const availZec = Number.isFinite(m?.suppliedZec) && Number.isFinite(m?.borrowedZec)
    ? Math.max(0, m.suppliedZec - m.borrowedZec) : null;
  return el("div", { class: "earn-viz-pane" },
    el("div", { class: "earn-viz-head" },
      el("div", {},
        el("span", { class: "earn-bal-label" }, "Variable yield · APY"),
        el("div", { class: "earn-apy-row" },
          el("strong", { class: "earn-apy-big fig" }, formatApy(m?.supplyApyPct)),
          el("span", { class: "earn-pill " + (market.live ? "is-live" : "") },
            apy == null ? "Rate unavailable" : market.live ? "Variable" : "Example"))),
      el("div", { class: "earn-horizon-pills" },
        EARN_HORIZONS.map((h) => el("button", {
          class: "earn-h-pill" + (h.id === horizon.id ? " is-active" : ""),
          "aria-pressed": String(h.id === horizon.id),
          type: "button",
          onclick: () => { earnState.horizonId = h.id; render(); },
        }, h.label)))),
    apy == null ? el("p", { class: "small muted" }, "Projection unavailable until a rate arrives.")
      : projectionChart(earnState.simAmount, apy, horizon),
    el("div", { class: "earn-viz-stats" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Projected (" + horizon.label + ")"),
        el("strong", { class: "fig earn-accent" },
          formatProjection(earned, "ZEC", true))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Est. Ending Balance"),
        el("strong", { class: "fig" }, totalOut)),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Available Liquidity"),
        el("div", { class: "earn-ring-val" },
          availZec != null && m.suppliedZec > 0
            ? capacityRing(100 * availZec / m.suppliedZec, "var(--ok)") : null,
          el("strong", { class: "fig" }, availZec == null ? "Unknown" : formatZecTvl(availZec))),
        el("span", { class: "small muted" }, "Total supplied · " + formatZecTvl(m?.suppliedZec))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Collateral Capacity"),
        el("div", { class: "earn-ring-val" },
          m?.maxLtvPct == null ? null : capacityRing(m.maxLtvPct, "var(--accent)"),
          el("strong", { class: "fig" }, m?.maxLtvPct == null ? "—" : m.maxLtvPct + "% LTV")))));
}

function depositCockpit(market, balanceZec) {
  const maxSlider = Math.max(250, Math.ceil(balanceZec || 0), Math.ceil(earnState.simAmount));
  const setAmt = (val) => {
    earnState.simAmount = Math.max(0, Number(val) || 0);
    clearEarnQuote();
    render();
  };
  return el("div", { class: "earn-cockpit-pane" },
    el("div", { class: "earn-cockpit-head" },
      el("span", { class: "earn-bal-label" }, "DEPOSIT AMOUNT"),
      el("span", { class: "small muted", "data-balance": balanceZec != null ? "" : null },
        "Available: " + fmtBalance(balanceZec))),
    el("div", { class: "earn-amount-box" },
      el("span", { class: "pa-coin" }, icon("zec")),
      el("input", {
        class: "earn-amount-input fig",
        "data-key": "earn-amount-input",
        type: "number",
        step: "any",
        min: "0",
        value: String(earnState.simAmount),
        "aria-label": "ZEC deposit amount",
        oninput: (e) => setAmt(e.target.value),
      }),
      el("span", { class: "earn-unit" }, "ZEC")),
    el("input", {
      class: "earn-slider",
      "data-key": "earn-amount-slider",
      type: "range",
      min: "0",
      max: String(maxSlider),
      step: "any",
      value: String(earnState.simAmount),
      "aria-valuetext": fmtBalance(earnState.simAmount),
      "aria-label": "Adjust ZEC deposit amount",
      oninput: (e) => setAmt(e.target.value),
    }),
    el("div", { class: "earn-preset-row" },
      PRESETS.map((n) => el("button", {
        class: "earn-preset" + (earnState.simAmount === n ? " is-active" : ""),
        "aria-pressed": String(earnState.simAmount === n),
        type: "button",
        onclick: () => setAmt(n),
      }, n + " ZEC")),
      el("button", {
        class: "earn-preset",
        type: "button",
        disabled: balanceZec == null || balanceZec <= 0,
        onclick: () => setAmt(Math.floor((balanceZec || 0) * 9900) / 10000),
      }, "Use 99%")),
    zecReserve(balanceZec, earnState.simAmount),
    el("div", { class: "earn-summary-list" },
      el("div", { class: "earn-sum-row" },
        el("span", { class: "muted" }, "Privacy isolation"),
        el("strong", {}, "Isolated Vault")),
      el("div", { class: "earn-sum-row" },
        el("span", { class: "muted" }, "Authorization"),
        el("strong", {}, "Your device approval rule")),
      el("div", { class: "earn-sum-row" },
        el("span", { class: "muted" }, "Withdrawals"),
        el("strong", {}, "Depends on pool liquidity and network settlement"))),
    earnQuoteActions({
      market, strategyId: market.id, title: market.title,
      amount: earnState.simAmount + " ZEC",
      requestLabel: "Request quote for " + earnState.simAmount + " ZEC",
      reviewLabel: "Review deposit in Send",
      fetchQuote: requestYieldRoute,
      submit: route => submitVaultDeposit(market, balanceZec, route),
    }));
}

const PIPELINE_MAP = {
  "zigs-sol-yield": { heading: "Ring-to-Ring private staking flow", steps: SOL_ROUTE_STEPS },
  "zigs-sol-usd": { heading: "Ring-shielded dollar vault flow", steps: USD_ROUTE_STEPS },
  "zigs-sol-confidential": { heading: "Proposed vault design", steps: CONF_ROUTE_STEPS },
};

function privacyPipeline(active) {
  const cfg = PIPELINE_MAP[active?.id] || { heading: "Confidential yield flow", steps: ROUTE_STEPS };
  return el("section", { class: "earn-pipeline card", "aria-label": "How private yield works" },
    el("div", { class: "pa-card-head" },
      el("h2", {}, cfg.heading),
      el("span", { class: "small muted" }, "Amounts and timing may be observable")),
    el("div", { class: "earn-pipe-grid" },
      cfg.steps.map(([num, glyph, title, body]) => el("div", { class: "earn-pipe-node" },
        el("div", { class: "earn-pipe-top" },
          el("span", { class: "earn-pipe-num fig" }, num),
          el("span", { class: "earn-principle-icon", "aria-hidden": "true" }, icon(glyph))),
        el("strong", {}, title),
        el("p", { class: "small muted" }, body)))));
}

function activeCockpit(active, { zecBal, solBal, usdcBal, zecPrice }) {
  if (active.id === "zigs-zec-yield") {
    return el("div", { class: "earn-cockpit-grid" },
      visualizerPane(active),
      depositCockpit(active, zecBal));
  }
  if (active.id === "zigs-zec-credit") return creditCockpitView(active, zecBal, zecPrice);
  if (active.id === "zigs-sol-yield") return solCockpitView(active, solBal);
  if (active.id === "zigs-sol-usd") return solUsdCockpitView(active, usdcBal);
  if (active.id === "zigs-sol-confidential") return confidentialCockpitView(active);
  return composableCockpitView(active, zecBal);
}

export function earnView() {
  refreshMarkets(false);
  const snap = state.g ? portfolioSnapshot() : { holdings: [], prices: {} };
  const byId = new Map(snap.holdings.map((h) => [h.asset, h.amount]));
  const zecBal = byId.get("zec") ?? null;
  const solBal = byId.get("sol") ?? null;
  const usdcBal = byId.get("usdc") ?? null;
  const fresh = marketFresh(earnState.data);
  const markets = (fresh ? earnState.data : fallbackEarnMarkets()).markets;
  const active = markets.find((m) => m.id === earnState.activeId) || markets[0];
  const zecPrice = snap.prices?.zec?.usd;
  return el("section", {
    class: "pa-page earn-page", id: "panel-earn", "data-key": "panel-earn",
    tabindex: "-1", "aria-labelledby": "earn-page-title",
  },
  el("header", { class: "earn-stage-head" },
    el("div", { class: "earn-hero-copy" },
      el("span", { class: "earn-eyebrow" },
        el("span", { class: "earn-dot", "aria-hidden": "true" }),
        "Zigs Private Yield & Credit"),
      el("h1", { id: "earn-page-title" }, "Earn and borrow"),
      el("p", { class: "small muted" },
        "Compare estimates before fees. Actual returns can be negative."),
      el("p", { class: "small muted", role: "status" }, marketStatus(fresh))),
    el("div", { class: "earn-hero-right" },
      el("div", { class: "earn-hero-actions" },
        el("button", {
          class: "btn sm",
          type: "button",
          "data-key": "earn-refresh",
          disabled: earnState.loading,
          onclick: () => { hapticTap(8); refreshMarkets(true); },
        }, earnState.loading ? "Syncing…" : "Refresh"),
        el("button", {
          class: "btn sm",
          type: "button",
          onclick: () => { hapticTap(8); ui.tab = "portfolio"; render(); },
        }, icon("portfolio"), "Portfolio")))),
  active ? vaultTabs(markets, active) : el("p", { class: "small muted", role: "status" },
    earnState.loading ? "Checking markets…" : "Markets unavailable. Select Refresh to try again."),
  active ? el("section", {
    class: "earn-cockpit card", role: "tabpanel",
    id: "earn-vault", "aria-labelledby": "earn-tab-" + active.id,
  },
    active.id === "zigs-zec-credit" && !zecPrice
      ? el("p", { class: "earn-price-note" }, "ZEC price unavailable. This simulation assumes $50 per ZEC.")
      : null,
    activeCockpit(active, { zecBal, solBal, usdcBal, zecPrice })) : null,
  active ? optionIntelSection(active) : null,
  positionsSection(),
  active ? privacyPipeline(active) : null);
}
