import { createInterfaceMotionScope, isInterfaceMotionTargetSafe } from "../../interface-motion.js";

const controls = '.btn, .icon-btn, .side-item, .tab-item, [data-press]';
const fullFace = '[data-press="primary"],[data-press="row"]';

function motionTarget(control) {
  return control.matches(fullFace) ? control : control.querySelector(":scope > .btn-face");
}

export function installPress(root) {
  const doc = root.ownerDocument ?? root;
  const host = doc.documentElement;
  let pressed, pointer;
  const scope = createInterfaceMotionScope(root, { onChange: sync });

  function sync() {
    host.toggleAttribute("data-zigs-motion", scope.allowed());
    if (pressed && (!scope.allowed() || !isInterfaceMotionTargetSafe(motionTarget(pressed)))) release();
  }

  function release(event) {
    if (event?.pointerId != null && event.pointerId !== pointer) return;
    pressed?.removeAttribute("data-motion-pointer-press");
    pressed = null;
  }

  function press(event) {
    if (!event.isPrimary || event.button !== 0 || !scope.allowed()) return;
    const control = event.target.closest?.(controls);
    if (!control || control.matches(':disabled,[aria-disabled="true"]')) return;
    const face = motionTarget(control);
    if (!isInterfaceMotionTargetSafe(face)) return;
    release();
    pressed = control;
    pointer = event.pointerId;
    control.setAttribute("data-motion-pointer-press", "");
  }

  function settle() {
    release();
    host.removeAttribute("data-zigs-motion");
  }

  scope.on(doc, "pointerdown", press, true);
  for (const type of ["pointerup", "pointercancel", "keydown"]) scope.on(doc, type, release, true);
  scope.on(doc.defaultView, "blur", release);
  sync();
  return { sync, settle, destroy() { settle(); scope.destroy(); } };
}
