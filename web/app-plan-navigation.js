import { state, ui } from "./app-state.js";
import { act, el } from "./app-dom.js";
import { sculptedIcon } from "./icon-objects.js";
import { sidebarIcon } from "./sidebar-icons.js";
import { focusAfter, render } from "./app-loop.js";
import { openGroup } from "./app-groups.js";
import { gkeys } from "./app-keystore.js";
import { BUSINESS_TOOLS, ENTERPRISE_TOOLS, requireBusinessMember, requireWalletPermission } from "./wallet-plan-model.js";
import { currentBusinessSnapshot, currentPlanWalletId, effectiveWalletPlan, loadKnownBusinesses,
  planState, plansFeatureEnabled, refreshBusiness } from "./app-plan-state.js";
import { invalidateBusinessWorkspace } from "./app-business-workspace.js";
import { openPlanUpgrade } from "./app-plan-upgrade.js";
import { integratedWorkspaceView } from "./app-integrated-workspace.js";
import { cardsPilotView } from "./app-cards-preview.js";
import { giftCardsView } from "./app-giftcards.js";
import { PLANS_TAB, plansView } from "./app-plans-view.js";

export const isBusinessTab = (tab) => tab === "business-overview" || BUSINESS_TOOLS.some(([key]) => key === tab);
export function businessTabPermission(tab, snapshot = currentBusinessSnapshot()) {
  const item = BUSINESS_TOOLS.find(([key]) => key === (tab === "business-overview" ? "treasury" : tab));
  if (!item || !snapshot) return false;
  try {
    if (["team", "support"].includes(tab)) requireBusinessMember(snapshot.member, snapshot.business.id, item[2]);
    else requireWalletPermission({ member: snapshot.member, businessId: snapshot.business.id,
      walletId: currentPlanWalletId(), capability: item[2], subscription: snapshot.business.subscription });
    return true;
  } catch { return false; }
}
export function openBusinessTab(tab) {
  if (!isBusinessTab(tab)) return;
  ui.tab = tab; invalidateBusinessWorkspace();
  const snapshot = currentBusinessSnapshot(), walletId = currentPlanWalletId();
  if (snapshot && walletId) history.replaceState(null, "", `#business/${snapshot.business.id}/${walletId}/${tab}`);
  focusAfter("panel-" + tab, true); render();
}
export async function followBusinessRoute() {
  const match = /^#business\/([a-f0-9]{32})\/([a-f0-9]{20})\/([a-z-]+)$/.exec(location.hash);
  if (!match) return false;
  if (!plansFeatureEnabled() || !isBusinessTab(match[3])) return true;
  if (state.gid !== match[2]) {
    openGroup(gkeys[match[2]] ? match[2] : null, { preserveHash: true });
  }
  planState.selectedBusiness = match[1]; planState.businessWalletId = match[2]; ui.tab = match[3];
  try {
    await loadKnownBusinesses(); await refreshBusiness(match[1]);
    const snapshot = planState.snapshots[match[1]];
    if (!snapshot?.wallets.some((wallet) => wallet.id === match[2])) {
      delete planState.snapshots[match[1]]; planState.error = "Permission required. Ask a business admin for wallet access.";
    }
  } catch { planState.error = "Permission required. Ask a business admin for access."; }
  render(); return true;
}
export const businessToolGlyphs = { "business-overview": "wallet", team: "devices", treasury: "wallet", "business-recipients": "addressBook", payouts: "send",
  payroll: "approvals", expenses: "receive", accounting: "activity", support: "chat" };
const locked = (label, tier, description, glyph = "lock") => el("div", { class: "side-item plan-locked", "aria-disabled": "true",
  title: description || `${tier} feature`, "data-plan-locked": tier },
  sidebarIcon(glyph), el("span", { class: "side-name" }, label,
    el("span", { class: "plan-tier" }, tier)), el("span", { class: "plan-lock", "aria-hidden": "true" }, sidebarIcon("lock")));
const businessCopy = {
  team: "Invite teammates and choose what each person can do.",
  treasury: "Review balances and pending approvals across your assigned wallets.",
  "business-recipients": "Review and approve shared payout destinations.",
  payouts: "Prepare a batch of payments and track each payout.",
  payroll: "Prepare pay runs and send them to your wallet’s signers for approval.",
  expenses: "Review expense claims and reimburse approved expenses.",
  accounting: "Export wallet records for reconciliation.",
  support: "Send a support request with the wallet context you choose to share.",
};
const features = new Map([
  ["feature-business-overview", { label: "Business overview", tier: "Business", glyph: "wallet" }],
  ["feature-enterprise-overview", { label: "Enterprise overview", tier: "Enterprise", glyph: "wallet" }],
  ...BUSINESS_TOOLS.map(([key, label]) => ["feature-" + key,
    { label, tier: "Business", description: businessCopy[key], glyph: businessToolGlyphs[key] }]),
  ...ENTERPRISE_TOOLS.map(([label, description]) => ["feature-" + label.toLowerCase().replaceAll(" ", "-"),
    { label, tier: "Enterprise", description: description + ".", glyph: ({ "Virtual accounts": "wallet", "Bank payouts": "send", "Company cards": "cards", "Payee portal": "addressBook", "API and webhooks": "sliders", "Dedicated support": "chat" })[label] || "lock" }]),
]);

function featureEntry(tab) {
  const feature = features.get(tab);
  const selected = ui.tab === tab;
  return el("button", { class: "side-item plan-feature-link" + (selected ? " active" : ""),
    type: "button", id: "tab-" + tab, "data-key": "tab-" + tab, "data-sidebar-nav": tab,
    "aria-current": selected ? "page" : null, onclick: () => {
      ui.tab = tab; focusAfter("panel-" + tab, true); render();
    } }, sidebarIcon(feature.glyph), el("span", { class: "side-name" }, feature.label,
      el("span", { class: "plan-tier" }, feature.tier)));
}

function flexaSpendView() {
  const openSend = () => { ui.tab = "send"; focusAfter("panel-send", true); render(); };
  return el("section", {
    class: "page", id: "panel-feature-spend-flexa", "data-key": "panel-feature-spend-flexa",
    tabindex: "-1", "aria-labelledby": "spend-flexa-title",
  },
  el("header", { class: "business-page-title" }, sculptedIcon("wallet"),
    el("div", {}, el("h1", { id: "spend-flexa-title" }, "Flexa"),
      el("p", { class: "small muted" }, "Instant retail & online spending · ZEC, SOL & USDC"))),
  el("div", { class: "card card-pad" },
    el("h2", {}, "Spend privately at thousands of merchants"),
    el("p", {}, "Flexa lets you pay in store with a live flexcode or online via QR without cards, "
      + "pre-funded balances, or sharing private keys. Your device signs and broadcasts directly."),
    el("p", { class: "small muted" }, "Supported Zigs assets: Shielded Zcash (ZEC), Solana (SOL), "
      + "and Solana USDC. Paying with ZEC sends a shielded-to-transparent transfer to Flexa.")),
  el("div", { class: "card card-pad", role: "note" },
    el("h2", {}, "Mobile Spend SDK & Web checkout"),
    el("p", {}, "In-store Flexa flexcodes run natively in Zigs Android and Seeker via the Flexa "
      + "Spend SDK. From Web, use Send to pay any Flexa online payment link or QR."),
    el("div", { class: "row", style: "margin-top:12px" },
      el("button", { class: "btn primary", type: "button", onclick: openSend },
        "Pay a Flexa link via Send"))));
}

const SPEND_OPTIONS = [
  { id: "cards", label: "Cards", icon: "cards",
    sub: "Prepaid virtual cards · Online & Apple Pay" },
  { id: "flexa", label: "Flexa", icon: "wallet",
    sub: "Instant retail & online · ZEC, SOL & USDC" },
  { id: "giftcards", label: "Gift cards", icon: "cards",
    sub: "White-label anonymous codes · 170+ countries" },
];

function cardsFallbackPanel() {
  return el("div", { class: "card card-pad", role: "note" },
    el("h2", {}, "Cards are not available yet"),
    el("p", {}, "The prepaid card experience is in development. Card account setup, "
      + "funding and card issuance are not available in this wallet."),
    el("p", { class: "small muted" }, "Personal cards are planned for Pro and company cards "
      + "for Enterprise. Neither plan includes a working card today."));
}

function spendOptionCard(opt, active) {
  const choose = () => { ui.spendOption = opt.id; ui.tab = "feature-spend"; render(); };
  return el("button", {
    type: "button",
    class: "card card-pad" + (active ? " active" : ""),
    "aria-pressed": String(active),
    style: "text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:6px;"
      + (active ? "border-color:rgba(207,230,228,.75);background:rgba(207,230,228,.07);" : ""),
    onclick: choose,
  },
  el("div", { style: "display:flex;align-items:center;justify-content:space-between;gap:8px;" },
    el("span", { style: "display:inline-flex;align-items:center;gap:8px;font-weight:600;" },
      sidebarIcon(opt.icon), opt.label),
    active ? el("span", { class: "pill", style: "font-size:11px;" }, "Selected") : null),
  el("span", { class: "small muted" }, opt.sub));
}

function spendHubView(forced) {
  const active = forced || ui.spendOption || "cards";
  if (ui.spendOption !== active) ui.spendOption = active;
  const content = active === "flexa" ? flexaSpendView()
    : active === "giftcards" ? giftCardsView()
    : (cardsPilotView() ?? cardsFallbackPanel());
  return el("section", {
    class: "page", id: "panel-feature-spend", "data-key": "panel-feature-spend",
    tabindex: "-1", "aria-labelledby": "spend-hub-title",
  },
  el("header", { class: "business-page-title" }, sculptedIcon("cards"),
    el("div", {}, el("h1", { id: "spend-hub-title" }, "Spend"),
      el("p", { class: "small muted" },
        "Virtual cards, Flexa in-store checkout, and private white-label gift cards"))),
  el("div", {
    style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));"
      + "gap:12px;margin-bottom:16px;",
  }, ...SPEND_OPTIONS.map((opt) => spendOptionCard(opt, active === opt.id))),
  content);
}

export function planFeatureView() {
  if (ui.tab === PLANS_TAB) return plansView();
  if (ui.tab === "feature-spend") return spendHubView();
  if (ui.tab === "feature-personal-cards") return spendHubView("cards");
  if (ui.tab === "feature-spend-flexa") return spendHubView("flexa");
  if (ui.tab === "feature-spend-giftcards") return spendHubView("giftcards");
  return features.has(ui.tab) ? integratedWorkspaceView(ui.tab) : null;
}

const group = (id, title, children) => el("details", {
  class: "side-section live-nav-group", "aria-label": title,
  open: children.some(child => child.getAttribute?.("aria-current") === "page"),
}, el("summary", { class: "side-section-label" }, title), el("div", { class: "side-section-items" }, children));

export function businessNavigation() {
  const snapshot = currentBusinessSnapshot();
  const business = plansFeatureEnabled() && effectiveWalletPlan(state.g || { id: planState.businessWalletId }).kind === "business";
  if (!business) return [];
  const entries = [["business-overview", "Business overview"], ...BUSINESS_TOOLS].map(([tab, label]) => business
    ? businessTabPermission(tab, snapshot) ? el("button", { class: "side-item" + (ui.tab === tab ? " active" : ""),
      type: "button", id: "tab-" + tab, "data-sidebar-nav": tab, "aria-current": ui.tab === tab ? "page" : null,
      onclick: () => openBusinessTab(tab) }, sidebarIcon(businessToolGlyphs[tab]), el("span", { class: "side-name" }, label))
      : locked(label, "Permission required", "Ask a business admin to review your wallet duties.", businessToolGlyphs[tab])
    : featureEntry("feature-" + tab));
  if (!business) entries.push(el("button", { class: "btn plan-upgrade-action", type: "button", id: "wallet-plan-upgrade",
    "data-key": "wallet-plan-upgrade", disabled: !state.g,
    onclick: () => openPlanUpgrade("wallet-plan-upgrade") }, "Upgrade to Business wallet"));
  return [group("business", "Business", entries),
    group("enterprise", "Enterprise", [...features].filter(([, feature]) => feature.tier === "Enterprise").map(([tab]) => featureEntry(tab))),
    !snapshot && !state.g ? el("button", { class: "btn ghost sm", type: "button", onclick: act(loadKnownBusinesses) }, "Load businesses") : null].filter(Boolean);
}
