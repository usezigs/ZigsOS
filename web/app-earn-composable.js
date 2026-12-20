// White-labeled Zigs Composable Yield Vault interactive cockpit (Phase 3):
// multi-strategy allocator, live SVG projection curve, disposable sub-account
// isolation indicator, and native FROST approval handoff.
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { showBanner, state, ui } from "./app-state.js";
import { icon } from "./app-icons.js";
import { render } from "./app-loop.js";
import { openSend } from "./app-send.js";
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
  saveEarnPosition,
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
  confirmOpen: false,
  requestingRoute: false,
  boundRoute: null,
  error: "",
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

async function requestStrategyRoute(strategy) {
  if (compState.requestingRoute) return;
  compState.requestingRoute = true;
  compState.boundRoute = null;
  compState.error = "";
  render();
  const out = await requestComposableRoute({
    strategyId: strategy.id,
    amountZec: compState.amountZec,
    network: state.g ? netName(state.g) : "mainnet",
  });
  if (out.ok) compState.boundRoute = out.route;
  else compState.error = out.error;
  compState.requestingRoute = false;
  render();
}

function submitComposableDeposit(market, strategy, balanceZec) {
  const network = state.g ? netName(state.g) : "mainnet";
  const check = validateBoundVaultRoute({
    route: compState.boundRoute,
    strategyId: strategy.id,
    amountZec: compState.amountZec,
    balanceZec,
    network,
  });
  if (!check.ok) {
    compState.error = check.error;
    render();
    return;
  }
  compState.error = "";
  const gid = state.gid;
  const pos = {
    id: "zigs-comp-" + check.quoteId,
    title: market.title + " · " + strategy.label,
    asset: "zec",
    amountZec: check.amountZec,
    depositAddress: check.address,
    apyAtDeposit: strategy.estApyPct,
    status: "pending_approval",
    createdAt: Date.now(),
  };
  if (!saveEarnPosition(gid, pos)) {
    showBanner("bad", "Couldn’t save the local Earn note. You can still review the transfer.");
  }
  openSend({
    pay: [{ k: ++ui.payKey, to: check.address, amt: String(check.amountZec), memo: "" }],
    note: "Zigs Composable Vault · " + strategy.label + " · #" + check.quoteId.slice(0, 8),
    priority: false,
    sendFor: null,
    after: null,
    sendZecSide: "private",
  });
  compState.boundRoute = null;
  compState.confirmOpen = false;
  render();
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
    compState.boundRoute = null;
    compState.error = "";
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
          compState.boundRoute = null;
          compState.error = "";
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
      }, "≈99%")),
    compState.confirmOpen ? el("div", { class: "earn-inline-route" },
      compState.boundRoute ? el("div", { class: "earn-summary-list" },
        el("div", { class: "earn-summary-row" },
          el("span", { class: "muted" }, "Verified strategy"),
          el("strong", {}, strategy.label)),
        el("div", { class: "earn-summary-row" },
          el("span", { class: "muted" }, "Bound route quote"),
          el("strong", { class: "fig" }, "#" + compState.boundRoute.quoteId.slice(0, 10))))
        : el("p", { class: "small muted" },
          compState.requestingRoute
            ? "Verifying isolated strategy route and quote deadline…"
            : "Every deployment requires a server-verified route bound to your exact strategy and amount."),
      compState.error ? el("p", { class: "small earn-error", role: "alert" }, compState.error)
        : null,
      el("div", { class: "earn-drawer-actions" },
        compState.boundRoute ? el("button", {
          class: "btn sm earn-cta-btn earn-cta-full",
          type: "button",
          disabled: !state.g,
          onclick: () => submitComposableDeposit(market, strategy, balanceZec),
        }, state.g ? "Review allocation in Send" : "Open a wallet to deploy")
          : el("button", {
            class: "btn sm earn-cta-btn earn-cta-full",
            type: "button",
            disabled: compState.requestingRoute,
            onclick: () => requestStrategyRoute(strategy),
          }, compState.requestingRoute ? "Verifying Route…" : "Verify Strategy Route"),
        el("button", {
          class: "btn sm",
          type: "button",
          onclick: () => {
            compState.confirmOpen = false;
            compState.boundRoute = null;
            compState.error = "";
            render();
          },
        }, "Back")))
      : el("button", {
        class: "btn sm earn-cta-btn earn-cta-full",
        type: "button",
        onclick: () => {
          hapticTap(10);
          compState.confirmOpen = true;
          requestStrategyRoute(strategy);
        },
      }, "Request quote for " + compState.amountZec + " ZEC"));
}

export function composableCockpitView(market, balanceZec) {
  const strategy = activeStrategy(market);
  return el("div", { class: "earn-cockpit-grid" },
    compVisualizer(market, strategy),
    compControls(market, strategy, balanceZec));
}
