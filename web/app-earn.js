// White-labeled Zigs Earn workspace: interactive SVG yield simulator, segmented
// vault stage, visual confidential routing diagram, and native FROST handoff.
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { showBanner, state, ui } from "./app-state.js";
import { icon } from "./app-icons.js";
import { portfolioSnapshot } from "./app-portfolio.js";
import { focusAfter, render } from "./app-loop.js";
import { openSend } from "./app-send.js";
import { netName } from "./app-chain.js";
import { creditCockpitView } from "./app-earn-credit.js";
import { composableCockpitView } from "./app-earn-composable.js";
import { solCockpitView } from "./app-earn-sol.js";
import { solUsdCockpitView } from "./app-earn-sol-usd.js";
import { confidentialCockpitView } from "./app-earn-confidential.js";
import { capacityRing, hapticTap, scrubbableChart } from "./app-earn-fx.js";
import {
  EARN_HORIZONS,
  EARN_OPTION_PROFILES,
  EARN_STATUS_LABELS,
  earnHeadline,
  estimateYieldZec,
  formatProjection,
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
const ROUTE_STEPS = [
  ["01", "approvals", "Shielded Wallet", "Approved locally by your devices"],
  ["02", "lock", "Private Routing", "Breaks link to your main wallet"],
  ["03", "key", "Isolated Vault", "Withdrawals depend on available liquidity"],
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
  if (!saveEarnPosition(gid, pos)) {
    showBanner("bad", "Couldn’t save the local Earn note. You can still review the transfer.");
  }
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
        el("span", { class: "earn-bal-label" }, "HOW IT WORKS"),
        el("span", { class: "earn-pill" }, "Risk model")),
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

function selectVault(id) {
  if (earnState.activeId === id) return;
  earnState.activeId = id;
  earnState.error = "";
  render();
}

function moveVault(event, markets, index) {
  const count = markets.length;
  const keys = {
    Home: 0, End: count - 1,
    ArrowLeft: (index + count - 1) % count, ArrowRight: (index + 1) % count,
  };
  if (!Object.hasOwn(keys, event.key)) return;
  event.preventDefault();
  const next = markets[keys[event.key]].id;
  if (next === earnState.activeId) return;
  focusAfter("earn-tab-" + next, true);
  selectVault(next);
}

function vaultTabs(markets, active) {
  return el("div", { class: "earn-tabs", role: "tablist", "aria-label": "Yield vaults" },
    markets.map((m, index) => {
      const selected = m.id === active.id;
      const { rate, badge } = earnHeadline(m);
      return el("button", {
        class: "earn-tab" + (selected ? " is-active" : ""),
        type: "button",
        role: "tab",
        id: "earn-tab-" + m.id,
        "data-key": "earn-tab-" + m.id,
        tabindex: selected ? "0" : "-1",
        "aria-controls": "earn-vault",
        "aria-selected": String(selected),
        onkeydown: event => moveVault(event, markets, index),
        onclick: () => { hapticTap(10); selectVault(m.id); },
      },
      el("div", { class: "earn-tab-top" },
        el("span", { class: "earn-tab-title" }, m.title),
        selected ? icon("check") : null),
      el("div", { class: "earn-tab-bot" },
        el("strong", { class: "earn-tab-rate fig" }, rate),
        el("span", { class: "earn-tab-badge" }, badge)));
    }));
}

function projectionChart(amountZec, apyPct, horizon) {
  const series = projectionSeries(amountZec, apyPct ?? 0, horizon.days, 24);
  return scrubbableChart({
    series,
    width: 460,
    height: 148,
    gradId: "earnAreaGrad",
    horizonLabel: horizon.label,
  });
}

function visualizerPane(market) {
  const m = market.metrics;
  const horizon = activeHorizon();
  const apy = Number.isFinite(m?.supplyApyPct) ? m.supplyApyPct : null;
  const earned = apy != null ? estimateYieldZec(earnState.simAmount, apy, horizon.days) : null;
  const totalOut = earned == null ? "—" : formatProjection(earnState.simAmount + earned, "ZEC");
  const availZec = m?.suppliedZec != null && m?.borrowedZec != null
    ? Math.max(0, m.suppliedZec - m.borrowedZec) : null;
  return el("div", { class: "earn-viz-pane" },
    el("div", { class: "earn-viz-head" },
      el("div", {},
        el("span", { class: "earn-bal-label" }, "Variable yield · APY"),
        el("div", { class: "earn-apy-row" },
          el("strong", { class: "earn-apy-big fig" }, formatApy(m?.supplyApyPct)),
          el("span", { class: "earn-pill " + (market.live ? "is-live" : "") },
            apy == null ? "Rate unavailable" : market.live ? "Variable" : "Example"))),
      el("div", { class: "earn-horizon-pills" },
        EARN_HORIZONS.map((h) => el("button", {
          class: "earn-h-pill" + (h.id === horizon.id ? " is-active" : ""),
          "aria-pressed": String(h.id === horizon.id),
          type: "button",
          onclick: () => { earnState.horizonId = h.id; render(); },
        }, h.label)))),
    apy == null ? null : projectionChart(earnState.simAmount, apy, horizon),
    el("div", { class: "earn-viz-stats" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Projected (" + horizon.label + ")"),
        el("strong", { class: "fig earn-accent" },
          formatProjection(earned, "ZEC", true))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Est. Ending Balance"),
        el("strong", { class: "fig" }, totalOut)),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Available Liquidity"),
        el("div", { class: "earn-ring-val" },
          availZec != null && m.suppliedZec > 0
            ? capacityRing(100 * availZec / m.suppliedZec, "var(--ok)") : null,
          el("strong", { class: "fig" }, formatZecTvl(availZec)))),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Collateral Capacity"),
        el("div", { class: "earn-ring-val" },
          m?.maxLtvPct == null ? null : capacityRing(m.maxLtvPct, "var(--accent)"),
          el("strong", { class: "fig" }, m?.maxLtvPct == null ? "—" : m.maxLtvPct + "% LTV")))));
}

function depositCockpit(market, balanceZec) {
  const maxSlider = Math.max(250, Math.ceil(balanceZec || 0), Math.ceil(earnState.simAmount));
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
      min: "0",
      max: String(maxSlider),
      step: "any",
      value: String(earnState.simAmount),
      "aria-valuetext": fmtBalance(earnState.simAmount),
      "aria-label": "Adjust ZEC deposit amount",
      oninput: (e) => setAmt(e.target.value),
    }),
    el("div", { class: "earn-preset-row" },
      PRESETS.map((n) => el("button", {
        class: "earn-preset" + (earnState.simAmount === n ? " is-active" : ""),
        "aria-pressed": String(earnState.simAmount === n),
        type: "button",
        onclick: () => setAmt(n),
      }, n + " ZEC")),
      el("button", {
        class: "earn-preset",
        type: "button",
        disabled: balanceZec == null || balanceZec <= 0,
        onclick: () => setAmt(Math.floor((balanceZec || 0) * 9900) / 10000),
      }, "≈99%")),
    el("div", { class: "earn-summary-list" },
      el("div", { class: "earn-sum-row" },
        el("span", { class: "muted" }, "Privacy isolation"),
        el("strong", {}, "Isolated Vault")),
      el("div", { class: "earn-sum-row" },
        el("span", { class: "muted" }, "Authorization"),
        el("strong", {}, "Your device approval rule")),
      el("div", { class: "earn-sum-row" },
        el("span", { class: "muted" }, "Withdrawals"),
        el("strong", {}, "Subject to pool liquidity"))),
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
        }, state.g ? "Review deposit in Send" : "Open a wallet to deposit")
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
      }, "Request quote for " + earnState.simAmount + " ZEC"));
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

function editNote(id, status) {
  const saved = status ? updateEarnPositionStatus(state.gid, id, status)
    : removeEarnPosition(state.gid, id);
  if (!saved) showBanner("bad", "Couldn’t change the note. Check browser storage and try again.");
  render();
}

function positionsSection() {
  const positions = loadEarnPositions(state.gid);
  if (!positions) {
    return el("p", { class: "earn-error small", role: "status" },
      "Couldn’t read the Earn notes on this device. Check browser storage and refresh.");
  }
  if (!positions.length) return null;
  return el("section", { class: "card pa-card earn-positions", "aria-label": "Local Earn notes" },
    el("div", { class: "pa-card-head" },
      el("h2", {}, "Earn notes"),
      el("span", { class: "small muted" }, "Only on this device. Check Activity to verify transfers.")),
    el("div", { class: "earn-pos-list" }, positions.map((pos) => {
      const next = pos.status === "pending_approval" ? "deposited"
        : pos.status === "deposited" ? "settled" : null;
      const lbl = pos.status === "pending_approval" ? "Note as earning"
        : pos.status === "deposited" ? "Note as withdrawn" : null;
      const unit = pos.asset === "sol" ? " SOL" : pos.asset === "usdc" ? " USDC" : " ZEC";
      return el("div", { class: "earn-pos-row" },
        el("div", {},
          el("strong", {}, pos.amountZec + unit + " · " + (pos.title || "Shielded ZEC Yield")),
          el("p", { class: "small muted" },
            (EARN_STATUS_LABELS[pos.status] || "Unverified note")
            + " · " + pos.depositAddress)),
        el("div", { class: "earn-pos-actions" },
          next ? el("button", {
            class: "btn sm",
            type: "button",
            onclick: () => editNote(pos.id, next),
          }, lbl) : null,
          el("button", {
            class: "btn sm",
            type: "button",
            onclick: () => editNote(pos.id),
          }, "Remove note")));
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
  const zecPrice = snap.prices?.zec?.usd;
  const balances = [
    markets.find(m => m.id === "zigs-zec-yield")?.metrics?.suppliedZec,
    markets.find(m => m.id === "zigs-zec-credit")?.metrics?.collateralZec,
    markets.find(m => m.id === "zigs-zec-composable")?.metrics?.backedSupplyZec,
  ];
  const totalVaultZec = balances.every(Number.isFinite) ? balances.reduce((a, b) => a + b) : null;
  return el("section", {
    class: "pa-page earn-page", id: "panel-earn", "data-key": "panel-earn",
    tabindex: "-1", "aria-labelledby": "earn-page-title",
  },
  el("header", { class: "earn-stage-head" },
    el("div", { class: "earn-hero-copy" },
      el("span", { class: "earn-eyebrow" },
        el("span", { class: "earn-dot", "aria-hidden": "true" }),
        "Zigs Private Yield & Credit"),
      el("h1", { id: "earn-page-title" }, "Earn and borrow"),
      el("p", { class: "small muted" },
        "Compare projected returns and borrowing costs before you approve.")),
    el("div", { class: "earn-hero-right" },
      totalVaultZec > 0 ? el("div", { class: "earn-tvl-kpi" },
        el("span", { class: "earn-bal-label" }, "Total across ZEC vaults"),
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
  active ? vaultTabs(markets, active) : el("p", { class: "small muted", role: "status" },
    earnState.loading ? "Checking markets…" : "Markets unavailable. Select Refresh to try again."),
  active ? el("section", {
    class: "earn-cockpit card", "data-in-view": "1", role: "tabpanel",
    id: "earn-vault", "aria-labelledby": "earn-tab-" + active.id,
  },
    active.id === "zigs-zec-credit" && !zecPrice
      ? el("p", { class: "earn-price-note" }, "ZEC price unavailable. This simulation assumes $50 per ZEC.")
      : null,
    activeCockpit(active, { zecBal, solBal, usdcBal, zecPrice })) : null,
  active ? optionIntelSection(active) : null,
  positionsSection(),
  active ? privacyPipeline(active) : null);
}
