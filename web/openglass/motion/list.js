// Presentation only: rows of the Activity list arrive and move to their place as whole
// units. The text in a row, including its amount, is final from the first frame; nothing
// is interpolated. Limits follow "Expressive allowance" in MOTION_GUIDELINES.md.
import { createInterfaceMotionScope } from "../../interface-motion.js";

const LIST = ".activity-ledger", ROW = ".row-item[data-key]";
const STEP = 30, STAGGER = 120, ARRIVE = 120, MOVE = 240, OFFSET = 6, FAR = 400;

export function installList(root) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  const running = new Map();
  const scope = createInterfaceMotionScope(root, {
    onChange: () => { if (!scope.allowed()) settle(); },
  });
  // Row positions at the last look, by key; null while no list is on screen.
  let known = null;

  function settle() {
    for (const effect of running.values()) effect.cancel();
    running.clear();
  }

  function still(row) {
    return row.contains(doc.activeElement) || row.closest("[hidden],[inert],[data-motion-static]")
      || row.querySelector("[data-motion-static]");
  }

  function play(row, frames, timing) {
    if (still(row)) return;
    running.get(row)?.cancel();
    const easing = win.getComputedStyle(row).getPropertyValue("--ease").trim() || "ease-out";
    const effect = row.animate(frames, { easing, fill: "backwards", ...timing });
    running.set(row, effect);
    const done = () => { if (running.get(row) === effect) running.delete(row); };
    effect.finished.then(done, done);
  }

  const arrive = (row, delay, duration) => play(row, [
    { opacity: 0, transform: `translateY(${OFFSET}px)` }, { opacity: 1, transform: "none" },
  ], { delay, duration });

  function change(row, before, top) {
    if (before === undefined) arrive(row, 0, MOVE);
    else if (Math.abs(before - top) > 1 && Math.abs(before - top) < FAR) {
      play(row, [{ transform: `translateY(${before - top}px)` }, { transform: "none" }],
        { duration: MOVE });
    }
  }

  function settleUnavailableRows(list) {
    for (const [row, effect] of running) {
      if (list.contains(row) && !still(row)) continue;
      effect.cancel();
      running.delete(row);
    }
  }

  function sync() {
    const list = doc.querySelector(LIST);
    if (!list || list.checkVisibility?.() === false) { known = null; settle(); return; }
    settleUnavailableRows(list);
    const origin = list.getBoundingClientRect().top, next = new Map();
    const first = !known?.size, moving = scope.allowed();
    [...list.querySelectorAll(ROW)].forEach((row, index) => {
      const key = row.dataset.key, before = known?.get(key);
      // A row in flight reports a moved position; keep where it is heading.
      if (running.has(row) && before !== undefined) { next.set(key, before); return; }
      const top = row.getBoundingClientRect().top - origin;
      next.set(key, top);
      if (!moving) return;
      if (first) arrive(row, Math.min(index * STEP, STAGGER), ARRIVE);
      else change(row, before, top);
    });
    known = next;
  }

  // A row that receives focus is shown in full at once; its outline never waits for motion.
  scope.on(doc, "focusin", (event) => {
    for (const [row, effect] of running) if (row.contains(event.target)) effect.cancel();
  }, true);
  return { sync, settle, destroy() { settle(); scope.destroy(); } };
}
