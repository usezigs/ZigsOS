import { closeMove, hasMove, moveDialog } from "./app-balance-sides.js";
import { mainnetSetup } from "./tor-setup-policy.js";
import { fileRecoveryPaused } from "./file-setup-store.js";
// Reactor, render loop, focus, layers and page listeners.
import { icon } from "./app-icons.js";
import { busy, clearBadBanner, log, showBanner, showConnectionNotice, state, ui } from "./app-state.js";
import { errorPresentation } from "./error-feedback.js";
import { Z } from "./app-engine.js";
import { chats, lockedVault, sec } from "./app-keystore.js";
import { curSession, keysDiffer, localSeats } from "./app-seats.js";
import { ensureChain, netName } from "./app-chain.js";
import { sessionParts, signedHold } from "./app-filter.js";
import {
  closeSession, db, dbReady, learnNetwork, openGroup, toApprove, watched, watchOnly,
} from "./app-groups.js";
import { el } from "./app-dom.js";
import { preserveContextLessons, syncContextLessons } from "./app-context-education.js";
import { presentMotion } from "./app-motion.js";
import { presentWalletMarble } from "./wallet-marble.js";
import { presentWalletReveal } from "./app-wallet-art.js";
import { presentWalletOpening } from "./app-wallet-opening.js";
import { announceApprovalProgress } from "./approval-visualization.js";
import { markRead, syncRooms, unreadIn } from "./app-messages.js";
import {
  canCreateWallet, createWallet, groupVersion, myVerified, reactConfirm, reactSeat, reactStops, verifySeatAddress,
} from "./app-dkg.js";
import { noteSessions, reactSession, toWatch } from "./app-payments.js";
import { acct, personal } from "./app-account.js";
import { newChatDialog } from "./app-thread.js";
import { backupDialog, closeBackup, discardRestore, restoreDialog, settleRestore } from "./app-backups.js";
import {
  clearMessagingCostReview, closeMessagingCostReview, contactDialog,
  hasMessagingCostReview, messagingCostReviewDialog,
} from "./app-account-view.js";
import {
  closeMessagingTutorial, hasMessagingTutorial, messagingTutorialDialog,
} from "./app-messaging-education.js";
import {
  activityWorkspace, approvalsWorkspace, chatsWorkspace, createDialog, endCreate, loadingView, takeSetupIntro,
  lobby, lockView, recoveryWorkspace, renderSide, settingsWorkspace, swapWorkspace,
} from "./app-shell.js";
import { recipientsView } from "./app-recipients.js";
import { portfolioAnalyticsView } from "./app-portfolio-analytics.js";
import { closeEarnQuotes, earnView } from "./app-earn.js";
import { sessionLayer } from "./app-drawer.js";
import { solanaReviewMode, solPending, solReact } from "./app-sol.js";
import { publishTaddressKeys } from "./app-taddress.js";
import { groupView, walletHeader, walletShown } from "./app-wallet.js";
import { closeSetupQr, setupQrDialog } from "./app-setup.js";
import {
  closeReceive, dismissSendDialog, focusReceiveCopy, scopePaymentActions, pendingZecApprovalHandoff, preserveReceiveScroll,
  receiveDialog, returnToRecipient, sendDialog, sendWorkspace,
} from "./app-send.js";
import { closeNetworkPrivacy, hasNetworkPrivacy, networkPrivacyPanel } from "./app-network-privacy.js";
import { presentPrivacyStatus } from "./network-privacy-popup.js";
import { keepPortfolioView, presentPortfolio } from "./app-portfolio.js";

import { closeHowZigsWorks, hasHowZigsWorks, howZigsWorksDialog } from "./app-how-zigs-works.js";
import { closeEnterpriseOverview, enterpriseOverviewDialog, hasEnterpriseOverview } from "./app-plans-view.js";
import { businessWorkspaceView, clearBusinessWorkspace } from "./app-business-workspace.js";
import { isBusinessTab, planFeatureView } from "./app-plan-navigation.js";
import { planState, plansFeatureEnabled } from "./app-plan-state.js";
import { scopeSupport } from "./app-support.js";
import { scopeGiftCards } from "./app-giftcards.js";
import { clearSharedWalletTools, isSharedWalletTab, keepRequestReviewScoped, sharedWalletToolsView } from "./app-shared-wallet-tools.js";
import { businessInvitationView } from "./app-business-invite.js";
import { clearIntegratedWorkspace, integratedFeatureDescriptor } from "./app-integrated-workspace.js";
import { disposeInactiveCardsPilot } from "./app-cards-preview.js";
import { recoveryFilesWorkspace } from "./app-recovery-files.js";
import { preserveDeviceLossScenario } from "./app-security-dashboard.js";
import { connectedSitesView, clearSiteAccess, preserveSiteRequestScroll,
  siteRequestNotice } from "./app-connected-sites.js";
import {
  balancePrivacyDialog, closeBalancePrivacyExample, hasBalancePrivacyExample,
  restoreBalancePrivacyPageScroll, syncBalancePrivacyExample,
} from "./app-balance-privacy.js";

// Each browser advances the steps it can do for its own seats. Steps that
// need a human decision (approving a spend) wait for a click.
const RETRY_MS = 3000;
// The text of the bad banner that each step showed. A later success of the same step hides it,
// unless the banner shows another text by then. ponytail: two steps that fail with the same text
// share the banner, so the success of one hides it until the next try of the other (3 s).
const failedWith = new Map();
export async function once(key, fn) {
  if (busy.has(key)) return; busy.add(key);
  let wait = 0;
  try {
    await fn();
    if (failedWith.has(key)) { clearBadBanner(failedWith.get(key)); failedWith.delete(key); }
  } catch (e) {
    wait = RETRY_MS;
    const feedback = errorPresentation(e);
    const text = feedback.title;
    log("✗ " + key + ": " + (feedback.diagnostic || "Operation failed."));
    const shown = showBanner("bad", text, feedback);
    if (shown) failedWith.set(key, shown);
  }
  finally { busy.delete(key); render(); setTimeout(react, wait); }
}

export function react() {
  try {
    settleRestore();
    if (!mainnetSetup() && !globalThis.zigsPrivateSession) syncRooms();
    reactNow();
  } catch (e) { log("✗ react: " + (e && e.message ? e.message : e)); }
}

const canReact = () => !!(Z && db && state.g && !state.g.unreadable && groupVersion());
const chainReady = () => state.wallet && state.wallet.birthday && myVerified() && !keysDiffer();

function reactNow() {
  if (!canReact() || signedHold()) return;
  if (fileRecoveryPaused(state.gid)) {
    if (!mainnetSetup()) return;
    learnNetwork();
    for (const i of localSeats()) verifySeatAddress(i, sec(state.gid, i));
    solReact();
    return;
  }
  learnNetwork();
  reactStops();
  reactConfirm();
  for (const i of localSeats()) reactSeat(i);
  if (mainnetSetup()) {
    if (canCreateWallet()) once("wallet", createWallet);
    solReact();
    return;
  }
  if (chainReady()) { ensureChain(); noteSessions(); publishTaddressKeys(); }
  // Group creator builds the shared wallet once all group keys agree.
  if (canCreateWallet()) once("wallet", createWallet);
  // Signing: the open payment, and in the background each other one that waits for this browser.
  const ss = curSession();
  if (ss && state.wallet) reactSession(ss);
  reactWatched();
  solReact();
}

// The open payment is watched too: closing its drawer reacts on nothing, and the approvals that
// come later must still reach this browser. The shared once() keys stop a second run.
function reactWatched() {
  if (!state.wallet) return;
  const want = toWatch(state.sessions);
  watchOnly(want.map((x) => x.id));
  for (const x of want) {
    const w = watched.get(x.id);
    if (w) reactSession(x, sessionParts(x.id, w.raw));
  }
}

let openLayer = "", tickTimer = null;
export let opener = "", lastTrigger = "", wantFocus = null;   // focus bookkeeping, see draw()
export function focusAfter(key, force, options) { wantFocus = key ? { key, force, ...options } : null; }

// Draws once per frame, however many changes arrive together. A hidden tab gets no frames, so a
// timer backs it up and the tab title still shows the approvals.
let drawPending = false, composing = false, holdUntil = 0;
// A redraw replaces the text box and ends an IME composition, so it waits until the end. It also
// replaces every button: one between a press and its click takes the click away (the first press
// of a page focuses the window, which redraws). So it waits for the click, at most 1 s.
function flush() {
  if (!drawPending || composing) return;
  const left = holdUntil - performance.now();
  if (left > 0) { setTimeout(flush, left); return; }
  drawPending = false; draw();
}
// A section pick can commit in this turn, before the next paint. Use the same
// pending flag, press hold and IME guard as every other redraw.
export function renderSection() {
  render();
  queueMicrotask(flush);
}

let receiveBase = null;
export function renderReceive() {
  const panel = document.querySelector("#panel-overview")?.closest("#app > .wallet-page");
  if (drawPending || composing || !panel || lockedVault || !walletShown()
    || !ui.receive || ui.tab !== "overview" || globalThis.zigsPrivateSession) return render();
  renderSection();
  receiveBase = { panel, gid: state.gid };
}

export function render() {
  receiveBase = null;
  if (drawPending) return;
  drawPending = true;
  requestAnimationFrame(flush);
  setTimeout(flush, 120);
}
const endHold = () => { holdUntil = 0; setTimeout(flush); };
document.addEventListener("pointerdown", () => { holdUntil = performance.now() + 1000; }, true);
// A touch fires its click in a later task than pointerup, so the hold ends 100 ms after it.
document.addEventListener("pointerup", () => {
  holdUntil = Math.min(holdUntil, performance.now() + 100);
  setTimeout(flush, 100);
}, true);
document.addEventListener("pointercancel", endHold, true);
document.addEventListener("click", endHold, true);

const FOCUSABLE = "button, a[href], input, select, textarea, summary";
// A rebuilt control is a new element. A key from its label (or an explicit data-key) lets focus
// find it again; equal labels get a number.
function keyControls(root) {
  const seen = new Map();
  for (const n of root.querySelectorAll(FOCUSABLE)) {
    if (n.dataset.key) continue;
    const base = n.tagName + ":" + controlLabel(n), count = seen.get(base) || 0;
    seen.set(base, count + 1);
    n.dataset.key = base + ":" + count;
  }
}

function controlLabel(n) {
  const text = n.textContent.trim().slice(0, 40);
  return n.id || n.getAttribute("aria-label") || n.name || text || n.type;
}
const controlByKey = (root, key) =>
  [...root.querySelectorAll("[data-key]")].find((n) => n.dataset.key === key);

function revealProposalTitle(title, panel) {
  let opened = false;
  for (let node = title.parentElement; node && node !== panel; node = node.parentElement) {
    if (node.localName === "details" && !node.open) {
      node.open = true;
      opened = true;
    }
  }
  return opened;
}

function scrollBelowWalletHeader(target, onlyIfOutside = false) {
  const header = document.querySelector(".wallet-context-header");
  if (onlyIfOutside) {
    const viewport = window.visualViewport;
    const { top, bottom } = target.getBoundingClientRect();
    const visibleTop = Math.max(viewport?.offsetTop ?? 0, header?.getBoundingClientRect().bottom ?? 0);
    const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    const dock = document.getElementById("tab-bar")?.getBoundingClientRect?.();
    const available = dock?.height ? Math.min(visibleBottom, dock.top) : visibleBottom;
    // Leave room for the outline as well as the control when the mobile dock returns.
    if (top >= visibleTop + 4 && bottom <= available - 4) return;
  }
  if (header) target.style.scrollMarginBlockStart = Math.max(80, header.offsetHeight + 24) + "px";
  target.scrollIntoView({ block: "start", behavior: "instant" });
}

const SOLANA_PROPOSAL_KEY = "solana-proposal-";
const SOLANA_UNAVAILABLE_ID = "solana-proposal-unavailable";
const solanaReviewViews = new WeakMap();

function solanaUnavailableNote(panel) {
  const existing = panel.querySelector("#" + SOLANA_UNAVAILABLE_ID);
  if (existing) return existing;
  const note = el("p", { class: "callout small", role: "status", id: SOLANA_UNAVAILABLE_ID },
    "This proposal is unavailable in this wallet’s Solana view.");
  const describedBy = (panel.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean);
  if (!describedBy.includes(SOLANA_UNAVAILABLE_ID)) {
    panel.setAttribute("aria-describedby", [...describedBy, SOLANA_UNAVAILABLE_ID].join(" "));
  }
  panel.prepend(note);
  return note;
}

// A missing exact proposal belongs only to consecutive views of the selected Solana wallet.
function preserveSolanaReview(previous, next) {
  if (lockedVault || !state.gid || ui.tab !== "solana") return;
  const panel = controlByKey(next, "panel-solana");
  if (!panel) return;
  const prior = solanaReviewViews.get(previous.querySelector("#panel-solana"));
  const scope = JSON.stringify([state.gid, netName(state.g), solanaReviewMode()]);
  const missing = !ui.solanaProposal && prior?.scope === scope && prior.missing
    && !controlByKey(panel, prior.missing) ? prior.missing : null;
  solanaReviewViews.set(panel, { scope, missing });
  if (missing) solanaUnavailableNote(panel);
}

function unavailableProposal(panel, key) {
  const review = solanaReviewViews.get(panel);
  if (review) review.missing = key;
  const note = solanaUnavailableNote(panel);
  panel.focus({ preventScroll: true });
  scrollBelowWalletHeader(note);
}

function focusSolanaProposal(view, target) {
  if (!target || lockedVault || target.gid !== state.gid || target.plain !== (solanaReviewMode() === "plain")) return false;
  const panel = controlByKey(view, "panel-solana");
  if (!panel) return false;
  const key = SOLANA_PROPOSAL_KEY + target.id;
  const title = controlByKey(panel, key);
  if (!title && target.awaitingEchoUntil) {
    // The relay acknowledged publication before the signed proposal reaches this view.
    if (Date.now() < target.awaitingEchoUntil) ui.solanaProposal = target;
    else showBanner("info", "Proposal saved. Its details have not loaded yet. Check Approvals or Activity before proposing again.");
    return false;
  }
  wantFocus = null;
  if (title) {
    // A proposal may have finished between opening it and rendering the list.
    revealProposalTitle(title, panel);
    title.focus({ preventScroll: true });
    scrollBelowWalletHeader(title);
  } else unavailableProposal(panel, key);
  return true;
}

function recordFocusEdge(target) {
  const key = target.dataset.key;
  const receipt = key?.startsWith("zec-received:") && target.closest("#panel-activity .activity-ledger");
  const publicExplorer = key?.startsWith("solana-explorer:")
    && target.closest('#panel-solana [data-sol="proposals"]');
  if (!receipt && !publicExplorer) return null;
  const box = target.getBoundingClientRect(), viewport = window.visualViewport;
  const header = document.querySelector(".wallet-context-header");
  const top = Math.max(viewport?.offsetTop ?? 0, header?.getBoundingClientRect().bottom ?? 0);
  const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
  // A sliver at the viewport edge doesn't show the focused record.
  const visible = Math.min(box.bottom, bottom) - Math.max(box.top, top);
  if (box.height > 0 && visible >= (publicExplorer ? box.height - 1 : Math.min(box.height, 24))) return "visible";
  return box.top < top ? "above" : "below";
}

function focusSnapshot(root) {
  const a = document.activeElement;
  if (!a || !root.contains(a) || !a.dataset.key) return null;
  const snap = { key: a.dataset.key, inLayer: !!a.closest(".dialog, .drawer") };
  if (snap.key.startsWith(SOLANA_PROPOSAL_KEY))
    snap.solanaScope = solanaReviewViews.get(a.closest("#panel-solana"))?.scope;
  if (recordFocusEdge(a) === "visible" && (snap.key.startsWith("solana-explorer:")
    || a.matches(":focus-visible"))) snap.recordInView = true;
  try {
    snap.sel = [a.selectionStart, a.selectionEnd, a.selectionDirection];
  } catch { /* not a text control */ }
  return snap;
}

// `wantFocus.force` wins over the old focus (a pick in the side list, the opener of a closed
// layer).
function takeFocus(snap) {
  const want = wantFocus; wantFocus = null;
  // An async handoff can require the initiating control and tab to still own focus.
  if (want?.from && (snap?.key !== want.from || want.tab !== ui.tab)) return snap;
  return want && (want.force || !snap) ? want : snap;
}
// A control of the open drawer that went away (a step that another device took) leaves the focus
// in the drawer. A dialog keeps it where the page put it: its first field would scroll the dialog
// and open a phone keyboard.
export function restoreFocus(root, snap, layer) {
  const { key, scroll, fallback, revealField, revealOpener, revealSection } = takeFocus(snap) || {};
  const solanaTitle = key?.startsWith(SOLANA_PROPOSAL_KEY);
  const solanaPanel = solanaTitle && controlByKey(root, "panel-solana");
  const sameSolanaView = snap?.solanaScope && solanaReviewViews.get(solanaPanel)?.scope === snap.solanaScope;
  const current = key && (!solanaTitle || sameSolanaView) && controlByKey(root, key);
  const n = current || (!layer && fallback && controlByKey(root, fallback));
  if (!n) {
    // A native disabled button can lose focus before the redraw snapshots the drawer.
    const zecApproval = state.gid && state.sid && layer?.matches(".drawer.approval-review")
      && key?.startsWith(`zec-payment-approve:${state.gid}:${state.sid}:`);
    if (zecApproval || inDrawer(snap, layer)) focusLayer(layer);
    else if (layer?.classList.contains("receive-unified") && key?.startsWith("receive-copy:")) {
      focusReceiveCopy(layer, key.split(":", 2)[1]);
    }
    else if (!layer && solanaPanel && sameSolanaView) unavailableProposal(solanaPanel, key);
    return;
  }
  // Keep the focused title reachable when another signer moves its record into Finished.
  const moved = !layer && solanaTitle
    && revealProposalTitle(n, n.closest("#panel-solana"));
  n.focus({ preventScroll: true });
  if (revealField && layer) showField(n);
  if (!layer && revealSection) n.closest(revealSection)?.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  else if (moved || scroll && !layer) scrollBelowWalletHeader(n.closest?.("[data-focus-scroll-anchor]") || n);
  else if (!layer && revealOpener) scrollBelowWalletHeader(n, true);
  if (!layer && !scroll && current && snap?.key === key && snap.recordInView) {
    const edge = recordFocusEdge(n);
    if (edge === "above" || edge === "below") n.scrollIntoView({
      block: edge === "above" || key.startsWith("solana-explorer:") ? "center" : "nearest",
      inline: "nearest", behavior: "instant",
    });
  }
  if (current && snap?.key === key) restoreSelection(n, snap.sel);
}

const inDrawer = (snap, layer) => !!snap?.inLayer && !!layer?.classList.contains("drawer");

function restoreSelection(n, sel) {
  if (!sel || sel[0] == null) return;
  try { n.setSelectionRange(...sel); } catch { /* not a text control */ }
}

// A layer can name its first field with data-first-focus; else the first input or button.
function focusLayer(layer) {
  layer.tabIndex = -1;
  const pick = layer.classList.contains("drawer") ? ".icon-btn" : "input, button.btn";
  (layer.querySelector("[data-first-focus]") || layer.querySelector(pick) || layer).focus();
}

// The page behind a dialog or the drawer cannot take focus or clicks while the layer is open. The
// footer is part of the page: on a phone its link would take Tab out of the loop of the layer.
export function setModal(view, on) {
  view.toggleAttribute("inert", on);
  for (const part of [".side", ".app-foot", ".wallet-context-header"]) {
    document.querySelector(part)?.toggleAttribute("inert", on);
  }
}

const appFoot = () => el("footer", { class: "app-foot" },
  el("a", { href: "https://zigs.app", target: "_blank", rel: "noopener" }, "About Zigs"));

// The page when no wallet is open: a direct chat, a contact on chain, or the wallet list.
export const mainView = () => (state.cid || state.contact != null ? chatsWorkspace()
  : ui.tab === "chats" ? chatsWorkspace() : lobby());

function pageView() {
  try {
    if (lockedVault) {
      clearSiteAccess();
      clearSharedWalletTools(); clearIntegratedWorkspace();
      planState.invoice = null;
      clearBusinessWorkspace(); planState.profile = null; planState.profileChecked = false; planState.snapshots = {}; planState.walletPlans = {};
      clearMessagingCostReview();
      clearMessagingPresentation();
      if (hasMessagingTutorial()) closeMessagingTutorial();
      return lockView();
    }
    if (!dbReady) return loadingView();
    if (globalThis.zigsPrivateSession) return state.gid ? groupView({showHeader:false}) : lobby();
    if (mainnetSetup()) return state.gid ? groupView() : lobby();
    if (ui.tab === "connected-sites") return connectedSitesView();
    if (plansFeatureEnabled() && ui.tab === "business-invitation") return businessInvitationView();
    if (isSharedWalletTab(ui.tab)) return sharedWalletToolsView();
    if (ui.tab === "recovery-files") return recoveryFilesWorkspace();
    if (ui.tab.startsWith("feature-")) {
      const feature = planFeatureView();
      if (feature) return feature;
    }
    if (plansFeatureEnabled() && isBusinessTab(ui.tab)) return businessWorkspaceView();
    if (state.cid || state.contact != null) return chatsWorkspace();
    if (ui.tab === "portfolio") return portfolioAnalyticsView();
    if (ui.tab === "earn") return earnView();
    if (ui.tab === "recipients") return recipientsView(returnToRecipient());
    if (ui.tab === "send" && !state.gid) return sendWorkspace();
    if (ui.tab === "swap") return swapWorkspace();
    if (ui.tab === "chats") return chatsWorkspace();
    if (ui.tab === "settings" && !walletShown()) return settingsWorkspace();
    if (ui.tab === "activity" && !state.gid) return activityWorkspace();
    if (ui.tab === "approvals" && !state.gid) return approvalsWorkspace();
    if (ui.tab === "recovery" && !state.gid) return recoveryWorkspace();
    return state.gid ? groupView({ showHeader: !walletShown() }) : mainView();
  } catch (e) {
    const detail = e && e.message ? e.message : String(e);
    globalThis.console?.error("unreadable page:", e);
    log("unreadable page: " + detail);
    const back = el("button", {
      class: "btn ghost sm", type: "button", onclick: () => openGroup(null),
    }, icon("back"), "Wallets");
    return el("div", { class: "page" }, back,
      el("div", { class: "card empty" }, el("h3", {}, "This wallet has data this app cannot read"),
        el("p", { class: "small" }, "A device of this wallet may run a newer version of Zigs. "
          + "Reload the page, or ask the other people who use this wallet."),
        el("p", { class: "small muted" }, "Error: " + detail)));
  }
}

// The global privacy status mounts independently and must not invalidate the wallet identity.
const walletHeaderText = (header) => Array.from(
  header.querySelectorAll(
    ".wallet-identity,.wallet-header-warnings,.wallet-meta,.wallet-home,[data-local-devices-warning]"),
  (part) => part.textContent).join("\n");

// A header is navigation context only. Direct chats keep their existing independent lifecycle.
function selectedWalletHeader(app, view) {
  if (lockedVault || !dbReady || view.classList.contains("guided-setup")) return null;
  const previous = app.querySelector(".wallet-context-header");
  const home = !state.gid && !state.cid && state.contact == null && ui.tab === "overview";
  const g = walletShown() ? state.g : !state.gid && !home
    ? state.groups.find((group) => group.id === previous?.dataset.walletContext) : null;
  if (!g || g.unreadable) return null;
  const next = walletHeader(g);
  if (previous?.dataset.walletContext === g.id && previous.dataset.walletOptions === next.dataset.walletOptions
    && walletHeaderText(previous) === walletHeaderText(next)
    && previous.querySelector(".wallet-leather-mark")?._walletIdentityKey
      === next.querySelector(".wallet-leather-mark")?._walletIdentityKey) return previous;
  return next;
}

function placeWalletHeader(app, header) {
  const previous = app.querySelector(".wallet-context-header");
  if (previous === header) return;
  previous?.remove();
  if (header) app.prepend(header);
}

// The tab names the drawn page. The lock, loading and home views have no panel: "Zigs".
const PANEL = '[data-key^="panel-"]';
const PAGE_NAMES = { overview: "Overview", send: "Send", approvals: "Approvals", activity: "History",
  recipients: "Address book", swap: "Swap", messages: "Messages", members: "Devices",
  recovery: "Security", settings: "Settings", solana: "Solana", "recovery-files": "Recovery",
  "connected-sites": "Connected sites", "manual-batch": "Manual batch payments", requests: "Payment requests",
  "business-invitation": "Business invitation", "feature-spend": "Spend",
  "feature-personal-cards": "Spend",
  "feature-spend-flexa": "Flexa", "feature-spend-giftcards": "Gift cards", "feature-plans": "Plans" };
export function pageTitle(view, pending) {
  const panel = view.matches(PANEL) ? view : view.querySelector(PANEL);
  const route = panel?.dataset.key.slice("panel-".length);
  const name = PAGE_NAMES[route] || integratedFeatureDescriptor(route)?.label
    || (isBusinessTab(route) ? integratedFeatureDescriptor("feature-" + route)?.label : null);
  return (pending ? "(" + pending + ") " : "") + (name ? name + " · Zigs" : "Zigs");
}

let onboardingStatus = null;
function updateOnboardingStatus(app, view, modal) {
  const node = view.matches("[data-onboarding-status]") ? view : view.querySelector("[data-onboarding-status]");
  const text = node?.dataset.onboardingStatus || "";
  const scope = node && !lockedVault ? state.gid : null;
  if (!onboardingStatus && !scope) return;
  if (!onboardingStatus) {
    const live = el("div", { id: "onboarding-announcement", class: "sr-only", role: "status", "aria-atomic": "true" });
    app.after(live);
    onboardingStatus = { live, scope: null, text: "" };
  }
  const old = onboardingStatus;
  if (!scope || scope !== old.scope) {
    old.live.textContent = "";
    Object.assign(old, { scope, text });
    return;
  }
  if (modal || text === old.text) return;
  old.text = text;
  old.live.textContent = text;
}

export function draw() {
  if (takeSetupIntro()) lastTrigger = "welcome-create";
  const shell = document.querySelector(".shell"), app = document.getElementById("app");
  // Only a direct Receive click may retain its inert backing page. Any other
  // render request, including a live update in the same turn, clears the hint.
  const backing = receiveBase;
  receiveBase = null;
  let keepUnderlay = backing && backing.gid === state.gid && ui.tab === "overview"
    && ui.receive && !lockedVault && walletShown() && !globalThis.zigsPrivateSession
    && backing.panel.parentElement === app && !app.querySelector(".scrim")
    && app.firstElementChild?.dataset.walletContext === state.gid;
  const snap = focusSnapshot(shell);
  scopeGiftCards(lockedVault);
  if (lockedVault || ui.tab !== "earn") closeEarnQuotes();
  scopeSupport(lockedVault);
  keepRequestReviewScoped();
  scopePaymentActions();
  markRead();
  const settleSide = renderSide();
  const pending = state.groups.reduce((n, g) => n + toApprove(g.id).length + solPending(g.id)
    + unreadIn(g.id), 0) + Object.keys(chats.list).reduce((n, cid) => n + unreadIn(cid), 0);
  const form = saveFormState(app);
  if (lockedVault) {
    ui.approvalHandoff = null;
    ui.activityReceipt = null;
    discardRestore(); closeSetupQr(); closeNetworkPrivacy(); closeHowZigsWorks(); closeEnterpriseOverview();
  }
  let view = keepUnderlay ? backing.panel : pageView();
  const top = lockedVault ? [] : layers();
  if (keepUnderlay && !top[1]?.matches(".receive-unified")) {
    keepUnderlay = false;
    view = pageView();
  }
  disposeInactiveCardsPilot(view);
  if (top[1]?.dataset?.paymentView === "record" && app.querySelector('.drawer[data-payment-view="approve"]')) {
    form.scroll = 0;
  }
  const siteNotice = siteRequestNotice();
  if (siteNotice && !keepUnderlay) view.prepend(siteNotice);
  document.title = pageTitle(view, pending);
  const header = selectedWalletHeader(app, view);
  const showWalletOpening = () => {
    const overview = app.querySelector("#panel-overview");
    presentWalletOpening(document, {
      wallet: state.gid, panel: ui.tab, overview,
      mark: overview && header?.querySelector(".wallet-leather-mark"),
      blocked: !!lockedVault || !!top.length || view.classList.contains("guided-setup"),
    });
  };
  const keepOverview = !globalThis.zigsPrivateSession && !top.length && keepPortfolioView(view);
  if (keepOverview || typingMessage(app, [view, ...top])) {
    placeWalletHeader(app, header);
    globalThis.zigsGlass?.flush();
    settleSide();
    presentWalletMarble(document);
    showWalletOpening();
    return;
  }
  if (keepUnderlay) setModal(view, true);
  const sameLossScenario = preserveDeviceLossScenario(app, view);
  preserveSolanaReview(app, view);
  const restoreReceiveScroll = preserveReceiveScroll(app, top[1]);
  const restoreSiteScroll = !top.length && preserveSiteRequestScroll(app, view);
  const setupLayer = top[1]?.matches(".intent-guided-plan") ? top[1] : null;
  const previousSetup = setupLayer && app.querySelector(":scope > .intent-guided-plan");
  const sameSetupStep = previousSetup && previousSetup.dataset.setupStep === setupLayer.dataset.setupStep;
  const setupSheetScroll = sameSetupStep ? previousSetup.scrollTop : 0;
  const setupStepScroll = sameSetupStep ? previousSetup.querySelector(".guide-step")?.scrollTop ?? 0 : 0;
  const guideReader = top[1]?.matches(".home-how-dialog") ? top[1].querySelector(".home-how-content") : null;
  const guideScroll = guideReader?.isConnected ? guideReader.scrollTop : null;
  const privacyReader = top[1]?.matches("[data-balance-privacy-dialog]") ? top[1] : null;
  const privacyScroll = privacyReader?.isConnected ? privacyReader.scrollTop : null;
  const revealLessonFocus = preserveContextLessons(app, view, top[1]);
  // Swap keeps its input nodes across wallet-status redraws (and phone keyboards).
  const previousView = app.firstElementChild?.classList.contains("wallet-context-header")
    ? app.firstElementChild.nextElementSibling : app.firstElementChild;
  if (view !== previousView || top.length || app.querySelector(".scrim")) {
    if (keepUnderlay) {
      placeWalletHeader(app, header);
      view.after(...top);
    } else if (header && header === app.firstElementChild) {
      // Keep the existing header connected, including open native popovers.
      while (header.nextSibling) header.nextSibling.remove();
      app.append(view, ...top, appFoot());
    } else app.replaceChildren(...(header ? [header] : []), view, ...top, appFoot());
  } else placeWalletHeader(app, header);
  // Commit the shared React presentation before measuring, restoring fields, or moving focus.
  globalThis.zigsGlass?.flush();
  settleSide();
  presentPrivacyStatus(document);
  announceApprovalProgress(document);
  updateOnboardingStatus(app, view, top.length > 0);
  keyControls(shell);
  setModal(view, top.length > 0);
  presentWalletMarble(document);
  const entered = trackLayer(top);
  if (entered) top[0]?.classList.add("layer-scrim-enter");
  clearTimeout(tickTimer);
  const ss = curSession();
  if (ss && ss.status === "proving") tickTimer = setTimeout(render, 1000);
  restoreFormState(app, form);
  syncContextLessons(app, top[1]);
  syncBalancePrivacyExample(top[1]);
  restoreReceiveScroll?.();
  if (restoreSiteScroll) restoreSiteScroll();
  if (sameSetupStep) {
    setupLayer.scrollTop = setupSheetScroll;
    const step = setupLayer.querySelector(".guide-step");
    if (step) step.scrollTop = setupStepScroll;
  }
  // Reattaching the cached reader resets native scroll even though its contents are unchanged.
  if (guideScroll !== null) guideReader.scrollTop = guideScroll;
  if (privacyScroll !== null) privacyReader.scrollTop = privacyScroll;
  const solanaProposal = ui.solanaProposal;
  ui.solanaProposal = null;
  if (entered) focusLayer(top[1]);
  else if (top.length || !focusSolanaProposal(view, solanaProposal)) {
    const focus = !sameLossScenario && snap?.key.startsWith("security-loss-") ? null : snap;
    restoreFocus(shell, focus, top[1]);
  }
  revealLessonFocus?.();
  presentMotion({ view, layer: top[1], identity: { wallet: state.gid, panel: ui.tab,
    session: state.sid, chat: state.cid, contact: state.contact,
    surface: view.id || view.className } });
  presentWalletReveal(document);
  presentPortfolio(document);
  showWalletOpening();
  restoreBalancePrivacyPageScroll(top[1]);
}

// Rebuilding a focused text box closes a phone's keyboard. While a message box or a field of the
// request form has focus, only the message logs update; the whole page redraws when it loses focus.
// A field of the request form counts only while its form is open: after a send, the form must go.
const typingIn = (box) => !!box && (box.id.startsWith("chat-text-") || box.id === "fund-amt"
  || (!!ui.request && /^req-(amt|memo)-/.test(box.id)));
export function typingMessage(app, parts) {
  const box = document.activeElement;
  if (lockedVault || !typingIn(box) || !app.contains(box) || !accountViewIsCurrent(box)
    || parts.some((p) => p?.matches?.(".dialog, .drawer"))) return false;
  const logs = saveLogs(app);
  for (const old of app.querySelectorAll(".chat-log")) {
    const fresh = parts.map((p) => p && p.querySelector("#" + old.id)).find(Boolean);
    if (!fresh) continue;
    old.replaceWith(fresh);
    fresh.scrollTop = logs[fresh.id] ?? fresh.scrollHeight;
  }
  if (!box.dataset.redraw) {
    box.dataset.redraw = "1";
    box.addEventListener("focusout", () => render(), { once: true });
  }
  return true;
}

// Drafts and scroll positions stay in this tab across conversation navigation. Limit both
// caches; never put message text in local storage or a shared wallet record.
const messageDrafts = new Map(), messageScroll = new Map();
const MAX_MESSAGE_VIEWS = 100, MAX_DRAFT_CHARS = 200000;
let draftAccount = null, accountPresentationId = 0;
const rememberView = (cache, id, value) => {
  cache.delete(id); cache.set(id, value);
  while (cache.size > MAX_MESSAGE_VIEWS) cache.delete(cache.keys().next().value);
};

// A public, opaque DOM scope identifies this live account's lifetime. An old account's DOM
// must not be captured under its replacement, even if both have contact index 1.
export function messagingAccountScope() {
  if (draftAccount !== acct) {
    draftAccount = acct; accountPresentationId++;
    for (const id of messageDrafts.keys()) if (id.startsWith("chat-text-oc-")) messageDrafts.delete(id);
    for (const id of messageScroll.keys()) if (id.startsWith("log-oc-")) messageScroll.delete(id);
  }
  return "account-view-" + accountPresentationId;
}

export function clearMessagingPresentation() {
  messageDrafts.clear(); messageScroll.clear();
  accountPresentationId++;
}

export function clearMessageDraft(id, text, scope = null) {
  if (scope && scope !== messagingAccountScope()) return;
  const kept = messageDrafts.get(id);
  if (typeof kept === "string" && kept.trim() === text.trim()) messageDrafts.delete(id);
}

const accountViewIsCurrent = (node) => !/^(chat-text-oc-|log-oc-)/.test(node.id)
  || node.getAttribute?.("data-account-scope") === messagingAccountScope();

// A wallet request can detour to address checks. Only its current form instance
// can recover these fields. The destination always comes from receivingWallet.
const walletRequestField = id => /^req-(amt|memo|mode|as)-wallet-/.test(id);
const currentRequestField = id => ui.request && id.endsWith("-" + ui.request + "-" + ui.requestInstance);

function rememberDraft(node) {
  messageDrafts.delete(node.id);
  if (!node.value) return;
  rememberView(messageDrafts, node.id, node.value);
  let chars = [...messageDrafts.values()].reduce((n, value) => n + value.length, 0);
  while (chars > MAX_DRAFT_CHARS && messageDrafts.size) {
    const id = messageDrafts.keys().next().value;
    chars -= messageDrafts.get(id).length; messageDrafts.delete(id);
  }
}

// Keep what the viewer is typing, open <details>, and the drawer scroll across live updates. A
// disclosure of a secret link counts by its link, never by its summary, so a redraw never opens
// the secret of another card.
const openKey = (summary) => (summary.parentElement.dataset.disclosureKey
  ? "view:" + summary.parentElement.dataset.disclosureKey : summary.parentElement.dataset.link
    ? "link:" + summary.parentElement.dataset.link : summary.textContent);
export function saveFormState(app) {
  messagingAccountScope();
  if (lockedVault) clearMessagingPresentation();
  for (const id of messageDrafts.keys()) {
    if (walletRequestField(id) && !currentRequestField(id)) messageDrafts.delete(id);
  }
  const values = {};
  for (const i of app.querySelectorAll("input[id], select[id], textarea[id]")) {
    // Business editors retain values in their scoped form model. Restoring old DOM values
    // here would overwrite a CSV import or another member's newly loaded permissions.
    if (i.closest?.(".business-workspace")) continue;
    // Receive owns the amount by wallet, asset, privacy side and destination.
    if (i.id.startsWith("receive-req-")) continue;
    if (i.type === "file" || !accountViewIsCurrent(i)) continue;
    if (walletRequestField(i.id) && !currentRequestField(i.id)) continue;
    if (i.id.startsWith("chat-text-") || walletRequestField(i.id)) {
      if (lockedVault) continue;
      rememberDraft(i);
    }
    values[i.id] = i.value;
  }
  const open = new Set([...app.querySelectorAll("details[open] > summary")]
    .filter(summary => !Object.hasOwn(summary.parentElement.dataset, "deviceLossScenario")).map(openKey));
  const scroll = app.querySelector(".drawer-body")?.scrollTop || 0;
  return { values, open, logs: saveLogs(app), scroll, accountScope: messagingAccountScope() };
}

// A message log that was at its end stays at its end; otherwise it keeps its place.
function saveLogs(app) {
  const logs = {};
  for (const l of app.querySelectorAll(".chat-log")) {
    if (lockedVault || !accountViewIsCurrent(l)) continue;
    logs[l.id] = l.scrollHeight - l.scrollTop - l.clientHeight < 24 ? null : l.scrollTop;
    rememberView(messageScroll, l.id, logs[l.id]);
  }
  return logs;
}

export function restoreFormState(app, form) {
  const oldValues = { ...form.values };
  if (form.accountScope && form.accountScope !== messagingAccountScope()) {
    for (const id of Object.keys(oldValues)) if (id.startsWith("chat-text-oc-")) delete oldValues[id];
  }
  const values = { ...Object.fromEntries(messageDrafts), ...oldValues };
  for (const [id, v] of Object.entries(values)) {
    const i = document.getElementById(id);
    if (!i || !accountViewIsCurrent(i)) continue;
    i.value = v;
    i.dispatchEvent(new Event("input", { bubbles: true }));
  }
  for (const x of app.querySelectorAll("details > summary")) {
    if (form.open.has(openKey(x))) x.parentElement.open = true;
  }
  restoreScroll(app, form);
}

function restoreScroll(app, form) {
  const body = app.querySelector(".drawer-body");
  if (body) body.scrollTop = form.scroll;
  for (const l of app.querySelectorAll(".chat-log")) {
    if (!accountViewIsCurrent(l)) continue;
    const sameAccount = !l.id.startsWith("log-oc-") || !form.accountScope
      || form.accountScope === messagingAccountScope();
    const at = sameAccount && Object.hasOwn(form.logs, l.id) ? form.logs[l.id] : messageScroll.get(l.id);
    l.scrollTop = at ?? l.scrollHeight;
  }
}

// Remembers which control opened a layer, and asks for it back when the layer closes. Returns true
// when a new layer just opened.
function trackLayer(top) {
  const layer = top[1];
  const key = layer ? layer.getAttribute("aria-labelledby") || layer.getAttribute("aria-label") : "";
  const handoff = ui.tab === "approvals" && ui.approvalHandoff?.gid === state.gid
    ? ui.approvalHandoff : null;
  const handoffKey = handoff && "pay-" + handoff.id;
  const receipt = ui.tab === "activity" && ui.activityReceipt?.gid === state.gid ? ui.activityReceipt : null;
  const receiptKey = receipt && "pay-" + receipt.id;
  if (key && !openLayer) {
    opener = lastTrigger;
    lastTrigger = "";
  }
  // The Send dialog can transition directly into the proposal drawer.
  if (key && handoff && state.sid === handoff.id && layer.classList.contains("drawer")) opener = handoffKey;
  if (key && receipt && state.sid === receipt.id && layer.classList.contains("drawer")) opener = receiptKey;
  if (!key && openLayer && opener) {
    if (!wantFocus?.force) wantFocus = { key: opener, force: true, revealOpener: openLayer === "restore-title",
      ...(opener === "resume-receive" ? { fallback: "panel-solana", scroll: true } : {}),
      ...(opener === handoffKey ? { fallback: "approval-handoff", scroll: true } : {}),
      ...(opener === receiptKey ? { fallback: "panel-activity", scroll: true } : {}) };
    opener = "";
  }
  const entered = !!key && key !== openLayer;
  openLayer = key;
  return entered;
}

// The control that opened a layer gets focus back when the layer closes.
document.addEventListener("click", (ev) => {
  const n = ev.target.closest && ev.target.closest(FOCUSABLE);
  if (!n?.dataset.key || n.closest(".dialog, .drawer")) return;
  // A hidden file input's scripted click must keep the visible chooser button as the opener.
  if (n.type === "file" && n.hidden) return;
  lastTrigger = n.dataset.key;
}, true);

export function layers() {
  try {
    const qr = setupQrDialog();
    if (qr) return [scrim(closeSetupQr), qr];
    return ui.newChat ? [scrim(() => {
      if (!busy.has("new-chat")) ui.newChat = false;
    }), newChatDialog()] : buildLayers();
  }
  catch (e) { log("unreadable layer: " + (e && e.message ? e.message : e)); return []; }
}

// Pointer and keyboard dismissal use the callback of the layer that actually rendered.
const layerDismiss = new WeakMap();
const scrim = (close) => {
  const dismiss = () => { close(); render(); };
  const node = el("div", { class: "scrim", onclick: (ev) => {
    // A double click on a button that moved can land on the scrim.
    if (ev.detail <= 1) dismiss();
  } });
  layerDismiss.set(node, dismiss);
  return node;
};

// The dialogs, in the order that they take the screen: [is shown, close, build]. `open` is true in
// an open wallet that has its wallet document. A restore starts in the wallet list.
const DIALOGS = [
  [hasMessagingCostReview, closeMessagingCostReview, messagingCostReviewDialog],
  [hasMessagingTutorial, closeMessagingTutorial, messagingTutorialDialog],
  [() => ui.restore, closeBackup, () => restoreDialog()],
  [(open) => ui.backup && (open || ui.backup.personal), closeBackup, () => backupDialog()],
  [(open) => ui.send && !ui.sendPage && open, dismissSendDialog, () => sendDialog()],
  [(open) => ui.receive && open, closeReceive, () => receiveDialog()],
  [() => ui.create && !state.gid, endCreate, () => createDialog()],
  [() => ui.contactAdd && !!personal, () => ui.contactAdd = false, () => contactDialog()],
  [(open) => ui.move && open, endCreate, () => createDialog(state.g)],
  [(open) => hasMove() && open, closeMove, () => moveDialog()],
  [hasNetworkPrivacy, closeNetworkPrivacy, networkPrivacyPanel],
  [hasBalancePrivacyExample, closeBalancePrivacyExample, balancePrivacyDialog],
  [hasHowZigsWorks, closeHowZigsWorks, howZigsWorksDialog],
  [hasEnterpriseOverview, closeEnterpriseOverview, enterpriseOverviewDialog],
];

function buildLayers() {
  const handoff = pendingZecApprovalHandoff();
  const ss = state.gid && state.wallet ? curSession() : null;
  if (ss) return [scrim(closeSession), sessionLayer(ss)];
  if (handoff) return [scrim(closeSession), handoff];
  const open = state.gid && state.wallet;
  const dialog = DIALOGS.find(([shown]) => shown(open));
  return dialog ? [scrim(dialog[1]), dialog[2]()] : [];
}

document.addEventListener("visibilitychange", render);
window.addEventListener("focus", render);

/** The status line at the top of the page shows while the browser is offline. */
export function showOffline() {
  const offline = !globalThis.zigsFileSetup && globalThis.navigator?.onLine === false;
  showConnectionNotice(offline);
  const row = document.getElementById("side-net-status");
  if (row) {
    row.dataset.status = offline ? "warn" : "ok";
    row.title = offline ? "Offline — waiting for connection" : "Browser online";
  }
}
window.addEventListener("online", showOffline);
window.addEventListener("offline", showOffline);

// A phone keyboard covers the lower part of the window. A dialog and the drawer end above it
// (app.css reads the two values). A pinch zoom also shrinks the visual viewport, so only a scale
// near 1 counts as a keyboard.
const keyboardOf = (visual, height) => Math.abs(visual.scale - 1) < 0.01
  ? { inset: Math.max(0, height - visual.height - visual.offsetTop), visible: visual.height + "px" }
  : { inset: 0, visible: "100dvh" };
// Scrolls the focused field of a layer into view, and the note under it.
function showField(field) {
  field.scrollIntoView?.({ block: "nearest" });
  const note = field.getAttribute?.("aria-describedby")?.split(" ").at(-1);
  document.getElementById(note)?.scrollIntoView?.({ block: "nearest" });
  clearLayerFocus(field);
}
// Browser focus scrolling does not consistently account for a wrapped sticky heading.
// Measure the actual chrome instead of assuming its height from a fixed scroll margin.
function clearLayerFocus(field) {
  const sheet = field?.closest?.(".dialog, .drawer");
  if (!sheet) return;
  const bounds = sheet.getBoundingClientRect(), box = field.getBoundingClientRect();
  const sticky = (selector) => {
    const node = sheet.querySelector(selector);
    return node && window.getComputedStyle(node).position === "sticky"
      ? node.getBoundingClientRect() : null;
  };
  const top = Math.max(bounds.top, sticky(".card-head")?.bottom ?? bounds.top) + 8;
  const bottom = Math.min(bounds.bottom, sticky(".dialog-actions")?.top ?? bounds.bottom) - 8;
  const label = field.closest("label")?.getBoundingClientRect();
  const start = label && box.bottom - label.top <= bottom - top ? label.top : box.top;
  if (start < top) sheet.scrollTop += start - top;
  else if (box.bottom > bottom) sheet.scrollTop += box.bottom - bottom;
}
// Native textarea focus can reveal only the caret. Keep the message and its actions in view
// when they fit, or the field itself when a phone keyboard leaves less room.
function showComposer(field) {
  const composer = field?.closest?.(".messages-workspace .composer");
  if (!composer) return;
  if (composer.matches(".req-form")) {
    const box = field.getBoundingClientRect(), frame = composer.getBoundingClientRect();
    const dock = document.querySelector(".tab-bar")?.getBoundingClientRect();
    const bottom = dock?.height ? dock.top : window.innerHeight;
    if (box.top < Math.max(0, frame.top) || box.bottom > Math.min(bottom, frame.bottom)) {
      field.scrollIntoView({ block: "center", behavior: "instant" });
    }
    return;
  }
  const visual = window.visualViewport;
  const height = visual?.height ?? window.innerHeight, top = visual?.offsetTop ?? 0;
  const target = composer.getBoundingClientRect().height + 32 <= height ? composer : field;
  const box = target.getBoundingClientRect();
  if (box.top < top + 16 || box.bottom > top + height - 16)
    target.scrollIntoView?.({ block: "nearest" });
}
document.addEventListener("focusin", (ev) => {
  if (!ev.target.matches?.("input,textarea,select,.req-form button")) return;
  requestAnimationFrame(() => {
    if (document.activeElement !== ev.target) return;
    clearLayerFocus(ev.target);
    showComposer(ev.target);
  });
});
// The focused field scrolls into view only when the keyboard opens, so that a scroll of the person
// is not undone.
let lastInset = 0;
export function fitKeyboard() {
  const visual = window.visualViewport;
  if (!visual || !Number.isFinite(visual.height)) return;
  const { inset, visible } = keyboardOf(visual, window.innerHeight);
  const opened = inset > lastInset;
  lastInset = inset;
  const root = document.documentElement.style;
  root.setProperty("--keyboard-inset", inset + "px");
  root.setProperty("--visual-height", visible);
  const field = document.activeElement;
  if (opened && field?.closest?.(".dialog, .drawer")) showField(field);
  else if (opened) showComposer(field);
}
window.visualViewport?.addEventListener("resize", fitKeyboard);
window.visualViewport?.addEventListener("scroll", fitKeyboard);
fitKeyboard();
const endCompose = () => {
  if (!composing) return;
  composing = false; drawPending = false; render();
};
document.addEventListener("compositionstart", () => { composing = true; });
document.addEventListener("compositionend", endCompose);
document.addEventListener("focusout", endCompose);
const STOPS = FOCUSABLE + ", [tabindex]";
// A control in a closed <details> has client rects in Chrome, so checkVisibility decides.
const shown = (n) => n.getClientRects().length > 0 && (n.checkVisibility?.() ?? true);
const isStop = (n) => !n.disabled && !n.closest?.("[inert]") && n.tabIndex >= 0 && shown(n);
function tabStops(root) {
  const stops = [...root.querySelectorAll(STOPS)].filter(isStop);
  // Native Tab visits one radio per named form group; arrows keep their native behavior.
  return stops.filter((node) => {
    if (node.type !== "radio" || !node.name) return true;
    const group = stops.filter((other) => other.type === "radio"
      && other.name === node.name && other.form === node.form);
    return node === (group.find((other) => other.checked) || group[0]);
  });
}
// The stops of the layer, then the Close button of an open banner, which shows above the layer.
function loopStops(layer) {
  const banner = document.getElementById("banner");
  return [...tabStops(layer), ...(banner ? tabStops(banner) : [])];
}
// The stops of the layer before the focus, when the focus is on no stop. A focus outside the
// layer, or on the layer itself, has none before it.
function stopsBefore(layer) {
  const all = [...layer.querySelectorAll(STOPS)], at = all.indexOf(document.activeElement);
  return at < 0 ? 0 : tabStops(layer).filter((node) => all.indexOf(node) < at).length;
}
// Advance each Tab in DOM order, wrapping at an edge. A focus that is no stop (`at` -1)
// advances from its position in the layer. `back` is Shift+Tab.
function loopTarget(layer, stops, at, back) {
  const last = stops.length - 1;
  if (at >= 0) return stops[(at + (back ? -1 : 1) + stops.length) % stops.length];
  const before = stopsBefore(layer);
  if (back) return stops[before > 0 ? before - 1 : last];
  return stops[before <= last ? before : 0];
}
// Focus is on an option only while a select draws its own open list. The browser then owns
// Tab and Escape: both close that list first.
const inOpenSelectList = (ev) => ev.target?.localName === "option";
/** Tab goes round in the open dialog or drawer: from its last control to its first, and Shift+Tab
 * from its first to its last. From a control of the layer that is no stop, Tab goes to the next
 * stop and Shift+Tab to the stop before. Focus on the layer itself or outside it goes in. */
export function layerTab(ev) {
  const layer = document.querySelector(".dialog, .drawer");
  if (ev.key !== "Tab" || !layer || inOpenSelectList(ev)) return;
  const stops = loopStops(layer), at = stops.indexOf(document.activeElement);
  if (!stops.length) {
    ev.preventDefault();
    layer.tabIndex = -1;
    layer.focus();
    return;
  }
  // WebKit can skip buttons in its native Tab mode. Own each step so an intermediate input
  // cannot send focus out of the dialog before the edge of our visible-control list.
  ev.preventDefault();
  loopTarget(layer, stops, at, ev.shiftKey).focus();
}
document.addEventListener("keydown", layerTab);
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape" || ev.defaultPrevented || ev.isComposing || ev.repeat
    || inOpenSelectList(ev) || document.querySelector("dialog[open], :popover-open")) return;
  const dismiss = layerDismiss.get(document.querySelector("#app > .scrim"));
  if (!dismiss) return;
  ev.preventDefault();
  dismiss();
});
