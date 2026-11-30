// Plans page and the short Pro notices shown where a Pro tool would start new work.
// Presentation only: the plan service decides which plan a wallet has.
import { state, ui } from "./app-state.js";
import { el } from "./app-dom.js";
import { sculptedIcon } from "./icon-objects.js";
import { focusAfter, render } from "./app-loop.js";
import { passkeyProtected } from "./app-keystore.js";
import { effectiveWalletPlan, planState, plansFeatureEnabled, proServiceClient, refreshWalletPro,
  warmWalletPro } from "./app-plan-state.js";
import { freeWalletCounter, planInvoiceExpired, planInvoiceReview } from "./app-plans-setup.js";
import { ENTERPRISE_FEATURES, ESSENTIALS, PRO_FEATURES, PRO_INTERVAL, PRO_LAPSE, PRO_PRICE_DISPLAY,
  PRO_PRICE_LAMPORTS, planAllows, planTier, proAccess, proStatusText, tierLabel } from "./plan-tier-model.js";

export const PLANS_TAB = "feature-plans";
const planOf = (wallet) => { warmWalletPro(wallet?.id); return effectiveWalletPlan(wallet); };
const currentPlan = () => planOf(state.g);
export const currentTier = () => planTier(currentPlan());
export const proToolAllowed = (key) => planAllows(currentPlan(), key,
  { plansEnabled: plansFeatureEnabled() });
// The messaging account belongs to this browser, not to one wallet, and opening a
// contact leaves the wallet. Its Pro tools follow any wallet held here.
export const deviceProToolAllowed = (key) => {
  const options = { plansEnabled: plansFeatureEnabled() };
  return planAllows(currentPlan(), key, options)
    || state.groups.some((wallet) => planAllows(planOf(wallet), key, options));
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
  tier === "individual" ? null : el("span", { class: "plan-card-light", "aria-hidden": "true" },
    el("span", { class: "plan-card-light-sheen" })),
  el("header", { class: "plan-card-head" },
    el("span", { class: "plan-card-title-group" },
      el("img", { class: "plan-3d-art plan-3d-art-card", src: `/assets/plan-3d-${tier}.png`,
        alt: "", width: "44", height: "44", decoding: "async" }),
      el("h2", { id: "plan-title-" + tier }, title)),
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

const proInvoice = () => planState.invoice?.kind === "wallet-pro" && planState.invoice.walletId === state.g?.id
  ? planState.invoice : null;
// Asks the plan service for one month's invoice. Nothing is paid here: the person pays from
// a wallet of their choice and Pro starts only when the service verifies that payment.
async function startProCheckout({ replaceExpired = false, walletId = state.g?.id } = {}) {
  if (!walletId || planState.working) return;
  planState.working = true; planState.proError = ""; render();
  try {
    const status = await refreshWalletPro(walletId);
    const result = await proServiceClient().command("campaign", { type: "pro.invoice", walletId,
      expectedPriceLamports: PRO_PRICE_LAMPORTS, expectedRevision: status.pro?.revision || 0, replaceExpired });
    // The service clock decides whether the window is over; this browser's clock may be behind.
    planState.invoice = { ...result.invoice, scope: "campaign", walletId, receiptHint: "",
      expiredByService: result.serverTime >= result.invoice.expiresAt };
    focusAfter("pro-checkout", true);
  } catch (error) {
    planState.proError = error?.message || "Pro could not be started. Nothing was charged.";
  } finally { planState.working = false; render(); }
}
// Setup chose "Add Pro": show the invoice for the wallet that was just created.
export async function openProAfterSetup(walletId) {
  if (planState.proAfterSetup !== walletId) return;
  planState.proAfterSetup = "";
  if (state.gid !== walletId) return;
  openPlans();
  await startProCheckout({ walletId });
}
async function stopPro() {
  const walletId = state.g?.id;
  if (!walletId || planState.working) return;
  planState.working = true; planState.proError = ""; render();
  try {
    await proServiceClient().command("campaign", { type: "pro.cancel", walletId });
    await refreshWalletPro(walletId);
  } catch (error) { planState.proError = error?.message || "Pro could not be changed."; }
  finally { planState.working = false; render(); }
}
function proActions(access, tier) {
  const invoice = proInvoice(), ready = planState.proBilling?.ready === true;
  if (invoice) return [el("div", { id: "pro-checkout", "data-key": "pro-checkout", tabindex: "-1" },
    planInvoiceReview(invoice)),
  // No replacement while a receipt for this invoice is still being confirmed.
  planInvoiceExpired(invoice) && invoice.checkResult !== "pending" ? el("button", { class: "btn", type: "button",
    disabled: planState.working, "data-key": "pro-new-invoice",
    onclick: () => startProCheckout({ replaceExpired: true }) }, "Request a new invoice") : null,
  el("button", { class: "btn ghost sm", type: "button", "data-key": "pro-close-invoice",
    onclick: () => { planState.invoice = null; render(); } }, invoice.status === "paid" ? "Done" : "Close invoice")];
  const buy = tier === "individual" || access.state === "ending";
  const label = tier === "individual" && access.state !== "expired" ? "Upgrade to Pro"
    : access.renews || access.state === "expired" ? "Renew Pro" : "Keep Pro";
  return [
    buy ? el("button", { class: "btn primary", type: "button", disabled: !ready || planState.working,
      "aria-describedby": ready ? "pro-checkout-terms" : "pro-checkout-why", "data-key": "pro-upgrade",
      onclick: startProCheckout }, planState.working ? "Preparing invoice…" : label) : null,
    buy && !ready ? el("p", { id: "pro-checkout-why", class: "small muted" },
      "Pro cannot be purchased yet. Nothing is charged and nothing changes in this wallet.") : null,
    buy && ready ? el("p", { id: "pro-checkout-terms", class: "small muted" }, "One private SOL payment of "
      + PRO_PRICE_DISPLAY + " adds one month. Nothing is charged automatically.") : null,
    tier === "pro" && access.renews ? el("button", { class: "btn ghost sm", type: "button",
      disabled: planState.working, "data-key": "pro-stop", onclick: stopPro }, "Stop Pro at period end") : null,
    planState.proError ? el("p", { class: "callout bad", role: "alert" }, planState.proError) : null,
    passkeyProtected() ? null : el("p", { class: "small muted", "data-key": "pro-unprotected" },
      "This browser is not protected by a passkey. Pro works without one, but anyone who can use "
      + "this browser can open this wallet and its Pro tools."),
  ];
}

function proCard(plan, tier) {
  const access = proAccess(plan), status = proStatusText(plan);
  return planCard({ tier: "pro", title: "Pro", current: tier === "pro",
    promise: "More powerful tools for managing your money.",
    price: PRO_PRICE_DISPLAY + " per wallet / " + PRO_INTERVAL,
    body: [
      status ? el("p", { class: "callout" + (access.state === "expired" ? " warn" : ""),
        role: "status" }, status) : null,
      el("p", { class: "small muted" }, "Everything in Individual, plus:"),
      featureList(PRO_FEATURES),
      lapseTerms(),
      ...proActions(access, tier),
    ] });
}

const individualCard = (tier) => planCard({ tier: "individual", title: "Individual",
  current: tier === "individual", promise: "A secure wallet for you and the people you trust.",
  price: "Included with every wallet",
  body: [freeWalletCounter({ alwaysShow: true }), list(ESSENTIALS),
    el("p", { class: "small muted" }, "These never depend on a paid plan.")] });

const enterpriseCard = (tier) => planCard({ tier: "enterprise", title: "Enterprise",
  current: tier === "enterprise", promise: "Manage wallets, teams and payments across your organization.",
  price: "Through our sales team",
  body: [
    el("p", { class: "callout", role: "note" }, "Enterprise is set up with our sales team "
      + "and cannot be started from this wallet. The example workspace shows how it works; "
      + "nothing in it is connected to a wallet, a bank or a card issuer."),
    featureList(ENTERPRISE_FEATURES),
    el("a", { class: "btn primary", href: "mailto:contact@zigs.app?subject=Zigs%20Enterprise%20access",
      "data-key": "enterprise-contact-sales" }, "Contact sales"),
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
  planRow(el("div", { class: "plan-cards" }, individualCard(tier), proCard(plan, tier),
    enterpriseCard(tier))));
}

// On a phone the plans are swiped sideways. A redraw keeps the plan the reader was on.
function planRow(row) {
  const left = document.querySelector(".plan-cards")?.scrollLeft;
  if (left) requestAnimationFrame(() => { if (row.isConnected) row.scrollLeft = left; });
  return row;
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
