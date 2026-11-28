// Optional feedback for descriptive fields in the example workspace.
import { createInterfaceMotionScope } from "./interface-motion.js";

const FIELD = ":is(input[type=text],textarea)[data-motion-invalid-field]:not([inputmode])";
const MARKER = "[data-motion-invalid-marker][aria-hidden=true][inert]";
const STATIC = "[hidden],[inert],[data-motion-static]";

export function installWorkspaceValidation(root) {
  const doc = root.ownerDocument, win = doc.defaultView;
  const scope = createInterfaceMotionScope(root, { onChange: settle });
  const pending = new Set();
  let frame = 0, active = null;

  function stop() {
    const previous = active;
    active = null;
    previous?.effect.cancel();
  }

  function settle() {
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
    pending.clear();
    stop();
  }

  function paint() {
    frame = 0;
    const field = doc.activeElement;
    const requested = pending.has(field);
    pending.clear();
    if (!requested || !scope.allowed() || field.closest(STATIC)) return;
    if (field.getAttribute("aria-invalid") !== "true" || field.validity.valid) return;
    const marker = field.parentElement.querySelector(":scope > " + MARKER);
    if (!marker?.animate || marker.previousElementSibling?.hidden) return;
    const { duration, ease } = scope.options("hover");
    if (!duration) return;
    stop();
    const effect = marker.animate([{ transform: "scale(.55)" }, { transform: "scale(1)" }], {
      duration: duration * 1000, easing: Array.isArray(ease) ? "cubic-bezier(" + ease.join(",") + ")" : ease,
    });
    active = { field, effect };
    const done = () => { if (active?.effect === effect) active = null; };
    effect.finished.then(done, done);
  }

  function invalid(event) {
    const field = event.target;
    // Capture the clean state before the native controller writes its existing reason.
    if (!event.isTrusted || !field.matches(FIELD) || !scope.allowed()) return;
    if (field.getAttribute("aria-invalid") === "true") return;
    pending.add(field);
    frame ||= win.requestAnimationFrame(paint);
  }

  function input(event) {
    if (!event.isTrusted) return;
    pending.delete(event.target);
    if (active?.field === event.target) stop();
  }

  scope.on(root, "invalid", invalid, true);
  scope.on(root, "input", input, true);
  scope.on(doc, "focusin", (event) => {
    if (active && active.field !== event.target) stop();
  });
  scope.on(win, "blur", settle);
  return { settle, destroy() { settle(); scope.destroy(); } };
}
