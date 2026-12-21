// Wallet context presentation only. Selection delegates to the existing application action.
import { icon } from "./app-icons.js";
import { el, netBadge, walletRelationship } from "./app-dom.js";
import { positionOverviewPopover } from "./overview-popover.js";
import { walletMark } from "./app-wallet-art.js";
import { effectiveWalletPlan, plansFeatureEnabled } from "./app-plan-state.js";
import { installWalletReorder, moveWalletRow } from "./app-wallet-reorder.js";

const options = (picker) => [...picker.querySelectorAll('[role="menuitemradio"]')];

function navigate(event, panel, trigger, typing) {
  const rows = options(panel), at = rows.indexOf(panel.ownerDocument.activeElement);
  if (!rows.length || event.key === "Escape" || event.key === "Tab") return;
  let next;
  if (event.key === "ArrowDown") next = (at + 1) % rows.length;
  else if (event.key === "ArrowUp") next = (at <= 0 ? rows.length : at) - 1;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = rows.length - 1;
  else if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey
    && event.key !== " ") {
    const now = Date.now(), letter = event.key.toLocaleLowerCase();
    typing.value = now - typing.at < 700 ? typing.value + letter : letter;
    typing.at = now;
    const prefix = [...typing.value].every((key) => key === letter) ? letter : typing.value;
    const start = prefix.length > 1 ? Math.max(0, at) : at + 1;
    const match = predicate => rows.findIndex((_, i) =>
      predicate(rows[(start + i) % rows.length].dataset.name.toLocaleLowerCase()));
    next = match(name => name.startsWith(prefix));
    if (next < 0) next = match(name => name.split(/\s+/).some(word => word.startsWith(prefix)));
    next = next < 0 ? undefined : (start + next) % rows.length;
  }
  if (next === undefined) return;
  event.preventDefault();
  if (!panel.matches(":popover-open")) panel.showPopover({ source: trigger });
  rows[next].focus({ preventScroll: true });
  rows[next].scrollIntoView({ block: "nearest" });
}

export function walletSwitcher(wallets, current, pick, { compact = false } = {}) {
  const typing = { value: "", at: 0 };
  const panelID = "wallet-switch-menu";
  const trigger = el("button", { type: "button", class: "wallet-picker-trigger",
    "aria-label": "Switch wallet", "aria-haspopup": "menu", "aria-describedby": "wallet-switch-name",
    "data-key": "wallet-switch-trigger", popovertarget: panelID },
    compact ? null : walletMark(current, 32),
    el("span", { class: "wallet-picker-name", id: "wallet-switch-name" }, current.name,
      !compact && plansFeatureEnabled()
        ? el("span", { class: "wallet-plan-type" }, effectiveWalletPlan(current).label) : null),
    el("span", { class: "wallet-picker-chevron", "aria-hidden": "true",
      "data-floating-chevron": "" }, icon("chevronDown")));
  const close = () => {
    panel.hidePopover();
    trigger.focus({ preventScroll: true });
  };
  const dismiss = el("button", { class: "wallet-picker-close", type: "button",
    "aria-label": "Close wallet switcher", onclick: close }, icon("close"));
  const menu = el("div", { class: "wallet-picker-menu", role: "menu", "aria-label": "Your wallets" },
  wallets.map((wallet) => {
    const selected = wallet.id === current.id;
    const relationship = walletRelationship(wallet);
    const rule = Number.isInteger(wallet.t) && Number.isInteger(wallet.n)
      && wallet.t > 0 && wallet.t <= wallet.n
      ? wallet.t + " of " + wallet.n + (wallet.n === 1 ? " device" : " devices") + " required"
      : "Approval rule unavailable";
    return el("button", { class: "wallet-picker-row", type: "button", role: "menuitemradio",
      "aria-checked": String(selected), tabindex: "-1", autofocus: selected, "data-name": wallet.name,
      "data-key": "wallet-option-" + wallet.id, "data-wallet-id": wallet.id,
      "data-relationship": relationship || null, onclick: (event) => {
        close();
        if (!selected) pick(wallet.id, event);
      } }, walletMark(wallet, 32), el("span", { class: "wallet-picker-copy" },
    el("span", { class: "wallet-picker-title" }, wallet.name),
    plansFeatureEnabled() ? el("span", { class: "wallet-plan-type" }, effectiveWalletPlan(wallet).label) : null,
    el("span", { class: "wallet-picker-meta" }, netBadge(wallet),
      el("span", {}, rule),
      relationship ? el("strong", {}, relationship) : null)),
    selected ? el("span", { class: "wallet-picker-selected" },
      el("span", { "aria-hidden": "true" }, "✓ "), "Current") : null);
  }));
  const panel = el("div", { id: panelID, class: "wallet-picker-panel utility-popover" },
    el("div", { class: "wallet-picker-label" }, el("strong", {}, "Your wallets"), dismiss), menu,
    el("p", { class: "wallet-picker-hint" }, "Type the start of any word in a wallet name. Drag or use Alt + ↑ or ↓ to reorder."));
  installWalletReorder(menu);
  positionOverviewPopover(trigger, panel, { align: "start", maxHeight: 420, gap: 8, close: false });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "Tab") {
      close();
      return;
    }
    if (!moveWalletRow(event, menu)) navigate(event, panel, trigger, typing);
  });
  trigger.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp")
      navigate(event, panel, trigger, typing);
  });
  panel.addEventListener("toggle", (event) => {
    typing.value = ""; typing.at = 0;
    if (event.newState !== "open" || !panel.isConnected || menu.contains(panel.ownerDocument.activeElement)) return;
    const preferred = options(panel).find((row) => row.getAttribute("aria-checked") === "true");
    (preferred || dismiss).focus({ preventScroll: true });
  });
  return el("div", { class: "wallet-switcher" + (compact ? " wallet-switcher-compact" : "") },
    el("h1", { class: "wallet-picker-heading", "aria-label": current.name,
      "data-key": compact ? "wallet-entry-title" : null, tabindex: compact ? "-1" : null }, trigger), panel);
}
