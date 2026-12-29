// Motion lifecycle only. It does not access wallet state, storage or services.
import { createInterfaceMotionScope } from "./interface-motion.js";

export function guideMotion(root) {
  const doc = root.ownerDocument, win = doc.defaultView;
  if (!win) return;

  const scope = createInterfaceMotionScope(root, { onChange: syncPolicy });
  const figures = new Map();
  const observer = typeof win.IntersectionObserver === "function" ? new win.IntersectionObserver(entries => {
    const allowed = scope.allowed();
    for (const entry of entries) {
      if (!figures.has(entry.target)) continue;
      const threshold = figures.get(entry.target) ? .15 : .35;
      const visible = entry.isIntersecting && entry.intersectionRatio >= threshold;
      figures.set(entry.target, visible);
      entry.target.dataset.motionSuspended = String(!allowed || !visible);
    }
  }, { threshold: [.15, .35] }) : null;

  function syncPolicy() {
    const allowed = scope.allowed();
    if (!allowed || root.dataset.guideMotion === "false")
      root.closest(".home-how-dialog")?.classList.remove("home-how-enter");
    root.dataset.documentHidden = String(doc.hidden);
    root.dataset.guideMotion = String(allowed);
    for (const [figure, visible] of figures) figure.dataset.motionSuspended = String(!allowed || !visible);
  }

  function update() {
    for (const figure of figures.keys())
      if (!root.contains(figure)) { observer?.unobserve(figure); figures.delete(figure); }
    root.querySelectorAll(".hw-figure,.hw-journey-figure,.hw-story-figure").forEach(figure => {
      if (figures.has(figure)) return;
      figures.set(figure, false);
      figure.dataset.motionSuspended = "true";
      observer?.observe(figure);
    });
  }

  const changes = typeof win.MutationObserver === "function" ? new win.MutationObserver(update) : null;
  function watch() {
    changes?.observe(root, { childList: true, subtree: true });
    update();
  }

  syncPolicy();
  watch();
  scope.on(win, "pagehide", event => {
    observer?.disconnect();
    observer?.takeRecords();
    changes?.disconnect();
    for (const figure of figures.keys()) figure.dataset.motionSuspended = "true";
    figures.clear();
    if (!event.persisted) scope.destroy();
  });
  scope.on(win, "pageshow", watch);
}
