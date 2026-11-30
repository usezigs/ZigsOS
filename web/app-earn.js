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
  ["approvals", "Multi-device approval", "Every deposit and withdrawal follows your wallet’s approval rule."],
  ["key", "Keys stay on your devices", "Your wallet keys stay on your own devices — Zigs never holds your funds."],
  ["lock", "Privacy first", "Opportunities are vetted to avoid linking your shielded identity on-chain."],
];

const NOTIFY_KEY = "zigs.earn.notify";
function loadNotify() {
  try { return new Set(JSON.parse(localStorage.getItem(NOTIFY_KEY) || "[]")); }
  catch { return new Set(); }
}
function toggleNotify(id) {
  const set = loadNotify();
  if (set.has(id)) set.delete(id); else set.add(id);
  try { localStorage.setItem(NOTIFY_KEY, JSON.stringify([...set])); } catch {}
  render();
}

function fmtBalance(id, amount) {
  if (amount == null) return "—";
  if (id === "zec") return fmtZec(Math.round(amount * 1e8));
  const decimals = id === "usdc" ? 2 : 4;
  return amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: decimals,
  }) + " " + id.toUpperCase();
}

function opportunityCard(item, amount, notified) {
  return el("article", { class: "earn-card" },
    el("div", { class: "earn-card-top" },
      el("span", { class: "pa-coin" }, icon(item.id)),
      el("div", { class: "earn-card-title" },
        el("h3", {}, item.title),
        el("span", { class: "small muted" }, item.chain))),
    el("p", { class: "small muted earn-card-copy" }, item.summary),
    el("div", { class: "earn-card-foot" },
      el("div", { class: "earn-bal" },
        el("span", { class: "earn-bal-label" }, "Your balance"),
        el("strong", { class: "fig" }, fmtBalance(item.id, amount))),
      el("button", {
        class: "btn sm earn-notify-btn" + (notified ? " is-notified" : ""),
        type: "button", "aria-pressed": String(notified),
        onclick: () => toggleNotify(item.id),
      }, notified ? "Notified ✓" : "Notify me")));
}

export function earnView() {
  const snap = state.g ? portfolioSnapshot() : { holdings: [] };
  const byId = new Map(snap.holdings.map((h) => [h.asset, h.amount]));
  const notified = loadNotify();

  return el("section", { class: "pa-page earn-page", id: "panel-earn", "data-key": "panel-earn",
    tabindex: "-1", "aria-labelledby": "earn-page-title" },
  el("header", { class: "earn-hero card" },
    el("div", { class: "earn-hero-copy" },
      el("span", { class: "earn-eyebrow" },
        el("span", { class: "earn-dot", "aria-hidden": "true" }),
        "Coming soon"),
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
      el("span", { class: "small muted" }, "Saved locally in this browser")),
    el("div", { class: "earn-grid" },
      OPPORTUNITIES.map((item) => opportunityCard(item, byId.get(item.id) ?? null,
        notified.has(item.id))))),
  el("section", { class: "card pa-card earn-principles", "aria-labelledby": "earn-rules-heading" },
    el("h2", { id: "earn-rules-heading" }, "How Zigs Earn protects your assets"),
    el("div", { class: "earn-principles-grid" },
      PRINCIPLES.map(([glyph, title, body]) => el("div", { class: "earn-principle-col" },
        el("span", { class: "earn-principle-icon", "aria-hidden": "true" }, icon(glyph)),
        el("strong", {}, title),
        el("p", { class: "small muted" }, body))))));
}
