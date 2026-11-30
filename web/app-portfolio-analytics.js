// Per-chain portfolio analytics using live wallet balances and market prices.
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { state, ui } from "./app-state.js";
import { balanceNow, curChain, curNet, netName } from "./app-chain.js";
import { plainShown } from "./app-sol.js";
import { icon } from "./app-icons.js";
import { portfolioMoney } from "./portfolio-model.js";
import { portfolioSnapshot, refreshPortfolioPrices } from "./app-portfolio.js";
import { render } from "./app-loop.js";

const ASSETS = [
  { id: "zec", symbol: "ZEC", name: "Shielded Zcash", chain: "Zcash", unit: 4 },
  { id: "sol", symbol: "SOL", name: "Solana", chain: "Solana", unit: 4 },
  { id: "usdc", symbol: "USDC", name: "USD Coin", chain: "Solana", unit: 2 },
];

const fmtAmt = (amount, decimals, symbol) => {
  if (amount == null) return "—";
  if (symbol === "ZEC") return fmtZec(Math.round(amount * 1e8));
  const text = amount.toLocaleString("en-US", {
    minimumFractionDigits: Math.min(decimals, 2),
    maximumFractionDigits: decimals,
  });
  return text + " " + symbol;
};

const fmtPct = (share) => (share == null ? "—" : (share * 100).toFixed(1) + "%");

function assetPrivacy(id, isPublic) {
  if (id === "zec") return { label: "Shielded · Ironwood", private: true };
  if (isPublic) return { label: "Public · Solana", private: false };
  return { label: "Confidential · Helius", private: true };
}

function assetStatus(id, holding, isPublic, chain) {
  if (id === "zec") {
    if (chain?.error) return "Sync failed";
    if (chain?.syncing) return "Syncing";
    return holding?.amount == null ? "Not synced" : "Synced";
  }
  if (!isPublic && id === "usdc") return "Private sends";
  return holding?.amount == null ? "Syncing" : "Synced";
}

function buildRows(snap, isPublic, isMainnet) {
  const chain = curChain();
  const byId = new Map(snap.holdings.map((h) => [h.asset, h]));
  const rows = ASSETS.map((meta) => {
    const holding = byId.get(meta.id) || null;
    const price = isMainnet ? snap.prices?.[meta.id]?.usd ?? null : null;
    const amount = holding?.amount ?? null;
    const usd = amount != null && price != null ? amount * price : null;
    const priv = assetPrivacy(meta.id, isPublic);
    return { ...meta, amount, price, usd, priv, status: assetStatus(meta.id, holding, isPublic, chain) };
  });
  const totalUsd = rows.reduce((sum, r) => sum + (r.usd ?? 0), 0);
  const anyValued = rows.some((r) => r.usd != null);
  return { rows, totalUsd: anyValued ? totalUsd : null };
}

function chainSummary(chainName, rows, totalUsd) {
  const items = rows.filter((r) => r.chain === chainName);
  const usd = items.some((r) => r.usd != null)
    ? items.reduce((sum, r) => sum + (r.usd ?? 0), 0) : null;
  const share = usd != null && totalUsd > 0 ? usd / totalUsd : null;
  const active = items.filter((r) => (r.amount ?? 0) > 0).length;
  return { name: chainName, items, usd, share, active };
}

function kpiCard(label, value, note) {
  return el("div", { class: "pa-kpi" },
    el("span", { class: "pa-kpi-label" }, label),
    el("strong", { class: "pa-kpi-value fig" }, value),
    el("span", { class: "pa-kpi-note" }, note));
}

function chainCard(chain, isPublic) {
  const tone = chain.name === "Zcash" ? "zec" : "sol";
  const privacy = chain.name === "Zcash"
    ? "Shielded by Ironwood"
    : isPublic ? "Public Solana" : "Confidential by Helius Privacy Rings";
  return el("article", { class: "pa-chain-card", "data-chain": tone },
    el("div", { class: "pa-chain-head" },
      el("span", { class: "pa-chain-title" },
        el("span", { class: "pa-chain-dot", "data-chain": tone, "aria-hidden": "true" }),
        el("h3", {}, chain.name)),
      el("span", { class: "pa-chain-share fig" }, fmtPct(chain.share))),
    el("p", { class: "pa-chain-usd fig" }, portfolioMoney(chain.usd)),
    el("div", { class: "pa-bar-track", "aria-hidden": "true" },
      el("span", {
        class: "pa-bar-fill",
        "data-chain": tone,
        style: "width:" + ((chain.share ?? 0) * 100).toFixed(1) + "%",
      })),
    el("div", { class: "pa-chain-foot" },
      el("span", { class: "small muted" }, privacy),
      el("span", { class: "small muted" },
        chain.active + " of " + chain.items.length + " funded")));
}

function allocationBar(chains, totalUsd) {
  const hasValue = totalUsd != null && totalUsd > 0;
  if (!hasValue) {
    return el("div", { class: "pa-alloc-empty-state" },
      el("p", { class: "small muted" },
        "No funded balance yet — receive ZEC, SOL, or USDC to see chain allocation."));
  }
  return el("div", { class: "pa-alloc-bar", role: "img",
    "aria-label": "Chain allocation breakdown" },
  chains.map((c) => el("span", {
    class: "pa-alloc-seg",
    "data-chain": c.name === "Zcash" ? "zec" : "sol",
    style: "width:" + ((c.share ?? 0) * 100).toFixed(2) + "%",
  })));
}

function assetRow(row, totalUsd) {
  const share = row.usd != null && totalUsd > 0 ? row.usd / totalUsd : null;
  const pct = ((share ?? 0) * 100).toFixed(1);
  return el("tr", {},
    el("td", { class: "pa-asset-cell" },
      el("span", { class: "pa-coin" }, icon(row.id)),
      el("div", { class: "pa-asset-meta" },
        el("strong", {}, row.name),
        el("span", { class: "small muted" }, row.chain + " · " + row.symbol))),
    el("td", {}, el("span", { class: "pa-pill" }, row.priv.label)),
    el("td", { class: "pa-num fig" }, fmtAmt(row.amount, row.unit, row.symbol)),
    el("td", { class: "pa-num fig" }, row.price != null ? portfolioMoney(row.price) : "—"),
    el("td", { class: "pa-num fig" }, portfolioMoney(row.usd)),
    el("td", { class: "pa-share-cell" },
      el("span", { class: "fig" }, fmtPct(share)),
      el("span", { class: "pa-mini-track", "aria-hidden": "true" },
        el("span", { class: "pa-mini-fill",
          "data-chain": row.chain === "Zcash" ? "zec" : "sol",
          style: "width:" + pct + "%" }))));
}

const RANGES = ["1D", "1W", "1M", "All"];
function rangeSelector() {
  const active = ui.portfolioRange || "1M";
  return el("div", { class: "pa-range-group", role: "group", "aria-label": "Portfolio range" },
    RANGES.map((r) => el("button", {
      class: "pa-range-btn" + (active === r ? " is-active" : ""),
      type: "button", "aria-pressed": String(active === r),
      onclick: () => { ui.portfolioRange = r; render(); },
    }, r)));
}

function overallSyncLabel(rows) {
  if (rows.some((r) => r.status === "Sync failed")) return "Sync issue";
  if (rows.some((r) => r.status === "Syncing")) return "Syncing…";
  return "All synced";
}

function portfolioKpis({ isMainnet, totalUsd, pendingNote, privateShare, chains, fundedCount, rows }) {
  if (!fundedCount) {
    return el("div", { class: "pa-kpis-summary" },
      el("span", { class: "pa-summary-item" },
        el("span", { class: "muted" }, "Total value "),
        el("strong", { class: "fig" }, isMainnet ? portfolioMoney(totalUsd) : "—")),
      el("span", { class: "pa-summary-sep", "aria-hidden": "true" }, "·"),
      el("span", { class: "small muted" }, isMainnet ? pendingNote : "USD on mainnet only"),
      el("span", { class: "pa-summary-sep", "aria-hidden": "true" }, "·"),
      el("span", { class: "small muted" }, "0 of " + rows.length + " assets funded across Zcash & Solana"));
  }
  return el("div", { class: "pa-kpis" },
    kpiCard("Total value", isMainnet ? portfolioMoney(totalUsd) : "—",
      isMainnet ? pendingNote : "USD on mainnet only"),
    kpiCard("Private share", fmtPct(privateShare),
      privateShare == null ? "Shielded & confidential assets" : "Held in shielded pools"),
    kpiCard("Active chains", String(chains.length), "Zcash · Solana"),
    kpiCard("Funded assets", fundedCount + " / " + rows.length, "Across all tracked chains"));
}

function navTo(tab) {
  ui.tab = tab;
  render();
}

export function portfolioAnalyticsView() {
  const isMainnet = state.g ? netName(state.g) === "mainnet" : true;
  const isPublic = state.g ? plainShown() : false;
  const snap = state.g ? portfolioSnapshot() : { holdings: [], prices: {}, loading: false };
  const { rows, totalUsd } = buildRows(snap, isPublic, isMainnet);
  const chains = ["Zcash", "Solana"].map((name) => chainSummary(name, rows, totalUsd));
  const privateUsd = rows.filter((r) => r.priv.private).reduce((s, r) => s + (r.usd ?? 0), 0);
  const privateShare = totalUsd != null && totalUsd > 0 ? privateUsd / totalUsd : null;
  const fundedCount = rows.filter((r) => (r.amount ?? 0) > 0).length;
  const zecBal = curChain()?.bal ? balanceNow(curChain().bal) : null;
  const pendingNote = zecBal?.pending ? fmtZec(zecBal.pending) + " incoming" : "Live balances";

  return el("section", { class: "pa-page", id: "panel-portfolio", "data-key": "panel-portfolio",
    tabindex: "-1", "aria-labelledby": "portfolio-analytics-title" },
  el("header", { class: "pa-head" },
    el("div", { class: "pa-head-text" },
      el("h1", { id: "portfolio-analytics-title" }, "Portfolio"),
      el("p", { class: "small muted" }, isMainnet
        ? "Asset allocation, privacy coverage, and live market values across Zcash and Solana."
        : "Asset breakdown on " + (state.g ? curNet().label : "testnet") + " (USD valuation is mainnet only).")),
    el("div", { class: "pa-head-actions" },
      el("button", { class: "btn sm", type: "button", disabled: snap.loading,
        onclick: () => refreshPortfolioPrices() },
      icon("refresh"), snap.loading ? "Refreshing…" : "Refresh prices"),
      el("button", { class: "btn sm", type: "button",
        onclick: () => navTo("earn") }, icon("earn"), "Explore Earn"))),
  portfolioKpis({ isMainnet, totalUsd, pendingNote, privateShare, chains, fundedCount, rows }),
  el("section", { class: "card pa-card", "aria-labelledby": "pa-chains-heading" },
    el("div", { class: "pa-card-head" },
      el("h2", { id: "pa-chains-heading" }, "Allocation by chain"),
      totalUsd != null && totalUsd > 0
        ? el("div", { class: "row-actions" }, rangeSelector(),
          el("span", { class: "small muted" }, portfolioMoney(totalUsd) + " total"))
        : el("span", { class: "small muted" }, "No funded balance yet")),
    allocationBar(chains, totalUsd),
    el("div", { class: "pa-chain-grid" }, chains.map((c) => chainCard(c, isPublic)))),
  el("section", { class: "card pa-card", "aria-labelledby": "pa-assets-heading" },
    el("div", { class: "pa-card-head" },
      el("div", { class: "pa-card-title-row" },
        el("h2", { id: "pa-assets-heading" }, "Assets across chains"),
        el("span", { class: "pa-pill" }, overallSyncLabel(rows))),
      el("div", { class: "row-actions" },
        el("button", { class: "btn ghost sm", type: "button",
          onclick: () => navTo("send") }, "Send"),
        el("button", { class: "btn ghost sm", type: "button",
          onclick: () => navTo("swap") }, "Swap"))),
    el("div", { class: "pa-table-wrap" },
      el("table", { class: "pa-table" },
        el("thead", {}, el("tr", {},
          el("th", {}, "Asset"),
          el("th", {}, "Privacy"),
          el("th", { class: "pa-num" }, "Balance"),
          el("th", { class: "pa-num" }, "Price"),
          el("th", { class: "pa-num" }, "Value"),
          el("th", {}, "Share"))),
        el("tbody", {}, rows.map((row) => assetRow(row, totalUsd)))))));
}
