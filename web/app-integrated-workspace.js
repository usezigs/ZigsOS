// Feature discovery inside the live wallet. Illustrative records never become wallet,
// membership, subscription, balance, signing or payment authority.
import { state, ui, showBanner } from "./app-state.js";
import { el } from "./app-dom.js";
import { focusAfter, render } from "./app-loop.js";
import { openPlanUpgrade } from "./app-plan-upgrade.js";
import { effectiveWalletPlan, plansFeatureEnabled } from "./app-plan-state.js";
import { isBusinessTab, openBusinessTab } from "./app-plan-navigation.js";
import { createWorkspaceSurface } from "./workspace.js";
import { workspacePages } from "./workspace-pages.js";

let surface = null, surfaceWallet = null;
const mutations = /^(Create|Issue|Request|Prepare|Propose|New |Invite|Freeze|Unfreeze|Fund|Save|Approve|Activate|Replay|Run delivery|Pause|Submit|Record|Edit settlement|Preview next|Add|Allocate|Build|Resolve|Suspend|Restore|Load CSV|Export|Review wallet duties|Queue)/;
const ids = new Map(workspacePages.filter(page => !["overview", "send", "manual-batch", "swap",
  "recipients", "approvals", "requests", "activity", "messages", "security", "recovery", "settings"].includes(page.id))
  .map(page => ["feature-" + (["business", "enterprise"].includes(page.id) ? page.id + "-overview" : page.id), page.id]));
export const integratedFeatureDescriptor = tab => workspacePages.find(page => page.id === ids.get(tab));

export function clearIntegratedWorkspace() {
  surface?.dispose(); surface = null; surfaceWallet = null;
}
function navigateIntegrated(id) {
  const wallet = { messages: "chats", security: "recovery", recovery: "recovery-files" };
  const businessTab = id === "business" ? "business-overview" : id;
  if (plansFeatureEnabled() && effectiveWalletPlan(state.g).kind === "business" && isBusinessTab(businessTab)) {
    openBusinessTab(businessTab); return;
  }
  const feature = [...ids].find(([, value]) => value === id)?.[0];
  ui.tab = feature || wallet[id] || id;
  focusAfter("panel-" + (ui.tab === "chats" ? "messages" : ui.tab), true); render();
}
function liveCatalogAccess({ node: h, button, render: draw }) {
  let tier = "business", exploring = false, pending = null, previous = null, hostRoot = null;
  const individual = () => effectiveWalletPlan(state.g).kind !== "business";
  const title = h("h2", { id: "integrated-access-title" }, "Enterprise access");
  const sales = h("a", { class: "ws-btn primary", href: "mailto:contact@zigs.app?subject=Zigs%20Enterprise%20access" }, "Contact sales");
  const popover = h("section", { class: "workspace-surface ws-access-popover", popover: "auto",
    role: "dialog", "aria-labelledby": title.id },
    h("div", { class: "ws-access-heading" }, title, button("Close", () => popover.hidePopover(), false, { class: "ws-access-close", "aria-label": "Close availability notice" })),
    h("p", { class: "ws-access-copy" }, "Enterprise is set up with our sales team; banking and card integrations are not connected here. Contact sales, or explore the illustrated workflow without creating accounts, cards or payments."),
    h("div", { class: "ws-actions" }, sales, button("Explore example flow", () => {
      const run = pending; pending = null; exploring = true; popover.hidePopover();
      if (run) { decorate(hostRoot); run(); } else draw();
    }, false, { "data-access-internal": "true" })));
  function upgrade() {
    if (!state.g) { showBanner("info", "Open a wallet before choosing a Business subscription."); return; }
    openPlanUpgrade("integrated-upgrade");
  }
  function open(_label, run, source) {
    if (tier !== "enterprise") { upgrade(); return; }
    previous = source || document.activeElement; pending = run || null;
    if (!popover.isConnected) document.body.append(popover);
    popover.showPopover(); sales.focus();
  }
  const restricted = label => !exploring && mutations.test(Array.isArray(label)
    ? label.filter(value => typeof value === "string").join(" ") : String(label));
  function decorate(root) {
    hostRoot = root || hostRoot;
    hostRoot?.querySelectorAll("button").forEach(control => {
      if (control.hasAttribute("data-access-internal")) return;
      const locked = !exploring && (control.type === "submit" || restricted(control.textContent.trim()));
      control.toggleAttribute("data-unavailable", locked && tier === "enterprise");
      control.toggleAttribute("data-upgrade-required", locked && tier !== "enterprise");
      if (locked) { control.setAttribute("aria-disabled", "true"); control.setAttribute("aria-haspopup", "dialog"); }
      else { control.removeAttribute("aria-disabled"); control.removeAttribute("aria-haspopup"); }
    });
  }
  popover.addEventListener("toggle", event => {
    if (event.newState === "closed" && !exploring && previous?.isConnected) previous.focus();
  });
  return {
    individual, restricted, open, decorate,
    businessLocked: () => tier === "business",
    page(next) { if (tier !== next) exploring = false; tier = next; },
    upgradeControl: () => button("Upgrade to Business", upgrade, true,
      { "data-key": "integrated-upgrade", "data-access-internal": "true", "aria-haspopup": "dialog" }),
    control: () => button("Contact sales", event => open("", null, event.currentTarget), false,
      { class: "ws-btn ws-access-status", "data-access-internal": "true", "aria-haspopup": "dialog" }),
    captureSubmit(event) {
      if (exploring) return;
      event.preventDefault(); event.stopImmediatePropagation(); open("", null, event.submitter);
    },
    dispose() { if (popover.matches(":popover-open")) popover.hidePopover(); popover.remove(); },
  };
}
export function integratedWorkspaceView(tab = ui.tab) {
  const descriptor = integratedFeatureDescriptor(tab);
  if (!descriptor) return null;
  if (!surface || surfaceWallet !== state.gid) {
    clearIntegratedWorkspace(); surfaceWallet = state.gid;
    const root = el("section", { class: "page workspace-surface integrated-workspace", tabindex: "-1" });
    surface = createWorkspaceSurface({
      root, integrated: true, pageId: descriptor.id, navigate: navigateIntegrated,
      access: liveCatalogAccess, announce: text => showBanner("info", text),
      notice: page => el("div", { class: "ws-live-notice", role: "note" },
        el("strong", {}, ["enterprise", "virtual-accounts", "bank-payouts", "company-cards",
          "payee-portal", "api-and-webhooks", "dedicated-support"].includes(page.id)
          ? "Enterprise · Contact sales" : "Business preview"),
        el("span", {}, "Illustrative records only. These are not your wallet balances, accounts or transactions.")),
    });
  } else surface.show(descriptor.id);
  surface.root.id = "panel-" + tab; surface.root.setAttribute("data-key", "panel-" + tab);
  return surface.root;
}
