// Independent decorative layer: no wallet, signer, security or persistence imports.
// Under a mouse, the Pro and Enterprise plan cards show a wide, flat highlight at the pointer,
// like light on brushed metal. This module only tells the style sheet where the pointer is.
const CARDS = ".plan-card[data-plan-tier=pro],.plan-card[data-plan-tier=enterprise]";
const QUIET = "(prefers-reduced-motion: reduce),(forced-colors: active),(update: slow)";

export function installPlanCardLight(doc = document) {
  const win = doc.defaultView;
  if (!win?.matchMedia || !win.requestAnimationFrame) return null;
  const quiet = win.matchMedia(QUIET);
  let card = null, frame = 0, at = null;
  const clear = () => {
    win.cancelAnimationFrame(frame); frame = 0;
    card?.removeAttribute("data-plan-light");
    card = null;
  };
  const place = () => {
    frame = 0;
    if (!card?.isConnected) { clear(); return; }
    const box = card.getBoundingClientRect();
    card.style.setProperty("--plan-light-x", Math.round(at.x - box.left) + "px");
    card.style.setProperty("--plan-light-y", Math.round(at.y - box.top) + "px");
    card.setAttribute("data-plan-light", "");
  };
  const move = (event) => {
    const found = event.pointerType === "mouse" && !quiet.matches
      ? event.target.closest?.(CARDS) ?? null : null;
    if (found !== card) { clear(); card = found; }
    if (!card) return;
    at = { x: event.clientX, y: event.clientY };
    frame ||= win.requestAnimationFrame(place);
  };
  doc.addEventListener("pointermove", move, { passive: true });
  doc.documentElement.addEventListener("pointerleave", clear, { passive: true });
  quiet.addEventListener?.("change", clear);
  return { destroy() {
    clear();
    doc.removeEventListener("pointermove", move);
    doc.documentElement.removeEventListener("pointerleave", clear);
    quiet.removeEventListener?.("change", clear);
  } };
}

if (typeof document !== "undefined") installPlanCardLight(document);
