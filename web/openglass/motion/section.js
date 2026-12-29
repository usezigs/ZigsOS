// Presentation only: when the wallet shows a different section, the section arrives as one
// unit. Its text is final from the first frame. A section that shows the balance or a review,
// or that holds focus in one of its controls, does not move. Limits follow
// "Expressive allowance" in MOTION_GUIDELINES.md.
import { createInterfaceMotionScope, isInterfaceMotionTargetSafe } from "../../interface-motion.js";

const SECTION = "#app .wallet-page > .panel[id]";
// Any balance, and any amount that is not part of a list row, keeps its section still.
const STATIC = ".overview-hero,[class*=balance],[data-send-balance-status],.send-ledger,"
  + ".portfolio-value,.portfolio-chart-value,.money:not(.row-item *),.amount:not(.row-item *),"
  + ".earn-tabs,.earn-cockpit,.plan-price,.sol-review,.review-warnings,.transaction-receipt,[data-motion-static]";
const DURATION = 200, OFFSET = 6;

export function installSection(root) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  const scope = createInterfaceMotionScope(root, {
    onChange: () => { if (!scope.allowed()) settle(); },
  });
  let shown = null, target = null, effect = null;

  function settle() {
    effect?.cancel();
    effect = target = null;
  }

  function still(section) {
    const focused = doc.activeElement;
    return !isInterfaceMotionTargetSafe(section) || section.querySelector(STATIC)
      || (focused !== section && section.contains(focused));
  }

  function play(section) {
    const easing = win.getComputedStyle(section).getPropertyValue("--ease").trim() || "ease-out";
    const direction = doc.documentElement.dataset.navDir;
    const offset = direction ? `translateX(${direction === "back" ? -OFFSET : OFFSET}px)`
      : `translateY(${OFFSET}px)`;
    const started = section.animate([
      { transform: offset }, { transform: "none" },
    ], { duration: DURATION, easing });
    effect = started;
    target = section;
    const done = () => { if (effect === started) effect = target = null; };
    started.finished.then(done, done);
  }

  function sync() {
    const section = doc.querySelector(SECTION), before = shown;
    shown = section?.id ?? null;
    if (effect && section !== target) settle();
    if (!section || before === null) return;
    const changed = before !== shown;
    if (!changed && !effect) return;
    if (still(section)) { settle(); return; }
    if (changed && scope.allowed()) play(section);
  }

  // Focus that lands inside the section after it began to arrive ends the effect at once.
  scope.on(doc, "focusin", (event) => {
    const section = doc.querySelector(SECTION);
    if (effect && event.target !== section && section?.contains(event.target)) settle();
  }, true);
  return { sync, settle, destroy() { settle(); scope.destroy(); } };
}
