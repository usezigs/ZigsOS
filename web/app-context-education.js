import { el } from "./app-dom.js";
import { createLesson } from "./how-zigs-works-lessons.js";

const OFFERED_KEY = "zf-context-lessons-v1";
const selector = "details[data-context-lesson]";
const presenters = new Map();
let offered, offerObserver;
const observedOffers = new Set();

function centerVisible(node) {
  const bounds = node.getBoundingClientRect();
  return node.contains(node.ownerDocument.elementFromPoint(
    bounds.left + bounds.width / 2, bounds.top + bounds.height / 2));
}

function revealFocusedControl(node) {
  if (!centerVisible(node)) node.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
}

// Opening practice can leave its first action under the phone dock. Reveal
// both ends once when they fit, without moving focus or pinning later scroll.
function revealPracticeAction(summary, details) {
  const action = details.querySelector("[data-practice-advance]");
  const dock = document.getElementById("tab-bar")?.getBoundingClientRect();
  if (!action || !dock?.height) return;
  const header = document.querySelector(".wallet-context-header");
  const edge = header && window.getComputedStyle(header).position === "sticky"
    ? header.getBoundingClientRect().bottom : 0;
  const room = summary.getBoundingClientRect().top - edge - 8;
  const overlap = action.getBoundingClientRect().bottom + 12 - dock.top;
  if (overlap > 0 && room > 0) window.scrollBy({ top: Math.min(room, overlap), behavior: "instant" });
}

const persistentOffers = () => !globalThis.zigsPrivateSession && !globalThis.zigsTorWallet;

function offeredLessons() {
  if (offered) return offered;
  offered = new Set();
  if (!persistentOffers()) return offered;
  try {
    for (const placement of (localStorage.getItem(OFFERED_KEY) || "").split(",")) {
      if (placement) offered.add(placement);
    }
  } catch { /* Use in-memory presentation preferences when storage is unavailable. */ }
  return offered;
}

function recordLessonPreference(key) {
  const seen = offeredLessons();
  if (seen.has(key)) return;
  seen.add(key);
  if (!persistentOffers()) return;
  try { localStorage.setItem(OFFERED_KEY, [...seen].join(",")); }
  catch { /* The in-memory set still keeps repeat visits quiet. */ }
}

const dismissedKey = (placement) => "dismissed:" + placement;
export const contextLessonDismissed = (placement) => offeredLessons().has(dismissedKey(placement));
export const dismissContextLesson = (placement) => recordLessonPreference(dismissedKey(placement));

function trackFirstOffers(root) {
  if (typeof IntersectionObserver !== "function") return;
  const summaries = document.visibilityState === "visible" ? root.querySelectorAll(`${selector}[data-first-offer] > summary`) : [];
  const candidates = new Set([...summaries]
    .filter(summary => !summary.closest("[hidden],[inert]")
      && !offeredLessons().has(summary.parentElement.dataset.contextLesson)));
  for (const summary of observedOffers) {
    if (candidates.has(summary)) continue;
    offerObserver.unobserve(summary);
    observedOffers.delete(summary);
  }
  if (!candidates.size) return;
  offerObserver ??= new globalThis.IntersectionObserver(entries => {
    for (const { target, intersectionRatio } of entries) {
      if (intersectionRatio < 0.5 || document.visibilityState !== "visible" || !target.isConnected
        || !observedOffers.has(target) || target.closest("[hidden],[inert]") || !centerVisible(target)) continue;
      recordLessonPreference(target.parentElement.dataset.contextLesson);
      offerObserver.unobserve(target);
      observedOffers.delete(target);
    }
  }, { threshold: 0.5 });
  for (const summary of candidates) {
    if (observedOffers.has(summary)) continue;
    offerObserver.observe(summary);
    observedOffers.add(summary);
  }
}

export function contextualLesson(kind, { placement, scope, label, extra, create }) {
  const key = "context-lesson-" + placement;
  const summary = el("summary", { "data-key": key }, label);
  const details = el("details", {
    class: "context-lesson", "data-context-lesson": placement, "data-disclosure-key": `${key}:${scope}`,
    "data-first-offer": offeredLessons().has(placement) ? null : "",
    onkeydown: event => {
      if (event.key !== "Escape" || !details.open || event.isComposing || event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      details.open = false;
      summary.focus({ preventScroll: true });
      revealFocusedControl(summary);
    },
    ontoggle: () => {
      if (!details.isConnected) return;
      if (details.open && !presenters.has(details)) {
        recordLessonPreference(placement);
        const lesson = create ? create() : createLesson(el, kind, { prefix: key, compact: true });
        presenters.set(details, lesson);
        details.append(el("div", { class: "context-lesson-body" }, lesson.element, extra?.()));
      }
      presenters.get(details)?.setActive(details.open && !details.closest("[hidden],[inert]"));
      if (create && details.open && document.activeElement === summary) {
        revealFocusedControl(summary);
        revealPracticeAction(summary, details);
      }
    },
  }, summary);
  return details;
}

// The active lesson owns its artwork, keyboard state and playback through a native redraw.
// Only reattach it when the new view presents the same lesson for the same operation.
export function preserveContextLessons(app, page, layer) {
  const previous = new Map([...app.querySelectorAll(selector)].map(node => [node.dataset.disclosureKey, node]));
  if (!previous.size) return;
  const active = app.ownerDocument.activeElement;
  let reveal = false, recoveryScroll;
  for (const view of [page, layer]) {
    for (const fresh of view?.querySelectorAll(selector) || []) {
      const old = previous.get(fresh.dataset.disclosureKey);
      if (!old || old === fresh) continue;
      if (old.open && old.contains(active) && centerVisible(active)) {
        reveal = true;
        const sheet = old.closest(".recovery-sheet");
        if (sheet) recoveryScroll = { lesson: old, top: sheet.scrollTop };
      }
      presenters.get(old)?.beforeReattach?.();
      fresh.replaceWith(old);
    }
  }
  if (!reveal) return;
  return () => {
    if (active.ownerDocument.activeElement !== active) return;
    const sheet = recoveryScroll?.lesson.closest(".recovery-sheet");
    if (sheet) sheet.scrollTop = recoveryScroll.top;
    revealFocusedControl(active);
  };
}

export function syncContextLessons(app, layer) {
  for (const [details, presenter] of presenters) {
    if (!app.contains(details)) {
      presenter.destroy();
      presenters.delete(details);
    } else {
      presenter.setActive(details.open && (!layer || layer.contains(details)) && !details.closest("[hidden],[inert]"));
    }
  }
  // Record only a shown or opened invitation. The style stays stable for the current visit.
  trackFirstOffers(layer || app);
}
