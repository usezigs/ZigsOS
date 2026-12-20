// White-labeled Zigs Private Dollar Credit interactive cockpit (Phase 2):
// SVG Health Factor gauge, interactive LTV slider, private settlement target,
// and native FROST collateral lock handoff.
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { showBanner, state, ui } from "./app-state.js";
import { icon } from "./app-icons.js";
import { render } from "./app-loop.js";
import { portfolioSnapshot } from "./app-portfolio.js";
import { openSend } from "./app-send.js";
import { netName } from "./app-chain.js";
import { hapticTap } from "./app-earn-fx.js";
import {
  computeCreditHealth,
  formatApy,
  formatUsd,
  formatZecTvl,
  healthGaugeOffset,
  requestVaultRoute,
  saveEarnPosition,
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
  confirmOpen: false,
  requestingRoute: false,
  boundRoute: null,
  error: "",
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
  creditState.boundRoute = null;
  creditState.confirmOpen = false;
  render();
  return false;
}

async function requestCreditRoute(calc) {
  if (creditState.requestingRoute || !priceStillCurrent(calc)) return;
  creditState.requestingRoute = true;
  creditState.boundRoute = null;
  creditState.error = "";
  render();
  const strategyId = creditStrategyId();
  const amountZec = creditState.collateralZec;
  const gid = state.gid;
  const out = await requestVaultRoute({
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
  if (creditState.confirmOpen && gid === state.gid && strategyId === creditStrategyId()
      && amountZec === creditState.collateralZec) {
    if (out.ok) creditState.boundRoute = { route: out.route, gid, zecPriceUsd: calc.zecPriceUsd };
    else creditState.error = out.error;
  }
  creditState.requestingRoute = false;
  render();
}

function submitCreditLock(market, balanceZec, calc) {
  if (!priceStillCurrent(calc)) return;
  const network = state.g ? netName(state.g) : "mainnet";
  const check = validateBoundVaultRoute({
    route: creditState.boundRoute?.route,
    strategyId: creditStrategyId(),
    amountZec: creditState.collateralZec,
    balanceZec,
    network,
  });
  if (!check.ok) {
    creditState.error = check.error;
    render();
    return;
  }
  creditState.error = "";
  const gid = state.gid;
  const pos = {
    id: "zigs-credit-" + check.quoteId,
    title: market.title + " (" + formatUsd(calc.borrowUsdc) + ")",
    asset: "zec",
    amountZec: check.amountZec,
    depositAddress: check.address,
    status: "pending_approval",
    createdAt: Date.now(),
  };
  if (!saveEarnPosition(gid, pos)) {
    showBanner("bad", "Couldn’t save the local Earn note. You can still review the transfer.");
  }
  openSend({
    pay: [{ k: ++ui.payKey, to: check.address, amt: String(check.amountZec), memo: "" }],
    note: "Zigs Private Credit · #" + check.quoteId.slice(0, 8),
    priority: false,
    sendFor: null,
    after: null,
    sendZecSide: "private",
  });
  creditState.boundRoute = null;
  creditState.confirmOpen = false;
  render();
}

function creditVisualizer(market, calc) {
  const m = market.metrics;
  const maxLtv = m?.maxLtvPct ?? 66.7;
  const liqLtv = m?.liquidationLtvPct ?? 71.4;
  return el("div", { class: "earn-viz-pane" },
    el("div", { class: "earn-viz-head" },
      el("div", {},
        el("span", { class: "earn-bal-label" }, "ISOLATED BORROW APR"),
        el("div", { class: "earn-apy-row" },
          el("strong", { class: "earn-apy-big fig" }, formatApy(m?.borrowAprPct)),
          el("span", { class: "earn-pill " + (market.live ? "is-live" : "") },
            m?.borrowAprPct == null ? "Rate unavailable" : market.live ? "Variable" : "Example"))),
      el("span", { class: "earn-pill" }, m?.liquidationLtvPct == null ? "Example limits" : "Isolated market")),
    healthGauge(calc, maxLtv, liqLtv),
    el("div", { class: "earn-viz-stats" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Private Dollars"),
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
  const maxLtv = Math.floor(market.metrics?.maxLtvPct ?? 66);
  const setCollat = (v) => {
    creditState.collateralZec = Math.max(0, Number(v) || 0);
    creditState.boundRoute = null;
    creditState.error = "";
    render();
  };
  const setLtv = (v) => {
    creditState.ltvPct = Math.min(maxLtv, Math.max(10, Number(v) || 10));
    creditState.boundRoute = null;
    creditState.error = "";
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
      }, "≈99%")),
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
      })),
    el("div", { class: "earn-settle-row" },
      SETTLE_MODES.map(([id, lbl]) => el("button", {
        class: "earn-preset" + (creditState.settleMode === id ? " is-active" : ""),
        "aria-pressed": String(creditState.settleMode === id),
        type: "button",
        onclick: () => {
          hapticTap(8);
          creditState.settleMode = id;
          creditState.boundRoute = null;
          creditState.error = "";
          render();
        },
      }, lbl))),
    creditActions(market, balanceZec, calc));
}

function creditActions(market, balanceZec, calc) {
  if (calc.zecPriceUsd == null) {
    return el("p", { class: "earn-price-note", role: "status" },
      "Example only. A current ZEC price is required to request a credit quote.");
  }
  return creditState.confirmOpen ? el("div", { class: "earn-inline-route" },
      creditState.boundRoute ? el("div", { class: "earn-summary-list" },
        el("div", { class: "earn-sum-row" },
          el("span", { class: "muted" }, "Estimated credit line"),
          el("strong", {}, formatUsd(calc.borrowUsdc) + " @ " + creditState.ltvPct + "% LTV")),
        el("div", { class: "earn-sum-row" },
          el("span", { class: "muted" }, "Bound route quote"),
          el("strong", { class: "fig" }, "#" + creditState.boundRoute.route.quoteId.slice(0, 10))))
        : el("p", { class: "small muted" },
          creditState.requestingRoute
            ? "Verifying isolated collateral vault route and loan quote…"
            : "Collateral locks require a server-verified loan route bound to your LTV and payout target."),
      creditState.error ? el("p", { class: "small earn-error", role: "alert" }, creditState.error)
        : null,
      el("div", { class: "earn-drawer-actions" },
        creditState.boundRoute ? el("button", {
          class: "btn sm earn-cta-btn earn-cta-full",
          type: "button",
          disabled: !state.g,
          onclick: () => submitCreditLock(market, balanceZec, calc),
        }, state.g ? "Review collateral in Send" : "Open a wallet to borrow")
          : el("button", {
            class: "btn sm earn-cta-btn earn-cta-full",
            type: "button",
            disabled: creditState.requestingRoute,
            onclick: () => requestCreditRoute(calc),
          }, creditState.requestingRoute ? "Verifying Route…" : "Verify Credit Route"),
        el("button", {
          class: "btn sm",
          type: "button",
          onclick: () => {
            creditState.confirmOpen = false;
            creditState.boundRoute = null;
            creditState.error = "";
            render();
          },
        }, "Back")))
      : el("button", {
        class: "btn sm earn-cta-btn earn-cta-full",
        type: "button",
        onclick: () => {
          hapticTap(10);
          creditState.confirmOpen = true;
          requestCreditRoute(calc);
        },
      }, "Request quote for " + formatUsd(calc.borrowUsdc));
}

export function creditCockpitView(market, balanceZec, zecPriceUsd) {
  const m = market.metrics;
  const bound = creditState.boundRoute;
  if (bound && (bound.gid !== state.gid || bound.zecPriceUsd !== zecPriceUsd)) {
    creditState.boundRoute = null;
    creditState.confirmOpen = false;
  }
  const calc = computeCreditHealth({
    collateralZec: creditState.collateralZec,
    zecPriceUsd: zecPriceUsd ?? 50,
    ltvPct: creditState.ltvPct,
    liquidationLtvPct: m?.liquidationLtvPct ?? 71.4,
    borrowAprPct: m?.borrowAprPct ?? 0,
  });
  return el("div", { class: "earn-cockpit-grid" },
    creditVisualizer(market, calc),
    creditControls(market, balanceZec, { ...calc, zecPriceUsd }));
}
