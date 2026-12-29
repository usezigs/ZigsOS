const STORAGE_KEY = "zigs.privacyMode";
const BTN_ID = "zigs-privacy-mode-toggle";

function isEditableTarget(el) {
  if (!el || !(el instanceof Element)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function readStored() {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeStored(hidden) {
  try {
    localStorage.setItem(STORAGE_KEY, hidden ? "1" : "0");
  } catch {
    // Ignore restricted storage contexts.
  }
}

function syncButton(btn, hidden) {
  btn.setAttribute("aria-pressed", hidden ? "true" : "false");
  btn.setAttribute("aria-label", hidden ? "Show balances (H)" : "Hide balances (H)");
  btn.setAttribute("aria-description", "Payment details and transaction history stay visible.");
  btn.title = "Payment details and transaction history stay visible.";
  // Keep the glass layer and its observers mounted across privacy changes.
  btn.querySelector(".privacy-toggle-label span").firstChild.data = hidden ? "Show" : "Hide";
}

function applyPrivacyMode(hidden) {
  if (hidden && document.activeElement?.closest?.(".portfolio-chart-plot,.portfolio-chart-ranges,.portfolio-by-date")) {
    document.getElementById(BTN_ID)?.focus({ preventScroll: true });
  }
  document.documentElement.dataset.privacyMode = hidden ? "hidden" : "visible";
  const btn = document.getElementById(BTN_ID);
  if (btn) syncButton(btn, hidden);
}

function togglePrivacyMode() {
  const next = document.documentElement.dataset.privacyMode !== "hidden";
  writeStored(next);
  applyPrivacyMode(next);
}

function mountButton() {
  const bar = document.querySelector(".wallet-topbar");
  if (!bar) return;
  const existing = document.getElementById(BTN_ID);
  if (existing && existing.parentElement === bar) return;
  const btn = existing || document.createElement("button");
  if (!existing) {
    btn.id = BTN_ID;
    btn.type = "button";
    btn.className = "privacy-mode-toggle";
    btn.innerHTML = '<span class="privacy-toggle-label"><span>Hide</span></span>'
      + '<kbd class="privacy-toggle-kbd">H</kbd>';
    btn.addEventListener("click", togglePrivacyMode);
  }
  syncButton(btn, document.documentElement.dataset.privacyMode === "hidden");
  const warnings = bar.querySelector(".wallet-header-warnings");
  if (warnings && warnings.parentElement === bar) bar.insertBefore(btn, warnings);
  else bar.append(btn);
}

function onKeydown(event) {
  if (event.defaultPrevented || event.isComposing) return;
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key !== "h" && event.key !== "H") return;
  if (isEditableTarget(event.target) || event.target.closest?.(
    '[role="menu"],[role="listbox"],[role="dialog"],dialog,.wallet-picker-panel,:popover-open')) return;
  event.preventDefault();
  togglePrivacyMode();
}

export function initPrivacyMode() {
  applyPrivacyMode(readStored());
  mountButton();
  const observer = new MutationObserver(() => mountButton());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("keydown", onKeydown);
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initPrivacyMode, { once: true });
  } else {
    initPrivacyMode();
  }
}
