import { spring } from "motion";
import { createInterfaceMotionScope, isInterfaceMotionTargetSafe } from "../../interface-motion.js";
import { readMotion, SPRING_SHEET } from "./tokens.js";

const overlay = "data-motion-overlay";
const moving = "data-motion-overlay-ready";
const shown = "data-motion-overlay-open";
const grab = "[data-motion-grab]";
const footer = "[data-motion-review-footer]";

function sheetEase(velocity = 0) {
  const physics = spring({ ...SPRING_SHEET, keyframes: [0, 1], velocity });
  const stops = Array.from({ length: 25 }, (_, index) => physics.next(index * 20).value.toFixed(4));
  stops[stops.length - 1] = 1;
  return `linear(${stops.join(",")})`;
}

function setOrigin(surface, trigger) {
  const anchor = trigger.getBoundingClientRect(), box = surface.getBoundingClientRect();
  surface.style.setProperty("--motion-origin",
    `${anchor.left + anchor.width / 2 - box.left}px ${anchor.top + anchor.height / 2 - box.top}px`);
}

export function installSheet(root) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  const phone = win.matchMedia("(max-width: 600px)");
  const closePaths = new Map();
  let drag;
  const scope = createInterfaceMotionScope(root, { onChange: sync });

  function release() {
    const current = drag;
    if (!current) return null;
    drag = null;
    const { surface, handle, id } = current;
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    surface.removeAttribute("data-motion-dragging");
    surface.style.removeProperty("transform");
    return current;
  }

  function sync() {
    for (const [node, entry] of closePaths) {
      const { surface } = entry;
      if (!node.isConnected || !node.contains(surface)) {
        if (drag?.node === node) release();
        reset(node, surface);
        closePaths.delete(node);
        continue;
      }
      const visible = Boolean(node.open || node.matches(":popover-open"));
      if (visible && !surface.hasAttribute(shown) && entry.trigger) setOrigin(surface, entry.trigger);
      surface.toggleAttribute(shown, visible);
      if (!visible && drag?.node === node) release();
      if (!visible) continue;
      const safe = scope.allowed() && isInterfaceMotionTargetSafe(surface);
      if (!safe && drag?.node === node) release();
      const review = node.getAttribute(overlay) === "review";
      surface.toggleAttribute(moving, safe && !review);
      const chrome = node.querySelector(footer);
      chrome?.toggleAttribute("data-motion-review-footer-ready",
        review && scope.allowed() && isInterfaceMotionTargetSafe(chrome));
    }
  }

  function reset(node, surface) {
    node.removeAttribute(overlay);
    node.querySelector(footer)?.removeAttribute("data-motion-review-footer-ready");
    surface.removeAttribute(moving);
    surface.removeAttribute(shown);
    if (surface !== node) surface.removeAttribute(overlay);
    surface.style.removeProperty("--motion-origin");
    surface.style.removeProperty("--motion-sheet-ease");
  }

  function open(node, { kind = "dialog", trigger, close } = {}) {
    if (!node?.isConnected || node.ownerDocument !== doc) return;
    if (drag?.node === node) release();
    const surface = node.querySelector(":scope > [data-motion-overlay-surface]") ?? node;
    const previous = closePaths.get(node);
    if (previous && previous.surface !== surface) reset(node, previous.surface);
    closePaths.set(node, { surface, close: close ?? (() => node.close()),
      trigger: kind === "popover" ? trigger : null });
    node.setAttribute(overlay, kind);
    if (surface !== node) surface.setAttribute(overlay, kind);
    surface.toggleAttribute(moving,
      kind !== "review" && scope.allowed() && isInterfaceMotionTargetSafe(surface));
    if (kind === "sheet") surface.style.setProperty("--motion-sheet-ease", sheetEase());
    sync();
  }

  function start(event) {
    if (event.pointerType !== "touch") return;
    if (drag) { release(); return; }
    if (!event.isPrimary || !phone.matches) return;
    const handle = event.target.closest?.(grab);
    const node = handle?.closest('dialog[open][data-motion-overlay="sheet"]');
    const surface = closePaths.get(node)?.surface;
    if (!scope.allowed() || !isInterfaceMotionTargetSafe(surface)) return;
    drag = { node, surface, handle, id: event.pointerId, start: event.clientY, startX: event.clientX,
      lastY: event.clientY, time: event.timeStamp, velocity: 0, height: surface.offsetHeight };
    handle.setPointerCapture(event.pointerId);
  }

  function move(event) {
    if (event.pointerId !== drag?.id) return;
    const delta = event.clientY - drag.start;
    const time = Math.max(1, event.timeStamp - drag.time);
    drag.velocity = (event.clientY - drag.lastY) / time;
    drag.lastY = event.clientY;
    drag.time = event.timeStamp;
    if (!drag.active) {
      const across = Math.abs(event.clientX - drag.startX);
      if (Math.max(across, Math.abs(delta)) < 10) return;
      if (across >= delta) { release(); return; }
      const transform = win.getComputedStyle(drag.surface).transform;
      drag.y = transform === "none" ? 0 : new win.DOMMatrixReadOnly(transform).m42;
    }
    drag.active = true;
    drag.offset = Math.max(0, drag.y + delta);
    drag.surface.setAttribute("data-motion-dragging", "");
    drag.surface.style.transform = `translateY(${drag.offset}px)`;
  }

  function finish(event) {
    if (event.pointerId !== drag?.id) return;
    const { node, surface, offset, active, height, time, velocity } = drag;
    if (active && scope.allowed() && isInterfaceMotionTargetSafe(surface)) {
      const speed = event.timeStamp - time < 80 ? velocity : 0;
      const projected = offset + Math.max(speed, 0) * readMotion(node, "sheet").duration * 1000;
      if (event.type === "pointerup" && speed >= 0 && offset >= 24 && projected > height * .4) {
        closePaths.get(node)?.close();
      } else {
        const incoming = offset ? -speed * 440 / offset : 0;
        surface.style.setProperty("--motion-sheet-ease", sheetEase(incoming));
      }
    }
    release();
  }

  function settle() {
    release();
    for (const [node, { surface }] of closePaths) {
      surface.removeAttribute(moving);
      node.querySelector(footer)?.removeAttribute("data-motion-review-footer-ready");
    }
  }

  scope.on(doc, "focusin", sync, true);
  scope.on(doc, "toggle", sync, true);
  scope.on(doc, "pointerdown", start);
  scope.on(doc, "pointermove", move);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) scope.on(doc, type, finish);
  scope.on(win, "blur", release);
  scope.on(phone, "change", settle);
  return { open, sync, settle, destroy() {
    settle();
    for (const [node, { surface }] of closePaths) reset(node, surface);
    closePaths.clear();
    scope.destroy();
  } };
}
