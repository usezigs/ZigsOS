import { createInterfaceMotionScope, isInterfaceMotionTargetSafe } from "../../interface-motion.js";

const directions = new Set(["page", "forward", "back", "tab"]);
const documentView = ".page-view";
const directionAttribute = "data-nav";
const chrome = "[data-motion-page-header]";

export function installScreen(root) {
  const doc = root.ownerDocument ?? root;
  const scope = createInterfaceMotionScope(root, { onChange: () => { if (!scope.allowed()) settle(); } });
  let surface, keyboard = false, inputVersion = 0;

  function input(event) {
    keyboard = event.type === "keydown" || (event.type === "click" && event.detail === 0);
    const version = ++inputVersion;
    doc.defaultView.setTimeout(() => { if (version === inputVersion) keyboard = false; }, 0);
  }

  function settle() {
    surface?.removeAttribute(directionAttribute);
    surface = null;
  }

  function sync() {
    if (surface && !isInterfaceMotionTargetSafe(surface)) settle();
  }

  function navigate(view, direction = "page", event) {
    settle();
    const app = doc.getElementById("app");
    if (!scope.allowed() || !view?.matches(documentView) || view === app || !app?.contains(view)) return;
    if (event ? event.type === "keydown" || (event.type === "click" && event.detail === 0) : keyboard) return;
    surface = isInterfaceMotionTargetSafe(view) ? view : view.querySelector(chrome);
    if (!isInterfaceMotionTargetSafe(surface)) { surface = null; return; }
    surface.setAttribute(directionAttribute, directions.has(direction) ? direction : "page");
  }

  for (const name of ["pointerdown", "keydown", "click"]) scope.on(doc, name, input, true);
  scope.on(doc, "focusin", sync, true);
  return { navigate, sync, settle, destroy() { settle(); scope.destroy(); } };
}
