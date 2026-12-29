// Rich business examples share the workspace's in-memory records and review
// primitives. No authenticated business client or wallet runtime is imported.
import { sculptedIcon } from "./icon-objects.js";
import { interfaceIcon } from "./sidebar-icons.js";
import { WALLET_PERMISSIONS } from "./wallet-plan-model.js";
import { displayToAtomic, formatAtomic, parsePayoutCsv, PAYOUT_CSV_HEADER } from "./business-operations-model.js";

const currency = (amount, unit = "USD") => new Intl.NumberFormat("en-US", { style: "currency", currency: unit }).format(amount);
const f = (name, label, options = {}) => ({ name, label, ...options });
const amount = (name, label, value) => f(name, label, { type: "number", min: ".01", max: "10000000", step: ".01", value });
const walletNames = ["Operations", "Reserve", "Payroll"];
const roster = [1600, 1400, 1250, 1100, 950, 850, 700, 600].map((pay, index) => ({ label: "Team member " + String(index + 1).padStart(2, "0"), pay, route: "USDC" }));
export function createBusinessWorkspace(api) {
  const { node: h, button, link, badge, recordSummary, records, ledger, render, announce, showDetail, panelContent, exportRows, workflows } = api;
  const { wizard, input, rows, panel, table } = workflows;
  let walletIndex = 0, selectedExpense = records.get("expenses")[0], supportCase = records.get("support")[0];
  const memberInfo = new WeakMap(), recipientInfo = new WeakMap(), annotations = new WeakMap(), caseReplies = new WeakMap(), caseDetails = new WeakMap(), batchInfo = new WeakMap(), expenseInfo = new WeakMap();
  let currentRun = {
    period: "November 2026", date: "2026-11-30", wallet: "Payroll",
    cadence: "One time", included: roster.map(person => person.label),
  };
  records.get("expenses").forEach((row, index) => expenseInfo.set(row, {
    receipt: "INV-" + (1204 - index), date: "2026-11-" + (22 - index),
    purpose: ["Business software", "Team travel", "Device security", "Design work"][index],
  }));
  const budgets = { reserve: "15000", review: "1000", cadence: "Weekly" }, allocationDrafts = [], exportHistory = [];
  const seedRuns = [["4.20", "3.50", "2.50", "1.80", "4.00", "2.75"], ["5.00", "4.00", "3.50"], ["4.20", "3.00", "2.50", "2.00", "3.00", "2.50"]];
  records.get("payouts").forEach((row, index) => batchInfo.set(row, { wallet: "Operations", asset: index === 1 ? "SOL" : "ZEC", label: row[0],
    payments: seedRuns[index].map((value, n) => ({ label: ["Design studio", "Research partner", "Infrastructure", "Security review", "Operations vendor", "Content collective"][n], destination: "EXAMPLE-" + (index === 1 ? "SOL" : "ZEC") + "-" + (n + 1), amount: value })) }));
  const teamRole = value => value.toLowerCase();
  const member = row => {
    if (!memberInfo.has(row)) memberInfo.set(row, { role: teamRole(row[1]), wallets: row[2] === "All wallets" ? [...walletNames] : row[2].split(", "),
      grants: [...(WALLET_PERMISSIONS[teamRole(row[1])] || WALLET_PERMISSIONS.member)] });
    return memberInfo.get(row);
  };
  const recipient = row => {
    if (!recipientInfo.has(row)) recipientInfo.set(row, { asset: row[0].includes("Infrastructure") ? "SOL" : "ZEC",
      destination: "EXAMPLE-SHIELDED-" + (row[0].includes("Infrastructure") ? "SOL-02" : "ZEC-01"), previous: "EXAMPLE-PREVIOUS-DESTINATION", requested: "Operations lead", reviewed: "Review desk" });
    return recipientInfo.get(row);
  };
  const intro = (title, copy, icon) => h("div", { class: "biz-intro" }, sculptedIcon(icon), h("div", {}, h("strong", {}, title), h("p", {}, copy)), h("span", { class: "biz-context" }, "Enterprise example"));
  const section = (title, ...content) => h("section", { class: "ws-section biz-section" }, h("h2", {}, title), content);
  const save = message => { render(); announce(message + " Saved in this example workspace."); };
  const queue = api.queueApproval;
  const close = api.closeDetail;
  function hub() {
    const payout = records.get("payouts")[0];
    const payroll = records.get("payroll")[0];
    const expense = records.get("expenses").find(row => row[3] === "Needs review");
    const recipient = records.get("business-recipients").find(row => row[3] === "Needs review");
    const pending = records.get("accounting").filter(row => row[3] !== "Reconciled");
    const ticket = records.get("support").find(row => row[3] !== "Resolved");
    return h("div", { class: "biz-workspace" }, intro("Your company, secured together", "Coordinate the people who prepare, review, and approve your payments.", "devices"),
      h("div", { class: "biz-hub" }, h("section", { class: "ws-panel biz-treasury-stage" },
        h("div", { class: "biz-stage-copy" }, h("h2", {}, "Every wallet has a purpose."), h("p", {}, "Showing the first " + Math.min(3, records.get("treasury").length) + " of " + records.get("treasury").length + " treasury wallets with their approval rules.")),
        h("div", { class: "biz-wallet-stack" }, records.get("treasury").slice(0, 3).map((row, index) => h("a", { class: "biz-wallet-slab", href: "#treasury", onclick: () => { walletIndex = index; } },
          sculptedIcon("wallet"), h("span", {}, h("strong", {}, row[0]), h("small", {}, row[2] + " approvals")), h("span", { class: "biz-slab-value" }, row[1])))),
        h("div", { class: "biz-stage-footer" }, link("Open treasury", "treasury", true), h("small", {}, records.get("treasury").length + " wallets · " + currency(records.get("treasury").reduce((sum, row) => sum + Number(row[1].replace(/[^\d.]/g, "")), 0)) + " allocated"))),
      h("section", { class: "ws-panel biz-review-desk" }, h("div", { class: "ws-panel-head" }, h("div", {}, h("h2", {}, "The review desk"), h("p", {}, "Keep money moving with the right checks."))),
        task(payout[0], payout[1] + " · " + payout[2], "payouts", "approvals", payout[3]),
        task(payroll[0] + " payroll", payroll[1] + " · " + payroll[2] + " planned", "payroll", "devices", payroll[3]),
        expense && task(expense[0], expense[2] + " · receipt attached", "expenses", "activity", expense[3],
          () => { selectedExpense = expense; }),
        recipient && task(recipient[0], "Check the proposed destination", "business-recipients", "addressBook", recipient[3]))),
      h("div", { class: "biz-bottom-grid" }, panel("People & responsibilities", "Enterprise access and payment signing stay separate", h("div", { class: "biz-roles-strip" },
        [["Finance", "Manage wallet duties"], ["Operations", "Prepare payments"], ["Review", "Check before approval"], ["Accounting", "Reconcile & export"]].map(([title, copy]) => h("div", {}, interfaceIcon("devices"), h("strong", {}, title), h("small", {}, copy))))),
        panel("Month end", "Check the records before exporting", h("div", {},
          task("Reconciliation", pending.length + " outstanding", "accounting", "activity",
            pending.length ? "Needs review" : "Reconciled"),
          ticket && task("Support desk", ticket[0], "support", "chat", ticket[3],
            () => { supportCase = ticket; })))));
  }
  function task(title, copy, id, icon, state, onclick) {
    return h("a", { class: "biz-task", href: "#" + id, onclick }, interfaceIcon(icon),
      h("span", {}, h("strong", {}, title), h("small", {}, copy)), badge(state), interfaceIcon("chevronRight"));
  }
  function team(page) {
    return h("div", { class: "biz-workspace" }, intro("A role for every responsibility", "Choose wallet duties for your team. Signing devices keep their own approval rule.", "devices"),
      h("div", { class: "biz-team-layout" }, panel("How access works", "Permission to prepare is separate from permission to sign", h("div", { class: "biz-role-matrix" },
        [["Admin", "People, wallet access, and billing", "security"], ["Preparer", "Recipients, payouts, and pay runs", "send"], ["Approver", "Review proposals and expense claims", "approvals"], ["Bookkeeper", "Accounting records and exports", "activity"]].map(([role, copy, icon]) => h("div", {}, interfaceIcon(icon), h("span", {}, h("strong", {}, role), h("small", {}, copy)))))),
        h("section", { class: "ws-panel biz-access-note" }, sculptedIcon("security"), h("h2", {}, "Wallet duties are not signing keys."), h("p", {}, "Inviting a teammate never enrolls a signing device or lowers the approval threshold."),
          rows([["Wallet scope", "Assigned wallets only"], ["Invitations", "Review before sharing"], ["Access changes", "Recorded in the member trail"]]))),
      section("Members & invitations", ledger(page)));
  }
  function inviteMember(existing) {
    const current = existing ? member(existing) : { role: "preparer", wallets: ["Operations"] };
    wizard({ title: existing ? "Review member access" : "Invite a team member", description: "Assign a role, choose wallets, and review the scope of access.", icon: "devices", submitLabel: existing ? "Save wallet duties" : "Create invitation",
      reviewNext: existing ? "Save these duties to the example workspace." : "Create an example invitation. The link grants no access and sends no message.",
      values: { label: existing?.[0] || "", role: current.role[0].toUpperCase() + current.role.slice(1), assigned: [...current.wallets] },
      steps: [{ label: "Member", fields: [f("label", "Member label"), f("role", "Role", { options: ["Preparer", "Approver", "Bookkeeper", "Admin", "Member"] })] },
        { label: "Wallet access", content: draft => h("div", {}, h("p", { class: "ws-muted" }, "Select the wallets this member can access. Their role determines the available duties."),
          h("div", { class: "biz-assignment-list" }, records.get("treasury").map(row => h("label", { class: "ent-rule" }, h("span", {}, h("strong", {}, row[0]), h("small", {}, row[2] + " signing approvals remain required")),
            h("input", { type: "checkbox", checked: draft.assigned.includes(row[0]), onchange: event => {
              draft.assigned = event.target.checked ? [...new Set([...draft.assigned, row[0]])] : draft.assigned.filter(name => name !== row[0]);
            } })))),
          h("p", { class: "ws-help" }, "Role duties: " + (WALLET_PERMISSIONS[teamRole(draft.role)] || []).map(value => value.replaceAll(".", " · ")).join(", "))),
          validate: draft => draft.assigned.length ? "" : "Assign at least one wallet before continuing." },
        { label: "Review", content: draft => rows([["Member", draft.label], ["Role", draft.role], ["Assigned wallets", draft.assigned.join(", ")], ["Signing authority", "Unchanged · existing devices only"], ["Invitation", existing ? "Existing member" : "Private link · not sent automatically"]]) }],
      finish: draft => {
        const row = existing || []; row.splice(0, row.length, draft.label, draft.role, draft.assigned.join(", "), existing?.at(-1) || "Invited");
        if (!existing) records.get("team").unshift(row);
        memberInfo.set(row, { role: teamRole(draft.role), wallets: draft.assigned, grants: [...WALLET_PERMISSIONS[teamRole(draft.role)]] }); render();
        if (!existing) showDetail(h("section", {}, h("h2", {}, "Invitation ready"), h("p", { class: "ws-muted" }, "Share a live invitation only with its intended recipient. This example link grants no access."),
          h("code", { class: "ws-code" }, "zigs-example:invite/" + records.get("team").length), rows([["Member", draft.label], ["Role", draft.role], ["Wallets", draft.assigned.join(", ")]]), button("Done", close, true)));
        announce(existing ? "Example wallet duties saved." : "Invitation created locally. No message was sent.");
      } }); return true;
  }
  function memberDetails(row) {
    const info = member(row);
    showDetail(h("section", {}, h("h2", {}, row[0]), rows([["Role", row[1]], ["Status", row.at(-1)], ["Wallet access", info.wallets.join(", ")], ["Signing devices", "Managed separately from business access"]]),
      h("div", { class: "biz-permission-tags" }, info.grants.map(grant => h("span", {}, grant.replaceAll(".", " · ")))),
      h("div", { class: "ws-actions ws-section" }, button("Review wallet duties", () => inviteMember(row), true), button(row.at(-1) === "Suspended" ? "Restore access" : "Suspend access", () => {
        row[row.length - 1] = row.at(-1) === "Suspended" ? "Active" : "Suspended"; save("Member access updated.");
      }), button("Close details", close))));
  }
  function treasury(page) {
    const wallets = records.get("treasury"), selected = wallets[Math.min(walletIndex, wallets.length - 1)];
    return h("div", { class: "biz-workspace" }, intro("Three wallets. Clear boundaries.", "See allocations and approval requirements before moving funds.", "wallet"),
      h("div", { class: "biz-wallet-board" }, wallets.map((row, index) => h("button", { class: "biz-wallet-tile", type: "button", "aria-pressed": String(row === selected), onclick: () => { walletIndex = index; render(); } },
        sculptedIcon("wallet"), h("span", {}, h("strong", {}, row[0]), h("small", {}, row[2] + " approvals")), h("span", { class: "biz-wallet-total" }, row[1])))),
      h("div", { class: "biz-split" }, panel(selected[0] + " allocation", "Every transfer keeps the source wallet’s approval rule", h("div", { class: "ws-pad" },
        rows([["Allocated value", selected[1]], ["Approval rule", selected[2]], ["Purpose", selected[0] === "Reserve" ? "Long-term company reserves" : selected[0] === "Payroll" ? "Upcoming compensation" : "Day-to-day operations"], ["Visibility", "Private wallet balances · example values"]]),
        h("div", { class: "ws-actions" }, button("Allocate funds", allocate, true), link("View approvals", "approvals")))),
        panel("Treasury policy", "Review guardrails before saving a policy", budgetForm())),
      allocationDrafts.length ? panel("Allocation requests", "Awaiting wallet approvals", table(["Source", "Destination", "Amount", "Status"], allocationDrafts.map(row => [row[0], row[1], row[2], badge("Needs review")]))) : null,
      section("Wallet directory", ledger(page)));
  }
  function budgetForm() {
    const reserve = input(amount("reserve", "Operating reserve · USD"), budgets.reserve), review = input(amount("review", "Extra review above · USD"), budgets.review), cadence = input(f("cadence", "Policy review", { options: ["Weekly", "Monthly"] }), budgets.cadence);
    return h("form", { class: "ws-form biz-policy-form", onsubmit: event => { event.preventDefault(); Object.assign(budgets, { reserve: reserve.control.value, review: review.control.value, cadence: cadence.control.value }); save("Treasury policy saved."); } },
      reserve.element, review.element, cadence.element, h("p", { class: "ws-help" }, "These are planning rules. They do not execute transfers or change cryptographic signing thresholds."), h("button", { class: "ws-btn", type: "submit" }, "Save treasury policy"));
  }
  function allocate() {
    const names = records.get("treasury").map(row => row[0]);
    wizard({ title: "Allocate treasury funds", description: "Choose a source and destination, then request approvals.", icon: "wallet", submitLabel: "Request allocation approvals", values: { source: "Operations", destination: "Reserve", asset: "ZEC", amount: "2.50" },
      steps: [{ label: "Allocation", fields: [f("source", "Source wallet", { options: names }), f("destination", "Destination wallet", { options: names }), f("asset", "Asset", { options: ["ZEC", "SOL"] }), amount("amount", "Amount")],
        validate: draft => draft.source === draft.destination ? "Choose different source and destination wallets." : "" },
      { label: "Review", content: draft => rows([["From", draft.source], ["To", draft.destination], ["Amount", draft.amount + " " + draft.asset], ["Approval rule", records.get("treasury").find(row => row[0] === draft.source)?.[2]], ["Fees", "A live proposal requires a current network fee"]]) }],
      finish: draft => { allocationDrafts.unshift([draft.source, draft.destination, draft.amount + " " + draft.asset]); queue("Treasury · " + draft.source + " to " + draft.destination, draft.amount + " " + draft.asset,
        { source: draft.source, asset: draft.asset, payments: [{ destination: draft.destination + " wallet", amount: draft.amount }] }); save("Allocation queued for wallet approvals."); } });
  }
  function addWallet() {
    wizard({ title: "Add a business wallet", description: "Give the wallet a purpose and review its signing requirements.", icon: "wallet", submitLabel: "Add wallet plan", values: { name: "", purpose: "", rule: "2 of 3" },
      steps: [{ label: "Wallet", fields: [f("name", "Wallet name"), f("purpose", "Purpose"), f("rule", "Approval rule", { options: ["2 of 3", "3 of 5"] })], validate: draft => records.get("treasury").some(row => row[0].toLowerCase() === draft.name.trim().toLowerCase()) ? "A wallet already uses this name." : "" },
        { label: "Review", content: draft => rows([["Wallet", draft.name], ["Purpose", draft.purpose], ["Approval rule", draft.rule], ["Next step", "Enroll and verify signing devices in the live wallet"]]) }],
      finish: draft => { records.get("treasury").push([draft.name, "$0.00", draft.rule, "Draft"]); save("Wallet plan added."); } }); return true;
  }
  function recipients(page) {
    const pending = records.get("business-recipients").filter(row => row.at(-1) === "Needs review");
    return h("div", { class: "biz-workspace" }, intro("Know exactly where a payout goes", "Review destination changes before they become available to a payment run.", "addressBook"),
      h("div", { class: "biz-split" }, panel("Destination review", pending.length + " change awaiting a second look", pending.length ? h("div", { class: "biz-change-preview" },
        h("div", { class: "biz-change-title" }, sculptedIcon("addressBook"), h("div", {}, h("h2", {}, pending[0][0]), h("p", {}, "Destination change · requested today"))),
        h("div", { class: "biz-address-compare" }, h("div", {}, h("span", {}, "Previous destination"), h("code", {}, recipient(pending[0]).previous)), h("div", {}, h("span", {}, "Proposed destination"), h("code", {}, recipient(pending[0]).destination))),
        h("p", { class: "ws-help" }, "Compare the full destination with the recipient through a separate trusted channel."),
        button("Review destination change", () => recipientDetails(pending[0]), true)) : h("p", { class: "ws-empty" }, "Every destination change has been reviewed.")),
        h("section", { class: "ws-panel biz-access-note" }, sculptedIcon("security"), h("h2", {}, "A label is not an address check."), h("p", {}, "A change creates a fresh review."),
          rows([["Changes requested by", "Assigned preparers"], ["Review completed by", "A separate reviewer"], ["Payout use", "Reviewed destinations only"]]))), section("Shared recipient directory", ledger(page)));
  }
  function proposeRecipient() {
    wizard({ title: "Propose a recipient", description: "Save the complete destination for a separate review.", icon: "addressBook", submitLabel: "Submit destination for review", values: { label: "", asset: "ZEC", destination: "EXAMPLE-SHIELDED-DESTINATION", purpose: "" },
      steps: [{ label: "Recipient", fields: [f("label", "Company label"), f("purpose", "Purpose"), f("asset", "Asset", { options: ["ZEC", "SOL"] }), f("destination", "Full example destination", { maxlength: 1024, hint: "This workspace uses non-fundable example destinations." })] },
      { label: "Review", content: draft => h("div", {}, rows([["Recipient", draft.label], ["Purpose", draft.purpose], ["Asset", draft.asset], ["Destination", draft.destination], ["Next step", "Separate review before payout use"]]), h("p", { class: "ws-help" }, "Example text is not a verified network address. A live wallet must validate its encoding and network.")) }],
      finish: draft => { const row = [draft.label, draft.purpose, "Today", "Needs review"]; records.get("business-recipients").unshift(row); recipientInfo.set(row, { asset: draft.asset, destination: draft.destination, previous: "New recipient", requested: "Operations lead", reviewed: "Review desk" }); save("Recipient submitted for review."); } }); return true;
  }
  function recipientDetails(row) {
    const info = recipient(row), check = h("input", { type: "checkbox", required: true });
    showDetail(h("section", {}, h("h2", {}, row[0]), rows([["Purpose", row[1]], ["Asset", info.asset], ["Requested by", info.requested], ["Previous", info.previous], ["Proposed destination", info.destination], ["Status", row.at(-1)]]),
      row.at(-1) === "Needs review" ? h("form", { class: "ws-form", onsubmit: event => { event.preventDefault(); row[2] = "Today"; row[3] = "Verified"; save("Example destination review recorded."); } },
        h("label", { class: "ent-rule" }, h("span", {}, "I checked the full destination through a separate channel"), check), h("button", { type: "submit", class: "ws-btn primary" }, "Approve destination")) : h("p", { class: "ws-help" }, "Reviewed by Review desk · Future changes require another review."), button("Close details", close)));
  }
  function payouts(page) {
    const selected = records.get("payouts")[0];
    const snapshot = batchInfo.get(selected);
    return h("div", { class: "biz-workspace" }, intro("One run. Every payment accounted for.", "Build the recipient list, review the complete amounts, and keep the wallet’s approval rule.", "approvals"),
      h("section", { class: "ws-panel biz-run-stage" }, h("div", { class: "biz-run-copy" }, h("h2", {}, selected[0]), h("p", {}, selected[1] + " · " + selected[2]),
        h("ol", { class: "biz-run-pipeline" }, ["Prepare", "Check recipients", "Wallet approvals", "Payment tracking"].map((label, index) => h("li", { class: index < 2 ? "done" : "" }, interfaceIcon(index < 2 ? "check" : "approvals"), label))),
        h("div", { class: "ws-actions" }, button("Review payout run", () => batchDetails(selected), true), button("Build a new run", preparePayout))), sculptedIcon("approvals")),
      panel("Recipient snapshot", "Example destinations; each live proposal requires network and encoding checks", table(["Recipient", "Route", "Amount", "Review"],
        snapshot.payments.map(payment => [payment.label, "Shielded " + snapshot.asset, payment.amount + " " + snapshot.asset, badge(selected[3] === "Completed" ? "Completed" : "Needs review")]))), section("Payout runs", ledger(page)));
  }
  function payoutRows(draft) {
    const limit = draft.asset === "SOL" ? 1 : 8;
    const guidance = draft.asset === "SOL" ? "One SOL recipient per proposal." : "Up to eight ZEC recipients per run.";
    draft.payments ||= [{ label: "Design studio", destination: "EXAMPLE-" + draft.asset + "-01", amount: "2.50" }];
    const body = h("div", { class: "biz-payment-list" }), error = h("p", { class: "ws-error", role: "alert" });
    const draw = () => body.replaceChildren(...draft.payments.map((payment, index) => {
      const fields = [input(f("label", "Recipient label"), payment.label), input(f("destination", "Full example destination", { maxlength: 1024 }), payment.destination),
        input(f("amount", "Amount", { type: "number", min: draft.asset === "SOL" ? "0.000000001" : "0.00000001", step: "any", max: "10000000" }), payment.amount)];
      fields.forEach((value, n) => value.control.addEventListener("input", () => { payment[["label", "destination", "amount"][n]] = value.control.value; }));
      return h("fieldset", { class: "biz-payment-row" }, h("legend", {}, "Recipient " + (index + 1)), fields.map(value => value.element), button("Remove", () => { draft.payments.splice(index, 1); draw(); }, false, { disabled: draft.payments.length === 1, "aria-label": "Remove recipient " + (index + 1) }));
    })); draw();
    const csv = h("textarea", { class: "ws-input", "aria-label": "Payout CSV", placeholder: PAYOUT_CSV_HEADER, maxlength: "100000" });
    return h("div", { class: "ws-form" }, body, button("Add recipient", () => { if (draft.payments.length >= limit) { error.textContent = draft.asset === "SOL" ? "SOL supports one recipient per proposal." : "Use up to eight recipients in this example run."; return; } draft.payments.push({ label: "", destination: "", amount: "" }); draw(); }),
      h("details", { class: "biz-csv" }, h("summary", {}, "Import a recipient list"), h("p", { class: "ws-help" }, guidance + " Paste a CSV with the six columns shown below. Amounts retain their exact asset precision."), csv,
        button("Load CSV rows", () => { try {
          const parsed = parsePayoutCsv(csv.value);
          if (!parsed.length) throw Error("Add at least one recipient below the CSV header.");
          if (parsed.length > limit) throw Error("Row " + (limit + 2) + " exceeds the limit. " + guidance);
          const mismatch = parsed.findIndex(row => row.asset !== draft.asset);
          if (mismatch >= 0) throw Error("Row " + (mismatch + 2) + " must use " + draft.asset + ".");
          draft.payments = parsed.map(row => ({ label: row.label, destination: row.address, amount: formatAtomic(row.amountAtomic, row.asset) })); error.textContent = ""; draw();
        } catch (e) { error.textContent = e.message; } })), error,
      h("p", { class: "ws-help" }, draft.asset === "SOL" ? "SOL uses one recipient per proposal." : "ZEC batches support up to eight recipients in this example."));
  }
  function paymentTotal(draft) { return formatAtomic(draft.payments.reduce((sum, payment) => sum + BigInt(displayToAtomic(payment.amount, draft.asset)), 0n).toString(), draft.asset) + " " + draft.asset; }
  function preparePayout() {
    wizard({ title: "Prepare a payout run", description: "Build the list, check every destination, and request approvals.", icon: "approvals", submitLabel: "Request payout approvals",
      reviewNext: "Add this run to the example approval queue. No payments are sent.",
      values: { label: "", wallet: "Operations", asset: "ZEC" },
      steps: [{ label: "Run details", fields: [f("label", "Run name"), f("wallet", "Source wallet", { options: records.get("treasury").map(row => row[0]) }), f("asset", "Asset", { options: ["ZEC", "SOL"] })] },
        { label: "Recipients", content: payoutRows, validate: draft => { try {
          if (draft.asset === "SOL" && draft.payments.length > 1) return "SOL supports one recipient. Remove recipients starting with row 2 or go back and choose ZEC.";
          if (!draft.payments.length || draft.payments.some(row => !row.label.trim() || !row.destination.trim())) return "Add a recipient label and full destination to every row.";
          if (new Set(draft.payments.map(row => row.destination)).size !== draft.payments.length) return "Each recipient needs a distinct destination.";
          paymentTotal(draft); return "";
        } catch (e) { return e.message; } } },
        { label: "Review", content: draft => h("div", {}, rows([["Run", draft.label], ["Source", draft.wallet], ["Total", paymentTotal(draft)], ["Approval rule", records.get("treasury").find(row => row[0] === draft.wallet)?.[2]], ["Network fee", "Requires live preparation"]]),
          table(["Recipient", "Full destination", "Amount"], draft.payments.map(row => [row.label, h("code", { class: "biz-address" }, row.destination), row.amount + " " + draft.asset])),
          h("p", { class: "ws-help" }, "Review the complete destinations. These example identifiers are not valid payment addresses; a live proposal requires encoding, network, balance, and fee checks.")) }],
      finish: draft => { const row = [draft.label, draft.payments.length + " recipients", paymentTotal(draft), "Needs review"]; records.get("payouts").unshift(row); batchInfo.set(row, structuredClone(draft)); queue("Payout run · " + draft.label, paymentTotal(draft), draft, row); save("Payout run queued for approvals."); } }); return true;
  }
  function batchDetails(row) {
    const info = batchInfo.get(row);
    showDetail(h("section", { class: "workspace-review-confirmation" }, h("h2", {}, row[0]),
      h("p", { class: "ws-muted" }, "Example payout batch."),
      recordSummary("Batch total", row[2], row[3]),
      rows([["Recipients", row[1]], ["Source", info?.wallet || "Operations"]]),
      info ? table(["Recipient", "Destination", "Amount"], info.payments.map(payment => [payment.label, payment.destination, payment.amount + " " + info.asset])) : h("p", { class: "ws-help" }, "The sample run contains six recipients. Open a newly prepared run to inspect every entered row."),
      h("div", { class: "ws-actions" },
        row[3] === "Draft" ? button("Request approvals", () => { row[3] = "Needs review"; queue("Payout run · " + row[0], row[2], info, row); save("Payout approval requested."); }, true)
          : row[3] === "Completed" ? null : link("Open approvals", "approvals"),
        button("Close details", close))));
  }
  function members(run) {
    return roster.filter(person => run.included.includes(person.label));
  }
  function compensation(run) {
    return members(run).reduce((sum, person) => sum + person.pay, 0);
  }
  function rosterView(draft) {
    const subtotal = h("p", { role: "status" });
    function update() {
      subtotal.textContent = currency(compensation(draft)) + " USDC equivalent · "
        + draft.included.length + " included · " + (roster.length - draft.included.length) + " excluded";
    }
    update();
    return h("div", {}, subtotal, h("div", { class: "biz-roster" }, roster.map(person =>
      h("label", { class: "ent-rule" },
        h("span", {}, h("strong", {}, person.label), h("small", {}, currency(person.pay) + " · USDC plan")),
        h("input", { type: "checkbox", checked: draft.included.includes(person.label), onchange: event => {
          draft.included = event.target.checked ? [...draft.included, person.label]
            : draft.included.filter(value => value !== person.label);
          update();
        } })))),
      h("p", { class: "ws-help" }, "USDC is the planning unit. Execution requires a supported shielded route."));
  }
  function payroll(page) {
    const total = compensation(currentRun).toLocaleString("en-US", { minimumFractionDigits: 2 }) + " USDC";
    const rule = records.get("treasury").find(row => row[0] === currentRun.wallet)?.[2];
    return h("div", { class: "biz-workspace" }, intro("Pay runs with a private review", "Compensation planning, recipient checks, and approval snapshots in one place.", "devices"),
      h("div", { class: "biz-payroll-layout" }, h("section", { class: "ws-panel biz-payroll-plan" },
        h("div", { class: "biz-stage-copy" }, h("h2", {}, currentRun.period), h("p", {}, currentRun.included.length + " recipients · " + currentRun.date + " · " + currentRun.wallet + " wallet")),
        h("div", { class: "biz-payroll-sheet" }, h("div", {}, h("span", {}, "Compensation"), h("strong", {}, total)), h("div", {}, h("span", {}, "Adjustments"), h("strong", {}, "0.00 USDC")), h("div", {}, h("span", {}, "Net pay run"), h("strong", {}, total))),
        h("div", { class: "biz-stage-footer" }, button("Prepare pay run", preparePayroll, true), badge(records.get("payroll")[0][3]))),
      h("section", { class: "ws-panel biz-access-note" }, sculptedIcon("lock"), h("h2", {}, "Review a fixed compensation snapshot."), h("p", {}, "Changing an amount or destination creates a fresh review. Enterprise access does not change who can sign."), rows([["Source wallet", currentRun.wallet], ["Approval rule", rule], ["Live execution", "Requires a supported shielded asset route"]]))),
      panel("Compensation register", "Synthetic member labels · assigned payroll reviewers", table(["Member", "Planned amount", "Asset", "Review"], members(currentRun).map(person => [person.label, currency(person.pay), person.route, badge("Ready")]))),
      section("Pay-run history", h("p", { class: "ws-help" }, "USDC totals are planned amounts. Execution requires a supported shielded route."), ledger(page)));
  }
  function preparePayroll() {
    wizard({ title: "Prepare a pay run", description: "Review the pay period, roster, and compensation snapshot.", icon: "lock", submitLabel: "Request payroll review", values: currentRun,
      steps: [{ label: "Pay period", fields: [f("period", "Pay period"), f("date", "Pay date", { type: "date" }), f("wallet", "Source wallet", { options: records.get("treasury").map(row => row[0]) }), f("cadence", "Schedule", { options: ["One time", "Monthly"] })] },
      { label: "Roster", content: rosterView, validate: draft => draft.included.length ? "" : "Include at least one member in the pay run." },
      { label: "Review", content: draft => rows([["Pay period", draft.period], ["Pay date", draft.date], ["Members", String(draft.included.length)], ["Compensation", currency(compensation(draft)) + " USDC equivalent"], ["Source", draft.wallet], ["Schedule", draft.cadence], ["Approval rule", records.get("treasury").find(row => row[0] === draft.wallet)?.[2] + " signing devices"], ["Execution", "Supported shielded route must be checked"]]) }],
      finish: draft => { currentRun = draft; const total = compensation(draft).toFixed(2) + " USDC";
        const row = [draft.period, draft.included.length + " recipients", total, "Needs review"];
        records.get("payroll").unshift(row);
        queue("Payroll · " + draft.period, total + " · route review required",
          { wallet: draft.wallet, asset: "USDC · planning", facts: [["Pay date", draft.date], ["Schedule", draft.cadence], ["Execution", "Destination and supported shielded route checks required · no transfer created"]],
            payments: members(draft).map(person => ({ destination: person.label + " · destination pending", amount: person.pay.toFixed(2) })) }, row); save("Compensation snapshot queued for review."); } }); return true;
  }
  function receiptPaper(row) {
    return h("div", { class: "biz-receipt" }, h("div", { class: "biz-receipt-brand" }, interfaceIcon("activity"), "Receipt"), h("strong", {}, row[0]), h("small", {}, "Example supplier · " + (expenseInfo.get(row).receipt)),
      h("div", { class: "biz-receipt-rule" }), h("div", {}, h("span", {}, "Category"), h("span", {}, row[1])), h("div", {}, h("span", {}, "Date"), h("span", {}, expenseInfo.get(row).date)),
      h("div", {}, h("span", {}, "Reference"), h("span", {}, expenseInfo.get(row).receipt)), h("div", { class: "biz-receipt-total" }, h("span", {}, "Total"), h("strong", {}, row[2])), h("small", {}, "Receipt reference attached · example record"));
  }
  function expenses(page) {
    if (!records.get("expenses").includes(selectedExpense)) selectedExpense = records.get("expenses")[0];
    return h("div", { class: "biz-workspace" }, intro("From receipt to reimbursement", "Review the business purpose and evidence before queueing a wallet payment.", "activity"),
      h("div", { class: "ws-panel biz-expense-desk" }, h("div", { class: "biz-receipt-stage" }, receiptPaper(selectedExpense)),
        h("div", { class: "biz-expense-summary" }, h("div", { class: "ent-title-with-icon" }, h("div", {}, h("h2", {}, selectedExpense[0]), h("p", {}, "Submitted by Operations lead")), sculptedIcon("approvals")),
          rows([["Claimed amount", selectedExpense[2]], ["Category", selectedExpense[1]], ["Receipt", expenseInfo.get(selectedExpense).receipt + " · attached"], ["Status", selectedExpense[3]], ["Policy", "Receipt required · business purpose reviewed"]]),
          h("div", { class: "ws-actions" }, button("Review expense", () => expenseDetails(selectedExpense), true), button("Submit another expense", submitExpense)), h("p", { class: "ent-privacy-note" }, "Approving a claim does not send a reimbursement. The wallet’s payment review and signing rule still apply."))),
      section("Claims & reimbursements", ledger(page)));
  }
  function submitExpense() {
    wizard({ title: "Submit an expense", description: "Include the purpose, amount, and receipt reference for review.", icon: "activity", submitLabel: "Submit expense for review", values: { label: "", amount: "", currency: "USD", category: "Software", purpose: "", receipt: "", date: "2026-11-22" },
      steps: [{ label: "Expense", fields: [f("label", "Expense title"), amount("amount", "Amount"), f("currency", "Currency", { options: ["USD", "EUR"] }), f("category", "Category", { options: ["Software", "Travel", "Equipment"] })] },
      { label: "Evidence", fields: [f("purpose", "Enterprise purpose"), f("receipt", "Receipt reference"), f("date", "Receipt date", { type: "date" })], copy: "Use an invoice or receipt reference. This workspace does not upload files or share financial documents." },
      { label: "Review", content: draft => rows([["Expense", draft.label], ["Amount", currency(draft.amount, draft.currency)], ["Category", draft.category], ["Purpose", draft.purpose], ["Receipt", draft.receipt], ["Receipt date", draft.date], ["Next step", "Expense review, then a separate payment proposal"]]) }],
      finish: draft => { const row = [draft.label, draft.category, currency(draft.amount, draft.currency), "Needs review"]; records.get("expenses").unshift(row); expenseInfo.set(row, { receipt: draft.receipt, purpose: draft.purpose, date: draft.date }); selectedExpense = row; save("Expense submitted for review."); } }); return true;
  }
  function expenseDetails(row) {
    selectedExpense = row;
    showDetail(h("section", {}, h("h2", {}, row[0]), rows([["Amount", row[2]], ["Category", row[1]], ["Receipt", expenseInfo.get(row).receipt], ["Receipt date", expenseInfo.get(row).date], ["Purpose", expenseInfo.get(row).purpose], ["Status", row[3]], ["Submitted by", "Operations lead"]]),
      h("div", { class: "ws-actions" }, row[3] === "Needs review" ? button("Approve expense", () => { row[3] = "Approved"; save("Claim approved. Reimbursement remains a separate wallet action."); }, true)
        : row[3] === "Approved" ? button("Queue reimbursement review", () => { queue("Expense · " + row[0], row[2] + " · route pending",
          { facts: [["Expense", row[0]], ["Amount", row[2]], ["Receipt", expenseInfo.get(row).receipt], ["Receipt date", expenseInfo.get(row).date], ["Execution", "Recipient and supported payment route still required · no reimbursement created"]] }); row[3] = "Payment review"; save("Reimbursement queued for wallet review."); }, true) : badge(row[3]),
        button("Close details", close))));
  }
  function accounting(page) {
    const pending = records.get("accounting").filter(row => row[3] !== "Reconciled").length;
    return h("div", { class: "biz-workspace" }, intro("Close the books with a clear trail", "Categorize movements, resolve exceptions, and export a reviewed scope.", "activity"),
      h("div", { class: "biz-accounting-layout" }, panel("November close", pending ? pending + " record needs reconciliation" : "Every record is reconciled", h("ol", { class: "biz-close-list" },
        [["Check wallet movements", "Compare records with wallet activity", true], ["Resolve exceptions", pending + " awaiting categorization or review", !pending], ["Export reviewed records", "Choose wallets and an export period", false]].map(([label, copy, done]) => h("li", {}, interfaceIcon(done ? "check" : "activity"), h("span", {}, h("strong", {}, label), h("small", {}, copy)))))),
        h("section", { class: "ws-panel biz-export-stage" }, sculptedIcon("activity"), h("h2", {}, "Before you export"),
          h("ul", {}, h("li", {}, "Check the period and assigned wallets."),
            h("li", {}, "Match each reference and amount to wallet activity."),
            h("li", {}, "Review the category and reconciliation status.")), button("Prepare ledger export", () => prepareExport(page), true))),
      ledger(page), exportHistory.length ? panel("Export history", "Files generated locally in this session", table(["Period", "Scope", "Records", "Created"], exportHistory)) : null);
  }
  function accountingDetails(row) {
    const category = input(f("category", "Accounting category", { options: ["Professional services", "Hosting", "Internal transfer", "Equipment", "Software", "Travel"] }), row[1]);
    const note = input(f("note", "Reconciliation note", { required: false }), annotations.get(row) || "");
    showDetail(h("section", {}, h("h2", {}, row[0]), rows([["Amount", row[2]], ["Status", row[3]], ["Scope", "Assigned wallet records"]]),
      h("form", { class: "ws-form", onsubmit: event => { event.preventDefault(); row[1] = category.control.value; row[3] = "Reconciled"; annotations.set(row, note.control.value); save("Accounting record reconciled."); } },
        category.element, note.element, h("button", { class: "ws-btn primary", type: "submit" }, "Save reconciliation"))));
  }
  function prepareExport(page) {
    wizard({ title: "Prepare a ledger export", description: "Choose the period and reconciliation scope before generating a file.", icon: "activity", submitLabel: "Export reviewed CSV", values: { period: "November 2026", scope: "Reconciled records", wallets: "Assigned wallets", format: "CSV" },
      steps: [{ label: "Export scope", fields: [f("period", "Period", { options: ["November 2026"] }), f("scope", "Record scope", { options: ["Reconciled records", "All records with status"] }), f("wallets", "Wallet scope", { options: ["Assigned wallets"] }), f("format", "File format", { options: ["CSV"] })] },
      { label: "Review", content: draft => rows([["Period", draft.period], ["Scope", draft.scope], ["Wallets", draft.wallets], ["Columns", page.columns.join(", ")], ["Delivery", "Local download · no external sharing"]]) }],
      finish: draft => { const original = page.filteredRows; page.filteredRows = records.get("accounting").filter(row => draft.scope !== "Reconciled records" || row[3] === "Reconciled");
        const count = page.filteredRows.length; exportRows(page); page.filteredRows = original; exportHistory.unshift([draft.period, draft.scope, String(count), "Just now"]); render(); } });
  }
  function caseTitle(row) {
    const [id, ...subject] = row[0].split(" · ");
    return [h("small", {}, id), h("span", {}, subject.join(" · "))];
  }
  function support(page) {
    const selected = supportCase;
    const replies = caseReplies.get(selected) || [];
    return h("div", { class: "biz-workspace" }, intro("A support desk with context you control", "Keep the case history together and choose what wallet information to share.", "chat"),
      h("div", { class: "ws-panel biz-support-desk" }, h("aside", { class: "biz-case-list", "aria-label": "Support cases" }, records.get("support").map(row => button(caseTitle(row), () => { supportCase = row; render(); }, row === selected))),
        h("section", { class: "biz-case-thread" }, h("div", { class: "biz-case-heading" }, h("div", {}, h("h2", {}, caseTitle(selected)), h("p", {}, selected[1] + " · Updated " + selected[2].toLowerCase())), badge(selected[3])),
          h("div", { class: "biz-support-message" }, h("small", {}, "Operations desk"), h("p", {}, caseDetails.get(selected)?.description || "Please help us review this request and its wallet context.")),
          h("div", { class: "biz-support-message support" }, h("small", {}, "Support team · example reply"), h("p", {}, selected[1] === "Accounting" ? "Choose the accounting period, resolve any exceptions, and review the scope before exporting. The export stays on your device." : "Keep the relevant wallet and record references in this thread. Never include signing keys or backup material.")),
          replies.map(text => h("div", { class: "biz-support-message" }, h("small", {}, "Your team"), h("p", {}, text))), replyForm(selected),
          selected[3] !== "Resolved" ? button("Resolve request", () => { selected[3] = "Resolved"; save("Support request resolved."); }) : null)),
      section("Request history", ledger(page)));
  }
  function replyForm(row) {
    const message = h("textarea", { class: "ws-input", "aria-label": "Support reply", required: true, maxlength: "2000", placeholder: "Add a reply for the support team…" });
    return h("form", { class: "ws-form biz-reply-form", onsubmit: event => { event.preventDefault(); if (!message.value.trim()) return; const replies = caseReplies.get(row) || []; replies.push(message.value.trim()); caseReplies.set(row, replies); row[2] = "Today"; save("Reply added locally. No message was sent."); } }, message, h("button", { class: "ws-btn", type: "submit" }, "Add reply"));
  }
  function supportRequest() {
    wizard({ title: "Create a support request", description: "Describe the issue and review exactly which context is included.", icon: "chat", submitLabel: "Create support request", values: { subject: "", topic: "Wallet access", wallet: "Operations", description: "", context: "Wallet label and record references only" },
      steps: [{ label: "Request", fields: [f("subject", "Subject"), f("topic", "Topic", { options: ["Wallet access", "Payments", "Accounting", "Billing"] }), f("wallet", "Wallet", { options: records.get("treasury").map(row => row[0]) }), f("description", "Description", { multiline: true, maxlength: 2000 })] },
      { label: "Shared context", fields: [f("context", "Context to include", { options: ["Wallet label and record references only", "Description only"] })], copy: "Do not include private keys, backup files, passkeys, or full recipient details. Nothing is sent from this example workspace." },
      { label: "Review", content: draft => rows([["Subject", draft.subject], ["Topic", draft.topic], ["Wallet", draft.context === "Description only" ? "Excluded" : draft.wallet], ["Description", draft.description], ["Included context", draft.context]]) }],
      finish: draft => { const row = ["SUP-" + (25 + records.get("support").length) + " · " + draft.subject, draft.topic, "Today", "Open"]; records.get("support").unshift(row); supportCase = row; caseDetails.set(row, { description: draft.description, context: draft.context }); caseReplies.set(row, []); save("Support request created locally."); } }); return true;
  }
  const views = { business: hub, team, treasury, "business-recipients": recipients, payouts, payroll, expenses, accounting, support };
  return {
    view(page) { return views[page.id]?.(page) || null; },
    primary(page) { return ({ team: inviteMember, treasury: addWallet, "business-recipients": proposeRecipient, payouts: preparePayout, payroll: preparePayroll, expenses: submitExpense, support: supportRequest }[page.id])?.() || false; },
    review(page, row) {
      const handler = { team: memberDetails, "business-recipients": recipientDetails, payouts: batchDetails, expenses: expenseDetails, accounting: accountingDetails,
        payroll: value => { showDetail(h("section", {}, h("h2", {}, value[0]), rows([["Recipients", value[1]], ["Planned total", value[2]], ["Status", value[3]], ["Execution", "Supported shielded route required"]]), button("Prepare another pay run", preparePayroll), link("Open approvals", "approvals"))); },
        support: value => { supportCase = value; showDetail(h("section", {}, h("h2", {}, value[0]), rows([["Topic", value[1]], ["Status", value[3]], ["Context", caseDetails.get(value)?.context || "Wallet label and record references only"]]), replyForm(value), button("Close details", close))); } }[page.id];
      if (!handler) return false; handler(row); return true;
    },
  };
}
