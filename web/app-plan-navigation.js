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
import { localCardsPilotView } from "./app-cards-preview.js";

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
  if (state.gid !== match[2]) openGroup(gkeys[match[2]] ? match[2] : null);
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

export function planFeatureView() {
  if (ui.tab === "feature-personal-cards") {
    const handoff = location.origin === "https://staging.zigs.app"
      && document.documentElement.dataset.cardsLasoHandoff === "us-pilot";
    const preview = handoff ? null : localCardsPilotView();
    return preview ?? el("section", { class: "page", id: "panel-feature-personal-cards",
      "data-key": "panel-feature-personal-cards", tabindex: "-1", "aria-labelledby": "personal-cards-title" },
      el("header", { class: "business-page-title" }, sculptedIcon("cards"),
        el("div", {}, el("h1", { id: "personal-cards-title" }, "Cards"),
          el("p", { class: "small muted" }, "Consumer cards"))),
      handoff ? el("div", { class: "card card-pad" },
        el("h2", {}, "U.S. prepaid card pilot"),
        el("p", {}, "For invited participants physically in the United States. Laso handles eligibility, funding and card issuance."),
        el("p", { id: "cards-laso-destination", class: "small muted" },
          "Opens laso.finance in a new tab. Any payment takes place there."),
        el("div", { class: "cards-preview-actions" },
          el("a", { class: "btn primary", href: "https://laso.finance/", target: "_blank",
            rel: "noopener noreferrer", referrerpolicy: "no-referrer", "aria-describedby": "cards-laso-destination" },
            "Continue to Laso", sidebarIcon("external"))))
        : el("div", { class: "card card-pad", role: "note" },
          el("h2", {}, "Cards are not available yet"),
          el("p", {}, "The prepaid card experience is in development. Card account setup, "
            + "funding and card issuance are not available in this wallet.")));
  }
  return features.has(ui.tab) ? integratedWorkspaceView(ui.tab) : null;
}

const group = (id, title, children) => el("details", {
  class: "side-section live-nav-group", "aria-label": title,
  open: children.some(child => child.getAttribute?.("aria-current") === "page"),
}, el("summary", { class: "side-section-label" }, title), el("div", { class: "side-section-items" }, children));

export function businessNavigation() {
  const snapshot = currentBusinessSnapshot();
  const business = plansFeatureEnabled() && effectiveWalletPlan(state.g || { id: planState.businessWalletId }).kind === "business";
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
