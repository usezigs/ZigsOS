// Presentation only. Row menu: a right-click, or the keyboard's menu key, on an Activity payment row lists what
// the row already offers. It holds no wallet state: "Open payment" is a click on the row and
// the address is the one the row shows. Shift+right-click keeps the browser's own menu.
import { computePosition, flip, offset, shift } from "@floating-ui/dom";

const ROW = ".activity-ledger .row-item[data-key]", NOTICE_MS = 1100;
const items = menu => [...menu.querySelectorAll('[role="menuitem"]')];

function item(doc, label, run) {
  // Not a button element: the material layer paints every button as its own glass surface.
  const button = doc.createElement("div");
  Object.assign(button, { className: "row-menu-item", textContent: label });
  button.setAttribute("role", "menuitem");
  button.tabIndex = -1;
  button.addEventListener("click", run);
  return button;
}

// A pointer opens the menu where it pressed; the keyboard opens it under the row.
function anchor(row, event) {
  const box = row.getBoundingClientRect(), x = event.clientX, y = event.clientY;
  const inside = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  if (!inside || (x === 0 && y === 0)) return { reference: row, placement: "bottom-start" };
  const point = { x, y, left: x, right: x, top: y, bottom: y, width: 0, height: 0 };
  return { reference: { getBoundingClientRect: () => point }, placement: "bottom-start" };
}

function move(menu, event) {
  const all = items(menu), at = all.indexOf(menu.ownerDocument.activeElement);
  const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
  if (at >= 0 && (event.key === "Enter" || event.key === " ")) { all[at].click(); return true; }
  if (next === undefined || !all.length) return false;
  all[(next + all.length) % all.length].focus();
  return true;
}

export function installRowMenu(root) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  let active = null;
  const current = opening => active === opening && opening.menu.isConnected;
  // The page may rebuild a row while the menu is open, so each action finds it again.
  const rowNow = opening => doc.querySelector(`${ROW}[data-key="${win.CSS.escape(opening.key)}"]`);

  function close(restore = false) {
    const opening = active;
    if (!opening) return;
    active = null;
    win.clearTimeout(opening.timer);
    const { menu } = opening;
    if (menu.matches(":popover-open")) menu.hidePopover();
    menu.remove();
    if (restore) rowNow(opening)?.focus();
  }

  // The result stays readable for a moment, then this opening closes by itself.
  function notice(opening, text) {
    if (!current(opening)) return;
    const { menu } = opening;
    const status = doc.createElement("p");
    status.className = "row-menu-status";
    status.setAttribute("role", "status");
    status.textContent = text;
    // The pressed item is replaced, so the menu itself keeps the focus until it closes.
    const held = menu.contains(doc.activeElement);
    menu.replaceChildren(status);
    if (held) menu.focus();
    win.clearTimeout(opening.timer);
    opening.timer = win.setTimeout(() => {
      if (current(opening)) close(menu.contains(doc.activeElement));
    }, NOTICE_MS);
  }

  async function copyAddress(opening, address) {
    if (!current(opening)) return;
    let copied = false;
    try {
      await win.navigator.clipboard.writeText(address);
      copied = true;
    } catch { /* Report the clipboard result below. */ }
    notice(opening, copied ? "Address copied" : "Could not copy the address");
  }

  function build(opening, address) {
    const { menu } = opening;
    menu.className = "row-menu";
    menu.tabIndex = -1;
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Payment");
    if ("popover" in menu) menu.setAttribute("popover", "manual");
    menu.append(
      item(doc, "Open payment", () => {
        if (!current(opening)) return;
        const row = rowNow(opening);
        close();
        row?.click();
      }),
      item(doc, "Copy recipient address", () => copyAddress(opening, address)));
  }

  async function open(row, event) {
    const address = row.querySelector("[data-address-preview]")?.dataset.addressPreview;
    // A row with nothing to add keeps the browser's own menu.
    if (!address) return;
    event.preventDefault();
    close();
    const menu = doc.createElement("div");
    const opening = { key: row.dataset.key, menu, timer: 0 };
    active = opening;
    build(opening, address);
    doc.body.append(menu);
    menu.showPopover?.();
    const { reference, placement } = anchor(row, event);
    const { x, y } = await computePosition(reference, menu, { strategy: "fixed", placement,
      middleware: [offset(4), flip({ padding: 8 }), shift({ padding: 8 })] });
    if (!current(opening)) return;
    Object.assign(menu.style, { left: x + "px", top: y + "px" });
    items(menu)[0]?.focus();
  }

  const shut = () => close();
  const listeners = [
    [doc, "contextmenu", (event) => {
      const row = event.target.closest?.(ROW);
      if (row && !event.shiftKey) void open(row, event);
      else if (!active?.menu.contains(event.target)) close();
    }, false],
    [doc, "keydown", (event) => {
      if (!active?.menu.isConnected) return;
      if (event.key === "Escape") { event.preventDefault(); close(true); }
      else if (event.key === "Tab") close(true);
      else if (move(active.menu, event)) event.preventDefault();
    }, true],
    [doc, "pointerdown", (event) => { if (!active?.menu.contains(event.target)) close(); }, true],
    [doc, "scroll", event => {
      if (active && !active.menu.contains(event.target)) close();
    }, true],
    [win, "resize", shut, false],
    [win, "blur", shut, false],
  ];
  for (const [target, type, listener, capture] of listeners)
    target.addEventListener(type, listener, capture);
  return {
    // The row left the page, so its menu has nothing to act on.
    sync() { if (active && (!current(active) || !rowNow(active))) close(); },
    settle: shut,
    destroy() {
      close();
      for (const [target, type, listener, capture] of listeners)
        target.removeEventListener(type, listener, capture);
    },
  };
}
