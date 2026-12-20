// Presentation only. The wallets in the switcher can be put in the reader's own order: drag a
// row with a mouse or pen, or hold Alt and press the up or down arrow. The row follows the
// pointer; the rows it passes step aside. Nothing but the display order changes.
import { createInterfaceMotionScope } from "./interface-motion.js";
import { announce } from "./app-dom.js";
import { saveWalletOrder } from "./wallet-order.js";

const START_PX = 6;
const rowsOf = menu => [...menu.querySelectorAll(".wallet-picker-row")];
let motion;

function movement(menu) {
  if (!motion) motion = createInterfaceMotionScope(menu.ownerDocument);
  return motion;
}

function translate(row, frames, { duration, ease }) {
  const easing = Array.isArray(ease) ? "cubic-bezier(" + ease.join(",") + ")" : ease;
  return row.animate(frames, { duration: duration * 1000, easing });
}

function commit(menu, row) {
  const rows = rowsOf(menu), ids = rows.map((each) => each.dataset.walletId);
  saveWalletOrder(ids);
  // The header is kept across redraws while its list of wallets reads the same.
  const header = menu.closest("[data-wallet-options]");
  if (header) header.dataset.walletOptions = JSON.stringify(ids);
  announce(row.dataset.name + ", position " + (rows.indexOf(row) + 1) + " of " + rows.length + ".");
}

// Read all visual positions before moving neighbours. The selected row stays mounted.
function displace(menu, row, neighbours, upwards) {
  const scope = movement(menu);
  const before = neighbours.map(other => other.getBoundingClientRect().top);
  scope.settle();
  if (upwards) row.after(...neighbours);
  else row.before(...neighbours);
  if (!scope.allowed()) return;
  const offsets = neighbours.map((other, i) => before[i] - other.getBoundingClientRect().top);
  neighbours.forEach((other, i) => {
    if (offsets[i]) scope.play(translate, other, {
      translate: [`0 ${offsets[i]}px`, "0 0"],
    }, "selection");
  });
}

/** Alt+ArrowUp or Alt+ArrowDown on a wallet row moves it one place. Returns true when handled. */
export function moveWalletRow(event, menu) {
  const row = event.target.closest?.(".wallet-picker-row");
  if (!event.altKey || !row || !["ArrowUp", "ArrowDown"].includes(event.key)) return false;
  event.preventDefault();
  const other = event.key === "ArrowUp" ? row.previousElementSibling : row.nextElementSibling;
  if (!other) {
    const boundary = event.key === "ArrowUp" ? "first" : "last";
    announce(row.dataset.name + " is already " + boundary + ".");
    return true;
  }
  displace(menu, row, [other], event.key === "ArrowUp");
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: "nearest" });
  commit(menu, row);
  return true;
}

export function installWalletReorder(menu) {
  const doc = menu.ownerDocument;
  let drag = null, ended = -Infinity;

  function place(event) {
    const { row, grip, offset } = drag;
    const bounds = menu.getBoundingClientRect();
    const home = row.getBoundingClientRect().top - offset;
    const height = row.offsetHeight;
    const top = Math.min(Math.max(event.clientY - grip, bounds.top), bounds.bottom - height);
    const upwards = top < home;
    const edge = top - home + row.offsetTop + (upwards ? 0 : height);
    const rows = rowsOf(menu), index = rows.indexOf(row);
    const passed = rows.filter((other, i) => {
      const middle = other.offsetTop + other.offsetHeight / 2;
      return upwards ? i < index && middle > edge : i > index && middle < edge;
    });
    if (passed.length) displace(menu, row, passed, upwards);
    const destination = passed.length ? row.getBoundingClientRect().top - offset : home;
    drag.offset = top - destination;
    row.style.translate = `0 ${drag.offset}px`;
  }

  function checkRow() {
    if (drag && (!menu.isConnected || !menu.contains(drag.row))) cancel();
  }

  function cancel() { finish(false); }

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
    current.removal?.disconnect();
    doc.removeEventListener("keydown", escape, true);
    doc.removeEventListener("visibilitychange", cancel);
    doc.defaultView.removeEventListener("blur", cancel);
    const { row, order, id } = current;
    if (row.hasPointerCapture(id)) row.releasePointerCapture(id);
    row.style.translate = "";
    delete row.dataset.dragging;
    if (!current.moving) return;
    if (!keep) {
      movement(menu).settle();
      if (!menu.isConnected || order.some(item => !menu.contains(item))) return;
      const held = doc.activeElement === row;
      menu.replaceChildren(...order);
      if (held) row.focus({ preventScroll: true });
    } else if (rowsOf(menu).some((each, index) => each !== order[index])) commit(menu, row);
    ended = performance.now();
  }

  menu.addEventListener("pointerdown", (event) => {
    const row = event.target.closest(".wallet-picker-row");
    if (!row || !event.isPrimary || event.button !== 0 || event.pointerType === "touch") return;
    movement(menu).settle();
    drag = { row, offset: 0, id: event.pointerId, startY: event.clientY, moving: false, order: rowsOf(menu),
      grip: event.clientY - row.getBoundingClientRect().top };
  });
  menu.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    // The button was let go where this list could not see it.
    if (!(event.buttons & 1)) { finish(false); return; }
    if (!drag.moving && Math.abs(event.clientY - drag.startY) < START_PX) return;
    if (!drag.moving) {
      drag.moving = true;
      drag.removal = new doc.defaultView.MutationObserver(checkRow);
      drag.removal.observe(doc.body, { childList: true, subtree: true });
      drag.row.setPointerCapture(drag.id);
      drag.row.dataset.dragging = "";
      doc.addEventListener("keydown", escape, true);
      doc.addEventListener("visibilitychange", cancel);
      doc.defaultView.addEventListener("blur", cancel);
    }
    place(event);
  });
  // The release of a drag is not a choice of that wallet.
  menu.addEventListener("click", (event) => {
    if (event.detail && performance.now() - ended < 60) event.stopImmediatePropagation();
  }, true);
  menu.addEventListener("pointerup", (event) => { if (drag?.id === event.pointerId) finish(true); });
  menu.addEventListener("pointercancel", () => finish(false));
  menu.addEventListener("lostpointercapture", () => finish(false));
}
