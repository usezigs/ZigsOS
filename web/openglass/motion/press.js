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
  const clearTouch = touchFeedback(scope, doc);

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
    clearTouch();
    release();
    host.removeAttribute("data-zigs-motion");
  }

  scope.on(doc, "pointerdown", press, true);
  for (const type of ["pointerup", "pointercancel", "keydown"]) scope.on(doc, type, release, true);
  scope.on(doc.defaultView, "blur", release);
  sync();
  return { sync, settle, destroy() { settle(); scope.destroy(); } };
}

// Mobile browsers can defer :active until release. A static rim also works
// with reduced motion. Leave capture, scrolling and activation to the browser.
function touchFeedback(scope, doc) {
  let target, pointer, startX, startY;
  const controls = "#app :is(#zigs-privacy-mode-toggle,[data-key=welcome-create],[data-key=wallet-new-tile],"
    + ".overview-actions [data-motion-press],.asset-side-actions .asset-move-btn,.receive-unified button),"
    + "#tab-bar [data-tab-bar-nav],#side-nav [data-sidebar-nav]";
  const clear = event => {
    if (event?.pointerId != null && event.pointerId !== pointer) return;
    target?.removeAttribute("data-touch-press");
    target = null;
  };
  const options = { capture: true, passive: true };
  scope.on(doc, "pointerdown", event => {
    if (!event.isPrimary || event.pointerType !== "touch") return;
    clear();
    const button = event.target.closest?.(controls);
    if (!button || button.closest("[inert], :disabled, [aria-disabled=true], [aria-busy=true]")) return;
    startX = event.clientX;
    startY = event.clientY;
    target = button;
    pointer = event.pointerId;
    target.setAttribute("data-touch-press", "");
  }, options);
  scope.on(doc, "pointermove", event => {
    if (target && Math.hypot(event.clientX - startX, event.clientY - startY) > 6) clear(event);
  }, options);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture", "keydown", "visibilitychange"])
    scope.on(doc, type, clear, options);
  scope.on(doc, "scroll", clear, options);
  scope.on(doc.defaultView, "blur", clear);
  return clear;
}
