// Provider-inspired journeys, held entirely in page memory. No SDKs, credentials,
// wallet state, network clients, or fundable payment identifiers belong here.
import { sculptedIcon } from "./icon-objects.js";
import { interfaceIcon } from "./sidebar-icons.js";

const money = (amount, currency = "USD") => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
const field = (name, label, options = {}) => ({ name, label, ...options });
const amountField = (name, label, value) => field(name, label, { type: "number", min: ".01", max: "10000000", step: ".01", value });

function trackCardEngraving(event) {
  if (event.pointerType !== "mouse" || document.hidden ||
      !matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (forced-colors: none)").matches) return;

  const scene = event.currentTarget;
  const bounds = scene.getBoundingClientRect();
  const centered = (point, edge, size) => Math.max(-1, Math.min(1, (point - edge) / size * 2 - 1));
  scene.style.setProperty("--ent-engraving-x", 4 * centered(event.clientX, bounds.left, bounds.width) + "px");
  scene.style.setProperty("--ent-engraving-y", 3 * centered(event.clientY, bounds.top, bounds.height) + "px");
  scene.dataset.tracking = "";
}

function resetCardEngraving({ currentTarget: scene }) {
  delete scene.dataset.tracking;
  scene.style.removeProperty("--ent-engraving-x");
  scene.style.removeProperty("--ent-engraving-y");
}
export function createEnterpriseWorkspace(api) {
  const { node: h, button, link, badge, recordSummary, records, ledger, render, announce, showDetail, closeDetail, panelContent, openEditor } = api;
  const cardInfo = new WeakMap(), bankPayoutTerms = new WeakMap();
  let selectedCard = records.get("company-cards")[0], cardTab = "Transactions";
  const accounts = [
    { label: "USD collections", currency: "USD", rail: "ACH · Domestic wire", end: "1024", received: 18420, settled: 18120, pending: 300, wallet: "Operations", status: "Active" },
    { label: "EUR collections", currency: "EUR", rail: "SEPA", end: "2048", received: 9600, settled: 9600, pending: 0, wallet: "Reserve", status: "Active" },
  ];
  let selectedAccount = accounts[0];
  const transactions = [
    { merchant: "Design tools", category: "Software", date: "Nov 22, 10:42", amount: 49, status: "Settled", receipt: "INV-1204", card: "Software · Example 4242" },
    { merchant: "Cloud infrastructure", category: "Software", date: "Nov 21, 16:18", amount: 240, status: "Pending", receipt: "Missing", card: "Software · Example 4242" },
    { merchant: "Team workspace", category: "Software", date: "Nov 20, 09:30", amount: 96, status: "Settled", receipt: "INV-1188", card: "Software · Example 4242" },
    { merchant: "Online equipment", category: "Equipment", date: "Nov 19, 12:04", amount: 129, status: "Declined", receipt: "Not required", card: "Software · Example 4242" },
    { merchant: "Rail booking", category: "Travel", date: "Nov 21, 08:20", amount: 184, status: "Settled", receipt: "INV-1172", card: "Travel · Example 8080" },
  ];
  const deliveries = [
    ["Rain", "card.transaction.authorized", "Today, 10:42:03", "Delivered", "evt_example_1042"],
    ["Bridge", "virtual_account.activity.updated", "Today, 10:39:18", "Delivered", "evt_example_1039"],
    ["Rain", "card.updated", "Today, 09:15:42", "Delivered", "evt_example_0915"],
    ["Bridge", "transfer.updated", "Yesterday, 16:12:09", "Retrying", "evt_example_1612"],
  ];
  const policies = [
    ["Receipt required above $75", item => item.amount > 75],
    ["Second approval above $1,000", item => item.amount > 1000],
    ["Block cash withdrawals", item => item.category === "Cash"],
  ];
  const enabledRules = new Set(policies.map(([rule]) => rule));
  let eventFilter = "All events";
  const meta = row => {
    if (!cardInfo.has(row)) cardInfo.set(row, { type: "Virtual", purpose: row[0].split(" · ")[0],
      holder: row[1], limit: Number(row[2].replace(/[^\d.]/g, "")) || 2000, transaction: 500, category: row[0].startsWith("Travel") ? "Travel" : "Software",
      online: true, international: true, singleUse: false, spent: row[0].startsWith("Software") ? 784 : 184,
      end: row[0].match(/\d{4}/)?.[0] || "9012" });
    return cardInfo.get(row);
  };
  const panel = (title, subtitle, children, action) => h("section", { class: "ws-panel ent-section" },
    h("div", { class: "ws-panel-head" }, h("div", {}, h("h2", {}, title), subtitle ? h("p", {}, subtitle) : null), action), children);
  const rows = entries => h("dl", { class: "ent-facts" }, entries.map(([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, value))));
  const intro = (provider, detail, icon) => h("div", { class: "ent-provider" }, sculptedIcon(icon),
    h("div", {}, h("strong", {}, provider), h("p", {}, detail)), h("span", { class: "ent-environment" }, "Integration example"));
  const localSaved = text => { render(); announce(text + " Saved only in this example workspace."); };
  function table(headers, values, review) {
    return h("div", { class: "ws-table-scroll", tabindex: "0", "aria-label": "Scrollable records" }, h("table", { class: "ws-table ent-table" },
      h("thead", {}, h("tr", {}, headers.map(label => h("th", { scope: "col" }, label)), review ? h("th", { scope: "col" }, "Details") : null)),
      h("tbody", {}, values.map((row, index) => h("tr", {}, row.map((value, column) => h("td", {},
        h("span", { class: "ws-cell-label", "aria-hidden": "true" }, headers[column]), h("span", { class: "ws-cell-value" }, value))),
      review ? h("td", { class: "ws-record-action" }, button("View", () => review(index), false, { "aria-label": "View " + (typeof row[0] === "string" ? row[0] : "record " + (index + 1)) })) : null)))));
  }
  function cardVisual(row, compact = false) {
    const card = meta(row), frozen = row.at(-1) === "Frozen";
    const description = `Example ${card.purpose} ${card.type.toLowerCase()} card ending ${card.end}${frozen ? ", frozen" : ""}. Cannot be used to pay.`;
    const engraving = compact ? {} : {
      "data-card-engraving": "",
      onpointermove: trackCardEngraving,
      onpointerleave: resetCardEngraving,
      onpointercancel: resetCardEngraving,
    };
    return h("div", { class: "ent-card-scene" + (compact ? " compact" : ""), role: "img", "aria-label": description, ...engraving },
      h("div", { class: "ent-card-edge" }), h("div", { class: "ent-payment-card" + (card.purpose === "Travel" ? " silver" : "") + (frozen ? " frozen" : "") },
        h("div", { class: "ent-card-top" }, h("span", { class: "ent-card-brand" }, "Zigs"), h("span", { class: "ent-card-example" }, "Example card")),
        h("div", { class: "ent-card-chip", "aria-hidden": "true" }, h("span"), h("span"), h("span")),
        h("div", { class: "ent-card-number" }, "••••  ••••  ••••  ", card.end),
        h("div", { class: "ent-card-bottom" }, h("div", {}, h("span", {}, card.holder), h("small", {}, card.type + " · " + card.purpose)),
          h("span", { class: "ent-card-network" }, "VISA"))), frozen ? h("span", { class: "ent-card-frozen" }, interfaceIcon("lock"), "Frozen") : null);
  }
  function hub() {
    return h("div", { class: "ent-workspace" }, intro("Bridge + Rain", "One treasury. Local bank details. Cards with clear spending rules.", "wallet"),
      h("div", { class: "ent-hub" }, h("section", { class: "ws-panel ent-hub-cards" },
        h("div", { class: "ent-hub-copy" }, h("h2", {}, "A card for every purpose"), h("p", {}, "Issue to a teammate, reserve a travel budget, or create a card for a single purchase."),
          h("div", { class: "ws-actions" }, link("Manage company cards", "company-cards", true), button("Issue a card", () => issueCard()))),
        cardVisual(records.get("company-cards")[0], true), h("div", { class: "ent-hub-foot" }, sculptedIcon("cards"), h("p", {}, "Virtual & physical", h("small", {}, "Rain card issuing · scoped spending")))),
      h("section", { class: "ws-panel ent-hub-accounts" }, h("div", { class: "ent-hub-copy" }, h("h2", {}, "Local details. Global treasury."),
        h("p", {}, "Collect USD or EUR through named virtual accounts and route converted funds to your settlement wallet.")),
        h("div", { class: "ent-currency-rows" }, accounts.slice(0, 2).map(account => h("button", { class: "ent-currency-row", type: "button", onclick: () => { selectedAccount = account; api.navigate("virtual-accounts"); } },
          h("span", { class: "ent-currency-symbol" }, account.currency === "USD" ? "$" : "€"), h("span", {}, h("strong", {}, account.currency + " · •• " + account.end), h("small", {}, account.rail)),
          interfaceIcon("chevronRight"))),
        h("small", {}, "Showing " + Math.min(2, accounts.length) + " of " + accounts.length + " accounts")),
        h("div", { class: "ent-hub-foot" }, sculptedIcon("bank"), h("div", {}, link("Manage virtual accounts", "virtual-accounts"), h("small", {}, "Bridge · fiat-to-stablecoin settlement"))))),
      h("div", { class: "ent-operation-grid" }, panel("Operations desk", "Today’s work across both providers", h("div", {},
        operation("Bank payouts", "Waiting for approval", "bank-payouts", "approvals",
          records.get("bank-payouts").filter(row => row.at(-1) === "Needs review").length),
        operation("Missing receipts", "Check the card transactions", "company-cards", "activity",
          transactions.filter(item => item.receipt === "Missing").length),
        operation("Webhook retries", "Review provider events", "api-and-webhooks", "sliders",
          deliveries.filter(event => event[3] === "Retrying").length))),
      panel("Treasury controls", "Compare these rules with past purchases. Changing a rule leaves earlier decisions intact.",
        h("div", { class: "ent-rule-list" }, policies.map(policyControl)))));
  }
  function policyControl([rule, applies]) {
    const matches = transactions.filter(item => item.status !== "Declined" && applies(item));
    const summary = matches.map(item => item.merchant + " · " + money(item.amount));
    const description = summary.length ? summary.join(", ") : "No matching purchases";
    const status = h("small", { role: "status" });
    const control = h("input", { type: "checkbox", "aria-label": rule, checked: enabledRules.has(rule),
      onchange: event => {
        if (event.target.checked) enabledRules.add(rule);
        else enabledRules.delete(rule);
        status.textContent = rule + (event.target.checked ? " enabled." : " disabled.")
          + " Toggle again to reverse this example policy.";
      } });
    return h("label", { class: "ent-rule" },
      h("span", {}, h("strong", {}, rule), h("small", {}, description), status), control);
  }
  function operation(title, detail, destination, icon, count) {
    return h("a", { class: "ent-operation", href: "#" + destination, onclick: () => {
      if (destination === "api-and-webhooks") eventFilter = "All events";
      if (destination === "company-cards") {
        const missing = transactions.find(item => item.receipt === "Missing");
        if (missing) selectedCard = records.get(destination).find(row => row[0] === missing.card);
        cardTab = "Transactions";
      }
    } }, interfaceIcon(icon), h("span", {}, h("strong", {}, title, h("span", { class: "ent-task-count" }, " · " + count)), h("small", {}, count ? detail : "Up to date")), interfaceIcon("chevronRight"));
  }
  function cards(page) {
    const card = meta(selectedCard), frozen = selectedCard.at(-1) === "Frozen";
    const cardList = records.get("company-cards");
    const filtered = transactions.filter(transaction => transaction.card === selectedCard[0]);
    const tabs = h("div", { class: "ent-tabs", role: "group", "aria-label": "Card workspace" }, ["Transactions", "Spending controls", "Cardholders"].map(label =>
      button(label, () => { cardTab = label; render(); }, false, { "aria-pressed": String(cardTab === label) })));
    return h("div", { class: "ent-workspace" }, intro("Rain card issuing", "Issue, fund, and control cards from your company treasury.", "cards"),
      h("section", { class: "ws-panel ent-card-workbench" },
        h("div", { class: "ent-card-gallery" }, h("div", { class: "ent-card-selector", role: "group", "aria-label": "Choose a card" }, cardList.map(row => button([h("span", {}, meta(row).purpose), h("span", {}, "•• " + meta(row).end)],
          () => { selectedCard = row; render(); }, false, { "aria-pressed": String(row === selectedCard) }))), cardVisual(selectedCard),
          h("div", { class: "ent-under-card" }, h("span", {}, card.type + " card · " + card.end), badge(selectedCard.at(-1)))),
        h("div", { class: "ent-card-summary" }, h("div", { class: "ent-title-with-icon" }, h("div", {}, h("h2", {}, card.purpose), h("p", {}, card.holder)), sculptedIcon("security")),
          rows([["Spent this month", money(card.spent)], ["Monthly limit", money(card.limit)], ["Available within limit", money(Math.max(0, card.limit - card.spent))]]),
          card.singleUse ? h("p", { class: "ws-help" }, "Single use · This card retires after one approved purchase.") : null,
          h("meter", { class: "ent-meter", min: "0", max: String(card.limit), value: String(card.spent), "aria-label": "Monthly card spending" }),
          h("div", { class: "ws-actions" }, ["Ordered", "Dispatched", "Delivered"].includes(selectedCard.at(-1)) ? button("View delivery", () => deliveryDetails(selectedCard)) : button(frozen ? "Unfreeze card" : "Freeze card", () => {
            selectedCard[selectedCard.length - 1] = frozen ? "Active" : "Frozen"; localSaved(frozen ? "Card unfrozen." : "Card frozen.");
          }, false), button("Card details", () => cardDetails(selectedCard)), button("Add to wallet", walletPass), button("Fund program", fundProgram)),
          h("small", { class: "ent-privacy-note" }, "Card purchases use payment-network rails. They are visible to the issuing provider and are not shielded transactions."))),
      tabs, cardTab === "Transactions" ? panel("Recent transactions", "Authorizations, settlement, and receipt tracking", filtered.length ? table(["Merchant", "Date", "Amount", "Receipt", "Status"],
        filtered.map(transaction => [h("span", { class: "ent-merchant" }, interfaceIcon(transaction.category === "Travel" ? "wallet" : "browser"), transaction.merchant), transaction.date, money(transaction.amount), transaction.receipt, badge(transaction.status)]), index => transactionDetails(filtered[index])) : h("p", { class: "ws-empty" }, "No purchases on this card yet. Transactions will appear here after authorization."))
        : cardTab === "Spending controls" ? panel("Spending controls", "Rules apply to the selected card", controlsForm(selectedCard))
          : panel("Cardholder access", "Roles and signing authority stay separate", rows([["Assigned to", card.holder], ["Issuance", "Finance approval required"], ["Card visibility", "Cardholder + Finance team"], ["Program", "Rain · Company cards"]])),
      h("section", { class: "ws-section" }, h("h2", {}, "Card directory"), ledger(page)));
  }
  function cardDetails(row) {
    const card = meta(row);
    showDetail(h("section", { class: "ent-detail" }, h("h2", {}, "Card details"),
      h("p", { class: "ws-help" }, "Non-spendable example card credentials. Full card credentials would require secure issuer verification."),
      rows([["Cardholder", card.holder], ["Card number", "DEMO •••• •••• " + card.end], ["Expiry", "11 / 29"], ["Security code", "DEMO"], ["Card type", card.type], ["Status", row.at(-1)]]),
      h("div", { class: "ws-actions" }, button("Edit spending controls", () => { cardTab = "Spending controls"; render(); }),
        button("Close details", closeDetail))));
  }
  function walletPass() {
    if (["Ordered", "Dispatched", "Delivered"].includes(selectedCard.at(-1))) { announce("Activate this example physical card before previewing wallet provisioning."); return; }
    showDetail(h("section", { class: "ent-wallet-pass" }, sculptedIcon("phone"), h("h2", {}, "Add your card to a mobile wallet"),
      h("p", { class: "ws-muted" }, "An integrated flow would continue to the issuer’s secure verification and mobile-wallet provisioning."),
      h("ol", { class: "ent-timeline" }, ["Choose Apple Wallet or Google Wallet", "Verify the cardholder with the issuer", "Confirm the card on your device"].map(text => h("li", {}, h("strong", {}, text)))),
      h("div", { class: "ws-actions" }, button("Preview wallet pass", () => {
        showDetail(h("section", {}, h("h2", {}, "Your wallet pass"), cardVisual(selectedCard, true), h("p", { class: "ws-help" }, "Example pass only. No card has been provisioned to a device.")));
      }, true))));
  }
  function limitFeedback(form, error) {
    const controls = [form.elements.namedItem("limit"), form.elements.namedItem("transaction")];
    let lastEdited = controls[1];
    error.id = "card-limit-error";
    for (const control of controls) {
      control.addEventListener("input", () => {
        lastEdited = control;
        error.textContent = "";
        for (const field of controls) {
          field.removeAttribute("aria-invalid");
          field.removeAttribute("aria-errormessage");
        }
      });
    }
    return () => {
      error.textContent = "The per-transaction limit must fit within the monthly limit.";
      for (const field of controls) {
        field.setAttribute("aria-invalid", "true");
        field.setAttribute("aria-errormessage", error.id);
      }
      lastEdited.focus();
    };
  }
  function controlsForm(row) {
    const card = meta(row), monthly = input(amountField("limit", "Monthly limit · USD", card.limit), card.limit),
      transaction = input(amountField("transaction", "Per-transaction limit · USD", card.transaction), card.transaction),
      category = input(field("category", "Spending category", { options: ["Software", "Travel", "Equipment", "General"] }), card.category);
    const error = h("p", { class: "ws-error", role: "alert" }), toggles = {};
    const form = h("form", { class: "ent-controls ws-form", onsubmit: event => {
      event.preventDefault(); const limit = Number(monthly.control.value), maximum = Number(transaction.control.value);
      if (maximum > limit) { showLimitError(); return; }
      Object.assign(card, { limit, transaction: maximum, category: category.control.value,
        online: toggles.online.checked, international: toggles.international.checked, singleUse: toggles.singleUse.checked });
      row[2] = money(limit); localSaved("Card spending controls updated.");
    } }, h("div", { class: "ws-form-grid" }, monthly.element, transaction.element), category.element);
    const showLimitError = limitFeedback(form, error);
    for (const [key, label, description] of [["online", "Online purchases", "Allow card-not-present transactions."], ["international", "International purchases", "Allow transactions outside the home region."], ["singleUse", "Single-use card", "Retire the card after one approved purchase."]]) {
      toggles[key] = h("input", { type: "checkbox", checked: card[key] });
      form.append(h("label", { class: "ent-rule" }, h("span", {}, h("strong", {}, label), h("small", {}, description)), toggles[key]));
    }
    form.append(error, h("button", { type: "submit", class: "ws-btn primary" }, "Save spending controls")); return form;
  }
  function transactionDetails(transaction) {
    const receipt = input(field("receipt", "Receipt reference", { value: transaction.receipt === "Missing" ? "" : transaction.receipt }));
    const form = h("form", { class: "ws-form", onsubmit: event => {
      event.preventDefault(); transaction.receipt = receipt.control.value;
      render(); transactionDetails(transaction);
      announce("Receipt reference attached. Saved only in this example workspace.");
    } }, receipt.element, h("button", { class: "ws-btn", type: "submit" }, "Attach receipt reference"));
    showDetail(h("section", { class: "workspace-review-confirmation" }, h("h2", {}, transaction.merchant),
      h("p", { class: "ws-muted" }, "Example card transaction."),
      recordSummary("Transaction amount", money(transaction.amount), transaction.status),
      rows([["Date", transaction.date], ["Category", transaction.category], ["Card", transaction.card], ["Receipt", transaction.receipt]]),
      h("ol", { class: "ent-timeline" }, ["Authorization requested", transaction.status === "Declined" ? "Declined · spending category restricted" : "Authorization approved",
        transaction.status === "Settled" ? "Settled · posted to statement" : transaction.status === "Declined" ? "No funds captured" : "Settlement pending"].map(text => h("li", {}, text))),
      transaction.status !== "Declined" ? form : h("p", { class: "ws-help" }, "Review the card’s category controls before retrying this purchase."),
      button("Close details", closeDetail)));
  }
  function input(spec, stored) {
    const value = stored ?? spec.value ?? "";
    const { input: control, field: element } = api.inputField(spec.label, {
      value, options: spec.options, type: spec.type || "text", multiline: spec.multiline,
      name: spec.name, required: spec.required !== false, min: spec.min, max: spec.max,
      step: spec.step, maxlength: String(spec.maxlength || 160), autocomplete: "off",
    });
    if (spec.hint) {
      const hint = h("small", { class: "ws-help", id: control.id + "-hint" }, spec.hint);
      element.append(hint); control.setAttribute("aria-describedby", control.getAttribute("aria-describedby") + " " + hint.id);
    }
    return { control, element };
  }
  function wizard({ title, description, steps, values = {}, icon, finish, submitLabel, reviewNext }) {
    const draft = { ...values }; let step = 0;
    const draw = () => {
      const current = steps[step], error = h("p", { class: "ws-error", role: "alert" }), inputs = (current.fields || []).map(spec => [spec, input(spec, draft[spec.name])]);
      const visibility = () => inputs.forEach(([spec, value]) => {
        value.element.hidden = spec.when ? !spec.when(draft) : false;
        value.control.required = !value.element.hidden && spec.required !== false;
      });
      for (const [spec, { control }] of inputs) {
        if (draft[spec.name] === undefined) draft[spec.name] = control.value;
        control.addEventListener("input", () => { draft[spec.name] = control.value; });
        control.addEventListener("change", () => { draft[spec.name] = control.value; visibility(); });
      }
      visibility();
      const submit = event => {
        event.preventDefault(); const problem = current.validate?.(draft);
        if (problem) { if (showLimitError) showLimitError(); else error.textContent = problem; return; }
        if (step < steps.length - 1) { step++; draw(); }
        else finish(draft);
      };
      const reviewing = !!reviewNext && step === steps.length - 1;
      const form = h("form", { class: reviewing ? "ent-wizard-form workspace-wizard-review" : "ent-wizard-form", onsubmit: submit },
        h("h2", { tabindex: "-1" }, current.label),
        current.copy ? h("p", { class: "ws-muted" }, current.copy) : null,
        inputs.length ? h("div", { class: "ws-form-grid" }, inputs.map(([, value]) => value.element)) : null,
        current.content?.(draft), error,
        reviewing ? h("div", { class: "workspace-review-next" },
          h("h3", {}, "Next step"), h("p", {}, reviewNext)) : null,
        h("div", { class: "ws-actions" }, step ? button("Back", () => { step--; draw(); }) : button("Cancel", render),
          h("button", { class: "ws-btn primary", type: "submit" }, step === steps.length - 1 ? submitLabel : "Continue")));
      const showLimitError = current.cardLimits ? limitFeedback(form, error) : null;
      const view = h("section", { class: "ent-wizard ws-panel", "aria-label": title },
        h("header", { class: "ent-wizard-head" }, sculptedIcon(icon), h("div", {}, h("h2", {}, title), h("p", {}, description))),
        h("ol", { class: "ent-steps", "aria-label": "Progress" }, steps.map((item, index) => h("li", { "aria-current": index === step ? "step" : null, class: index < step ? "done" : "" },
          h("span", { class: "ent-step-mark", "aria-hidden": "true" }, index < step ? interfaceIcon("check") : String(index + 1)), item.label))), form);
      panelContent().replaceChildren(view);
      const heading = form.querySelector("h2");
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start", behavior: "instant" });
      api.afterRender?.();
    }; draw();
  }
  function issueCard() {
    wizard({ title: "Issue a company card", description: "Choose the cardholder, set its scope, and review issuance.", icon: "cards", submitLabel: "Issue card",
      reviewNext: "Create a non-spendable example card with these controls. No issuer request is sent.",
      values: { type: "Virtual", holder: "Operations lead", purpose: "Project spending", limit: "2000", transaction: "500", category: "Software", usage: "Recurring", delivery: "Example company office" },
      steps: [
        { label: "Cardholder", fields: [field("purpose", "Card label"), field("holder", "Cardholder", { options: ["Operations lead", "Finance lead", "Review desk"] }),
          field("type", "Card type", { options: ["Virtual", "Physical"] }), field("delivery", "Delivery destination", { options: ["Example company office", "Cardholder’s verified address"], hint: "Physical cards use a verified delivery address.", when: draft => draft.type === "Physical" })] },
        { label: "Controls", cardLimits: true, fields: [amountField("limit", "Monthly limit · USD"), amountField("transaction", "Per-transaction limit · USD"),
          field("category", "Spending category", { options: ["Software", "Travel", "Equipment", "General"] }), field("usage", "Usage", { options: ["Recurring", "Single purchase"] })],
          validate: draft => Number(draft.transaction) > Number(draft.limit) ? "The per-transaction limit must fit within the monthly limit." : "" },
        { label: "Review", content: draft => h("div", {}, rows([["Cardholder", draft.holder], ["Card", draft.purpose + " · " + draft.type], ["Monthly limit", money(draft.limit)], ["Per purchase", money(draft.transaction)],
          ["Allowed category", draft.category], ["Usage", draft.usage], ["Funding", "Company card program · public stablecoin settlement"], ["Delivery", draft.type === "Virtual" ? "Available in the card workspace" : draft.delivery]]),
          h("p", { class: "ws-help" }, "Issuance depends on program approval, cardholder verification, region, and available funding. This workspace creates a non-spendable example card.")) },
      ], finish: draft => {
        const end = String(9012 + records.get("company-cards").length), row = [`${draft.purpose} · Example ${end}`, draft.holder, money(draft.limit), draft.type === "Virtual" ? "Active" : "Ordered"];
        records.get("company-cards").unshift(row); cardInfo.set(row, { purpose: draft.purpose, holder: draft.holder, type: draft.type, limit: Number(draft.limit), transaction: Number(draft.transaction),
          category: draft.category, delivery: draft.delivery, singleUse: draft.usage === "Single purchase",
          online: true, international: true, spent: 0, end });
        selectedCard = row; cardTab = "Transactions";
        if (location.hash !== "#company-cards") history.replaceState(null, "", "#company-cards");
        render();
        showDetail(h("section", { class: "ent-issuance-success" }, sculptedIcon("cards"), h("div", {}, h("h2", {}, draft.type === "Virtual" ? "Example card ready" : "Example physical card ordered"),
          h("p", { class: "ws-muted" }, draft.type === "Virtual" ? "The card is available in this example workspace with your selected controls." : "Example delivery stages: personalization → dispatched → delivered → activated."),
          h("div", { class: "ws-actions" }, button(draft.type === "Virtual" ? "View card details" : "Track delivery", () => draft.type === "Virtual" ? cardDetails(row) : deliveryDetails(row), true), button("Manage spending controls", () => { cardTab = "Spending controls"; render(); })))));
        announce("Example card issued. No issuer request was sent.");
      } }); return true;
  }
  function deliveryDetails(row) {
    const steps = ["Ordered", "Dispatched", "Delivered", "Active"], current = Math.max(0, steps.indexOf(row.at(-1)));
    showDetail(h("section", { class: "workspace-review-confirmation" }, h("h2", {}, "Physical card delivery"),
      h("p", { class: "ws-muted" }, "Example delivery. This preview cannot ship or activate a card."),
      rows([["Cardholder", meta(row).holder], ["Destination", meta(row).delivery || "Example company office"], ["Status", row.at(-1)]]),
      exampleTimeline(["Personalization", "Carrier handoff", "Delivery confirmed", "Card activated"], current),
      current < 3 ? button(current === 2 ? "Activate example card" : "Preview next delivery stage", () => {
        row[row.length - 1] = steps[current + 1]; render(); deliveryDetails(row);
        announce("Example physical-card stage advanced. No shipment or activation request was sent.");
      }, true) : button("View card details", () => cardDetails(row))));
  }
  function exampleTimeline(labels, current) {
    return h("ol", { class: "ent-timeline" }, labels.map((label, index) => {
      const complete = index < current || current === labels.length - 1;
      const active = !complete && index === current;
      return h("li", { class: complete ? "complete" : "", "aria-current": active ? "step" : null },
        h("strong", {}, label), h("small", {}, complete ? "Example stage completed" : active ? "Current example stage" : "Waiting"));
    }));
  }
  function fundingWallet(source) {
    return source.split(" · ")[0];
  }
  function fundProgram() {
    wizard({ title: "Fund the card program", description: "Review a treasury allocation before requesting wallet approvals.", icon: "wallet", submitLabel: "Request funding approvals",
      values: { wallet: "Operations · public USDC", amount: "2500", purpose: "Monthly card allocation" },
      steps: [{ label: "Allocation", fields: [field("wallet", "Source wallet", { options: ["Operations · public USDC", "Reserve · public USDC"] }), amountField("amount", "Funding amount · USDC"), field("purpose", "Purpose")] },
        { label: "Review", content: draft => h("div", {}, rows([["Source", draft.wallet], ["Program", "Rain company cards"], ["Allocation", money(draft.amount) + " USDC equivalent"], ["Approval rule", api.walletRule(fundingWallet(draft.wallet)) + " signing devices"], ["Settlement", "Public stablecoin route · provider-visible"]]),
          h("p", { class: "ws-help" }, "Live program funding depends on the agreed issuer funding model, supported chain, collateral or prefunding rules, and confirmed settlement. No provider funding model is assumed here.")) }],
      finish: draft => {
        api.queueApproval("Card program · " + draft.purpose, draft.amount + " USDC", {
          wallet: fundingWallet(draft.wallet), facts: [["Funding route", draft.wallet], ["Program", "Rain company cards"]],
        });
        localSaved("Card funding allocation queued for approval.");
      } });
  }
  function bankAccounts(page) {
    const account = selectedAccount;
    return h("div", { class: "ent-workspace" }, intro("Bridge virtual accounts", "Named deposit details with automatic fiat-to-stablecoin settlement.", "bank"),
      h("div", { class: "ent-account-layout" }, h("section", { class: "ws-panel ent-account-main" },
        h("div", { class: "ent-account-selector", role: "group", "aria-label": "Choose an account" }, accounts.map(item => button(item.currency + " · " + item.end,
          () => { selectedAccount = item; render(); }, false, { "aria-label": "Select " + item.label + " ending " + item.end, "aria-pressed": String(item === selectedAccount) }))),
        h("div", { class: "ent-account-title" }, h("span", { class: "ent-currency-symbol large" }, account.currency === "USD" ? "$" : "€"),
          h("div", {}, h("h2", {}, account.label), h("p", {}, account.rail)), badge(account.status)),
        rows([["Beneficiary", "Example company"], [account.currency === "EUR" ? "IBAN" : "Account number", "EXAMPLE · •••• " + account.end],
          [account.currency === "EUR" ? "BIC / SWIFT" : "Routing number", account.currency === "EUR" ? "EXAMPLE-BIC" : "EXAMPLE-ACH"],
          ["Payment rails", account.rail], ["Account type", "Business collections"], ["Settlement wallet", account.wallet + " · USDC"]]),
        h("div", { class: "ws-actions" }, button([interfaceIcon("copy"), "Copy deposit instructions"], () => copyInstructions(account)), button("Edit settlement route", () => settlementRoute(account))),
        h("p", { class: "ent-privacy-note" }, "Only use approved account instructions from the live provider. These example details cannot receive funds.")),
      h("section", { class: "ws-panel ent-settlement" }, h("div", { class: "ent-title-with-icon" }, h("h2", {}, "How money arrives"), sculptedIcon("swap")),
        h("ol", { class: "ent-money-route" }, [[account.currency + " bank transfer", account.rail], [account.currency + " to USDC", "Bridge · conversion fee and timing unquoted"], [account.wallet + " · USDC", "Public chain · destination network unconfirmed"]].map(([title, detail], index) => h("li", {}, h("span", { class: "ent-route-dot" }), h("div", {}, h("strong", {}, (index + 1) + ". " + title), h("small", {}, detail))))),
        h("p", { class: "ws-help" }, "Bank details, identity checks, and settlement are provider-visible. Moving settled funds into a shielded balance is a separate wallet action."),
        link("Prepare a bank payout", "bank-payouts"))),
      h("div", { class: "ent-account-totals" }, [["Received this month · " + account.currency, money(account.received, account.currency)], ["Delivered · source equivalent", money(account.settled, account.currency)], ["Awaiting settlement", money(account.pending, account.currency)]].map(([label, amount]) => h("div", {}, h("span", {}, label), h("strong", {}, amount)))),
      panel("Incoming transfers", "Recent collections for " + account.label + " · " + account.end,
        account.received === 0 ? h("p", { class: "ws-empty" }, "No transfers received on this account.") : table(["Sender", "Reference", "Amount", "Rail", "Status"], [
        ["Client collection", "INV-1208", money(300, account.currency), account.currency === "USD" ? "ACH" : "SEPA", badge(account.pending ? "Processing" : "Completed")],
        ["Partner collection", "INV-1204", money(2400, account.currency), account.currency === "USD" ? "Wire" : "SEPA", badge("Completed")],
      ], index => showDetail(h("section", {}, h("h2", {}, index ? "Partner collection" : "Client collection"),
        h("ol", { class: "ent-timeline" }, ["Bank transfer received", "Conversion to USDC", index || !account.pending ? "Delivered to settlement wallet" : "Awaiting settlement confirmation"].map(text => h("li", {}, text))),
        rows([["Source", account.currency + " · " + account.rail], ["Destination", account.wallet + " · USDC"], ["Reference", index ? "INV-1204" : "INV-1208"]]))))),
      h("section", { class: "ws-section" }, h("h2", {}, "Account requests"), ledger(page)));
  }
  function copyInstructions(account) {
    const text = `EXAMPLE ONLY — DO NOT SEND FUNDS\n${account.label}\nBeneficiary: Example company\nIdentifier: EXAMPLE-${account.currency}-${account.end}\nRails: ${account.rail}\nSettlement: ${account.wallet} · USDC`;
    const fallback = () => showDetail(h("section", {}, h("h2", {}, "Deposit instructions"), h("p", { class: "ws-help" }, "Select and copy the example instructions below."), h("pre", { class: "ent-payload", tabindex: "0" }, text)));
    if (!navigator.clipboard?.writeText) { fallback(); return; }
    navigator.clipboard.writeText(text).then(() => announce("Example deposit instructions copied."), fallback);
  }
  function settlementRoute(account) {
    wizard({ title: "Settlement route", description: "Check the provider’s conversion fee, delivery estimate and public USDC network before using a live route. This example has no quote or confirmed network.", icon: "swap", submitLabel: "Save settlement route", values: { wallet: account.wallet, asset: "USDC", approval: "Reviewed destination only" },
      steps: [{ label: "Destination", fields: [field("wallet", "Settlement wallet", { options: ["Operations", "Reserve", "Payroll"] }), field("asset", "Settlement asset", { options: ["USDC"] }),
        field("approval", "Destination policy", { options: ["Reviewed destination only"] })] }, { label: "Review", content: draft => h("div", {}, rows([["Collections", account.currency], ["Converted asset", "USDC"], ["Destination", draft.wallet], ["Visibility", "Public-chain settlement; provider can identify the destination"]]),
        h("p", { class: "ws-help" }, "A live destination change would require wallet verification and fresh authorization. It does not create shielded settlement.")) }],
      finish: draft => { account.wallet = draft.wallet; localSaved("Settlement route updated."); } });
  }
  function requestAccount() {
    wizard({ title: "Open a virtual account", description: "Complete the Enterprise review, choose your currency, and set the settlement destination.", icon: "bank", submitLabel: "Create virtual account",
      values: { currency: "USD", label: "Partner collections", wallet: "Operations", entity: "Example company", verification: "Enterprise profile reviewed", owners: "Ownership review complete", terms: "Terms accepted for this example" },
      steps: [{ label: "Enterprise review", copy: "The provider checks the business, its owners and their identities and requires acceptance of its terms. This example cannot submit documents or open a live account.",
        content: draft => h("div", {}, rows([["Legal entity", draft.entity], ["Enterprise profile", "Reviewed"], ["Beneficial owners", "Review complete"], ["Provider terms", "Example terms acknowledged"]]),
          h("label", { class: "ent-rule" }, h("span", {}, "I have reviewed this example Enterprise profile"), h("input", { type: "checkbox", required: true, checked: draft.confirmed === true,
            onchange: event => { draft.confirmed = event.target.checked; } }))) },
      { label: "Account setup", fields: [field("label", "Account label"), field("currency", "Currency", { options: ["USD", "EUR"] }), field("wallet", "Settlement wallet", { options: ["Operations", "Reserve", "Payroll"] })] },
      { label: "Review", content: draft => rows([["Entity", draft.entity], ["Account", draft.label], ["Currency", draft.currency], ["Rails", draft.currency === "USD" ? "ACH · Domestic wire" : "SEPA"], ["Settlement", draft.wallet + " · USDC"], ["Provider", "Bridge"], ["Verification", "Example review complete"]]) }],
      finish: draft => {
        const end = String(3048 + accounts.length); accounts.push({ label: draft.label, currency: draft.currency, wallet: draft.wallet, end,
          rail: draft.currency === "USD" ? "ACH · Domestic wire" : "SEPA", received: 0, settled: 0, pending: 0, status: "Active" });
        records.get("virtual-accounts").unshift([draft.label, draft.currency, "0.00", "Active"]); selectedAccount = accounts.at(-1);
        localSaved("Virtual account created with non-fundable example details.");
      } }); return true;
  }
  function bankPayouts(page) {
    const hop = (...label) => h("div", { class: "ent-payout-hop" }, interfaceIcon("forward"),
      h("span", {}, ...label));
    return h("div", { class: "ent-workspace" }, intro("Bridge bank payouts", "Review the bank destination, conversion, fees, and approval rule together.", "swap"),
      h("div", { class: "ent-payout-landing ws-panel" }, h("div", {}, h("h2", {}, "Public USDC to a bank account"),
        h("p", { class: "ws-muted" }, "Choose the beneficiary, then review the conversion, fee and bank details with your team."),
        h("div", { class: "ent-payout-route" }, h("span", {}, "USDC treasury"),
          hop("Bridge"), hop(interfaceIcon("wallet"), "Bank account")),
        h("div", { class: "ws-actions" }, button("Prepare bank payout", prepareBankPayout, true), button("Review beneficiaries", () => { location.hash = "payee-portal"; }))),
      sculptedIcon("bank")),
      h("div", { class: "ent-inline-facts" }, h("span", {}, "2 of 3 approvals"), h("span", {}, "USD · ACH / Wire"), h("span", {}, "EUR · SEPA"), h("span", {}, "Provider-visible settlement")),
      ledger(page));
  }
  function prepareBankPayout() {
    const exampleAccount = "EXAMPLE · •••• 5720";
    wizard({ title: "Prepare a bank payout", description: "Build the payment, check the quote, and request wallet approvals.", icon: "bank", submitLabel: "Request payout approvals",
      reviewNext: "Add this payout to the example approval queue. No funds are released.",
      values: { beneficiary: "Studio partner", currency: "USD", rail: "ACH", amount: "2400", reference: "November services", source: "Operations · public USDC", checked: "Bank details checked" },
      steps: [{ label: "Payment", fields: [field("beneficiary", "Beneficiary", { options: ["Studio partner", "Equipment supplier", "Research partner"] }), amountField("amount", "Payout amount"),
        field("currency", "Currency", { options: ["USD", "EUR"] }), field("rail", "Bank rail", { options: ["ACH", "Wire", "SEPA"] }), field("reference", "Payment reference"), field("source", "Source funds", { options: ["Operations · public USDC", "Reserve · public USDC"] })],
        validate: draft => (draft.currency === "EUR") !== (draft.rail === "SEPA") ? "Choose SEPA for EUR, or ACH / Wire for USD." : "" },
      { label: "Bank details", content: draft => h("div", {}, rows([["Beneficiary", draft.beneficiary], ["Account", exampleAccount], ["Payment reference", draft.reference], ["Recipient status", "Reviewed example beneficiary"]]),
        h("label", { class: "ent-rule" }, h("span", {}, "I have checked the beneficiary and bank details"), h("input", { type: "checkbox", required: true, checked: draft.checkedBeneficiary === draft.beneficiary,
          onchange: event => { draft.checkedBeneficiary = event.target.checked ? draft.beneficiary : null; } }))) },
      { label: "Review quote", content: draft => h("div", {}, rows([["Recipient receives", money(draft.amount, draft.currency)],
        ["Beneficiary", draft.beneficiary], ["Account", exampleAccount], ["Payment reference", draft.reference],
        ["Source", draft.source], ["Bank rail", draft.rail],
        ["Illustrative conversion", draft.currency === "USD" ? "1 USDC = 1.00 USD" : "1 USDC = 0.92 EUR"], ["Illustrative fee", "$1.00"],
        ["Total source debit", new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(draft.amount) / (draft.currency === "USD" ? 1 : .92) + 1) + " USDC"], ["Expected arrival", "1–2 bank days · illustrative"], ["Approval rule", api.walletRule(fundingWallet(draft.source)) + " signing devices"]]),
        h("p", { class: "ws-help" }, "Example quote only. A real payout needs a current executable quote, liquidity, verified beneficiary, provider availability, and authorized release. Shielded funds must be moved through a supported public settlement route first.")) }],
      finish: draft => {
        const row = [draft.beneficiary, draft.reference, money(draft.amount, draft.currency), "Needs review"];
        bankPayoutTerms.set(row, [["Masked account", exampleAccount], ["Source", draft.source], ["Bank rail", draft.rail],
          ["Approval rule", api.walletRule(fundingWallet(draft.source)) + " signing devices"]]);
        records.get("bank-payouts").unshift(row); render(); payoutDetails(row);
        announce("Payout added to the example approval queue. No funds were released.");
      } }); return true;
  }
  function payoutDetails(row) {
    const states = ["Needs review", "Approved", "Processing", "Completed"], current = Math.max(0, states.indexOf(row.at(-1)));
    showDetail(h("section", { class: "workspace-review-confirmation" }, h("h2", {}, "Bank payout · " + row[0]),
      h("p", { class: "ws-muted" }, "Example payout. No bank or settlement provider is contacted."),
      recordSummary("Recipient receives", row[2], row.at(-1)),
      rows([["Reference", row[1]], ...(bankPayoutTerms.get(row) || []), ["Provider", "Bridge"]]),
      exampleTimeline(["Wallet approvals", "Payout released to provider", "Bank processing", "Beneficiary credited"], current),
      h("div", { class: "ws-actions" }, current < states.length - 1 ? button(current === 0 ? "Record example approval" : "Preview next settlement stage", () => {
        row[row.length - 1] = states[current + 1]; render(); payoutDetails(row); announce("Example settlement stage advanced. No provider was contacted.");
      }, true) : null, button("Close details", closeDetail))));
  }
  function payeePortal(page) {
    return h("div", { class: "ent-workspace" }, intro("Payee onboarding", "A private destination flow for the people and businesses you pay.", "addressBook"),
      h("div", { class: "ent-portal-preview ws-panel" }, h("div", {}, h("h2", {}, "Example company · Payout preferences"), h("p", { class: "ws-muted" }, "Choose bank transfer, private ZEC or private SOL. Your team reviews destination changes before the next run."),
        h("div", { class: "ws-actions" }, button("Preview payee experience", portalFlow, true), button("Invite payee", () => openEditor(page)))),
      h("div", { class: "ent-portal-paper" }, interfaceIcon("security"), h("strong", {}, "Your payout details"), h("small", {}, "Requested by Example company"),
        h("span", {}, "Bank transfer"), h("span", {}, "Private ZEC"), h("span", {}, "Private SOL"))), ledger(page));
  }
  function portalFlow() {
    const destinations = {
      "Bank transfer": ["EXAMPLE · •••• 5720", "EXAMPLE · •••• 8041"],
      "Private ZEC": ["EXAMPLE-ZEC-01", "EXAMPLE-ZEC-02"],
      "Private SOL": ["EXAMPLE-SOL-01", "EXAMPLE-SOL-02"],
    };
    const warning = "Use sample details only. Keep real bank and wallet details private.";
    wizard({ title: "Your payout details", description: "Example company invited you to choose how you get paid.",
      icon: "addressBook", submitLabel: "Submit payout preference",
      values: { label: "Research partner", method: "Bank transfer" },
      steps: [
        { label: "Preference", fields: [field("label", "Payee label"),
          field("method", "Payout method", { options: Object.keys(destinations) })] },
        { label: "Destination", copy: warning, content: draft => {
          const options = destinations[draft.method];
          if (!options.includes(draft.account)) draft.account = options[0];
          const choice = input(field("account", "Example destination", { options }), draft.account);
          choice.control.addEventListener("change", () => { draft.account = choice.control.value; });
          return choice.element;
        } },
        { label: "Review", copy: warning, content: draft => rows([["Payee", draft.label],
          ["Preferred route", draft.method], ["Destination", draft.account],
          ["Next step", "Company review before use in a payout"]]) }],
      finish: draft => { records.get("payee-portal").unshift([draft.label, draft.method, "—", "Needs review"]); localSaved("Payee preference submitted for review."); } });
  }
  function webhooks(page) {
    const filtered = deliveries.filter(event => eventFilter === "All events" || event[0] === eventFilter);
    return h("div", { class: "ent-workspace" }, intro("Bridge + Rain events", "Follow the same payment from provider event to your internal ledger.", "activity"),
      h("section", { class: "ws-panel ent-event-route ent-parallel-events" },
        h("div", { class: "ent-event-source" }, sculptedIcon("bank"), h("span", {}, h("strong", {}, "Bridge"), h("small", {}, "Collections · payouts"))), interfaceIcon("forward"),
        h("div", { class: "ent-event-target" }, sculptedIcon("activity"), h("strong", {}, "Zigs event ledger"), h("small", {}, "Verify · deduplicate · reconcile")),
        h("div", { class: "ent-event-source" }, sculptedIcon("cards"), h("span", {}, h("strong", {}, "Rain"), h("small", {}, "Cards · authorizations"))), interfaceIcon("forward")),
      h("div", { class: "ent-tabs", role: "group", "aria-label": "Event provider" }, ["All events", "Bridge", "Rain"].map(label => button(label, () => { eventFilter = label; render(); }, false, { "aria-pressed": String(label === eventFilter) }))),
      panel("Recent provider events", "Illustrative event names and payloads; confirm exact schemas during integration", table(["Provider", "Event", "Received", "Status"], filtered.map(event => [event[0], event[1], event[2], badge(event[3])]), index => eventDetails(filtered[index]))),
      h("section", { class: "ws-section" }, h("h2", {}, "Delivery endpoints"), ledger(page)));
  }
  function eventDetails(event) {
    const payload = { id: event[4], provider: event[0].toLowerCase(), type: event[1], data: { resource_id: "example_resource", status: event[3] === "Retrying" ? "pending" : "processed" }, example: true };
    showDetail(h("section", {}, h("h2", {}, event[1]), h("p", {}, "Local simulation. Live delivery requires a verified endpoint and signing keys."), rows([["Provider", event[0]], ["Delivery", event[3]], ["Signature", "Example verification passed"], ["Idempotency", "Duplicate-safe example record"]]),
      h("pre", { class: "ent-payload", tabindex: "0", "aria-label": "Example event payload" }, JSON.stringify(payload, null, 2)),
      button("Replay to example ledger", () => { event[3] = "Delivered"; localSaved("Event replayed without contacting an endpoint."); }, true)));
  }
  function dedicated(page) {
    return h("div", { class: "ent-workspace" }, intro("Program operations", "A shared launch plan for banking, card issuing, and ongoing support.", "devices"),
      panel("Launch readiness", "A realistic integration starts with an approved program", h("div", { class: "ent-readiness" },
        [["Business verification", "Provider checks the business, its owners and acceptance of terms", "Reviewed"], ["Bridge settlement", "Approved account rails and destinations", "Configured"], ["Rain card program", "Cardholder checks, limits, funding, dispute path", "Configured"],
          ["Operational readiness", "Event signatures, replay protection, reconciliation", "In review"]].map(([title, description, state]) => h("div", { class: "ent-readiness-row" }, interfaceIcon(state === "In review" ? "info" : "check"),
          h("span", {}, h("strong", {}, title), h("small", {}, description)), badge(state))))), ledger(page));
  }
  return {
    workflows: { wizard, input, rows, panel, table },
    view(page) { return ({ enterprise: hub, "company-cards": cards, "virtual-accounts": bankAccounts, "bank-payouts": bankPayouts,
      "payee-portal": payeePortal, "api-and-webhooks": webhooks, "dedicated-support": dedicated }[page.id])?.(page) || null; },
    primary(page) { return ({ "company-cards": issueCard, "virtual-accounts": requestAccount, "bank-payouts": prepareBankPayout }[page.id])?.() || false; },
    review(page, row) { if (page.id === "bank-payouts") { payoutDetails(row); return true; } return false; },
  };
}
