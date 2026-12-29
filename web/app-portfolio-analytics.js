// The same holdings and freshness rules as the overview chart. No partial allocations.
import { el, groupName } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { state, ui } from "./app-state.js";
import { balanceNow, curChain, netName } from "./app-chain.js";
import { plainShown, solMode } from "./app-sol.js";
import { icon } from "./app-icons.js";
import { portfolioBalanceCurrent, portfolioMoney } from "./portfolio-model.js";
import { portfolioSnapshot, refreshPortfolioPrices } from "./app-portfolio.js";
import { focusAfter, render } from "./app-loop.js";

const precision = { sol: 9, usdc: 6 };

function assetAmount(asset, amount) {
  if (asset === "zec") return fmtZec(Math.round(amount * 1e8));
  return amount.toLocaleString("en-US", {
    minimumFractionDigits: 2, maximumFractionDigits: precision[asset],
  }) + " " + asset.toUpperCase();
}

function holdingRow(holding, snap, mainnet, plain) {
  const { asset, amount, at } = holding;
  const zec = asset === "zec";
  const chain = zec ? "Zcash" : "Solana";
  const network = mainnet ? "Mainnet" : zec ? "Testnet" : "Devnet";
  const privacy = zec ? "Shielded" : plain ? "Public" : "Private";
  const known = Number.isFinite(amount) && amount >= 0;
  const current = known && portfolioBalanceCurrent(at, snap.now);
  const price = snap.prices[asset]?.usd;
  const valued = mainnet && !snap.current.missing.includes(asset);
  const pending = zec && known && balanceNow(curChain().bal).pending;
  const note = !known ? "Balance unavailable" : !current ? "Last known balance"
    : mainnet && !valued ? "Price unavailable" : null;
  return el("li", { class: "pa-holding" },
    el("div", { class: "pa-asset-cell" },
      el("span", { class: "pa-coin" }, icon(asset)),
      el("div", { class: "pa-asset-meta" },
        el("strong", {}, privacy + " " + asset.toUpperCase()),
        el("span", { class: "small muted" }, chain + " " + network))),
    el("div", { class: "pa-amount" },
      el("strong", { class: "fig", "data-balance": known ? "" : null }, known ? assetAmount(asset, amount) : "—"),
      pending ? el("span", { class: "small muted", "data-balance": "" }, fmtZec(pending) + " incoming") : null,
      note ? el("span", { class: "small muted" }, note) : null),
    valued ? el("div", { class: "pa-amount" },
      el("strong", { class: "fig", "data-balance": "" }, portfolioMoney(amount === 0 ? 0 : amount * price)),
      price ? el("span", { class: "small muted" }, portfolioMoney(price) + " each") : null) : null);
}

function allocation({ holdings, value }) {
  if (!value) return null;
  const totals = new Map();
  for (const { asset, amount, usd } of holdings) {
    const chain = asset === "zec" ? "Zcash" : "Solana";
    totals.set(chain, (totals.get(chain) || 0) + amount * usd);
  }
  return el("section", { class: "card pa-card", "aria-labelledby": "pa-chains-heading" },
    el("h2", { id: "pa-chains-heading" }, "Allocation by chain"),
    ...Array.from(totals, ([name, total]) => {
      const percent = (total / value * 100).toFixed(1) + "%";
      return el("div", { class: "pa-allocation" },
        el("div", { class: "pa-chain-head" }, el("strong", {}, name),
          el("span", { class: "fig", "data-balance": "" }, portfolioMoney(total) + " · " + percent)),
        el("div", { class: "pa-bar-track", "aria-hidden": "true" },
          el("span", { class: "pa-bar-fill", "data-chain": name === "Zcash" ? "zec" : "sol",
            style: "width:" + percent })));
    }));
}

function valuation(snap, mainnet) {
  if (!mainnet) return "Test balances have no dollar value.";
  if (snap.loading) return "Checking prices…";
  const missing = snap.current.missing;
  if (!missing.length) return "Estimated value of the balances below, including incoming ZEC.";
  const list = missing.map(id => id.toUpperCase()).join(", ");
  return "Waiting for a current balance or price for " + list + ".";
}

function open(tab) {
  ui.tab = tab;
  focusAfter("panel-" + tab, true, { scroll: true });
  render();
}

export function portfolioAnalyticsView() {
  if (!state.g) return el("p", { role: "status" }, "Open a wallet to see its portfolio.");
  const mainnet = netName(state.g) === "mainnet";
  const plain = plainShown() || solMode() === "plain";
  const snap = portfolioSnapshot();
  const total = mainnet && snap.current.observation;
  const scope = plain ? "Shielded ZEC and public Solana balances. Public ZEC is separate."
    : "Private balances only. See Home for public balances.";
  return el("section", { class: "pa-page", id: "panel-portfolio", "data-key": "panel-portfolio",
    tabindex: "-1", "aria-labelledby": "portfolio-analytics-title" },
  el("header", { class: "pa-head" },
    el("div", { class: "pa-head-text" },
      el("h1", { id: "portfolio-analytics-title" }, "Portfolio"),
      el("p", { class: "small muted" }, groupName(state.gid) + " · " + (mainnet ? "Mainnet" : "Test networks"))),
    mainnet ? el("button", { class: "btn", type: "button", "data-key": "portfolio-refresh",
      "aria-disabled": String(snap.loading || !!snap.retryAfterMs), onclick: refreshPortfolioPrices },
    icon("refresh"), snap.loading ? "Refreshing…" : snap.retryAfterMs ? "Retry in a minute" : "Refresh prices") : null),
  el("section", { class: "card pa-card", "aria-labelledby": "pa-valuation" },
    el("div", { role: "status" },
      el("h2", { id: "pa-valuation", class: "pa-value fig", "data-balance": total ? "" : null }, total ? portfolioMoney(total.value)
        : mainnet ? "Total unavailable" : "Test balances"),
      el("p", { class: "pa-scope" }, !plain && total ? "Estimated private balance" : scope),
      !plain && total ? el("p", { class: "small muted" }, "See Home for public balances.") : null,
      el("p", { class: "small muted" }, valuation(snap, mainnet)),
      snap.failed ? el("p", { class: "small warn" }, "Price refresh failed. Zigs will retry in a minute.") : null),
    el("ul", { class: "pa-holdings", "aria-label": "Balances by asset" },
      snap.holdings.map(h => holdingRow(h, snap, mainnet, plain)))),
  total ? allocation(total) : null,
  el("div", { class: "row-actions" }, ["Send", "Swap", "Earn"].map(label =>
    el("button", { class: "btn", type: "button", "data-portfolio-action": label.toLowerCase(),
      onclick: () => open(label.toLowerCase()) }, label))));
}
