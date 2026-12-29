import { createInterfaceMotionScope } from "../interface-motion.js";

// The progress treatment follows the stage supplied by the native setup flow.
export function installSetupMotion(root, animate) {
  let previous = null, current = null, destroyed = false;
  const scope = createInterfaceMotionScope(root);
  const stop = scope.settle;
  const sync = () => {
    if (destroyed) return;
    scope.prune();
    const nav = root.querySelector(".dialog [data-setup-navigation]") ?? root.querySelector("[data-setup-navigation]");
    if (!nav) { stop(); previous = current = null; return; }
    if (nav === current) return;
    stop(); current = nav;
    const next = { scope: nav.dataset.setupNavigation, index: Number(nav.dataset.activeStep) };
    if (scope.allowed() && previous?.scope === next.scope && previous.index !== next.index) {
      const activeTrack = nav.querySelector("[aria-current=step] .intent-stage-track");
      const lens = nav.querySelector(".setup-progress-active");
      if (activeTrack) scope.play(animate, activeTrack, { opacity: [.55, 1],
        transform: ["scaleX(.85)", "scaleX(1)"] }, "dialog");
      else if (lens && lens.getClientRects().length) scope.play(animate, lens, { transform: [
        `translateX(${previous.index * 100}%)`, `translateX(${next.index * 100}%)`,
      ] }, "dialog");
    }
    previous = next;
  };
  sync.settle = stop;
  sync.destroy = () => {
    if (destroyed) return;
    destroyed = true;
    scope.destroy();
    previous = current = null;
  };
  return sync;
}
