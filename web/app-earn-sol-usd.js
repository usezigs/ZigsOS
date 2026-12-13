// Phase S2 UI: Private Dollar Yield (Solana USDC vaults, 100% white-labeled).
// Live vault APY, instant withdrawable liquidity ring, quantized USD buckets,
// scrubbable USD curve, and verified Private Ring route guard.
import { el } from "./app-dom.js";
import { state } from "./app-state.js";
import { icon } from "./app-icons.js";
import { render } from "./app-loop.js";
import { capacityRing, hapticTap, scrubbableChart } from "./app-earn-fx.js";
import {
  EARN_HORIZONS,
  USD_PRIVACY_BUCKETS,
  estimateYieldZec,
  formatApy,
  formatCompactUsd,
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
    summary: "Overcollateralized prime USDC lending vault with continuously appreciating shares.",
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
  confirmOpen: false,
  requestingRoute: false,
  boundRoute: null,
  error: "",
};

function fmtUsdcBal(usd) {
  if (usd == null || !Number.isFinite(Number(usd))) return "—";
  return formatUsd(usd);
}

function activeHorizon() {
  return EARN_HORIZONS.find((h) => h.id === usdState.horizonId) || EARN_HORIZONS[2];
}

function activeVault(market) {
  const list = market.metrics?.strategies || DEFAULT_USD_VAULTS;
  return list.find((s) => s.id === usdState.strategyId) || list[0];
}

async function requestUsdRoute(vault) {
  if (usdState.requestingRoute) return;
  usdState.requestingRoute = true;
  usdState.boundRoute = null;
  usdState.error = "";
  render();
  const out = await requestSolUsdRoute({
    strategyId: vault.id,
    amountUsd: usdState.amountUsd,
    network: "mainnet",
  });
  if (out.ok) usdState.boundRoute = out.route;
  else usdState.error = out.error;
  usdState.requestingRoute = false;
  render();
}

function submitUsdDeposit(market, vault, balanceUsd) {
  const check = validateSolVaultRoute({
    route: usdState.boundRoute,
    strategyId: vault.id,
    amountSol: usdState.amountUsd,
    balanceSol: balanceUsd,
  });
  if (!check.ok) {
    usdState.error = check.error;
    render();
    return;
  }
  usdState.error = "";
  saveEarnPosition(state.gid, {
    id: "zigs-usd-" + check.quoteId,
    title: market.title + " · " + vault.label,
    asset: "usdc",
    amountZec: check.amountSol,
    depositAddress: check.address,
    apyAtDeposit: vault.estApyPct,
    status: "pending_approval",
    createdAt: Date.now(),
  });
  usdState.boundRoute = null;
  usdState.confirmOpen = false;
  render();
}

function usdVisualizer(market, vault) {
  const horizon = activeHorizon();
  const earned = estimateYieldZec(usdState.amountUsd, vault.estApyPct, horizon.days);
  const totalOut = earned != null ? formatUsd(usdState.amountUsd + earned) : "—";
  const series = projectionSeries(usdState.amountUsd, vault.estApyPct, horizon.days, 24);
  const availPct = vault.availablePct ?? 8;
  const ringTone = availPct >= 10 ? "#14b8a6" : "#f59e0b";
  return el("div", { class: "earn-viz-pane" },
    el("div", { class: "earn-viz-head" },
      el("div", {},
        el("span", { class: "earn-bal-label" }, "30-DAY REALIZED DOLLAR APY"),
        el("div", { class: "earn-apy-row" },
          el("strong", { class: "earn-apy-big fig" }, formatApy(vault.estApyPct)),
          el("span", { class: "earn-pill " + (market.live ? "is-live" : "") },
            "Ring-Shielded Shares"))),
      el("div", { class: "earn-horizon-pills" },
        EARN_HORIZONS.map((h) => el("button", {
          class: "earn-h-pill" + (h.id === horizon.id ? " is-active" : ""),
          type: "button",
          onclick: () => { hapticTap(6); usdState.horizonId = h.id; render(); },
        }, h.label)))),
    scrubbableChart({
      series,
      width: 460,
      height: 140,
      stroke: "#14b8a6",
      gradId: "earnUsdGrad",
      horizonLabel: horizon.label,
      unit: "USDC",
    }),
    el("div", { class: "earn-viz-stats" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Projected (" + horizon.label + ")"),
        el("strong", { class: "fig earn-accent" },
          earned != null ? "+" + formatUsd(earned) : "—")),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Est. Ending Balance"),
        el("strong", { class: "fig" }, totalOut)),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Instant Exit Liquidity"),
        el("div", { class: "earn-ring-val" },
          capacityRing(Math.max(4, Math.min(100, availPct * 4)), ringTone),
          el("strong", { class: "fig" }, formatCompactUsd(vault.availableUsd)))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Vault TVL"),
        el("strong", { class: "fig" }, formatCompactUsd(vault.tvlUsd)))));
}

function usdControls(market, vault, balanceUsd) {
  const list = market.metrics?.strategies || DEFAULT_USD_VAULTS;
  const quantized = isQuantizedUsdBucket(usdState.amountUsd);
  const setAmt = (v) => {
    usdState.amountUsd = Math.max(0, Number(v) || 0);
    usdState.boundRoute = null;
    usdState.error = "";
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
        type: "button",
        onclick: () => {
          hapticTap(10);
          usdState.strategyId = s.id;
          usdState.boundRoute = null;
          usdState.error = "";
          render();
        },
      },
      el("div", { class: "earn-strat-top" },
        el("strong", {}, s.label),
        el("span", { class: "fig earn-accent" }, formatApy(s.estApyPct))),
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
        type: "button",
        onclick: () => { hapticTap(8); setAmt(n); },
      }, "$" + n.toLocaleString("en-US")))),
    el("p", { class: "small " + (quantized ? "earn-accent" : "muted") },
      quantized
        ? "Quantized dollar bucket · reduces amount-correlation across Ring exits."
        : "Custom size · pick $100, $500, $1,000, or $5,000 for stronger privacy."),
    usdState.confirmOpen ? el("div", { class: "earn-inline-route" },
      usdState.boundRoute ? el("div", { class: "earn-summary-list" },
        el("div", { class: "earn-sum-row" },
          el("span", { class: "muted" }, "Verified vault"),
          el("strong", {}, vault.label)),
        el("div", { class: "earn-sum-row" },
          el("span", { class: "muted" }, "Bound route quote"),
          el("strong", { class: "fig" }, "#" + usdState.boundRoute.quoteId.slice(0, 10))))
        : el("p", { class: "small muted" },
          usdState.requestingRoute
            ? "Verifying Private USDC Ring vault route and live exit liquidity…"
            : "Every dollar vault deposit requires a server-verified route bound to your vault."),
      usdState.error ? el("p", { class: "small earn-error", role: "alert" }, usdState.error) : null,
      el("div", { class: "earn-drawer-actions" },
        usdState.boundRoute ? el("button", {
          class: "btn sm earn-cta-btn earn-cta-full",
          type: "button",
          disabled: !state.g,
          onclick: () => submitUsdDeposit(market, vault, balanceUsd),
        }, state.g ? "Approve Verified Deposit" : "Open a wallet to deposit")
          : el("button", {
            class: "btn sm earn-cta-btn earn-cta-full",
            type: "button",
            disabled: usdState.requestingRoute,
            onclick: () => requestUsdRoute(vault),
          }, usdState.requestingRoute ? "Verifying Route…" : "Verify Dollar Route"),
        el("button", {
          class: "btn sm",
          type: "button",
          onclick: () => {
            usdState.confirmOpen = false;
            usdState.boundRoute = null;
            usdState.error = "";
            render();
          },
        }, "Back")))
      : el("button", {
        class: "btn sm earn-cta-btn earn-cta-full",
        type: "button",
        onclick: () => {
          hapticTap(10);
          usdState.confirmOpen = true;
          requestUsdRoute(vault);
        },
      }, "Deposit " + formatUsd(usdState.amountUsd) + " Privately"));
}

export function solUsdCockpitView(market, balanceUsd) {
  const vault = activeVault(market);
  return el("div", { class: "earn-cockpit-grid" },
    usdVisualizer(market, vault),
    usdControls(market, vault, balanceUsd));
}
