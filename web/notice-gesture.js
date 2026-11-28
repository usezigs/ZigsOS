// A touch shortcut for explicitly opted-in transient feedback. Buttons own their own events.
export function bindNoticeSwipe(text, dismiss) {
  if (!text?.ownerDocument) return null;
  const doc = text.ownerDocument, win = doc.defaultView;
  const passive = { passive: true };
  let notice = null, touch = null;
  const cancel = () => { touch = null; };
  const matches = (event) => touch !== null && touch.id === event.pointerId;
  text.addEventListener("pointerdown", event => {
    if (!notice || event.pointerType !== "touch" || !event.isPrimary) return;
    touch = { id: event.pointerId, x: event.clientX, y: event.clientY, notice };
  }, passive);
  text.addEventListener("pointermove", event => {
    if (!matches(event)) return;
    const dx = Math.abs(event.clientX - touch.x), dy = Math.abs(event.clientY - touch.y);
    if (dy >= 12 && dy >= dx) cancel();
  }, passive);
  text.addEventListener("pointerup", event => {
    if (!matches(event)) return;
    const start = touch;
    cancel();
    const dx = Math.abs(event.clientX - start.x), dy = Math.abs(event.clientY - start.y);
    if (dx >= 56 && dx >= dy * 1.4) dismiss(start.notice);
  }, passive);
  for (const type of ["pointercancel", "lostpointercapture"]) {
    text.addEventListener(type, event => { if (matches(event)) cancel(); }, passive);
  }
  doc.addEventListener("pointerdown", event => {
    if (touch && event.pointerType === "touch" && !matches(event)) cancel();
  }, { capture: true, passive: true });
  doc.addEventListener("visibilitychange", () => { if (doc.hidden) cancel(); });
  win?.addEventListener("blur", cancel);
  win?.addEventListener("pagehide", cancel);
  return {
    cancel,
    set(next) {
      cancel();
      notice = next;
      text.toggleAttribute("data-touch-dismiss", !!notice);
    },
  };
}
