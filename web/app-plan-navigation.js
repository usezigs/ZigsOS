import { state, ui } from "./app-state.js";
import { act, el } from "./app-dom.js";
import { sidebarIcon } from "./sidebar-icons.js";
import { focusAfter, render } from "./app-loop.js";
import { openGroup } from "./app-groups.js";
import { gkeys } from "./app-keystore.js";
import { BUSINESS_TOOLS, ENTERPRISE_TOOLS, requireBusinessMember, requireWalletPermission } from "./wallet-plan-model.js";
import { currentBusinessSnapshot, currentPlanWalletId, effectiveWalletPlan, loadKnownBusinesses,
  planState, plansFeatureEnabled, refreshBusiness } from "./app-plan-state.js";
import { invalidateBusinessWorkspace } from "./app-business-workspace.js";
import { openPlanUpgrade } from "./app-plan-upgrade.js";

export const isBusinessTab = (tab) => BUSINESS_TOOLS.some(([key]) => key === tab);
export function businessTabPermission(tab, snapshot = currentBusinessSnapshot()) {
  const item = BUSINESS_TOOLS.find(([key]) => key === tab);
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
const glyphs = { team: "devices", treasury: "wallet", "business-recipients": "addressBook", payouts: "send",
  payroll: "approvals", expenses: "receive", accounting: "activity", support: "chat" };
const locked = (label, tier, description, glyph = "lock") => el("div", { class: "side-item plan-locked", "aria-disabled": "true",
  title: description || `${tier} feature`, "data-plan-locked": tier },
  sidebarIcon(glyph), el("span", { class: "side-name" }, label,
    el("span", { class: "plan-tier" }, tier)), el("span", { class: "plan-lock", "aria-hidden": "true" }, sidebarIcon("lock")));
const group = (id, title, children) => el("div", { class: "side-section", role: "group", "aria-labelledby": "nav-group-" + id },
  el("h2", { class: "side-section-label", id: "nav-group-" + id }, title), el("div", { class: "side-section-items" }, children));
export function businessNavigation() {
  if (!plansFeatureEnabled()) return [];
  const snapshot = currentBusinessSnapshot(), business = effectiveWalletPlan(state.g || { id: planState.businessWalletId }).kind === "business";
  return [group("business", "Business", BUSINESS_TOOLS.map(([tab, label]) => business
    ? businessTabPermission(tab, snapshot) ? el("button", { class: "side-item" + (ui.tab === tab ? " active" : ""),
      type: "button", id: "tab-" + tab, "data-sidebar-nav": tab, "aria-current": ui.tab === tab ? "page" : null,
      onclick: () => openBusinessTab(tab) }, sidebarIcon(glyphs[tab]),
    el("span", { class: "side-name" }, label))
      : locked(label, "Permission required", "Ask a business admin to review your wallet duties.", glyphs[tab])
    : locked(label, "Business", null, glyphs[tab]))),
  !business ? el("button", { class: "btn plan-upgrade-action", type: "button", id: "wallet-plan-upgrade",
    "data-key": "wallet-plan-upgrade",
    disabled: !state.g, onclick: () => openPlanUpgrade("wallet-plan-upgrade") }, "Upgrade to Business wallet") : null,
  group("enterprise", "Enterprise", ENTERPRISE_TOOLS.map(([label, description]) => locked(label, "Enterprise", description))),
  !snapshot && !state.g ? el("button", { class: "btn ghost sm", type: "button", onclick: act(loadKnownBusinesses) }, "Load protected businesses") : null].filter(Boolean);
}
