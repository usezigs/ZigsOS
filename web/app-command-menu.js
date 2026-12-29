// Command menu: Ctrl/Cmd+K lists the places and wallets the page already offers and
// activates the chosen control. It holds no wallet state and performs no action of its
// own. Folded Settings destinations reuse the current rail's navigation handlers.
import { interfaceIcon } from "./sidebar-icons.js";

const doc = document;
let dialog = null, input = null, list = null, tabs = null;
let commands = [], shown = [], active = 0, activeGroup = "All";

const usable = node => !node.disabled && node.getAttribute("aria-disabled") !== "true";
const words = node => node.replace(/\s+/g, " ").trim();
const parts = text => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const isEditable = target => Boolean(target && typeof target.closest === "function"
  && target.closest("input, textarea, select, [contenteditable='true'], [role='textbox']"));
// The page may rebuild a control while the menu is open, so each command finds it again.
const finder = (scope, attribute, value) => () =>
  doc.querySelector(`${scope} [${attribute}="${globalThis.CSS.escape(value)}"]`);

// The rail and the dock describe the same destinations. Retain the visible order,
// then include routes behind More, Payments and the Settings disclosure.
function destinations() {
  const selector = "[data-sidebar-nav]";
  const side = [...doc.querySelectorAll("#side-nav " + selector)];
  const dock = [...doc.querySelectorAll("#tab-bar [data-tab-bar-nav]")]
    .filter(node => node.checkVisibility() && node.dataset.tabBarNav !== "more");
  const result = new Map();
  for (const node of [...dock, ...side]) {
    const id = node.dataset.tabBarNav || node.dataset.sidebarNav;
    if (result.has(id) || !usable(node)) continue;
    if (!node.checkVisibility() && !["settings", "recovery", "recovery-files",
      "send", "requests", "swap"].includes(id)) continue;
    result.set(id, node);
  }
  return result;
}

function subpages() {
  const dropdown = doc.querySelector("#side-nav .side-dropdown");
  const button = dropdown?.querySelector('[data-sidebar-nav="settings"]');
  return button && usable(button) ? dropdown.settingsDestinations || [] : [];
}

function places() {
  const routes = destinations();
  const places = [...routes].map(([id, node]) => {
    const label = words(node.querySelector(".side-name,.tab-label")?.textContent
      ?? node.getAttribute("aria-label") ?? "");
    const alias = id === "send" ? "Send Payments" : id === "overview" ? "Home Overview" : "";
    const glyph = node.querySelector("[data-sidebar-icon]")?.dataset.icon;
    return { label, alias, glyph, group: "Go to", current: node.getAttribute("aria-current") === "page",
      find: () => destinations().get(id) };
  });
  for (const { id, label } of subpages()) {
    if (!routes.has(id)) places.push({ label, group: "Go to",
      navigate: () => subpages().find(page => page.id === id)?.open() });
  }
  return places;
}

function wallets() {
  return [...doc.querySelectorAll('#wallet-switch-menu [role="menuitemradio"]')]
    .filter(usable)
    .map(node => ({ label: words(node.dataset.name ?? ""), detail: node.dataset.relationship,
      alias: node.dataset.relationship?.split(" · ")[0],
      group: "Switch wallet", glyph: "wallet", current: node.getAttribute("aria-checked") === "true",
      find: finder("#wallet-switch-menu", "data-key", node.dataset.key ?? "") }));
}

function quickActions() {
  const actions = [];
  const priv = doc.querySelector("#zigs-privacy-mode-toggle");
  if (priv && usable(priv)) {
    const hidden = doc.documentElement.dataset.privacyMode === "hidden";
    actions.push({
      label: hidden ? "Show balances (H)" : "Hide balances (H)",
      group: "Actions", current: false,
      find: () => doc.querySelector("#zigs-privacy-mode-toggle"),
    });
  }
  const themeSel = '.side-theme-segmented button[aria-pressed="false"], '
    + '.theme-switch button[aria-pressed="false"]';
  const themeBtn = doc.querySelector(themeSel);
  if (themeBtn && usable(themeBtn)) {
    actions.push({
      label: "Switch color theme",
      group: "Actions", current: false,
      find: () => doc.querySelector(themeSel),
    });
  }
  return actions;
}

// Every typed word must begin a word of the label; earlier matches rank first.
function score(label, query) {
  const named = parts(label), terms = parts(query), typed = query.trim().toLowerCase();
  // A query of symbols only has no words, so it must appear in the label as typed.
  if (!terms.length && typed) return label.toLowerCase().includes(typed) ? 0 : -1;
  let total = 0;
  for (const term of terms) {
    const at = named.findIndex(part => part.startsWith(term));
    if (at < 0) return -1;
    total += at;
  }
  return total;
}

function option(command, index) {
  const row = doc.createElement("li");
  row.id = "command-menu-option-" + index;
  row.className = "command-menu-option";
  row.setAttribute("role", "option");
  row.setAttribute("aria-selected", index === active ? "true" : "false");
  const label = doc.createElement("span");
  label.className = "command-menu-label";
  label.textContent = command.label;
  row.append(interfaceIcon(command.glyph || "chevronRight"), label);
  if (command.group !== "Go to") {
    const group = doc.createElement("span");
    group.className = "command-menu-group";
    group.textContent = [command.group, command.detail].filter(Boolean).join(" · ");
    label.append(group);
  }
  if (command.current) {
    const mark = doc.createElement("span");
    mark.className = "command-menu-current";
    mark.textContent = "Current";
    row.append(mark);
  }
  row.addEventListener("click", () => run(index));
  row.addEventListener("pointermove", event => {
    if (event.pointerType === "mouse" && (event.movementX || event.movementY)) select(index);
  });
  return row;
}

function renderTabs() {
  if (!tabs) return;
  const groups = ["All", ...new Set(commands.map(c => c.group))];
  if (!groups.includes(activeGroup)) activeGroup = "All";
  tabs.replaceChildren(...groups.map(name => {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "command-menu-tab";
    btn.textContent = name;
    btn.setAttribute("aria-pressed", name === activeGroup ? "true" : "false");
    btn.addEventListener("click", () => {
      activeGroup = name;
      for (const tab of tabs.children) tab.setAttribute("aria-pressed", String(tab === btn));
      draw();
    });
    return btn;
  }));
}

function draw() {
  const previous = shown[active];
  const query = input.value.trim();
  const pool = activeGroup === "All"
    ? commands : commands.filter(command => command.group === activeGroup);
  const exact = query.toLowerCase();
  shown = pool.map(command => ({
    command,
    rank: score(command.label + " " + (command.alias || ""), query),
    exact: command.label.toLowerCase() === exact,
  }))
    .filter(entry => entry.rank >= 0).sort((a, b) => b.exact - a.exact || a.rank - b.rank)
    .map(entry => entry.command);
  const retained = shown.indexOf(previous);
  const exactMatch = shown[0]?.label.toLowerCase() === exact;
  active = exactMatch ? 0 : Math.max(0, retained);
  list.replaceChildren(...shown.map(option));
  list.hidden = shown.length === 0;
  dialog.querySelector(".command-menu-empty").hidden = shown.length > 0;
  mark();
}

function mark() {
  const row = list.children[active];
  if (row) input.setAttribute("aria-activedescendant", row.id);
  else input.removeAttribute("aria-activedescendant");
  if (!row) return;
  const item = row.getBoundingClientRect(), bounds = list.getBoundingClientRect();
  if (item.top < bounds.top || item.bottom > bounds.bottom)
    row.scrollIntoView({ block: "nearest" });
}

function select(index) {
  if (index === active || !shown[index]) return;
  list.children[active]?.setAttribute("aria-selected", "false");
  active = index;
  list.children[active].setAttribute("aria-selected", "true");
  mark();
}

function run(index) {
  const command = shown[index];
  if (!command) return;
  dialog.close();
  if (command.navigate) return command.navigate();
  const node = command.find();
  if (node && usable(node)) node.click();
}

function key(event) {
  // Enter that confirms text from an input method is not a choice.
  if (event.isComposing || event.keyCode === 229) return;
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step && shown.length) {
    event.preventDefault();
    select((active + step + shown.length) % shown.length);
  } else if (event.key === "Enter") {
    event.preventDefault();
    run(active);
  }
}

// The listbox uses aria-activedescendant. Only the search field and filters are Tab stops.
function cycleFocus(event) {
  if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
  const last = tabs.lastElementChild;
  const edge = event.shiftKey ? input : last;
  if (event.target !== edge) return;
  event.preventDefault();
  (event.shiftKey ? last : input).focus();
}

function build() {
  dialog = doc.createElement("dialog");
  dialog.className = "command-menu";
  dialog.setAttribute("aria-label", "Go to a section or wallet");
  input = doc.createElement("input");
  Object.assign(input, { type: "text", className: "command-menu-input", autocomplete: "off",
    spellcheck: false, placeholder: "Go to a section or wallet" });
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", "command-menu-list");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-label", "Search sections and wallets");
  list = doc.createElement("ul");
  list.id = "command-menu-list";
  list.tabIndex = -1;
  list.className = "command-menu-list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Results");
  const empty = doc.createElement("p");
  empty.className = "command-menu-empty";
  empty.setAttribute("role", "status");
  empty.textContent = "Nothing matches.";
  tabs = doc.createElement("div");
  tabs.className = "command-menu-tabs";
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Filter command categories");
  tabs.addEventListener("focusin", event => {
    event.target.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  const foot = doc.createElement("div");
  foot.className = "command-menu-foot";
  foot.setAttribute("aria-hidden", "true");
  foot.textContent = "↑↓ Navigate  ·  ↵ Open  ·  Esc Close";
  dialog.append(input, tabs, list, empty, foot);
  input.addEventListener("input", draw);
  input.addEventListener("keydown", key);
  dialog.addEventListener("keydown", cycleFocus);
  // A press on the backdrop lands on the dialog itself.
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => { if (!dialog.open) dialog.remove(); });
}

function open() {
  commands = [...places(), ...quickActions(), ...wallets()].filter(command => command.label);
  if (!commands.length) return false;
  if (!dialog) build();
  shown = [];
  activeGroup = "All";
  input.value = "";
  doc.body.append(dialog);
  dialog.showModal();
  renderTabs();
  draw();
  return true;
}

export function openCommandMenu() {
  if (dialog?.open) { dialog.close(); return true; }
  if (doc.querySelector("dialog[open], [aria-modal=true]")) return false;
  return open();
}

function isCommandShortcut(event) {
  if (event.repeat || event.altKey) return false;
  if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.shiftKey) {
    return true;
  }
  return event.key === "/" && !event.metaKey && !event.ctrlKey && !isEditable(event.target);
}

doc.addEventListener("keydown", (event) => {
  if (!isCommandShortcut(event)) return;
  if (dialog?.open) { event.preventDefault(); dialog.close(); return; }
  // Another open dialog, such as a payment review, keeps the keyboard.
  if (doc.querySelector("dialog[open], [aria-modal=true]")) return;
  if (open()) event.preventDefault();
});
