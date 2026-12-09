// Command menu: Ctrl/Cmd+K lists the places and wallets the page already offers and
// activates the chosen control. It holds no wallet state and performs no action of its
// own: each command is a click on the existing control, so that control's own rules apply.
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

function places() {
  const from = (scope, attribute, name) => [...doc.querySelectorAll(`${scope} [${attribute}]`)]
    .filter(node => usable(node) && node.checkVisibility() && node.getAttribute(attribute) !== "more")
    .map(node => ({ label: words(node.querySelector(name)?.textContent
      ?? node.getAttribute("aria-label") ?? ""), group: "Go to",
    current: node.getAttribute("aria-current") === "page",
    find: finder(scope, attribute, node.getAttribute(attribute)) }));
  const side = from("#side-nav", "data-sidebar-nav", ".side-name");
  // A narrow screen hides the sidebar and shows the tab bar in its place.
  return side.length ? side : from("#tab-bar", "data-tab-bar-nav", ".tab-label");
}

function wallets() {
  return [...doc.querySelectorAll('#wallet-switch-menu [role="menuitemradio"]')]
    .filter(usable)
    .map(node => ({ label: words(node.dataset.name ?? ""),
      group: "Switch wallet", current: node.getAttribute("aria-checked") === "true",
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
  row.style.setProperty("--stagger", String(Math.min(index, 12)));
  row.setAttribute("role", "option");
  row.setAttribute("aria-selected", index === active ? "true" : "false");
  const group = doc.createElement("span");
  group.className = "command-menu-group";
  group.textContent = command.group;
  const label = doc.createElement("span");
  label.className = "command-menu-label";
  label.textContent = command.label;
  row.append(group, label);
  if (command.current) {
    const mark = doc.createElement("span");
    mark.className = "command-menu-current";
    mark.textContent = "Current";
    row.append(mark);
  }
  row.addEventListener("click", () => run(index));
  row.addEventListener("pointermove", () => select(index));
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
      renderTabs();
      draw();
      input.focus();
    });
    return btn;
  }));
}

function draw() {
  const query = input.value.trim();
  const pool = activeGroup === "All"
    ? commands : commands.filter(command => command.group === activeGroup);
  shown = pool.map(command => ({ command, rank: score(command.label, query) }))
    .filter(entry => entry.rank >= 0).sort((a, b) => a.rank - b.rank)
    .map(entry => entry.command);
  active = 0;
  list.replaceChildren(...shown.map(option));
  list.hidden = shown.length === 0;
  dialog.querySelector(".command-menu-empty").hidden = shown.length > 0;
  mark();
}

function mark() {
  [...list.children].forEach((row, index) =>
    row.setAttribute("aria-selected", index === active ? "true" : "false"));
  const row = list.children[active];
  if (row) input.setAttribute("aria-activedescendant", row.id);
  else input.removeAttribute("aria-activedescendant");
  row?.scrollIntoView({ block: "nearest" });
}

function select(index) {
  if (index === active || !shown[index]) return;
  active = index;
  mark();
}

function run(index) {
  const command = shown[index];
  if (!command) return;
  dialog.close();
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
  const foot = doc.createElement("div");
  foot.className = "command-menu-foot";
  foot.setAttribute("aria-hidden", "true");
  foot.textContent = "↑↓ Navigate  ·  ↵ Open  ·  Esc Close";
  dialog.append(input, tabs, list, empty, foot);
  input.addEventListener("input", draw);
  input.addEventListener("keydown", key);
  // A press on the backdrop lands on the dialog itself.
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => dialog.remove());
}

function open() {
  commands = [...places(), ...quickActions(), ...wallets()].filter(command => command.label);
  if (!commands.length) return false;
  if (!dialog) build();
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
