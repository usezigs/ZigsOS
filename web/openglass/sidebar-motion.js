import { createInterfaceMotionScope } from "../interface-motion.js";

// Decorative navigation and scoped glyph interactions. No wallet, router, financial or storage imports.
export function installSidebarMotion(root, animate) {
  const doc = root.ownerDocument, win = doc.defaultView;
  const byControl = new WeakMap();
  let destroyed = false;
  let previous = null, currentMarker = null, observedNav = null, observedButton = null;
  const scope = createInterfaceMotionScope(root, { onChange: () => restrict() });
  const allowed = scope.allowed;
  const cancel = scope.cancel;
  const stop = () => { scope.settle(); previous = null; };
  const restrict = () => { if (!allowed()) stop(); else sync(); };
  const observer = typeof win.ResizeObserver === "function" ? new win.ResizeObserver(() => sync()) : null;
  function sync() {
    if (destroyed) return;
    scope.prune();
    const nav = root.querySelector("#side-nav"), active = nav?.querySelector("[data-sidebar-nav].active");
    const marker = nav?.querySelector(".sidebar-active-marker");
    if (!marker || !active) { previous = null; return; }
    if (nav !== observedNav || active !== observedButton) {
      observer?.disconnect(); observer?.observe(nav); observer?.observe(active);
      observedNav = nav; observedButton = active;
    }
    const box = active.getBoundingClientRect(), parent = nav.getBoundingClientRect();
    const group = active.closest(".side-section-items")?.getBoundingClientRect() ?? parent;
    const visible = box.width > 0 && box.top >= Math.max(parent.top, group.top)
      && box.bottom <= Math.min(parent.bottom, group.bottom);
    marker.hidden = !visible;
    if (!visible) { previous = null; return; }
    const y = box.top - parent.top + nav.scrollTop + 12;
    const next = { nav, key: active.getAttribute("data-sidebar-nav"), y };
    marker.style.left = box.left - parent.left + nav.scrollLeft + 1 + "px";
    marker.style.height = Math.max(12, box.height - 24) + "px";
    if (marker !== currentMarker || previous?.key !== next.key) {
      marker.getAnimations().forEach((effect) => effect.cancel());
      marker.style.transform = `translateY(${y}px)`;
      if (allowed() && previous?.nav === nav && previous.key !== next.key) {
        const from = y + Math.max(-480, Math.min(480, previous.y - y));
        scope.play(animate, marker, { transform: [`translateY(${from}px)`, `translateY(${y}px)`] }, "content");
      }
    } else if (previous.y !== y) marker.style.transform = `translateY(${y}px)`;
    currentMarker = marker; previous = next;
  }
  const controlFor = (target) => target.closest?.("[data-sidebar-nav],.side-head .icon-btn,#wallet-menu,[data-interface-control]");
  function engage(control) {
    if (!control || control.id === "wallet-menu" || !allowed() || control.matches(":disabled,[aria-disabled=true],label:has(input:disabled)") || !control.getClientRects().length) return;
    const trace = control.querySelector(".sidebar-glyph-trace,.interface-glyph-trace"), detail = control.querySelector(".sidebar-glyph-detail,.interface-glyph-detail");
    for (const effect of byControl.get(control) || []) cancel(effect);
    const own = [];
    // Keep the current trace duration until its separate Phase 3 interaction review.
    if (trace) own.push(scope.play(animate, trace,
      { strokeDashoffset: [1, 0], opacity: [0, 1, 0] }, "content", { duration: .4 }));
    if (detail) {
      const name = control.querySelector("[data-icon]")?.getAttribute("data-icon");
      const start = name === "settings" ? "rotate(-18deg)" : name === "swap" ? "translateX(-1px)"
        : name === "chat" ? "translateY(-1px)" : "scale(.92)";
      own.push(scope.play(animate, detail, { transform: [start, "none"] }, "content"));
    }
    byControl.set(control, own);
  }
  scope.on(root, "pointerover", (event) => {
    if (event.pointerType === "touch") return;
    const control = controlFor(event.target);
    if (control && !control.contains(event.relatedTarget)) engage(control);
  });
  scope.on(root, "focusin", (event) => {
    const control = controlFor(event.target);
    if (control && (control.matches(":focus-visible") || event.target.matches(":focus-visible"))) engage(control);
  });
  scope.on(root, "scroll", sync, true);
  scope.on(win, "resize", sync);
  sync.settle = stop;
  sync.destroy = () => {
    if (destroyed) return;
    destroyed = true;
    observer?.disconnect();
    scope.destroy();
    previous = currentMarker = observedNav = observedButton = null;
  };
  return sync;
}
