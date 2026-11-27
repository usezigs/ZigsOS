// Plans page and the short Pro notices shown where a Pro tool would start new work.
// Presentation only: the plan service decides which plan a wallet has.
import { state, ui } from "./app-state.js";
import { el } from "./app-dom.js";
import { sculptedIcon } from "./icon-objects.js";
import { focusAfter, render } from "./app-loop.js";
import { effectiveWalletPlan, plansFeatureEnabled } from "./app-plan-state.js";
import { ENTERPRISE_FEATURES, ESSENTIALS, PRO_FEATURES, PRO_INTERVAL, PRO_LAPSE, PRO_PRICE_DISPLAY,
  planAllows, planTier, proAccess, proStatusText, tierLabel } from "./plan-tier-model.js";

export const PLANS_TAB = "feature-plans";
const currentPlan = () => effectiveWalletPlan(state.g);
export const currentTier = () => planTier(currentPlan());
export const proToolAllowed = (key) => planAllows(currentPlan(), key,
  { plansEnabled: plansFeatureEnabled() });
// The messaging account belongs to this browser, not to one wallet, and opening a
// contact leaves the wallet. Its Pro tools follow any wallet held here.
export const deviceProToolAllowed = (key) => {
  const options = { plansEnabled: plansFeatureEnabled() };
  return planAllows(currentPlan(), key, options)
    || state.groups.some((wallet) => planAllows(effectiveWalletPlan(wallet), key, options));
};
export function openPlans() {
  ui.tab = PLANS_TAB; focusAfter("panel-" + PLANS_TAB, true); render();
}

const list = (items, cls = "plan-list") => el("ul", { class: cls }, items.map((item) => el("li", {}, item)));
const featureList = (features) => el("ul", { class: "plan-list plan-features" }, features.map((item) =>
  el("li", {}, el("span", { class: "plan-feature-name" }, item.label),
    item.status === "planned" ? el("span", { class: "plan-chip" }, "Not available yet") : null,
    item.description ? el("span", { class: "small muted plan-feature-copy" }, item.description) : null)));

function planCard({ tier, title, promise, price, current, body }) {
  return el("article", { class: "plan-card" + (current ? " current" : ""), "data-plan-tier": tier,
    "aria-labelledby": "plan-title-" + tier },
  el("header", { class: "plan-card-head" },
    el("h2", { id: "plan-title-" + tier }, title),
    current ? el("span", { class: "plan-chip plan-chip-current" }, "Your plan") : null),
  el("p", { class: "plan-promise" }, promise),
  el("p", { class: "plan-price" }, price), body);
}

function lapseTerms() {
  return el("details", { class: "plan-disclosure", "data-disclosure-key": "pro-lapse" },
    el("summary", {}, "If Pro ends"),
    el("p", { class: "small" }, "Pro runs for the period you paid for. You can stop it at any time; "
      + "it then runs to the end of that period and is not refunded. Starting Pro again restores "
      + "its tools at once."),
    el("h3", {}, "Stays as it is"), list(PRO_LAPSE.kept),
    el("h3", {}, "Pauses until you renew"), list(PRO_LAPSE.paused));
}

function proCard(plan, tier) {
  const access = proAccess(plan), status = proStatusText(plan);
  const sellable = tier === "individual";
  return planCard({ tier: "pro", title: "Pro", current: tier === "pro",
    promise: "More powerful tools for managing your money.",
    price: PRO_PRICE_DISPLAY + " per wallet / " + PRO_INTERVAL,
    body: [
      status ? el("p", { class: "callout" + (access.state === "expired" ? " warn" : ""),
        role: "status" }, status) : null,
      el("p", { class: "small muted" }, "Everything in Individual, plus:"),
      featureList(PRO_FEATURES),
      lapseTerms(),
      sellable ? el("button", { class: "btn primary", type: "button", disabled: true,
        "aria-describedby": "pro-checkout-why", "data-key": "pro-upgrade" },
      access.state === "expired" ? "Renew Pro" : "Upgrade to Pro") : null,
      sellable ? el("p", { id: "pro-checkout-why", class: "small muted" },
        "Pro cannot be purchased yet. Nothing is charged and nothing changes in this wallet.") : null,
    ] });
}

const individualCard = (tier) => planCard({ tier: "individual", title: "Individual",
  current: tier === "individual", promise: "A secure wallet for you and the people you trust.",
  price: "Included with every wallet",
  body: [list(ESSENTIALS),
    el("p", { class: "small muted" }, "These never depend on a paid plan.")] });

const enterpriseCard = (tier) => planCard({ tier: "enterprise", title: "Enterprise",
  current: tier === "enterprise", promise: "Manage wallets, teams and payments across your organization.",
  price: "Preview only",
  body: [
    el("p", { class: "callout", role: "note" }, "Enterprise is not available. You can look through "
      + "an example workspace; nothing in it is connected to a wallet, a bank or a card issuer."),
    featureList(ENTERPRISE_FEATURES),
    el("a", { class: "btn", href: "/workspace.html#enterprise", target: "_blank",
      rel: "noopener noreferrer" }, "View the Enterprise example (opens in a new tab)"),
  ] });

export function plansView() {
  const plan = currentPlan(), tier = planTier(plan), id = "panel-" + PLANS_TAB;
  return el("section", { class: "page plans-page", id, "data-key": id, tabindex: "-1",
    "aria-labelledby": "plans-title" },
  el("header", { class: "business-page-title" }, sculptedIcon("wallet"),
    el("div", {}, el("h1", { id: "plans-title" }, "Plans"),
      el("p", { class: "small muted" }, state.g
        ? (state.g.name || "This wallet") + " is on " + tierLabel(tier) + "."
        : "Open a wallet to see its plan."))),
  el("p", { class: "plans-boundary" }, "A plan adds tools. It never approves a payment: every "
    + "payment still needs this wallet's approval rule."),
  el("div", { class: "plan-cards" }, individualCard(tier), proCard(plan, tier), enterpriseCard(tier)));
}

// Shown in place of the control that would start new Pro work. History and funds stay reachable.
export function proNotice(key, { kept } = {}) {
  const item = PRO_FEATURES.find((entry) => entry.key === key);
  const expired = [state.g, ...state.groups].some((wallet) => wallet
    && proAccess(effectiveWalletPlan(wallet)).state === "expired");
  return el("div", { class: "pro-notice", role: "note", "data-pro-notice": key },
    el("p", {}, el("strong", {}, item.label + " is part of Pro. "),
      expired ? "Pro has ended for this wallet. " : "", kept || ""),
    el("button", { class: "btn sm", type: "button", onclick: openPlans }, "See plans"));
}
