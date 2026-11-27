// Presentation only: a text field that the page has just marked as wrong moves left and right
// once. The page still decides what is wrong and still writes the reason beside the field.
// A field for a number is left still, so an amount is never moved, and so is a field that is
// being typed in: a check that runs on each key press must not move the text under the caret.
import { createInterfaceMotionScope } from "../../interface-motion.js";

const FIELD = "input:is([data-key],[id]), textarea:is([data-key],[id])";
const NUMBER = "[type=number], [inputmode=decimal], [inputmode=numeric]";
const TIME = 260, STEPS = [0, -4, 4, -3, 2, 0], TYPING = 1000;

export function installInvalid(root) {
  const doc = root.ownerDocument ?? root;
  const running = new Set();
  const scope = createInterfaceMotionScope(root, {
    onChange: () => { if (!scope.allowed()) settle(); },
  });
  // Whether each field was marked wrong at the last look, by its key or id.
  let known = new Map();
  let typed = null, typedAt = 0;
  const keyOf = (field) => field.dataset?.key || field.id;
  // Only a key press of the user counts: the page also sends an input event when it puts the
  // text back into a redrawn field. The key is kept, not the node, because a redraw replaces it.
  const typing = (event) => {
    if (event.isTrusted) { typed = keyOf(event.target); typedAt = event.timeStamp; }
  };
  root.addEventListener("input", typing, true);

  function settle() {
    for (const effect of running) effect.cancel();
    running.clear();
  }

  function refuse(field) {
    if (keyOf(field) === typed && doc.defaultView.performance.now() - typedAt < TYPING) return;
    if (field.matches(NUMBER) || field.closest("[hidden],[inert],[data-motion-static]")) return;
    const effect = field.animate(STEPS.map((x) => ({ transform: `translateX(${x}px)` })),
      { duration: TIME, easing: "ease-out" });
    running.add(effect);
    const done = () => running.delete(effect);
    effect.finished.then(done, done);
  }

  function sync() {
    const next = new Map();
    for (const field of doc.querySelectorAll(FIELD)) {
      const key = keyOf(field);
      if (!key) continue;
      const wrong = field.getAttribute("aria-invalid") === "true";
      next.set(key, wrong);
      // A field seen for the first time already marked wrong is a redraw of an old error.
      if (wrong && known.get(key) === false && scope.allowed()) refuse(field);
    }
    known = next;
  }

  return { sync, settle, destroy() {
    settle(); scope.destroy(); root.removeEventListener("input", typing, true);
  } };
}
