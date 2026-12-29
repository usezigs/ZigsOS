// White-labeled Zigs Private Dollar Credit interactive cockpit (Phase 2):
// SVG Health Factor gauge, interactive LTV slider, private settlement target,
// and native FROST collateral lock handoff.
import { clearEarnQuote, earnQuoteActions, zecReserve } from "./app-earn-quote.js";
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { state } from "./app-state.js";
import { icon } from "./app-icons.js";
import { render } from "./app-loop.js";
import { portfolioSnapshot } from "./app-portfolio.js";
import { reviewEarnDeposit } from "./app-earn-notes.js";
import { netName } from "./app-chain.js";
import { hapticTap } from "./app-earn-fx.js";
import {
  computeCreditHealth,
  formatApy,
  formatUsd,
  formatZecTvl,
  healthGaugeOffset,
  requestVaultRoute,
  validateBoundVaultRoute,
} from "./earn-model.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const COLLAT_PRESETS = [10, 25, 100];
const SETTLE_MODES = [
  ["private-sol", "Private Solana USD"],
  ["zigs-card", "Zigs Prepaid Card"],
];

const creditState = {
  collateralZec: 25,
  ltvPct: 38,
  settleMode: "private-sol",
};

function creditStrategyId() {
  return "zigs-zec-credit:" + creditState.settleMode + ":" + creditState.ltvPct;
}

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

function healthGauge(calc, maxLtvPct, liqLtvPct) {
  const offset = healthGaugeOffset(calc.healthFactor, 100);
  const tone = calc.status === "safe" ? "var(--ok)"
    : calc.status === "caution" ? "var(--warning)" : "var(--bad)";
  const label = calc.status === "safe" ? "Healthy Cushion"
    : calc.status === "caution" ? "Moderate Buffer" : "Near Liquidation";
  const factor = calc.healthFactor.toFixed(2) + "×";
  const svg = svgEl("svg", {
    class: "earn-gauge-svg",
    viewBox: "0 0 220 124",
    role: "img",
    "aria-label": "Credit health factor " + factor + ", " + label,
  }, [
    svgEl("path", { class: "earn-gauge-track", d: "M24 108 A86 86 0 0 1 196 108" }),
    svgEl("path", {
      class: "earn-gauge-arc",
      d: "M24 108 A86 86 0 0 1 196 108",
      stroke: tone,
      pathLength: "100",
      "stroke-dasharray": "100",
      "stroke-dashoffset": String(offset),
    }),
  ]);
  return el("div", { class: "earn-gauge-card" },
    el("div", { class: "earn-gauge-box" },
      svg,
      el("div", { class: "earn-gauge-readout" },
        el("strong", { class: "earn-gauge-num fig" }, factor),
        el("span", { class: "earn-gauge-tag is-" + calc.status }, label))),
    el("div", { class: "earn-gauge-meta" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Liquidation Price"),
        el("strong", { class: "fig" }, formatUsd(calc.liquidationPriceUsd) + " / ZEC")),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Max / Liq. LTV"),
        el("strong", { class: "fig" }, maxLtvPct + "% / " + liqLtvPct + "%"))));
}

function priceStillCurrent(calc) {
  if (state.g && calc.zecPriceUsd != null && portfolioSnapshot().prices.zec?.usd === calc.zecPriceUsd) {
    return true;
  }
  clearEarnQuote();
  render();
  return false;
}

function requestCreditRoute(calc) {
  if (!priceStillCurrent(calc)) return { ok: false, error: "Refresh the ZEC price." };
  const strategyId = creditStrategyId();
  const amountZec = creditState.collateralZec;
  return requestVaultRoute({
    endpoint: "/earn/credit/route",
    strategyId,
    amountZec,
    network: state.g ? netName(state.g) : "mainnet",
    extra: {
      ltvPct: creditState.ltvPct,
      borrowUsdc: calc.borrowUsdc,
      settleMode: creditState.settleMode,
    },
  });
}

function submitCreditLock(market, balanceZec, calc, route) {
  if (!priceStillCurrent(calc)) return;
  const network = state.g ? netName(state.g) : "mainnet";
  const check = validateBoundVaultRoute({
    route,
    strategyId: creditStrategyId(),
    amountZec: creditState.collateralZec,
    balanceZec,
    network,
  });
  if (!check.ok) return check.error;
  const pos = {
    id: "zigs-credit-" + check.quoteId,
    title: market.title + " (" + formatUsd(calc.borrowUsdc) + ")",
    asset: "zec",
    amountZec: check.amountZec,
    depositAddress: check.address,
    status: "draft",
    createdAt: Date.now(),
  };
  reviewEarnDeposit(pos, "Zigs Private Credit · #" + check.quoteId.slice(0, 8));
}

function creditVisualizer(market, calc) {
  const m = market.metrics;
  const { maxLtv, liqLtv, checked } = calc;
  const drop = 100 * (1 - creditState.ltvPct / liqLtv);
  return el("div", { class: "earn-viz-pane" },
    el("div", { class: "earn-viz-head" },
      el("div", {},
        el("span", { class: "earn-bal-label" }, "ISOLATED BORROW APR"),
        el("div", { class: "earn-apy-row" },
          el("strong", { class: "earn-apy-big fig" }, formatApy(m?.borrowAprPct)),
          el("span", { class: "earn-pill " + (market.live ? "is-live" : "") },
            m?.borrowAprPct == null ? "Rate unavailable" : market.live ? "Variable" : "Example"))),
      el("span", { class: "earn-pill" }, checked ? "Market limits" : "Example limits")),
    healthGauge(calc, maxLtv, liqLtv),
    calc.borrowUsdc > 0 ? el("p", { class: "small muted" },
      "In this simulation, a " + drop.toFixed(1) + "% fall in ZEC to about "
        + formatUsd(calc.liquidationPriceUsd) + " could trigger a sale of your collateral. "
        + "Accrued interest can bring that point closer.") : null,
    el("div", { class: "earn-viz-stats" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Simulated loan"),
        el("strong", { class: "fig earn-accent" }, formatUsd(calc.borrowUsdc))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Collateral Value"),
        el("strong", { class: "fig" }, formatUsd(calc.collateralUsd))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Market Liquidity"),
        el("strong", { class: "fig" }, formatUsd(m?.availableUsdc))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "ZEC Collateral Pool"),
        el("strong", { class: "fig" }, formatZecTvl(m?.collateralZec)))));
}

function creditControls(market, balanceZec, calc) {
  const maxLtv = Math.floor(calc.maxLtv);
  const setCollat = (v) => {
    creditState.collateralZec = Math.max(0, Number(v) || 0);
    clearEarnQuote();
    render();
  };
  const setLtv = (v) => {
    creditState.ltvPct = Math.min(maxLtv, Math.max(10, Number(v) || 10));
    clearEarnQuote();
    render();
  };
  return el("div", { class: "earn-cockpit-pane" },
    el("div", { class: "earn-cockpit-head" },
      el("span", { class: "earn-bal-label" }, "ZEC COLLATERAL"),
      el("span", { class: "small muted", "data-balance": balanceZec != null ? "" : null },
        "Available: " + fmtBalance(balanceZec))),
    el("div", { class: "earn-amount-box" },
      el("span", { class: "pa-coin" }, icon("zec")),
      el("input", {
        class: "earn-amount-input fig",
        "data-key": "credit-collat-input",
        type: "number",
        step: "any",
        min: "0",
        value: String(creditState.collateralZec),
        "aria-label": "ZEC collateral amount",
        oninput: (e) => setCollat(e.target.value),
      }),
      el("span", { class: "earn-unit" }, "ZEC")),
    el("div", { class: "earn-preset-row" },
      COLLAT_PRESETS.map((n) => el("button", {
        class: "earn-preset" + (creditState.collateralZec === n ? " is-active" : ""),
        "aria-pressed": String(creditState.collateralZec === n),
        type: "button",
        onclick: () => setCollat(n),
      }, n + " ZEC")),
      el("button", {
        class: "earn-preset",
        type: "button",
        disabled: balanceZec == null || balanceZec <= 0,
        onclick: () => setCollat(Math.floor((balanceZec || 0) * 9900) / 10000),
      }, "Use 99%")),
    zecReserve(balanceZec, creditState.collateralZec),
    el("div", { class: "earn-ltv-box" },
      el("div", { class: "earn-cockpit-head" },
        el("span", { class: "earn-bal-label" }, "TARGET LTV"),
        el("strong", { class: "fig earn-accent" }, creditState.ltvPct + "% ("
          + formatUsd(calc.borrowUsdc) + ")")),
      el("input", {
        class: "earn-slider",
        "data-key": "credit-ltv-slider",
        type: "range",
        min: "10",
        max: String(maxLtv),
        step: "1",
        value: String(Math.min(maxLtv, creditState.ltvPct)),
        "aria-label": "Target loan-to-value ratio",
        oninput: (e) => setLtv(e.target.value),
      }),
      el("p", { class: "small muted" },
        (calc.checked ? "Slider maximum " : "Example slider maximum ") + maxLtv + "%")),
    el("div", { class: "earn-settle-row" },
      SETTLE_MODES.map(([id, lbl]) => el("button", {
        class: "earn-preset" + (creditState.settleMode === id ? " is-active" : ""),
        "aria-pressed": String(creditState.settleMode === id),
        type: "button",
        onclick: () => {
          hapticTap(8);
          creditState.settleMode = id;
          clearEarnQuote();
          render();
        },
      }, lbl))),
    el("p", { class: "small muted" }, "Annual interest at this rate · ",
      calc.yearlyInterestUsd == null ? "Unknown" : formatUsd(calc.yearlyInterestUsd),
      " · Origination fee unknown"),
    creditActions(market, balanceZec, calc));
}

function creditActions(market, balanceZec, calc) {
  if (calc.zecPriceUsd == null) {
    return el("p", { class: "earn-price-note", role: "status" },
      "Example only. A current ZEC price is required to request a credit quote.");
  }
  if (!calc.checked) {
    return el("p", { class: "earn-price-note", role: "status" },
      "Example only. Current borrowing limits, liquidation terms or interest rate are missing. "
        + "Refresh markets to check again.");
  }
  return earnQuoteActions({
    market, strategyId: creditStrategyId(), title: market.title,
    amount: creditState.collateralZec + " ZEC for approximately " + formatUsd(calc.borrowUsdc),
    terms: [calc.zecPriceUsd, calc.maxLtv, calc.liqLtv, market.metrics.borrowAprPct],
    requestLabel: "Request quote for " + formatUsd(calc.borrowUsdc),
    reviewLabel: "Review collateral in Send",
    fetchQuote: () => requestCreditRoute(calc),
    submit: route => submitCreditLock(market, balanceZec, calc, route),
  });
}

function currentCreditTerms(market) {
  const m = market.metrics;
  return market.live && Number.isFinite(m?.borrowAprPct) && m.borrowAprPct >= 0
    && Number.isFinite(m.maxLtvPct) && m.maxLtvPct >= 10 && m.maxLtvPct <= 95
    && Number.isFinite(m.liquidationLtvPct) && m.liquidationLtvPct > m.maxLtvPct
    && m.liquidationLtvPct <= 100;
}

export function creditCockpitView(market, balanceZec, zecPriceUsd) {
  const m = market.metrics;
  const checked = currentCreditTerms(market);
  const maxLtv = checked ? m.maxLtvPct : 66.7;
  const liqLtv = checked ? m.liquidationLtvPct : 71.4;
  creditState.ltvPct = Math.min(creditState.ltvPct, Math.floor(maxLtv));
  if (!checked || zecPriceUsd == null) clearEarnQuote();
  const calc = computeCreditHealth({
    collateralZec: creditState.collateralZec,
    zecPriceUsd: zecPriceUsd ?? 50,
    ltvPct: creditState.ltvPct,
    liquidationLtvPct: liqLtv,
    borrowAprPct: checked ? m.borrowAprPct : null,
  });
  Object.assign(calc, { checked, maxLtv, liqLtv });
  return el("div", { class: "earn-cockpit-grid" },
    creditVisualizer(market, calc),
    creditControls(market, balanceZec, { ...calc, zecPriceUsd }));
}
