// Phase S3 UI: Encrypted Confidential Vaults (100% white-labeled, audit-gated).
// Zero-public-hop yield simulation across Private Ring Escrow, MPC Dollar Vault,
// and Confidential Streaming Vault with explicit audit-gate readiness.
import { el } from "./app-dom.js";
import { icon } from "./app-icons.js";
import { render } from "./app-loop.js";
import { hapticTap, scrubbableChart } from "./app-earn-fx.js";
import {
  EARN_HORIZONS,
  estimateYieldZec,
  formatApy,
  formatUsd,
  projectionSeries,
} from "./earn-model.js";

const NOTIFY_KEY = "zigs.earn.notify.confidential";

const DEFAULT_CONF_VAULTS = [
  {
    id: "conf-ring-escrow",
    label: "Private Ring Escrow Stake",
    asset: "SOL",
    estApyPct: 6.52,
    readinessLabel: "Audit Gate",
    privacyScore: "Zero Public Hop",
    summary: "Programmable Ring escrow stakes SOL atomically inside encrypted state.",
  },
  {
    id: "conf-mpc-dollar",
    label: "Encrypted MPC Dollar Vault",
    asset: "USDC",
    estApyPct: 4.34,
    readinessLabel: "Mainnet Preview",
    privacyScore: "Encrypted Balances",
    summary: "Multi-party encrypted vault accounting with hidden deposit size and yield.",
  },
  {
    id: "conf-stream-vault",
    label: "Confidential Streaming Vault",
    asset: "USDC",
    estApyPct: 4.79,
    readinessLabel: "Protocol Audit",
    privacyScore: "ZK-Encrypted Shares",
    summary: "Native confidential-transfer vault shares with zero plaintext balance exposure.",
  },
];

const confState = {
  strategyId: "conf-ring-escrow",
  horizonId: "1y",
  amountSol: 10,
  amountUsd: 1000,
  notified: false,
};

function isNotified() {
  if (confState.notified) return true;
  try {
    return globalThis.localStorage?.getItem(NOTIFY_KEY) === "1";
  } catch {
    return false;
  }
}

function toggleNotify() {
  const next = !isNotified();
  confState.notified = next;
  try {
    globalThis.localStorage?.setItem(NOTIFY_KEY, next ? "1" : "0");
  } catch { /* ignore storage restrictions */ }
  hapticTap(10);
  render();
}

function activeHorizon() {
  return EARN_HORIZONS.find((h) => h.id === confState.horizonId) || EARN_HORIZONS[2];
}

function activeVault(market) {
  const list = market.metrics?.strategies || DEFAULT_CONF_VAULTS;
  return list.find((s) => s.id === confState.strategyId) || list[0];
}

function fmtAmount(val, asset) {
  if (val == null || !Number.isFinite(Number(val))) return "—";
  return asset === "USDC" ? formatUsd(val) : Number(val).toFixed(4) + " SOL";
}

function confVisualizer(vault) {
  const horizon = activeHorizon();
  const isUsd = vault.asset === "USDC";
  const amt = isUsd ? confState.amountUsd : confState.amountSol;
  const earned = estimateYieldZec(amt, vault.estApyPct, horizon.days);
  const totalOut = earned != null ? fmtAmount(amt + earned, vault.asset) : "—";
  const series = projectionSeries(amt, vault.estApyPct, horizon.days, 24);
  return el("div", { class: "earn-viz-pane" },
    el("div", { class: "earn-viz-head" },
      el("div", {},
        el("span", { class: "earn-bal-label" }, "BENCHMARK CONFIDENTIAL APY"),
        el("div", { class: "earn-apy-row" },
          el("strong", { class: "earn-apy-big fig" }, formatApy(vault.estApyPct)),
          el("span", { class: "earn-pill" }, vault.privacyScore))),
      el("div", { class: "earn-horizon-pills" },
        EARN_HORIZONS.map((h) => el("button", {
          class: "earn-h-pill" + (h.id === horizon.id ? " is-active" : ""),
          type: "button",
          onclick: () => { hapticTap(6); confState.horizonId = h.id; render(); },
        }, h.label)))),
    scrubbableChart({
      series,
      width: 460,
      height: 140,
      stroke: "#818cf8",
      gradId: "earnConfGrad",
      horizonLabel: horizon.label,
      unit: vault.asset,
    }),
    el("div", { class: "earn-viz-stats" },
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Projected (" + horizon.label + ")"),
        el("strong", { class: "fig earn-accent" },
          earned != null ? "+" + fmtAmount(earned, vault.asset) : "—")),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Est. Ending Balance"),
        el("strong", { class: "fig" }, totalOut)),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Public Conversion Hop"),
        el("strong", { class: "fig earn-accent" }, "None (0 Hops)")),
      el("div", { class: "earn-stat" },
        el("span", { class: "earn-bal-label" }, "Activation Gate"),
        el("strong", {}, vault.readinessLabel))));
}

function confControls(market, vault) {
  const list = market.metrics?.strategies || DEFAULT_CONF_VAULTS;
  const isUsd = vault.asset === "USDC";
  const amt = isUsd ? confState.amountUsd : confState.amountSol;
  const presets = isUsd ? [100, 500, 1000, 5000] : [1, 5, 10, 25];
  const setAmt = (v) => {
    const n = Math.max(0, Number(v) || 0);
    if (isUsd) confState.amountUsd = n;
    else confState.amountSol = n;
    render();
  };
  const notified = isNotified();
  return el("div", { class: "earn-cockpit-pane" },
    el("div", { class: "earn-cockpit-head" },
      el("span", { class: "earn-bal-label" }, "ENCRYPTED VAULT ARCHITECTURE"),
      el("span", { class: "small muted" }, "Audit-Gated Preview")),
    el("div", { class: "earn-strat-list" },
      list.map((s) => el("button", {
        class: "earn-strat-btn" + (s.id === vault.id ? " is-active" : ""),
        type: "button",
        onclick: () => {
          hapticTap(10);
          confState.strategyId = s.id;
          render();
        },
      },
      el("div", { class: "earn-strat-top" },
        el("strong", {}, s.label),
        el("span", { class: "fig earn-accent" }, formatApy(s.estApyPct))),
      el("span", { class: "small muted" }, s.summary)))),
    el("div", { class: "earn-amount-box" },
      el("span", { class: "pa-coin" }, icon(isUsd ? "usdc" : "sol")),
      el("input", {
        class: "earn-amount-input fig",
        "data-key": "conf-amount",
        type: "number",
        step: "any",
        min: "0",
        value: String(amt),
        "aria-label": "Confidential vault simulation amount",
        oninput: (e) => setAmt(e.target.value),
      }),
      el("span", { class: "earn-unit" }, vault.asset)),
    el("div", { class: "earn-preset-row" },
      presets.map((n) => el("button", {
        class: "earn-preset" + (amt === n ? " is-active" : ""),
        type: "button",
        onclick: () => { hapticTap(8); setAmt(n); },
      }, isUsd ? "$" + n.toLocaleString("en-US") : n + " SOL"))),
    el("div", { class: "earn-inline-route" },
      el("div", { class: "earn-summary-list" },
        el("div", { class: "earn-sum-row" },
          el("span", { class: "muted" }, "Privacy guarantee"),
          el("strong", { class: "earn-accent" }, vault.privacyScore)),
        el("div", { class: "earn-sum-row" },
          el("span", { class: "muted" }, "Execution status"),
          el("strong", {}, "Locked pending mainnet audit"))),
      el("p", { class: "small muted" },
        "Zigs keeps zero-public-hop confidential vaults locked until independent "
        + "cryptographic audits and verified mainnet route contracts are published."),
      el("button", {
        class: "btn sm earn-cta-btn earn-cta-full",
        "data-key": "conf-notify",
        type: "button",
        onclick: toggleNotify,
      }, notified ? "Activation Alert Saved Locally" : "Notify Me When Audit Gate Opens")));
}

export function confidentialCockpitView(market) {
  const vault = activeVault(market);
  return el("div", { class: "earn-cockpit-grid" },
    confVisualizer(vault),
    confControls(market, vault));
}
