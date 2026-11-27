// Presentation only. Swipe actions: on a touch screen, a row pulled to the left uncovers one action
// that the row already offers as a visible button. Pressing it is a click on that button, so the
// row's own confirmation still decides. The swipe itself never changes, sends or removes anything.
const ROWS = [
  { row: ".recipient-card[data-recipient]", trigger: '[data-key^="recipient-remove-"]', label: "Remove" },
];
const WIDTH = 96, START = 8, FLICK = 0.35;
let doc = null, drag = null, opened = null;

const ruleFor = (row) => ROWS.find((rule) => row.matches(rule.row));
const still = () => doc.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches;

function place(row, x, settle) {
  row.style.transition = settle && !still() ? "transform 220ms cubic-bezier(.2,.8,.2,1)" : "none";
  row.style.transform = x ? `translateX(${x.toFixed(1)}px)` : "";
}

function shut(row = opened, settle = true) {
  if (!row) return;
  if (opened === row) opened = null;
  row.removeAttribute("data-swipe");
  place(row, 0, settle);
  const action = row.querySelector(":scope > .swipe-action");
  if (!action) return;
  if (!settle || still() || !row.isConnected) action.remove();
  else doc.defaultView.setTimeout(() => { if (!row.hasAttribute("data-swipe")) action.remove(); }, 240);
}

function uncover(row, rule) {
  let action = row.querySelector(":scope > .swipe-action");
  if (action) return;
  // Not a button element: the material layer paints every button as its own glass surface.
  // Hidden from assistive technology because the row's visible button already offers the action.
  action = doc.createElement("div");
  action.className = "swipe-action";
  action.textContent = rule.label;
  action.setAttribute("aria-hidden", "true");
  action.addEventListener("click", () => {
    const button = row.querySelector(rule.trigger);
    shut(row, false);
    button?.click();
  });
  row.append(action);
  row.setAttribute("data-swipe", "");
}

function down(event) {
  if (event.pointerType === "mouse" || !event.isPrimary) return;
  const row = event.target.closest?.(ROWS.map((rule) => rule.row).join(","));
  if (opened && opened !== row) shut();
  if (!row || event.target.closest(".swipe-action")) return;
  const rule = ruleFor(row);
  // A row that shows its confirmation has no action button to uncover.
  if (!row.querySelector(rule.trigger)) return;
  drag = { row, rule, id: event.pointerId, x: event.clientX, y: event.clientY,
    from: opened === row ? -WIDTH : 0, at: 0, moved: false, lastX: event.clientX, lastT: event.timeStamp, speed: 0 };
}

function move(event) {
  if (!drag || event.pointerId !== drag.id) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (!drag.moved) {
    if (Math.abs(dy) > START && Math.abs(dy) >= Math.abs(dx)) { drag = null; return; }
    if (Math.abs(dx) < START) return;
    if (!drag.row.isConnected) { drag = null; return; }
    drag.moved = true;
    uncover(drag.row, drag.rule);
    try { drag.row.setPointerCapture(drag.id); } catch { /* The pointer may already be gone. */ }
  }
  const dt = event.timeStamp - drag.lastT;
  if (dt > 0) drag.speed = (event.clientX - drag.lastX) / dt;
  drag.lastX = event.clientX; drag.lastT = event.timeStamp;
  let x = Math.min(0, drag.from + dx);
  // Past the action the row follows at a fifth of the distance.
  if (x < -WIDTH) x = -WIDTH + (x + WIDTH) * 0.2;
  drag.at = x;
  place(drag.row, x, false);
}

function up(event) {
  if (!drag || event.pointerId !== drag.id) return;
  const { row, moved, at, speed } = drag;
  drag = null;
  if (!moved) return;
  const open = event.type === "pointerup" && row.isConnected
    && (speed < -FLICK || (speed <= FLICK && at < -WIDTH / 2));
  if (!open) { shut(row); return; }
  opened = row;
  place(row, -WIDTH, true);
}

export function installSwipe(root) {
  doc = root.ownerDocument ?? root;
  const win = doc.defaultView;
  // A swipe must not also press the control under the finger.
  const click = (event) => {
    if (opened && !event.target.closest?.(".swipe-action")) {
      const inside = opened.contains(event.target);
      shut();
      if (inside) { event.preventDefault(); event.stopPropagation(); }
    }
  };
  // Once a sideways pull is recognised, the browser must not also treat it as a scroll.
  const touch = (event) => { if (drag?.moved && event.touches.length === 1 && event.cancelable) event.preventDefault(); };
  const key = (event) => { if (event.key === "Escape" && opened) shut(); };
  const scroll = () => { if (opened && !drag) shut(); };
  const listeners = [[doc, "pointerdown", down, true], [doc, "pointermove", move, true],
    [doc, "pointerup", up, true], [doc, "pointercancel", up, true], [doc, "click", click, true], [doc, "touchmove", touch, { capture: true, passive: false }],
    [doc, "keydown", key, true], [win, "scroll", scroll, { capture: true, passive: true }],
    [win, "resize", scroll, false]];
  for (const [target, type, run, options] of listeners) target.addEventListener(type, run, options);
  return {
    sync() { if (opened && !opened.isConnected) opened = null; },
    settle() { shut(opened, false); },
    destroy() {
      shut(opened, false); drag = null;
      for (const [target, type, run, options] of listeners) target.removeEventListener(type, run, options);
    },
  };
}
