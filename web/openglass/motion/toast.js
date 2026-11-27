// Presentation only: on a touch screen, a passing notice follows a sideways pull and, past a
// distance or with a flick, leaves to that side. The pull then presses the notice's own Close
// button, so the page hides it the usual way. An error notice stays in the page and is not moved.
const NOTICE = "#banner:not(.bad):not([hidden])";
const START = 8, FLICK = 0.4, LEAVE = 160, REST = 80;
let doc = null, drag = null, dragged = false;

const still = () => doc.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches;

function place(node, x, settle) {
  node.style.transition = settle && !still()
    ? `translate ${LEAVE}ms cubic-bezier(.2,.8,.2,1), opacity ${LEAVE}ms linear` : "none";
  node.style.translate = `${x.toFixed(1)}px 0`;
  node.style.opacity = String(Math.max(0, 1 - Math.abs(x) / node.offsetWidth));
}

function release(node) {
  for (const name of ["transition", "translate", "opacity"]) node.style.removeProperty(name);
}

function down(event) {
  // A second finger makes it a pinch: the notice returns and the browser zooms.
  if (drag && !event.isPrimary && event.pointerType !== "mouse") {
    const { node, moved } = drag;
    drag = null;
    if (moved) release(node);
    return;
  }
  if (event.pointerType === "mouse" || !event.isPrimary) return;
  const node = event.target.closest?.(NOTICE);
  if (!node || !node.closest(".main")) return;
  drag = { node, id: event.pointerId, x: event.clientX, y: event.clientY, at: 0, moved: false,
    lastX: event.clientX, lastT: event.timeStamp, speed: 0 };
}

function move(event) {
  if (!drag || event.pointerId !== drag.id) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (!drag.moved) {
    if (Math.abs(dy) > START && Math.abs(dy) >= Math.abs(dx)) { drag = null; return; }
    if (Math.abs(dx) < START) return;
    if (!drag.node.matches(NOTICE)) { drag = null; return; }
    drag.moved = true;
    try { drag.node.setPointerCapture(drag.id); } catch { /* The pointer may already be gone. */ }
  }
  const dt = event.timeStamp - drag.lastT;
  if (dt > 0) drag.speed = (event.clientX - drag.lastX) / dt;
  drag.lastX = event.clientX; drag.lastT = event.timeStamp;
  drag.at = dx;
  place(drag.node, dx, false);
}

function up(event) {
  if (!drag || event.pointerId !== drag.id) return;
  const { node, moved, at } = drag;
  // A finger that rested before it lifted did not flick.
  const speed = event.timeStamp - drag.lastT > REST ? 0 : drag.speed;
  drag = null;
  if (!moved) return;
  dragged = true;
  doc.defaultView.setTimeout(() => { dragged = false; }, 0);
  const side = Math.sign(at) || 1;
  const leave = event.type === "pointerup" && node.matches(NOTICE)
    && (speed * side > FLICK || Math.abs(at) > node.offsetWidth / 3);
  const close = leave && node.querySelector("#banner-close");
  if (!close) {
    place(node, 0, true);
    doc.defaultView.setTimeout(() => { if (drag?.node !== node) release(node); }, LEAVE + 20);
    return;
  }
  const text = node.textContent;
  place(node, side * node.offsetWidth, true);
  doc.defaultView.setTimeout(() => {
    // A new notice may have replaced the text during the exit; then it must stay.
    if (node.textContent === text && drag?.node !== node) close.click();
    release(node);
  }, still() ? 0 : LEAVE);
}

export function installToast(root) {
  doc = root.ownerDocument ?? root;
  // A pull must not also press the control under the finger.
  const click = (event) => {
    if (dragged && event.isTrusted && event.target.closest?.("#banner")) {
      event.preventDefault(); event.stopPropagation();
    }
  };
  const touch = (event) => { if (drag?.moved && event.touches.length === 1 && event.cancelable) event.preventDefault(); };
  const listeners = [[doc, "pointerdown", down, true], [doc, "pointermove", move, true],
    [doc, "pointerup", up, true], [doc, "pointercancel", up, true], [doc, "click", click, true],
    [doc, "touchmove", touch, { capture: true, passive: false }]];
  for (const [target, type, fn, options] of listeners) target.addEventListener(type, fn, options);
  const settle = () => { if (drag) { release(drag.node); drag = null; } };
  return { sync() {}, settle, destroy() {
    settle();
    for (const [target, type, fn, options] of listeners) target.removeEventListener(type, fn, options);
  } };
}
