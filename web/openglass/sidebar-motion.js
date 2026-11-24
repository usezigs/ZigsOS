import { createInterfaceMotionScope } from "../interface-motion.js";

// Presentation feedback for the selected marker and the dimensional sidebar glyphs.
export function installSidebarMotion(root, animate) {
  const doc = root.ownerDocument, win = doc.defaultView;
  let destroyed = false;
  let previous = null, currentMarker = null, observedNav = null, observedButton = null;
  let markerEffect = null, touchPress = null;
  const scope = createInterfaceMotionScope(root, { onChange: () => restrict() });
  const allowed = scope.allowed;
  function releaseTouch(event) {
    if (!touchPress || (event && event.pointerId !== touchPress.pointerId)) return;
    touchPress.button.removeAttribute("data-vault-pressed");
    touchPress = null;
  }
  function pressTouch(event) {
    if (event.pointerType !== "touch" || !event.isPrimary || !allowed()) return;
    const button = event.target.closest?.(".side-item[data-sidebar-nav]");
    if (!button?.querySelector("[data-vault-emblem]") || button.matches(':disabled,[aria-disabled="true"]')) return;
    releaseTouch();
    touchPress = { button, pointerId: event.pointerId };
    button.setAttribute("data-vault-pressed", "");
  }
  const stop = () => { scope.settle(); markerEffect = null; previous = null; };
  const settle = () => { releaseTouch(); stop(); };
  const restrict = () => { if (!allowed()) settle(); else sync(); };
  const observer = typeof win.ResizeObserver === "function" ? new win.ResizeObserver(() => sync()) : null;
  function sync() {
    if (destroyed) return;
    scope.prune();
    const nav = root.querySelector("#side-nav"), active = nav?.querySelector("[data-sidebar-nav].active");
    const marker = nav?.querySelector(".sidebar-active-marker");
    if (!marker || !active) { stop(); return; }
    if (nav !== observedNav || active !== observedButton) {
      observer?.disconnect(); observer?.observe(nav); observer?.observe(active);
      observedNav = nav; observedButton = active;
    }
    const box = active.getBoundingClientRect(), parent = nav.getBoundingClientRect();
    const group = active.closest(".side-section-items")?.getBoundingClientRect() ?? parent;
    const visible = box.width > 0 && box.top >= Math.max(parent.top, group.top)
      && box.bottom <= Math.min(parent.bottom, group.bottom);
    marker.hidden = !visible;
    if (!visible) { stop(); return; }
    const y = box.top - parent.top + nav.scrollTop + 12;
    const next = { nav, key: active.getAttribute("data-sidebar-nav"), y };
    marker.style.left = box.left - parent.left + nav.scrollLeft + 1 + "px";
    marker.style.height = Math.max(12, box.height - 24) + "px";
    if (marker !== currentMarker || previous?.key !== next.key) {
      let start = previous?.y ?? y;
      if (marker === currentMarker && markerEffect && win.DOMMatrixReadOnly) {
        const transform = win.getComputedStyle(marker).transform;
        if (transform !== "none") start = new win.DOMMatrixReadOnly(transform).m42;
      }
      scope.cancel(markerEffect);
      markerEffect = null;
      marker.style.transform = `translateY(${y}px)`;
      if (allowed() && previous?.nav === nav && previous.key !== next.key) {
        const from = y + Math.max(-480, Math.min(480, start - y));
        markerEffect = scope.play(animate, marker,
          { transform: [`translateY(${from}px)`, `translateY(${y}px)`] }, "selection");
      }
    } else if (previous.y !== y) {
      scope.cancel(markerEffect);
      markerEffect = null;
      marker.style.transform = `translateY(${y}px)`;
    }
    currentMarker = marker; previous = next;
  }
  scope.on(root, "pointerdown", pressTouch);
  scope.on(win, "pointerup", releaseTouch);
  scope.on(win, "pointercancel", releaseTouch);
  scope.on(win, "blur", () => releaseTouch());
  scope.on(root, "scroll", sync, true);
  scope.on(win, "resize", sync);
  sync.settle = settle;
  sync.destroy = () => {
    if (destroyed) return;
    destroyed = true;
    releaseTouch();
    observer?.disconnect();
    scope.destroy();
    previous = currentMarker = observedNav = observedButton = markerEffect = null;
  };
  return sync;
}
