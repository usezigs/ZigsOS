// Presentation-only UI transitions (items 131-140): trigger-origin modal open,
// sliding tab/segmented-control pill, and mobile bottom-sheet drag-to-dismiss.
let mounted = false;

function trackTriggerOrigin(ev) {
  const btn = ev.target?.closest?.("button, a[href], [role='button']");
  if (!btn) return;
  const r = btn.getBoundingClientRect();
  const root = document.documentElement.style;
  root.setProperty("--modal-ox", Math.round(r.left + r.width / 2) + "px");
  root.setProperty("--modal-oy", Math.round(r.top + r.height / 2) + "px");
}

function updatePill(bar) {
  const active = bar.querySelector("[aria-selected='true'], [aria-pressed='true'], .active, .selected");
  if (!active) return;
  bar.style.setProperty("--pill-x", active.offsetLeft + "px");
  bar.style.setProperty("--pill-w", active.offsetWidth + "px");
  bar.setAttribute("data-pill-ready", "1");
}

const PILL_SELECTOR = ".seg, .activity-filters, .receive-tabs, .swap-route-tabs, .plans-billing-toggle";

export function syncSlidingPills() {
  if (typeof document === "undefined") return;
  for (const bar of document.querySelectorAll(PILL_SELECTOR)) updatePill(bar);
}

function bindSheetDrag() {
  let sheet = null, startY = 0, startT = 0, lastY = 0;
  document.addEventListener("touchstart", (ev) => {
    if (window.innerWidth > 760) return;
    const target = ev.target?.closest?.(".enterprise-modal-sheet, .more-sheet, .sheet");
    if (!target || target.scrollTop > 0) return;
    sheet = target;
    startY = lastY = ev.touches[0].clientY;
    startT = Date.now();
    sheet.style.transition = "none";
  }, { passive: true });
  document.addEventListener("touchmove", (ev) => {
    if (!sheet) return;
    lastY = ev.touches[0].clientY;
    const raw = lastY - startY;
    const dy = raw < 0 ? raw * 0.2 : raw;
    sheet.style.transform = `translateY(${dy.toFixed(1)}px)`;
  }, { passive: true });
  document.addEventListener("touchend", () => {
    if (!sheet) return;
    const dy = lastY - startY;
    const dt = Math.max(1, Date.now() - startT);
    const el = sheet;
    sheet = null;
    el.style.transition = "";
    el.style.transform = "";
    if (dy > 90 || (dy > 36 && dy / dt > 0.55)) {
      el.querySelector("[data-close], .close, [aria-label*='Close' i]")?.click();
    }
  }, { passive: true });
}

function bindMicroInteractions() {
  let warmTimer = 0;
  document.addEventListener("pointermove", (ev) => {
    const btn = ev.target?.closest?.(".btn.ghost, .btn.subtle, .btn.sm");
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    btn.style.setProperty("--gx", Math.round(ev.clientX - r.left) + "px");
    btn.style.setProperty("--gy", Math.round(ev.clientY - r.top) + "px");
  }, { passive: true });
  document.addEventListener("pointerover", (ev) => {
    if (!ev.target?.closest?.("[data-tooltip], [title]")) return;
    clearTimeout(warmTimer);
    document.documentElement.setAttribute("data-tooltip-warm", "1");
  }, { passive: true });
  document.addEventListener("pointerout", (ev) => {
    if (!ev.target?.closest?.("[data-tooltip], [title]")) return;
    clearTimeout(warmTimer);
    warmTimer = setTimeout(() => document.documentElement.removeAttribute("data-tooltip-warm"), 600);
  }, { passive: true });
  let toast = null, sx = 0, lx = 0;
  document.addEventListener("touchstart", (ev) => {
    const t = ev.target?.closest?.(".toast, #toast");
    if (!t) return;
    toast = t; sx = lx = ev.touches[0].clientX;
  }, { passive: true });
  document.addEventListener("touchmove", (ev) => {
    if (!toast) return;
    lx = ev.touches[0].clientX;
    if (lx - sx > 0) toast.style.transform = `translateX(${(lx - sx).toFixed(1)}px)`;
  }, { passive: true });
  document.addEventListener("touchend", () => {
    if (!toast) return;
    const el = toast; toast = null;
    if (lx - sx > 60) el.hidden = true;
    el.style.transform = "";
  }, { passive: true });
}

function bindCardTiltAndNetwork() {
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.addEventListener("pointermove", (ev) => {
    const card = ev.target?.closest?.(".wallet-vault-card");
    if (!card || reduced()) return;
    const r = card.getBoundingClientRect();
    const rx = ((ev.clientY - r.top) / (r.height || 1) - 0.5) * -6;
    const ry = ((ev.clientX - r.left) / (r.width || 1) - 0.5) * 6;
    card.style.setProperty("--tilt-x", rx.toFixed(2) + "deg");
    card.style.setProperty("--tilt-y", ry.toFixed(2) + "deg");
    card.style.setProperty("--lx", Math.round(ev.clientX - r.left) + "px");
    card.style.setProperty("--ly", Math.round(ev.clientY - r.top) + "px");
  }, { passive: true });
  document.addEventListener("pointerout", (ev) => {
    const card = ev.target?.closest?.(".wallet-vault-card");
    if (!card || card.contains(ev.relatedTarget)) return;
    card.style.removeProperty("--tilt-x");
    card.style.removeProperty("--tilt-y");
  }, { passive: true });
  window.addEventListener("offline", () => {
    document.documentElement.setAttribute("data-net-state", "offline");
  });
  window.addEventListener("online", () => {
    document.documentElement.setAttribute("data-net-state", "reconnected");
    setTimeout(() => document.documentElement.removeAttribute("data-net-state"), 900);
  });
  let pressTimer = 0;
  document.addEventListener("touchstart", (ev) => {
    const row = ev.target?.closest?.(".asset-row");
    if (!row || window.innerWidth > 760) return;
    pressTimer = setTimeout(() => row.setAttribute("data-long-press", "1"), 360);
  }, { passive: true });
  document.addEventListener("touchend", () => {
    clearTimeout(pressTimer);
    for (const r of document.querySelectorAll('.asset-row[data-long-press="1"]')) {
      r.removeAttribute("data-long-press");
    }
  }, { passive: true });
}

function bindRetryAndMetalCard() {
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.addEventListener("click", (ev) => {
    const btn = ev.target?.closest?.('[data-action="retry"], .btn-retry, button[aria-label*="Refresh" i]');
    const sym = btn?.querySelector?.(".symbol, svg");
    if (!sym || reduced()) return;
    sym.classList.remove("spin-once");
    void sym.offsetWidth;
    sym.classList.add("spin-once");
    setTimeout(() => sym.classList.remove("spin-once"), 480);
  });
  const setMetalTilt = (rx, ry) => {
    for (const card of document.querySelectorAll(".metal-zebra-card, .cards-visual-card")) {
      card.style.setProperty("--tilt-x", rx.toFixed(2) + "deg");
      card.style.setProperty("--tilt-y", ry.toFixed(2) + "deg");
    }
  };
  document.addEventListener("pointermove", (ev) => {
    const card = ev.target?.closest?.(".metal-zebra-card, .cards-visual-card");
    if (!card || reduced()) return;
    const r = card.getBoundingClientRect();
    const rx = ((ev.clientY - r.top) / (r.height || 1) - 0.5) * -8;
    const ry = ((ev.clientX - r.left) / (r.width || 1) - 0.5) * 8;
    card.style.setProperty("--tilt-x", rx.toFixed(2) + "deg");
    card.style.setProperty("--tilt-y", ry.toFixed(2) + "deg");
  }, { passive: true });
  window.addEventListener("deviceorientation", (ev) => {
    if (reduced() || ev.beta == null || ev.gamma == null) return;
    const rx = Math.max(-6, Math.min(6, (ev.beta - 45) * 0.15));
    const ry = Math.max(-6, Math.min(6, ev.gamma * 0.15));
    setMetalTilt(rx, ry);
  }, { passive: true });
}

export function mountTransitions() {
  if (mounted || typeof document === "undefined") return;
  mounted = true;
  document.addEventListener("click", trackTriggerOrigin, true);
  document.addEventListener("click", () => requestAnimationFrame(syncSlidingPills), false);
  window.addEventListener("resize", syncSlidingPills, { passive: true });
  bindSheetDrag();
  bindMicroInteractions();
  bindCardTiltAndNetwork();
  bindRetryAndMetalCard();
}
