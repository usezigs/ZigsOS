// Phase S1 UI: Shielded SOL Yield cockpit (100% white-labeled).
// Live Solana staking pool metrics, quantized privacy buckets, scrubbable
// projection curve, and verified Private Ring route guard.
import { el } from "./app-dom.js";
import { showBanner, state } from "./app-state.js";
import { chooseEarnWallet, quoteScope } from "./app-earn-quote.js";
import { icon } from "./app-icons.js";
import { focusAfter, render } from "./app-loop.js";
import { hapticTap, scrubbableChart } from "./app-earn-fx.js";
import {
  EARN_HORIZONS,
  SOL_PRIVACY_BUCKETS,
  estimateYieldZec,
  formatProjection,
  formatApy,
  formatSolTvl,
  isQuantizedSolBucket,
  projectionSeries,
  requestSolRoute,
  saveEarnPosition,
  validateSolVaultRoute,
} from "./earn-model.js";

const DEFAULT_SOL_STRATS = [
  {
    id: "sol-basket",
    label: "Multi-Validator Basket",
    estApyPct: 6.52,
    tvlSol: null,
    riskLevel: "low",
    summary: "Diversified validator basket that compounds silently inside your private balance.",
  },
  {
    id: "sol-core",
    label: "Core Liquid Stake",
    estApyPct: 6.1,
    tvlSol: null,
    riskLevel: "low",
    summary: "Validator earnings include fees from ordering transactions.",
  },
  {
    id: "sol-zerofee",
    label: "0% validator commission",
    estApyPct: 5.88,
    tvlSol: null,
    riskLevel: "low",
    summary: "Network and exit fees still apply.",
  },
];

const solState = {
  strategyId: "sol-basket",
  horizonId: "1y",
  amountSol: 10,
  confirmOpen: false,
  request: null,
  error: "",
};

function fmtSolBal(sol) {
  if (sol == null || !Number.isFinite(Number(sol))) return "—";
  return Number(sol).toLocaleString("en-US", { maximumFractionDigits: 4 }) + " SOL";
}

function activeHorizon() {
  return EARN_HORIZONS.find((h) => h.id === solState.horizonId) || EARN_HORIZONS[2];
}

function activeStrategy(market) {
  const list = market.metrics?.strategies?.length ? market.metrics.strategies : DEFAULT_SOL_STRATS;
  return list.find((s) => s.id === solState.strategyId) || list[0];
}

export function clearStakeQuote() {
  clearQuote();
  solState.confirmOpen = false;
}

function clearQuote() {
  clearTimeout(solState.request?.timer);
  solState.request = null;
  solState.error = "";
}

function watchDeadline(request) {
  const remaining = Number(request.route.expiresAtMs) - Date.now();
  if (remaining > 0) {
    request.timer = setTimeout(() => watchDeadline(request), Math.min(remaining, 2_147_483_647));
    return;
  }
  if (request !== solState.request) return;
  clearQuote();
  solState.error = "This quote expired. Request a new quote to save a draft.";
  if (document.activeElement?.dataset.key === "sol-stake-save") {
    focusAfter("sol-stake-refresh", true, { scroll: true });
  }
  render();
}

async function requestShieldedSolRoute(strategy, scope) {
  if (solState.request?.pending) return;
  clearQuote();
  const request = { gid: state.gid, scope, pending: true };
  solState.request = request;
  render();
  const out = await requestSolRoute({
    strategyId: strategy.id,
    amountSol: solState.amountSol,
    network: "mainnet",
  });
  if (request !== solState.request) return;
  request.pending = false;
  if (request.gid !== state.gid) clearQuote();
  else if (out.ok) {
    request.route = out.route;
    watchDeadline(request);
  } else solState.error = out.error;
  render();
}

function checkedQuote(strategy, balanceSol) {
  return validateSolVaultRoute({
    route: solState.request?.gid === state.gid ? solState.request?.route : null,
    strategyId: strategy.id, amountSol: solState.amountSol, balanceSol,
  });
}

function submitSolYield(market, strategy, balanceSol) {
  const check = checkedQuote(strategy, balanceSol);
  if (!check.ok) {
    clearQuote();
    solState.error = check.error;
    render();
    return;
  }
  solState.error = "";
  const saved = saveEarnPosition(state.gid, {
    id: "zigs-sol-" + check.quoteId,
    title: market.title + " · " + strategy.label,
    asset: "sol",
    amountZec: check.amountSol,
    depositAddress: check.address,
    apyAtDeposit: strategy.estApyPct,
    status: "draft",
    createdAt: Date.now(),
  });
  if (!saved) {
    solState.error = "Couldn’t save the draft. Check browser storage and try again.";
    render();
    return;
  }
  showBanner("ok", "Draft saved on this device. No funds moved.");
  clearQuote();
  solState.confirmOpen = false;
  render();
}

function solVisualizer(market, strategy) {
  const horizon = activeHorizon();
  const earned = estimateYieldZec(solState.amountSol, strategy.estApyPct, horizon.days);
  const totalOut = earned == null ? "—" : formatProjection(solState.amountSol + earned, "SOL");
  const series = projectionSeries(solState.amountSol, strategy.estApyPct, horizon.days, 24);
  return el("div", { class: "earn-viz-pane" },
    el("div", { class: "earn-viz-head" },
      el("div", {},
        el("span", { class: "earn-bal-label" }, "Estimated staking APY"),
        el("div", { class: "earn-apy-row" },
          el("strong", { class: "earn-apy-big fig" }, formatApy(strategy.estApyPct)),
          el("span", { class: "earn-pill" }, strategy.rateFromFeed ? "Estimate" : "Example"))),
      el("div", { class: "earn-horizon-pills" },
        EARN_HORIZONS.map((h) => el("button", {
          class: "earn-h-pill" + (h.id === horizon.id ? " is-active" : ""),
          "aria-pressed": String(h.id === horizon.id),
          type: "button",
          onclick: () => { hapticTap(6); solState.horizonId = h.id; render(); },
        }, h.label)))),
    scrubbableChart({
      series,
      width: 460,
      height: 140,
      gradId: "earnSolGrad",
      horizonLabel: horizon.label,
      unit: "SOL",
    }),
    el("div", { class: "earn-viz-stats" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Projected (" + horizon.label + ")"),
        el("strong", { class: "fig earn-accent" },
          formatProjection(earned, "SOL", true))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Est. Ending Balance"),
        el("strong", { class: "fig" }, totalOut)),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Pool size"),
        el("strong", { class: "fig" }, formatSolTvl(strategy.tvlSol))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Rewards"),
        el("strong", { class: "fig" }, "Reinvested automatically"))));
}

function stakingSummary(strategy, quote) {
  const deadline = new Date(quote.expiresAtMs).toISOString();
  return el("div", { class: "earn-summary-list" },
    el("div", { class: "earn-sum-row" },
      el("span", { class: "muted" }, "Verified pool"),
      el("strong", {}, strategy.label)),
    el("div", { class: "earn-sum-row" },
      el("span", { class: "muted" }, "Quote expires"),
      el("time", { class: "fig", datetime: deadline }, deadline.replace("T", " ").replace("Z", " UTC"))),
    el("div", { class: "earn-sum-row" },
      el("span", { class: "muted" }, "Quote reference"),
      el("bdi", { class: "mono", dir: "ltr" }, quote.quoteId)),
    el("div", { class: "earn-sum-row" },
      el("span", { class: "muted" }, "Solana destination"),
      el("bdi", { class: "mono", dir: "ltr" }, quote.address)));
}

function solControls(market, strategy, balanceSol) {
  const list = market.metrics?.strategies?.length ? market.metrics.strategies : DEFAULT_SOL_STRATS;
  const scope = quoteScope(market, strategy.id, solState.amountSol);
  if (solState.request && solState.request.scope !== scope) clearQuote();
  const quote = solState.request?.route && checkedQuote(strategy, balanceSol);
  const pending = !!solState.request?.pending;
  const error = quote?.error || solState.error;
  const quantized = isQuantizedSolBucket(solState.amountSol);
  const setAmt = (v) => {
    solState.amountSol = Math.max(0, Number(v) || 0);
    clearQuote();
    render();
  };
  return el("div", { class: "earn-cockpit-pane" },
    el("div", { class: "earn-cockpit-head" },
      el("span", { class: "earn-bal-label" }, "SHIELDED STAKING POOL"),
      el("span", { class: "small muted", "data-balance": balanceSol != null ? "" : null },
        "Private SOL: " + fmtSolBal(balanceSol))),
    el("div", { class: "earn-strat-list" },
      list.map((s) => el("button", {
        class: "earn-strat-btn" + (s.id === strategy.id ? " is-active" : ""),
        "aria-pressed": String(s.id === strategy.id),
        type: "button",
        onclick: () => {
          hapticTap(10);
          solState.strategyId = s.id;
          clearQuote();
          render();
        },
      },
      el("div", { class: "earn-strat-top" },
        el("strong", {}, s.label),
        el("span", { class: "fig earn-accent" },
          s.rateFromFeed ? "" : "Example ", formatApy(s.estApyPct))),
      el("span", { class: "small muted" }, s.summary)))),
    el("div", { class: "earn-amount-box" },
      el("span", { class: "pa-coin" }, icon("sol")),
      el("input", {
        class: "earn-amount-input fig",
        "data-key": "sol-earn-amount",
        type: "number",
        step: "any",
        min: "0",
        value: String(solState.amountSol),
        "aria-label": "Shielded SOL staking amount",
        oninput: (e) => setAmt(e.target.value),
      }),
      el("span", { class: "earn-unit" }, "SOL")),
    el("div", { class: "earn-preset-row" },
      SOL_PRIVACY_BUCKETS.map((n) => el("button", {
        class: "earn-preset" + (solState.amountSol === n ? " is-active" : ""),
        "aria-pressed": String(solState.amountSol === n),
        type: "button",
        onclick: () => { hapticTap(8); setAmt(n); },
      }, n + " SOL"))),
    el("p", { class: "small " + (quantized ? "earn-accent" : "muted") },
      quantized
        ? "Standard amounts help deposits look alike. Timing can still reveal connections."
        : "A custom amount can be easier to recognize."),
    !state.g ? chooseEarnWallet()
      : solState.confirmOpen ? el("div", { class: "earn-inline-route" },
      quote?.ok ? stakingSummary(strategy, quote)
        : pending ? el("p", { class: "small muted", role: "status" },
          "Checking the staking pool, destination and quote deadline…") : null,
      error ? el("p", { class: "small earn-error", role: "alert" }, error) : null,
      el("div", { class: "earn-drawer-actions" },
        quote?.ok ? el("button", {
          class: "btn sm earn-cta-btn earn-cta-full",
          "data-key": "sol-stake-save",
          type: "button",
          disabled: !state.g,
          onclick: () => submitSolYield(market, strategy, balanceSol),
        }, "Save stake draft on this device")
          : el("button", {
            class: "btn sm earn-cta-btn earn-cta-full",
            type: "button",
            "data-key": "sol-stake-refresh",
            disabled: pending,
            onclick: () => requestShieldedSolRoute(strategy, scope),
          }, pending ? "Checking quote…" : "Request a new quote"),
        el("button", {
          class: "btn sm",
          type: "button",
          onclick: () => {
            solState.confirmOpen = false;
            clearQuote();
            render();
          },
        }, "Back")))
      : el("button", {
        class: "btn sm earn-cta-btn earn-cta-full",
        type: "button",
        onclick: () => {
          hapticTap(10);
          solState.confirmOpen = true;
          requestShieldedSolRoute(strategy, scope);
        },
      }, "Request quote for " + solState.amountSol + " SOL"));
}

export function solCockpitView(market, balanceSol) {
  const strategy = activeStrategy(market);
  return el("div", { class: "earn-cockpit-grid" },
    solVisualizer(market, strategy),
    solControls(market, strategy, balanceSol));
}
