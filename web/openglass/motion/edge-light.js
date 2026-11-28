// Presentation only: a soft light on the border of a card near the pointer. The card, its
// text and its numbers do not move or change; only a ring on the border is drawn. Fine pointers
// only. Limits follow "Wallet implementation" in MOTION_GUIDELINES.md.
import { createInterfaceMotionScope } from "../../interface-motion.js";

// The summary of approvals that wait for review is left out: it holds an approval record.
export const EDGE_LIGHT_CARDS = ".dashboard-rail-body:not(.overview-inbox-summary),.dashboard-configuration,"
  + ".send-entry-card,.send-ledger,.plan-card:not([data-plan-tier=pro],[data-plan-tier=enterprise]),"
  + ".wallet-vault-card,[data-edge-light-card]";
const REACH = 140, REFRESH_MS = 500;

export function installEdgeLight(root) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  const fine = win.matchMedia("(any-hover: hover) and (any-pointer: fine)");
  const scope = createInterfaceMotionScope(root, { onChange: () => { if (!on()) clear(); } });
  const lit = new Set();
  let cards = [], listed = -Infinity, point = null, frame = 0;
  const on = () => scope.allowed() && fine.matches && !doc.hidden;

  function dim(card) {
    card.removeAttribute("data-edge-light");
    card.style.removeProperty("--edge-light-x");
    card.style.removeProperty("--edge-light-y");
    lit.delete(card);
  }

  function clear() {
    win.cancelAnimationFrame(frame);
    frame = 0; point = null;
    for (const card of [...lit]) dim(card);
  }

  function near(box) {
    const dx = Math.max(box.left - point.x, 0, point.x - box.right);
    const dy = Math.max(box.top - point.y, 0, point.y - box.bottom);
    return dx * dx + dy * dy < REACH * REACH;
  }

  function paint(now) {
    frame = 0;
    if (!point || !on()) return clear();
    if (now - listed > REFRESH_MS) {
      cards = [...doc.querySelectorAll(EDGE_LIGHT_CARDS)]; listed = now;
    }
    for (const card of cards) {
      const box = card.isConnected && !card.closest("[inert],[hidden]")
        ? card.getBoundingClientRect() : null;
      if (!box?.width || !near(box)) { if (lit.has(card)) dim(card); continue; }
      card.style.setProperty("--edge-light-x", Math.round(point.x - box.left) + "px");
      card.style.setProperty("--edge-light-y", Math.round(point.y - box.top) + "px");
      if (!lit.has(card)) { card.setAttribute("data-edge-light", ""); lit.add(card); }
    }
    for (const card of [...lit]) if (!cards.includes(card)) dim(card);
  }

  scope.on(doc, "pointermove", (event) => {
    if (event.pointerType !== "mouse" || !on()) return;
    point = { x: event.clientX, y: event.clientY };
    frame ||= win.requestAnimationFrame(paint);
  }, { passive: true });
  // The pointer has no known place while the page moves under it or after it leaves.
  scope.on(doc, "scroll", clear, { passive: true, capture: true });
  scope.on(doc.documentElement, "pointerleave", clear);
  scope.on(win, "blur", clear);
  return { settle: clear, destroy() { clear(); scope.destroy(); } };
}
