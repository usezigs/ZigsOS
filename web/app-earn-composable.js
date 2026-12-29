// White-labeled Zigs Composable Yield Vault interactive cockpit (Phase 3):
// multi-strategy allocator, live SVG projection curve, disposable sub-account
// isolation indicator, and native FROST approval handoff.
import { clearEarnQuote, earnQuoteActions, zecReserve } from "./app-earn-quote.js";
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { state } from "./app-state.js";
import { icon } from "./app-icons.js";
import { render } from "./app-loop.js";
import { reviewEarnDeposit } from "./app-earn-notes.js";
import { netName } from "./app-chain.js";
import { hapticTap, scrubbableChart } from "./app-earn-fx.js";
import {
  EARN_HORIZONS,
  estimateYieldZec,
  formatProjection,
  formatApy,
  formatZecTvl,
  projectionSeries,
  requestComposableRoute,
  validateBoundVaultRoute,
} from "./earn-model.js";

const PRESETS = [10, 25, 100];
const DEFAULT_STRATEGIES = [
  {
    id: "conservative-lend",
    label: "Conservative Lending",
    estApyPct: 4.2,
    riskLevel: "low",
    summary: "Single-asset ZEC lending pool with minimal impermanent loss.",
  },
  {
    id: "balanced-lp",
    label: "Balanced Liquidity",
    estApyPct: 6.8,
    riskLevel: "moderate",
    summary: "Diversified ZEC liquidity vault with automated fee compounding.",
  },
  {
    id: "zec-btc-pair",
    label: "ZEC / BTC Pair",
    estApyPct: 9.8,
    riskLevel: "elevated",
    summary: "Concentrated ZEC/BTC pool capturing higher swap fees & incentives.",
  },
];

const compState = {
  strategyId: "balanced-lp",
  horizonId: "1y",
  amountZec: 25,
};

function fmtBalance(amount) {
  if (amount == null) return "—";
  return fmtZec(Math.round(amount * 1e8));
}

function activeHorizon() {
  return EARN_HORIZONS.find((h) => h.id === compState.horizonId) || EARN_HORIZONS[2];
}

function activeStrategy(market) {
  const list = market.metrics?.strategies?.length ? market.metrics.strategies : DEFAULT_STRATEGIES;
  return list.find((s) => s.id === compState.strategyId) || list[1] || list[0];
}

function projectionSvg(amountZec, apyPct, horizon) {
  const series = projectionSeries(amountZec, apyPct, horizon.days, 24);
  return scrubbableChart({
    series,
    width: 460,
    height: 140,
    gradId: "earnCompGrad",
    horizonLabel: horizon.label,
  });
}

function requestStrategyRoute(strategy) {
  return requestComposableRoute({
    strategyId: strategy.id,
    amountZec: compState.amountZec,
    network: state.g ? netName(state.g) : "mainnet",
  });
}

function submitComposableDeposit(market, strategy, balanceZec, route) {
  const network = state.g ? netName(state.g) : "mainnet";
  const check = validateBoundVaultRoute({
    route,
    strategyId: strategy.id,
    amountZec: compState.amountZec,
    balanceZec,
    network,
  });
  if (!check.ok) return check.error;
  const pos = {
    id: "zigs-comp-" + check.quoteId,
    title: market.title + " · " + strategy.label,
    asset: "zec",
    amountZec: check.amountZec,
    depositAddress: check.address,
    apyAtDeposit: strategy.estApyPct,
    status: "draft",
    createdAt: Date.now(),
  };
  reviewEarnDeposit(pos, "Zigs Composable Vault · " + strategy.label + " · #" + check.quoteId.slice(0, 8));
}

function compVisualizer(market, strategy) {
  const horizon = activeHorizon();
  const earned = estimateYieldZec(compState.amountZec, strategy.estApyPct, horizon.days);
  const totalOut = earned == null ? "—" : formatProjection(compState.amountZec + earned, "ZEC");
  return el("div", { class: "earn-viz-pane" },
    el("div", { class: "earn-viz-head" },
      el("div", {},
        el("span", { class: "earn-bal-label" }, "EST. STRATEGY APY"),
        el("div", { class: "earn-apy-row" },
          el("strong", { class: "earn-apy-big fig" }, formatApy(strategy.estApyPct)),
          el("span", { class: "earn-pill" }, strategy.rateFromFeed ? "Estimate" : "Example"))),
      el("div", { class: "earn-horizon-pills" },
        EARN_HORIZONS.map((h) => el("button", {
          class: "earn-h-pill" + (h.id === horizon.id ? " is-active" : ""),
          "aria-pressed": String(h.id === horizon.id),
          type: "button",
          onclick: () => { compState.horizonId = h.id; render(); },
        }, h.label)))),
    projectionSvg(compState.amountZec, strategy.estApyPct, horizon),
    el("div", { class: "earn-viz-stats" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Projected (" + horizon.label + ")"),
        el("strong", { class: "fig earn-accent" },
          formatProjection(earned, "ZEC", true))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Est. Ending Balance"),
        el("strong", { class: "fig" }, totalOut)),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "1:1 Backed Supply"),
        el("strong", { class: "fig" }, formatZecTvl(market.metrics?.backedSupplyZec))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Sub-Account"),
        el("strong", { class: "fig" }, "Fresh · Retired"))));
}

function compControls(market, strategy, balanceZec) {
  const list = market.metrics?.strategies?.length ? market.metrics.strategies : DEFAULT_STRATEGIES;
  const setAmt = (v) => {
    compState.amountZec = Math.max(0, Number(v) || 0);
    clearEarnQuote();
    render();
  };
  return el("div", { class: "earn-cockpit-pane" },
    el("div", { class: "earn-cockpit-head" },
      el("span", { class: "earn-bal-label" }, "STRATEGY ALLOCATION"),
      el("span", { class: "small muted", "data-balance": balanceZec != null ? "" : null },
        "Available: " + fmtBalance(balanceZec))),
    el("div", { class: "earn-strat-list" },
      list.map((s) => el("button", {
        class: "earn-strat-btn" + (s.id === strategy.id ? " is-active" : ""),
        "aria-pressed": String(s.id === strategy.id),
        type: "button",
        onclick: () => {
          hapticTap(10);
          compState.strategyId = s.id;
          clearEarnQuote();
          render();
        },
      },
      el("div", { class: "earn-strat-top" },
        el("strong", {}, s.label),
        el("span", { class: "fig earn-accent" },
          s.rateFromFeed ? "" : "Example ", formatApy(s.estApyPct))),
      el("span", { class: "small muted" }, s.summary)))),
    el("div", { class: "earn-amount-box" },
      el("span", { class: "pa-coin" }, icon("zec")),
      el("input", {
        class: "earn-amount-input fig",
        "data-key": "comp-amount-input",
        type: "number",
        step: "any",
        min: "0",
        value: String(compState.amountZec),
        "aria-label": "Composable vault ZEC amount",
        oninput: (e) => setAmt(e.target.value),
      }),
      el("span", { class: "earn-unit" }, "ZEC")),
    el("div", { class: "earn-preset-row" },
      PRESETS.map((n) => el("button", {
        class: "earn-preset" + (compState.amountZec === n ? " is-active" : ""),
        "aria-pressed": String(compState.amountZec === n),
        type: "button",
        onclick: () => setAmt(n),
      }, n + " ZEC")),
      el("button", {
        class: "earn-preset",
        type: "button",
        disabled: balanceZec == null || balanceZec <= 0,
        onclick: () => setAmt(Math.floor((balanceZec || 0) * 9900) / 10000),
      }, "Use 99%")),
    zecReserve(balanceZec, compState.amountZec),
    earnQuoteActions({
      market, strategyId: strategy.id, title: strategy.label,
      amount: compState.amountZec + " ZEC",
      requestLabel: "Request quote for " + compState.amountZec + " ZEC",
      reviewLabel: "Review allocation in Send",
      fetchQuote: () => requestStrategyRoute(strategy),
      submit: route => submitComposableDeposit(market, strategy, balanceZec, route),
    }));
}

export function composableCockpitView(market, balanceZec) {
  const strategy = activeStrategy(market);
  return el("div", { class: "earn-cockpit-grid" },
    compVisualizer(market, strategy),
    compControls(market, strategy, balanceZec));
}
