import { validShape } from "./signed.js";
import { approvalBeforeBrowserProtection, approvalParticipantLabel, intentRules } from "./onboarding-intent.js";
import { ownershipMark, protectionVisual } from "./onboarding-visuals.js";
import { setupApprovalPreview } from "./app-setup-approval-preview.js";
import { contextualLesson } from "./app-context-education.js";
import { mainnetSetup } from "./tor-setup-policy.js";
// Side navigation, lock screen, wallet list and create dialog.
import {
  busy, clearBadBanner, openCreate, ready, resetCreate, resetPersonalPick, showBanner, state, ui,
} from "./app-state.js";
import { counted, initials } from "./app-kit.js";
import { offReason } from "./util.js";
import { engineSettled, Z } from "./app-engine.js";
import {
  acknowledgeUnprotectedSetup, canSkipPasskeyProtection, chats, forgetVault, gkeys, lockedVault,
  lockWithPasskey, mySeatSecrets, passkeyProtected, protectionUnverified, requireSetupProtection,
  setupProtectionReady, storageOk, unlockVault, vault,
} from "./app-keystore.js";
import { joinWalletLink, openChat } from "./app-links.js";
import { balOf, MAINNET_ON, netOf } from "./app-chain.js";
import { canWrite, closeSession, db, dbReady, openGroup, toApprove, walletReadIssue } from "./app-groups.js";
import {
  act, countBadge, dialogForm, el, guard, money, nameField, networkPick, newBadge,
  ruleText, unreadable, unreadChip, walletRelationship,
} from "./app-dom.js";
import { contactName, contactOf, joinChat, joinLinks, unreadIn } from "./app-messages.js";
import { createGroup } from "./app-dkg.js";
import {
  newWallet, planPrivate, planSolana, privateAvailability, privateDisclosure,
  recheckPrivateSetup, solPending,
} from "./app-sol.js";
import { personal, personalError, personalPending } from "./app-account.js";
import { restore } from "./app-backups.js";
import { RECOVERY_FILE_TIMING } from "./app-recovery-files.js";
import { personalCard } from "./app-account-view.js";
import { messagingWorkspace } from "./app-messaging-workspace.js";
import { helpView } from "./app-help.js";
import {
  browserProtectionExplanation, passkeyIllustration, securityExplanation, setupArrangement, thresholdExplanation,
  updateSetupIllustrations,
} from "./app-tutorial.js";
import { presentEducation } from "./app-motion.js";
import { beginGuided, guidedEnabled, resumeGuided } from "./app-guided-setup.js";
import { setWalletDescription } from "./wallet-description.js";
import { focusAfter, once, render, renderSection } from "./app-loop.js";
import { currentSection, moveWord, solStays, walletShown } from "./app-wallet.js";
import { emblemHost, zi } from "./zigs-brand.js";
import { RAIL_ORDER, setupRail } from "./setup-wizard.js";
import { icon, sculptedIcon } from "./app-icons.js";
import { checkingProposal, closeReceive, endSend, focusSendPage } from "./app-send.js";
import { createSwap } from "./app-swap.js";
import { createSwapRecovery } from "./swap-recovery.js";
import { shieldedSwapReceipt, solSwapSource, swapPayout } from "./app-swap-sol.js";
import { swapJournal } from "./app-swap-store.js";
import { zecSwapSource } from "./app-swap-zec.js";
import { browserPreferenceRows, generalSettings, planSettings, settingsDisclosure, settingsGroup, settingsRow } from "./app-settings-ui.js";
import { walletMark, walletTileArt } from "./app-wallet-art.js";
import { requestWalletOpening } from "./app-wallet-opening.js";
import { sidebarIcon } from "./sidebar-icons.js";
import { themeToggleButton } from "./app-theme.js";
import { mountLogoMotion, pulseLogo, syncApprovalFavicon, syncLogoState } from "./app-logo-motion.js";
import { mountTransitions } from "./app-transitions.js";
import { labsSettings, networkPrivacyRows } from "./app-network-privacy.js";
import { openHowZigsWorks } from "./app-how-zigs-works.js";
import { FREE_INDIVIDUAL_LIMIT, PLAN_REVISION, promotionStatus } from "./wallet-plan-model.js";
import { ensureBusinessProfile, effectiveWalletPlan, finalizePlanCreation, plansFeatureEnabled, planServiceClient, planState, preparePlanCreation, refreshPlanCampaign, resumePlanCreation, warmBusinessProfile, warmPlanCampaign } from "./app-plan-state.js";
import { launchCounterPill } from "./app-plan-counter-motion.js";
import { businessNavigation, isBusinessTab } from "./app-plan-navigation.js";
import { openEnterpriseOverview, openProAfterSetup } from "./app-plans-view.js";
import { individualPlanNameLocked, planCheckoutInvoice, planInvoiceReview, planReviewState,
  walletPlanReview, walletTypeChoices } from "./app-plans-setup.js";
import { hasBrowserBusinessProfile } from "./business-store.js";
import { bindCreatedSiteWallet } from "./app-connected-sites.js";
import { hardwarePreview, hardwareSetupPreviewAvailable } from "./app-hardware-preview.js";

/**
 * Why a button is off (S1): `attrs` go on the button, `note` goes next to it. `more` has the
 * checks that only this button needs (db, pending, joining, newSigner), `id` names the note.
 */
export function offOf(more, id) {
  const why = offReason({ Z, settled: engineSettled, canWrite, ...more })
    || (more.newSigner && !setupProtectionReady() ? PASSKEY_REQUIRED : "");
  return {
    attrs: { disabled: !!why, "aria-describedby": why ? id : null },
    note: why ? el("span", { class: "off-why", id }, why) : null,
  };
}
const UNREACHABLE = "Can’t reach Zigs right now.";
const PASSKEY_REQUIRED = "Protect this browser with a passkey, or choose Skip for now and confirm "
  + "unprotected storage if it is available, before creating or joining a signing device.";

export function renderSide() {
  if (!globalThis.zigsPrivateSession) warmBusinessProfile();
  const themeSlot = document.getElementById("side-theme-slot");
  if (themeSlot && !themeSlot.childElementCount) themeSlot.append(themeToggleButton());
  const nav = document.getElementById("side-nav");
  const privateSession = globalThis.zigsPrivateSession, setupOnly = mainnetSetup();
  const previousRoute = nav.dataset.sectionScope;
  const previousScroll = nav.scrollTop;
  const previousGroups = new Map([...nav.querySelectorAll(".live-nav-group")].map(group => [
    group.getAttribute("aria-label"), { open: group.open, scroll: group.querySelector(".side-section-items").scrollTop },
  ]));
  const pending = state.groups.reduce((n, g) => n + toApprove(g.id).length + solPending(g.id), 0);
  const sections = walletDestinations(pending);
  const selected = ui.tab === "requests" ? "send" : ui.tab === "connected-sites" ? "settings"
    : ["feature-spend", "feature-personal-cards", "feature-spend-flexa", "feature-spend-giftcards"].includes(ui.tab) ? "feature-spend"
    : ["approvals", "activity"].includes(ui.tab) ? "activity"
    : isBusinessTab(ui.tab) ? ui.tab : ["portfolio", "earn", "recipients", "swap", "settings", "chats", "recovery"].includes(ui.tab) ? ui.tab
    : state.cid || state.contact != null || ui.tab === "messages" ? "chats"
    : ui.tab === "members" ? "recovery"
    : ui.tab === "solana" ? "overview" : ui.tab;
  nav.dataset.sectionScope = (privateSession ? "private:" : setupOnly ? "setup:" : "wallet:")
    + (privateSession ? ui.tab : selected);
  const sameSection = previousRoute === nav.dataset.sectionScope;
  // The entries depend on live permissions, unread counts and the selected wallet.
  // Keep the existing disclosure, scroll and focus restoration below.
  const business = !privateSession && !setupOnly && anyWallet() ? businessNavigation() : [];
  const key = !privateSession && !setupOnly && !business.length && railKey(selected, pending);
  if (!reuseRail(nav, key, selected, sameSection)) {
    if (key) railKeys.set(nav, key);
    else railKeys.delete(nav);
    nav.replaceChildren(
      el("span", { class: "sidebar-active-marker", "aria-hidden": "true", hidden: true }),
      ...(privateSession ? sectionNav([
        ["overview","Overview"],["send","Send"],["approvals","Approvals"],["activity","Activity"],
        ["recovery","Security"],
      ],ui.tab) : setupOnly ? [] : [...walletRail(sections, selected),
        ...business]),
      ...(state.gid && !privateSession ? [] : [
        el("div", { class: "side-head" }, el("span", { class: "label" }, "Wallets"),
          globalThis.zigsPrivateSession ? null : el("button", { class: "icon-btn", type: "button", title: "New wallet", "aria-label": "New wallet", onclick: () => { ui.tab = "overview"; newWallet(); } }, sidebarIcon("plus"))),
        ...testWalletEntry("sidebar"),
        ...(state.groups.length ? state.groups.map((g) => guard(sideItem, g))
          : [el("p", { class: "side-empty" }, sideEmpty())]),
      ]));
  }
  // Background redraws preserve disclosures and their scroll positions. Navigating to a
  // different section still reveals the new active group so its selected item is visible.
  if (sameSection) {
    for (const group of nav.querySelectorAll(".live-nav-group")) {
      const previous = previousGroups.get(group.getAttribute("aria-label"));
      if (!previous) continue;
      group.open = previous.open;
    }
  }
  // Any pick in the list closes the phone menu; dropdown toggles stay open.
  nav.onclick = (ev) => {
    if (ev.target.closest("button") && !ev.target.closest(".side-dropdown-toggle")) ui.menu = false;
  };
  document.querySelector(".side").classList.toggle("menu-open", !!ui.menu);
  document.getElementById("wallet-menu").setAttribute("aria-expanded", ui.menu ? "true" : "false");
  lockPage(!!ui.menu && phone());
  const logo = document.querySelector(".side .logo");
  mountTransitions();
  syncLogoState(logo, { loading: !Z && !engineSettled, signing: !!ui.sendingSol || !!ui.signing });
  syncApprovalFavicon(pending);
  renderTabBar(pending, selected, !privateSession && !setupOnly);
  applyNavIconStates(nav, pending);
  return () => {
    // OpenGlass mounts the wallet route buttons after the sidebar markup is prepared.
    if (sameSection) {
      for (const group of nav.querySelectorAll(".live-nav-group[open]")) {
        const previous = previousGroups.get(group.getAttribute("aria-label"));
        if (previous?.scroll) group.querySelector(".side-section-items").scrollTop = previous.scroll;
      }
      if (!phone() && previousScroll) nav.scrollTop = previousScroll;
      return;
    }
    if (phone()) return;
    const active = nav.querySelector('[data-sidebar-nav][aria-current="page"]');
    const items = active?.closest(".side-section-items");
    if (!items || items.scrollHeight <= items.clientHeight) return;
    const button = active.getBoundingClientRect(), bounds = items.getBoundingClientRect();
    if (button.bottom > bounds.bottom) items.scrollTop += button.bottom - bounds.bottom;
    else if (button.top < bounds.top) items.scrollTop += button.top - bounds.top;
  };
}
// A personal rail contains only fixed destinations and the two live counts.
// Reuse those buttons across ordinary section changes. Changes to the wallet,
// permissions or disclosure rebuild the original rail with current handlers.
const RAIL_TABS = ["overview", "swap", "send", "earn", "feature-spend", "activity", "chats"];
const railKeys = new WeakMap();
function railKey(selected, pending) {
  if (lockedVault || !state.gid || ui.settingsNavOpen) return null;
  if (!RAIL_TABS.includes(selected)) return null;
  const unread = state.groups.reduce((n, g) => n + unreadIn(g.id), 0)
    + Object.keys(chats.list).reduce((n, cid) => n + unreadIn(cid), 0);
  return JSON.stringify([state.gid, pending, unread, plansFeatureEnabled()]);
}

function currentRoute(button, active) {
  if (active) {
    if (button.getAttribute("aria-current") !== "page") button.setAttribute("aria-current", "page");
  } else button.removeAttribute("aria-current");
}

function reuseRail(nav, key, selected, same) {
  if (!key || railKeys.get(nav) !== key || !nav.querySelector("#tab-" + selected)) return false;
  if (same) return true;
  for (const button of nav.querySelectorAll("[data-sidebar-nav]")) {
    const active = button.dataset.sidebarNav === selected;
    button.classList.toggle("active", active);
    currentRoute(button, active);
  }
  return true;
}

let prevPendingCount = 0;
function applyNavIconStates(nav, pending) {
  const approvalsBtn = nav.querySelector("#tab-activity") || nav.querySelector("#tab-approvals");
  if (approvalsBtn && pending === 0 && prevPendingCount > 0) {
    approvalsBtn.setAttribute("data-approvals-cleared", "true");
  }
  prevPendingCount = pending;
  const chatsBtn = nav.querySelector("#tab-chats");
  const unread = state.groups.reduce((n, g) => n + unreadIn(g.id), 0)
    + Object.keys(chats.list).reduce((n, cid) => n + unreadIn(cid), 0);
  if (chatsBtn) chatsBtn.toggleAttribute("data-unread", unread > 0);
}

// Approvals names its count in words; the badge itself stays decorative next to that name.
const approvalsEntry = (pending) => ["approvals", "Approvals",
  countBadge(pending, "known requests to approve", "attn"),
  pending ? "Approvals, " + pending + " waiting for you" : null];
function walletDestinations(pending) {
  return [
    ["overview", "Home"], ["portfolio", "Portfolio"], ["earn", "Earn"],
    approvalsEntry(pending), ["activity", "Activity",
      countBadge(pending, "known requests to approve", "attn"),
      pending ? "Activity, " + pending + " waiting for approval" : null],
    ["feature-spend", "Spend"],
    ["feature-personal-cards", "Cards"], ["feature-spend-flexa", "Flexa"],
    ["feature-spend-giftcards", "Gift cards"],
    ["send", "Send"], ["requests", "Payment requests"], ["swap", "Swap"],
    ["recipients", "Address book"],
    ["chats", "Messaging", newBadge(state.groups.reduce((n, g) => n + unreadIn(g.id), 0)
      + Object.keys(chats.list).reduce((n, cid) => n + unreadIn(cid), 0))],
    ["recovery", "Security"], ["recovery-files", "Recovery"],
    ["settings", "Settings"], ["feature-plans", "Plans"],
  ];
}
const howItem = () => el("button", { "data-glass": "button", class: "side-item", type: "button",
  "aria-label": "How Zigs works", title: "How Zigs works",
  id: "side-how", "data-key": "side-how", "data-sidebar-nav": "how", "aria-haspopup": "dialog",
  onclick: openHowZigsWorks }, sidebarIcon("guide"),
el("span", { class: "side-name" }, "How Zigs works"), el("span", { class: "side-tail" }));
const enterpriseItem = () => el("button", {
  "data-glass": "button", class: "side-item side-enterprise-cta", type: "button",
  id: "side-enterprise", "data-key": "side-enterprise", "data-sidebar-nav": "enterprise",
  "aria-label": "Business access", "aria-haspopup": "dialog", onclick: openEnterpriseOverview,
}, sidebarIcon("wallet"), el("span", { class: "side-name" }, "Business access"),
el("span", { class: "side-tail" }, sidebarIcon("chevronRight")));
// The grouped rail. Before this browser has a wallet it offers no wallet destination: the
// routes stay, their entries wait for a wallet.
// Wallet destinations exist once a wallet is listed or open.
const anyWallet = () => state.groups.length > 0 || !!state.gid;
const SETTINGS_SUB_TABS = ["recovery", "recovery-files"];
function settingsDropdown(sections, selected) {
  const entry = sections.find(([key]) => key === "settings");
  const subIds = plansFeatureEnabled()
    ? [...SETTINGS_SUB_TABS, "feature-plans"] : SETTINGS_SUB_TABS;
  const sub = subIds.map((id) => sections.find(([key]) => key === id)).filter(Boolean);
  const childActive = subIds.includes(selected);
  const open = !!ui.settingsNavOpen || childActive;
  const toggle = () => { ui.settingsNavOpen = !open; render(); };
  const btn = sectionNav([entry], selected)[0];
  btn.onclick = () => {
    ui.settingsNavOpen = selected === "settings" ? !open : true;
    openTab("settings", selected);
  };
  const dropdown = el("div", { class: "side-dropdown" + (open ? " is-open" : "") },
    el("div", { class: "side-dropdown-row" }, btn,
      el("button", {
        class: "side-dropdown-toggle", type: "button",
        "aria-expanded": String(open), "aria-controls": open ? "side-settings-sub" : null,
        "aria-label": open ? "Hide Security and Recovery" : "Show Security and Recovery",
        title: open ? "Hide Security and Recovery" : "Show Security and Recovery",
        onclick: toggle,
      }, sidebarIcon("chevronDown"))),
    open ? el("div", { class: "side-sub", id: "side-settings-sub" },
      ...sectionNav(sub, selected)) : null);
  // A folded disclosure has no mounted children. Keep only the available routes
  // on this render's disclosure, with the same navigation handler as sectionNav.
  dropdown.settingsDestinations = sub.map(([id, label]) => ({
    id, label, open: () => openTab(id, selected),
  }));
  return dropdown;
}
function walletRail(sections, selected) {
  const pick = (ids) => sectionNav(ids.map((id) => sections.find(([key]) => key === id)), selected);
  if (!state.gid) return [howItem()];
  return [
    ...pick(RAIL_TABS),
    settingsDropdown(sections, selected),
    enterpriseItem(),
  ].filter(Boolean);
}

// Phones get five fixed destinations. More opens the existing menu sheet, so its focus
// handling, Escape and outside tap stay with the one owner they already have.
const TAB_BAR = [["overview", "Home", "home"], ["send", "Payments", "send"],
  ["approvals", "Approvals", "approvals"], ["activity", "Activity", "activity"]];
const tabBarCurrent = (selected) => selected === "overview" || selected === "solana" ? "overview"
  : ["send", "requests", "manual-batch"].includes(selected) ? "send"
  : ["approvals", "activity"].includes(selected) ? selected : "more";
function tabBarItem([id, label, iconName], current, pending) {
  const count = id === "approvals" && pending;
  return el("button", { class: "tab-item", type: "button", id: "tabbar-" + id, "data-key": "tabbar-" + id,
    "data-tab-bar-nav": id, "aria-current": id === current && !ui.menu ? "page" : null,
    "aria-label": count ? "Approvals, " + pending + " waiting for you" : null,
    onclick: () => openTab(id, id) },
  sidebarIcon(iconName), el("span", { class: "tab-label" }, label),
  count ? el("span", { class: "tab-badge", "aria-hidden": "true" }, String(pending)) : null);
}
const barCounts = new WeakMap();
function renderTabBar(pending, selected, allowed) {
  const bar = document.getElementById("tab-bar");
  const shown = !!bar && allowed && !lockedVault && anyWallet();
  document.documentElement.toggleAttribute?.("data-tab-bar", shown);
  if (!bar) return;
  if (!shown) { barCounts.delete(bar); bar.replaceChildren(); return; }
  const current = tabBarCurrent(selected);
  const more = bar.querySelector("#tabbar-more");
  if (more && barCounts.get(bar) === pending) {
    for (const button of bar.querySelectorAll("[data-tab-bar-nav]")) {
      currentRoute(button, button.dataset.tabBarNav === (ui.menu ? "more" : current));
    }
    more.setAttribute("aria-expanded", String(!!ui.menu));
    return;
  }
  barCounts.set(bar, pending);
  bar.replaceChildren(
    el("span", { class: "tab-marker", "data-motion-marker": "", "aria-hidden": "true" }),
    ...TAB_BAR.map((entry) => tabBarItem(entry, current, pending)),
    el("button", { class: "tab-item", type: "button", id: "tabbar-more", "data-key": "tabbar-more",
      "data-tab-bar-nav": "more", "aria-current": current === "more" || ui.menu ? "page" : null,
      "aria-haspopup": "true", "aria-expanded": ui.menu ? "true" : "false", "aria-controls": "side-nav",
      onclick: (ev) => {
        ev.stopPropagation();
        ui.menu = !ui.menu;
        focusAfter(ui.menu ? "tab-swap" : "tabbar-more", true, { scroll: ui.menu });
        render();
      } },
    sidebarIcon("menu"), el("span", { class: "tab-label" }, "More")));
}
// The open Menu of a phone keeps the page, the skip link and the logo out of reach.
function lockPage(on) {
  for (const s of [".main", ".skip-link", ".logo"]) document.querySelector(s).inert = on;
}

const SECTION_ICONS = {
  "manual-batch": "batch", requests: "wallet", "recovery-files": "restore",
  overview: "home", portfolio: "portfolio", earn: "earn",
  send: "send", approvals: "approvals", activity: "activity", messages: "chat",
  "feature-spend": "cards",
  "feature-personal-cards": "cards", "feature-spend-flexa": "wallet",
  "feature-spend-giftcards": "cards", "feature-plans": "wallet",
  members: "devices", recovery: "security",
  settings: "settings", solana: "sol", recipients: "addressBook", swap: "swap", chats: "chat",
};

function setNavDirection(prev, next) {
  const root = document.documentElement;
  if (prev === "settings" && (next === "recovery" || next === "connected-sites")) {
    root.setAttribute("data-nav-dir", "push");
  } else if (next === "overview" || (next === "settings" && (prev === "recovery" || prev === "connected-sites"))) {
    root.setAttribute("data-nav-dir", "back");
  } else {
    root.removeAttribute("data-nav-dir");
  }
}

function openTab(id, selected) {
  const prevTab = ui.tab;
  if (ui.sendPage && id !== "send" && !checkingProposal()) endSend();
  if (selected !== undefined && (state.cid || state.contact != null)) openGroup(null);
  ui.menu = false;
  setNavDirection(prevTab, id);
  ui.tab = id;
  if (id === "send") focusSendPage();
  else focusAfter("panel-" + (id === "chats" ? "messages" : id), true);
  renderSection();
}
/** The side list of the wallet sections ([id, label, count] each); a pick focuses the section. */
const NAV_HINT = /Mac|iPhone|iPad|iPod/i.test(globalThis.navigator?.platform || "")
  ? "⌘K" : "Ctrl+K";
export function sectionNav(sections, selected) {
  const [now] = selected === undefined ? currentSection(sections) : [selected];
  const item = ([id, label, count, name]) => el("button", {
    "data-glass": "button",
    class: "side-item" + (id === now ? " active" : ""), type: "button", id: "tab-" + id,
    "data-sidebar-nav": id, "aria-label": name || label,
    title: label + " · Press " + NAV_HINT + " to jump",
    "data-key": "tab-" + id, "aria-current": id === now ? "page" : null,
    onclick: () => openTab(id, selected),
  }, sidebarIcon(SECTION_ICONS[id]), el("span", { class: "side-name" }, label),
  el("span", { class: "side-tail" }, count));
  return sections.map(item);
}

// The Menu button of a phone opens the side list over the page, and the page takes no focus or
// tap while it is open. Escape or a tap outside the list closes it.
const PHONE = "(max-width: 760px)";
const phone = () => matchMedia(PHONE).matches;
const menuOpener = () => (document.documentElement?.hasAttribute?.("data-tab-bar")
  && matchMedia("(max-width: 600px)").matches && document.getElementById("tabbar-more"))
  || document.getElementById("wallet-menu");
function closeMenu(refocus) {
  ui.menu = false;
  if (refocus) focusAfter(menuOpener()?.dataset?.key || "menu", true);
  render();
}
/** Escape closes the open Menu and gives the focus back to Menu; Tab stays in the Menu. */
export function menuKey(ev) {
  if (!ui.menu || ev.defaultPrevented) return;
  if (ev.key === "Escape" && !ev.isComposing && !ev.repeat) {
    if (document.querySelector("#app > .scrim, dialog[open], :popover-open")) return;
    ev.preventDefault();
    closeMenu(true);
  }
  else if (ev.key === "Tab" && phone()) tabRound(ev);
}
// Tab on the last item of the open Menu goes to Menu, and Shift+Tab on Menu to the last item.
function tabRound(ev) {
  const menu = menuOpener();
  if (menu?.id === "tabbar-more") return moreTab(ev, menu);
  const items = document.getElementById("side-nav")
    .querySelectorAll("button:not(:disabled), a[href]");
  const last = items[items.length - 1];
  const [from, to] = ev.shiftKey ? [menu, last] : [last, menu];
  if (!to || document.activeElement !== from) return;
  ev.preventDefault();
  to.focus();
}
// More follows the sheet in DOM order. Include disclosures and the browser controls.
function moreTab(ev, menu) {
  const selector = ".side-sheet :is(button:enabled,summary,a[href],input:enabled,select:enabled)";
  const items = [...document.querySelectorAll(selector)]
    .filter(node => node.tabIndex >= 0 && node.getClientRects().length && !node.closest("[inert]"));
  if (!items.length) return;
  const first = items[0], last = items.at(-1), active = document.activeElement;
  const edge = ev.shiftKey ? first : last;
  if (active !== menu && active !== edge) return;
  ev.preventDefault();
  const next = active === menu ? (ev.shiftKey ? last : first) : menu;
  next.focus();
}
/** A window that grows past the phone width closes the open Menu: its button is gone there. */
export function menuWidth(ev) {
  if (!ev.matches && ui.menu) closeMenu(false);
}
// The query stays referenced, so its listener stays too.
const phoneQuery = matchMedia(PHONE);
phoneQuery.onchange = menuWidth;
/** A click outside the side list closes the open Menu. */
export function menuOutside(ev) {
  const inside = ev.target.closest?.(".side") || ev.target.closest?.("#tabbar-more");
  if (ui.menu && !inside) closeMenu(false);
}
/** The skip link moves the focus to the page. It changes no fragment: that names a wallet. */
export function skipToPage(ev) {
  ev.preventDefault();
  document.getElementById("app").focus();
}
/** Returning to the homepage closes open dialogs and active wallet/chat views. */
export function goHome(ev) {
  ev?.preventDefault?.();
  pulseLogo(document.querySelector(".side > .logo"));
  if (ui.create || ui.move) endCreate();
  if (ui.send) endSend();
  if (ui.receive) closeReceive();
  ui.menu = false;
  ui.tab = "overview";
  openGroup(null);
  focusAfter("app", false);
}
document.getElementById("wallet-menu")?.addEventListener("click", () => {
  ui.menu = !ui.menu;
  render();
});
document.addEventListener("keydown", menuKey);
document.addEventListener("click", menuOutside);
document.querySelector(".skip-link")?.addEventListener("click", skipToPage);
const sideLogo = document.querySelector(".side > .logo");
mountLogoMotion(sideLogo);
sideLogo?.addEventListener("click", goHome);

function chatItem(cid) {
  const here = cid === state.cid, name = contactName(cid);
  return el("button", {
    class: "side-item" + (here ? " active" : ""), type: "button",
    "aria-current": here ? "page" : null, "data-key": "chat-" + cid, onclick: () => openChat(cid),
  }, el("span", { class: "av" }, initials(contactOf(cid) ? name : "")),
  el("span", { class: "side-name" }, name),
  el("span", { class: "side-tail" }, unreadChip(unreadIn(cid))));
}

const sideEmpty = () => lockedVault ? "Locked."
  : (dbReady || !Object.keys(gkeys).length) ? "No wallets yet." : "Connecting…";

function sideItem(g) {
  const n = toApprove(g.id).length + solPending(g.id);
  const u = unreadIn(g.id), here = g.id === state.gid;
  const count = n
    ? el("span", { class: "side-count", role: "img", title: n + " to approve",
      "aria-label": n + " to approve" }, String(n))
    : null;
  const rule = el("span", { class: "side-meta", title: ruleText(g.t, g.n) },
    g.t + " of " + g.n + " devices");
  return el("button", {
    class: "side-item wallet-context" + (here ? " active" : ""), type: "button",
    "aria-label": [g.name || "Wallet", "Zcash " + netOf(g).label,
      ruleText(g.t, g.n), walletRelationship(g), n ? n + " to approve" : "", u ? u + " unread" : ""]
      .filter(Boolean).join(", "),
    // With its sections in the list, the section is the page and the wallet the current item.
    "aria-current": here ? (walletShown() ? "true" : "page") : null, "data-key": "wallet-" + g.id,
    onclick: (event) => {
      if (guidedEnabled(g.id)) {
        try { resumeGuided(g.id); } catch (e) { showBanner("bad", e.message); }
      } else if (!here && event?.currentTarget) requestWalletOpening(event, g.id);
      ui.tab = "overview";
      if (ui.menu && phone()) focusAfter("wallet-entry-title", true, { scroll: true });
      // The open wallet keeps its chain: openGroup would start a second one beside its sync.
      if (g.id === state.gid) { closeSession(); render(); return; }
      openGroup(g.id);
    },
  }, el("span", { class: "sidebar-wallet-symbol", "aria-hidden": "true" }, sidebarIcon("wallet"), walletMark(g, 32)),
  el("span", { class: "side-label" }, el("span", { class: "side-name" }, g.name),
    plansFeatureEnabled() ? el("span", { class: "wallet-plan-type" }, effectiveWalletPlan(g).label) : null,
    el("span", { class: "side-network" }, "Zcash " + netOf(g).label), rule,
    g.movedTo ? el("span", { class: "side-meta" }, moveWord(g))
      : g.movedFrom ? el("span", { class: "side-meta" }, walletRelationship(g)) : null),
  el("span", { class: "side-tail" }, unreadChip(u), count));
}

export function forgetBox() {
  const cancel = () => {
    ui.forget = false;
    focusAfter("lost-passkey", true, { scroll: true });
    render();
  };
  return el("section", { class: "callout bad", "aria-labelledby": "forget-locked-title" },
    el("h2", { class: "ux-confirm-title", id: "forget-locked-title", "data-key": "forget-locked-title",
      tabindex: "-1", style: "scroll-margin-block-start:6rem" }, "Delete locked Zigs data?"),
    el("p", {}, "Without the passkey, the encrypted data in this browser cannot be opened. "
      + "Deleting the locked copy has these consequences:"),
    el("ul", { class: "ux-consequences" },
      el("li", {}, "Restore each signing device from its backup file. A share with no backup is lost; "
        + "the wallet can still work if enough other devices remain."),
      el("li", {}, "Direct chats are removed from this browser. They are not in backup files, "
        + "and you cannot rejoin a two-person chat."),
      el("li", {}, "The personal account is deleted as well. Only its backup file can restore it; "
        + "without one, its money is lost."),
      el("li", {}, "Saved payment recipients are removed. Recovery files do not include them.")),
    el("div", { class: "dialog-actions" },
      el("button", { class: "btn", type: "button", onclick: cancel }, "Keep locked data"),
      el("button", { class: "btn danger", type: "button", onclick: forgetVault },
        "Delete locked data")));
}

// True only while this tab waits for the passkey provider to answer an Unlock press.
let unlockWaiting = false;
const UNLOCK_WAIT = "Waiting for your passkey. Answer the prompt from your device.";
// The status region is put on the page empty and filled after, so a screen reader announces it.
let unlockSaid = false;
async function unlockWithMark() {
  unlockWaiting = true; unlockSaid = false; render();
  const said = document.getElementById("unlock-wait");
  if (said) said.textContent = UNLOCK_WAIT;
  unlockSaid = true;
  try { await unlockVault(); } finally { unlockWaiting = false; }
}
export function lockView() {
  const ask = () => {
    ui.forget = true;
    focusAfter("forget-locked-title", true, { scroll: true });
    render();
  };
  const text = lockedVault.damaged
    ? "The locked keys in this browser are damaged and cannot be opened. "
      + "Find the recovery file and separate passphrase for each device held here. "
      + "Check them on another trusted browser before deleting anything. "
      + "Clearing local data can permanently remove signing access, personal funds, chats and saved recipients."
    : "Use your passkey to unlock the protected wallet data already on this browser. "
      + "Your passkey provider may ask for a fingerprint, face, PIN or security key.";
  return el("div", { "data-glass": "card", class: "card empty lock-card",
    "data-passkey-wait": unlockWaiting ? "" : null }, sculptedIcon("lock"),
    el("h1", {}, "Zigs is locked"), el("p", { class: "small" }, text),
    lockedVault.damaged ? null : securityExplanation("passkey"),
    lockedVault.damaged ? null
      : el("button", {
        class: "btn primary", type: "button", disabled: !engineSettled || unlockWaiting,
        onclick: act(unlockWithMark),
      }, icon("key"), "Unlock"),
    unlockWaiting ? el("p", { class: "small muted", id: "unlock-wait", role: "status" },
      unlockSaid ? UNLOCK_WAIT : "") : null,
    ui.forget || lockedVault.damaged ? null : el("p", { class: "small muted" },
      "A recovery file and its passphrase restore an enrolled device’s access. Review the locked data before clearing this browser to restore."),
    ui.forget ? forgetBox()
      : el("button", { class: "btn ghost sm", type: "button", "data-key": "lost-passkey",
        style: "scroll-margin-block-start:6rem", onclick: ask },
      lockedVault.damaged ? "Review recovery and deletion" : "Lost the passkey?"));
}

function lockButton() {
  if (protectionPending || vault && !passkeyProtected()) {
    return el("button", { class: "btn", type: "button", disabled: true },
      protectionPending ? "Protecting this device…" : "Protection incomplete · save recovery files");
  }
  if (passkeyProtected()) {
    return el("button", { class: "btn", type: "button", onclick: () => location.reload(),
      title: "Encrypted with your passkey. Reload to lock the page." }, "Lock now");
  }
  const can = protectionAvailable();
  const retry = protectionError === PASSKEY_CANCELLED && protectionRetryKey === SETTINGS_PROTECT_KEY;
  return el("button", { class: "btn", type: "button", disabled: !can,
    "data-key": SETTINGS_PROTECT_KEY, onclick: () => protectThisDevice(SETTINGS_PROTECT_KEY),
    title: can ? "Encrypt the key shares, personal account and saved recipients in this browser with a passkey"
      : "This browser cannot enable passkey protection" },
  retry ? RETRY_PASSKEY : "Enable passkey protection");
}

const SETTINGS_PROTECT_KEY = "settings-protect-browser";
const RETRY_PASSKEY = "Retry passkey setup";
const PASSKEY_CANCELLED = "Passkey setup was cancelled or timed out. This browser still has no passkey protection. Choose "
  + RETRY_PASSKEY + ".";
let protectionPending = false, protectionError = "", protectionRetryKey = null, skipProtectionAsk = null;
const protectionAvailable = () => storageOk && !!window.PublicKeyCredential
  && !!navigator.credentials;
const protectionAttrs = (context, value) => ({ class: "device-protection",
  "data-motion-watch": "passkey:" + context, "data-motion-value": value });
const protectionMark = () => el("span", { class: "protection-status-mark",
  "data-motion-mark": "", "aria-hidden": "true" }, icon("lock"));
export async function protectThisDevice(retryFocus = null) {
  if (protectionPending) return false;
  if (passkeyProtected()) return true;
  if (vault) return false;
  skipProtectionAsk = null;
  clearBadBanner(PASSKEY_CANCELLED);
  protectionPending = true; protectionError = ""; render();
  try {
    await lockWithPasskey();
    if (passkeyProtected()) {
      try {
        if (hasBrowserBusinessProfile()) await ensureBusinessProfile(false);
      } catch {
        showBanner("warn", "Browser protection is enabled. Business access could not be moved "
          + "to the passkey. Open Settings and check Business access under This browser.");
      }
    }
    return passkeyProtected();
  }
  catch (e) {
    protectionError = e.name === "NotAllowedError"
      ? PASSKEY_CANCELLED
      : e.name === "SecurityError"
        ? "This site address cannot create a passkey. Open Zigs directly at its secure site address, or use localhost for a local preview. Wallet data stays at the browser address where it was saved."
      : "Passkey protection was not enabled: " + (e.message || "this browser or authenticator could not complete it.")
        + " Passkey protection has not been confirmed. Try again or close setup. Keep any existing wallet tabs open.";
    const cancelled = protectionError === PASSKEY_CANCELLED;
    protectionRetryKey = cancelled ? retryFocus : null;
    if (cancelled && retryFocus) focusAfter(retryFocus, true, { revealField: true, revealOpener: true });
    if (!cancelled || !retryFocus || retryFocus === SETTINGS_PROTECT_KEY) showBanner("bad", protectionError);
    return false;
  } finally { protectionPending = false; render(); }
}
const unprotectedWarning = (business = false) => "Without a passkey, someone with access to this browser profile may be able to use "
  + (business ? "your Business access or device share." : "this device’s share.")
  + " You can enable protection in Settings.";

function cancelSkipProtection(context) {
  skipProtectionAsk = null;
  focusAfter("skip-device-" + context, true, { revealField: true, revealOpener: true }); render();
}
function skipProtectionConfirmation(context, onReady, allowed) {
  const title = "skip-protection-title-" + context, description = "skip-protection-warning-" + context;
  const business = context.startsWith("business-") || context === "create-first" && ui.walletPlanKind === "business";
  const accept = (ev) => {
    try {
      acknowledgeUnprotectedSetup();
      skipProtectionAsk = null;
      clearBadBanner(protectionError); protectionError = "";
      if (context === "create-first" && ui.create && ui.createStep === 0) nextStep(ev);
      else { onReady?.(); render(); }
    } catch (e) { protectionError = e.message; render(); }
  };
  return el("div", { class: "device-protection skip-protection-confirmation", role: "group",
    "data-skip-protection": context, "aria-labelledby": title, "aria-describedby": description,
    onkeydown: (ev) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault(); ev.stopPropagation(); cancelSkipProtection(context);
    } },
  el("div", { class: "skip-protection-heading" }, icon("unshield"),
    el("h4", { id: title },
      "Continue without passkey protection?")),
  el("p", { id: description }, "Your signing share will be saved in this browser without passkey encryption. "
    + "Someone with access to this browser profile or its saved site data could use the share."
    + (business ? " Business access uses this browser’s storage key without passkey protection." : "")),
  el("p", { class: "small muted" }, "Your approval rule still applies. You can add a passkey later in Settings."),
  !allowed ? el("p", { class: "callout bad", role: "alert" },
    "The saved protection or storage state changed. Go back and check it before continuing.") : null,
  protectionError ? el("p", { class: "callout bad", role: "alert" }, protectionError) : null,
  el("div", { class: "row-actions" },
    el("button", { class: "btn primary", type: "button", "data-key": "skip-back-" + context,
      onclick: () => cancelSkipProtection(context) }, "Back to protection"),
    el("button", { class: "btn", type: "button", disabled: !allowed,
      "data-key": "skip-confirm-" + context, "aria-describedby": description,
      onclick: accept }, "Continue without protection")));
}
const PROTECTION_UNFINISHED = "Protection did not finish. Keep this tab open. A passkey record "
  + "exists, but Zigs could not confirm that it protects all local data. "
  + "Do not lock again over an incomplete copy. Check browser storage "
  + "permissions before reloading. In Security & access, save and check each outstanding device "
  + "file for Zcash and any Solana shares. A passkey alone cannot restore a lost share.";
/** Only the verified vault reports protection. Explicit Skip grants setup entry, not encryption. */
export function deviceProtection(context = "setup", onReady = null, requirePasskey = false) {
  const preparingDevice = context === "create-first" && outcomeFirst();
  if (protectionPending) return el("div", protectionAttrs(context, "pending"),
    el("p", { class: "small", role: "status" }, protectionMark(), "Protecting this device… Wait while the encrypted copy is checked."));
  if (vault && !passkeyProtected()) return el("div", protectionAttrs(context, "error"),
    el("p", { class: "callout bad", role: "alert" }, protectionMark(), protectionError || "Passkey protection has not finished."),
    el("p", { class: "small muted" }, PROTECTION_UNFINISHED + (protectionUnverified()
      ? " You can go on: new key shares are saved in the passkey-protected copy."
      : " Do not set up another wallet until you have reviewed the unprotected copy.")));
  if (passkeyProtected()) return el("div", protectionAttrs(context, "verified"),
    el("p", { class: "small ok", role: "status" }, protectionMark(), preparingDevice
      ? "Passkey protection is on for this device’s wallet access."
      : "This browser’s shares are protected by its passkey."),
    el("p", { class: "small muted" }, preparingDevice
      ? "Unlocking wallet access is separate from approving a payment."
      : "Unlocking this browser is separate from approving a payment."));
  const supported = protectionAvailable(), skippable = !requirePasskey && canSkipPasskeyProtection();
  if (skipProtectionAsk === context) return skipProtectionConfirmation(context, onReady, skippable);
  const skipped = !requirePasskey && setupProtectionReady();
  const cancelled = protectionError === PASSKEY_CANCELLED;
  const protectKey = "protect-device-" + context;
  return el("div", protectionAttrs(context, skipped ? "unprotected" : protectionError ? "error" : "idle"),
    skipped ? el("p", { class: "small warn", role: "status" }, icon("unshield"),
      "Passkey protection skipped in this tab. ", unprotectedWarning(context.startsWith("business-")
        || context === "create-first" && ui.walletPlanKind === "business")) : null,
    el("div", { class: "row-actions" },
      el("button", { class: "btn primary", type: "button", disabled: !supported,
        "data-key": protectKey,
        "data-first-focus": context === "create-first" && supported,
        onclick: async () => { if (await protectThisDevice(protectKey)) onReady?.(); } },
      protectionMark(), cancelled ? RETRY_PASSKEY : preparingDevice ? "Protect this device" : "Protect this browser"),
      !skipped && skippable ? el("button", { class: "btn ghost", type: "button",
        "data-key": "skip-device-" + context,
        onclick: (ev) => {
          skipProtectionAsk = context;
          clearBadBanner(protectionError); protectionError = "";
          focusAfter("skip-back-" + context, true, { revealField: true, revealOpener: true }); render();
        } }, "Skip for now") : null),
    !skipped && (!supported || context !== "create-first" || !outcomeFirst()) ? el("p", { class: "small muted" }, supported
      ? "Recommended. A passkey locks this device’s key. It does not count as another device."
      : !storageOk ? "Storage is unavailable. Keep this tab open, enable persistent browser storage, and retry before relying on it as a signing device."
        : "This browser cannot enable passkey protection. Use a supported browser or authenticator."
          + (skippable ? " Or choose Skip for now to review unprotected storage." : " You can close setup, or restore an existing device from its recovery file.")) : null,
    protectionError ? el("p", { class: "callout bad", role: "alert" }, protectionError) : null,
    supported && !protectionError ? null : el("details", { class: "security-explainer" },
      el("summary", {}, "What can I use for a passkey?"),
      el("p", { class: "small muted" }, "Open Zigs directly over HTTPS with browser storage enabled. "
        + "Use an updated browser and a passkey provider or security key that supports PRF encryption. "
        + "Set up a device PIN or biometrics if your provider requires it."),
      supported ? el("button", { class: "btn ghost sm", type: "button", onclick: () => {
        document.querySelector('[data-key="' + protectKey + '"]')?.focus();
      } }, "Return to passkey setup") : null));
}

export function loadingView({ walletEntry = false } = {}) {
  if (!walletEntry && !state.gid && !state.groups.length && !Object.keys(gkeys).length
      && !globalThis.zigsFileSetup && !globalThis.zigsPrivateSession && !mainnetSetup()) {
    return preparingWelcome();
  }
  return el("div", { "data-glass": "card", class: "card empty launch-card" }, sculptedIcon("wallet"),
    el("span", { class: "ring-dots", "aria-hidden": "true" }),
    el("h1", walletEntry ? { "data-key": "wallet-entry-title", tabindex: "-1" } : {},
      Z ? "Connecting to the wallet service" : "Preparing wallet tools"),
    el("p", { class: "small" }, "Your wallets appear in a moment."));
}

// This separate local-only sample never opens or creates a wallet in this browser's store.

function testWalletEntry(place) {
  let page;
  try { page = new URL(location.href); } catch { return []; }
  const local = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(page.hostname);
  if (!local || page.port !== "8792") return [];
  return [el("a", {
    class: "btn ghost" + (place === "welcome" ? " lg" : ""),
    href: "http://localhost:8793/", target: "_blank", rel: "noopener",
    "data-key": "test-wallet-" + place,
    style: "justify-self:start;text-align:start;white-space:normal",
  }, el("span", { style: "display:grid;gap:3px" }, el("span", {}, "Test wallet"),
    el("span", { class: "small muted" }, "Read-only sample · 2 of 3 · opens in a new tab")))];
}

export function lobby() {
  const restoreInput = el("input", {
    id: "restore", type: "file", accept: ".zigsbackup,.json,application/json", hidden: true,
    onchange: (ev) => {
      const file = ev.target.files[0];
      ev.target.value = "";
      if (file) restore(file);
    },
  });
  const restoreBtn = (cls) => el("button", {
    class: cls, type: "button", "aria-describedby": "welcome-restore-guidance",
    "data-key": "welcome-restore", onclick: () => restoreInput.click(),
  }, icon("restore"), "Restore from a recovery file");
  const listed = state.groups.length > 0;
  const joins = joinLinks.size ? [el("div", { class: "callout", role: "status" },
    el("span", {}, "A chat invitation is waiting in Messages."),
    el("button", { class: "btn sm", type: "button", disabled: !state.gid,
      title: "Select a wallet to open its Messages", onclick: () => { ui.tab = "chats"; render(); } }, "Open Messages"))] : [];
  return el("div", { class: "page lobby-page lobby-home" + (listed ? "" : " lobby-empty"),
    "data-key": "home-page", tabindex: "-1" }, ...joins,
    welcome(offOf({ db: !!db }, "why-create"), restoreBtn("btn ghost")), restoreInput,
    plansFeatureEnabled() ? el("button", { class: "btn ghost", type: "button", onclick: act(resumePlanCreation) }, "Resume unfinished wallet setup") : null);
}

// A contact link waits here until the person clicks Join. The link is kept after a failure.
export function chatJoinCard(cid) {
  const key = "chatjoin:" + cid, joining = busy.has(key);
  const off = offOf({ db: !!db, joining }, "why-chat-join-" + cid);
  const join = (ev) => {
    ev.preventDefault();
    once(key, () => joinChat(cid, joinLinks.get(cid)));
    render();
  };
  return el("form", { class: "card card-pad hero-card", onsubmit: join },
    el("div", { class: "card-head" }, el("h2", {}, "Join a chat")),
    el("p", { class: "small muted" }, "Someone sent you a contact link. A chat holds two people. "
      + "Your contact sees the name below. Is this page in the browser of a chat app or in a "
      + "private window? Then open the link in Safari or Chrome first. A chat app browser or a "
      + "private window can delete your chat key."),
    nameField("chat-join-" + cid, "your contact"),
    el("div", { class: "dialog-actions" },
      el("button", { class: "btn", type: "button", disabled: joining,
        onclick: () => { joinLinks.delete(cid); render(); } }, "Cancel"),
      el("button", { class: "btn primary", type: "submit", ...off.attrs },
        joining ? "Joining the chat…" : "Join chat"),
      off.note));
}

// All existing transports share a presentation shell; their handlers stay independent.
export function chatsWorkspace() {
  return messagingWorkspace();
}

const WORKSPACE_EXPLANATIONS = { Messages: "chats", Activity: "activity", Approvals: "approvals",
  "Security": "recovery", Settings: "settings" };
const workspaceHeading = (key, title, _eyebrow, text) => el("header",
  { class: "page-head workspace-heading" },
  el("div", { class: "ph-left" },
    el("h1", { id: key + "-page-title" }, title), el("p", { class: "muted" }, text)),
  WORKSPACE_EXPLANATIONS[title] ? securityExplanation(WORKSPACE_EXPLANATIONS[title]) : null);
// A page root takes the focus after a pick; its h1 names the region.
const workspacePage = (key, cls = "page") => ({ class: cls, id: "panel-" + key,
  "data-key": "panel-" + key, tabindex: "-1", role: "region",
  "aria-labelledby": key + "-page-title" });

export function activityWorkspace() {
  return el("div", workspacePage("activity"),
    workspaceHeading("activity", "Activity", "Wallet history",
      "Choose a wallet to view its transaction history."),
    state.groups.length ? el("section", { class: "card" }, el("div", { class: "list" },
      state.groups.map((g) => guard(walletRow, g, "activity"))))
      : el("section", { class: "card card-pad empty" }, el("h2", {}, "No wallets yet"),
        el("p", { class: "small muted" }, "Set up or join a wallet from Overview to see its activity.")));
}

export function approvalsWorkspace() {
  return el("div", workspacePage("approvals"),
    workspaceHeading("approvals", "Approvals", "Payment requests",
      "Choose a wallet to review its payments. Counts show known requests needing this "
        + "browser’s approval. Open a Solana wallet to check its requests."),
    state.groups.length ? el("section", { class: "card" }, el("div", { class: "list" },
      state.groups.map((g) => guard(walletRow, g, "approvals"))))
      : el("section", { class: "card card-pad empty" }, el("h2", {}, "No wallets yet"),
        el("p", { class: "small muted" }, "Set up or join a wallet from Overview to review its payment proposals here.")));
}

export function recoveryWorkspace() {
  return el("div", workspacePage("recovery"),
    workspaceHeading("recovery", "Security", "Devices and local access",
      "Choose a wallet to review its devices and optional recovery files. A passkey unlocks "
        + "browser data; recovery files restore a device’s share."),
    state.groups.length ? el("section", { class: "card" }, el("div", { class: "list" },
      state.groups.map((g) => guard(walletRow, g, "recovery"))))
      : el("section", { class: "card card-pad" }, el("h2", {}, "No wallet selected"),
        el("p", { class: "small muted" }, "Set up or join a wallet from Overview. You can restore an existing device from its recovery file in Settings.")),
    el("section", { class: "card card-pad" }, el("h2", {}, "Access in this browser"),
      el("p", { class: "small muted" }, "Manage the browser passkey lock or restore a saved file using the existing access controls."),
      el("button", { class: "btn", type: "button", onclick: () => {
        ui.tab = "settings"; focusAfter("panel-settings", true); render();
      } }, "Manage browser access in Settings")));
}

// The Worker marks the page when it runs the live swaps between SOL and ZEC (NEAR_LIVE in
// cf/src/index.js).
const nearLive = () => document.documentElement?.dataset?.nearLive === "1";
let swapView;
export function swapWorkspace() {
  const walletId = state.g?.id, feePlan = plansFeatureEnabled() && state.g ? effectiveWalletPlan(state.g) : null;
  const planQuote = feePlan && document.documentElement.dataset.planSwaps === "1"
    ? (direction, ask) => planServiceClient().command(feePlan.businessId || "campaign",
      { type: "swap.quote", walletId, direction, ask, revision: feePlan.revision || PLAN_REVISION }) : null;
  const context = { id: walletId, name: state.g?.name, live: nearLive(), payout: swapPayout(),
    usdcLive: document.documentElement.dataset.nearSolUsdc === "1",
    feePlan, planQuote,
    recovery: createSwapRecovery(Z, gkeys[state.gid], state.gid),
    network: state.g?.network || 'testnet', preferredFrom: 'sol', journal: swapJournal,
    receipt: shieldedSwapReceipt,
    zec: zecSwapSource(), solGroup: solSwapSource(),
    networks: state.g && state.g.network === "mainnet" ? 'Zcash ' + netOf(state.g).label
      : 'Zcash Testnet · Solana Devnet',
    threshold: state.g ? state.g.t + " of " + state.g.n + " device approvals per payment." : "" };
  swapView ??= createSwap(context);
  swapView.setContext(context);
  return swapView.element;
}

export const walletSecuritySetting = () => el("button", { class: "preference-row preference-link",
  type: "button", onclick: () => { ui.tab = "recovery"; focusAfter("panel-recovery", true); render(); } },
el("span", { class: "preference-label" }, el("span", { class: "preference-title" }, "Devices"),
  el("span", { class: "preference-description" }, "Manage devices, approvals and backups in Security.")),
el("span", { class: "preference-chevron", "aria-hidden": "true" }, icon("forward")));

function businessProtectionRow() {
  if (globalThis.zigsPrivateSession || !passkeyProtected()) return null;
  try {
    if (!hasBrowserBusinessProfile()) return null;
  } catch {
    return settingsRow("Business access", "Could not read Business protection. Check browser storage.", null);
  }
  return settingsRow("Business access",
    "Your wallet has passkey protection. Business access still uses this browser’s storage key.",
    el("button", { class: "btn sm", type: "button", "data-key": "retry-business-protection",
      onclick: act(async () => {
        if (!passkeyProtected() || !hasBrowserBusinessProfile()) return;
        await ensureBusinessProfile(false);
        if (passkeyProtected() && !hasBrowserBusinessProfile()) {
          focusAfter("browser-settings", true);
          showBanner("info", "Business access moved to passkey protection in this browser.");
        }
      }, { requestedFocusKey: "browser-settings" }) }, "Retry Business protection"));
}

// The existing account, passkey and restore controls stay outside conversation screens.
export function browserSettings(...extra) {
  const restoreInput = el("input", {
    id: "restore-account-settings", type: "file", accept: ".zigsbackup,.json,application/json", hidden: true,
    onchange: (ev) => { const file = ev.target.files[0]; ev.target.value = ""; if (file) restore(file); },
  });
  const accountNote = personalPending ? "Loading the saved messaging account…" : personalError
    ? "Account needs attention. Review its saved data and recovery options." : personal
      ? (personal.backedUp ? "Account set up · separate funds and backup for message fees."
        : "Save an account backup · separate from your shared wallets.")
      : "Optional · separate funds, access and backup for message fees.";
  const account = settingsDisclosure("Zcash messaging account", accountNote,
    guard(personalCard, () => restoreInput.click(), walletShown() ? "h4" : "h3"));
  account.addEventListener("toggle", () => { if (!account.open) resetPersonalPick(); });
  const group = settingsGroup("This browser",
    settingsRow(passkeyProtected() ? "Lock this browser" : "Browser protection",
      passkeyProtected() ? "Use your passkey to unlock again."
        : "Protect wallet data saved in this browser with a passkey.", lockButton()),
    businessProtectionRow(),
    settingsDisclosure("Browser status", "Engine and connection details.",
      el("p", {}, document.getElementById?.("engine-text")?.textContent || "Status unavailable.")),
    ...browserPreferenceRows(),
    ...networkPrivacyRows(), ...extra,
    settingsRow("Recover access", el("span", { id: "settings-restore-guidance" },
      "Restore the device share or account in a recovery file. " + RECOVERY_FILE_TIMING),
      el("button", { class: "btn sm", type: "button", "aria-describedby": "settings-restore-guidance",
        onclick: () => restoreInput.click() }, "Choose recovery file")),
    restoreInput, account);
  group.setAttribute("tabindex", "-1");
  group.setAttribute("data-key", "browser-settings");
  return group;
}

function walletAccessRow() {
  const selected = state.gid;
  const name = state.g?.name || state.groups.find(group => group.id === selected)?.name;
  const title = selected ? name || "Selected wallet" : "No wallet selected";
  const issue = walletReadIssue;
  if (issue && issue.gid === selected) {
    return settingsRow(title, el("span", { role: "status", id: "wallet-read-status" },
      issue.retry ? "Could not load wallet details. Check your connection and try again."
        : "Reading wallet details again…"),
    el("button", { class: "btn sm", type: "button", "data-key": "retry-wallet-details",
      "aria-describedby": "wallet-read-status", "aria-disabled": issue.retry ? null : "true",
      onclick: issue.retry }, "Retry wallet details"));
  }
  return settingsRow(title, selected ? "Return to this wallet to review its setup or access status."
    : "Open a wallet to see its description, address and approval requirements.",
  el("button", { class: "btn sm", type: "button", "data-key": "return-to-wallet",
    onclick: () => { ui.tab = "overview"; render(); } }, selected ? "Return to wallet" : "Choose wallet"));
}

export function settingsWorkspace() {
  return el("div", workspacePage("settings", "page preferences-page"),
    el("header", { class: "preferences-heading" },
      el("h1", { id: "settings-page-title" }, "Settings"),
      el("p", { class: "muted" }, "Manage your wallet and preferences.")),
    generalSettings(),
    browserSettings(),
    settingsGroup("Wallet", walletAccessRow(), walletSecuritySetting()),
    planSettings(), helpView(), labsSettings());
}

function walletStatusBadge(g, bal, seats) {
  if (g.movedTo) return el("span", { class: "badge plain" }, moveWord(g));
  if (guidedEnabled(g.id) || ready[g.id] === false) {
    return el("span", { class: "badge info" }, "Setup unfinished");
  }
  if (bal) return money(bal.total);
  if (lockedVault) return el("span", { class: "badge plain" }, "Locked");
  return el("span", { class: "badge plain" }, seats ? "Ready" : "View only");
}

function walletRow(g, tab = "overview") {
  if (g.unreadable) return unreadable();
  const seats = mySeatSecrets(g.id).length, bal = balOf(g.id);
  const n = solPending(g.id) + toApprove(g.id).length;
  const unread = newBadge(unreadIn(g.id));
  const status = walletStatusBadge(g, bal, seats);
  const identity = el("span", { class: "ri-main" }, el("span", { class: "ri-title" }, g.name),
    g.movedFrom ? el("span", { class: "small muted" }, walletRelationship(g)) : null,
    el("span", { class: "ri-sub" },
      el("span", { class: "vault-network" }, "Zcash " + netOf(g).label),
      el("span", { class: tab === "overview" ? "sr-only" : "" }, " · "),
      el("span", { class: "vault-rule" }, "Any " + g.t + " of " + g.n + " devices"),
      seats || tab === "overview" ? null : el("span", { class: "vault-view-only" }, " · view only")));
  const details = el("span", { class: "ri-end" }, status,
    tab === "overview" && g.id === state.gid ? el("span", { class: "badge plain" }, "Selected") : null,
    n ? el("span", { class: "badge warn" }, n + " to approve") : null, unread);
  const idHash = [...String(g.id || "z")].reduce((h, c) => (h * 31 + c.charCodeAt(0)) & 0xffff, 7);
  const ridgeStyle = tab === "overview"
    ? `--ridge-angle:${108 + (idHash % 44)}deg;--ridge-gap:${9 + (idHash % 6)}px` : null;
  return el("button", {
    class: "row-item" + (tab === "overview" ? " wallet-vault-card" : ""),
    type: "button", "data-key": "wallet-row-" + g.id,
    "data-wallet-ridges": tab === "overview" ? "1" : null,
    style: ridgeStyle,
    "aria-current": g.id === state.gid ? "true" : null,
    onclick: (event) => {
      if (guidedEnabled(g.id)) {
        try { resumeGuided(g.id); } catch (e) { showBanner("bad", e.message); }
      } else if (tab === "overview" && g.id !== state.gid && event?.currentTarget) {
        requestWalletOpening(event, g.id, { expand: true });
        const source = event.currentTarget;
        if (!event.detail && source === document.activeElement)
          focusAfter("wallet-entry-title", true, { from: source.dataset.key, tab, fallback: "panel-overview" });
      }
      openGroup(g.id); ui.tab = tab; render();
    },
  },
  tab === "overview" ? el("span", { class: "vault-card-top", "aria-hidden": "true" }, walletTileArt(g))
    : walletMark(g),
  tab === "overview" ? el("span", { class: "vault-card-copy" }, identity, details) : [identity, details],
  tab === "overview" ? null : el("span", { class: "chev" }, icon("forward")));
}

let queuedCreate = false;

// The first action of the welcome page stays active while the engine loads and queues clicks.
function welcomeCreate(off) {
  const loading = !Z && !engineSettled;
  if (!loading && queuedCreate) {
    queuedCreate = false;
    queueMicrotask(() => { openCreate(); render(); });
  }
  const attrs = loading ? { "aria-busy": "true" } : off.attrs;
  const label = "Create a wallet";
  return el("button", {
    class: "btn primary lg", type: "button",
    "data-button-featured": true, "data-key": "welcome-create", ...attrs,
    "data-primary-action": "",
    onclick: () => {
      if (loading) { queuedCreate = true; render(); return; }
      openCreate(); render();
    },
  }, loading
    ? [el("span", { "data-motion-busy-ring": "", "aria-hidden": "true" }),
      queuedCreate ? "Opening…" : label]
    : [label, icon("forward")]);
}

function newWalletTile(index = 0) {
  return el("button", {
    class: "row-item wallet-vault-card wallet-new-tile", type: "button",
    "data-key": "wallet-new-tile", style: "--card-index:" + index,
    onclick: () => { openCreate(); render(); },
  }, el("span", { class: "wallet-new-tile-body" },
    el("span", { class: "wallet-new-tile-icon", "aria-hidden": "true" }, sidebarIcon("plus")),
    el("span", { class: "wallet-new-tile-title" }, "Create another")));
}
function welcomeBlocked(off) {
  if (!off.note || (!Z && !engineSettled)) return null;
  if (!Z) return el("p", { class: "welcome-unreachable", id: "why-create", role: "status" },
    el("span", {}, "Wallet setup is unavailable."),
    el("button", { class: "btn sm", type: "button", "data-key": "welcome-retry",
      onclick: () => location.reload() }, "Reload Zigs"));
  if (!db) return el("p", { class: "welcome-unreachable", id: "why-create", role: "status" },
    zi("warning", "security"), el("span", {}, UNREACHABLE),
    el("button", { class: "btn sm", type: "button", "data-key": "welcome-retry",
      onclick: () => location.reload() }, "Try again"));
  return off.note;
}
// Keep the initial sculpture through handoff. Only a failed request uses the line work.
function welcomeArt() {
  const relief = el("span", { class: "intro-art", "aria-hidden": "true" });
  const fallback = document.getElementById?.("welcome-fingerprint")?.content;
  if (fallback) relief.append(fallback.cloneNode(true));
  if (ui.create) return relief;
  const still = el("img", { class: "home-hero-art", alt: "", width: "1024", height: "1024",
    decoding: "async", draggable: "false", onerror: event => event.currentTarget.remove(),
    src: "/assets/brand/fingerprint.webp" });
  return [relief, still];
}

const welcomeTitle = () => el("h1", { id: "welcome-title" }, "Your money.",
  el("span", { class: "welcome-title-accent" }, "Your rules."));
const welcomeSummary = "Choose who can pay. Use one device or require approvals from several devices.";

// Use the settled sculpture geometry while the engine and wallet store are loading.
// Only the live lobby owns actions, focus and the interactive sculpture.
function preparingWelcome() {
  const phase = Z ? "Connecting to the wallet service" : "Preparing wallet tools";
  return el("div", { class: "page lobby-page lobby-home lobby-empty" },
    el("section", { class: "card card-pad welcome welcome-new" },
      el("header", { class: "home-masthead" }),
      el("div", { class: "welcome-main home-hero" },
        el("div", { class: "welcome-brand", "aria-hidden": "true" }, welcomeArt()),
        el("div", { class: "welcome-intro" }, welcomeTitle(),
          el("p", { class: "muted welcome-summary" }, welcomeSummary),
          el("div", { class: "welcome-entry-paths welcome-preparing", role: "status" },
            el("span", { class: "ring-dots", "aria-hidden": "true" }), phase)))));
}

function welcome(off, restoreLink) {
  const wallets = state.groups.length;
  const create = wallets ? null : welcomeCreate(off);
  const join = el("button", {
    class: "btn lg", type: "button", "data-key": "welcome-join", "aria-expanded": ui.joinOpen ? "true" : "false",
    onclick: toggleJoin,
  }, icon("people"), "Join with an invite");
  const walletList = wallets ? el("section", { class: "welcome-collection", id: "welcome-wallets",
    "aria-label": "Saved wallets" },
    el("div", { class: "list welcome-wallet-list" },
      ...state.groups.map((g, idx) => {
        const card = guard(walletRow, g);
        if (card?.style) card.style.setProperty("--card-index", String(idx));
        return card;
      }),
      newWalletTile(state.groups.length))) : null;
  const actions = el("div", { class: "welcome-actions welcome-start-actions" }, create, welcomeBlocked(off),
    el("div", { class: "welcome-existing-access" }, join, restoreLink));
  const entryPaths = el("div", { class: "welcome-entry-paths" }, actions,
    el("p", { id: "welcome-restore-guidance", class: "welcome-restore-guidance small muted" }, RECOVERY_FILE_TIMING),
    ui.joinOpen ? joinWallet() : null,
    el("div", { class: "welcome-entry-meta" },
      el("div", { class: "welcome-secondary-actions" },
        !wallets && plansFeatureEnabled() ? (() => {
          const enabled = plansFeatureEnabled();
          if (enabled) warmPlanCampaign();
          const promo = enabled ? promotionStatus(planState.campaign) : null;
          const live = Boolean(promo?.available);
          return launchCounterPill({
            count: live ? promo.remaining : FREE_INDIVIDUAL_LIMIT,
            live,
            onOpen: mainnetSetup() ? null : () => {
              ui.tab = "feature-plans"; focusAfter("panel-feature-plans", true); render();
            },
          });
        })() : null,
        plansFeatureEnabled() ? el("button", { class: "btn ghost", type: "button", onclick: () => {
          ui.tab = "feature-plans"; focusAfter("panel-feature-plans", true); render();
        } }, "See plans") : null),
      ...testWalletEntry("welcome")));
  return el("section", { class: "card card-pad welcome" + (wallets
    ? " welcome-returning" + (wallets === 1 ? " welcome-single" : " welcome-many") : " welcome-new"),
    "aria-labelledby": "welcome-title" },
    // The masthead holds the connection status that network-privacy-popup.js puts in it.
    el("header", { class: "home-masthead" }),
    el("div", { class: "welcome-main home-hero", "data-home-hero": "" },
      el("div", { class: "welcome-brand", "aria-hidden": "true" }, welcomeArt()),
      el("div", { class: "welcome-intro" },
        wallets ? el("h1", { id: "welcome-title" }, "Your wallets") : welcomeTitle(),
        el("p", { class: "muted welcome-summary" }, globalThis.zigsFileSetup
          ? "Set up a shared Zcash and Solana mainnet wallet on two phones. Exchange encrypted setup files and compare the safety number on both screens." : mainnetSetup()
          ? "Create or join a shared Zcash and Solana mainnet wallet. Each device connects through Tor and keeps its own key shares." : wallets
          ? (wallets === 1 ? "1 wallet" : wallets + " wallets") + " saved in this browser"
          : welcomeSummary),
        wallets ? null : entryPaths)),
    wallets ? el("div", { class: "home-wallet-launcher" + (wallets === 1 ? " home-launcher-single" : "") },
      walletList,
      wallets === 1 ? el("section", { class: "home-wallet-note" },
        el("h2", {}, "Payment approvals"),
        el("p", {}, Number.isInteger(state.groups[0].t) && Number.isInteger(state.groups[0].n)
          ? ruleText(state.groups[0].t, state.groups[0].n) : "Open the wallet to check its approval rule.")) : null) : null,
    wallets ? entryPaths : null);
}

// The form that opens a wallet from a pasted invite link. The field has no name and the handler
// stops the submit first: the secret of the link never reaches a query string. The field has an
// id, so a redraw keeps its text (saveFormState).
function joinWallet() {
  const bad = ui.joinBad, off = offOf({ db: !!db }, "why-join-wallet");
  const fileSetup = !!globalThis.zigsFileSetup;
  const input = el("input", {
    class: "input", id: "join-link", "data-key": "join-link", type: "text", inputmode: "url",
    autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    "aria-invalid": bad ? "true" : null,
    "aria-describedby": "join-help" + (bad ? " join-error" : ""),
    oninput: joinTyped,
  });
  const submit = (ev) => {
    ev.preventDefault();
    const error = joinWalletLink(input.value);
    ui.joinBad = error ?? "";
    if (!error) { input.value = ""; return; }
    focusAfter("join-link", true);
    render();
  };
  return el("section", { class: "join" }, el("h2", {}, fileSetup ? "Join a shared wallet" : "Join a wallet"),
    el("p", { class: "small muted", id: "join-help" },
      "Paste the private invite to check the wallet and approval rule. Join with a new device or restore an existing one. Keep the link private."),
    el("form", { class: "join-row", onsubmit: submit },
      el("label", { class: "field" }, el("span", {}, "Invite link"), input),
      el("button", { class: "btn", type: "submit", ...off.attrs }, fileSetup ? "Open wallet" : "Review invitation"),
      bad ? el("p", { class: "small bad", id: "join-error", role: "alert" }, bad) : null,
      off.note));
}

// The choice to join shows the form, and a second press hides it with its error.
function toggleJoin() {
  ui.joinOpen = !ui.joinOpen;
  ui.joinBad = "";
  focusAfter(ui.joinOpen ? "join-link" : "welcome-join", true,
    ui.joinOpen ? { revealSection: ".join" } : { revealOpener: true });
  render();
}

// A person who types ends the error. A redraw puts the text back with an input event that nobody
// typed: that one does not.
function joinTyped(ev) {
  if (!ev.isTrusted || !ui.joinBad) return;
  ui.joinBad = "";
  ev.target.removeAttribute("aria-invalid");
  ev.target.setAttribute("aria-describedby", "join-help");
  document.getElementById("join-error")?.remove();
}


// New wallets include private Solana only when the server confirms availability. A replacement
// wallet keeps the existing explicit migration behavior and does not plan a new Solana part.
const wantsPrivateMainnet = () => !ui.siteWalletOrigin && ui.net === "mainnet"
  && globalThis.zigsTorWallet?.network !== "testnet";
function privateReviewNote(status) {
  if (status === "available") return null;
  const text = status === "checking" ? "Checking Private Solana availability…"
    : status === "disabled" ? "Private Solana is unavailable. You can continue with Zcash."
    : status === "denied" ? "Sign in to check Private Solana, or continue with Zcash."
    : "We couldn’t check Private Solana. Try again.";
  const canRetry = status === "denied" || status === "indeterminate";
  return el("div", { class: "small muted intent-review-availability", role: "status" },
    el("p", { class: "small muted" }, text),
    canRetry ? el("button", { class: "btn", type: "button", "data-key": "retry-private-check",
      onclick: recheckPrivateSetup }, "Try again") : null);
}
function reviewNetworks(privateAvailable = false) {
  const networks = ["Zcash " + curNetLabel()];
  if (ui.siteWalletOrigin) networks.push("Public Solana Mainnet");
  else if (ui.net === "mainnet") { if (privateAvailable) networks.push("Private Solana Mainnet"); }
  else if (globalThis.zigsTorWallet?.network !== "testnet") networks.push("Private Solana Devnet");
  return networks.map(network => el("span", { class: "intent-review-network" }, network));
}
function chainPlan(from, network) {
  if (from || globalThis.zigsTorWallet?.network === "testnet") return null;
  if (ui.siteWalletOrigin) {
    if (network !== "mainnet") {
      throw new Error("Website accounts use Solana Mainnet. Choose Mainnet to continue.");
    }
    return planSolana;
  }
  if (network === "mainnet") return privateAvailability() === "available" ? planPrivate : null;
  return planSolana;
}

// The parts of the dialog. The ids are the ones that the tests and the harness fill.
const draftName = (draft) => draft.name?.trim() || (draft.ownership === "shared" ? "Shared wallet"
  : draft.ownership === "personal" ? "My wallet" : "Treasury");
function nameNotice(draft) {
  const name = draftName(draft);
  const duplicate = state.groups.some(g => g.name?.trim().toLowerCase() === name.toLowerCase());
  if (duplicate) return "A saved wallet already uses “" + name + "”. Choose a distinct name to tell them apart.";
  return draft.name?.trim() ? "" : "If left blank, this wallet will be called “" + name + "”.";
}
const names = (from) => [nameField("my-name", "", from ? undefined : ui.createDraft?.label),
  el("label", { class: "field" }, el("span", {}, from ? "New wallet name" : "Wallet name"),
    el("input", { class: "input", id: "g-name", name: "name", maxlength: "40",
      placeholder: from ? from.name : "My wallet", value: from ? "" : ui.createDraft?.name ?? "",
      autocomplete: "off" }),
    from ? el("span", { class: "small muted" },
      "Leave blank to keep “" + from.name + "”. The new wallet will be marked as the replacement.") : null)];
// `note`: the id of the line that says what the numbers mean, for a screen reader.
const number = (label, id, name, value, note) => el("label", { class: "field" },
  el("span", {}, label), el("input", { class: "input", id, name, type: "number", min: "1",
    max: "7", value: String(value), "aria-describedby": note ?? null }));
const counts = (n0, t0, note) => el("div", { class: "two" },
  number("Devices", "g-n", "n", n0, note), number("Approvals needed", "g-t", "t", t0, note));
// Presentation controls for the same numeric fields; the form keeps its existing validation.
function ruleCounter(label, id, name, value) {
  const help = globalThis.zigsFileSetup ? "Fixed at 2 for file setup."
    : name === "n" ? "1 to 7 devices." : "1 to the device count.";
  const input = el("input", { class: "input", id, name, type: "number", min: globalThis.zigsFileSetup ? "2" : "1", max: globalThis.zigsFileSetup ? "2" : "7",
    readonly: !!globalThis.zigsFileSetup, value: String(value), "aria-describedby": id + "-help margin-text" });
  const adjust = (amount) => () => {
    input.stepUp(amount);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const less = el("button", { class: "btn rule-adjust", type: "button",
    id: id + "-less",
    "aria-label": "Fewer " + label.toLowerCase(), "aria-controls": id,
    disabled: value <= 1, onclick: adjust(-1) }, icon("minus"));
  const more = el("button", { class: "btn rule-adjust", type: "button",
    id: id + "-more",
    "aria-label": "More " + label.toLowerCase(), "aria-controls": id,
    disabled: value >= (name === "t" ? ui.createDraft?.n ?? 3 : 7),
    onclick: adjust(1) }, icon("plus"));
  return el("div", { class: "rule-counter" }, el("label", { for: id }, label),
    el("div", { class: "rule-counter-control" }, globalThis.zigsFileSetup ? null : less, input, globalThis.zigsFileSetup ? null : more),
    el("p", { class: "small muted", id: id + "-help" }, help));
}
const moveParts = (nameParts, ruleParts) => [el("ol", { class: "small muted move-steps" },
  el("li", {}, "You create a new wallet with the devices and rule you want."),
  el("li", {}, "The new devices join it with an invite link."),
  el("li", {}, "Then move this wallet’s Zcash funds with its existing approval rule." + solStays())),
...nameParts, ...ruleParts];
const replacementIntro = () => el("section", { class: "replacement-intro" },
  el("h3", {}, "This creates a replacement wallet"),
  el("p", {}, "The new wallet gets a new address. Devices you leave out keep their viewing access to the old wallet."));
const replacementConsequences = (from) => el("section", { class: "replacement-consequences callout" },
  el("h3", {}, "Before you create it"),
  el("ul", {},
    el("li", {}, moveFundsText(from)),
    el("li", {}, "Devices you leave out cannot read the new wallet. They can still read each payment of this old wallet, including later payments and the move payment: the new address, amount, note and new wallet id."),
    el("li", {}, "With that id, those devices can get the new wallet’s sealed documents from the group server. The server accepts their writes, so they can stop the new wallet with false documents.")));
// The funds that move: Change devices moves the Zcash funds only, so a wallet with a Solana part
// is told to check that part on its own.
const moveFundsText = (from) => "This wallet sends its Zcash funds to the new one, in one payment "
  + "or more. Like any payment, each one needs " + counted(from.t, "approval") + "." + solStays();
// What a rule means when devices are lost: how many can be missing, and how many can spend. With
// every device needed, one lost device stops the wallet.
const singleApprovalWarning = (n) => n === 1
  ? "This device alone can spend all wallet funds. Keep its backup and passphrase safe so you can recover if you lose the device."
  : "One device or its backup and passphrase can spend all funds.";
const needsMarginAck = (n, t) => t > 1 && t === n;
export const marginText = (t, n) => (t === 1 ? singleApprovalWarning(n) : t === n ? "Each payment needs every device. When one "
  + "device is lost, the wallet cannot pay until its key share comes back from its backup file."
  : lostText(n - t) + " Any " + t + " devices together can spend the funds, so keep each one "
    + "safe.");
const lostText = (m) => (m === 1 ? "1 device" : m + " devices")
  + " can be lost or offline, and the wallet still pays.";
const BAD_RULE = "Choose 1 to 7 devices and between 1 approval and the number of devices.";
const ACK_FIRST = "Confirm that one lost device stops all payments, or use the recommended 2 of 3.";
const ackNeeded = () => ui.createDraft?.ownership && !ui.createDraft.custom
  ? "Confirm that losing one device stops payments until signing access is restored." : ACK_FIRST;
const fieldValue = (id) => document.getElementById(id)?.value ?? "";
// The numbers of a rule that a wallet can have: 2.5 devices is no rule.
const ruleOk = (n, t) => validShape(n, t) && (!globalThis.zigsFileSetup || (n === 2 && t === 2));

function checkRule(n, t) {
  if (!ruleOk(n, t)) throw new Error(globalThis.zigsFileSetup ? "File setup needs two devices and two approvals." : BAD_RULE);
}

function ruleMessage(n, t) {
  if (ruleOk(n, t)) return ruleText(t, n);
  if (ruleOk(n, n) && Number.isInteger(t) && t > n) {
    return "Only " + n + " devices can approve. Choose " + n + " or fewer approvals, or add devices.";
  }
  return BAD_RULE;
}

// The line of the rule, the line of t = n and its box. `update` redraws them from the fields.
function ruleLines(n0, t0, preview = () => {}, note = marginText) {
  const rule = el("p", { class: "rule", id: "rule-text" }, ruleText(t0, n0));
  const margin = el("p", { class: t0 === 1 ? "callout warn small" : "small muted", id: "margin-text", role: "status" },
    note(t0, n0));
  margin.hidden = !margin.textContent;
  const update = (event) => {
    const n = Number(fieldValue("g-n"));
    const approval = document.getElementById("g-t");
    if (event?.target?.id === "g-n" && validShape(n, 1) && Number(approval.value) > n) approval.value = String(n);
    const t = Number(fieldValue("g-t"));
    const ok = ruleOk(n, t);
    rule.textContent = ruleMessage(n, t);
    rule.classList.toggle("bad", !ok);
    margin.textContent = ok ? note(t, n) : "";
    margin.hidden = !margin.textContent;
    margin.className = ok && t === 1 ? "callout warn small" : "small muted";
    ack.hidden = !(ok && needsMarginAck(n, t));
    for (const [id, value] of [["g-n", n], ["g-t", t]]) {
      const less = document.getElementById(id + "-less"), more = document.getElementById(id + "-more");
      if (less) less.disabled = value <= 1;
      if (more) more.disabled = value >= (id === "g-t" ? n : 7);
    }
    preview(n, t, ok);
  };
  const ack = marginAck(!needsMarginAck(n0, t0), update);
  return { rule, margin, ack, update };
}

// A wallet without a margin needs a tick. The reset puts the recommended rule back.
function marginAck(hidden, update) {
  const reset = () => {
    document.getElementById("g-n").value = globalThis.zigsFileSetup ? "2" : "3";
    document.getElementById("g-t").value = "2";
    document.getElementById("g-margin-ack").checked = false;
    document.getElementById("create-error")?.remove();
    ui.marginAck = false; ui.createError = null;
    if (ui.createDraft?.custom) Object.assign(ui.createDraft, { n: 3, t: 2 });
    update();
    clearBadBanner(ACK_FIRST);
    // The new-wallet steps have a step heading; Change devices has the number fields only.
    (document.getElementById("create-step-1") ?? document.getElementById("g-n"))?.focus();
  };
  return el("div", { class: "margin-ack", hidden },
    el("label", { class: "ack" },
      el("input", { type: "checkbox", id: "g-margin-ack", checked: ui.marginAck === true,
        onchange: (ev) => { ui.marginAck = ev.target.checked; } }),
      el("span", { class: "small" }, "One lost device pauses payments until restored from backup.")),
    globalThis.zigsFileSetup || ui.createDraft?.ownership && !ui.createDraft.custom ? null : el("button", { class: "btn sm", type: "button", onclick: reset }, "Use recommended 2 of 3"));
}

let hardwareExamples;
function clearCreateDialog() {
  hardwarePreview?.closeHardwareSetupPreview();
  hardwareExamples = null;
  skipProtectionAsk = null; ui.create = false; ui.move = false; resetCreate(); planState.invoice = null;
}
export function endCreate() {
  if (!ui.creationPending) clearCreateDialog();
}
const closeCreate = () => { endCreate(); render(); };

function planSetupInput({ name, n, t, description = "" }) {
  const { ownership, custom, label = "" } = ui.createDraft ?? {};
  return { name, n, t, description, label, ...(ownership ? { ownership, custom: !!custom } : {}) };
}

// A replacement wallet stays on its predecessor's network: funds cannot move between networks.
async function submitWallet({ name, n, t, description = "" }, from) {
  requireSetupProtection();
  checkRule(n, t);
  const network = from ? from.network || "testnet" : ui.net;
  const site = ui.siteWalletOrigin;
  const { ownership } = ui.createDraft ?? {};
  const plan = chainPlan(from, network);
  const commercial = from ? null : await preparePlanCreation(planSetupInput({ name, n, t, description }));
  if (from) clearCreateDialog();
  const gid = await createGroup(name, n, t, from && from.id, network,
    commercial ? { id: commercial.walletId } : null);
  if (!from) clearCreateDialog();
  if (site) await bindCreatedSiteWallet(gid, site);
  await finalizePlanCreation(gid, commercial);
  if (!from && description) {
    try { setWalletDescription(gid, description); } catch (e) { showBanner("bad", e.message); }
  }
  if (!from) {
    try { beginGuided(gid, { solExpected: !!plan, ownership }); }
    catch (e) { showBanner("bad", e.message); }
  }
  if (plan) await plan(gid);
  await openProAfterSetup(gid);
}
const MOVED_ALREADY = "This wallet moved already. Open the wallet that it moved to.";
// The first submit closes the dialog before it waits: a second submit of the same form is stale
// and does nothing, not even through act. A wallet that moved already moves no more.
function moveSubmit(from) {
  const send = act(async (ev) => {
    requireSetupProtection();
    if (state.g?.movedTo) throw new Error(MOVED_ALREADY);
    const fd = new FormData(ev.target), n = Number(fd.get("n")), t = Number(fd.get("t"));
    if (needsMarginAck(n, t) && !ui.marginAck) throw new Error(ACK_FIRST);
    await submitWallet({ name: String(fd.get("name") || "").trim() || from.name, n, t,
      sol: fd.get("sol") === "on" }, from);
  });
  return (ev) => (ui.move ? send(ev) : ev.preventDefault());
}

// The steps of a new wallet: what it is, its rule, its names, the review. Enter submits the form
// at every step. Each Next keeps the values of its step in `ui.createDraft`; the review shows
// them, and the last submit creates the wallet from them.
const STEPS = ["Protect this browser", "How many devices must approve?", "Name this device",
  "Review your wallet"];
const STEP_ICONS = ["key", "devices", "laptop", "wallet"];
const NEXT = ["Continue to approval rule", "Use this arrangement", "Review wallet", "Start wallet setup"];
function takeRule() {
  const draft = ui.createDraft || {};
  const { n, t } = draft.ownership && !draft.custom ? draft
    : { n: Number(fieldValue("g-n")), t: Number(fieldValue("g-t")) };
  if (ui.createDraft?.ownership === "shared" && !t) throw new Error("Choose an approval rule for this group.");
  checkRule(n, t);
  if (needsMarginAck(n, t) && !ui.marginAck) throw new Error(ACK_FIRST);
  ui.createDraft = { ...draft, n, t };
}
function takeNames() {
  const sol = true;
  const field = document.getElementById("g-description");
  const description = typeof field?.value === "string" ? field.value.trim() : "";
  ui.createDraft = { ...ui.createDraft, name: ui.createDraft?.ownership === "shared"
    ? (ui.createDraft.name || "").trim() : fieldValue("g-name").trim(),
    label: fieldValue("my-name").trim(), description, sol, solExpected: true,
    solPrivate: ui.net === "mainnet" };
}
const TAKE = [() => {}, takeRule, takeNames];
const outcomeFirst = () => approvalBeforeBrowserProtection(ui.createDraft);
const firstCreateStep = () => outcomeFirst() ? 1 : 0;
let stepAt = 0;
const goStep = (i) => {
  ui.planCheckout = false;
  ui.createStep = i; ui.createError = null; stepAt = Date.now();
  // The plan dialog's heading receives initial layer focus when it opens.
  const focusKey = (i === 0 && plansFeatureEnabled() && !ui.planTypeChosen) ? null
    : i === 1 && ui.createDraft?.ownership === "shared" && !ui.peopleChosen
      ? outcomeFirst() ? "people-count" : "shared-wallet-name"
    : "create-step-" + i;
  focusAfter(focusKey, true); render();
};
// The error of a step shows in the dialog, next to its buttons, not in the page banner.
function nextStep(ev) {
  ev.preventDefault();
  const s = ui.createStep, ruleFirst = outcomeFirst();
  try {
    if (!(s === 1 && ruleFirst)) requireSetupProtection();
    TAKE[s]();
  } catch (e) {
    ui.createError = e.shown ? null : e.message;
    if (ui.createError && ui.createDraft?.ownership) focusAfter("create-error", true, { revealField: true });
    render(); return;
  }
  if (ruleFirst && s === 0) { goStep(3); return; }
  goStep(ruleFirst && s === 1 ? 0 : s + 1);
}
// The seat takes its label from what this browser keeps: the label that the review showed, also
// when another tab typed another one since.
function showPlanCheckout() {
  ui.planCheckout = true;
  ui.createError = null;
  stepAt = Date.now();
  // The checkout dialog owns its initial heading focus. Clear any request from the previous step.
  focusAfter(null);
  render();
}

async function createFromDraft() {
  if (ui.creationPending) return;
  requireSetupProtection();
  const d = ui.createDraft;
  if (needsMarginAck(d.n, d.t) && !ui.marginAck) throw new Error(ACK_FIRST);
  const review = plansFeatureEnabled() ? planReviewState() : null;
  if (review?.blocker) {
    focusAfter("why-plan-submit", true);
    render();
    return;
  }
  if (review?.action === "checkout" && planCheckoutInvoice()) {
    showPlanCheckout();
    return;
  }
  const setup = { ...d, name: draftName(d) };
  try { localStorage.setItem("zf-name", d.label ?? ""); } catch { /* no storage: as typed */ }
  ui.creationPending = review?.action ?? "create"; ui.createError = null; render();
  try {
    if (review?.action === "checkout") {
      await preparePlanCreation(planSetupInput(setup));
      if (planCheckoutInvoice()) showPlanCheckout();
      else focusAfter("create-step-3", true);
      return;
    }
    await submitWallet(setup, null);
  } catch (error) {
    if (error.code === "price_changed") await refreshPlanCampaign();
    if (error.code === "payment_pending" && planCheckoutInvoice()) showPlanCheckout();
    else if (ui.create && ui.createDraft === d) {
      const message = error.message || (review?.action === "checkout"
        ? "Could not confirm checkout. Review your plan and payment status before retrying."
        : "Could not confirm wallet creation. Your choices are still here. Check your saved wallets before retrying.");
      ui.createError = message;
      focusAfter("create-error", true);
    } else throw error;
  } finally { ui.creationPending = null; render(); }
}
const stepSubmit = (ev) => (ui.createStep < STEPS.length - 1
  ? nextStep(ev)
  : act(createFromDraft)(ev));
// The second click of a double click lands on the button of the next step, which can be Create
// wallet. A phone sends a double tap as two clicks of detail 1, so a click soon after a step
// change does not count either. A click of a script or the Enter key has detail 0.
const freshClick = (ev) => !(ev.detail > 1 || (ev.detail === 1 && Date.now() - stepAt < 400));
const firstClick = (ev) => { if (!freshClick(ev)) ev.preventDefault(); };
const backClick = (s) => (ev) => {
  if (!freshClick(ev)) return;
  if (s === 1 && ui.createDraft?.ownership === "shared" && ui.peopleChosen) {
    ui.peopleChosen = false; ui.createError = null; focusAfter("people-count", true); render(); return;
  }
  if (outcomeFirst()) {
    if (s === 1) { backFromFirstStep(); return; }
    if (s === 0) { goStep(1); return; }
    if (s === 2 || s === 3) { goStep(0); return; }
  }
  goStep(s - 1);
};

const step = (i, ...kids) => el("section", { class: "guide-step", hidden: ui.createStep !== i,
  "aria-labelledby": "create-step-" + i },
el("h3", { id: "create-step-" + i, tabindex: "-1", "data-key": "create-step-" + i,
  "data-first-focus": i === 0 && ui.createStep === 0 && !passkeyProtected() }, stepTitle(i)),
...kids, i === ui.createStep ? stepError() : null,
i === ui.createStep ? stepActions() : null);
function introStep() {
  const preparing = outcomeFirst(), confirmingSkip = skipProtectionAsk === "create-first";
  if (preparing && confirmingSkip) return deviceProtection("create-first");
  const protection = deviceProtection("create-first", () => {
    ui.createError = null; focusAfter("create-continue", true); render();
  });
  return step(0,
    confirmingSkip || preparing ? null : el("p", { class: "setup-step-helper" },
      "A passkey protects this browser’s part of the wallet key, called a signing share."),
    preparing ? el("div", { class: "intent-prepare-grid" },
      setupPreparation(ui.createDraft),
      el("section", { class: "intent-browser-protection", "aria-labelledby": "intent-passkey-title" },
        el("div", { class: "intent-protection-intro" },
          protectionVisual(el, protectionPending ? "pending" : passkeyProtected() ? "verified"
            : setupProtectionReady() ? "skipped" : "idle"),
          el("div", { class: "intent-protection-copy" },
            el("h4", { id: "intent-passkey-title" }, "Protect this device with a passkey"),
            el("p", { class: "small muted intent-protection-purpose" },
              "Use your fingerprint, face or device PIN to unlock this wallet. Your passkey encrypts the signing access stored in this browser."))),
        protection))
      : el("div", { class: "setup-protection-layout" },
        confirmingSkip ? null : el("div", { class: "setup-protection-intro" },
          passkeyIllustration(protectionPending ? "pending" : passkeyProtected() ? "verified" : "unprotected")),
        protection),
    confirmingSkip ? null : setupSheetSlot(
      el("details", {
        class: "setup-protection-details",
        onkeydown: (ev) => {
          if (ev.key !== "Escape" || !ev.currentTarget.open) return;
          ev.preventDefault(); ev.stopPropagation();
          ev.currentTarget.open = false;
          ev.currentTarget.querySelector("summary")?.focus({ preventScroll: true });
        },
      },
      el("summary", {}, preparing ? "How passkey protection works" : "How browser protection works"),
      browserProtectionExplanation())));
}
function syncSetupSheet(details) {
  const stepCard = details.closest(".guide-step");
  if (!stepCard) return;
  for (let node = details; node && node !== stepCard; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling !== node) sibling.inert = details.open;
    }
  }
  if (details.open) {
    const rule = details.dataset.contextLesson === "setup-rule";
    if (rule) details.scrollTop = 0;
    stepCard.scrollIntoView({ block: rule ? "start" : "nearest", inline: "nearest", behavior: "instant" });
  } else if (details.dataset.contextLesson === "setup-rule") {
    const summary = details.querySelector("summary");
    if (document.activeElement === summary) {
      summary.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }
}
function dismissSetupLesson(event) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat) return;
  const lesson = event.currentTarget.querySelector(".setup-sheet-slot > details[open]");
  if (!lesson) return;
  event.preventDefault();
  lesson.open = false;
  lesson.querySelector("summary").focus();
}

function setupSheetSlot(details) {
  details.addEventListener("toggle", () => syncSetupSheet(details));
  return el("div", { class: "setup-sheet-slot" }, details);
}
function setupPreparation(draft) {
  const nameLocked = individualPlanNameLocked();
  return el("div", { class: "intent-preparation" }, icon("devices"),
    el("div", {}, el("h4", {}, draft.n === 1 ? "Have your device ready" : "Have " + draft.n + " separate devices ready"),
      el("p", { class: "small muted" }, draft.n === 1
        ? "This device will be able to approve payments on its own."
        : "Set up this device first, then connect the others and verify the wallet together."),
      el("label", { class: "field intent-device-label" }, "Wallet name",
        el("input", { class: "input", id: "g-name", maxlength: "40", autocomplete: "off",
          readonly: nameLocked, value: draft.name ?? "", placeholder: draftName({ ...draft, name: "" }) })),
      el("label", { class: "field intent-device-label" }, "Name this device",
        el("input", { class: "input", id: "my-name", maxlength: "40", autocomplete: "off",
          value: draft.label ?? "", placeholder: "Everyday device" }))));
}
const advancedRule = (lines) => el("div", {},
  el("div", { class: "threshold-layout" },
    el("div", { class: "threshold-summary" },
      setupArrangement(ui.createDraft?.n ?? 3, ui.createDraft?.t ?? 2, "rule", ui.createDraft ?? {}),
      setupProtectionReady() && !passkeyProtected() && !protectionUnverified()
        ? el("p", { class: "callout warn small", role: "status" }, unprotectedWarning(ui.walletPlanKind === "business")) : null),
    el("div", { class: "threshold-controls" },
      el("div", { class: "threshold-counter-pair" },
        ruleCounter("Devices", "g-n", "n", ui.createDraft?.n ?? 3),
        ruleCounter("Approvals needed", "g-t", "t", ui.createDraft?.t ?? 2)),
      el("div", { class: "threshold-result" }, lines.rule, lines.margin, lines.ack),
      el("details", { class: "setup-threshold-info" },
        el("summary", {}, icon("info"), el("span", {}, "How approvals work"), icon("chevronDown")),
        el("div", { class: "threshold-info-body" },
          el("p", {}, "Each device holds part of the wallet key, called a signing share. You choose how many devices must approve a payment."),
          el("p", {}, "Keep all devices open and connected while you set up the wallet."),
          el("p", {}, "The illustration shows proposed devices and example groups, not connected devices or real approvals."),
          el("details", { class: "setup-threshold-details" }, el("summary", {}, "Technical details"),
            thresholdExplanation(ui.createDraft?.n ?? 3, ui.createDraft?.t ?? 2)))))));
function stepTitle(i) {
  if (i === 0 && outcomeFirst()) return "Get your devices ready";
  if (i === 1 && ui.createDraft?.custom && !personalApproval(ui.createDraft)) return "Set a custom approval rule";
  if (i === 1 && ui.createDraft?.ownership) return ui.createDraft.ownership === "shared"
    ? "How many people must approve?" : "How should payments be approved?";
  return STEPS[i];
}
// The early panel can supply only an ownership preference, never an authorization.
export function takeSetupIntro() {
  const panel = document.getElementById("setup-intro");
  if (!panel?.takeIntent) return false;
  if (!lockedVault && !dbReady && !(engineSettled && !Z)) return false;
  const eligible = !lockedVault && Z && db && dbReady && storageOk && !ui.create
    && !state.gid && !state.groups.length && !Object.keys(gkeys).length && !ui.siteWalletOrigin
    && !globalThis.zigsFileSetup && !globalThis.zigsPrivateSession && !globalThis.zigsTorWallet
    && !offOf({ db: true }, "why-create").note;
  const intent = panel.takeIntent(eligible ? render : null);
  if (!eligible) return false;
  if (intent === "refocus") focusAfter("welcome-create", true);
  if (intent !== "personal" && intent !== "shared") return false;
  openCreate();
  chooseOwnership(intent);
  return true;
}

function chooseOwnership(ownership) {
  if (ui.intentEntry !== "ownership") return;
  const draft = ui.createDraft || {};
  const previous = draft.ownership;
  if (previous && ownership !== previous) {
    ui.peopleChosen = false; ui.marginAck = false;
  }
  const sameJourney = previous === ownership;
  const initial = !previous;
  const n = globalThis.zigsFileSetup ? 2 : sameJourney || initial ? draft.n ?? 3 : 3;
  const t = globalThis.zigsFileSetup ? 2 : sameJourney ? draft.t : initial ? draft.t ?? 2 : 2;
  const custom = ownership === "personal" && !globalThis.zigsFileSetup
    && (sameJourney ? draft.custom : initial && ruleOk(n, t) && (t !== 2 || n > 3));
  ui.createDraft = { ...draft, ownership, n, t, custom };
  ui.intentEntry = null;
  goStep(plansFeatureEnabled() && !ui.planTypeChosen ? 0 : firstCreateStep());
}
// The plan dialog covers the first two stages of the shared rail, in the order this flow runs
// them. Naming and review belong to whichever of the two comes second.
function planRail(active, cls) {
  const ruleFirst = outcomeFirst();
  const order = ruleFirst ? [...RAIL_ORDER] : ["protect", "rule", "devices", "match", "recovery"];
  if (active === 3) order[1] = "review";
  const first = ruleFirst ? 1 : 0, at = active === first ? 0 : 1;
  return setupRail(el, { order, at, scope: "plan", cls, label: "Wallet setup progress",
    unprotected: !ruleFirst && at > 0 && !passkeyProtected() && !protectionUnverified() });
}
const intentProgress = (active) => planRail(active, "intent-progress surface-chrome");
function ownershipScreen() {
  const option = (key, title, detail) => el("button", { class: "intent-entry-choice",
    type: "button", "data-first-focus": key === "personal", "data-key": "ownership-" + key,
    "aria-label": title, "aria-describedby": "ownership-hint-" + key,
    onclick: () => chooseOwnership(key) }, ownershipMark(el, key),
    el("span", {}, el("strong", {}, title), el("span", { class: "muted", id: "ownership-hint-" + key }, detail)), icon("chevronRight"));
  const hardware = hardwarePreview && hardwareSetupPreviewAvailable();
  return frame("Who is this wallet for?", { class: "dialog intent-window intent-ownership",
    onsubmit: ev => ev.preventDefault() },
    el("div", { class: "intent-entry-body" },
      el("p", { class: "muted" }, "Choose who will hold the devices that approve payments.",
        plansFeatureEnabled() ? " You’ll choose a wallet plan next." : ""),
      el("div", { class: "intent-entry-choices" },
        option("personal", "Just Me", "Set up one or more of your own devices."),
        option("shared", "My Team", "Approve payments together."),
        hardware ? hardwareSetupChoice() : null,
        hardware ? el("button", { class: "btn", type: "button",
          "data-key": "ownership-hardware-examples", onclick: openHardwareExamples },
        "Preview payment review and replacement") : null)));
}

function hardwareSetupChoice() {
  return el("button", { class: "intent-entry-choice", type: "button", "data-key": "ownership-hardware",
    "aria-describedby": "hardware-entry-hint",
    onclick: () => hardwarePreview.startHardwareSetupPreview() },
  el("span", { class: "hardware-entry-mark", "aria-hidden": "true" }, hardwarePreview.hardwareEntryGlyph(24)),
  el("span", {}, el("strong", {}, "Ledger Flex hardware wallet preview"),
    el("span", { class: "muted", id: "hardware-entry-hint" },
      "Pair this desktop, your phone and Ledger Flex in a browser with WebHID, such as Chrome.")),
  icon("chevronRight"));
}
async function openHardwareExamples(event) {
  if (!hardwareSetupPreviewAvailable()) return;
  const opener = event.currentTarget;
  opener.disabled = true;
  let examples;
  try {
    const { hardwareReviewExamples } = await hardwarePreview.loadReviewExamples();
    if (!opener.isConnected || ui.intentEntry !== "ownership") return;
    examples = hardwareReviewExamples({ singleScreen: true });
  } catch {
    if (!opener.isConnected) return;
    opener.textContent = "Retry loading examples";
    opener.parentElement.querySelector(".hardware-review-load-error")?.remove();
    opener.after(el("p", { class: "callout bad hardware-review-load-error", role: "alert" },
      "Couldn’t load the examples. Check your connection and try again here."));
    return;
  } finally {
    opener.disabled = false;
    if (!examples && opener.isConnected) opener.focus();
  }
  hardwareExamples = examples;
  ui.intentEntry = "hardware-examples";
  focusAfter("hardware-review-screen-0", true);
  render();
}
function hardwareExamplesDialog() {
  const back = () => {
    hardwareExamples = null;
    ui.intentEntry = "ownership";
    focusAfter("ownership-hardware-examples", true);
    render();
  };
  return frame("Hardware wallet examples", { class: "dialog intent-window hardware-review-window",
    onsubmit: ev => ev.preventDefault() },
  el("div", { class: "hardware-review" },
    el("p", { class: "muted" }, "These examples use sample data."),
    hardwareExamples, el("div", { class: "row-actions" },
      el("button", { class: "btn", type: "button", onclick: back }, "Back to wallet setup"))));
}
function backToOwnership() {
  ui.intentEntry = "ownership"; ui.planTypeChosen = false; ui.createError = null;
  focusAfter("ownership-" + (ui.createDraft?.ownership || "personal"), true); render();
}
function backFromFirstStep() {
  if (plansFeatureEnabled()) { ui.planTypeChosen = false; goStep(0); }
  else if (ui.createDraft?.ownership) backToOwnership();
}
function peopleScreen() {
  const d = ui.createDraft;
  const count = globalThis.zigsFileSetup ? 2 : d.n;
  const save = ev => {
    ev.preventDefault();
    if (ui.createDraft !== d || ui.createStep !== 1 || ui.peopleChosen) return;
    ui.peopleChosen = true; goStep(1);
  };
  return frame("Who will share control?", { class: "dialog intent-window", onsubmit: save },
    intentProgress(1),
    el("div", { class: "intent-entry-body" },
      outcomeFirst() ? null : el("label", { class: "field" }, "Wallet name", el("input", { class: "input", maxlength: "40",
        id: "shared-wallet-name", "data-first-focus": true, "data-key": "shared-wallet-name", value: d.name || "", placeholder: "Shared wallet",
        oninput: ev => { d.name = ev.target.value; } })),
      el("label", { class: "field" }, "People, including you", el("select", { class: "input",
        "data-first-focus": outcomeFirst(), "data-key": "people-count", id: "people-count", onchange: ev => {
          const n = Number(ev.target.value);
          if (n !== d.n) {
            d.n = n; d.t = null; ui.marginAck = false;
            ui.createError = null;
          }
        } }, Array.from({ length: globalThis.zigsFileSetup ? 1 : 6 }, (_, i) =>
          el("option", { value: String(i + 2), selected: count === i + 2 }, String(i + 2))))),
      el("p", { class: "small muted" }, "Each person needs a separate device. You’ll share a private invitation once setup starts.")),
    el("div", { class: "dialog-actions" },
      el("button", { type: "button", class: "btn", onclick: outcomeFirst() ? backFromFirstStep : () => goStep(0) }, "Back"),
      el("button", { type: "submit", class: "btn primary" }, "Choose approval rule")));
}
const personalApproval = draft => draft?.ownership === "personal" && approvalBeforeBrowserProtection(draft);
const customRuleKey = "rule-custom";
const setupLessonDrafts = new WeakMap();
let setupLessonSequence = 0;

function setupRuleLesson(draft) {
  if (!setupLessonDrafts.has(draft)) setupLessonDrafts.set(draft, ++setupLessonSequence);
  const lesson = contextualLesson("approval", {
    placement: "setup-rule",
    scope: [setupLessonDrafts.get(draft), draft.ownership, draft.n, draft.t, ui.net, !!globalThis.zigsFileSetup].join(":"),
    label: "See how approvals work",
  });
  // The lesson persists between visits, but custom counters change in place.
  // Read the displayed values so an unfinished edit cannot reuse a previous rule.
  lesson.addEventListener("toggle", () => {
    const body = lesson.querySelector(".context-lesson-body");
    if (!lesson.open || !body) return;
    body.querySelector(".intent-approval-example")?.remove();
    const form = lesson.closest("form");
    const n = Number(form.querySelector("#g-n")?.value ?? draft.n);
    const t = Number(form.querySelector("#g-t")?.value ?? draft.t);
    if (ruleOk(n, t) && n === draft.n && t === draft.t) {
      body.prepend(setupApprovalPreview(draft, "Try your rule"));
    }
  });
  return lesson;
}

function personalRuleNote(t, n) {
  if (t === 1) return singleApprovalWarning(n);
  if (t === n) return "";
  if (n === 3 && t === 2) return "Keep one device in reserve after setup. Any two can approve a payment.";
  return (n - t === 1 ? "One device can" : n - t + " devices can") + " be unavailable and payments can still go ahead.";
}

function rulePreview(n, t, valid = ruleOk(n, t)) {
  const diagram = valid ? setupArrangement(n, t, "rule", { compact: true }) : null;
  diagram?.setAttribute("aria-hidden", "true");
  return el("div", { class: "intent-rule-preview", "data-rule-preview": valid ? n + ":" + t : "invalid", role: "status" },
    el("strong", {}, valid ? t + " of " + n + (n === 1 ? " device" : " devices") + " required" : BAD_RULE),
    diagram, valid ? el("p", { class: "small muted" }, "Example approvals") : null,
    valid && n > 1 ? el("p", { class: "small muted" }, "All " + n + " devices must join setup. "
      + (t === n ? "If one is unavailable, payments pause." : "If one is unavailable later, "
        + (t === 1 ? "one remaining device can approve." : t + " others can still approve."))) : null);
}

function approvalChoice(key, title, detail, checked, choose, threshold) {
  return el("label", { class: "intent-rule" },
    el("input", { type: "radio", name: "intent-policy", checked, "data-key": key, oninput: choose }),
    el("span", { class: "intent-rule-copy" },
      el("span", { class: "intent-rule-heading" }, el("strong", {}, title),
        threshold ? el("span", { class: "intent-rule-threshold", "aria-hidden": threshold.announce ? null : "true" },
          threshold.t + " of " + threshold.n) : null),
      detail ? el("span", { class: "muted" }, detail) : null));
}

function approvalDevices(n, t) {
  if (t === n) return n === 2 ? "both" : "all " + n;
  if (t === 1) return "any one of the " + n;
  return "any " + t + " of " + n;
}

function approvalInstruction(n, t, ownership) {
  if (ownership === "shared" && t === null) {
    return "Choose how many of the " + n + " devices must approve each payment.";
  }
  if (!ruleOk(n, t)) return BAD_RULE;
  if (n === 1) return "This device alone can approve each payment.";
  const group = ownership === "shared" ? "Use one device per person. " : "";
  if (n === 2 && t === 1) return group + "Either device can approve a payment on its own.";
  return group + "Each payment needs approval from " + approvalDevices(n, t) + " devices.";
}

// Keep the same host when the counters change. No payment is in progress here.
function updateRuleHelp(line, n, t, ownership) {
  line.textContent = approvalInstruction(n, t, ownership);
  return emblemHost("setup-quorum", "quorum", "rule",
    { devices: n, required: ruleOk(n, t) ? t : null });
}

function ruleHelp({ n = 3, t = 2, ownership }) {
  const line = el("p", { class: "rule-help-text", id: "rule-help-text" });
  return el("div", { class: "rule-help" }, updateRuleHelp(line, n, t, ownership),
    el("div", { class: "rule-help-copy" },
      el("span", { class: "rule-caption" }, "Approval example"), line));
}
function ruleStep(lines) {
  const d = ui.createDraft || {};
  if (!d.ownership) return step(1, ruleHelp(d), advancedRule(lines));
  const shared = d.ownership === "shared", personal = personalApproval(d);
  const options = intentRules(d.ownership, d.n, !!globalThis.zigsFileSetup)
    .filter(option => personal || shared || option.n > 1);
  const choose = (n, t, custom) => () => {
    // A preset replaces the previous field values before the redraw saves the form.
    if (personal) {
      document.getElementById("g-n").value = String(n);
      document.getElementById("g-t").value = String(t);
    }
    ui.createDraft = { ...d, n, t, custom };
    ui.createError = null; ui.marginAck = false;
    focusAfter(custom ? personal ? customRuleKey : "create-step-1" : "rule-" + n + "-" + t, true);
    render();
  };
  if (d.custom && !personal) return step(1, ruleHelp(d), el("div", { class: "intent-policy intent-policy-custom" },
    advancedRule(lines),
    ui.createStep === 1 && outcomeFirst() ? setupRuleLesson(d) : null,
    el("button", { class: "btn ghost intent-policy-alternate", type: "button",
      onclick: choose(d.n === 2 ? 2 : 3, 2, false) }, "Return to preset rules")));
  return step(1, ruleHelp(d), el("div", { class: "intent-policy" + (personal ? " intent-policy-unified" : "") },
    ui.createStep === 1 && outcomeFirst() ? setupSheetSlot(setupRuleLesson(d)) : null,
    el("fieldset", { class: "intent-rules" },
      el("legend", { class: "sr-only" }, stepTitle(1)),
      options.map(({ n, t, title, detail }) => approvalChoice("rule-" + n + "-" + t, title,
        personal ? null : detail, !d.custom && d.n === n && d.t === t, choose(n, t, false),
        { n, t, announce: shared && (t === 1 || t === n) })),
      personal ? approvalChoice(customRuleKey, "Custom configuration", null, d.custom, choose(d.n, d.t, true)) : null),
    personal ? [
      el("div", { class: "intent-rule-configuration" }, rulePreview(d.n, d.t),
        el("div", { class: "intent-rule-counts", hidden: !d.custom },
          ruleCounter("Devices", "g-n", "n", d.n),
          ruleCounter("Approvals needed", "g-t", "t", d.t))),
      el("div", { class: "intent-rule-notice" }, lines.margin, lines.ack)]
      : el("div", { class: "intent-policy-details" },
        needsMarginAck(d.n, d.t) ? lines.ack : null,
        el("p", { class: "small muted" }, "All " + d.n + " devices must join and verify the wallet during setup."),
        shared && ruleOk(d.n, d.t) ? el("details", { class: "intent-approval-example", "data-link": "" },
          el("summary", { onclick: ({ currentTarget }) => {
            const details = currentTarget.parentElement;
            if (!details.open) requestAnimationFrame(() => {
              if (details.open) presentEducation(details.querySelector("[data-education]"));
            });
          } }, icon("approvals"), "See an approval example", icon("chevronDown")),
          rulePreview(d.n, d.t)) : null),
    !personal && !shared && !globalThis.zigsFileSetup ? el("button", { class: "btn ghost intent-policy-alternate", type: "button",
      "data-key": customRuleKey, onclick: choose(d.n, d.t, true) }, "Custom approval rule") : null));
}
const namesStep = () => step(2,
  el("div", { class: "setup-device-layout setup-labels-layout" },
    el("div", { class: "setup-device-fields" },
  ...(ui.createDraft?.ownership === "shared" ? [nameField("my-name", "", ui.createDraft.label)] : names(null)),
  !ui.siteWalletOrigin ? el("div", { class: "setup-network-choice" }, networkPick(), !MAINNET_ON
    ? el("div", { class: "net-opt setup-network-unavailable", "aria-disabled": "true" },
      el("strong", {}, "Mainnet"), el("span", { class: "small muted" }, "Unavailable in this release")) : null) : null,
  el("p", { class: "small muted" }, (ui.siteWalletOrigin ? "Solana " : "Zcash ") + curNetLabel()
    + (ui.net === "mainnet" ? " · Transactions use real funds and network fees." : " · Uses test funds.")))));
function reviewStep() {
  const d = ui.createDraft ?? { n: 3, t: 2 };
  const row = (k, v) => [el("dt", {}, k), el("dd", {}, v)];
  const soleDevice = d.t === 1 && d.n === 1;
  const approvals = soleDevice ? "This device only" : d.t + " of " + d.n + " devices";
  const oneApproval = d.t === 1 && !soleDevice ? singleApprovalWarning(d.n) : null;
  const stopOnLoss = d.t === d.n && d.t > 1
    ? "Losing one device stops payments until you restore access."
    : soleDevice ? "If you lose this device, you’ll need its recovery file and passphrase to pay again." : null;
  const nameLocked = individualPlanNameLocked();
  const plan = plansFeatureEnabled() ? walletPlanReview() : null;
  const privateCandidate = wantsPrivateMainnet();
  const availability = privateCandidate ? privateAvailability() : null;
  const privateMainnet = privateCandidate && availability === "available";
  const disclosure = privateMainnet ? privateDisclosure() : null;
  const networks = privateMainnet ? "Zcash · Private Solana (Mainnet)" : reviewNetworks(privateMainnet);
  const availabilityNote = privateCandidate ? privateReviewNote(availability) : null;
  const choose = !setupProtectionReady();
  const fact = (label, value, owner, attention = false) => el("li", {},
    el(owner == null ? "div" : "button", { class: "review-row" + (attention ? " attention" : ""),
      ...(owner == null ? {} : { type: "button", "data-key": "review-row-" + owner.key,
        "data-review-step": String(owner.step), onclick: () => reviewJump(owner) }) },
    attention ? el("span", { class: "review-row-mark", "aria-hidden": "true" }) : null,
    el("span", { class: "review-row-label" }, label),
    attention ? null : el("span", { class: "review-row-value" }, value),
    owner == null ? null : icon("chevronRight")));
  return step(3, el("div", { class: "intent-review" },
    el("div", { class: "intent-review-overview" },
      outcomeFirst() ? el("label", { class: "field intent-review-name" }, "Wallet name",
        el("input", { class: "input", id: "g-name", maxlength: "40", value: d.name ?? "", readonly: nameLocked,
          "aria-describedby": "wallet-name-note",
          placeholder: draftName({ ...d, name: "" }), autocomplete: "off" })) : null,
      el("span", { class: "small muted", role: "status", id: "wallet-name-note" }, nameNotice(d)),
      outcomeFirst() ? el("label", { class: "field intent-review-name" }, "Name this device",
        el("input", { class: "input", id: "my-name", maxlength: "40", value: d.label ?? "",
          placeholder: "Everyday device", autocomplete: "off" })) : null,
      el("ul", { class: "setup-review-summary intent-review-facts", "aria-label": "Wallet setup summary" },
        outcomeFirst() ? null : fact("Wallet name", draftName(d), { key: "name", step: 2 }),
        fact("Payment approvals", approvals, { key: "rule", step: 1 }),
        choose ? fact("Choose how to protect this browser", "", { key: "protection", step: 0 }, true)
          : fact("Browser protection", protectionLabel(), { key: "protection", step: 0 }),
        fact("Networks", networks, outcomeFirst() ? null : { key: "networks", step: 2 })),
      oneApproval || stopOnLoss ? el("div", { class: "callout warn small intent-review-warning" },
        el("strong", {}, oneApproval ? "Who can approve" : "If a device is lost"),
        el("p", {}, oneApproval || stopOnLoss)) : null,
      ui.siteWalletOrigin ? el("p", { class: "callout" },
        el("strong", {}, "Network visibility"),
        "This website account uses public Solana. Its balance and transfers are visible onchain.")
        : privateMainnet ? el("p", { class: "small intent-review-risk" },
          "The Zigs owner could change Private Solana’s code to move funds without your approval.")
        : availabilityNote),
    plan ? el("div", { class: "intent-review-plan" }, plan) : null,
    el("details", { class: "setup-threshold-info setup-review-information intent-review-details" },
      el("summary", { "data-key": "review-setup-details" }, icon("info"), el("span", {}, "Setup details"), icon("chevronDown")),
      el("dl", { class: "kv" },
        d.ownership ? row("Signing access", d.ownership === "shared" ? "Shared with other people" : "My own devices") : null,
        privateMainnet ? row("Networks", "Zcash Mainnet · Private Solana Mainnet") : null,
        row("This device’s label", d.label || "Device 1"),
        d.description ? row("Private description", d.description) : null),
      disclosure?.map(line => el("p", { class: "small muted" }, line)),
      Number.isInteger(d.n) && d.n >= 1 && d.n <= 7
        ? el("details", { class: "setup-review-device-details", "aria-label": "Proposed participating devices" },
          el("summary", { "data-key": "review-device-details" }, "Devices at setup"),
          el("div", { class: "setup-review-device-list" }, Array.from({ length: d.n }, (_, i) =>
            el("div", {}, sculptedIcon(d.ownership === "shared" ? "addressBook" : "devices"),
              el("span", {}, approvalParticipantLabel(d.ownership, i)),
              i === 0 && d.label ? el("small", { class: "muted" }, d.label) : null)))) : null,
      ui.siteWalletOrigin ? el("p", { class: "small muted" }, "This separate public Solana account for " + ui.siteWalletOrigin
        + " has fresh shared keys and separate recovery files. All devices must finish setup before connecting.") : null,
      el("p", { class: "small muted" }, d.n === 1 ? "This device must verify the wallet before it can receive."
        : "All " + d.n + " devices must join and verify the wallet before it can receive."),
      el("p", { class: "small muted" }, "Wallet verification needs no fee funding or on-chain deployment. Later deposits and payments show their own costs."),
      el("p", { class: "small muted" }, "Changing signers creates a replacement wallet. Moving Zcash requires approval under this rule."),
      el("p", { class: "small muted" }, "Each recovery file restores one device’s share and needs its own passphrase. You can save and check files later."))));
}
const curNetLabel = () => (ui.net === "mainnet" ? "Mainnet" : "Testnet");
// A review row returns to the step that owns its value. Protection lands on its first control.
function reviewJump({ key, step: to }) {
  goStep(to);
  if (key !== "protection") return;
  const focus = () => document.querySelector(".dialog :is(.intent-browser-protection,"
    + ".setup-protection-layout) :is(button,input,select):not([disabled])")?.focus();
  requestAnimationFrame(() => requestAnimationFrame(focus));
}
const protectionLabel = () => passkeyProtected() ? "Passkey protected"
  : protectionUnverified() ? "Passkey copy not fully checked"
  : setupProtectionReady() ? "No passkey protection" : "Protection choice needed";
// Errors stay with the current step, outside its compact navigation controls.
const stepError = () => (ui.createError ? el("p", { class: "callout bad", role: "alert",
  id: "create-error", tabindex: "-1", "data-key": "create-error" }, ui.createError) : null);
function stepActions() {
  const s = ui.createStep, ruleFirst = outcomeFirst();
  const last = s === STEPS.length - 1;
  const choosingRule = ruleFirst && s === 1;
  const entryReady = setupProtectionReady();
  const review = last && plansFeatureEnabled() ? planReviewState() : null;
  const back = s > 0 || ruleFirst || plansFeatureEnabled() || ui.createDraft?.ownership
    ? el("button", { class: "btn", type: "button",
      onclick: s === 0 && !ruleFirst ? backFromFirstStep : backClick(s) }, "Back") : null;
  if (s === 0 && (skipProtectionAsk === "create-first" || !entryReady)) {
    if (protectionPending || skipProtectionAsk) return null;
    return back;
  }
  const planBlocker = review?.blocker ? el("p", { class: "small muted", role: "status", id: "why-plan-submit",
    "data-key": "why-plan-submit", tabindex: "-1" }, review.blocker) : null;
  if (review?.offerIndividual) {
    return el("div", { class: "dialog-actions setup-plan-actions setup-plan-recovery" },
      planBlocker, back,
      el("button", { class: "btn primary", type: "button", "aria-describedby": "why-plan-submit",
        onclick: () => {
          ui.walletPlanKind = "individual";
          planState.invoice = null;
          goStep(3);
        } }, "Switch to Individual"));
  }
  const off = offOf({ db: !!db, newSigner: true }, "why-create-submit");
  const canContinue = choosingRule || entryReady;
  const reason = last && !entryReady ? el("p", { class: "setup-continue-reason", role: "status",
    id: "why-protect-first" }, "Choose how to protect this browser to continue") : null;
  return el("div", { class: "dialog-actions setup-plan-actions" },
    reason, back,
    el("button", { class: "btn primary", type: "submit", "data-key": "create-continue",
      "data-first-focus": s === 0 && entryReady,
      onclick: firstClick,
      ...(last ? off.attrs : {}),
      "aria-describedby": review?.blocker ? "why-plan-submit" : !canContinue || last ? off.attrs["aria-describedby"] : null,
      disabled: protectionPending || !canContinue || last && (!!off.attrs.disabled || !!review?.blocker) },
    review?.action === "checkout" ? "Continue to payment" : ruleFirst && s === 0 ? "Continue to review" : NEXT[s]),
    planBlocker || (last || !canContinue ? off.note : null));
}

const frame = (title, attrs, ...kids) => dialogForm({ class: "dialog", role: "dialog",
  "aria-modal": "true", "aria-labelledby": "create-title", novalidate: true, ...attrs },
el("div", { class: "card-head" }, el("h2", { id: "create-title" }, title),
  el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: closeCreate },
    icon("close"))),
...kids);
function setupPlanScreen() {
  const submit = (event) => {
    event.preventDefault();
    if (!ui.create || ui.planTypeChosen) return;
    ui.planTypeChosen = true;
    goStep(firstCreateStep());
  };
  return dialogForm({ class: "dialog plan-window setup-plan-window", role: "dialog", "aria-modal": "true",
    "aria-labelledby": "plan-screen-heading", onsubmit: submit },
    el("div", { class: "card-head" }, el("div", { class: "plan-window-title" }, icon("wallet"),
      el("h2", { id: "plan-screen-heading", "data-key": "plan-screen-heading", "data-first-focus": true, tabindex: "-1" }, "Choose your wallet plan")),
      el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: closeCreate }, icon("close"))),
    el("div", { class: "plan-window-body" }, walletTypeChoices()),
    el("div", { class: "dialog-actions" },
      el("button", { type: "button", class: "btn", onclick: ui.siteWalletOrigin ? closeCreate : backToOwnership },
        ui.siteWalletOrigin ? "Cancel" : "Back"),
      el("button", { type: "submit", class: "btn primary", onclick: firstClick }, "Use this plan")));
}

function setupPlanCheckout(invoice) {
  const back = () => goStep(3);
  return dialogForm({ class: "dialog plan-window setup-plan-window plan-checkout-window", role: "dialog",
    "aria-modal": "true", "aria-labelledby": "plan-checkout-heading", onsubmit: event => event.preventDefault() },
    el("div", { class: "card-head" }, el("div", { class: "plan-window-title" }, icon("key"),
      el("h2", { id: "plan-checkout-heading", "data-key": "plan-checkout-heading", "data-first-focus": true, tabindex: "-1" }, "Plan checkout")),
      el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: closeCreate }, icon("close"))),
    el("div", { class: "plan-window-body" }, planInvoiceReview(invoice)),
    el("div", { class: "dialog-actions" },
      el("button", { class: invoice.status === "paid" ? "btn primary" : "btn", type: "button", onclick: back },
        invoice.status === "paid" ? "Continue to wallet review" : "Back to wallet review")));
}
function newDialog() {
  if (ui.creationPending) {
    const checkout = ui.creationPending === "checkout";
    return el("section", { class: "dialog intent-window", role: "dialog",
      "aria-modal": "true", "aria-labelledby": "setup-starting" },
      el("h2", { id: "setup-starting", tabindex: "-1", "data-first-focus": true },
        checkout ? "Preparing checkout" : "Starting wallet setup"),
      el("p", { class: "muted", role: "status" }, checkout
        ? "Checking the plan and payment amount." : "Keep this window open while the wallet setup is prepared."));
  }
  if (ui.intentEntry === "hardware-examples" && hardwareExamples) return hardwareExamplesDialog();
  if (hardwarePreview?.isHardwareSetupPreviewOpen()) {
    const body = hardwarePreview.hardwareSetupPreviewBody(deviceProtection("hardware-preview", render, true),
      passkeyProtected(), closeCreate);
    return frame("Hardware wallet preview", { class: "dialog intent-window hardware-setup-window",
      onsubmit: ev => ev.preventDefault() }, body);
  }
  if (ui.intentEntry === "ownership" && !ui.siteWalletOrigin) return ownershipScreen();
  if (ui.createStep === 1 && ui.createDraft?.ownership === "shared" && !ui.peopleChosen) return peopleScreen();
  if (plansFeatureEnabled()) {
    if (ui.createStep === 0 && !ui.planTypeChosen) return setupPlanScreen();
    const invoice = ui.planCheckout ? planCheckoutInvoice() : null;
    if (invoice) return setupPlanCheckout(invoice);
  }
  const personal = personalApproval(ui.createDraft), at = ui.createStep;
  const lines = ruleLines(ui.createDraft?.n ?? 3, ui.createDraft?.t ?? 2, (n, t, valid) => {
    const help = form.querySelector("#rule-help-text");
    if (help) {
      updateRuleHelp(help, n, t, ui.createDraft?.ownership);
      form.querySelector('[data-context-lesson="setup-rule"] .intent-approval-example')?.remove();
    }
    if (!personal) { updateSetupIllustrations(form, n, t, valid, ui.createDraft ?? {}); return; }
    const preview = form.querySelector("[data-rule-preview]");
    const key = valid ? n + ":" + t : "invalid";
    if (preview && preview.dataset.rulePreview !== key) {
      preview.dataset.rulePreview = key;
      preview.replaceChildren(...rulePreview(n, t, valid).childNodes);
      const example = preview.querySelector("[data-education]");
      if (example) presentEducation(example);
    }
  }, personal ? personalRuleNote : marginText);
  const submit = (ev) => (at === ui.createStep ? stepSubmit(ev) : ev.preventDefault());
  const confirmingSkip = outcomeFirst() && at === 0 && skipProtectionAsk === "create-first";
  const form = frame(confirmingSkip ? "Continue without passkey protection?" : "Set up your wallet",
    { class: "dialog guided-plan" + (confirmingSkip ? " intent-skip-window" : ""), "data-setup-step": String(at), onkeydown: dismissSetupLesson,
    oninput: ev => {
      const d = ui.createDraft, id = ev.target?.id;
      if (!d?.ownership) { lines.update(ev); return; }
      if (at === 1 && (id === "g-n" || id === "g-t")) {
        lines.update(ev);
        const n = Number(fieldValue("g-n")), t = Number(fieldValue("g-t"));
        if (d.n !== n || d.t !== t) {
          ui.marginAck = false;
          const ack = document.getElementById("g-margin-ack"); if (ack) ack.checked = false;
          if (personal && !d.custom) {
            d.custom = true;
            form.querySelector('[data-key="' + customRuleKey + '"]').checked = true;
          }
        }
        if (d.custom && ruleOk(n, t)) { d.n = n; d.t = t; }
      } else if (id === "g-name" && (at === 0 || at === 2 || at === 3)) {
        d.name = ev.target.value;
        const notice = form.querySelector("#wallet-name-note");
        if (notice) notice.textContent = nameNotice(d);
      } else if (id === "my-name" && (at === 0 || at === 2 || at === 3)) {
        d.label = ev.target.value;
      }
    }, onsubmit: submit },
    confirmingSkip ? null : ui.createDraft?.ownership ? intentProgress(at) : planRail(at, "setup-plan-progress"),
    ui.createDraft?.ownership ? [introStep, () => ruleStep(lines), namesStep, reviewStep][at]()
      : [introStep(), ruleStep(lines), namesStep(), reviewStep()]);
  return form;
}
// Change devices keeps one form: its steps first, then the names and the rule.
function moveDialog(from) {
  const lines = ruleLines(from.n, from.t);
  const off = offOf({ db: !!db, newSigner: true }, "why-create-submit");
  return frame("Change devices", { oninput: lines.update, onsubmit: moveSubmit(from) },
    replacementIntro(),
    deviceProtection("move"),
    ...moveParts(names(from), [counts(from.n, from.t, "margin-text"), lines.rule,
      lines.margin, lines.ack]),
    replacementConsequences(from),
    el("div", { class: "dialog-actions" },
      el("button", { class: "btn", type: "button", onclick: closeCreate }, "Cancel"),
      el("button", { class: "btn primary", type: "submit", ...off.attrs }, "Create new wallet"),
      off.note));
}
// With `from`, the dialog creates the wallet that replaces `from`, with new signers or a new rule.
export const createDialog = (from = null) => (from ? moveDialog(from) : newDialog());
