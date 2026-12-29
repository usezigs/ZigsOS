import { devnetReaderAvailable, openBusinessReader } from "./tor-business-read.js";
import { validGateway } from "./tor-transport.js";
import { icon, sculptedIcon } from "./app-icons.js";
import { state, ui } from "./app-state.js";
import { act, copyBtn, el, emptyPanel, errorPanel, stateSkeleton } from "./app-dom.js";
import { loadingWindow, when } from "./app-kit.js";
import { focusAfter, render } from "./app-loop.js";
import { gkeys, mySeatSecrets } from "./app-keystore.js";
import { closeSession, openGroup, openSession } from "./app-groups.js";
import { BUSINESS_TOOLS, WALLET_PERMISSIONS, planPrice, requireWalletPermission, subscriptionActive } from "./wallet-plan-model.js";
import { ACCOUNTING_FIELDS, PAYOUT_CSV_HEADER, displayToAtomic, formatAtomic, parsePayoutCsv,
  payoutVisibility, validOperationDestination, validatePayoutRows } from "./business-operations-model.js";
import { businessTabPermission, businessToolGlyphs, followBusinessRoute, openBusinessTab } from "./app-plan-navigation.js";
import { currentBusinessSnapshot, currentPlanWalletId, effectiveWalletPlan, ensureBusinessProfile, loadKnownBusinesses,
  planRandomId, planServiceClient, planState, plansFeatureEnabled, refreshBusiness, rememberBusiness } from "./app-plan-state.js";
import { openEnterpriseOverview } from "./app-plans-view.js";
import { sol, solLoad, solMode, solanaReviewMode } from "./app-sol.js";
import { openSend } from "./app-send.js";
import { reopenIntentProposal } from "./app-payments.js";
import { openBusinessAccessBackup } from "./app-business-backup.js";
import { solProposalCosts } from "./sol-proposal-costs.js";

const collections = { "business-recipients": "recipients", payouts: "batches", payroll: "batches", expenses: "expenses", accounting: "batches" };
const signingWalletRoutes = new Set(["zec-shielded", "zec-transparent", "sol-private"]);
const artwork = { "business-overview": "wallet", team: "devices", treasury: "wallet", "business-recipients": "addressBook", payouts: "approvals",
  payroll: "devices", expenses: "activity", accounting: "activity", support: "chat" };
const descriptions = { "business-overview": "Your company wallets, current balances and payment reviews in one place.", team: "Invite colleagues and assign duties for specific wallets. Signing devices remain separate.",
  treasury: "Balances and pending approvals for the wallets you can access.", "business-recipients": "Review destination changes before they can be used in a payout.",
  payouts: "Prepare, review, and track payouts through your existing wallet approval rule.",
  payroll: "Use a private Zcash or Solana destination for each recipient. Public routes stop the entire pay run.",
  expenses: "Submit receipts, review claims, and reimburse through wallet approvals.",
  accounting: "Annotate records and export a reviewed, authorized scope.", support: "Choose the context you share with Zigs support." };
const workspaces = new Map();
const readLoading = loadingWindow(render);
export function clearBusinessWorkspace() { workspaces.clear(); }
function workspace() {
  const key = [planState.selectedBusiness, currentPlanWalletId(), ui.tab].join(":");
  if (!workspaces.has(key)) workspaces.set(key, { key, data: null, loading: false, error: "", form: {}, selected: null, preview: null });
  return workspaces.get(key);
}
function checkWalletPermission(capability) {
  const snapshot = currentBusinessSnapshot();
  return requireWalletPermission({ member: snapshot?.member, businessId: snapshot?.business.id,
    walletId: currentPlanWalletId(), capability, subscription: snapshot?.business.subscription });
}
function can(capability) {
  try { return checkWalletPermission(capability); } catch { return false; }
}
const call = (command) => planServiceClient().command(currentBusinessSnapshot().business.id, { walletId: currentPlanWalletId(), ...command });
const button = (label, run, attrs = {}) => el("button", { class: "btn", type: "button", onclick: run, ...attrs }, label);
const note = (copy) => el("p", { class: "small muted" }, copy);
const heading = (title, copy, attrs = {}) => el("header", { class: "business-section-head" },
  el("h2", attrs, title), copy ? note(copy) : null);
const empty = (title, help = "Records for this wallet will appear here.") =>
  emptyPanel({ art: artwork[ui.tab] || "wallet", title, help });
const status = (value, label = value.replaceAll("-", " "), tone = "plain") => el("span", { class: "badge " + tone }, label);
function batchStatusLabel(batch) {
  if (batch.status === "partial") return "Some payments settled";
  if (batch.status !== "approval-pending") return batch.status.replaceAll("-", " ");
  const rows = batch.rows || batch.items;
  return rows?.length && rows.every((row) => row.status === "awaiting-wallet-proposal")
    ? "Queued for wallet review" : "Wallet follow-up needed";
}
function payoutRowStatusLabel(row) {
  if (row.status === "awaiting-wallet-proposal") return "Wallet review needed";
  if (row.status === "approval-pending") return row.privateClaim && row.proposalId
    ? "Proposal reference reserved" : "Check wallet approval status";
  return row.status.replaceAll("-", " ");
}
const businessLedgerRecord = (label, batch, ...actions) =>
  el("div", { class: "business-record business-ledger-record" },
    el("div", { class: "business-ledger-copy" }, el("strong", {}, label),
      el("p", { class: "fig small muted business-ledger-amounts" },
        Object.entries(batch.totals).map(([asset, amount]) => formatAtomic(amount, asset) + " " + asset).join(" · "))),
    status(batch.status, batchStatusLabel(batch)), el("div", { class: "business-ledger-actions" }, ...actions));
function field(w, key, label, opts = {}) {
  const { type = "text", options, ...attrs } = opts;
  const change = (event) => {
    const value = type === "checkbox" ? event.target.checked : event.target.value;
    if (value === w.form[key]) return;
    w.form[key] = value;
    if (w.preview) {
      w.preview = null;
      render();
    }
    if (key === "message" && w.form.confirmContext) {
      w.form.confirmContext = false;
      render();
    }
  };
  const fieldId = ["business-field", ui.tab, w.form.memberId || w.form.id || "new", key].join("-");
  const input = options ? el("select", { class: "input", id: fieldId, "data-key": fieldId, "aria-labelledby": fieldId + "-label", onchange: change, ...attrs },
    options.map(([value, text]) => el("option", { value, selected: (w.form[key] ?? options[0][0]) === value }, text)))
    : el(type === "textarea" ? "textarea" : "input", { class: "input", id: fieldId, "data-key": fieldId, "aria-labelledby": fieldId + "-label",
      ...(type !== "textarea" ? { type } : {}), value: w.form[key] || "", oninput: change, ...attrs }, type === "textarea" ? w.form[key] || "" : null);
  return el("label", { class: "field" }, el("span", { id: fieldId + "-label" }, label), input);
}
function action(w, run, refresh = true, { onSuccess, focusError = (key) => focusAfter(key, true) } = {}) {
  return async (event) => {
    event?.preventDefault(); if (w.loading) return;
    w.error = ""; w.loading = true; render();
    try {
      await run();
      if (refresh) { w.data = null; await loadWorkspace(w, true); }
      if (!w.error) onSuccess?.();
    }
    catch (error) {
      w.error = error.message || "This operation did not finish. Check its status before retrying.";
      const first = Object.entries(w.rowErrors || {})[0];
      focusError(first ? `payout-row-${first[0]}-${first[1].fields[0] || "address"}` : "business-command-error");
    }
    finally { w.loading = false; render(); }
  };
}
export function invalidateBusinessWorkspace() {
  const w = workspace(); w.data = null; w.error = ""; w.preview = null;
}
export async function loadBusinessWorkspace() { const w = workspace(); w.data = null; return loadWorkspace(w, true); }
async function loadWorkspace(w, explicit = false) {
  if (workspace().key !== w.key) return;
  if (w.loading && !explicit || w.data || !businessTabPermission(ui.tab)) return;
  const tab = ui.tab, businessId = currentBusinessSnapshot()?.business.id, walletId = currentPlanWalletId();
  if (!businessId) return;
  w.loading = true;
  try {
    await refreshBusiness(businessId);
    const client = planServiceClient(), command = (c) => client.command(businessId, { walletId, ...c });
    if (tab === "team") {
      const [members, invitations] = await Promise.all([command({ type: "member.list" }), command({ type: "invitation.list" })]);
      w.data = { members: members.members, invitations: invitations.invitations, memberCursor: members.cursor, invitationCursor: invitations.cursor };
    } else if (["treasury", "business-overview"].includes(tab)) w.data = await command({ type: "treasury.snapshot" });
    else if (collections[tab]) {
      w.data = await command({ type: "operations.snapshot", collection: collections[tab] });
      if (["payouts", "payroll"].includes(tab)) w.data.schedules = (await command({ type: "operations.snapshot", collection: "schedules" })).records;
      if (["payouts", "payroll"].includes(tab) && can("recipients.read")) w.data.recipients = (await command({ type: "operations.snapshot", collection: "recipients" })).records;
      if (tab === "accounting") {
        const { records } = await command({ type: "operations.snapshot", collection: "annotations" });
        w.data.annotations = new Map(records.map(item => [item.batchId + ":" + item.itemId, item]));
      }
      if (w.selected) w.selected = w.data.records.find((record) => record.id === w.selected.id)
        || (await command({ type: "batch.get", id: w.selected.id })).batch;
    } else w.data = {};
  } catch (error) { w.data = null; w.error = error.message; }
  finally { w.loading = false; if (workspace().key === w.key) render(); }
}
function walletChoice(snapshot) {
  return el("label", { class: "field business-wallet-picker" }, el("span", {}, "Source wallet"),
    el("select", { class: "input", "aria-label": "Source wallet", onchange: (event) => {
      const id = event.target.value; planState.businessWalletId = id;
      if (gkeys[id]) openGroup(id); else openGroup(null);
      openBusinessTab(ui.tab);
    } }, snapshot.wallets.map((wallet) => el("option", { value: wallet.id, selected: wallet.id === currentPlanWalletId() }, wallet.label || "Wallet"))));
}
export function businessWorkspaceView() {
  const tab = ui.tab, descriptor = tab === "business-overview" ? [tab, "Business overview"] : BUSINESS_TOOLS.find(([id]) => id === tab), snapshot = currentBusinessSnapshot();
  const root = { class: "page business-workspace", id: "panel-" + tab, "data-key": "panel-" + tab, tabindex: "-1" };
  const route = planState.routeAccess;
  if (route?.tab === tab && route.businessId === planState.selectedBusiness
    && route.walletId === currentPlanWalletId()) {
    if (route.state === "checking") return el("section", root, stateSkeleton("activity", "Checking Business access…"));
    const denied = route.state === "denied";
    return el("section", root,
      el("h1", {}, denied ? "Permission required" : "Couldn’t check Business access"),
      note(denied ? "Ask a business admin to review your duties and wallet assignments."
        : "Check your connection and unlock the browser with your Business profile, then try again."),
      button("Check Business access", act(followBusinessRoute)),
      button("Back to wallet", () => { planState.routeAccess = null; ui.tab = "overview"; render(); }));
  }
  if (descriptor && !snapshot && plansFeatureEnabled() && state.g
    && effectiveWalletPlan(state.g).kind === "individual") {
    return el("section", root, emptyPanel({ art: artwork[tab] || "wallet", title: "Available on Business",
      help: "Our sales team can set up Business access for your organization.",
      action: button("Contact sales", openEnterpriseOverview,
        { "data-key": "business-empty-upgrade", "aria-haspopup": "dialog" }),
    }));
  }
  if (!descriptor || !snapshot || !businessTabPermission(tab, snapshot)) return el("section", root,
    el("header", { class: "business-page-title" }, sculptedIcon("lock"), el("h1", {}, snapshot ? "Permission required" : "Business access unverified")),
    note(snapshot ? "Ask a business admin to review your duties and wallet assignments."
      : "Unlock the browser with your Business profile and check the connection."),
    planState.error ? el("p", { class: "callout bad", role: "alert" }, planState.error) : null,
    button("Check Business access", act(loadKnownBusinesses)),
    button("Back to wallet", () => { ui.tab = "overview"; render(); }));
  const w = workspace();
  if (!w.data && !w.loading && !w.error) void loadWorkspace(w);
  const content = { "business-overview": businessOverviewView, team: teamView, treasury: treasuryView, "business-recipients": recipientsBusinessView,
    payouts: payoutsView, payroll: payoutsView, expenses: expensesView, accounting: accountingView, support: supportView }[tab];
  const loading = readLoading(w.key, w.loading && !w.data);
  const body = loading ? stateSkeleton("activity", "Checking current permissions and records…")
    : w.loading && !w.data ? null : content(w, snapshot);
  if (body && w.loading && !loading) body.inert = true;
  const ledgerTab = tab === "treasury" || tab === "payouts" || tab === "payroll";
  return el("section", root,
    el("header", { class: "page-head" }, el("div", { class: "business-page-title" },
      ledgerTab ? el("span", { class: "business-ledger-glyph", "aria-hidden": "true" }, icon(businessToolGlyphs[tab])) : sculptedIcon(artwork[tab]),
      el("div", {}, el("h1", {}, descriptor[1]), note(descriptions[tab]))),
      button("Refresh", action(w, async () => { w.data = null; w.preview = null; }, true), { disabled: w.loading })),
    el("div", { class: "business-context-line" }, el("strong", {}, snapshot.business.label + " · Business wallet"), walletChoice(snapshot)),
    !subscriptionActive(snapshot.business.subscription) ? el("p", { class: "callout", role: "status" },
      "Business automation is paused. New payouts, payroll, schedule changes, recipient changes and expense submissions and reviews need an active plan. "
      + "Recovery, history and ordinary transfers remain available. Ask a Business admin to check billing in Team.") : null,
    w.error ? el("div", { tabindex: "-1", "data-key": "business-command-error",
      onfocus: (event) => event.target.scrollIntoView({ block: "center" }) },
    errorPanel({ title: w.error, help: "Check the current state before repeating an operation." })) : null,
    w.loading && !loading ? el("p", { role: "status", tabindex: w.queueing ? "-1" : null, "data-key": w.queueing },
      w.queueing ? "Queueing payments for wallet review…" : w.data
        ? "Saving and checking current permissions…" : "Checking current permissions and records…") : null,
    body);
}
function taskView(w, sections) {
  const views = sections.filter(Boolean);
  const active = views.find((view) => view.id === w.task) || views[0];
  const body = active.body();
  return el("div", { class: "business-content" },
    views.length > 1 ? el("div", { class: "business-task-switch", role: "group", "aria-label": "Workspace actions" },
      views.map(({ id, label }) => button(label, () => {
        w.task = id; focusAfter("business-task-" + id, true); render();
      }, { class: "btn ghost sm", "data-key": "business-task-" + id, "aria-pressed": id === active.id ? "true" : "false" }))) : null,
    el("div", { class: "business-task-pane", "data-key": "business-pane-" + active.id }, ...(Array.isArray(body) ? body : [body])));
}
function teamView(w, snapshot) {
  w.form.role ||= "bookkeeper";
  w.form.grantsByWallet ||= {};
  const invite = action(w, async () => {
    const wallets = w.form.memberId ? structuredClone(w.form.grantsByWallet) : {};
    for (const wallet of snapshot.wallets) {
      if (w.form["wallet-" + wallet.id]) wallets[wallet.id] = (w.form.grantsByWallet[wallet.id] || [])
        .filter((permission) => WALLET_PERMISSIONS[w.form.role].includes(permission));
      else delete wallets[wallet.id];
    }
    w.form.inviteOperation ||= planRandomId();
    if (w.form.memberId) {
      await call({ type: "member.update", memberId: w.form.memberId, expectedRevision: w.form.memberRevision,
        label: w.form.label, role: w.form.role, wallets }); w.form = {}; return;
    }
    const result = await call({ type: "member.invite", operationId: w.form.inviteOperation,
      label: w.form.label, role: w.form.role, wallets });
    w.invitation = location.origin + location.pathname + `#business-invite/${snapshot.business.id}/${result.invitation.id}/${result.token}`;
  }, true, { onSuccess: () => {
    if (w.invitation && ui.tab === "team" && workspace() === w && w.task === "invite") {
      focusAfter("business-invitation-ready", true, { scroll: true });
    }
  } });
  const editor = () => [
    el("header", { class: "business-section-head" }, el("h2", { tabindex: "-1", "data-key": "business-member-editor",
      onfocus: (event) => event.target.scrollIntoView({ block: "start" }) }, w.form.memberId ? "Review duties for " + w.form.label : "Invite a team member"),
    note("Membership grants only the duties selected for each wallet below. It never enrolls a signer or changes the threshold.")),
    el("div", { class: "business-form-grid" }, field(w, "label", "Member label", { maxlength: 80 }),
      field(w, "role", "Role", { options: Object.keys(WALLET_PERMISSIONS).map((role) => [role, role[0].toUpperCase() + role.slice(1)]),
        onchange: (event) => {
          w.form.role = event.target.value;
          for (const id of Object.keys(w.form.grantsByWallet)) w.form.grantsByWallet[id] = w.form.grantsByWallet[id].filter((grant) => WALLET_PERMISSIONS[w.form.role].includes(grant));
          render();
        } })),
    el("fieldset", { class: "business-checks" }, el("legend", {}, "Assigned wallets"), snapshot.wallets.map((wallet) =>
      el("label", {}, el("input", { type: "checkbox", checked: w.form["wallet-" + wallet.id], onchange: (event) => { w.form["wallet-" + wallet.id] = event.target.checked; render(); } }), wallet.label))),
    snapshot.wallets.filter((wallet) => w.form["wallet-" + wallet.id]).map((wallet) => walletDuties(w, wallet)),
    dutyChanges(w, snapshot.wallets),
    button(w.form.memberId ? "Save reviewed wallet duties" : "Create invitation link", invite, { disabled: w.loading }),
    w.invitation ? el("section", { class: "business-share-result business-review-step", "aria-labelledby": "business-invitation-ready" },
      el("h3", { id: "business-invitation-ready", "data-key": "business-invitation-ready", tabindex: "-1" }, "Invitation link ready"),
      note("Anyone with this link can try to accept the assigned duties. Share it privately with the intended recipient. It expires after seven days. No message has been sent automatically."),
      note("Ask the recipient to open the link and accept the invitation. Check its status in Members."),
      copyBtn(w.invitation, "Copy invitation link")) : null,
  ];
  const members = () => [heading("Members and invitations"),
    w.data && !w.data.members?.length && !w.data.invitations?.length
      ? empty("No team records", "Assigned seat labels and invitations will appear here.") : null,
    ...(w.data?.members || []).map((member) => el("div", { class: "business-record" },
      el("div", {}, el("strong", {}, member.label), note(member.role + " · " + Object.keys(member.wallets).length + " assigned wallets")), status(member.status),
      button("Review duties", () => {
        w.task = "invite"; w.invitation = null; w.form = { memberId: member.id, memberRevision: member.revision, role: member.role, label: member.label,
          previousGrants: structuredClone(member.wallets), grantsByWallet: structuredClone(member.wallets) };
        for (const [walletId, permissions] of Object.entries(member.wallets)) {
          w.form["wallet-" + walletId] = true;
        }
        focusAfter("business-member-editor", true); render();
      }),
      member.status === "accepted" && member.id !== snapshot.member.id ? button("Revoke access", action(w, () => call({ type: "member.revoke", memberId: member.id }))) : null)),
    ...(w.data?.invitations || []).map((invite) => el("div", { class: "business-record" },
      el("strong", {}, invite.label), status(invite.status), note(invite.role), invite.status === "pending" ? button("Revoke invitation", action(w, () => call({ type: "invitation.revoke", inviteId: invite.id }))) : null)),
    w.data?.memberCursor || w.data?.invitationCursor ? button("Load more team records", action(w, async () => {
      if (w.data.memberCursor) { const result = await call({ type: "member.list", cursor: w.data.memberCursor }); w.data.members.push(...result.members); w.data.memberCursor = result.cursor; }
      if (w.data.invitationCursor) { const result = await call({ type: "invitation.list", cursor: w.data.invitationCursor }); w.data.invitations.push(...result.invitations); w.data.invitationCursor = result.cursor; }
    }, false)) : null,
  ];
  return taskView(w, [
    { id: "members", label: "Members", body: members },
    { id: "invite", label: w.form.memberId ? "Edit duties" : "Invite member", body: editor },
    snapshot.member.role === "admin" && { id: "billing", label: "Billing", body: () => billingControls(w, snapshot) },
    { id: "recovery", label: "Recovery", body: () => el("section", { class: "business-section" }, heading("Business access recovery", "This browser's Business identity is separate from wallet signing shares."),
      button("Back up Business access", openBusinessAccessBackup), note("Restore its encrypted file through Recover access. Wallet signing shares use their own recovery files.")) }
  ]);
}
const DUTY_LABELS = {
  "treasury.read": "View balances and pending approvals", "recipients.read": "View trusted recipients",
  "recipients.propose": "Propose recipient changes", "recipients.approve": "Approve recipient changes",
  "payouts.read": "View payout records", "payouts.prepare": "Prepare payouts", "payroll.read": "View private payroll",
  "payroll.prepare": "Prepare private payroll", "proposals.review": "Review payment proposals",
  "schedules.manage": "Manage review schedules", "expenses.read": "View expense claims", "expenses.submit": "Submit expense claims",
  "expenses.review": "Review expense claims", "accounting.write": "Edit categories and references", "exports.read": "Export accounting records",
};
function dutyChanges(w, wallets) {
  const form = w.form;
  const changes = wallets.map(wallet => {
    const before = form.previousGrants?.[wallet.id] || [];
    const after = form["wallet-" + wallet.id] ? form.grantsByWallet[wallet.id] || [] : [];
    const added = after.filter(key => !before.includes(key));
    const removed = before.filter(key => !after.includes(key));
    if (!added.length && !removed.length) return null;
    const labels = keys => keys.map(key => DUTY_LABELS[key] || key).join(", ");
    return el("div", {}, el("strong", {}, wallet.label),
      added.length ? note("Add · " + labels(added)) : null,
      removed.length ? note("Remove · " + labels(removed)) : null);
  }).filter(Boolean);
  return changes.length ? el("section", { class: "business-review-step", "aria-label": "Wallet duty changes" },
    el("h3", {}, "Wallet duty changes"), changes) : null;
}
function walletDuties(w, wallet) {
  const grants = w.form.grantsByWallet[wallet.id] ||= [], allowed = WALLET_PERMISSIONS[w.form.role];
  return el("fieldset", { class: "business-checks", "data-wallet-duties": wallet.id }, el("legend", {}, wallet.label + " · duties"),
    [...new Set(Object.values(WALLET_PERMISSIONS).flat())].map((permission) => el("label", {},
      el("input", { type: "checkbox", disabled: !allowed.includes(permission), checked: grants.includes(permission),
        onchange: (event) => {
          const current = w.form.grantsByWallet[wallet.id] || [];
          w.form.grantsByWallet[wallet.id] = event.target.checked ? [...new Set([...current, permission])] : current.filter((grant) => grant !== permission);
          render();
        } }),
      DUTY_LABELS[permission], !allowed.includes(permission) ? el("span", { class: "small muted" }, "Unavailable for this role") : null)));
}
function billingControls(w, snapshot) {
  if (snapshot.member.role !== "admin") return null;
  const limit = planPrice("business").walletLimit;
  return el("section", { class: "business-section" },
    heading("Business billing", snapshot.business.label + " · Covers assigned Business wallets separately from Personal Pro. Contact sales about access, pricing or renewal."),
    note(snapshot.business.walletCount + " of " + limit + " wallet places used. Unlimited members."),
    button("Contact sales", openEnterpriseOverview,
      { "data-key": "business-billing-sales", "aria-haspopup": "dialog" }),
    snapshot.business.subscription?.cancelAtPeriodEnd ? el("p", { role: "status" },
      "Renewal cancelled. Business period ends " + new Date(snapshot.business.subscription.periodEnd).toUTCString() + ".")
      : subscriptionActive(snapshot.business.subscription) ? button("Cancel renewal at period end", action(w, async () => { await call({ type: "billing.cancel" }); await refreshBusiness(snapshot.business.id); })) : null,
    note("Cancellation preserves your wallet, pending approvals, recovery, history, and ordinary transfers. Business automation pauses at period end."));
}
function businessOverviewView(w, snapshot) {
  if (!w.data) return null;
  const wallets = w.data.wallets || [];
  const pending = wallets.flatMap(wallet => wallet.pending.map(batch => ({ wallet, batch })));
  const open = tab => button([
    "Open " + (tab === "team" ? "team" : tab === "treasury" ? "treasury" : "review queue"),
    icon("chevronRight"),
  ], () => openBusinessTab(tab), { "data-button-featured": tab === "payouts" });
  return el("div", { class: "business-content live-business-overview" },
    el("div", { class: "live-business-grid" },
      el("section", { class: "live-business-stage" },
        el("h2", {}, "Business wallets"), note("Separate operations, reserves and payroll without changing who can sign."),
        el("div", { class: "live-wallet-stack" }, wallets.length ? wallets.map(wallet => {
          const balances = Object.entries(wallet.balances || {}).filter(([, balance]) => balance.status === "current");
          return el("div", { class: "live-wallet-slab" }, sculptedIcon("wallet"), el("div", {}, el("strong", {}, wallet.label || "Business wallet"),
            el("p", { class: "small muted", "data-balance": balances.length ? "" : null },
              balances.length ? balances.map(([asset, balance]) => formatAtomic(balance.amountAtomic, asset) + " " + asset).join(" · ") : "Balance unavailable · excluded from totals")));
        }) : note("No wallet balances have been observed yet.")), open("treasury")),
      el("section", { class: "live-business-stage" }, el("h2", {}, "Payout reviews"),
        note("Use the exact destination, amount and source wallet rule for every decision."),
        el("dl", { class: "kv" }, el("dt", {}, "Assigned wallets"), el("dd", {}, String(snapshot.wallets.length)),
          el("dt", {}, "Pending reviews in snapshot"), el("dd", {}, String(pending.length))),
        note("Checks up to 100 batches per visible wallet. Review times are unavailable."),
        pending.length ? pending.slice(0, 5).map(({ wallet, batch }) => el("div", { class: "business-record" },
          el("div", {}, el("strong", {}, wallet.label), note((batch.kind === "payroll" ? "Pay run" : "Payout") + " · " + batch.id)),
          status(batch.status)))
          : note("No pending reviews in this snapshot."),
        pending.length ? button("See all " + pending.length + " in Treasury", () => openBusinessTab("treasury")) : null,
        businessTabPermission("payouts", snapshot) ? open("payouts") : null)),
    el("section", { class: "live-business-stage" }, el("h2", {}, "People and responsibilities"),
      note("Business duties and wallet signing authority stay separate. Review access for each wallet."),
      businessTabPermission("team", snapshot) ? open("team") : null));
}

function treasuryTotals({ wallets, totals }) {
  const assets = new Set([...Object.keys(totals.assets), ...wallets.flatMap(wallet => Object.keys(wallet.balances || {}))]);
  if (!assets.size) return empty("No current balances are available. This does not mean the wallets are empty.");
  return el("dl", { class: "business-balance-list" }, [...assets].map(asset => {
    const excluded = wallets.filter(wallet => wallet.balances?.[asset]?.status !== "current");
    const amount = totals.assets[asset];
    return el("div", {}, el("dt", {}, asset),
      el("dd", {}, amount == null ? "Unavailable" : formatAtomic(amount, asset),
        note((wallets.length - excluded.length) + " of " + wallets.length + " visible wallets included"),
        excluded.length ? note("Excluded · " + excluded.map(wallet => wallet.label || wallet.id).join(", ")) : null));
  }));
}
function treasuryView(w) {
  if (!w.data) return null;
  return el("div", { class: "business-content business-treasury" },
    el("section", { class: "business-section business-treasury-totals" },
      heading("Available balances", "Totals include current balances only. Stale and unavailable balances are listed separately."),
      treasuryTotals(w.data)),
    devnetReaderAvailable() && validGateway(document.documentElement.dataset.torGateway) ? el("section", { class: "business-section" },
      heading("Read Business access through Tor", "A separate read-only tab uses Tor. This wallet stays on its current connection. If the tab doesn’t open, allow pop-ups for Zigs and try again."),
      button("Open Tor reader", () => {
        const scope = currentBusinessSnapshot().business.id;
        openBusinessReader(scope, async () => {
          if (currentBusinessSnapshot()?.business.id !== scope) throw new Error("Unlock the original business");
          return (await ensureBusinessProfile(false)).identity;
        });
      })) : null,
    w.data.wallets.map((wallet) => el("section", { class: "business-section business-treasury-wallet" },
      heading(wallet.label),
      el("dl", { class: "business-balance-list" }, Object.entries(wallet.balances || {}).map(([asset, balance]) => el("div", {},
        el("dt", {}, asset),
        el("dd", { "data-balance": balance?.status === "current" ? "" : null },
          balance?.status === "current" ? formatAtomic(balance.amountAtomic, asset)
          : status(balance?.status || "unavailable"))))),
      wallet.pending.length ? wallet.pending.map((batch) => businessLedgerRecord(
        batch.kind === "payroll" ? "Pending pay run" : "Pending payout", batch,
        button(batch.kind === "payroll" ? "Open pay run" : "Open payout details", () => {
          if (state.gid !== wallet.id) openGroup(gkeys[wallet.id] ? wallet.id : null);
          planState.businessWalletId = wallet.id;
          ui.tab = batch.kind === "payroll" ? "payroll" : "payouts";
          const target = workspace();
          target.selected = { id: batch.id }; target.data = null; target.error = "";
          openBusinessTab(ui.tab);
        }))) : note("No pending Business payout reviews."))));
}
const routeOptions = [["zec-shielded", "Private Zcash"], ["zec-transparent", "Transparent Zcash"], ["sol-private", "Private Solana"], ["sol-public", "Public Solana"]];
function routesFor(asset, privateOnly = false) {
  return routeOptions.filter(([key]) => key.startsWith(asset.toLowerCase() + "-")
    && (!privateOnly || key === "zec-shielded" || key === "sol-private"));
}
function destinationFields(w) {
  w.form.asset ||= "ZEC"; w.form.route ||= "zec-shielded";
  return [el("div", { class: "business-form-grid" }, field(w, "asset", "Asset", { options: [["ZEC", "ZEC"], ["SOL", "SOL"]],
    onchange: (event) => { w.form.asset = event.target.value; w.form.route = routesFor(w.form.asset)[0][0]; w.form.address = ""; render(); } }), field(w, "route", "Payment route", { options: routesFor(w.form.asset) })),
    field(w, "address", "Full destination", { autocomplete: "off", spellcheck: "false", maxlength: 1024 })];
}
function recipientsBusinessView(w) {
  const recipients = w.data?.records || [];
  return taskView(w, [{ id: "list", label: "Recipients", body: () => [heading("Trusted recipients", "A different authorized reviewer approves every new or changed destination."),
    recipients.length ? recipients.map((recipient) => el("section", { class: "business-record business-record-detail" },
      el("div", {}, el("strong", {}, recipient.label || recipient.pending?.label), status(recipient.pending ? "change-pending" : recipient.status)),
      el("dl", { class: "kv" }, el("dt", {}, "Current destination"), el("dd", { class: "hex" }, recipient.address || "Not yet approved"),
        el("dt", {}, "Proposed destination"), el("dd", { class: "hex" }, recipient.pending?.address || "No pending change"),
        el("dt", {}, "Scope"), el("dd", {}, recipient.visibilityScope || recipient.pending?.visibilityScope)),
      recipient.pending?.proposedBy === currentBusinessSnapshot().member.id ? note("Waiting for another reviewer.")
        : recipient.pending && !recipient.managedElsewhere ? button("Approve shown destination", action(w, () => call({ type: "recipients.approve", id: recipient.id, expectedRevision: recipient.revision })),
        { disabled: !can("recipients.approve") }) : null,
      button("Edit recipient", () => { w.task = "edit"; w.form = { ...recipient, ...recipient.pending, id: recipient.id, operationId: planRandomId(), expectedRevision: recipient.revision }; render(); }, { disabled: recipient.managedElsewhere || !can("recipients.propose") }))) : empty("No trusted recipients saved for this wallet."),
    ] }, can("recipients.propose") && { id: "edit", label: w.form.id ? "Edit destination" : "Add recipient", body: () => el("section", { class: "business-section" }, heading(w.form.id ? "Propose destination change" : "Add recipient"),
      field(w, "label", "Recipient label", { maxlength: 80 }), destinationFields(w),
      field(w, "visibilityScope", "Scope", { options: [["wallet", "This wallet"], ["business", "Business record associated with this wallet"]] }),
      button("Submit destination for review", action(w, async () => {
        w.form.id ||= planRandomId(); w.form.operationId ||= planRandomId();
        await call({ type: "recipients.propose", ...w.form, expectedRevision: w.form.expectedRevision || 0,
          visibilityScope: w.form.visibilityScope || "wallet" }); w.form = {}; w.task = "list";
      }))) }]);
}
function batchRowsEditor(w) {
  w.form.rows ||= [{ label: "", asset: "ZEC", route: "zec-shielded", address: "", amount: "" }];
  return el("div", { class: "business-batch-editor" },
    w.form.rows.map((row, index) => {
      const error = w.rowErrors?.[index], errorId = "payout-row-error-" + index;
      const routes = routesFor(row.asset, ui.tab === "payroll");
      const unsupported = !routes.some(([key]) => key === row.route);
      if (unsupported) routes.unshift([row.route, "Choose a supported route"]);
      const input = (key, label, options) => {
        const attrs = { class: "input", id: `payout-row-${index}-${key}`, "data-key": `payout-row-${index}-${key}`,
          "aria-describedby": error?.fields.includes(key) ? errorId : null, "aria-invalid": error?.fields.includes(key) ? "true" : null,
          onfocus: (event) => { if (error?.fields.includes(key)) event.target.scrollIntoView({ block: "center" }); } };
        return el("label", { class: "field" }, el("span", {}, label), options
          ? el("select", { ...attrs, onchange: (event) => {
            row[key] = event.target.value; row.recipientId = ""; row.address = "";
            if (key === "asset") row.route = routesFor(row.asset)[0][0]; render();
          } }, options.map(([value, label]) => el("option", { value, selected: row[key] === value }, label)))
          : el("input", { ...attrs, value: row[key] || "", inputmode: key === "amount" ? "decimal" : null,
            oninput: (event) => { row[key] = event.target.value;
              if (key === "address" && row.recipientId) { row.recipientId = ""; render(); } }, maxlength: key === "address" ? 1024 : 80 }));
      };
      return el("fieldset", { class: "business-batch-row" }, el("legend", {}, "Recipient " + (index + 1)),
        input("label", "Label"), input("asset", "Asset", [["ZEC", "ZEC"], ["SOL", "SOL"]]), input("route", "Route", routes),
        unsupported && ui.tab === "payroll" ? el("p", { class: "callout bad" },
          "Row " + (index + 1) + " blocks payroll. Choose a private route and enter the matching private destination.") : null,
        input("address", "Full destination"), input("amount", "Amount"),
        error ? el("p", { class: "callout bad payout-row-error", id: errorId }, "Row " + (index + 1) + ": " + error.issues.join(" ")) : null,
        el("label", { class: "field" }, el("span", {}, "Trusted recipient (optional)"),
          el("select", { class: "input", onchange: (event) => {
            const recipient = w.data?.recipients?.find((recipient) => recipient.id === event.target.value);
            row.recipientId = recipient?.id || "";
            if (recipient) Object.assign(row, { asset: recipient.asset, route: recipient.route, address: recipient.address, label: recipient.label }); render();
          } }, el("option", { value: "" }, "Entered destination"), (w.data?.recipients || []).filter((recipient) => recipient.status === "approved" && !recipient.pending && routesFor(recipient.asset, ui.tab === "payroll").some(([key]) => key === recipient.route))
            .map((recipient) => el("option", { value: recipient.id, selected: row.recipientId === recipient.id }, recipient.label)))),
        button("Remove row " + (index + 1), () => { w.form.rows.splice(index, 1); w.rowErrors = null; render(); }, { disabled: w.form.rows.length === 1 }));
    }), button("Add recipient", () => { if (w.form.rows.length < 100) w.form.rows.push({ label: "", asset: "ZEC", route: "zec-shielded", address: "", amount: "" }); render(); }));
}
function downloadFile(content, type, name) {
  const url = URL.createObjectURL(new globalThis.Blob([content], { type }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const downloadText = (text, name) => downloadFile(text, "text/csv;charset=utf-8", name);
function receiptPreview(w) {
  const { type, data } = w.receipt;
  const formats = {
    "image/png": ["png", "\x89PNG\r\n\x1a\n"],
    "image/jpeg": ["jpg", "\xff\xd8\xff"],
    "application/pdf": ["pdf", "%PDF-"],
  };
  let bytes = "";
  try { bytes = globalThis.atob(data); } catch { /* Show an unreadable receipt below. */ }
  const format = Object.hasOwn(formats, type) && formats[type];
  const valid = format && bytes.startsWith(format[1]);
  return el("div", { class: "business-receipt-preview" },
    valid ? note("Selected receipt · " + type + ". Anyone with access to your downloads can read this copy.")
      : el("p", { role: "alert" }, "Couldn’t verify the receipt format. Ask for a new PNG, JPEG or PDF."),
    valid ? button("Download selected receipt", () => {
      downloadFile(Uint8Array.from(bytes, c => c.charCodeAt(0)), type, "receipt-" + planRandomId(6) + "." + format[0]);
    }) : null,
    button("Close receipt", () => { w.receipt = null; render(); }));
}
function payoutsView(w) {
  const payroll = ui.tab === "payroll", records = (w.data?.records || []).filter((batch) => payroll ? batch.kind === "payroll" : batch.kind !== "payroll");
  const prepareAllowed = can(payroll ? "payroll.prepare" : "payouts.prepare");
  if (w.selected?.rows) return el("div", { class: "business-content" },
    button(payroll ? "Back to pay runs" : "Back to batches", () => {
      const id = w.selected.id;
      w.selected = null; w.task = "list";
      focusAfter(records.some(record => record.id === id) ? "business-payout-open-" + id : "business-payout-list",
        true, { scroll: true });
      render();
    }),
    batchDetail(w, w.selected));
  return taskView(w, [{ id: "list", label: payroll ? "Pay runs" : "Batches", body: () => [
    heading(payroll ? "Pay runs" : "Payout batches", null, { tabindex: "-1", "data-key": "business-payout-list" }),
    records.length ? records.map((batch) => businessLedgerRecord(batch.label, batch,
      button("Open details", () => {
        w.selected = batch;
        focusAfter("business-payout-detail-title", true, { scroll: true });
        render();
      }, { "data-key": "business-payout-open-" + batch.id }),
      prepareAllowed && batch.status === "template" ? button("Reuse batch", () => {
        w.task = "prepare"; w.form = { label: batch.label + " · copy", rows: batch.rows.map((row) => ({ ...row, amount: formatAtomic(row.amountAtomic, row.asset) })) }; render();
      }) : null)) : empty(payroll ? "No pay runs for this wallet." : "No payout batches for this wallet."),
    ] }, prepareAllowed && {
      id: "prepare", label: payroll ? "Prepare pay run" : "Prepare batch",
      body: () => el("section", { class: "business-section business-batch-form" },
      heading(payroll ? "Prepare private payroll" : "Prepare a batch",
        "Correct individual rows before saving. Review totals, visibility, and current controls before requesting signatures."),
      field(w, "label", payroll ? "Pay run name" : "Batch name", { maxlength: 80 }),
      el("div", { class: "row-actions" }, button("Download CSV template", () => downloadText(PAYOUT_CSV_HEADER + "\r\n", "payout-template.csv")),
        el("label", { class: "field" }, el("span", {}, "Import CSV (up to 100 recipients)"), el("input", { type: "file", accept: ".csv,text/csv", onchange: async (event) => {
          const file = event.target.files?.[0]; if (!file) return;
          try {
            if (file.size > 100000) throw new Error("Split this CSV into smaller files.");
            w.form.rows = parsePayoutCsv(await file.text()).map((row) => ({ ...row, amount: formatAtomic(row.amountAtomic, row.asset) }));
            w.error = ""; w.rowErrors = null;
          } catch (error) { w.error = error.message; }
          render();
        } }))),
      // CSV input handler uses its selected file directly; no uploads or analytics are involved.
      el("label", { class: "field" }, el("span", {}, "CSV content (optional)"), el("textarea", { class: "input", value: w.form.csv || "",
        oninput: (event) => { w.form.csv = event.target.value; }, rows: 3 }, w.form.csv || "")),
      button("Validate CSV into rows", action(w, async () => {
        w.form.rows = parsePayoutCsv(w.form.csv || "").map(row => ({ ...row, amount: formatAtomic(row.amountAtomic, row.asset) }));
        w.rowErrors = null;
      }, false)),
      batchRowsEditor(w),
      button(payroll ? "Save payroll draft" : "Save payout draft", saveBatchAction(w, payroll ? "payroll" : "payout")),
      !payroll ? button("Save reusable batch", saveBatchAction(w, "template")) : null) },
    !payroll && can("schedules.manage") && { id: "schedules", label: "Schedules", body: () => schedulesView(w) }]);
}
function saveBatchAction(w, kind) {
  return action(w, async () => {
    const rows = w.form.rows.map((row) => {
      try { return { ...row, amountAtomic: displayToAtomic(row.amount, row.asset) }; }
      catch { return { ...row, amountAtomic: "0" }; }
    });
    const validated = validatePayoutRows(rows, { payroll: kind === "payroll", network: planNetwork() });
    w.rowErrors = Object.fromEntries(validated.errors.filter((entry) => entry.row).map((entry) => [entry.row - 1, entry]));
    if (!validated.valid) throw new Error("Correct the highlighted payout rows before saving. Your entered values have been kept.");
    w.form.id ||= planRandomId(); w.form.operationId ||= planRandomId();
    const result = await call({ type: "batch.save", id: w.form.id, operationId: w.form.operationId, expectedRevision: w.form.expectedRevision || 0, label: w.form.label, kind, rows });
    updateWorkspaceBatch(w, result.batch); w.form = {}; w.rowErrors = null;
  });
}
function updateWorkspaceBatch(w, batch, select = true) {
  if (select) w.selected = batch;
  if (!w.data?.records) return;
  const index = w.data.records.findIndex((record) => record.id === batch.id);
  if (index < 0) w.data.records.push(batch); else w.data.records[index] = batch;
}
const queueResultKey = (batch) => "business-queue-result-" + batch.walletId + "-" + batch.id;
function queueBatch(w, batch) {
  const submitKey = "business-queue-" + batch.walletId + "-" + batch.id;
  if (batch.queueUnknown) return el("div", {},
    note("Queue status unknown for " + batch.label + " · " + batch.id + ". Check this batch before submitting again."),
    button("Check this batch", action(w, async () => {
      const { batch: current } = await call({ type: "batch.get", id: batch.id });
      if (workspace() !== w || w.selected !== batch) return;
      if (current.id !== batch.id || current.walletId !== batch.walletId || current.kind !== batch.kind) {
        throw new Error("Couldn’t match this batch. Refresh the original wallet.");
      }
      updateWorkspaceBatch(w, { ...current, clientSubmissionId: batch.clientSubmissionId });
      focusAfter("business-payout-detail-title", true, { scroll: true });
    }, false)));
  return button("Queue for wallet review", (event) => {
    if (w.loading) return;
    const tab = ui.tab, gid = state.gid, businessId = currentBusinessSnapshot()?.business.id;
    const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
    const pending = submitKey + "-pending";
    const focusResult = (key) => {
      const from = document.activeElement?.dataset.key;
      if (keyboard && (from === submitKey || from === pending) && ui.tab === tab && state.gid === gid
        && currentPlanWalletId() === batch.walletId && currentBusinessSnapshot()?.business.id === businessId
        && workspaces.get(w.key) === w && w.selected?.id === batch.id) {
        focusAfter(key, true, { from, tab, scroll: true });
      }
    };
    w.queueing = pending;
    if (keyboard) focusAfter(pending, true, { from: submitKey, tab, scroll: true });
    return action(w, async () => {
      try {
        batch.clientSubmissionId ||= planRandomId();
        const { batch: result } = await call({ type: "batch.submit", id: batch.id,
          submissionId: batch.clientSubmissionId, fingerprint: batch.review.fingerprint });
        updateWorkspaceBatch(w, result, w.selected?.id === batch.id);
        focusResult(queueResultKey(batch));
      } catch (error) {
        batch.queueUnknown = true;
        throw error;
      } finally { w.queueing = null; }
    }, false, { focusError: focusResult })(event);
  }, { class: "btn primary", "data-key": submitKey });
}
function batchAuthority(batch, prepare, review) {
  const wallet = state.g?.id === batch.walletId ? state.g : null;
  const rule = Number.isInteger(wallet?.t) && wallet.t > 0 && wallet.t <= wallet.n
    ? wallet.t + " of " + wallet.n + " devices" : "Check the source wallet";
  const duties = prepare ? "Prepare and review" : review ? "Review proposals" : "View records";
  return el("dl", { class: "business-balance-list" },
    el("div", {}, el("dt", {}, "Your Business duties"), el("dd", {}, duties)),
    el("div", {}, el("dt", {}, "Approval rule per payment"), el("dd", {}, rule)));
}
function sameRetryKind(parent, retry) {
  // Payouts can be saved as reusable batches under the same ID.
  return parent.kind === retry.kind || (parent.kind === "payout" && retry.kind === "template");
}
function retryReview(w, batch, prepareAllowed) {
  const failed = batch.rows.filter(row => row.status === "failed-final" && row.failureConfirmed === true);
  const existing = batch.retryId || w.data?.records.find(record => record.retryOf === batch.id)?.id;
  // Saving draft rows can omit retryOf. The original retains its immutable retryId.
  const original = batch.retryOf || w.data?.records.find(record => record.retryId === batch.id)?.id;
  const totals = new Map();
  for (const row of failed) totals.set(row.asset, (totals.get(row.asset) || 0n) + BigInt(row.amountAtomic));
  const open = async (id, source = batch) => {
    const { batch: target } = await call({ type: "batch.get", id });
    if (workspace() !== w || w.selected !== batch) return;
    const linked = id === original
      ? target.retryId === batch.id && sameRetryKind(target, batch)
      : sameRetryKind(batch, target)
        && (target.retryOf != null ? target.retryOf === batch.id : source.retryId === id);
    if (!linked || target.id !== id || id === batch.id || target.walletId !== batch.walletId) {
      throw new Error("Couldn’t verify the link between these batches. Refresh the original batch.");
    }
    if (source !== batch) updateWorkspaceBatch(w, source, false);
    updateWorkspaceBatch(w, target);
    focusAfter("business-payout-detail-title", true, { scroll: true });
  };
  const review = action(w, async () => {
    if (existing) return open(existing);
    const { batch: current } = await call({ type: "batch.get", id: batch.id });
    if (workspace() !== w || w.selected !== batch) return;
    if (current.id !== batch.id || current.walletId !== batch.walletId || current.kind !== batch.kind) {
      throw new Error("Couldn’t verify the original batch. Refresh before retrying.");
    }
    if (current.retryId) return open(current.retryId, current);
    const failures = record => record.rows.filter(row => row.status === "failed-final" && row.failureConfirmed === true)
      .map(row => [row.id, row.asset, row.amountAtomic, row.route, row.address]);
    if (JSON.stringify(failures(current)) !== JSON.stringify(failures(batch))) {
      updateWorkspaceBatch(w, current);
      throw new Error("The failed items changed. Review the updated amounts before creating a retry.");
    }
    batch.clientRetryId ||= planRandomId();
    const result = await call({ type: "batch.retry", id: batch.id, retryId: batch.clientRetryId });
    if (workspace() !== w || w.selected !== batch) return;
    if (result.original) updateWorkspaceBatch(w, result.original, false);
    updateWorkspaceBatch(w, result.batch);
    focusAfter("business-payout-detail-title", true, { scroll: true });
  }, false);
  return [
    original ? button("Open original batch", action(w, () => open(original), false)) : null,
    failed.length ? note("Confirmed failed subtotal · " + [...totals].map(([asset, value]) =>
      formatAtomic(value.toString(), asset) + " " + asset).join(" · ")) : null,
    existing || (prepareAllowed && failed.length) ? button(existing ? "Open existing retry" : "Review failed items only", review) : null,
  ];
}
function batchDetail(w, batch) {
  const review = batch.review;
  const prepareAllowed = can(batch.kind === "payroll" ? "payroll.prepare" : "payouts.prepare");
  const reviewAllowed = prepareAllowed || can("proposals.review");
  const preparing = ["draft", "reviewed"].includes(batch.status);
  const awaitingWallet = batch.rows.some((row) => row.status === "awaiting-wallet-proposal");
  const reserved = batch.rows.some((row) => row.status === "approval-pending");
  return el("section", { class: "business-section business-payout-detail" },
    heading(batch.label, preparing ? "Each payment still needs the wallet's required signatures. A Business role cannot sign by itself." : null,
      { tabindex: "-1", "data-key": "business-payout-detail-title" }),
    batchAuthority(batch, prepareAllowed, reviewAllowed),
    ["approval-pending", "partial", "settled"].includes(batch.status)
      ? el("div", { class: "business-queue-handoff" },
        el("h3", { tabindex: "-1", "data-key": queueResultKey(batch) }, batchStatusLabel(batch)),
        awaitingWallet ? note("Open each queued payment in the signing wallet to review its proposal.") : null,
        reserved ? note("Check the signing wallet for its proposal and verify settlement before retrying.") : null)
      : status(batch.status),
    el("dl", { class: "business-balance-list" }, Object.entries(batch.totals).map(([asset, amount]) =>
      el("div", {}, el("dt", {}, asset + " total"), el("dd", {}, formatAtomic(amount, asset))))),
    el("section", { class: "business-review-recipients", "aria-label": "Payout recipients" },
    el("h3", { tabindex: "-1", "data-key": "business-payout-recipients" }, "Recipients"),
    batch.rows.map((row) => {
      const settled = row.status === "settled";
      const failed = row.status === "failed-final" && row.failureConfirmed === true;
      const settledOn = settled ? when(row.settledAt) : "";
      const route = routeOptions.find(([key]) => key === row.route)?.[1] || row.route;
      const reviewing = row.route === "sol-private" && row.intentId && w.privateReview === row.intentId;
      return el("div", { class: "business-record business-record-detail" },
        el("h4", {}, row.label || "Recipient " + row.id),
        el("div", { class: "business-payout-summary" },
          el("strong", {}, formatAtomic(row.amountAtomic, row.asset) + " " + row.asset),
          status(row.status, failed ? "Failure confirmed" : settled ? "Settled" : payoutRowStatusLabel(row), failed ? "bad" : settled ? "ok" : "plain")),
        el("dl", { class: "business-payout-facts" },
          el("dt", {}, "Route"), el("dd", {}, route),
          el("dt", {}, "Destination"), el("dd", { class: "hex" }, row.address),
          settledOn ? [el("dt", {}, "Settled at"),
            el("dd", {}, el("time", { datetime: new Date(row.settledAt).toISOString() }, settledOn))] : null,
          row.settlementId ? [el("dt", {}, row.status === "reversed" ? "Reversal reference" : "Settlement reference"),
            el("dd", { class: "hex" }, row.settlementId)] : null,
          row.status === "reversed" && row.reversalOf ? [el("dt", {}, "Original settlement reference"),
            el("dd", { class: "hex" }, row.reversalOf)] : null),
        reviewing && row.status === "awaiting-wallet-proposal" ? privateProposalReview(w, batch, row, reviewAllowed)
        : row.status === "awaiting-wallet-proposal" ? signingWalletRoutes.has(row.route) ? el("div", {},
          note("An authorized signer can review this payment in the signing wallet and prepare its proposal."),
          button("Review in signing wallet", action(w, () => openBusinessPayment(w, batch, row), false),
            { disabled: !reviewAllowed }))
          : note("This route is awaiting a supported signing adapter. The payment remains pending.") : null,
        row.privateClaim && row.status === "approval-pending"
          ? note("Look for the proposal in the signing wallet and check verified settlement before retrying.") : null,
        row.proposalId ? button(row.route === "sol-private" ? "Open Solana"
          : ["settled", "reversed", "failed-final"].includes(row.status) ? "Open wallet payment" : "Open pending approvals", () => {
          if (state.gid !== batch.walletId) { openGroup(batch.walletId); return; }
          if (row.route === "sol-private") { ui.tab = "solana"; render(); }
          else openSession(row.proposalId);
        }) : null);
    })),
    el("details", {}, el("summary", {}, "Visibility by route"), payoutVisibility(batch.rows).map((preview) => el("div", {}, el("h3", {}, preview.label), preview.visible.map(note), note(preview.notice)))),
    !prepareAllowed ? note("Preparing, editing, or retrying payouts requires an assigned preparation duty. Ask a business admin to review access.") : null,
    prepareAllowed && preparing && !batch.queueUnknown ? button("Refresh and review current terms", action(w, async () => {
      updateWorkspaceBatch(w, (await call({ type: "batch.review", id: batch.id })).batch);
    }, false)) : null,
    prepareAllowed && batch.status === "reviewed" && review ? el("section", { class: "business-queue-next", "aria-label": "Next step" },
      note("Queueing marks this batch ready for review. A device with a signing share for the source wallet takes the next step."),
      note("This review expires in five minutes. Recipient, policy, plan, or amount changes require another review."),
      queueBatch(w, batch)) : null,
    ["approval-pending", "partial", "settled"].includes(batch.status) ? button("Check verified settlement", action(w, async () => {
      updateWorkspaceBatch(w, (await call({ type: "batch.reconcile", id: batch.id })).batch);
    }, false)) : null,
    retryReview(w, batch, prepareAllowed),
    prepareAllowed && ["draft", "reviewed", "template"].includes(batch.status) ? button("Edit draft rows", () => {
      w.task = "prepare"; w.form = { id: batch.id, expectedRevision: batch.revision, label: batch.label,
        rows: batch.rows.map((row) => ({ ...row, amount: formatAtomic(row.amountAtomic, row.asset) })) }; w.selected = null; render();
    }) : null,
    );
}
async function openBusinessPayment(w, batch, row) {
  const privateSol = row.route === "sol-private";
  const tab = ui.tab, gid = state.gid, businessId = currentBusinessSnapshot()?.business.id, cluster = planNetwork();
  const selectedBusiness = planState.selectedBusiness;
  const stillHere = () => ui.tab === tab && state.gid === gid && planNetwork() === cluster
    && planState.selectedBusiness === selectedBusiness
    && currentBusinessSnapshot()?.business.id === businessId && currentPlanWalletId() === batch.walletId
    && workspaces.get(w.key) === w && w.selected === batch;
  await call({ type: "wallet.permission", capability: can("proposals.review") ? "proposals.review" : batch.kind === "payroll" ? "payroll.prepare" : "payouts.prepare" });
  if (privateSol && !stillHere()) return;
  if (!gkeys[batch.walletId] || !mySeatSecrets(batch.walletId).some(([, secret]) => secret.keyPackage)) {
    throw new Error("To review this payout, open the source wallet in a browser that holds one of its signing shares.");
  }
  if (!signingWalletRoutes.has(row.route)) throw new Error("This route needs its verified Business signing adapter. The payment remains pending; no public fallback was selected.");
  // A stable intent is carried to the native proposal adapter, preventing duplicate proposals.
  if (state.gid !== batch.walletId) { openGroup(batch.walletId); throw new Error("The signing wallet is opening. Wait for its sync, then reopen this payout review."); }
  const authorized = await call({ type: "batch.authorizeItem", id: batch.id, itemId: row.id, intentId: row.intentId });
  if (privateSol) {
    if (!stillHere()) return;
    const wallet = privatePayoutWallet(batch, row);
    if (authorized.row.status !== "awaiting-wallet-proposal" || authorized.row.privateClaim || authorized.row.proposalId)
      throw new Error("This item already has a proposal. Refresh the batch and check its status.");
    if (authorized.row.amountAtomic !== row.amountAtomic || authorized.row.address !== row.address ||
        authorized.row.route !== row.route || authorized.row.intentId !== row.intentId)
      throw new Error("The payout terms changed. Reopen the current batch.");
    const controller = wallet.ctl, opened = controller.opened;
    const fees = await import("./sol/intent.js").catch(() => null);
    if (!stillHere() || sol !== wallet || wallet.ctl !== controller || controller.opened !== opened
      || controller.gid !== batch.walletId || controller.wallet?.cluster !== cluster || solanaReviewMode() !== "private") return;
    w.privateReviewCosts = fees ? { row, controller, opened, cluster,
      baseFee: fees.BASE_FEE, executionFee: fees.EXECUTE_FEE } : null;
    w.privateReview = row.intentId;
    focusAfter("business-private-review-" + row.id, true, { scroll: true });
    render(); return;
  }
  if (await reopenIntentProposal(batch.walletId, authorized.proposalId, [{ to: row.address, amount: Number(row.amountAtomic) }])) return;
  closeSession(); const businessPayment = { businessId: currentBusinessSnapshot().business.id,
    walletId: batch.walletId, batchId: batch.id, itemId: row.id, intentId: row.intentId,
    amountAtomic: row.amountAtomic, address: row.address, route: row.route };
  ui.pay = [{ k: ++ui.payKey, to: row.address, amt: formatAtomic(row.amountAtomic, row.asset), memo: "" }];
  ui.note = "Business payout " + batch.id + "/" + row.id; ui.priority = false;
  openSend({ sendFor: batch.walletId, businessPayment }); render();
}
const planNetwork = () => document.documentElement.dataset.planNetwork === "devnet" ? "devnet" : "mainnet";
function currentReviewCosts(w, batch, row) {
  const costs = w.privateReviewCosts, controller = sol?.ctl;
  if (!costs || !controller || costs.controller !== controller || costs.row !== row
    || controller.opened !== costs.opened
    || state.gid !== batch.walletId || controller.gid !== batch.walletId || solanaReviewMode() !== "private"
    || planNetwork() !== costs.cluster || controller.wallet?.cluster !== costs.cluster) return null;
  return costs;
}

function privateProposalReview(w, batch, row, reviewAllowed) {
  const costs = currentReviewCosts(w, batch, row);
  const disabled = w.loading || !reviewAllowed;
  const refresh = action(w, () => {
    w.privateReviewCosts = null;
    return openBusinessPayment(w, batch, row);
  }, false);
  return el("div", { class: "business-private-proposal", tabindex: "-1",
    "data-key": "business-private-review-" + row.id, role: "group", "aria-label": "Private SOL payout review" },
    costs ? solProposalCosts(el, { chain: costs.controller.chain,
      baseFee: costs.baseFee, executionFee: costs.executionFee })
      : note("Proposal costs are unavailable for this review. Refresh to check the source wallet and payout terms. "
        + "This won’t create a proposal."),
    note("The payout still needs wallet approvals."),
    costs ? button("Create private SOL proposal", action(w, () => createPrivatePayment(w, batch, row), false), { disabled })
      : button("Refresh proposal costs", refresh, { disabled }),
    button("Cancel", () => { w.privateReview = null; w.privateReviewCosts = null; render(); }, { disabled: w.loading }));
}

function privatePayoutWallet(batch, row) {
  if (state.gid !== batch.walletId || solMode() !== "private" || row.asset !== "SOL" ||
      !validOperationDestination(row.asset, row.route, row.address, planNetwork())) throw new Error("Open the original private SOL wallet on the payout network.");
  if (sol?.ctl.gid !== batch.walletId) { solLoad(); throw new Error("Open Solana and sync this wallet, then review the payout again."); }
  sol.observe(batch.walletId);
  const reason = sol.businessPaymentReady(row.amountAtomic, planNetwork());
  if (reason) throw new Error(reason);
  return sol;
}
async function createPrivatePayment(w, batch, row) {
  const wallet = privatePayoutWallet(batch, row);
  if (workspace() !== w || w.selected !== batch || w.privateReview !== row.intentId
    || !currentReviewCosts(w, batch, row)) throw new Error("Review this payout again.");
  const claimed = await call({ type: "batch.claimPrivateProposal", walletId: batch.walletId, id: batch.id,
    itemId: row.id, intentId: row.intentId, address: row.address, amountAtomic: row.amountAtomic });
  Object.assign(row, claimed.row);
  w.privateReview = null;
  if (!claimed.created) throw new Error("A device already claimed this proposal. Check pending approvals and verified settlement.");
  try {
    if (workspace() !== w || wallet !== privatePayoutWallet(batch, row)) throw new Error("The active wallet changed.");
    await wallet.proposeBusinessPayment({ walletId: batch.walletId, proposalId: claimed.proposalId, network: planNetwork() },
      row.address, formatAtomic(row.amountAtomic, "SOL"));
  } catch (error) {
    throw new Error(error.message + " The item is reserved. Check verified settlement before starting a retry.");
  }
  if (state.gid === batch.walletId && workspace() === w) { ui.tab = "solana"; render(); }
}
function nextReview(nextAt, zone) {
  const date = new Date(nextAt);
  if (!Number.isSafeInteger(nextAt) || !Number.isFinite(date.getTime())) {
    return note("Next review time unavailable");
  }
  const options = { dateStyle: "medium", timeStyle: "medium" };
  const utc = date.toLocaleString(undefined, { ...options, timeZone: "UTC" });
  return el("div", {},
    el("strong", {}, "Next review"),
    el("p", {}, el("time", { datetime: date.toISOString() }, utc + " UTC")),
    zone === "UTC" ? null : note(date.toLocaleString(undefined, options) + " · " + zone));
}
function schedulesView(w) {
  if (!can("schedules.manage")) return null;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const templates = (w.data?.records || []).filter((batch) => batch.kind === "template");
  return el("section", { class: "business-section" }, heading("Schedules", "A due period creates a reviewable draft. It never signs or sends money automatically."),
    ...(w.data?.schedules || []).map((schedule) => el("div", { class: "business-record" },
      nextReview(schedule.nextAt, zone), status(schedule.status),
      button("Create due review", action(w, async () => { const result = await call({ type: "schedule.runDue", id: schedule.id }); if (result.batch) w.selected = result.batch; }), { disabled: schedule.status !== "active" }),
      button(schedule.status === "active" ? "Pause" : "Resume", action(w, () => call({ type: "schedule.state", id: schedule.id, status: schedule.status === "active" ? "paused" : "active" })), { disabled: schedule.status === "cancelled" }),
      button("Cancel schedule", action(w, () => call({ type: "schedule.state", id: schedule.id, status: "cancelled" })), { disabled: schedule.status === "cancelled" }))),
    templates.length ? el("div", { class: "business-form-grid" }, field(w, "template", "Reusable batch", { options: templates.map((batch) => [batch.id, batch.label]) }),
      field(w, "startAt", "First review time (" + zone + ")", { type: "datetime-local" }),
      note("Reviews repeat at the same UTC time. Your local time may change with daylight saving."),
      field(w, "intervalDays", "Repeat interval", { options: [["1", "Daily"], ["7", "Every 7 days"], ["14", "Every 14 days"], ["30", "Every 30 days"]] }),
      button("Create review schedule", action(w, () => call({ type: "schedule.save", id: planRandomId(), batchId: w.form.template || templates[0].id,
        nextAt: new Date(w.form.startAt).getTime(), intervalDays: Number(w.form.intervalDays || 1) })))) : note("Save a reusable batch to create a schedule."));
}
function expensesView(w) {
  const claims = w.data?.records || [];
  return taskView(w, [{ id: "list", label: "Claims", body: () => [heading("Expense claims"),
    claims.length ? claims.map((claim) => el("section", { class: "business-record business-record-detail" }, el("strong", {}, claim.description || "Expense claim"),
      note(formatAtomic(claim.amountAtomic, claim.asset) + " " + claim.asset), status(claim.status),
      claim.hasReceipt && can("expenses.review") ? button("Inspect receipt", action(w, async () => {
        const result = await call({ type: "expense.review", id: claim.id, action: "receipt" });
        w.receipt = result.receipt;
      }, false)) : null,
      claim.status === "submitted" && claim.createdBy === currentBusinessSnapshot().member.id ? note("Waiting for another reviewer.")
        : claim.status === "submitted" && can("expenses.review") ? el("div", { class: "row-actions" },
        button("Approve claim", action(w, () => call({ type: "expense.review", id: claim.id, expectedRevision: claim.revision, action: "approved" }))),
        button("Return for changes", action(w, () => call({ type: "expense.review", id: claim.id, expectedRevision: claim.revision, action: "returned", reason: w.form.reason }))),
        button("Reject claim", action(w, () => call({ type: "expense.review", id: claim.id, expectedRevision: claim.revision, action: "rejected", reason: w.form.reason })))) : null,
      claim.status === "returned" && claim.createdBy === currentBusinessSnapshot().member.id ? button("Correct returned claim", () => { w.task = "edit"; w.form = { ...claim, operationId: planRandomId(), amount: formatAtomic(claim.amountAtomic, claim.asset), expectedRevision: claim.revision }; render(); }) : null,
      ["approved", "reimbursement-pending"].includes(claim.status) && can("payouts.prepare") ? button("Open wallet reimbursement", action(w, async () => {
        const result = await call({ type: "expense.reimburse", id: claim.id }); ui.tab = "payouts"; updateWorkspaceBatch(workspace(), result.batch); openBusinessTab("payouts");
      }, false)) : null,
      claim.settlementId ? el("p", { class: "hex" }, claim.settlementId) : null,
      el("details", {}, el("summary", {}, "Claim history"), claim.history.map((event) => note(event.action + " · " + new Date(event.at).toLocaleString() + (event.reason ? " · " + event.reason : "")))))) : empty("No expense claims for this wallet."),
    claims.some((claim) => claim.status === "submitted" && claim.createdBy !== currentBusinessSnapshot().member.id) && can("expenses.review") ? field(w, "reason", "Reason for returning or rejecting a claim", { type: "textarea", maxlength: 500 }) : null,
    w.receipt ? receiptPreview(w) : null,
    ] }, can("expenses.submit") && { id: "edit", label: w.form.id ? "Correct claim" : "New claim", body: () => el("section", { class: "business-section" }, heading(w.form.id ? "Correct expense claim" : "Submit expense claim"),
      field(w, "description", "Description", { type: "textarea", maxlength: 500 }), destinationFields(w), field(w, "amount", "Claim amount", { inputmode: "decimal" }),
      el("label", { class: "field" }, el("span", {}, "Receipt (PNG, JPEG, PDF; up to 64 KiB)"),
        el("input", { type: "file", accept: "image/png,image/jpeg,application/pdf", onchange: async (event) => {
          const file = event.target.files?.[0]; if (!file) return;
          if (file.size > 65536) { w.error = "Choose a receipt up to 64 KiB."; render(); return; }
          const bytes = new Uint8Array(await file.arrayBuffer()); w.form.receipt = { type: file.type, data: btoa(String.fromCharCode(...bytes)) };
        } })),
      note("Wallet reimbursement uses the normal approval rule. Only chosen receipts are uploaded to the Business service."),
      el("div", { class: "business-locked-option", "aria-disabled": "true" }, "Bank reimbursement · Enterprise · locked"),
      button("Submit claim for review", action(w, async () => {
        w.form.id ||= planRandomId(); w.form.operationId ||= planRandomId();
        await call({ type: "expense.submit", ...w.form, amountAtomic: displayToAtomic(w.form.amount, w.form.asset) }); w.form = {}; w.task = "list";
      }))) }]);
}
function annotationPage(w, batches) {
  const pageSize = 20;
  const total = batches.reduce((count, batch) => count + batch.rows.length, 0);
  if (!total) return [empty("No items to annotate in these records.")];
  const page = Math.min(w.annotationPage || 0, Math.ceil(total / pageSize) - 1);
  const start = page * pageSize;
  let skip = start;
  const items = [];
  for (const batch of batches) {
    if (skip >= batch.rows.length) {
      skip -= batch.rows.length;
      continue;
    }
    for (const row of batch.rows.slice(skip, skip + pageSize - items.length)) {
      items.push({ batch, row });
    }
    if (items.length === pageSize) break;
    skip = 0;
  }
  const changePage = value => {
    w.annotationPage = value;
    focusAfter("annotation-range", true, { scroll: true });
    render();
  };
  return [
    el("h3", { tabindex: "-1", "data-key": "annotation-range" },
      `Items ${start + 1}–${start + items.length} of ${total} loaded`),
    items.map(({ batch, row }) => el("div", { class: "business-record" },
      el("div", {}, el("strong", {}, batch.label + " / " + row.id), note(formatAtomic(row.amountAtomic, row.asset) + " " + row.asset)),
      status(row.status, payoutRowStatusLabel(row)),
      button("Annotate item", () => {
        const previous = w.data.annotations.get(batch.id + ":" + row.id);
        Object.assign(w.form, { annotateBatch: batch.id, annotateItem: row.id, annotationRevision: previous?.revision || 0,
          category: previous?.category || "", reference: previous?.reference || "" });
        focusAfter("annotation-target", true);
        render();
      }, { "aria-label": "Annotate item " + row.id + " in " + batch.label }))),
    total > pageSize ? el("div", { class: "row-actions" },
      button("Previous items", () => changePage(page - 1), { disabled: page === 0 }),
      button("Next items", () => changePage(page + 1), { disabled: start + items.length === total })) : null,
  ];
}
function accountingView(w, snapshot) {
  const batches = w.data?.records || [];
  const targetBatch = batches.find(batch => batch.id === w.form.annotateBatch);
  const targetRow = targetBatch?.rows.find(row => row.id === w.form.annotateItem);
  return taskView(w, [{ id: "export", label: "Export", body: () => [heading("Accounting export", "Dates cover full days in UTC. We use the settlement date when available and the batch creation date otherwise."),
    el("div", { class: "business-form-grid" }, field(w, "from", "From", { type: "date" }), field(w, "to", "To", { type: "date" }),
      field(w, "batchId", "Batch scope", { options: [["", "All batches in this wallet"], ...batches.map((batch) => [batch.id, batch.label])] })),
    note("Wallet scope: " + (snapshot.wallets.find((wallet) => wallet.id === currentPlanWalletId())?.label || "Current wallet")),
    button("Preview export", action(w, async () => {
      w.preview = null;
      const from = Date.parse(w.form.from + "T00:00:00Z");
      const to = Date.parse(w.form.to + "T23:59:59.999Z");
      if (!(from <= to)) throw new Error("Choose both dates. The end date must be on or after the start date.");
      const result = await call({ type: "export.preview", walletIds: [currentPlanWalletId()], batchId: w.form.batchId || null, from, to });
      w.preview = result.preview;
    }, false)),
    w.preview ? el("section", { class: "business-section" }, el("h3", {}, w.preview.rowCount ? w.preview.rowCount + " export rows" : "No records in this scope"),
      note(w.form.from + " through " + w.form.to + " UTC · "
        + (w.form.batchId ? batches.find(batch => batch.id === w.form.batchId)?.label || w.form.batchId : "All batches in this wallet")),
      note("Amounts are whole units of the smallest denomination. 1 ZEC = 100,000,000 zatoshis. 1 SOL = 1,000,000,000 lamports."),
      note("Includes annotations, payment statuses, fees and settlement IDs. Excludes recipient records, receipts and keys."),
      note("Anyone with access to your downloads can read the CSV. Its filename includes the dates and a unique suffix."),
      note("CSV fields: " + w.preview.fields.join(", ")),
      button("Download reviewed CSV", action(w, async () => {
        const preview = w.preview;
        if (!preview || Date.now() >= preview.expiresAt) {
          w.preview = null;
          throw new Error("Preview the export again to check the latest records.");
        }
        const result = await call({ type: "export.download", preview });
        if (workspace() === w && w.preview === preview) {
          downloadText(result.csv, `records-${w.form.from}-${w.form.to}-${planRandomId(6)}.csv`);
        }
      }, false), { disabled: !w.preview.rowCount })) : null,
    ] }, can("accounting.write") && { id: "annotations", label: "Categories and references", body: () => el("section", { class: "business-section" }, heading("Categories and references", "Annotations have an edit history and do not change chain settlement facts."),
      ...annotationPage(w, batches),
      targetRow ? el("div", {},
        el("h3", { tabindex: "-1", "data-key": "annotation-target" }, targetBatch.label + " / " + targetRow.id
          + " · " + formatAtomic(targetRow.amountAtomic, targetRow.asset) + " " + targetRow.asset),
        field(w, "category", "Category", { maxlength: 80 }), field(w, "reference", "Payment reference", { maxlength: 160 }),
        button("Save annotation", action(w, async () => {
          const result = await call({ type: "accounting.annotate", batchId: w.form.annotateBatch, itemId: w.form.annotateItem,
            expectedRevision: w.form.annotationRevision || 0, category: w.form.category, reference: w.form.reference });
          w.form.annotationRevision = result.annotation.revision;
          w.data.annotations.set(targetBatch.id + ":" + targetRow.id, result.annotation);
          w.preview = null;
        }, false))) : null) }]);
}
function supportView(w) {
  const submitted = !!w.form.ticketId;
  const retry = submitted && !w.ticket;
  const treasury = can("treasury.read");
  return el("div", { class: "business-content" }, heading("Contact Zigs support", "Your message is stored in the authenticated support inbox. Choose whether to include this wallet reference; files and receipts are never attached automatically."),
    field(w, "message", "Message", { type: "textarea", rows: 6, maxlength: 4000, readonly: submitted }),
    el("label", { class: "ack" }, el("input", { type: "checkbox", checked: w.form.includeWallet,
      disabled: submitted || (!treasury && !w.form.includeWallet),
      onchange: (event) => { w.form.includeWallet = event.target.checked; w.form.confirmContext = false; render(); } }), "Include the selected wallet reference"),
    !submitted && !treasury ? note("A wallet reference requires Treasury access. You can send the message on its own.") : null,
    note(w.form.includeWallet ? "Your message and wallet reference " + currentPlanWalletId() : "Your message only"),
    note("Keep keys, invites and passphrases out of your message."),
    retry ? note("We couldn’t confirm receipt. Retry uses the same message and reference. A new request could create a second case.") : null,
    !submitted && el("label", { class: "ack" }, el("input", { type: "checkbox", checked: w.form.confirmContext,
      onchange: (event) => { w.form.confirmContext = event.target.checked; } }), "I reviewed the message and selected context"),
    !w.ticket && button(retry ? "Retry the same support request" : "Send support request", action(w, async () => {
      if (!w.form.confirmContext) throw new Error("Review and confirm the chosen context before sending.");
      if (!w.form.message?.trim()) throw new Error("Enter a message for support.");
      const firstAttempt = !w.form.ticketId;
      const walletId = w.form.includeWallet ? currentPlanWalletId() : null;
      try {
        if (firstAttempt && walletId) checkWalletPermission("treasury.read");
        w.form.ticketId ||= planRandomId();
        const result = await call({ type: "support.send", id: w.form.ticketId,
          walletId, message: w.form.message, contextConfirmed: true });
        w.ticket = result.ticket;
      } catch (error) {
        // A denied first write is safe to edit. A denied retry cannot rule out the original write.
        if (!firstAttempt || !walletId || error.code !== "access_denied") throw error;
        delete w.form.ticketId;
        w.form.includeWallet = false;
        w.form.confirmContext = false;
        throw new Error("Wallet access denied. Review your message without the wallet reference.");
      }
    }, false)), w.ticket ? el("p", { role: "status", class: "callout" }, "Support request received. Reference: " + w.ticket.id) : null,
    submitted ? button("Start another support request", () => { w.form = {}; w.ticket = null; w.error = ""; render(); }) : null,
    el("div", { class: "business-locked-option", "aria-disabled": "true" }, "Named account management and dedicated support · Enterprise · locked"));
}

export async function acceptBusinessInvite(businessId, inviteId, token) {
  await ensureBusinessProfile(true);
  await planServiceClient().command(businessId, { type: "member.accept", inviteId, token });
  await rememberBusiness(businessId); await refreshBusiness(businessId);
}
