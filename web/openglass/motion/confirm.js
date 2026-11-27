import { createInterfaceMotionScope, isInterfaceMotionTargetSafe } from "../../interface-motion.js";

const copyDuration = 1600;

export function installConfirmation(root) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  const copies = new Map(), draws = new Map();
  const scope = createInterfaceMotionScope(root, { onChange: () => { if (!scope.allowed()) settle(); } });

  function clearCopy(button) {
    const copy = copies.get(button);
    if (!copy) return;
    win.clearTimeout(copy.timer);
    button.removeAttribute("data-motion-copied");
    if (copy.label?.textContent === "Copied") copy.label.textContent = copy.text;
    copies.delete(button);
  }

  function clearDraw(mark) {
    mark.removeAttribute("data-motion-draw");
    draws.get(mark)?.();
    draws.delete(mark);
  }

  function draw(mark) {
    if (!scope.allowed() || !isInterfaceMotionTargetSafe(mark) || draws.has(mark)) return;
    const finish = event => { if (event.animationName === "zigs-draw") clearDraw(mark); };
    mark.addEventListener("animationend", finish);
    mark.addEventListener("animationcancel", finish);
    draws.set(mark, () => {
      mark.removeEventListener("animationend", finish);
      mark.removeEventListener("animationcancel", finish);
    });
    mark.setAttribute("data-motion-draw", "");
  }

  function confirmCopy(button, liveRegion) {
    if (!button?.isConnected || button.ownerDocument !== doc) return;
    const current = copies.get(button);
    const label = current?.label ?? button.querySelector("[data-motion-copy-label]");
    const text = current?.text ?? label?.textContent;
    if (label) label.textContent = "Copied";
    if (liveRegion && liveRegion !== label) liveRegion.textContent = "Copied";
    win.clearTimeout(current?.timer);
    button.setAttribute("data-motion-copied", "");
    if (!current) draw(button.querySelector("[data-motion-copy-check] [data-motion-tick]"));
    copies.set(button, { label, text, timer: win.setTimeout(() => clearCopy(button), copyDuration) });
  }

  function confirmApproval(mark, { observed = false } = {}) {
    if (!mark?.isConnected || mark.ownerDocument !== doc) return;
    const alreadyApproved = mark.hasAttribute("data-motion-approved");
    mark.setAttribute("data-motion-approved", "");
    if (observed && !alreadyApproved) draw(mark.querySelector("[data-motion-tick]"));
  }

  function sync() {
    for (const mark of draws.keys()) if (!isInterfaceMotionTargetSafe(mark)) clearDraw(mark);
    for (const button of copies.keys()) if (!button.isConnected) clearCopy(button);
  }

  function settle() {
    for (const mark of draws.keys()) clearDraw(mark);
  }

  return { confirmCopy, confirmApproval, sync, settle, destroy() {
    settle();
    for (const button of copies.keys()) clearCopy(button);
    scope.destroy();
  } };
}
