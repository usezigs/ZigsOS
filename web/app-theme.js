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
    bar.content = theme === "light" ? "#f5f4f1" : "#050508";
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

const THEME_MODES = [
  ["light", "Light", "M12 3v2m0 14v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41"
    + "M3 12h2m14 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"
    + "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"],
  ["dark", "Dark", "M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10Z"],
  ["device", "System", "M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9"
    + "a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 14.5v-9ZM9 20h6M12 16v4"],
];

function modeIcon(d) {
  const svg = shape("svg", {
    viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round",
    focusable: "false",
  });
  svg.append(shape("path", { d }));
  return el("span", { class: "symbol", "aria-hidden": "true" }, svg);
}

function runThemeWipe(btn, run) {
  const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  if (typeof document.startViewTransition !== "function" || reduced) return run();
  const r = btn.getBoundingClientRect();
  const root = document.documentElement;
  root.style.setProperty("--theme-ox", Math.round(r.left + r.width / 2) + "px");
  root.style.setProperty("--theme-oy", Math.round(r.top + r.height / 2) + "px");
  root.setAttribute("data-theme-wipe", "1");
  try {
    const vt = document.startViewTransition(run);
    const noop = () => {};
    vt.ready.catch(noop);
    vt.updateCallbackDone.catch(noop);
    vt.finished.catch(noop).finally(() => root.removeAttribute("data-theme-wipe"));
  } catch {
    root.removeAttribute("data-theme-wipe");
    run();
  }
}

/** Compact three-way Light / Dark / System icon toggle for the sidebar footer. */
export function themeToggleButton() {
  const group = el("div", {
    class: "side-theme-segmented", role: "group", "aria-label": "Appearance",
    id: "home-theme-switch", "data-key": "home-theme-switch",
  });
  const buttons = THEME_MODES.map(([mode, label, path]) => {
    const btn = el("button", {
      class: "side-theme-btn", type: "button", "data-theme-mode": mode,
      "aria-label": label + " appearance", title: label + " appearance",
    }, modeIcon(path));
    btn.onclick = () => runThemeWipe(btn, () => {
      apply(mode);
      try { localStorage.setItem(KEY, mode); } catch {}
      sync();
    });
    return btn;
  });
  const sync = () => {
    const current = document.documentElement.dataset.theme || "device";
    for (const btn of buttons) {
      const active = btn.dataset.themeMode === current;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
  };
  globalThis.matchMedia?.("(prefers-color-scheme: dark)")
    .addEventListener?.("change", () => {
      if (!document.documentElement.dataset.theme) sync();
    });
  group.append(...buttons);
  sync();
  return group;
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
