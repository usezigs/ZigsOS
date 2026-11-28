// Presentation only: a soft light on the border of a card near the pointer. The card, its
// text and its numbers do not move or change; only a ring on the border is drawn. Fine pointers
// only. Limits follow "Wallet implementation" in MOTION_GUIDELINES.md.
import { createInterfaceMotionScope } from "../../interface-motion.js";

// The summary of approvals that wait for review is left out: it holds an approval record.
export const EDGE_LIGHT_CARDS = ".dashboard-rail-body:not(.overview-inbox-summary),.dashboard-configuration,"
  + ".send-entry-card,.send-ledger,.plan-card:not([data-plan-tier=pro],[data-plan-tier=enterprise]),"
  + ".wallet-vault-card,[data-edge-light-card]";
const BLOCKED = "[inert],[hidden],[data-motion-static],.overview-inbox-summary,"
  + ".plan-card:is([data-plan-tier=pro],[data-plan-tier=enterprise])";
const REACH_SQUARED = 140 ** 2, REFRESH_MS = 500, REST = .5;

function near(box, point) {
  const dx = Math.max(box.left - point.x, 0, point.x - box.right);
  const dy = Math.max(box.top - point.y, 0, point.y - box.bottom);
  return dx * dx + dy * dy < REACH_SQUARED;
}

export function installEdgeLight(root) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  const fine = win.matchMedia("(any-hover: hover) and (any-pointer: fine)");
  const mask = win.CSS?.supports("mask-composite", "exclude");
  const scope = createInterfaceMotionScope(root, { onChange: clear });
  const hoverMs = scope.options("hover").duration * 1000;
  const lit = new Map();
  let cards = [], listed = -Infinity, pending = null, frame = 0, last = 0, deadline = 0;
  const on = () => mask && fine.matches && scope.allowed();

  function dim(card) {
    card.removeAttribute("data-edge-light");
    card.style.removeProperty("--edge-light-x");
    card.style.removeProperty("--edge-light-y");
    lit.delete(card);
  }

  function clear() {
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0; pending = null;
    for (const card of lit.keys()) dim(card);
  }

  function eligible(card) {
    return card.isConnected && !card.closest(BLOCKED) && !card.contains(doc.activeElement);
  }

  function targets(point, now) {
    if (now - listed > REFRESH_MS) {
      cards = [...doc.querySelectorAll(EDGE_LIGHT_CARDS)];
      listed = now;
    }
    const next = new Map();
    for (const card of cards) {
      if (!eligible(card)) continue;
      const box = card.getBoundingClientRect();
      if (box.width && box.height && near(box, point))
        next.set(card, { x: point.x - box.left, y: point.y - box.top });
    }
    return next;
  }

  function retarget(now) {
    // Collect geometry before changing the ring styles. Later settling frames use these positions.
    const next = targets(pending, now);
    pending = null;
    deadline = now + hoverMs;
    for (const card of lit.keys()) if (!next.has(card)) dim(card);
    for (const [card, target] of next) {
      const state = lit.get(card);
      if (state) state.target = target;
      else lit.set(card, { x: target.x, y: target.y, target });
    }
  }

  function draw(card, state, share) {
    const { target } = state;
    state.x += (target.x - state.x) * share;
    state.y += (target.y - state.y) * share;
    const moving = Math.abs(target.x - state.x) >= REST || Math.abs(target.y - state.y) >= REST;
    if (!moving) { state.x = target.x; state.y = target.y; }
    const x = Math.round(state.x), y = Math.round(state.y);
    if (x === state.drawnX && y === state.drawnY) return moving;
    card.style.setProperty("--edge-light-x", x + "px");
    card.style.setProperty("--edge-light-y", y + "px");
    if (state.drawnX === undefined) card.setAttribute("data-edge-light", "");
    state.drawnX = x; state.drawnY = y;
    return moving;
  }

  function paint(now) {
    frame = 0;
    if (!on()) return clear();
    if (pending) retarget(now);
    // Reach the new position within the hover timing, independent of display refresh rate.
    const elapsed = Math.max(0, now - last);
    const share = now >= deadline ? 1 : -Math.expm1(-5 * elapsed / hoverMs);
    last = now;
    let moving = false;
    for (const [card, state] of lit) {
      if (!eligible(card)) { dim(card); continue; }
      if (draw(card, state, share)) moving = true;
    }
    if (moving) frame = win.requestAnimationFrame(paint);
  }

  function move(event) {
    if (event.pointerType !== "mouse" || event.buttons || !on()) return clear();
    pending = { x: event.clientX, y: event.clientY };
    if (frame) return;
    last = win.performance.now();
    frame = win.requestAnimationFrame(paint);
  }

  function sync() {
    cards = []; listed = -Infinity;
    for (const card of lit.keys()) if (!eligible(card) || !card.matches(EDGE_LIGHT_CARDS)) dim(card);
    if (!lit.size && !pending) clear();
  }

  scope.on(doc, "pointermove", move, { passive: true });
  scope.on(doc, "pointerdown", clear, { passive: true });
  scope.on(doc, "pointercancel", clear);
  scope.on(doc, "focusin", clear);
  // The pointer has no known place while the page moves under it or after it leaves.
  scope.on(doc, "scroll", clear, { passive: true, capture: true });
  scope.on(doc.documentElement, "pointerleave", clear);
  scope.on(win, "resize", clear);
  scope.on(win, "blur", clear);
  scope.on(fine, "change", clear);
  return { sync, settle: clear, destroy() { clear(); scope.destroy(); } };
}
