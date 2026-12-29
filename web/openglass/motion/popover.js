// Presentation only: anchors an opted-in native popover with Floating UI and gives its
// opening a spring. The native module still owns the popover's state, focus and actions.
import { autoUpdate, computePosition, flip, offset, shift, size } from "@floating-ui/dom";
import { spring } from "motion";
import { createInterfaceMotionScope } from "../../interface-motion.js";

const selector = "[data-floating-popover]";
const margin = 12;
const SPRING = Object.freeze({ stiffness: 520, damping: 34, mass: .8 });
const DURATION = .42;

// WAAPI has no spring; sample one into a linear() easing, as the sheet owner does.
function springEase() {
  const physics = spring({ ...SPRING, keyframes: [0, 1] });
  const stops = Array.from({ length: 22 }, (_, index) => physics.next(index * 20).value.toFixed(4));
  stops[stops.length - 1] = 1;
  return `linear(${stops.join(",")})`;
}

function settings(panel) {
  const number = (name, fallback) => Number(panel.dataset[name]) || fallback;
  return { start: panel.dataset.floatingPopover === "start",
    maxHeight: number("floatingMaxHeight", 340), gap: number("floatingGap", 8) };
}

async function place(trigger, panel) {
  const { start, maxHeight, gap } = settings(panel);
  const win = panel.ownerDocument.defaultView;
  const width = win.visualViewport?.width ?? win.innerWidth;
  panel.style.width = Math.min(340, width - 2 * margin) + "px";
  // Measuring at full height clamps a scrolled menu; put its scroll back once it is sized.
  const scrolled = panel.scrollTop;
  panel.style.maxHeight = maxHeight + "px";
  const { x, y, placement } = await computePosition(trigger, panel, {
    strategy: "fixed", placement: start ? "bottom-start" : "bottom-end",
    middleware: [offset(gap), flip({ padding: margin }), shift({ padding: margin }),
      size({ padding: margin, apply({ availableHeight }) {
        panel.style.maxHeight = Math.max(0, Math.min(maxHeight, availableHeight)) + "px";
      } })],
  });
  const above = placement.startsWith("top"), anchor = trigger.getBoundingClientRect();
  if (panel.scrollTop !== scrolled) panel.scrollTop = scrolled;
  panel.style.left = x + "px";
  panel.style.top = y + "px";
  panel.style.bottom = "auto";
  panel.dataset.placement = above ? "above" : "below";
  panel.style.transformOrigin = `${anchor.left + anchor.width / 2 - x}px ${above ? "100%" : "0"}`;
}

export function installPopover(root, animate) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  const open = new Map();
  const timing = { duration: DURATION, ease: springEase() };
  const scope = createInterfaceMotionScope(root, { onChange: () => { if (!scope.allowed()) settle(); } });
  // A button names its panel; a native disclosure holds its panel beside its summary.
  const triggerOf = panel => (panel.id
    ? doc.querySelector(`[popovertarget="${win.CSS.escape(panel.id)}"]`) : null)
    ?? panel.closest("details")?.querySelector(":scope > summary") ?? null;
  const chevronOf = trigger => trigger.querySelector("[data-floating-chevron]");

  function finish(entry) {
    for (const effect of entry.effects.splice(0)) effect.complete?.();
  }

  function settle() {
    for (const entry of open.values()) finish(entry);
  }

  function release(panel) {
    const entry = open.get(panel);
    if (!entry) return;
    open.delete(panel);
    entry.stop();
    finish(entry);
    const chevron = chevronOf(entry.trigger);
    if (!chevron) return;
    if (scope.allowed() && chevron.isConnected) animate(chevron, { rotate: "0deg" }, timing);
    else chevron.style.removeProperty("rotate");
  }

  function enter(trigger, panel, entry) {
    // Anchor the native panel normally. Exact balances appear at final size.
    if (!scope.allowed() || panel.matches(".asset-note-body")) return;
    const rows = [...panel.querySelectorAll('[role^="menuitem"]')];
    const chevron = chevronOf(trigger);
    entry.effects.push(animate(panel, { scale: [.94, 1] }, timing));
    const arrivals = new Map();
    rows.forEach((row, index) => {
      // A focused row shows its label and focus ring at once.
      if (row === doc.activeElement) return;
      const effect = animate(row, { opacity: [0, 1], translate: ["0 8px", "0 0"] },
        { ...timing, delay: .02 + Math.min(index, 8) * .028, fill: "backwards" });
      arrivals.set(row, effect); entry.effects.push(effect);
    });
    const reveal = (event) => arrivals.get(event.target)?.complete?.();
    panel.addEventListener("focusin", reveal);
    entry.effects.push({ complete: () => panel.removeEventListener("focusin", reveal) });
    if (chevron) entry.effects.push(animate(chevron, { rotate: "180deg" }, timing));
  }

  function show(trigger, panel) {
    if (!panel.matches(":popover-open") || open.has(panel)) return;
    const entry = { trigger, effects: [], stop: () => {} };
    open.set(panel, entry);
    entry.stop = autoUpdate(trigger, panel, () => {
      if (trigger.isConnected && panel.isConnected) void place(trigger, panel);
      else release(panel);
    });
    enter(trigger, panel, entry);
  }

  function toggle(event) {
    const panel = event.target;
    if (!panel.matches?.(selector)) return;
    const trigger = triggerOf(panel);
    if (!trigger) return;
    // The native positioner reads this and leaves the open popover to this owner.
    panel.dataset.floatingOwner = "1";
    release(panel);
    if (event.newState === "open") win.requestAnimationFrame(() => show(trigger, panel));
  }

  doc.addEventListener("beforetoggle", toggle, true);
  return {
    sync() {
      for (const panel of [...open.keys()]) if (!panel.isConnected) release(panel);
    },
    settle,
    destroy() {
      doc.removeEventListener("beforetoggle", toggle, true);
      for (const panel of [...open.keys()]) release(panel);
      scope.destroy();
    },
  };
}
