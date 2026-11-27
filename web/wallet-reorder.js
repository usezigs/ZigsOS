// Presentation only. The wallets in the switcher can be put in the reader's own order: drag a
// row with a mouse or pen, or hold Alt and press the up or down arrow. The row follows the
// pointer; the rows it passes step aside. Nothing but the display order changes.
import { announce } from "./app-dom.js";
import { saveWalletOrder } from "./wallet-order.js";

const START_PX = 6, STEP_MS = 160;
const rowsOf = (menu) => [...menu.querySelectorAll(".wallet-picker-row")];
const still = (menu) => menu.ownerDocument.defaultView
  .matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)").matches;

function commit(menu, row) {
  const rows = rowsOf(menu), ids = rows.map((each) => each.dataset.walletId);
  saveWalletOrder(ids);
  // The header is kept across redraws while its list of wallets reads the same.
  const header = menu.closest("[data-wallet-options]");
  if (header) header.dataset.walletOptions = JSON.stringify(ids);
  announce(row.dataset.name + ", position " + (rows.indexOf(row) + 1) + " of " + rows.length + ".");
}

// A row that was passed moves from its old place to its new one.
function stepAside(menu, row, from) {
  if (still(menu)) return;
  const by = from - row.getBoundingClientRect().top;
  if (by) row.animate([{ translate: `0 ${by}px` }, { translate: "0 0" }],
    { duration: STEP_MS, easing: "cubic-bezier(.2,.8,.2,1)" });
}

function swap(menu, row, other) {
  const from = other.getBoundingClientRect().top;
  // The neighbour is the one that leaves the page for a moment, so `row` keeps the focus.
  if (row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) row.before(other);
  else row.after(other);
  stepAside(menu, other, from);
}

/** Alt+ArrowUp or Alt+ArrowDown on a wallet row moves it one place. Returns true when handled. */
export function moveWalletRow(event, menu) {
  const row = event.target.closest?.(".wallet-picker-row");
  if (!event.altKey || !row || !["ArrowUp", "ArrowDown"].includes(event.key)) return false;
  event.preventDefault();
  const other = event.key === "ArrowUp" ? row.previousElementSibling : row.nextElementSibling;
  if (!other) return true;
  swap(menu, row, other);
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: "nearest" });
  commit(menu, row);
  return true;
}

// The neighbour whose middle an edge of the dragged row has passed, if any. A neighbour is
// measured at its place in the list, not where its step-aside animation shows it. `row` has no
// offset of its own while this runs.
function passed(row, box) {
  const top = box.top - row.getBoundingClientRect().top + row.offsetTop;
  const middle = (each) => each.offsetTop + each.offsetHeight / 2;
  const before = row.previousElementSibling, after = row.nextElementSibling;
  if (before && top < middle(before)) return before;
  return after && top + box.height > middle(after) ? after : null;
}

export function installWalletReorder(menu) {
  const doc = menu.ownerDocument;
  let drag = null, ended = -Infinity;

  function place(event) {
    const { row } = drag;
    row.style.translate = "";
    const home = row.getBoundingClientRect();
    const bounds = menu.getBoundingClientRect();
    const top = Math.min(Math.max(event.clientY - drag.grip, bounds.top), bounds.bottom - home.height);
    // One pointer update can cross several rows; each one it has passed steps aside.
    const box = { top, height: home.height };
    for (let other = passed(row, box), left = rowsOf(menu).length; other && left > 0; left--) {
      swap(menu, row, other);
      other = passed(row, box);
    }
    row.style.translate = `0 ${top - row.getBoundingClientRect().top}px`;
  }

  // Escape puts the row back, wherever the focus is, and leaves the list open.
  function escape(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish(false);
  }

  function finish(keep) {
    const current = drag;
    if (!current) return;
    drag = null;
    doc.removeEventListener("keydown", escape, true);
    const { row, order, id } = current;
    if (row.hasPointerCapture(id)) row.releasePointerCapture(id);
    row.style.translate = "";
    delete row.dataset.dragging;
    if (!current.moving) return;
    if (!keep) {
      const held = doc.activeElement === row;
      menu.replaceChildren(...order);
      if (held) row.focus({ preventScroll: true });
    } else if (rowsOf(menu).some((each, index) => each !== order[index])) commit(menu, row);
    ended = performance.now();
  }

  menu.addEventListener("pointerdown", (event) => {
    const row = event.target.closest(".wallet-picker-row");
    if (!row || !event.isPrimary || event.button !== 0 || event.pointerType === "touch") return;
    drag = { row, id: event.pointerId, startY: event.clientY, moving: false, order: rowsOf(menu),
      grip: event.clientY - row.getBoundingClientRect().top };
  });
  menu.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    // The button was let go where this list could not see it.
    if (!(event.buttons & 1)) { finish(false); return; }
    if (!drag.moving && Math.abs(event.clientY - drag.startY) < START_PX) return;
    if (!drag.moving) {
      drag.moving = true;
      drag.row.setPointerCapture(drag.id);
      drag.row.dataset.dragging = "";
      doc.addEventListener("keydown", escape, true);
    }
    place(event);
  });
  // The release of a drag is not a choice of that wallet.
  menu.addEventListener("click", (event) => {
    if (performance.now() - ended < 60) event.stopImmediatePropagation();
  }, true);
  menu.addEventListener("pointerup", (event) => { if (drag?.id === event.pointerId) finish(true); });
  menu.addEventListener("pointercancel", () => finish(false));
  menu.addEventListener("lostpointercapture", () => finish(false));
}
