// Presentation only: a message that joins the end of an open conversation arrives as one whole
// unit. Its text, and any amount in a payment request, is final from the first frame. The
// messages already there when a conversation is first shown do not move.
import { createInterfaceMotionScope } from "../../interface-motion.js";

const LOG = ".chat-log[data-key]", ITEM = ":scope > .msg";
const ARRIVE = 220, OFFSET = 8, MOST = 3;

export function installMessage(root) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  const running = new Set();
  const scope = createInterfaceMotionScope(root, {
    onChange: () => { if (!scope.allowed()) settle(); },
  });
  // Message count and the text of the last message at the last look, by conversation log.
  let known = new Map();

  function settle() {
    for (const effect of running) effect.cancel();
    running.clear();
  }

  function arrive(item) {
    if (item.matches(".memo-msg") || item.contains(doc.activeElement)
      || item.closest("[hidden],[inert],[data-motion-static]")) {
      return;
    }
    const easing = win.getComputedStyle(item).getPropertyValue("--ease").trim() || "ease-out";
    const effect = item.animate([
      { opacity: 0, transform: `translateY(${OFFSET}px)` }, { opacity: 1, transform: "none" },
    ], { duration: ARRIVE, easing, fill: "backwards" });
    running.add(effect);
    const done = () => running.delete(effect);
    effect.finished.then(done, done);
  }

  function sync() {
    const next = new Map();
    for (const log of doc.querySelectorAll(LOG)) {
      if (log.checkVisibility?.() === false) continue;
      const items = [...log.querySelectorAll(ITEM)], before = known.get(log.dataset.key);
      next.set(log.dataset.key, { count: items.length, last: items.at(-1)?.textContent });
      if (!before || !scope.allowed()) continue;
      const added = items.length - before.count;
      // A history read can put an older message in the middle: only messages after the one
      // that was last before count as new.
      if (added < 1 || added > MOST) continue;
      if (before.count && items.at(-added - 1).textContent !== before.last) continue;
      for (const item of items.slice(-added)) arrive(item);
    }
    known = next;
  }

  return { sync, settle, destroy() { settle(); scope.destroy(); } };
}
