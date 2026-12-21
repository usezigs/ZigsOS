// An isolated, in-memory product walkthrough. Never imports the wallet runtime,
// reads wallet storage, authenticates, contacts services, or submits transactions.
import { workspaceGroups, workspacePages } from "./workspace-pages.js";
import { interfaceIcon } from "./sidebar-icons.js";
import { sculptedIcon } from "./icon-objects.js";
import { qrSvg } from "./qr.js";
import { createEnterpriseWorkspace } from "./enterprise-workspace.js";
import { createBusinessWorkspace } from "./business-workspace.js";
import { createWorkspaceAccess } from "./workspace-access.js";
import { installWorkspaceValidation } from "./workspace-validation.js";

// The same presentation runs standalone or inside the authenticated wallet shell.
// The host supplies navigation and access controls; it never grants entitlements here.
export function createWorkspaceSurface(host = {}) {
function node(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
    else if (key === "checked" || key === "disabled" || key === "value") element[key] = value;
    else element.setAttribute(key, String(value));
  }
  element.append(...children.flat(Infinity).filter(value => value != null && value !== false)
    .map(value => value instanceof Node ? value : document.createTextNode(String(value))));
  return element;
}
let access = null;
const button = (label, run, primary = false, attrs = {}) => node("button", {
  type: "button", class: "ws-btn" + (primary ? " primary" : ""), onclick: event => {
    if (!attrs["data-access-internal"] && access?.restricted(label)) access.open(typeof label === "string" ? label : "Premium feature", () => run(event), event.currentTarget);
    else {
      const source = event.currentTarget, name = source.getAttribute("aria-label"), text = source.textContent;
      run(event);
      // Replacing a local view must leave keyboard users at the equivalent control.
      if (!source.isConnected && document.activeElement === document.body) {
        const replacement = [...main.querySelectorAll("button")].find(control => name
          ? control.getAttribute("aria-label") === name : control.textContent === text);
        (replacement || main.querySelector("#workspace-title"))?.focus();
      }
    }
  }, ...attrs }, label);
const link = (label, id, primary = false) => node("a", { class: "ws-btn" + (primary ? " primary" : ""), href: "#" + id }, label);
const badge = value => node("span", { class: "ws-badge" +
  (["Active", "Verified", "Completed", "Approved", "Ready", "Reconciled", "Reimbursed", "Settled", "Resolved"].includes(value) ? " good" :
    ["Needs review", "In review", "Processing", "Invited"].includes(value) ? " review" : "") }, value);
const recordSummary = (label, amount, status) => node("div", { class: "ws-record-summary" },
  node("dl", {}, node("dt", {}, label), node("dd", {}, amount)), badge(status));
const rowsByPage = new Map(workspacePages.filter(page => page.rows).map(page => [page.id, structuredClone(page.rows)]));
const approvalTerms = new WeakMap();
const drafts = new Map();
const enterprise = createEnterpriseWorkspace({ node, button, link, badge, recordSummary, inputField,
  records: rowsByPage, navigate: go, queueApproval, walletRule, ledger, render, announce, showDetail, closeDetail, panelContent, openEditor,
  afterRender: () => access?.decorate(root) });
const business = createBusinessWorkspace({ node, button, link, badge, recordSummary, records: rowsByPage,
  ledger, render, announce, showDetail, closeDetail, panelContent, exportRows, queueApproval, workflows: enterprise.workflows });
access = host.access?.({ node, button, render }) || createWorkspaceAccess({ node, button, render });
const preferences = { notifications: true, hideBalances: false, reminders: true };
let selectedPage, menuOpen = false, detailSource = null, fieldSerial = 0;
const detailMode = matchMedia("(max-width:1023px)");
const root = host.root || document.querySelector("#workspace");
root.classList.add("workspace-surface");
const validation = installWorkspaceValidation(root);
const main = node(host.integrated ? "div" : "main", { id: "workspace-main", class: "ws-main", tabindex: "-1" });
const nav = node("nav", { class: "ws-nav", id: "workspace-navigation", "aria-label": "Workspace pages" });
const menuButton = button([interfaceIcon("menu"), "Menu"], () => {
  menuOpen = !menuOpen; side.classList.toggle("open", menuOpen);
  menuButton.setAttribute("aria-expanded", String(menuOpen));
}, false, { class: "ws-btn ws-mobile-menu", "aria-expanded": "false", "aria-controls": "workspace-navigation" });
const side = node("div", { class: "ws-side" }, node("a", { class: "ws-brand", href: "#overview", "aria-label": "Zigs overview" },
  node("span", { class: "ws-brand-mark", "aria-hidden": "true" }), node("span", {}, "Zigs")), menuButton,
  node("div", { class: "ws-wallet" }, node("strong", {}, "Example company"), node("small", {}, "Operations wallet · 2 of 3")), nav,
  node("div", { class: "ws-side-foot" }, node("a", { href: "/" }, "Return to your wallet")));
root.append(host.integrated ? main : node("div", { class: "ws-shell" }, side, main));
if (host.integrated) {
  main.className = "ws-main ws-integrated-main";
  root.addEventListener("click", event => {
    const anchor = event.target.closest('a[href^="#"]');
    if (!anchor || anchor.classList.contains("ws-skip")) return;
    const id = anchor.getAttribute("href").slice(1);
    if (workspacePages.some(page => page.id === id)) { event.preventDefault(); host.navigate?.(id); }
  });
}
root.addEventListener("submit", event => access.captureSubmit(event), true);
if (!host.integrated) document.querySelector(".ws-skip").addEventListener("click", event => {
  event.preventDefault(); main.focus(); main.scrollIntoView({ block: "start" });
});
nav.addEventListener("click", event => {
  if (event.target.closest("a[aria-current]")) {
    menuOpen = false; side.classList.remove("open"); menuButton.setAttribute("aria-expanded", "false");
    root.querySelector("#workspace-title").focus();
  }
});

const toast = host.announce ? null : document.querySelector("#workspace-status");
let toastTimer = null, toastRemaining = 0, toastStarted = 0;
function pauseNotice() {
  if (toastTimer === null) return;
  clearTimeout(toastTimer);
  toastTimer = null;
  toastRemaining = Math.max(0, toastRemaining - (performance.now() - toastStarted));
}
function resumeNotice() {
  if (toast.hidden || !toastRemaining || toastTimer !== null || document.hidden
    || toast.matches(":hover,:focus-within")) return;
  toastStarted = performance.now();
  toastTimer = setTimeout(() => {
    toastTimer = null; toastRemaining = 0; toast.hidden = true;
  }, toastRemaining);
}
if (toast) {
  for (const type of ["mouseenter", "focusin"]) toast.addEventListener(type, pauseNotice);
  for (const type of ["mouseleave", "focusout"]) {
    toast.addEventListener(type, () => queueMicrotask(resumeNotice));
  }
  document.addEventListener("visibilitychange", () => document.hidden ? pauseNotice() : resumeNotice());
}
function announce(text) {
  if (host.announce) { host.announce(text); return; }
  if (!toast) return;
  pauseNotice();
  toast.textContent = text; toast.hidden = false;
  toastRemaining = 6000;
  resumeNotice();
}
function go(id) { if (host.navigate) host.navigate(id); else location.hash = id; }
function render() {
  validation.settle();
  const restoreFocus = main.contains(document.activeElement);
  const id = host.pageId || location.hash.slice(1);
  selectedPage = workspacePages.find(page => page.id === id) || workspacePages[0];
  // A translated or renamed heading must not change which sales controls are shown.
  const [, , section] = workspaceGroups.find(([, pages]) => pages.includes(selectedPage));
  const unavailable = section === "enterprise";
  access.page(section);
  if (!host.integrated) document.title = `Zigs · ${selectedPage.label} · Example workspace`;
  nav.replaceChildren(...workspaceGroups.map(([label, pages, key]) => node("details", { class: "ws-nav-group", "aria-label": label,
    open: pages.some(page => page.id === selectedPage.id) ? "open" : null },
    node("summary", {}, label, key === "enterprise" ? node("small", { class: "ws-nav-access" }, "Contact sales") : key === "business" && access.individual() ? node("small", { class: "ws-nav-access" }, "Contact sales") : null),
    pages.map(page => node("a", { href: "#" + page.id, "aria-label": page.label, title: page.label,
      "aria-current": page.id === selectedPage.id ? "page" : null }, interfaceIcon(page.icon),
    node("span", { class: "ws-nav-label" }, page.label))))));
  menuOpen = false; side.classList.remove("open"); menuButton.setAttribute("aria-expanded", "false");
  nav.scrollTop = 0;
  const notice = node("div", { class: "ws-notice" }, node("span", {}, node("strong", {}, "Example workspace"),
    "Sample funds and records reset on reload. No payments or messages are sent."), node("a", { href: "/" }, "Open wallet"));
  const actions = node("div", { class: "ws-head-actions" });
  if (access.planControl) actions.append(access.planControl());
  if (access.individual() && !unavailable) actions.append(access.upgradeControl());
  if (unavailable) actions.append(access.control());
  if (selectedPage.rows) actions.append(button([interfaceIcon("activity"), "Export CSV"], () => exportRows(selectedPage)));
  if (selectedPage.action) actions.append(button([interfaceIcon("plus"), selectedPage.action], () =>
    enterprise.primary(selectedPage) || business.primary(selectedPage) || openEditor(selectedPage), true));
  const heading = node("header", { class: "ws-head" }, node("div", {}, node("h1", { tabindex: "-1", id: "workspace-title" }, selectedPage.label),
    node("p", {}, selectedPage.description)), actions);
  const content = node("div", { id: "workspace-content" });
  main.replaceChildren(host.notice ? host.notice(selectedPage) : notice, heading, content);
  const views = { overview, send: () => composer(false), "manual-batch": () => composer(true), swap,
    messages, security, recovery, settings };
  content.append(enterprise.view(selectedPage) || business.view(selectedPage) || (views[selectedPage.id] || (() => ledger(selectedPage)))());
  if (access.businessLocked()) content.querySelector(".biz-context").textContent = "Business · Locked";
  access.decorate(root);
  if (restoreFocus && document.activeElement === document.body) root.querySelector("#workspace-title").focus();
}
function overview() {
  const assets = [
    ["zec", "Private Zcash", "Zcash · private balance", "36.00 ZEC", "$7,200.00"],
    ["sol", "Private Solana", "Solana · private balance", "48.00 SOL", "$6,000.00"],
    ["usdc", "Private USDC", "Solana · Helius Privacy Rings concept", "11,600.00 USDC", "$11,600.00"],
  ];
  const activity = rowsByPage.get("activity").slice(0, 3);
  const pending = rowsByPage.get("approvals").filter(row => row[3] === "Needs review");
  return node("div", { class: "ws-overview" },
    node("section", { class: "ws-panel ws-pad", "aria-label": "Wallet balances" },
      node("p", { class: "ws-balance-label" }, "Total value · USD"), node("p", { class: "ws-balance" }, preferences.hideBalances ? "••••••" : "$24,800.00"),
      node("div", { class: "ws-actions" }, link("Send", "send", true), button("Receive", receive), link("Swap", "swap")),
      node("div", { class: "ws-assets" }, assets.map(([asset, label, detail, amount, value]) => node("div", { class: "ws-asset" },
        node("img", { src: `/assets/${asset === "zec" ? "zcash" : asset === "sol" ? "solana" : asset}.svg`, alt: "" }),
        node("div", { class: "ws-asset-info" }, node("strong", {}, label), node("small", {}, detail)),
        node("div", { class: "ws-asset-value" }, node("strong", {}, preferences.hideBalances ? "••••" : amount), node("small", {}, preferences.hideBalances ? "••••" : value))))),
      node("small", {}, "Illustrative balances and valuations · USDC transfers require an available route.")),
    node("div", { class: "ws-overview-right" },
      node("section", { class: "ws-panel" }, node("div", { class: "ws-panel-head" }, node("div", {}, node("h2", {}, "Ready for review"), node("p", {}, pending.length + " awaiting approval")), link("View", "approvals")),
        pending.slice(0, 2).map(row => {
          const terms = approvalTerms.get(row);
          const wallet = terms?.wallet || "Operations";
          return node("div", { class: "ws-list-row" },
            node("div", {}, node("strong", {}, row[0]), node("small", {}, row[1]),
              node("small", {}, wallet + " · " + (terms?.rule || walletRule(wallet)) + " devices")),
            badge(row[3]));
        })),
      node("section", { class: "ws-panel" }, node("div", { class: "ws-panel-head" }, node("h2", {}, "Recent activity"), link("View all", "activity")),
        activity.map(row => node("div", { class: "ws-list-row" }, node("div", {}, node("strong", {}, row[0]), node("small", {}, row[2])), node("strong", {}, row[1]))))));
}
function ledger(page) {
  const rows = rowsByPage.get(page.id);
  const statuses = [...new Set(rows.map(row => row.at(-1)))];
  const body = node("tbody"), footer = node("div", { class: "ws-table-foot" });
  const search = node("input", { class: "ws-input", type: "search", oninput: update });
  const filter = node("select", { class: "ws-input", "aria-label": "Filter status", onchange: update },
    ["All statuses", ...statuses].map(label => node("option", { value: label }, label)));
  const cellClass = label => /^(amount|total|allocation|balance|limit)$/i.test(label) ? "fig" : null;
  const clear = () => {
    search.value = ""; filter.value = "All statuses";
    update(); search.focus();
  };
  function update() {
    const needle = search.value.trim().toLowerCase();
    const visible = rows.filter(row => row.join(" ").toLowerCase().includes(needle) &&
      (filter.value === "All statuses" || row.at(-1) === filter.value));
    page.filteredRows = visible;
    body.replaceChildren(...visible.map(row => node("tr", {}, row.map((value, index) => node("td", { class: cellClass(page.columns[index]) },
      node("span", { class: "ws-cell-label", "aria-hidden": "true" }, page.columns[index]),
      node("span", { class: "ws-cell-value" }, index === row.length - 1 ? badge(value) : value))),
      node("td", { class: "ws-record-action" }, button("Review", () => detail(page, row), false, { "aria-label": "Review " + row[0] })))));
    if (!visible.length) body.append(node("tr", {}, node("td", {
      colspan: page.columns.length + 1, class: "ws-empty",
    }, node("section", { class: "state-empty" },
      node("div", { class: "state-art", "aria-hidden": "true" }, sculptedIcon("activity")),
      node("h3", {}, 'No results for "' + (search.value.trim() || filter.value) + '"'),
      node("p", {}, "Check the spelling or clear the filter."),
      button("Clear filter", clear, false, { "data-access-internal": "true" })))));
    footer.textContent = `${visible.length} of ${rows.length} records`;
  }
  update();
  return node("section", { class: "ws-panel", "data-workspace-records": page.id, "aria-label": page.label + " records" },
    node("div", { class: "ws-toolbar" }, node("label", { class: "ws-search" }, "Search " + page.label.toLowerCase(), search), filter), node("div", { class: "ws-table-scroll", tabindex: "0", "aria-label": "Scrollable records" },
      node("table", { class: "ws-table" }, node("thead", {}, node("tr", {}, page.columns.map(label =>
        node("th", { scope: "col", class: cellClass(label) }, label)),
      node("th", { scope: "col" }, "Details"))), body)), footer);
}
function panelContent() { return root.querySelector("#workspace-content"); }
function showDetail(element) {
  validation.settle();
  const previous = root.querySelector("#workspace-detail");
  if (!previous?.contains(document.activeElement)) detailSource = document.activeElement;
  previous?.remove();
  const heading = element.querySelector("h2");
  if (heading) heading.id = "workspace-detail-title";
  const close = button(interfaceIcon("close"), closeDetail, false, {
    class: "ws-btn ws-detail-close", "aria-label": "Close", "data-access-internal": "true",
  });
  const attrs = { id: "workspace-detail", class: "ws-detail", tabindex: "-1",
    "aria-labelledby": heading?.id, "aria-label": heading ? null : "Record details",
    "data-utility": element.classList.contains("ws-receive") ? "" : null };
  const shell = node(detailMode.matches ? "dialog" : "section", attrs, close, element);
  shell.addEventListener("cancel", event => { event.preventDefault(); closeDetail(); });
  panelContent().append(shell);
  if (detailMode.matches) shell.showModal();
  else shell.scrollIntoView({ block: "nearest", behavior: "instant" });
  shell.focus();
  access.decorate(root);
}
function closeDetail() {
  validation.settle();
  const current = root.querySelector("#workspace-detail");
  if (current?.open) current.close();
  current?.remove();
  (detailSource?.isConnected ? detailSource : root.querySelector("#workspace-title"))?.focus();
}
function walletRule(wallet) {
  return rowsByPage.get("treasury").find(row => row[0] === wallet)?.[2] || "2 of 3";
}
function queueApproval(title, amount, terms, sourceRecord) {
  const wallet = terms?.wallet || terms?.source || "Operations";
  const rule = walletRule(wallet);
  const required = Number(rule.split(" ")[0]);
  const row = [title, amount, "0 of " + required, "Needs review"];
  rowsByPage.get("approvals").unshift(row);
  const snapshot = structuredClone({ ...terms, wallet, rule, required });
  approvalTerms.set(row, { ...snapshot, sourceRecord });
  return row;
}
function detail(page, row) {
  if (enterprise.review(page, row) || business.review(page, row)) return;
  const controls = node("div", { class: "ws-actions" });
  const status = row.at(-1);
  const transitions = {
    approvals: status === "Needs review" ? ["Record approval", "Approved"] : null, recipients: ["Verify destination", "Verified"],
    "business-recipients": ["Approve destination", "Verified"], expenses: status === "Approved" ? ["Queue reimbursement", "Needs review"] : ["Approve expense", "Approved"],
    payouts: ["Request approvals", "Needs review"], payroll: ["Request approvals", "Needs review"],
    accounting: ["Mark reconciled", "Reconciled"], "bank-payouts": ["Record approval", "Approved"],
    "company-cards": status === "Frozen" ? ["Unfreeze card", "Active"] : ["Freeze card", "Frozen"],
    team: ["Suspend access", "Suspended"], "payee-portal": ["Prepare reminder", "Invited"],
    "api-and-webhooks": ["Run delivery test", "Active"], support: ["Resolve request", "Resolved"],
    "dedicated-support": ["Add follow-up", "Open"], requests: ["Archive request", "Archived"],
    "virtual-accounts": ["Pause collections", "Paused"],
  };
  const transition = transitions[page.id];
  if (transition && !["Completed", "Reimbursed", "Settled", "Resolved", "Reconciled", "Suspended", "Archived"].includes(status)) {
    controls.append(button(transition[0], () => {
      row[row.length - 1] = transition[1];
      if (page.id === "approvals") {
        const { required = 2, sourceRecord } = approvalTerms.get(row) || {};
        row[2] = required + " of " + required;
        if (sourceRecord?.[3] === "Needs review") sourceRecord[3] = "Approved";
      }
      if (page.id === "api-and-webhooks") row[2] = "Local simulation · HTTP 200";
      render(); announce(page.id === "api-and-webhooks" ? "Example delivery recorded. No endpoint was contacted." : "Updated in this example workspace.");
    }, true));
  }
  controls.append(button("Close details", closeDetail));
  const details = node("dl", {}, page.columns.map((label, index) => node("div", {}, node("dt", {}, label), node("dd", {}, row[index]))));
  const terms = approvalTerms.get(row);
  if (terms) details.append(...[
    ["Source wallet", terms.wallet], ["Signing rule", terms.rule + " devices"],
    ...(terms.facts || []),
    ...(terms.payments || []).flatMap((payment, index) => [["Recipient " + (index + 1), payment.destination],
      ["Amount " + (index + 1), payment.amount + " " + terms.asset]]),
  ].map(([label, value]) => node("div", {}, node("dt", {}, label), node("dd", {}, value))));
  const explanation = {
    approvals: "A recorded decision belongs to this payment only. Destination and amount changes need a fresh review.",
    team: "Wallet duties control business access. Signing devices and the approval threshold are managed separately.",
    payroll: "Compensation records are restricted to the payroll team. A pay run needs an available asset route and the wallet’s approvals.",
    "company-cards": "Freezing prevents new example purchases. Monthly limits and spending categories can be reviewed before a card is created.",
    "api-and-webhooks": "This test simulates delivery on this page. Live delivery requires a verified endpoint and signing keys.",
    "virtual-accounts": "Account ownership, verification, settlement, and provider availability must be confirmed before a real account can receive funds.",
  }[page.id] || "Review this record and its current status before taking the next action.";
  showDetail(node("section", { "aria-label": "Record details" }, node("h2", {}, row[0]), node("p", { class: "ws-muted" }, explanation), details,
    node("h3", {}, "Record trail"), node("p", { class: "ws-help" }, "Created by Operations desk · Reviewed by Finance lead · Visible to assigned wallet members"), controls));
}
function inputField(label, {
  value = "", options, type = "text", required = true, multiline = false, feedback = false, ...attrs
} = {}) {
  const input = options ? node("select", { class: "ws-input", required, ...attrs }, options.map(option => node("option", { value: option, selected: option === value ? "selected" : null }, option))) :
    node(multiline || label === "Description" || label === "Agenda" ? "textarea" : "input", { class: "ws-input", value, type, required, ...attrs });
  input.id ||= "ws-field-" + ++fieldSerial;
  const note = node("span", { class: "ws-field-error", id: input.id + "-error", hidden: true });
  input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), note.id].filter(Boolean).join(" "));
  const marker = feedback ? node("span", { "data-motion-invalid-marker": "", "aria-hidden": "true", inert: true }) : null;
  if (marker) input.setAttribute("data-motion-invalid-field", "");
  const field = node("div", { class: "ws-field" }, node("label", { for: input.id }, label), input, note, marker);
  input.addEventListener("invalid", () => {
    input.setAttribute("aria-invalid", "true"); note.textContent = input.validationMessage; note.hidden = false;
  });
  input.addEventListener("input", () => {
    input.setCustomValidity(""); input.removeAttribute("aria-invalid"); note.textContent = ""; note.hidden = true;
  });
  return { field, input };
}
function openEditor(page) {
  const inputs = page.fields.map(spec => {
    const [label, ...options] = spec.split("|");
    return [label, inputField(label, { options: options.length ? options : undefined, value: drafts.get(page.id)?.[label] || "",
      type: label === "Endpoint URL" ? "url" : "text", maxlength: 240,
      feedback: page.id === "dedicated-support" && (label === "Subject" || label === "Agenda") })];
  });
  const form = node("form", { class: "ws-form", onsubmit: event => {
    event.preventDefault();
    const values = Object.fromEntries(inputs.map(([label, { input }]) => [label, input.value.trim()]));
    if (Object.values(values).some(value => !value)) return;
    const invalidNumber = inputs.find(([label, { input }]) => /amount|limit/i.test(label)
      && (!/^[0-9]+(?:\.[0-9]{1,8})?$/.test(input.value.trim()) || Number(input.value) <= 0));
    if (invalidNumber) {
      invalidNumber[1].input.setCustomValidity("Enter a positive amount using numbers and a decimal point.");
      invalidNumber[1].input.reportValidity(); return;
    }
    if (page.id === "api-and-webhooks" && !/^https:\/\//i.test(values["Endpoint URL"])) {
      inputs[0][1].input.setCustomValidity("Use an HTTPS endpoint."); inputs[0][1].input.reportValidity(); return;
    }
    drafts.set(page.id, values); editorReview(page, values);
  } }, node("div", { class: "ws-form-grid" }, inputs.map(([, value]) => value.field)),
    node("div", { class: "ws-actions" }, node("button", { type: "submit", class: "ws-btn primary" }, "Review details"),
      button("Cancel", () => { inputs.forEach(([label, { input }]) => { const draft = drafts.get(page.id) || {}; draft[label] = input.value; drafts.set(page.id, draft); }); render(); })));
  inputs.forEach(([, { input }]) => input.addEventListener("input", () => input.setCustomValidity("")));
  showDetail(node("section", {}, node("h2", {}, page.action), node("p", { class: "ws-help" }, "Review the details before saving. Invitations and requests remain local."), form));
  inputs[0]?.[1].input.focus();
}
function editorReview(page, values) {
  showDetail(node("section", { class: "ws-review" }, node("h2", {}, "Check " + page.label.toLowerCase() + " details"),
    node("dl", {}, Object.entries(values).map(([label, value]) => node("div", {}, node("dt", {}, label), node("dd", {}, value)))),
    node("div", { class: "ws-actions" }, button("Save to workspace", () => {
      const entries = Object.values(values), amount = values.Amount || values["Total amount"];
      const known = {
        team: [values["Member label"], values.Role, values.Wallet, "Invited"],
        recipients: [values.Label, values.Asset, values.Destination, "Needs review"],
        "business-recipients": [values["Company label"], values.Purpose, "Today", "Needs review"],
        requests: [values.Reference, `${values.Amount} ${values.Asset}`, "No due date", "Open"],
        treasury: [values["Wallet name"], "$0.00", values["Approval rule"], "Draft"],
        payouts: [values["Run name"], values.Recipients, `${values["Total amount"]} ${values.Asset}`, "Draft"],
        payroll: [values["Pay period"], "Not assigned", values["Total amount"], "Draft"],
        expenses: [values["Expense title"], values.Category, `${values.Amount} ${values.Currency}`, "Needs review"],
        "virtual-accounts": [values["Account label"], values.Currency, "0.00", "In review"],
        "bank-payouts": [values["Beneficiary label"], values["Payment reference"], `${values.Amount} ${values.Currency}`, "Draft"],
        "company-cards": [values["Card label"], values["Cardholder label"], values["Monthly limit"], "Draft"],
        "payee-portal": [values["Payee label"], values["Payout method"], "—", "Invited"],
        "api-and-webhooks": [values["Endpoint URL"], values.Events, "No deliveries", "Draft"],
        support: [values.Subject, values.Topic, "Today", "Open"],
        "dedicated-support": [values.Subject, "Account team", values["Preferred date"], "Open"],
      };
      rowsByPage.get(page.id).unshift(known[page.id] || [entries[0], entries[1] || "—", amount || "Today", "Draft"]);
      drafts.delete(page.id); render(); announce("Saved in this example workspace. Nothing was sent.");
    }, true), button("Edit details", () => openEditor(page)))));
}
function exportRows(page) {
  // Prevent spreadsheet formula execution even for user-entered labels.
  const cell = value => '"' + (/^[\s]*[=+@-]/.test(String(value)) ? "'" : "") + String(value).replaceAll('"', '""') + '"';
  const rows = page.filteredRows || rowsByPage.get(page.id);
  const blob = new Blob([[page.columns, ...rows].map(row => row.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), anchor = node("a", { href: url, download: "example-" + page.id + ".csv" });
  anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); announce(`Exported ${rows.length} example records.`);
}

const paymentDraft = { asset: "ZEC", batch: false, payments: [{ amount: "", recipient: "" }] };
function composer(batchPage) {
  if (batchPage) { paymentDraft.asset = "ZEC"; paymentDraft.batch = true; }
  const form = node("form", { class: "ws-form" });
  const assetChoices = node("div", { class: "ws-choice", role: "group", "aria-label": "Asset" }, ["ZEC", "SOL"].map(asset =>
    button(asset, () => { paymentDraft.asset = asset; if (asset === "SOL") paymentDraft.batch = false; redrawComposer('[aria-label="Asset"] [aria-pressed="true"]'); }, false, { "aria-pressed": String(paymentDraft.asset === asset) })));
  const batchChoices = node("div", { class: "ws-choice", role: "group", "aria-label": "Batch multiple payments" }, [false, true].map(value =>
    button(value ? "Yes" : "No", () => { paymentDraft.batch = value; redrawComposer('[aria-label="Batch multiple payments"] [aria-pressed="true"]'); }, false, {
      "aria-pressed": String(paymentDraft.batch === value), disabled: value && paymentDraft.asset === "SOL" })));
  const payments = paymentDraft.batch ? paymentDraft.payments : paymentDraft.payments.slice(0, 1);
  form.append(node("div", { class: "ws-field" }, "What do you want to send?", assetChoices),
    node("div", { class: "ws-field" }, "Batch multiple payments?", batchChoices,
      paymentDraft.asset === "SOL" ? node("small", {}, "SOL supports one recipient per payment.") : node("small", {}, "Up to eight recipients per ZEC batch.")));
  payments.forEach((payment, index) => {
    const amount = inputField("Amount" + (payments.length > 1 ? " " + (index + 1) : ""), { value: payment.amount, inputmode: "decimal", placeholder: "0.00", id: "ws-payment-amount-" + index, "aria-describedby": "ws-payment-error", pattern: paymentDraft.asset === "ZEC" ? "[0-9]+([.][0-9]{1,8})?" : "[0-9]+([.][0-9]{1,9})?", maxlength: 24 });
    const recipient = inputField("Recipient" + (payments.length > 1 ? " " + (index + 1) : ""), { value: payment.recipient, placeholder: "Destination or saved recipient label", id: "ws-payment-recipient-" + index, "aria-describedby": "ws-payment-error", maxlength: 240 });
    amount.input.addEventListener("input", () => { payment.amount = amount.input.value; });
    recipient.input.addEventListener("input", () => { payment.recipient = recipient.input.value; });
    form.append(node("div", { class: "ws-payment" }, amount.field, recipient.field,
      payments.length > 1 ? button("Remove", () => { paymentDraft.payments.splice(index, 1); redrawComposer("#ws-payment-amount-" + Math.min(index, payments.length - 1)); }, false, { "aria-label": "Remove recipient " + (index + 1) }) : null));
  });
  if (paymentDraft.batch) form.append(button("Add recipient", () => { paymentDraft.payments.push({ amount: "", recipient: "" }); redrawComposer(); root.querySelector("#ws-payment-amount-" + (paymentDraft.payments.length - 1)).focus(); }, false, { disabled: payments.length >= 8 }));
  const error = node("p", { class: "ws-error", role: "alert", id: "ws-payment-error" });
  form.append(node("p", { class: "ws-help" },
    "Check each amount and destination before requesting 2 of 3 approvals."),
    error, node("button", { class: "ws-btn primary", type: "submit" }, "Check payment"));
  form.addEventListener("input", () => { error.textContent = ""; });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const invalid = payments.findIndex(payment => !Number.isFinite(Number(payment.amount)) || Number(payment.amount) <= 0 || !payment.recipient.trim());
    if (invalid !== -1) {
      error.textContent = "Recipient " + (invalid + 1) + " needs a positive amount and a destination.";
      const field = form.querySelector("#ws-payment-" + (Number(payments[invalid].amount) > 0 ? "recipient-" : "amount-") + invalid);
      field.setCustomValidity(Number(payments[invalid].amount) > 0 ? "Enter a recipient." : "Enter an amount greater than zero.");
      field.reportValidity(); return;
    }
    const review = node("section", { class: "ws-review ws-panel ws-pad" }, node("h2", { tabindex: "-1" }, "Check payment"),
      node("p", { class: "ws-help" }, "Example destinations are not validated on a network. No funds will move."),
      node("dl", {}, payments.flatMap((payment, index) => [node("div", {}, node("dt", {}, "Recipient " + (index + 1)), node("dd", {}, payment.recipient)),
        node("div", {}, node("dt", {}, "Amount"), node("dd", {}, payment.amount + " " + paymentDraft.asset))])),
      node("p", { class: "ws-help" }, "Operations wallet · 2 of 3 approvals · Network fee requires a live quote"),
      node("div", { class: "ws-actions ws-section" }, button("Request approvals", () => {
        queueApproval(paymentDraft.batch ? `Batch · ${payments.length} recipients` : payments[0].recipient,
          payments.length === 1 ? `${payments[0].amount} ${paymentDraft.asset}` : `${payments.length} ${paymentDraft.asset} payments`,
          { wallet: "Operations", asset: paymentDraft.asset, payments: payments.map(payment => ({ destination: payment.recipient, amount: payment.amount })) });
        paymentDraft.payments = [{ amount: "", recipient: "" }]; go("approvals"); announce("Added to the example approval queue. No payment was submitted.");
      }, true), button("Edit payment", () => redrawComposer("#ws-payment-amount-0"))));
    panelContent().replaceChildren(review); review.querySelector("h2").focus();
  });
  return node("div", { class: "ws-composer" }, node("section", { class: "ws-panel" }, form),
    node("aside", {},
      node("h2", {}, "Saved destinations"), rowsByPage.get("recipients").slice(0, 2).map(row => node("p", {}, row[0], " · ", row[1])),
      node("h2", {}, "USDC"), node("p", {}, "Shown in the portfolio. Transfers need a supported shielded route.")));
  function redrawComposer(selector) {
    const content = panelContent();
    content.replaceChildren(composer(false));
    if (selector) content.querySelector(selector).focus();
  }
}
function receive() {
  const section = node("section", { class: "ws-receive", "aria-label": "Receive" }, node("h2", {}, "Receive"),
    node("p", { class: "ws-help" }, "Example identifiers only. Do not send funds to these QR codes."));
  for (const [asset, name] of [["zec", "Private ZEC address"], ["sol", "Private SOL address"]]) {
    const identifier = "zigs-example:shielded/" + asset + "/operations";
    const code = node("div", { class: "ws-qr", hidden: "hidden" });
    // qrSvg is generated locally; this markup never contains user input.
    code.innerHTML = qrSvg(identifier);
    const svg = code.querySelector("svg"), pixels = Number(svg.getAttribute("viewBox").split(" ").at(-1)) * 4;
    svg.setAttribute("width", pixels); svg.setAttribute("height", pixels);
    const qr = button("Show " + asset.toUpperCase() + " QR code", () => {
      code.hidden = !code.hidden; qr.textContent = (code.hidden ? "Show " : "Hide ") + asset.toUpperCase() + " QR code";
      qr.setAttribute("aria-expanded", String(!code.hidden));
    }, false, { "aria-expanded": "false" });
    section.append(node("section", {}, node("h3", {}, name), node("code", { class: "ws-code" }, identifier),
      node("div", { class: "ws-actions" }, button("Copy identifier", async () => {
        try { await navigator.clipboard.writeText(identifier); announce("Example identifier copied."); }
        catch { announce("Select the identifier above and copy it with your keyboard."); }
      }), qr), code));
  }
  section.append(button("Close receive", closeDetail)); showDetail(section);
}
let savedSwap = null;
function swap() {
  const amount = inputField("You send", { value: "1.00", inputmode: "decimal" });
  const from = inputField("From", { options: ["ZEC", "SOL"] });
  const to = inputField("To", { options: ["SOL", "ZEC"] });
  const error = node("p", { class: "ws-error", role: "alert" });
  const form = node("form", { class: "ws-form", onsubmit: event => {
    event.preventDefault(); const value = Number(amount.input.value);
    if (!Number.isFinite(value) || value <= 0 || from.input.value === to.input.value) {
      error.textContent = "Enter a positive amount and choose two different assets."; return;
    }
    const receiveAmount = (value * (from.input.value === "ZEC" ? 1.6 : .625)).toFixed(4);
    showDetail(node("section", { class: "ws-review" }, node("h2", {}, "Check swap"),
      node("p", { class: "ws-help" }, "Illustrative rate · not an executable quote. A live route needs a fresh quote, destination check, and fee review."),
      node("dl", {}, [["You send", amount.input.value + " " + from.input.value], ["Estimated receive", receiveAmount + " " + to.input.value],
        ["Slippage limit", "1%"], ["Destination", "Operations wallet"], ["Privacy", "Review source and destination route before funding"]].map(([key, value]) => node("div", {}, node("dt", {}, key), node("dd", {}, value)))),
      button("Save swap draft", () => {
        savedSwap = `${amount.input.value} ${from.input.value} → ${receiveAmount} ${to.input.value}`;
        panelContent().replaceChildren(swap()); announce("Example swap draft saved for this session. No quote was requested or funded.");
      }, true)));
  } }, node("div", { class: "ws-form-grid" }, from.field, to.field), amount.field,
    node("p", { class: "ws-help" }, "Example rates: 1 ZEC = 1.60 SOL. No provider is connected in this workspace."), error,
    node("button", { class: "ws-btn primary", type: "submit" }, "Review route"));
  return node("div", { class: "ws-composer" }, node("section", { class: "ws-panel" }, form), node("aside", {}, node("h2", {}, "Route review"),
    node("p", {}, "Review the deposit destination, minimum received, expiry, refund destination, and the provider’s privacy terms before funding any live swap."),
    savedSwap ? [node("h2", {}, "Saved draft"), node("p", {}, savedSwap, " · Draft")] : null,
    node("h2", {}, "Recent example swap"), node("p", {}, "2.00 ZEC → 3.20 SOL · Completed · Nov 18")));
}
const conversations = {
  "Payment reviews": [["Finance lead", "The design retainer is ready. Please check the recipient before the second approval."], ["Operations lead", "The destination matches the reviewed studio record. I’ve attached the invoice reference to the payment."]],
  "Treasury planning": [["Finance lead", "Keep the November payroll allocation in the Payroll wallet."], ["Review desk", "Reserve transfers will continue to use the 3 of 5 approval rule."]],
  "Operations": [["Operations lead", "The infrastructure renewal is in the next payout run."]],
};
let activeConversation = "Payment reviews";
function messages() {
  const feed = node("div", { class: "ws-feed", "aria-live": "polite" });
  function drawFeed() { feed.replaceChildren(...conversations[activeConversation].map(([author, text]) => node("div", { class: "ws-message" + (author === "You" ? " mine" : "") }, node("small", {}, author), text))); }
  drawFeed();
  const message = inputField("Message", { placeholder: "Write to the team…", maxlength: 2000 });
  const form = node("form", { onsubmit: event => {
    event.preventDefault(); if (!message.input.value.trim()) return;
    conversations[activeConversation].push(["You", message.input.value.trim()]); message.input.value = ""; drawFeed(); announce("Added to the example conversation. Nothing was sent.");
  } }, message.field, node("button", { class: "ws-btn primary", type: "submit" }, "Send"));
  return node("section", { class: "ws-panel ws-chat" }, node("aside", { class: "ws-chat-list", "aria-label": "Conversations" }, Object.keys(conversations).map(label =>
    button(label, () => { activeConversation = label; panelContent().replaceChildren(messages()); }, activeConversation === label))),
    node("div", { class: "ws-chat-body" }, node("h2", {}, activeConversation), node("small", {}, "3 team members · Example conversation"), feed, form));
}
function settingRow(title, text, control) {
  return node("div", { class: "ws-setting" }, node("div", {}, node("h3", {}, title), node("p", {}, text)), control);
}
function security() {
  const devices = ["Primary laptop", "Approval phone", "Offline reserve"].map((label, index) => {
    const review = () => showDetail(node("section", {}, node("h2", {}, label),
      node("p", { class: "ws-muted" }, "Example signing device. This workspace has no private keys or real device access."),
      node("ol", { class: "ws-checklist" }, node("li", {}, "Confirm the device label with its holder."),
        node("li", {}, "Compare the wallet fingerprint on each device."), node("li", {}, "Review the approval rule before replacing a device.")),
      button("Record review", () => { closeDetail(); announce("Example device review recorded."); }, true)));
    return settingRow(label, ["Last reviewed today · Device 1", "Last reviewed yesterday · Device 2", "Recovery copy held offline · Device 3"][index], button("Review device", review));
  });
  return node("div", { class: "ws-settings" }, node("section", { class: "ws-panel" },
    node("div", { class: "ws-panel-head" }, node("h2", {}, "Approval policy"), badge("2 of 3 devices")),
    settingRow("Payment approvals", "A payment requires two signing devices. Business roles do not grant signing authority.", link("Review queue", "approvals")),
    settingRow("Destination changes", "Shared recipient changes are reviewed before a payout can use them.", link("Review recipients", "business-recipients"))),
    node("section", { class: "ws-section" }, node("h2", {}, "Signing devices"), node("div", { class: "ws-panel" }, devices)),
    node("section", { class: "ws-section" }, node("h2", {}, "Recent access"), node("div", { class: "ws-panel" }, settingRow("Current browser", "Local example session · no authentication or keys loaded", badge("Active")))));
}
const recoveryChecks = new Set();
function recovery() {
  const steps = ["Store each device backup separately", "Confirm access to two signing devices", "Record the wallet fingerprint offline", "Review the recovery plan with the team"];
  const walkthrough = () => showDetail(node("section", {}, node("h2", {}, "Device recovery checklist"),
    node("ol", { class: "ws-checklist" }, ["Find the encrypted device backup and its unlock method.", "Open your real wallet’s Recovery page on the replacement device.",
      "Select the correct backup and compare the wallet fingerprint.", "Confirm access with the remaining signers before making a payment."].map(text => node("li", {}, text))),
    node("p", { class: "ws-help" }, "This walkthrough does not request or read backup files."),
    button("Finish walkthrough", () => { closeDetail(); announce("Recovery walkthrough completed."); })));
  const progress = () => recoveryChecks.size + " of " + steps.length + " checks recorded";
  const summary = node("p", { role: "status" }, progress());
  return node("div", { class: "ws-settings" }, node("section", { class: "ws-panel" },
    node("div", { class: "ws-panel-head" }, node("div", {}, node("h2", {}, "Recovery readiness"), summary)),
    steps.map((label, index) => settingRow(label, ["Keep encrypted files away from their original devices.", "The approval threshold still applies during recovery.", "Compare it before accepting a restored wallet.", "Document who holds each backup and how to reach them."][index],
      node("label", {}, node("input", { type: "checkbox", "aria-label": label, checked: recoveryChecks.has(index), onchange: event => {
        if (event.target.checked) recoveryChecks.add(index); else recoveryChecks.delete(index);
        summary.textContent = progress();
      } }), "Checked")))),
    node("section", { class: "ws-section" }, node("h2", {}, "Restore a device"), node("div", { class: "ws-panel ws-pad" },
      node("p", { class: "ws-muted" }, "A device share restores that device’s role in its original wallet. It does not replace other signers or lower the approval threshold."),
      node("div", { class: "ws-actions ws-section" }, button("Walk through recovery", walkthrough), node("a", { class: "ws-btn", href: "/" }, "Open real wallet")))));
}
function togglePreference(key, text) {
  return node("label", {}, node("input", { type: "checkbox", checked: preferences[key], onchange: event => { preferences[key] = event.target.checked; announce(text + (event.target.checked ? " enabled." : " disabled.")); } }), text);
}
function settings() {
  const theme = node("select", { class: "ws-input", "aria-label": "Theme", onchange: event => { document.documentElement.dataset.theme = event.target.value; } },
    ["dark", "light"].map(value => node("option", { value, selected: (document.documentElement.dataset.theme || "dark") === value ? "selected" : null }, value === "dark" ? "Dark" : "Light")));
  return node("div", { class: "ws-settings" }, node("section", { class: "ws-panel" },
    node("div", { class: "ws-panel-head" }, node("h2", {}, "Preferences")),
    settingRow("Appearance", "Choose a theme for this workspace.", theme),
    settingRow("Balance privacy", "Hide portfolio amounts on Overview.", togglePreference("hideBalances", "Hide balances")),
    settingRow("Approval notifications", "Illustrative example-workspace toggle only — no notifications are sent.", togglePreference("notifications", "Notifications")),
    settingRow("Recovery reminders", "Illustrative example-workspace toggle only — no reminders are scheduled.", togglePreference("reminders", "Reminders"))),
    node("section", { class: "ws-section" }, node("h2", {}, "Workspace details"), node("div", { class: "ws-panel" },
      settingRow("Example company", "Operations · Reserve · Payroll", link("Manage wallets", "treasury")),
      settingRow("Access and roles", "5 team members across three wallets.", link("Manage team", "team")),
      settingRow("Session data", "All changes are held in memory and reset when this page reloads. Your wallet storage is separate.", button("Reset example workspace", () => location.reload())))));
}
if (!host.integrated) window.addEventListener("hashchange", () => { render(); root.querySelector("#workspace-title").focus(); window.scrollTo(0, 0); });
render();
return {
  root,
  show(id) { if (host.pageId !== id) { host.pageId = id; render(); } },
  dispose() { validation.destroy(); clearTimeout(toastTimer); access.dispose?.(); root.remove(); },
};
}
if (document.documentElement.dataset.workspaceExample === "1") createWorkspaceSurface();
