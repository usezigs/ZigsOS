// Shared state objects (state, ui, raw, inbox, ready, busy), the log and the banner.
import { errorPresentation } from "./error-feedback.js";
import { bindNoticeSwipe } from "./notice-gesture.js";

// Payment proposals of every wallet where this browser holds a seat, for the approval counts.
export const inbox = {}, inboxSubs = new Map();
export const ready = {}, readySubs = new Map();
export const state = {
  groups: [], gid: null, cid: null, contact: null, g: null, seats: {}, seatsLoaded: false,
  seatsSettled: false, seatReadIssue: null, sessionsLoaded: false, sessionsFailed: false,
  dkg1: {}, dkg2: {}, confirm: {}, abort: {}, done: {}, verify: {}, wallet: null, sessions: [],
  sid: null, commits: {}, commitsLoaded: false, shares: {}, ignored: 0, pending: false, log: [],
};
// What the store holds, before signed writes are checked (in app-filter.js). `state` holds
// what the page may use.
export const emptyRaw = () => ({
  seats: {}, dkg1: {}, dkg2: {}, confirm: {}, abort: {}, done: {}, verify: {}, wallet: null,
  sessions: {}, commits: {}, shares: {},
});
export const raw = emptyRaw(), rawInbox = {}, rawReady = {};
export const busy = new Set();
export let banner = null;

let bannerTimer = null;
let bannerRemaining = 0, bannerStarted = 0;
const bannerNode = () => document.getElementById("banner");
const connectionNode = () => document.getElementById("offline");
const byId = (id) => document.getElementById(id);

function pauseBanner() {
  if (bannerTimer === null) return;
  clearTimeout(bannerTimer);
  bannerTimer = null;
  bannerRemaining = Math.max(0, bannerRemaining - (performance.now() - bannerStarted));
}
function resumeBanner() {
  const b = bannerNode();
  if (!bannerRemaining || bannerTimer !== null || document.hidden || b.hidden
    || b.matches?.(":hover,:focus-within")) return;
  const shown = banner;
  bannerStarted = performance.now();
  const timer = setTimeout(() => {
    if (bannerTimer === timer) hideBanner(shown);
  }, bannerRemaining);
  bannerTimer = timer;
}

export function showConnectionNotice(show) {
  const box = connectionNode();
  const status = byId("connection-status");
  if (!box || !status || box.hidden === !show) return;
  box.hidden = !show;
  status.textContent = show
    ? "Can’t reach Zigs. Balances and payment status may be out of date." : "";
  const retry = byId("connection-retry");
  if (retry) retry.textContent = globalThis.navigator?.onLine === false ? "Try again" : "Reload page";
}

export function showBanner(kind, text, feedback = null) {
  if (kind === "bad" && text === "The local connection could not be reached.") {
    showConnectionNotice(true);
    return;
  }
  descriptionSwipe?.set(null);
  banner = { kind, text };
  const b = bannerNode();
  const details = byId("banner-details"), recovery = byId("banner-recovery");
  b.setAttribute("role", kind === "bad" ? "alert" : "status");
  b.hidden = false; b.className = kind;
  byId("banner-text").textContent = text;
  if (details && recovery) {
    details.open = false;
    details.hidden = !feedback?.detail;
    byId("banner-detail").textContent = feedback?.detail ?? "";
    byId("banner-copy").textContent = "Copy details";
    byId("banner-copy").disabled = false;
    const fallback = "No automatic retry is available. Check the current state " +
      "before repeating the action.";
    recovery.textContent = feedback ? feedback.recovery ?? fallback : "";
    recovery.hidden = !recovery.textContent;
  }
  pauseBanner();
  bannerRemaining = kind === "ok" ? 4000 : kind === "info" ? 6000 : 0;
  resumeBanner();
  return banner;
}
export function showDescriptionSaved() {
  const shown = showBanner("ok", "Description saved.");
  descriptionSwipe?.set(shown);
}
export function showError(error) {
  const feedback = errorPresentation(error);
  showBanner("bad", feedback.title, feedback);
  // Only fixed classification facts are logged. Raw RPC payloads, URLs and exception text
  // are not copied into diagnostics by this helper.
  if (feedback.diagnostic) log(feedback.diagnostic);
}
// A more durable on-page status can take over from its own transient banner.
export function hideBanner(shown) {
  if (banner !== shown) return;
  pauseBanner(); bannerRemaining = 0;
  bannerNode().hidden = true;
  descriptionSwipe?.cancel();
}
// Hides a bad banner, optionally only when its message or current instance matches.
export function clearBadBanner(shown) {
  if (banner && banner.kind === "bad" && (shown === undefined || banner === shown
    || banner.text === shown)) {
    banner = null;
    bannerNode().hidden = true;
  }
}
export function log(msg) { state.log.unshift(new Date().toLocaleTimeString() + "  " + msg); state.log.length = Math.min(state.log.length, 60); }
// View state that only this browser cares about.
export const ui = {
  forget: false, tab: "overview", send: false, pay: null, payKey: 0, listError: "", after: null,
  approvalHandoff: null, activityReceipt: null,
  creationPending: null,
  create: false, receive: false, move: false, net: globalThis.zigsTorWallet?.network || "mainnet", notify: false,
  createStep: 0, createDraft: null, marginAck: false,
  walletPlanKind: "individual", addPro: false,
  newChat: false, leave: false, backup: null, restore: null, menu: false,
  localDevicesReview: null, localDevicesError: "",
  request: null, note: "", priority: false, sendFor: null, contactAdd: false,
  joinBad: "", joinOpen: false, join: {},
  personal: { net: "testnet", fund: "0.003", drop: false },
};
// A create dialog opens at its first step, with no values kept from an earlier one. A network
// for this entry point is reset when the dialog closes.
export function resetCreate() {
  ui.siteWalletOrigin = null; ui.intentEntry = null; ui.peopleChosen = false;
  ui.createStep = 0; ui.createDraft = globalThis.zigsFileSetup ? { n: 2, t: 2 } : null; ui.marginAck = false; ui.sol = undefined;
  ui.createError = null; ui.net = globalThis.zigsTorWallet?.network || "mainnet";
  ui.walletPlanKind = "individual"; ui.addPro = false; ui.planTypeChosen = false; ui.planCheckout = false;
}
export const openCreate = () => { resetCreate(); ui.intentEntry = "ownership"; ui.create = true; };
// The network choice of the account card does not outlive the card.
export function resetPersonalPick() {
  Object.assign(ui.personal, { net: "testnet" });
}
try { ui.notify = localStorage.getItem("zf-notify") === "1"; } catch { /* no storage */ }
const descriptionSwipe = bindNoticeSwipe(byId("banner-text"), hideBanner);
byId("banner-close").addEventListener("click", () => hideBanner(banner));
for (const event of ["pointerenter", "focusin"]) bannerNode().addEventListener(event, pauseBanner);
for (const event of ["pointerleave", "focusout"]) {
  bannerNode().addEventListener(event, () => queueMicrotask(resumeBanner));
}
document.addEventListener("visibilitychange", () => document.hidden ? pauseBanner() : resumeBanner());
byId("connection-close")?.addEventListener?.("click", () => showConnectionNotice(false));
byId("connection-retry")?.addEventListener?.("click", () => {
  if (navigator.onLine === false) {
    byId("connection-status").textContent = "Still offline. Reconnect and check payment status before trying another payment.";
    return;
  }
  byId("connection-status").textContent = "Reloading Zigs…";
  location.reload();
});
byId("banner-copy")?.addEventListener?.("click", async ({ currentTarget: button }) => {
  const shown = banner;
  button.disabled = true;
  button.textContent = "Copying…";
  let label = "Could not copy";
  try {
    await navigator.clipboard.writeText(byId("banner-detail").textContent);
    label = "Copied";
  } catch { /* Keep the details available for manual selection. */ }
  if (shown !== banner) return;
  button.textContent = label;
  button.disabled = false;
});
