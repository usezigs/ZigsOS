// Phase S2 UI: Private Dollar Yield (Solana USDC vaults, 100% white-labeled).
// Live vault APY, instant withdrawable liquidity ring, quantized USD buckets,
// scrubbable USD curve, and verified Private Ring route guard.
import { clearEarnQuote, earnQuoteActions } from "./app-earn-quote.js";
import { el } from "./app-dom.js";
import { showBanner, state } from "./app-state.js";
import { icon } from "./app-icons.js";
import { render } from "./app-loop.js";
import { capacityRing, hapticTap, scrubbableChart } from "./app-earn-fx.js";
import {
  EARN_HORIZONS,
  USD_PRIVACY_BUCKETS,
  estimateYieldZec,
  formatProjection,
  formatApy,
  formatUsd,
  isQuantizedUsdBucket,
  projectionSeries,
  requestSolUsdRoute,
  saveEarnPosition,
  validateSolVaultRoute,
} from "./earn-model.js";

const DEFAULT_USD_VAULTS = [
  {
    id: "usd-prime",
    label: "Core Prime Dollar",
    estApyPct: 4.34,
    tvlUsd: null,
    availableUsd: null,
    availablePct: null,
    riskLevel: "low",
    summary: "Borrowers pay interest in USDC. Shares can lose value.",
  },
  {
    id: "usd-balanced",
    label: "Balanced Dollar Vault",
    estApyPct: 4.85,
    tvlUsd: null,
    availableUsd: null,
    availablePct: null,
    riskLevel: "moderate",
    summary: "Multi-reserve curated USDC vault balancing borrower yield and exit liquidity.",
  },
  {
    id: "usd-rwa",
    label: "Treasury & Credit Dollar",
    estApyPct: 5.4,
    tvlUsd: null,
    availableUsd: null,
    availablePct: null,
    riskLevel: "moderate",
    summary: "Diversified credit and tokenized-treasury backed USDC yield vault.",
  },
];

const usdState = {
  strategyId: "usd-prime",
  horizonId: "1y",
  amountUsd: 1000,
};

function fmtUsdcBal(usd) {
  if (usd == null || !Number.isFinite(Number(usd))) return "—";
  return formatUsd(usd);
}

function activeHorizon() {
  return EARN_HORIZONS.find((h) => h.id === usdState.horizonId) || EARN_HORIZONS[2];
}

function activeVault(market) {
  const list = market.metrics?.strategies?.length ? market.metrics.strategies : DEFAULT_USD_VAULTS;
  return list.find((s) => s.id === usdState.strategyId) || list[0];
}

function requestUsdRoute(vault) {
  return requestSolUsdRoute({
    strategyId: vault.id,
    amountUsd: usdState.amountUsd,
    network: "mainnet",
  });
}

function submitUsdDeposit(market, vault, balanceUsd, route) {
  const check = validateSolVaultRoute({
    route,
    strategyId: vault.id,
    amountSol: usdState.amountUsd,
    balanceSol: balanceUsd,
  });
  if (!check.ok) return check.error;
  const saved = saveEarnPosition(state.gid, {
    id: "zigs-usd-" + check.quoteId,
    title: market.title + " · " + vault.label,
    asset: "usdc",
    amountZec: check.amountSol,
    depositAddress: check.address,
    apyAtDeposit: vault.estApyPct,
    status: "draft",
    createdAt: Date.now(),
  });
  if (!saved) {
    return "Couldn’t save the draft. Check browser storage and try again.";
  }
  showBanner("ok", "Draft saved on this device. No funds moved.");
}

function usdVisualizer(market, vault) {
  const horizon = activeHorizon();
  const earned = estimateYieldZec(usdState.amountUsd, vault.estApyPct, horizon.days);
  const totalOut = earned == null ? "—" : formatProjection(usdState.amountUsd + earned, "USDC");
  const series = projectionSeries(usdState.amountUsd, vault.estApyPct, horizon.days, 24);
  const source = { apy30d: "30-day APY", apy90d: "90-day APY", apyActual: "Reported APY" };
  const period = vault.rateFromFeed ? source[vault.rateSource] : null;
  return el("div", { class: "earn-viz-pane" },
    el("div", { class: "earn-viz-head" },
      el("div", {},
        el("span", { class: "earn-bal-label" }, period || "Dollar APY · period unknown"),
        el("div", { class: "earn-apy-row" },
          el("strong", { class: "earn-apy-big fig" }, formatApy(vault.estApyPct)),
          el("span", { class: "earn-pill" }, vault.rateFromFeed ? "Estimate" : "Example"))),
      el("div", { class: "earn-horizon-pills" },
        EARN_HORIZONS.map((h) => el("button", {
          class: "earn-h-pill" + (h.id === horizon.id ? " is-active" : ""),
          "aria-pressed": String(h.id === horizon.id),
          type: "button",
          onclick: () => { hapticTap(6); usdState.horizonId = h.id; render(); },
        }, h.label)))),
    el("p", { class: "small muted" }, "Assumes a constant rate before fees. "
      + "USDC shares can lose value and withdrawals may wait for borrowers to repay."),
    scrubbableChart({
      series,
      width: 460,
      height: 140,
      gradId: "earnUsdGrad",
      horizonLabel: horizon.label,
      unit: "USDC",
    }),
    el("div", { class: "earn-viz-stats" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Projected (" + horizon.label + ")"),
        el("strong", { class: "fig earn-accent" },
          formatProjection(earned, "USDC", true))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Est. Ending Balance"),
        el("strong", { class: "fig" }, totalOut)),
      dollarLiquidity(vault),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Invested"),
        el("strong", { class: "fig" }, formatUsd(vault.tvlUsd)))));
}

function dollarLiquidity({ availableUsd, tvlUsd }) {
  const known = Number.isFinite(availableUsd) && availableUsd >= 0;
  const total = known && Number.isFinite(tvlUsd) && tvlUsd >= 0 ? availableUsd + tvlUsd : null;
  const pct = total > 0 ? 100 * availableUsd / total : null;
  return el("div", { class: "earn-stat" },
    el("span", { class: "earn-bal-label" }, "Available for withdrawal"),
    el("div", { class: "earn-ring-val" },
      pct == null ? null : capacityRing(pct, "var(--accent)"),
      el("strong", { class: "fig" }, known ? formatUsd(availableUsd) : "Unknown")),
    el("span", { class: "small muted" }, total == null ? "Total unknown"
      : "of " + formatUsd(total) + (pct == null ? "" : " · " + pct.toFixed(2) + "%")));
}

function usdControls(market, vault, balanceUsd) {
  const list = market.metrics?.strategies?.length ? market.metrics.strategies : DEFAULT_USD_VAULTS;
  const quantized = isQuantizedUsdBucket(usdState.amountUsd);
  const setAmt = (v) => {
    usdState.amountUsd = Math.max(0, Number(v) || 0);
    clearEarnQuote();
    render();
  };
  return el("div", { class: "earn-cockpit-pane" },
    el("div", { class: "earn-cockpit-head" },
      el("span", { class: "earn-bal-label" }, "DOLLAR VAULT STRATEGY"),
      el("span", { class: "small muted", "data-balance": balanceUsd != null ? "" : null },
        "Private USDC: " + fmtUsdcBal(balanceUsd))),
    el("div", { class: "earn-strat-list" },
      list.map((s) => el("button", {
        class: "earn-strat-btn" + (s.id === vault.id ? " is-active" : ""),
        "aria-pressed": String(s.id === vault.id),
        type: "button",
        onclick: () => {
          hapticTap(10);
          usdState.strategyId = s.id;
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
      el("span", { class: "pa-coin" }, icon("usdc")),
      el("input", {
        class: "earn-amount-input fig",
        "data-key": "sol-usd-amount",
        type: "number",
        step: "any",
        min: "0",
        value: String(usdState.amountUsd),
        "aria-label": "Private Dollar vault USDC amount",
        oninput: (e) => setAmt(e.target.value),
      }),
      el("span", { class: "earn-unit" }, "USDC")),
    el("div", { class: "earn-preset-row" },
      USD_PRIVACY_BUCKETS.map((n) => el("button", {
        class: "earn-preset" + (usdState.amountUsd === n ? " is-active" : ""),
        "aria-pressed": String(usdState.amountUsd === n),
        type: "button",
        onclick: () => { hapticTap(8); setAmt(n); },
      }, "$" + n.toLocaleString("en-US")))),
    el("p", { class: "small " + (quantized ? "earn-accent" : "muted") },
      quantized
        ? "Standard amounts help deposits look alike. Timing can still reveal connections."
        : "A custom amount can be easier to recognize."),
    earnQuoteActions({
      market, strategyId: vault.id, title: vault.label,
      amount: usdState.amountUsd + " USDC",
      requestLabel: "Request quote for " + usdState.amountUsd + " USDC",
      reviewLabel: "Save deposit draft on this device",
      fetchQuote: () => requestUsdRoute(vault),
      submit: route => submitUsdDeposit(market, vault, balanceUsd, route),
    }));
}

export function solUsdCockpitView(market, balanceUsd) {
  const vault = activeVault(market);
  return el("div", { class: "earn-cockpit-grid" },
    usdVisualizer(market, vault),
    usdControls(market, vault, balanceUsd));
}
