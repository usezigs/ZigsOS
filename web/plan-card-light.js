// Move only the decorative sheen clipped to the card's rim.
import { createInterfaceMotionScope, isInterfaceMotionTargetSafe } from "./interface-motion.js";

const CARDS = ".plan-card:is([data-plan-tier=pro],[data-plan-tier=enterprise])";

export function installPlanCardLight(root) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  const fine = win.matchMedia("(any-hover: hover) and (any-pointer: fine)");
  const dark = win.matchMedia("(prefers-color-scheme: dark)");
  const mask = win.CSS?.supports("mask-composite", "exclude");
  let active = null, point = null, frame = 0;
  const scope = createInterfaceMotionScope(root, { material: true, onChange: clear });
  const allowed = () => mask && fine.matches && scope.allowed()
    && (doc.documentElement.dataset.theme ?? (dark.matches ? "dark" : "light")) === "dark";

  function clear() {
    win.cancelAnimationFrame(frame);
    frame = 0;
    point = null;
    if (!active) return;
    active.card.removeAttribute("data-plan-light");
    active.sheen.style.removeProperty("transform");
    active = null;
  }

  function paint() {
    frame = 0;
    if (!active || !allowed() || !isInterfaceMotionTargetSafe(active.sheen)) return clear();
    const { card, sheen, box } = active;
    const x = Math.round(point.x - box.left), y = Math.round(point.y - box.top);
    sheen.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%)`;
    if (!card.hasAttribute("data-plan-light")) card.setAttribute("data-plan-light", "");
  }

  function move(event) {
    const card = event.pointerType === "mouse" && allowed() && event.target.closest?.(CARDS);
    if (!card) return clear();
    if (card !== active?.card) {
      clear();
      const sheen = card.querySelector(":scope > .plan-card-light > .plan-card-light-sheen");
      if (!isInterfaceMotionTargetSafe(sheen)) return;
      active = { card, sheen, box: card.getBoundingClientRect() };
    }
    point = { x: event.clientX, y: event.clientY };
    frame ||= win.requestAnimationFrame(paint);
  }

  function sync() {
    if (active && (!allowed() || !isInterfaceMotionTargetSafe(active.sheen))) clear();
  }

  scope.on(doc, "pointermove", move, { passive: true });
  scope.on(doc, "pointerdown", clear, { passive: true });
  scope.on(doc, "pointercancel", clear);
  scope.on(doc.documentElement, "pointerleave", clear);
  scope.on(doc, "scroll", clear, { passive: true, capture: true });
  scope.on(win, "resize", clear);
  scope.on(win, "blur", clear);
  scope.on(fine, "change", clear);
  scope.on(dark, "change", clear);
  return { sync, settle: clear, destroy() { clear(); scope.destroy(); } };
}
