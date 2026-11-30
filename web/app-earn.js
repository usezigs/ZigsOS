// Private-asset Earn workspace, ready to populate with curated yield opportunities.
import { el } from "./app-dom.js";
import { fmtZec } from "./app-kit.js";
import { state, ui } from "./app-state.js";
import { icon } from "./app-icons.js";
import { portfolioSnapshot } from "./app-portfolio.js";
import { render } from "./app-loop.js";

const OPPORTUNITIES = [
  {
    id: "zec",
    title: "Shielded ZEC",
    chain: "Zcash · Ironwood",
    summary: "Earn on shielded Zcash without unshielding to a transparent address.",
  },
  {
    id: "sol",
    title: "Private SOL",
    chain: "Solana · Helius Privacy Rings",
    summary: "Private staking and yield routes designed for confidential Solana balances.",
  },
  {
    id: "usdc",
    title: "Private USDC",
    chain: "Solana · Confidential Dollar",
    summary: "Dollar-denominated yield opportunities while preserving wallet privacy.",
  },
];

const PRINCIPLES = [
  ["Multi-device approval", "Every deposit and withdrawal follows your wallet’s approval rule."],
  ["Non-custodial keys", "Your threshold shares stay on your devices — never held by Zigs."],
  ["Privacy first", "Opportunities are vetted to avoid linking your shielded identity on-chain."],
];

function fmtBalance(id, amount) {
  if (amount == null) return "—";
  if (id === "zec") return fmtZec(Math.round(amount * 1e8));
  const decimals = id === "usdc" ? 2 : 4;
  return amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: decimals,
  }) + " " + id.toUpperCase();
}

function opportunityCard(item, amount) {
  return el("article", { class: "earn-card" },
    el("div", { class: "earn-card-top" },
      el("span", { class: "pa-coin" }, icon(item.id)),
      el("div", { class: "earn-card-title" },
        el("h3", {}, item.title),
        el("span", { class: "small muted" }, item.chain)),
      el("span", { class: "earn-badge" }, "Coming soon")),
    el("p", { class: "small muted earn-card-copy" }, item.summary),
    el("div", { class: "earn-card-foot" },
      el("div", { class: "earn-bal" },
        el("span", { class: "earn-bal-label" }, "Your balance"),
        el("strong", { class: "fig" }, fmtBalance(item.id, amount))),
      el("span", { class: "earn-rate small muted" }, "Yield opportunities TBA")));
}

export function earnView() {
  const snap = state.g ? portfolioSnapshot() : { holdings: [] };
  const byId = new Map(snap.holdings.map((h) => [h.asset, h.amount]));

  return el("section", { class: "pa-page earn-page", id: "panel-earn", "data-key": "panel-earn",
    tabindex: "-1", "aria-labelledby": "earn-page-title" },
  el("header", { class: "earn-hero card" },
    el("div", { class: "earn-hero-copy" },
      el("span", { class: "earn-eyebrow" },
        el("span", { class: "earn-dot", "aria-hidden": "true" }),
        "Private yield · Coming soon"),
      el("h1", { id: "earn-page-title" }, "Earn on your private assets"),
      el("p", { class: "small muted" },
        "Put idle shielded ZEC, Private SOL, and Private USDC to work without exposing your "
        + "wallet history. Curated, audited opportunities will appear here as they launch.")),
    el("div", { class: "earn-hero-actions" },
      el("button", { class: "btn sm", type: "button",
        onclick: () => { ui.tab = "portfolio"; render(); } },
      icon("portfolio"), "View Portfolio"))),
  el("section", { class: "earn-section", "aria-labelledby": "earn-slots-heading" },
    el("div", { class: "pa-card-head" },
      el("h2", { id: "earn-slots-heading" }, "Upcoming private yield tracks"),
      el("span", { class: "small muted" }, "No live yield vaults yet")),
    el("div", { class: "earn-grid" },
      OPPORTUNITIES.map((item) => opportunityCard(item, byId.get(item.id) ?? null)))),
  el("section", { class: "card pa-card earn-principles", "aria-labelledby": "earn-rules-heading" },
    el("h2", { id: "earn-rules-heading" }, "How Zigs Earn protects your assets"),
    el("div", { class: "earn-principles-grid" },
      PRINCIPLES.map(([title, body]) => el("div", { class: "earn-principle" },
        el("strong", {}, title),
        el("p", { class: "small muted" }, body))))));
}
