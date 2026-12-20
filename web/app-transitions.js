// The browser reports connectivity only. A reconnect says nothing about a wallet or payment.
import { createInterfaceMotionScope } from "./interface-motion.js";

let mounted = false;

function bindConnection() {
  let clearReconnect;
  const offline = () => {
    clearTimeout(clearReconnect);
    document.documentElement.setAttribute("data-net-state", "offline");
  };
  if (globalThis.navigator?.onLine === false) offline();
  window.addEventListener("offline", offline);
  window.addEventListener("online", () => {
    clearTimeout(clearReconnect);
    document.documentElement.setAttribute("data-net-state", "reconnected");
    clearReconnect = setTimeout(() => document.documentElement.removeAttribute("data-net-state"), 900);
  });
}

function turn(icon, frames, { duration, ease }) {
  const easing = Array.isArray(ease) ? "cubic-bezier(" + ease.join(",") + ")" : ease;
  return icon.animate(frames, { duration: duration * 1000, easing });
}

export function mountTransitions() {
  if (mounted || typeof document === "undefined") return;
  mounted = true;
  bindConnection();
  if (!document.defaultView?.matchMedia) return;
  const scope = createInterfaceMotionScope(document);
  scope.on(document, "click", event => {
    const button = event.target.closest?.(
      '[data-action="retry"], .btn-retry, button[aria-label*="Refresh" i]');
    if (!button || button.matches(':disabled,[aria-disabled="true"]')) return;
    const icon = button.querySelector(".symbol, .sidebar-symbol, svg");
    if (icon) scope.play(turn, icon, { rotate: ["-90deg", "0deg"] }, "dialog");
  }, true);
}
