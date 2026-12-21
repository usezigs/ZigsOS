// Plans page and the short Pro notices shown where a Pro tool would start new work.
// Presentation only: the plan service decides which plan a wallet has.
import { state, ui } from "./app-state.js";
import { el } from "./app-dom.js";
import { icon } from "./app-icons.js";
import { sculptedIcon } from "./icon-objects.js";
import { focusAfter, render } from "./app-loop.js";
import { passkeyProtected } from "./app-keystore.js";
import { effectiveWalletPlan, planState, plansFeatureEnabled, proServiceClient, refreshWalletPro,
  warmWalletPro } from "./app-plan-state.js";
import { planInvoiceExpired, planInvoiceReview } from "./app-plans-setup.js";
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

const ESSENTIAL_ICONS = [
  "wallet", "devices", "restore", "swap", "activity", "security", "chat",
];
const FEATURE_ICONS = {
  "messages.onchain": "chat",
  "batch.create": "batch",
  "connection.tor": "security",
  "activity.filters": "sliders",
  "activity.exports": "activity",
  "portfolio.views": "portfolio",
  "cards.personal": "cards",
  "org.team": "devices",
  "org.treasury": "wallet",
  "org.recipients": "people",
  "org.business-recipients": "people",
  "org.payouts": "send",
  "org.payroll": "approvals",
  "org.expenses": "receive",
  "org.accounting": "activity",
  "org.support": "chat",
  "org.virtual-accounts": "wallet",
  "org.bank-payouts": "send",
  "org.company-cards": "cards",
  "org.payee-portal": "people",
  "org.api-and-webhooks": "sliders",
  "org.dedicated-support": "chat",
};
const featureGlyph = (key) => icon(FEATURE_ICONS[key] || "check");
const list = (items, cls = "plan-list") => el("ul", { class: cls }, items.map((item) => el("li", {}, item)));
const essentialList = () => el("ul", { class: "plan-list plan-features plan-essentials" },
  ESSENTIALS.map((label, i) => el("li", {},
    el("span", { class: "plan-feature-ico", "aria-hidden": "true" }, icon(ESSENTIAL_ICONS[i] || "check")),
    el("span", { class: "plan-feature-name" }, label))));
const featureList = (features, { compact = false, grid = false } = {}) =>
  el("ul", { class: "plan-list plan-features" + (grid ? " plan-features-grid" : "") },
    features.map((item) => el("li", {},
      el("span", { class: "plan-feature-ico", "aria-hidden": "true" }, featureGlyph(item.key)),
      el("span", { class: "plan-feature-main" },
        el("span", { class: "plan-feature-head" },
          el("span", { class: "plan-feature-name" }, item.label),
          item.status === "planned" ? el("span", { class: "plan-chip" }, "Soon") : null),
        !compact && item.description
          ? el("span", { class: "small muted plan-feature-copy" }, item.description) : null))));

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
    current ? el("span", { class: "plan-chip plan-chip-current" }, "Current plan") : null),
  el("p", { class: "plan-promise" }, promise),
  el("p", { class: "plan-price" }, price), body);
}

function lapseTerms() {
  return el("details", { class: "plan-disclosure", "data-disclosure-key": "pro-lapse" },
    el("summary", {}, "If Pro ends"),
    el("p", { class: "small" }, "The paying device can stop Pro for all covered wallets. "
      + "Access continues through the paid period. There’s no refund or automatic charge."),
    el("h3", {}, "Stays as it is"), list(PRO_LAPSE.kept),
    el("h3", {}, "Pauses until you renew"), list(PRO_LAPSE.paused));
}

const proInvoice = () => planState.invoice?.kind === "wallet-pro" && planState.invoice.walletId === state.g?.id
  ? planState.invoice : null;
// Asks the plan service for one month's invoice. Nothing is paid here: the person pays from
// a wallet of their choice and Pro starts only when the service verifies that payment.
async function startProCheckout({ replaceExpired = false, walletId = state.g?.id, checkOnly = false } = {}) {
  if (!walletId || planState.working) return;
  planState.working = true; planState.proError = ""; render();
  try {
    const status = await refreshWalletPro(walletId);
    // Existing coverage requires a separate choice to link this wallet.
    if (checkOnly || status.billingReady !== true || status.canAttach || status.atWalletLimit || walletId !== state.g?.id
      || ["active", "unverified"].includes(proAccess({ kind: "individual", pro: status.pro }).state)) {
      if (walletId === state.g?.id && ui.tab === PLANS_TAB) focusAfter("pro-result", true);
      return;
    }
    const result = await proServiceClient().command("campaign", { type: "pro.invoice", walletId,
      expectedPriceLamports: PRO_PRICE_LAMPORTS, expectedRevision: status.pro?.revision || 0, replaceExpired });
    if (walletId !== state.g?.id) return;
    // The service clock decides whether the window is over; this browser's clock may be behind.
    planState.invoice = { ...result.invoice, scope: "campaign", walletId, receiptHint: "",
      expiredByService: result.serverTime >= result.invoice.expiresAt };
    focusAfter("pro-checkout", true);
  } catch (error) {
    planState.proError = { walletId, message: checkOnly ? "Couldn’t check Pro access. Check your connection and try again."
      : error?.message || "Couldn’t open the Pro invoice. Check again." };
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
async function changePro(type, walletId, label) {
  if (!walletId || walletId !== state.g?.id || planState.working) return;
  planState.working = true; planState.proError = ""; render();
  let failure;
  try {
    await proServiceClient().command("campaign", { type, walletId });
  } catch (error) {
    failure = error?.code === "access_denied" && type === "pro.cancel"
      ? "Use the device that paid for Pro." : "The service didn’t confirm this change.";
  }
  try {
    const status = await refreshWalletPro(walletId);
    if (failure) planState.proError = { walletId, message: label + " · " + failure + " "
      + (proStatusText({ kind: "individual", pro: status.pro }) || "This wallet has Personal access.") };
  } catch {
    planState.proError = { walletId, message: label + " · " + (failure || "Change accepted.")
      + " Coverage could not be refreshed. Check access again before making another change." };
  } finally {
    planState.working = false;
    if (walletId === state.g?.id && ui.tab === PLANS_TAB) focusAfter("pro-result", true);
    render();
  }
}
function reviewChange(type, walletId, label, effect) {
  return el("details", { class: "plan-disclosure", "data-key": type + "-" + walletId },
    el("summary", {}, label),
    el("p", { class: "small" }, el("strong", {}, state.g?.name || "This wallet"), " · ", effect),
    el("button", { type: "button", class: "btn", "data-key": type, disabled: planState.working,
      onclick: () => changePro(type, walletId, label) }, "Confirm · " + label));
}
function walletCoverage(offer, tier, walletId) {
  const note = text => el("p", { id: "pro-coverage", class: "small muted" }, text);
  if (tier === "individual" && offer?.atWalletLimit) {
    return [note("Pro already covers 10 wallets. Open a covered wallet and review its Pro access in Plans. "
      + "Removing it pauses new Pro work there immediately.")];
  }
  if (tier === "individual" && offer?.canAttach) {
    return [reviewChange("pro.attach", walletId, "Add wallet to my Pro subscription",
      "The billing service will link this wallet to the others on your billing profile. "
      + "All share the paid period. There’s no extra charge and each wallet keeps its approval rules.")];
  }
  if (tier === "pro" && offer?.canDetach) {
    return [reviewChange("pro.detach", walletId, "Remove this wallet from Pro",
      "Only this wallet loses Pro immediately. Pending batches can still be approved and sent. Other wallets keep Pro.")];
  }
  return [];
}

function browserProtection() {
  if (passkeyProtected()) return null;
  return el("div", { class: "small muted", "data-key": "pro-unprotected" },
    el("p", {}, "Anyone using this browser can open the wallet and its Pro tools. You can set up a passkey before paying."),
    el("button", { class: "btn sm", type: "button", onclick: () => {
      ui.settingsNavOpen = true;
      ui.tab = "settings";
      focusAfter("browser-settings", true);
      render();
    } }, "Review browser protection"));
}

function proActions(access, tier) {
  const invoice = proInvoice(), ready = planState.proBilling?.ready === true && access.state !== "unverified";
  if (invoice) return [el("div", { id: "pro-checkout", "data-key": "pro-checkout", tabindex: "-1" },
    planInvoiceReview(invoice)),
  invoice.status === "paid" ? null : browserProtection(),
  // No replacement while a receipt for this invoice is still being confirmed.
  planInvoiceExpired(invoice) && !invoice.checking && !invoice.checkResult && !invoice.receiptHint?.trim()
    ? el("button", { class: "btn", type: "button",
    disabled: planState.working, "data-key": "pro-new-invoice",
    onclick: () => startProCheckout({ replaceExpired: true }) }, "Request a new invoice") : null,
  invoice.status === "paid" ? null : el("p", { class: "small muted" },
    "Closing hides this invoice and clears the pasted reference. To check it again, open Pro checkout for this wallet on this device. The original deadline still applies."),
  el("button", { class: "btn ghost sm", type: "button", "data-key": "pro-close-invoice",
    disabled: invoice.checking || planState.working,
    onclick: () => { planState.invoice = null; focusAfter("pro-result", true); render(); } },
  invoice.status === "paid" ? "Done" : "Close invoice")];
  const walletId = state.g?.id;
  const coverage = walletCoverage(planState.walletPlans[walletId]?.proOffer, tier, walletId);
  const buy = (tier === "individual" && !coverage.length) || access.state === "ending";
  const label = tier === "individual" && access.state !== "expired" ? "Upgrade to Pro"
    : access.renews || access.state === "expired" ? "Renew Pro" : "Keep Pro";
  return [
    buy ? el("button", { class: "btn primary", type: "button", disabled: !ready || planState.working,
      "aria-describedby": ready ? "pro-checkout-terms" : "pro-checkout-why", "data-key": "pro-upgrade",
      onclick: startProCheckout }, planState.working ? "Preparing invoice…" : label) : null,
    buy && !ready ? el("p", { id: "pro-checkout-why", class: "small muted" },
      planState.proBilling?.ready === false
        ? "Private SOL billing is unavailable. Keep Personal access and check again later."
        : "Check Pro access and private SOL billing before requesting an invoice.") : null,
    walletId && ((buy && !ready) || planState.proError?.walletId === walletId)
      ? el("button", { class: "btn ghost sm", type: "button", disabled: planState.working,
        onclick: () => startProCheckout({ checkOnly: true }) }, "Check Pro access") : null,
    buy && ready ? el("p", { id: "pro-checkout-terms", class: "small muted" },
      PRO_PRICE_DISPLAY + " / " + PRO_INTERVAL + " covers up to 10 wallets (free on Seeker). No automatic charges.") : null,
    ...coverage,
    tier === "pro" && access.renews ? reviewChange("pro.cancel", walletId, "Stop Pro at period end",
      "All wallets on this subscription lose Pro on " + new Date(access.periodEnd).toUTCString()
      + ". Pending batches can still be approved and sent. Only the paying device can stop Pro.") : null,
    browserProtection(),
  ];
}

function proCard(plan, tier) {
  const access = proAccess(plan), status = proStatusText(plan);
  const proVisible = PRO_FEATURES.filter(item => item.status === "available");
  return planCard({ tier: "pro", title: "Pro", current: tier === "pro",
    promise: "Send shielded Zcash memos from a separate account. Network fees apply to each message.",
    price: PRO_PRICE_DISPLAY + " / " + PRO_INTERVAL + " · up to 10 wallets · Free on Seeker",
    body: [
      status ? el("p", { class: "callout" + (access.state === "expired" ? " warn" : ""),
        role: "status" }, status) : null,
      el("p", { class: "plan-plus-banner" }, "Everything in Personal +"),
      featureList(proVisible, { compact: true }),
      el("p", { class: "small muted" }, "Personal cards are planned. Check availability in Spend before upgrading."),
      el("div", { class: "plan-card-foot" },
        lapseTerms(),
        el("div", { class: "plan-card-actions", "data-key": "pro-result", tabindex: "-1" },
          planState.proError && planState.proError.walletId === state.g?.id
            ? el("p", { class: "callout bad", role: "alert" }, planState.proError.message) : null,
          ...proActions(access, tier))),
    ] });
}

const individualCard = (tier) => planCard({ tier: "individual", title: "Personal",
  current: tier === "individual",
  promise: "Shielded Zcash, private Solana and shared approvals. Chat with contacts over the encrypted relay without paying a network fee.",
  price: "First 10,000 wallets free · then 0.1 SOL once",
  body: [
    essentialList(),
    el("div", { class: "plan-card-foot" },
      el("p", { class: "small muted plan-foot-note" }, "Once set up, Personal has no recurring fee.")),
  ] });

const enterpriseCard = (tier) => planCard({ tier: "enterprise", title: "Business",
  current: tier === "enterprise", promise: "Organization wallets, teams, treasury, payroll, banking, and API.",
  price: "Contact sales",
  body: [
    el("p", { class: "plan-plus-banner" }, "Everything in Pro +"),
    featureList(ENTERPRISE_FEATURES, { compact: true, grid: true }),
    el("div", { class: "plan-card-foot" },
      el("p", { class: "small muted plan-foot-note" },
        "Set up with our sales team. Example workspace uses local preview data only."),
      el("div", { class: "plan-card-actions" },
        el("a", { class: "btn primary", href: "mailto:contact@zigs.app?subject=Zigs%20Business%20access",
          "data-key": "enterprise-contact-sales" }, "Contact sales"),
        el("a", { class: "btn", href: "/workspace.html#enterprise", target: "_blank",
          rel: "noopener noreferrer" }, "Open Business preview"))),
  ] });

let enterpriseOpen = false, enterpriseTrigger = "";
export function hasEnterpriseOverview() { return enterpriseOpen; }
export function openEnterpriseOverview(event) {
  enterpriseTrigger = event?.currentTarget?.dataset.key || "";
  enterpriseOpen = true;
  focusAfter("enterprise-overview-close", true);
  render();
}
export function closeEnterpriseOverview() {
  if (!enterpriseOpen) return;
  enterpriseOpen = false;
  if (enterpriseTrigger) focusAfter(enterpriseTrigger, true, { revealOpener: true });
  enterpriseTrigger = "";
  render();
}
const ENTERPRISE_OVERVIEW_GROUPS = [
  {
    title: "Organization & Treasury",
    items: [
      ["devices", "Team & roles", "Approval policies, roles, and spend limits."],
      ["wallet", "Multi-wallet treasury", "Segregated wallets across entities and funds."],
      ["approvals", "Payouts & payroll", "Scheduled team payroll and batch payouts."],
      ["people", "Recipients", "Verified vendor and contractor directory."],
      ["receive", "Expenses", "Team requests, approvals, and receipts."],
      ["activity", "Accounting", "Audit-ready exports and ledger sync."],
    ],
  },
  {
    title: "Banking, Cards & Integrations",
    items: [
      ["wallet", "Virtual accounts", "USD and EUR accounts for incoming funds."],
      ["send", "Bank payouts", "Employee and contractor bank transfers."],
      ["cards", "Company cards", "Virtual cards, limits, and instant freeze."],
      ["people", "Payee portal", "Private payout details and live tracking."],
      ["sliders", "API & webhooks", "Payment status API and signed webhooks."],
      ["chat", "Dedicated support", "Named account manager and direct channel."],
    ],
  },
];
const enterpriseGroupList = (items) => el("ul", { class: "enterprise-overview-list" },
  items.map(([glyph, label, copy]) => el("li", { class: "enterprise-overview-item" },
    el("span", { class: "plan-feature-ico", "aria-hidden": "true" }, icon(glyph)),
    el("span", { class: "enterprise-overview-copy" },
      el("span", { class: "enterprise-overview-name" }, label),
      el("span", { class: "enterprise-overview-desc" }, copy)))));

export function enterpriseOverviewDialog() {
  return el("section", {
    class: "dialog enterprise-overview-dialog",
    role: "dialog", "aria-modal": "true", "aria-labelledby": "enterprise-overview-title",
  },
  el("header", { class: "card-head enterprise-overview-head" },
    el("div", { class: "enterprise-overview-title-row" },
      el("img", { class: "plan-3d-art plan-3d-art-card", src: "/assets/plan-3d-enterprise.png",
        alt: "", width: "36", height: "36", decoding: "async" }),
      el("div", {},
        el("div", { class: "enterprise-overview-heading" },
          el("h2", { id: "enterprise-overview-title" }, "Zigs Business"),
          el("span", { class: "enterprise-overview-badge" }, "Includes Personal & Pro")),
        el("p", { class: "small muted" },
          "Contact sales to set up Business and confirm which services are available to your organization."))),
    el("button", { class: "icon-btn enterprise-overview-close", type: "button", "data-first-focus": "",
      "data-key": "enterprise-overview-close", "aria-label": "Close Business features",
      onclick: closeEnterpriseOverview }, icon("close"))),
  el("div", { class: "enterprise-overview-columns" },
    ENTERPRISE_OVERVIEW_GROUPS.map((group) => el("div", { class: "enterprise-overview-col" },
      el("h3", { class: "enterprise-overview-group" }, group.title),
      enterpriseGroupList(group.items)))),
  el("footer", { class: "enterprise-overview-foot" },
    el("p", { class: "small muted" },
      "Your devices enforce each wallet’s approval rule."),
    el("div", { class: "row-actions" },
      el("a", { class: "btn", href: "/workspace.html#enterprise", target: "_blank",
        rel: "noopener noreferrer" }, "Open interactive preview"),
      el("a", { class: "btn primary",
        href: "mailto:contact@zigs.app?subject=Zigs%20Business%20access" }, "Contact sales"))));
}

export function plansView() {
  const plan = currentPlan(), tier = planTier(plan), id = "panel-" + PLANS_TAB;
  return el("section", { class: "page plans-page", id, "data-key": id, tabindex: "-1",
    "aria-labelledby": "plans-title" },
  el("header", { class: "plans-header" },
    el("div", { class: "business-page-title" }, sculptedIcon("wallet"),
      el("div", {}, el("h1", { id: "plans-title" }, "Plans"),
        el("p", { class: "small muted" }, state.g
          ? (state.g.name || "This wallet") + " is on " + tierLabel(tier) + "."
          : "Open a wallet to see its plan."))),
    el("p", { class: "plans-boundary" }, "A plan adds tools. Every "
      + "payment still requires your wallet's approval rule.")),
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
