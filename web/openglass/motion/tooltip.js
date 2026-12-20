// Presentation only: a short label for a control that shows an icon without visible text.
// The control keeps its own accessible name; the label is hidden from assistive technology.
import { computePosition, flip, offset, shift } from "@floating-ui/dom";

const selector = ":is(button, a, summary, [role=button]):is([title], [aria-label]), "
  + "[data-tooltip], [data-address-preview]";
const SHOW_DELAY = 450, WARM_WINDOW = 400;

function textOf(target) {
  // An accessible name alone becomes a label only when the control shows no words.
  const name = target.textContent.trim() === "" ? target.getAttribute("aria-label") : "";
  return (target.dataset.addressPreview || target.dataset.tooltip || target.getAttribute("title")
    || target.dataset.tooltipTitle || name || "").trim();
}

// A control that already shows the same words does not need them again. A control named
// only by its title keeps the browser's own label, so its accessible name is never removed.
function redundant(target, text) {
  const named = target.hasAttribute("aria-label") || target.textContent.trim() !== "";
  return !text || target.textContent.trim() === text || (target.hasAttribute("title") && !named)
    || target.matches(":disabled, [aria-disabled=true], [aria-expanded=true], "
      + "details[open] > summary");
}

async function place(target, tip) {
  const { x, y, placement } = await computePosition(target, tip, {
    strategy: "fixed", placement: "top",
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
  });
  Object.assign(tip.style, { left: x + "px", top: y + "px" });
  tip.dataset.placement = placement.startsWith("top") ? "above" : "below";
}

// A shortened address shows its full form, in groups of five that are easy to compare by eye.
// Each group is its own element, so the text itself is the unchanged address.
function fill(tip, target, text) {
  const address = target.dataset.addressPreview === text;
  tip.classList.toggle("is-address", address);
  if (!address) { tip.textContent = text; return; }
  const doc = tip.ownerDocument, label = doc.createElement("span"), value = doc.createElement("span");
  label.className = "zigs-tooltip-label";
  label.textContent = "Full address";
  value.className = "zigs-tooltip-address";
  for (const group of text.match(/.{1,5}/gu)) {
    const part = doc.createElement("span");
    part.textContent = group;
    value.append(part);
  }
  tip.replaceChildren(label, value);
}

const nameOf = target => (target.getAttribute("aria-label") ?? target.textContent).trim();

function createTip(doc) {
  const tip = doc.createElement("div");
  tip.className = "zigs-tooltip";
  tip.setAttribute("aria-hidden", "true");
  if ("popover" in tip) tip.setAttribute("popover", "manual");
  return tip;
}

export function installTooltip(root) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  const hover = win.matchMedia("(hover: hover) and (pointer: fine)");
  let tip = null, current = null, timer = 0, lastHidden = -Infinity;

  // The browser draws its own label for `title`; hold the text aside while ours is shown.
  function holdTitle(target) {
    const title = target.getAttribute("title");
    if (title === null) return;
    target.dataset.tooltipTitle = title;
    target.removeAttribute("title");
    // A title beside a name is the control's description; keep it for assistive technology.
    if (target.matches("[aria-description], [aria-describedby]") || title === nameOf(target)) return;
    target.setAttribute("aria-description", title);
    target.dataset.tooltipDescribed = "";
  }

  function restoreTitle(target) {
    const title = target.dataset.tooltipTitle;
    if (title === undefined) return;
    delete target.dataset.tooltipTitle;
    if ("tooltipDescribed" in target.dataset) {
      delete target.dataset.tooltipDescribed;
      target.removeAttribute("aria-description");
    }
    if (!target.hasAttribute("title")) target.setAttribute("title", title);
  }

  function hide() {
    win.clearTimeout(timer);
    if (!current) return;
    restoreTitle(current);
    current = null;
    lastHidden = win.performance.now();
    tip.classList.remove("is-open");
    if (tip.matches?.(":popover-open")) tip.hidePopover();
    tip.remove();
  }

  function reset() {
    hide();
    lastHidden = -Infinity;
  }

  function show(target, hovered) {
    const text = textOf(target);
    if (!target.isConnected || redundant(target, text)) return;
    tip ??= createTip(doc);
    fill(tip, target, text);
    // Only a pointer makes the browser draw `title`. On keyboard focus it stays in place,
    // because it may be the control's description for assistive technology.
    if (hovered) holdTitle(target);
    current = target;
    doc.body.append(tip);
    tip.showPopover?.();
    void place(target, tip).then(() => {
      if (current === target) tip.classList.add("is-open");
    });
  }

  function request(target, immediate) {
    if (target === current) return;
    hide();
    const warm = win.performance.now() - lastHidden < WARM_WINDOW;
    if (immediate || warm) show(target, !immediate);
    else timer = win.setTimeout(() => show(target, true), SHOW_DELAY);
  }

  const targetOf = event => event.target.closest?.(selector) ?? null;
  const listeners = [
    ["pointerover", (event) => {
      const target = targetOf(event);
      if (!target || event.pointerType !== "mouse" || !hover.matches) return;
      // Already shown from the keyboard: stop the browser adding its own label on hover.
      if (target === current) holdTitle(target);
      else request(target, false);
    }],
    ["pointerout", (event) => {
      // The shown control may no longer match the selector while its title is held aside.
      const target = current?.contains(event.target) ? current : targetOf(event);
      if (target && !target.contains(event.relatedTarget)) hide();
    }],
    ["focusin", (event) => {
      const target = targetOf(event);
      if (target?.matches(":focus-visible")) request(target, true);
    }],
    ["focusout", reset],
    ["visibilitychange", reset],
    ["pointerdown", hide],
    ["keydown", (event) => { if (event.key === "Escape") hide(); }],
    ["scroll", hide],
    // A disclosure opened from the keyboard; the label's own popover also fires this event.
    ["toggle", (event) => { if (event.target === current?.parentElement) hide(); }],
  ];
  for (const [type, listener] of listeners) doc.addEventListener(type, listener, true);

  return {
    sync() {
      if (current && (!current.isConnected || redundant(current, textOf(current)))) hide();
    },
    settle: reset,
    destroy() {
      hide();
      for (const [type, listener] of listeners) doc.removeEventListener(type, listener, true);
    },
  };
}
