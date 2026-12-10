// White-labeled Zigs Composable Yield Vault interactive cockpit (Phase 3):
// multi-strategy allocator, live SVG projection curve, disposable sub-account
// isolation indicator, and native FROST approval handoff.
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { state, ui } from "./app-state.js";
import { icon } from "./app-icons.js";
import { render } from "./app-loop.js";
import { openSend } from "./app-send.js";
import { netName } from "./app-chain.js";
import {
  EARN_HORIZONS,
  buildProjectionPaths,
  estimateYieldZec,
  formatApy,
  formatZecTvl,
  projectionSeries,
  saveEarnPosition,
  validateEarnDeposit,
} from "./earn-model.js";

const SVG_NS = "http://www.w3.org/2000/svg";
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
  address: "",
  error: "",
};

function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  for (const child of children) node.appendChild(child);
  return node;
}

function fmtBalance(amount) {
  if (amount == null) return "—";
  return fmtZec(Math.round(amount * 1e8));
}

function activeHorizon() {
  return EARN_HORIZONS.find((h) => h.id === compState.horizonId) || EARN_HORIZONS[2];
}

function activeStrategy(market) {
  const list = market.metrics?.strategies || DEFAULT_STRATEGIES;
  return list.find((s) => s.id === compState.strategyId) || list[1] || list[0];
}

function projectionSvg(amountZec, apyPct, horizon) {
  const series = projectionSeries(amountZec, apyPct, horizon.days, 18);
  const paths = buildProjectionPaths(series, 460, 132);
  const grad = svgEl("linearGradient", { id: "earnCompGrad", x1: "0", y1: "0", x2: "0", y2: "1" }, [
    svgEl("stop", { offset: "0%", "stop-color": "#38bdf8", "stop-opacity": "0.32" }),
    svgEl("stop", { offset: "100%", "stop-color": "#38bdf8", "stop-opacity": "0.0" }),
  ]);
  const svg = svgEl("svg", {
    class: "earn-chart-svg",
    viewBox: "0 0 460 132",
    preserveAspectRatio: "none",
    role: "img",
    "aria-label": "Projected composable vault growth over " + horizon.label,
  }, [
    svgEl("defs", {}, [grad]),
    svgEl("line", { class: "earn-grid-line", x1: "14", y1: "36", x2: "446", y2: "36" }),
    svgEl("line", { class: "earn-grid-line", x1: "14", y1: "84", x2: "446", y2: "84" }),
    svgEl("path", { d: paths.area, fill: "url(#earnCompGrad)" }),
    svgEl("path", { class: "earn-line-path is-comp", d: paths.line }),
    svgEl("circle", { cx: paths.endX, cy: paths.endY, r: "4.5", fill: "#38bdf8" }),
  ]);
  return el("div", { class: "earn-chart-wrap" }, svg);
}

function submitComposableDeposit(market, strategy, balanceZec) {
  const network = state.g ? netName(state.g) : "mainnet";
  const check = validateEarnDeposit({
    address: compState.address,
    amount: compState.amountZec,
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
    id: "zigs-comp-" + Date.now(),
    title: market.title + " · " + strategy.label,
    asset: "zec",
    amountZec: check.amountZec,
    depositAddress: check.address,
    apyAtDeposit: strategy.estApyPct,
    status: "pending_approval",
    createdAt: Date.now(),
  };
  openSend({
    pay: [{ k: ++ui.payKey, to: check.address, amt: String(check.amountZec), memo: "" }],
    note: "Zigs Composable Vault · " + strategy.label,
    priority: false,
    sendFor: null,
    after: () => { saveEarnPosition(gid, pos); render(); },
    sendZecSide: "private",
  });
  compState.confirmOpen = false;
  render();
}

function compVisualizer(market, strategy) {
  const horizon = activeHorizon();
  const earned = estimateYieldZec(compState.amountZec, strategy.estApyPct, horizon.days);
  const totalOut = earned != null ? (compState.amountZec + earned).toFixed(4) : "—";
  return el("div", { class: "earn-viz-pane" },
    el("div", { class: "earn-viz-head" },
      el("div", {},
        el("span", { class: "earn-bal-label" }, "EST. STRATEGY APY"),
        el("div", { class: "earn-apy-row" },
          el("strong", { class: "earn-apy-big fig" }, formatApy(strategy.estApyPct)),
          el("span", { class: "earn-pill " + (market.live ? "is-live" : "") },
            "Disposable Sub-Account"))),
      el("div", { class: "earn-horizon-pills" },
        EARN_HORIZONS.map((h) => el("button", {
          class: "earn-h-pill" + (h.id === horizon.id ? " is-active" : ""),
          type: "button",
          onclick: () => { compState.horizonId = h.id; render(); },
        }, h.label)))),
    projectionSvg(compState.amountZec, strategy.estApyPct, horizon),
    el("div", { class: "earn-viz-stats" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Projected (" + horizon.label + ")"),
        el("strong", { class: "fig earn-accent" },
          earned != null ? "+" + earned.toFixed(4) + " ZEC" : "—")),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Est. Ending Balance"),
        el("strong", { class: "fig" }, totalOut + " ZEC")),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "1:1 Backed Supply"),
        el("strong", { class: "fig" }, formatZecTvl(market.metrics?.backedSupplyZec))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Sub-Account"),
        el("strong", { class: "fig" }, "Fresh · Retired"))));
}

function compControls(market, strategy, balanceZec) {
  const list = market.metrics?.strategies || DEFAULT_STRATEGIES;
  const setAmt = (v) => {
    compState.amountZec = Math.max(0, Number(v) || 0);
    compState.error = "";
    render();
  };
  return el("div", { class: "earn-cockpit-pane" },
    el("div", { class: "earn-cockpit-head" },
      el("span", { class: "earn-bal-label" }, "STRATEGY ALLOCATION"),
      el("span", { class: "small muted" }, "Available: " + fmtBalance(balanceZec))),
    el("div", { class: "earn-strat-list" },
      list.map((s) => el("button", {
        class: "earn-strat-btn" + (s.id === strategy.id ? " is-active" : ""),
        type: "button",
        onclick: () => { compState.strategyId = s.id; render(); },
      },
      el("div", { class: "earn-strat-top" },
        el("strong", {}, s.label),
        el("span", { class: "fig earn-accent" }, formatApy(s.estApyPct))),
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
        type: "button",
        onclick: () => setAmt(n),
      }, n + " ZEC")),
      el("button", {
        class: "earn-preset",
        type: "button",
        disabled: balanceZec == null || balanceZec <= 0,
        onclick: () => setAmt(Math.floor((balanceZec || 0) * 9900) / 10000),
      }, "Max")),
    compState.confirmOpen ? el("div", { class: "earn-inline-route" },
      el("label", { class: "earn-field" },
        el("span", { class: "small muted" }, "Isolated vault route address"),
        el("input", {
          "data-key": "comp-route-address",
          type: "text",
          value: compState.address,
          placeholder: "u1… or t1… Zigs vault route",
          oninput: (e) => { compState.address = e.target.value; compState.error = ""; },
        })),
      compState.error ? el("p", { class: "small earn-error", role: "alert" }, compState.error)
        : null,
      el("div", { class: "earn-drawer-actions" },
        el("button", {
          class: "btn sm earn-cta-btn earn-cta-full",
          type: "button",
          disabled: !state.g,
          onclick: () => submitComposableDeposit(market, strategy, balanceZec),
        }, state.g ? "Approve Isolated Allocation" : "Open a wallet to deploy"),
        el("button", {
          class: "btn sm",
          type: "button",
          onclick: () => { compState.confirmOpen = false; compState.error = ""; render(); },
        }, "Back")))
      : el("button", {
        class: "btn sm earn-cta-btn earn-cta-full",
        type: "button",
        onclick: () => { compState.confirmOpen = true; render(); },
      }, "Deploy " + compState.amountZec + " ZEC to Isolated Vault"));
}

export function composableCockpitView(market, balanceZec) {
  const strategy = activeStrategy(market);
  return el("div", { class: "earn-cockpit-grid" },
    compVisualizer(market, strategy),
    compControls(market, strategy, balanceZec));
}
