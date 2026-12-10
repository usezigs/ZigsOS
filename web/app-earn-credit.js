// White-labeled Zigs Private Dollar Credit interactive cockpit (Phase 2):
// SVG Health Factor gauge, interactive LTV slider, private settlement target,
// and native FROST collateral lock handoff.
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { state, ui } from "./app-state.js";
import { icon } from "./app-icons.js";
import { render } from "./app-loop.js";
import { openSend } from "./app-send.js";
import { netName } from "./app-chain.js";
import {
  computeCreditHealth,
  formatApy,
  formatUsd,
  formatZecTvl,
  healthGaugeOffset,
  saveEarnPosition,
  validateEarnDeposit,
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

function healthGauge(calc, maxLtvPct, liqLtvPct) {
  const offset = healthGaugeOffset(calc.healthFactor, 251.3);
  const tone = calc.status === "safe" ? "#34d399"
    : calc.status === "caution" ? "#fbbf24" : "#f87171";
  const label = calc.status === "safe" ? "Healthy Cushion"
    : calc.status === "caution" ? "Moderate Buffer" : "Near Liquidation";
  const svg = svgEl("svg", {
    class: "earn-gauge-svg",
    viewBox: "0 0 220 124",
    role: "img",
    "aria-label": "Credit health factor " + calc.healthFactor + "x",
  }, [
    svgEl("path", { class: "earn-gauge-track", d: "M24 108 A86 86 0 0 1 196 108" }),
    svgEl("path", {
      class: "earn-gauge-arc",
      d: "M24 108 A86 86 0 0 1 196 108",
      stroke: tone,
      "stroke-dasharray": "251.3",
      "stroke-dashoffset": String(offset),
    }),
  ]);
  return el("div", { class: "earn-gauge-card" },
    el("div", { class: "earn-gauge-box" },
      svg,
      el("div", { class: "earn-gauge-readout" },
        el("strong", { class: "earn-gauge-num fig" }, calc.healthFactor.toFixed(2) + "×"),
        el("span", { class: "earn-gauge-tag is-" + calc.status }, label))),
    el("div", { class: "earn-gauge-meta" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Liquidation Price"),
        el("strong", { class: "fig" }, formatUsd(calc.liquidationPriceUsd) + " / ZEC")),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Max / Liq. LTV"),
        el("strong", { class: "fig" }, maxLtvPct + "% / " + liqLtvPct + "%"))));
}

function submitCreditLock(market, balanceZec, calc) {
  const network = state.g ? netName(state.g) : "mainnet";
  const check = validateEarnDeposit({
    address: creditState.address,
    amount: creditState.collateralZec,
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
    id: "zigs-credit-" + Date.now(),
    title: market.title + " (" + formatUsd(calc.borrowUsdc) + ")",
    asset: "zec",
    amountZec: check.amountZec,
    depositAddress: check.address,
    status: "pending_approval",
    createdAt: Date.now(),
  };
  openSend({
    pay: [{ k: ++ui.payKey, to: check.address, amt: String(check.amountZec), memo: "" }],
    note: "Zigs Private Credit · ZEC collateral lock",
    priority: false,
    sendFor: null,
    after: () => { saveEarnPosition(gid, pos); render(); },
    sendZecSide: "private",
  });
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
            market.live ? "0% Origination" : "Syncing"))),
      el("span", { class: "earn-pill" }, "Isolated Market")),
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
    creditState.error = "";
    render();
  };
  const setLtv = (v) => {
    creditState.ltvPct = Math.min(maxLtv, Math.max(10, Number(v) || 10));
    render();
  };
  return el("div", { class: "earn-cockpit-pane" },
    el("div", { class: "earn-cockpit-head" },
      el("span", { class: "earn-bal-label" }, "ZEC COLLATERAL"),
      el("span", { class: "small muted" }, "Available: " + fmtBalance(balanceZec))),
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
        type: "button",
        onclick: () => setCollat(n),
      }, n + " ZEC")),
      el("button", {
        class: "earn-preset",
        type: "button",
        disabled: balanceZec == null || balanceZec <= 0,
        onclick: () => setCollat(Math.floor((balanceZec || 0) * 9900) / 10000),
      }, "Max")),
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
        type: "button",
        onclick: () => { creditState.settleMode = id; render(); },
      }, lbl))),
    creditState.confirmOpen ? el("div", { class: "earn-inline-route" },
      el("label", { class: "earn-field" },
        el("span", { class: "small muted" }, "Isolated collateral vault address"),
        el("input", {
          "data-key": "credit-route-address",
          type: "text",
          value: creditState.address,
          placeholder: "u1… or t1… Zigs credit vault",
          oninput: (e) => { creditState.address = e.target.value; creditState.error = ""; },
        })),
      creditState.error ? el("p", { class: "small earn-error", role: "alert" }, creditState.error)
        : null,
      el("div", { class: "earn-drawer-actions" },
        el("button", {
          class: "btn sm earn-cta-btn earn-cta-full",
          type: "button",
          disabled: !state.g,
          onclick: () => submitCreditLock(market, balanceZec, calc),
        }, state.g ? "Approve Collateral Lock" : "Open a wallet to borrow"),
        el("button", {
          class: "btn sm",
          type: "button",
          onclick: () => { creditState.confirmOpen = false; creditState.error = ""; render(); },
        }, "Back")))
      : el("button", {
        class: "btn sm earn-cta-btn earn-cta-full",
        type: "button",
        onclick: () => { creditState.confirmOpen = true; render(); },
      }, "Unlock " + formatUsd(calc.borrowUsdc) + " Privately"));
}

export function creditCockpitView(market, balanceZec, zecPriceUsd) {
  const m = market.metrics;
  const calc = computeCreditHealth({
    collateralZec: creditState.collateralZec,
    zecPriceUsd: zecPriceUsd || 50,
    ltvPct: creditState.ltvPct,
    liquidationLtvPct: m?.liquidationLtvPct ?? 71.4,
    borrowAprPct: m?.borrowAprPct ?? 0,
  });
  return el("div", { class: "earn-cockpit-grid" },
    creditVisualizer(market, calc),
    creditControls(market, balanceZec, calc));
}
