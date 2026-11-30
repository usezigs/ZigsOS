// The appearance of the page: the device setting (the default), Dark or Light. The choice stays
// in this browser only. It sets data-theme on the root element, which design-system.css reads;
// no attribute means the device setting. theme.js applies a saved choice before the first paint.
import { el } from "./app-dom.js";

const KEY = "zf-theme";
const CHOICES = [["device", "System"], ["light", "Light"], ["dark", "Dark"]];

function apply(theme) {
  const root = document.documentElement;
  if (theme === "dark" || theme === "light") root.dataset.theme = theme;
  else delete root.dataset.theme;
  // The browser bar follows the choice: index.html holds the two colours of the device setting,
  // and a chosen appearance puts its own page colour (--bg) before them.
  document.head.querySelector("meta[name=theme-color][data-chosen]")?.remove();
  if (root.dataset.theme) {
    const bar = document.createElement("meta");
    bar.name = "theme-color";
    bar.content = theme === "light" ? "#f5f4f1" : "#0c0c0c";
    bar.dataset.chosen = "";
    document.head.prepend(bar);
  }
}

/** The Appearance select: a change applies at once and stays in this browser. */
export function themeChoice() {
  const now = document.documentElement.dataset.theme || "device";
  const change = (ev) => {
    apply(ev.target.value);
    try { localStorage.setItem(KEY, ev.target.value); } catch {}
  };
  if (globalThis.zigsGlass) return globalThis.zigsGlass.select({
    id: "settings-appearance", value: now, onchange: change,
  }, "Appearance", CHOICES.map(([value, label]) => ({ value, label })));
  return el("label", { class: "field" }, el("span", {}, "Appearance"),
    el("select", { class: "input", "aria-label": "Appearance", onchange: change },
      CHOICES.map(([value, label]) => el("option", { value, selected: now === value }, label))));
}

const effectiveDark = () => {
  const saved = document.documentElement.dataset.theme;
  if (saved === "dark") return true;
  if (saved === "light") return false;
  return !!globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches;
};

/** Compact light/dark mode switch for the homepage masthead. */
export function themeToggleButton() {
  const label = el("span", { class: "home-theme-label" });
  const btn = el("button", {
    class: "btn ghost sm home-theme-switch", type: "button",
    id: "home-theme-switch", "data-key": "home-theme-switch",
  }, themeMark(), label);
  const sync = () => {
    const dark = effectiveDark();
    label.textContent = dark ? "Dark" : "Light";
    btn.setAttribute("aria-pressed", String(dark));
    const tip = dark ? "Switch to light mode" : "Switch to dark mode";
    btn.setAttribute("aria-label", tip);
    btn.title = tip;
  };
  btn.onclick = () => {
    const next = effectiveDark() ? "light" : "dark";
    apply(next);
    try { localStorage.setItem(KEY, next); } catch {}
    sync();
  };
  sync();
  return btn;
}

const SVG = "http://www.w3.org/2000/svg";
const shape = (name, attrs) => {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
};

/** A sun in the light appearance and a crescent in the dark one. settings-experience.css turns
 *  one into the other from the root attribute and the device setting; nothing here keeps state. */
export function themeMark() {
  const svg = shape("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": "1.5", "stroke-linecap": "round", focusable: "false" });
  const mask = shape("mask", { id: "theme-mark-mask" });
  mask.append(shape("rect", { width: "24", height: "24", fill: "#fff", stroke: "none" }),
    shape("circle", { class: "theme-mark-cut", cx: "17", cy: "7", r: "7", fill: "#000",
      stroke: "none" }));
  const rays = shape("g", { class: "theme-mark-rays" });
  for (let turn = 0; turn < 360; turn += 45) {
    rays.append(shape("path", { d: "M12 2.5v2", transform: `rotate(${turn} 12 12)` }));
  }
  svg.append(mask, shape("circle", { class: "theme-mark-disc", cx: "12", cy: "12", r: "4.5",
    fill: "currentColor", stroke: "none", mask: "url(#theme-mark-mask)" }), rays);
  return el("span", { class: "symbol theme-mark", "aria-hidden": "true" }, svg);
}
