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
  btn.innerHTML = `<span class="privacy-toggle-label">${hidden ? "Show" : "Hide"}</span>`
    + `<kbd class="privacy-toggle-kbd">H</kbd>`;
}

function applyPrivacyMode(hidden) {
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
    btn.addEventListener("click", togglePrivacyMode);
  }
  syncButton(btn, document.documentElement.dataset.privacyMode === "hidden");
  const warnings = bar.querySelector(".wallet-header-warnings");
  if (warnings && warnings.parentElement === bar) bar.insertBefore(btn, warnings);
  else bar.append(btn);
}

function onKeydown(event) {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key !== "h" && event.key !== "H") return;
  if (isEditableTarget(event.target)) return;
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
