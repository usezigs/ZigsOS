import { state, ui } from "./app-state.js";
import { act, el } from "./app-dom.js";
import { icon } from "./app-icons.js";
import { spendCardExample } from "./spend-card-art.js";
import { sidebarIcon } from "./sidebar-icons.js";
import { focusAfter, render } from "./app-loop.js";
import { openGroup } from "./app-groups.js";
import { gkeys } from "./app-keystore.js";
import { BUSINESS_TOOLS, ENTERPRISE_TOOLS, requireBusinessMember, requireWalletPermission } from "./wallet-plan-model.js";
import { currentBusinessSnapshot, currentPlanWalletId, effectiveWalletPlan, loadKnownBusinesses,
  planState, plansFeatureEnabled, refreshBusiness } from "./app-plan-state.js";
import { invalidateBusinessWorkspace } from "./app-business-workspace.js";
import { integratedWorkspaceView } from "./app-integrated-workspace.js";
import { cardsHostInstalled, cardsPilotView, probeAndInstallLiveCards } from "./app-cards-preview.js";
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
  planState.routeAccess = null;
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
  const [, businessId, walletId, tab] = match;
  const request = { businessId, walletId, tab, state: "checking" };
  planState.routeAccess = request;
  render();
  try {
    await loadKnownBusinesses();
    if (planState.routeAccess !== request) return true;
    const snapshot = await refreshBusiness(businessId);
    if (planState.routeAccess !== request) return true;
    if (!Array.isArray(snapshot?.wallets)) request.state = "unknown";
    else if (!snapshot.wallets.some(wallet => wallet.id === walletId)) request.state = "denied";
    else {
      planState.routeAccess = null;
      if (ui.tab === tab && currentPlanWalletId() === walletId) invalidateBusinessWorkspace();
    }
  } catch (error) {
    request.state = error.code === "access_denied" ? "denied" : "unknown";
  }
  if (planState.routeAccess === request) delete planState.snapshots[businessId];
  render(); return true;
}
export const businessToolGlyphs = { "business-overview": "wallet", team: "devices", treasury: "wallet", "business-recipients": "addressBook", payouts: "send",
  payroll: "approvals", expenses: "receive", accounting: "activity", support: "chat" };
const locked = (label, tier, description, glyph = "lock") => el("div", { class: "side-item plan-locked",
  role: "group", tabindex: "0", "aria-disabled": "true", "data-plan-locked": tier },
  sidebarIcon(glyph), el("span", { class: "side-name" }, label,
    el("span", { class: "plan-tier" }, tier + " · " + description)),
  el("span", { class: "plan-lock", "aria-hidden": "true" }, sidebarIcon("lock")));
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
    class: "spend-stage", id: "panel-feature-spend-flexa", "data-key": "panel-feature-spend-flexa",
    tabindex: "-1", "aria-labelledby": "spend-flexa-title",
  },
  el("div", { class: "spend-illustration spend-flexa", "aria-hidden": "true" }),
  el("div", { class: "spend-copy" },
    el("h2", { id: "spend-flexa-title" }, "Flexa checkout"),
    el("p", { class: "small muted" },
      "Choose the merchant’s asset in Send, then paste the payment address. Check the network, amount and fee before approving."),
    el("div", { class: "spend-assets" }, ["ZEC", "SOL", "USDC"].map(asset =>
      el("span", {}, icon(asset.toLowerCase()), asset))),
    el("p", { class: "small" }, "ZEC payments reveal the amount and Flexa’s transparent address on chain. "
      + "Public SOL and USDC transfers also show the sending address. Allow time for all required approvals before checkout expires."),
    el("button", { class: "btn primary", type: "button", onclick: openSend },
      "Open Send for Flexa"),
    el("p", { class: "small muted" }, "For in-store flexcodes, use Zigs on Android or Seeker with Flexa enabled.")));
}

const SPEND_OPTIONS = [
  ["cards", "Cards", "Check availability"],
  ["flexa", "Flexa", "Online via Send"],
  ["giftcards", "Gift cards", "Check local brands"],
];

let cardsAvailability;
function checkCardsAvailability() {
  cardsAvailability = "checking";
  void probeAndInstallLiveCards({ onError() { cardsAvailability = "unknown"; } }).then(() => {
    if (cardsAvailability === "checking") cardsAvailability = "checked";
    if (document.getElementById("spend-cards-status")) render();
  });
}

function cardsFallbackPanel() {
  if (!cardsAvailability) checkCardsAvailability();
  if (cardsAvailability !== "checked") {
    const checking = cardsAvailability === "checking";
    return el("div", { class: "spend-stage", id: "spend-cards-status" }, spendCardExample(),
      el("div", { class: "spend-copy" },
        el("h2", { role: "status" }, checking ? "Checking Cards availability…" : "Couldn’t check Cards availability"),
        checking ? null : el("button", { type: "button", class: "btn", onclick: () => {
          focusAfter("spend-cards", true);
          checkCardsAvailability();
          render();
        } }, "Try again")));
  }
  return el("div", { class: "spend-stage" }, spendCardExample(),
    el("div", { class: "spend-copy", role: "note" },
      el("h2", {}, "Cards are not available yet"),
      el("p", {}, "Card account setup, funding and card issuance are not available in this wallet."),
      el("p", { class: "small muted" }, "Personal cards are planned for Pro and company cards "
        + "for Enterprise. Neither plan includes a working card today.")));
}

function spendOptionCard([id, label, sub], active) {
  if (id === "cards") {
    if (cardsHostInstalled()) sub = "Virtual prepaid";
    else if (cardsAvailability === "checked") sub = "Unavailable";
    else if (cardsAvailability === "checking") sub = "Checking…";
    else if (cardsAvailability === "unknown") sub = "Check again";
  }
  const choose = () => { ui.spendOption = id; ui.tab = "feature-spend"; render(); };
  return el("button", {
    type: "button", class: "spend-choice spend-" + id, "data-key": "spend-" + id,
    "aria-pressed": String(active === id), "aria-controls": "spend-content", onclick: choose,
  },
  el("span", { class: "spend-token", "aria-hidden": "true" }),
  el("span", { class: "spend-label" }, el("strong", {}, label),
    el("span", { class: "small muted" }, sub)));
}

function spendHubView(forced) {
  const active = forced || ui.spendOption || (cardsHostInstalled() ? "cards" : "flexa");
  if (ui.spendOption !== active) ui.spendOption = active;
  const content = active === "flexa" ? flexaSpendView()
    : active === "giftcards" ? giftCardsView()
    : (cardsPilotView() ?? cardsFallbackPanel());
  return el("section", {
    class: "page spend-page", id: "panel-feature-spend", "data-key": "panel-feature-spend",
    tabindex: "-1", "aria-labelledby": "spend-hub-title",
  },
  el("h1", { id: "spend-hub-title" }, "Spend"),
  el("div", { class: "spend-options", role: "group", "aria-label": "Ways to spend" },
    ...SPEND_OPTIONS.map(opt => spendOptionCard(opt, active))),
  el("p", { class: "sr-only", role: "status", "aria-atomic": "true", "data-key": "spend-status" },
    SPEND_OPTIONS.find(([id]) => id === active)?.[1] + " selected"),
  el("div", { id: "spend-content", "data-key": "spend-content" }, content));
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
      type: "button", id: "tab-" + tab, "data-sidebar-nav": tab, "aria-label": label,
      "aria-current": ui.tab === tab ? "page" : null,
      onclick: () => openBusinessTab(tab) }, sidebarIcon(businessToolGlyphs[tab]), el("span", { class: "side-name" }, label))
      : snapshot ? locked(label, "Business", "Ask an admin to review your wallet duties.", businessToolGlyphs[tab])
        : locked(label, "Business", "Access unverified", businessToolGlyphs[tab])
    : featureEntry("feature-" + tab));
  return [group("business", "Business", entries),
    group("enterprise", "Enterprise", [...features].filter(([, feature]) => feature.tier === "Enterprise").map(([tab]) => featureEntry(tab))),
    !snapshot && !state.g ? el("button", { class: "btn ghost sm", type: "button", onclick: act(loadKnownBusinesses) }, "Load businesses") : null].filter(Boolean);
}
