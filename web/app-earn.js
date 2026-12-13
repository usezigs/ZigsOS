// White-labeled Zigs Earn workspace: interactive SVG yield simulator, segmented
// vault stage, visual confidential routing diagram, and native FROST handoff.
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { state, ui } from "./app-state.js";
import { icon } from "./app-icons.js";
import { portfolioSnapshot } from "./app-portfolio.js";
import { render } from "./app-loop.js";
import { openSend } from "./app-send.js";
import { netName } from "./app-chain.js";
import { creditCockpitView } from "./app-earn-credit.js";
import { composableCockpitView } from "./app-earn-composable.js";
import { solCockpitView } from "./app-earn-sol.js";
import { solUsdCockpitView } from "./app-earn-sol-usd.js";
import { confidentialCockpitView } from "./app-earn-confidential.js";
import { capacityRing, hapticTap, miniSparkline, scrubbableChart } from "./app-earn-fx.js";
import {
  EARN_HORIZONS,
  EARN_OPTION_PROFILES,
  EARN_STATUS_LABELS,
  estimateYieldZec,
  fallbackEarnMarkets,
  fetchEarnMarkets,
  formatApy,
  formatZecTvl,
  loadEarnPositions,
  projectionSeries,
  removeEarnPosition,
  requestVaultRoute,
  saveEarnPosition,
  updateEarnPositionStatus,
  validateBoundVaultRoute,
} from "./earn-model.js";

const PRESETS = [5, 25, 100];
const SPARKS = {
  "zigs-zec-yield": { pts: [1.4, 1.5, 1.55, 1.7, 1.65, 1.85], color: "#34d399" },
  "zigs-zec-credit": { pts: [7.8, 8.1, 8.0, 8.4, 8.6, 8.5], color: "#a78bfa" },
  "zigs-zec-composable": { pts: [5.4, 5.9, 6.2, 6.1, 6.6, 6.8], color: "#38bdf8" },
  "zigs-sol-yield": { pts: [5.7, 5.9, 6.0, 6.1, 6.3, 6.52], color: "#f59e0b" },
  "zigs-sol-usd": { pts: [3.8, 4.0, 4.1, 4.2, 4.3, 4.34], color: "#14b8a6" },
  "zigs-sol-confidential": { pts: [5.2, 5.5, 5.8, 6.0, 6.2, 6.52], color: "#818cf8" },
};

const ROUTE_STEPS = [
  ["01", "approvals", "Shielded Wallet", "Approved locally by your devices"],
  ["02", "lock", "Private Routing", "Breaks link to your main wallet"],
  ["03", "key", "Isolated Vault", "Earns native ZEC with instant exit"],
];
const SOL_ROUTE_STEPS = [
  ["01", "lock", "Private Ring Exit", "Quantized SOL leaves via disposable keypair"],
  ["02", "approvals", "Atomic Staking", "Converts in one tx with zero claim pings"],
  ["03", "key", "Re-Shielded Accrual", "Yield-bearing token compounds inside your Ring"],
];
const USD_ROUTE_STEPS = [
  ["01", "lock", "Quantized Dollar Exit", "Standard USDC bucket exits via disposable account"],
  ["02", "approvals", "Vault Share Mint", "Mints appreciating dollar vault shares in one tx"],
  ["03", "key", "Ring-Shielded Shares", "Vault shares re-enter encrypted with live liquidity"],
];
const CONF_ROUTE_STEPS = [
  ["01", "lock", "Local ZK Proof", "Devices prove balance without revealing amount"],
  ["02", "approvals", "Encrypted Vault State", "Yield accrues inside ciphertext with 0 public hops"],
  ["03", "key", "Silent Private Exit", "Principal and yield return inside your Private Ring"],
];

const earnState = {
  data: fallbackEarnMarkets(),
  loaded: false,
  loading: false,
  activeId: "zigs-zec-yield",
  horizonId: "1y",
  simAmount: 25,
  confirmOpen: false,
  requestingRoute: false,
  boundRoute: null,
  error: "",
};

function refreshMarkets(force = false) {
  if (earnState.loading || (earnState.loaded && !force)) return;
  earnState.loading = true;
  fetchEarnMarkets().then((data) => {
    earnState.data = data;
    earnState.loaded = true;
    earnState.loading = false;
    render();
  });
}

function fmtBalance(amount) {
  if (amount == null) return "—";
  return fmtZec(Math.round(amount * 1e8));
}

function activeHorizon() {
  return EARN_HORIZONS.find((h) => h.id === earnState.horizonId) || EARN_HORIZONS[2];
}

async function requestYieldRoute() {
  if (earnState.requestingRoute) return;
  earnState.requestingRoute = true;
  earnState.boundRoute = null;
  earnState.error = "";
  render();
  const out = await requestVaultRoute({
    endpoint: "/earn/yield/route",
    strategyId: "zigs-zec-yield",
    amountZec: earnState.simAmount,
    network: state.g ? netName(state.g) : "mainnet",
  });
  if (out.ok) earnState.boundRoute = out.route;
  else earnState.error = out.error;
  earnState.requestingRoute = false;
  render();
}

function submitVaultDeposit(market, balanceZec) {
  const network = state.g ? netName(state.g) : "mainnet";
  const check = validateBoundVaultRoute({
    route: earnState.boundRoute,
    strategyId: "zigs-zec-yield",
    amountZec: earnState.simAmount,
    balanceZec,
    network,
  });
  if (!check.ok) {
    earnState.error = check.error;
    render();
    return;
  }
  earnState.error = "";
  const gid = state.gid;
  const pos = {
    id: "zigs-earn-" + check.quoteId,
    title: market.title,
    asset: "zec",
    amountZec: check.amountZec,
    depositAddress: check.address,
    apyAtDeposit: market.metrics?.supplyApyPct ?? null,
    status: "pending_approval",
    createdAt: Date.now(),
  };
  saveEarnPosition(gid, pos);
  openSend({
    pay: [{ k: ++ui.payKey, to: check.address, amt: String(check.amountZec), memo: "" }],
    note: "Zigs Earn · Shielded ZEC Yield · #" + check.quoteId.slice(0, 8),
    priority: false,
    sendFor: null,
    after: null,
    sendZecSide: "private",
  });
  earnState.boundRoute = null;
  earnState.confirmOpen = false;
  render();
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
    el("article", { class: "earn-intel-card card", "data-in-view": "1" },
      el("div", { class: "earn-intel-top" },
        el("span", { class: "earn-bal-label" }, "EXPECTED YIELD"),
        el("span", { class: "earn-pill is-live" }, "Live Model")),
      el("strong", {}, p.yieldTitle),
      el("p", { class: "small muted" }, p.yieldNote)),
    el("article", { class: "earn-intel-card card", "data-in-view": "1" },
      el("div", { class: "earn-intel-top" },
        el("span", { class: "earn-bal-label" }, "RISK PROFILE"),
        riskMeter(p.riskScore)),
      el("strong", {}, p.riskLabel),
      el("p", { class: "small muted" }, p.riskNote)),
    el("article", { class: "earn-intel-card card", "data-in-view": "1" },
      el("div", { class: "earn-intel-top" },
        el("span", { class: "earn-bal-label" }, "PRIVACY BOUNDARY"),
        el("span", { class: "earn-pill" }, p.privacyTier)),
      el("strong", {}, "Zero Main-Wallet Linkage"),
      el("p", { class: "small muted" }, p.privacyNote)));
}

function tabRate(m) {
  if (m.id === "zigs-zec-yield") return formatApy(m.metrics?.supplyApyPct);
  if (m.id === "zigs-zec-credit") return formatApy(m.metrics?.borrowAprPct);
  if (m.id === "zigs-sol-yield") return formatApy(m.metrics?.defaultApyPct ?? 6.52);
  if (m.id === "zigs-sol-usd") return formatApy(m.metrics?.defaultApyPct ?? 4.34);
  if (m.id === "zigs-sol-confidential") return formatApy(m.metrics?.defaultApyPct ?? 6.52);
  return formatApy(m.metrics?.defaultApyPct ?? 6.8);
}

function vaultTabs(markets) {
  return el("div", { class: "earn-tabs", role: "tablist", "aria-label": "Yield vaults" },
    markets.map((m) => {
      const selected = m.id === earnState.activeId;
      const badge = m.status === "live" ? "Live"
        : m.status === "preview" ? "Audit Gate" : "Syncing";
      const sp = SPARKS[m.id] || SPARKS["zigs-zec-yield"];
      return el("button", {
        class: "earn-tab" + (selected ? " is-active" : ""),
        type: "button",
        role: "tab",
        "aria-selected": String(selected),
        onclick: () => {
          hapticTap(10);
          earnState.activeId = m.id;
          earnState.error = "";
          render();
        },
      },
      el("div", { class: "earn-tab-top" },
        el("span", { class: "earn-tab-title" }, m.title),
        el("span", { class: "earn-tab-badge " + (m.status === "live" ? "is-live" : "") }, badge)),
      el("div", { class: "earn-tab-bot" },
        el("strong", { class: "earn-tab-rate fig" }, tabRate(m)),
        miniSparkline(sp.pts, sp.color)));
    }));
}

function projectionChart(amountZec, apyPct, horizon) {
  const series = projectionSeries(amountZec, apyPct ?? 0, horizon.days, 24);
  return scrubbableChart({
    series,
    width: 460,
    height: 148,
    stroke: "#34d399",
    gradId: "earnAreaGrad",
    horizonLabel: horizon.label,
  });
}

function visualizerPane(market) {
  const m = market.metrics;
  const horizon = activeHorizon();
  const apy = m?.supplyApyPct ?? null;
  const earned = apy != null ? estimateYieldZec(earnState.simAmount, apy, horizon.days) : null;
  const totalOut = earned != null ? (earnState.simAmount + earned).toFixed(4) : "—";
  const availZec = m?.suppliedZec != null && m?.borrowedZec != null
    ? Math.max(0, m.suppliedZec - m.borrowedZec) : m?.suppliedZec;
  return el("div", { class: "earn-viz-pane" },
    el("div", { class: "earn-viz-head" },
      el("div", {},
        el("span", { class: "earn-bal-label" }, "LIVE VARIABLE YIELD"),
        el("div", { class: "earn-apy-row" },
          el("strong", { class: "earn-apy-big fig" }, formatApy(m?.supplyApyPct)),
          el("span", { class: "earn-pill " + (market.live ? "is-live" : "") },
            market.live ? "Live Vault" : "Syncing"))),
      el("div", { class: "earn-horizon-pills" },
        EARN_HORIZONS.map((h) => el("button", {
          class: "earn-h-pill" + (h.id === horizon.id ? " is-active" : ""),
          type: "button",
          onclick: () => { earnState.horizonId = h.id; render(); },
        }, h.label)))),
    projectionChart(earnState.simAmount, apy ?? 0, horizon),
    el("div", { class: "earn-viz-stats" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Projected (" + horizon.label + ")"),
        el("strong", { class: "fig earn-accent" },
          earned != null ? "+" + earned.toFixed(6) + " ZEC" : "—")),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Est. Ending Balance"),
        el("strong", { class: "fig" }, earned != null ? totalOut + " ZEC" : "—")),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Available Liquidity"),
        el("div", { class: "earn-ring-val" },
          capacityRing(100 - (m?.utilizationPct ?? 5), "#34d399"),
          el("strong", { class: "fig" }, formatZecTvl(availZec)))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Collateral Capacity"),
        el("div", { class: "earn-ring-val" },
          capacityRing(m?.maxLtvPct ?? 70, "#a78bfa"),
          el("strong", { class: "fig" }, (m?.maxLtvPct ?? 70) + "% LTV")))));
}

function depositCockpit(market, balanceZec) {
  const maxSlider = Math.max(250, Math.ceil(balanceZec || 0));
  const setAmt = (val) => {
    earnState.simAmount = Math.max(0, Number(val) || 0);
    earnState.boundRoute = null;
    earnState.error = "";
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
      min: "1",
      max: String(maxSlider),
      step: "1",
      value: String(Math.min(maxSlider, Math.max(1, earnState.simAmount))),
      "aria-label": "Adjust ZEC deposit amount",
      oninput: (e) => setAmt(e.target.value),
    }),
    el("div", { class: "earn-preset-row" },
      PRESETS.map((n) => el("button", {
        class: "earn-preset" + (earnState.simAmount === n ? " is-active" : ""),
        type: "button",
        onclick: () => setAmt(n),
      }, n + " ZEC")),
      el("button", {
        class: "earn-preset",
        type: "button",
        disabled: balanceZec == null || balanceZec <= 0,
        onclick: () => setAmt(Math.floor((balanceZec || 0) * 9900) / 10000),
      }, "Max")),
    el("div", { class: "earn-summary-list" },
      el("div", { class: "earn-sum-row" },
        el("span", { class: "muted" }, "Privacy isolation"),
        el("strong", {}, "Isolated Vault")),
      el("div", { class: "earn-sum-row" },
        el("span", { class: "muted" }, "Authorization"),
        el("strong", {}, "Your device approval rule")),
      el("div", { class: "earn-sum-row" },
        el("span", { class: "muted" }, "Withdrawals"),
        el("strong", {}, "Instant to shielded ZEC"))),
    earnState.confirmOpen ? el("div", { class: "earn-inline-route" },
      earnState.boundRoute ? el("div", { class: "earn-summary-list" },
        el("div", { class: "earn-sum-row" },
          el("span", { class: "muted" }, "Verified vault"),
          el("strong", {}, market.title)),
        el("div", { class: "earn-sum-row" },
          el("span", { class: "muted" }, "Bound route quote"),
          el("strong", { class: "fig" }, "#" + earnState.boundRoute.quoteId.slice(0, 10))))
        : el("p", { class: "small muted" },
          earnState.requestingRoute
            ? "Verifying isolated yield vault route and quote deadline…"
            : "Deposits require a server-verified route bound to your exact ZEC amount."),
      earnState.error ? el("p", { class: "small earn-error", role: "alert" }, earnState.error) : null,
      el("div", { class: "earn-drawer-actions" },
        earnState.boundRoute ? el("button", {
          class: "btn sm earn-cta-btn earn-cta-full",
          type: "button",
          disabled: !state.g,
          onclick: () => submitVaultDeposit(market, balanceZec),
        }, state.g ? "Approve Verified Deposit" : "Open a wallet to deposit")
          : el("button", {
            class: "btn sm earn-cta-btn earn-cta-full",
            type: "button",
            disabled: earnState.requestingRoute,
            onclick: () => requestYieldRoute(),
          }, earnState.requestingRoute ? "Verifying Route…" : "Verify Vault Route"),
        el("button", {
          class: "btn sm",
          type: "button",
          onclick: () => {
            earnState.confirmOpen = false;
            earnState.boundRoute = null;
            earnState.error = "";
            render();
          },
        }, "Back")))
      : el("button", {
        class: "btn sm earn-cta-btn earn-cta-full",
        type: "button",
        onclick: () => {
          hapticTap(10);
          earnState.confirmOpen = true;
          requestYieldRoute();
        },
      }, "Deposit " + earnState.simAmount + " ZEC Privately"));
}

const PIPELINE_MAP = {
  "zigs-sol-yield": { heading: "Ring-to-Ring private staking flow", steps: SOL_ROUTE_STEPS },
  "zigs-sol-usd": { heading: "Ring-shielded dollar vault flow", steps: USD_ROUTE_STEPS },
  "zigs-sol-confidential": { heading: "End-to-end encrypted vault flow", steps: CONF_ROUTE_STEPS },
};

function privacyPipeline(active) {
  const cfg = PIPELINE_MAP[active?.id] || { heading: "Confidential yield flow", steps: ROUTE_STEPS };
  return el("section", { class: "earn-pipeline card", "aria-label": "How private yield works" },
    el("div", { class: "pa-card-head" },
      el("h2", {}, cfg.heading),
      el("span", { class: "small muted" }, "Zero custody · Zero wallet linkage")),
    el("div", { class: "earn-pipe-grid" },
      cfg.steps.map(([num, glyph, title, body]) => el("div", { class: "earn-pipe-node" },
        el("div", { class: "earn-pipe-top" },
          el("span", { class: "earn-pipe-num fig" }, num),
          el("span", { class: "earn-principle-icon", "aria-hidden": "true" }, icon(glyph))),
        el("strong", {}, title),
        el("p", { class: "small muted" }, body)))));
}

function positionsSection() {
  const positions = loadEarnPositions(state.gid);
  if (!positions.length) return null;
  return el("section", { class: "card pa-card earn-positions", "aria-label": "Active positions" },
    el("div", { class: "pa-card-head" },
      el("h2", {}, "Active yield positions"),
      el("span", { class: "small muted" }, "Saved locally on this device")),
    el("div", { class: "earn-pos-list" }, positions.map((pos) => {
      const next = pos.status === "pending_approval" ? "deposited"
        : pos.status === "deposited" ? "settled" : null;
      const lbl = pos.status === "pending_approval" ? "Mark earning"
        : pos.status === "deposited" ? "Mark withdrawn" : null;
      const unit = pos.asset === "sol" ? " SOL" : pos.asset === "usdc" ? " USDC" : " ZEC";
      return el("div", { class: "earn-pos-row" },
        el("div", {},
          el("strong", {}, pos.amountZec + unit + " · " + (pos.title || "Shielded ZEC Yield")),
          el("p", { class: "small muted" },
            (EARN_STATUS_LABELS[pos.status] || pos.status)
            + " · " + pos.depositAddress)),
        el("div", { class: "earn-pos-actions" },
          next ? el("button", {
            class: "btn sm",
            type: "button",
            onclick: () => { updateEarnPositionStatus(state.gid, pos.id, next); render(); },
          }, lbl) : null,
          el("button", {
            class: "btn sm",
            type: "button",
            onclick: () => { removeEarnPosition(state.gid, pos.id); render(); },
          }, "Dismiss")));
    })));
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
  const markets = earnState.data?.markets || [];
  const active = markets.find((m) => m.id === earnState.activeId) || markets[0];
  const zecPrice = snap.prices?.zec?.usd ?? 50;
  const totalVaultZec = (markets[0]?.metrics?.suppliedZec ?? 0)
    + (markets[1]?.metrics?.collateralZec ?? 0)
    + (markets[2]?.metrics?.backedSupplyZec ?? 0);
  return el("section", {
    class: "pa-page earn-page", id: "panel-earn", "data-key": "panel-earn",
    tabindex: "-1", "aria-labelledby": "earn-page-title",
  },
  el("header", { class: "earn-stage-head" },
    el("div", { class: "earn-hero-copy" },
      el("span", { class: "earn-eyebrow" },
        el("span", { class: "earn-dot", "aria-hidden": "true" }),
        "Zigs Private Yield & Credit"),
      el("h1", { id: "earn-page-title" }, "Put private Zcash & Solana to work"),
      el("p", { class: "small muted" },
        "Simulate shielded yield or private dollar credit, verify your privacy boundary, "
        + "and approve directly with your devices.")),
    el("div", { class: "earn-hero-right" },
      totalVaultZec > 0 ? el("div", { class: "earn-tvl-kpi" },
        el("span", { class: "earn-bal-label" }, "POOLED VAULT LIQUIDITY"),
        el("strong", { class: "earn-tvl-num fig" }, formatZecTvl(totalVaultZec))) : null,
      el("div", { class: "earn-hero-actions" },
        el("button", {
          class: "btn sm",
          type: "button",
          onclick: () => { hapticTap(8); refreshMarkets(true); },
        }, earnState.loading ? "Syncing…" : "Refresh"),
        el("button", {
          class: "btn sm",
          type: "button",
          onclick: () => { hapticTap(8); ui.tab = "portfolio"; render(); },
        }, icon("portfolio"), "Portfolio")))),
  vaultTabs(markets),
  active ? el("section", { class: "earn-cockpit card", "data-in-view": "1" },
    activeCockpit(active, { zecBal, solBal, usdcBal, zecPrice })) : null,
  active ? optionIntelSection(active) : null,
  positionsSection(),
  privacyPipeline(active));
}
