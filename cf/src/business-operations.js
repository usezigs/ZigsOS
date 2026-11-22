import { billingNetwork } from "./private-billing.js";
import { PlanError, atomicAmount, assertFreshReview, requireBusinessMember, requireWalletPermission,
  subscriptionActive, termsFingerprint } from "../../web/wallet-plan-model.js";
import { ACCOUNTING_FIELDS, accountingCsv, aggregateTreasury, payoutTerms, reviewPayout,
  validOperationDestination, validatePayoutRows } from "../../web/business-operations-model.js";

const ID = /^[a-f0-9]{32}$/;
const need = (value, code, message, status = 409) => { if (!value) throw new PlanError(code, message, status); };
const text = (value, max = 500) => typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, max) : "";
const capFor = { recipients: "recipients.read", batches: "payouts.read", schedules: "payouts.read",
  expenses: "expenses.read", annotations: "exports.read" };
const prefixFor = { recipients: "recipient:", batches: "batch:", schedules: "schedule:", expenses: "expense:", annotations: "annotation:" };

// Every read and write rechecks current grants inside the same storage transaction.
// This service stores chosen Business operations context, never spending shares or wallet keys.
export class BusinessOperations {
  constructor(ledger) { this.ledger = ledger; this.storage = ledger.storage; this.scope = ledger.scope; this.now = ledger.now; }
  async wakeFor(tx, at) {
    // SQLite includes top-level storage calls in the current transaction. Older transaction
    // facades expose only KV methods, so alarm access must fall back to that storage object.
    const alarms = typeof tx.setAlarm === "function" && typeof tx.getAlarm === "function" ? tx : this.storage;
    const target = Math.max(this.now() + 1000, at), current = await alarms.getAlarm();
    if (current == null || current > target) await alarms.setAlarm(target);
  }
  async access(tx, actor, walletId, capability) {
    const member = await tx.get("member:" + actor), business = await tx.get("business");
    requireBusinessMember(member, this.scope);
    need(business?.wallets[walletId]?.status === "attached", "access_denied", "Permission required. Ask an admin for wallet access.", 403);
    requireWalletPermission({ member, businessId: this.scope, walletId, capability, subscription: business.subscription, now: this.now() });
    return { member, business };
  }
  async run(c, actor) {
    if (c.type === "operations.snapshot") return this.snapshot(c, actor);
    if (c.type === "treasury.snapshot") return this.treasury(c, actor);
    if (c.type === "recipients.propose") return this.recipient(c, actor);
    if (c.type === "recipients.approve") return this.approveRecipient(c, actor);
    if (c.type === "policy.update") return this.policy(c, actor);
    if (c.type === "batch.save") return this.saveBatch(c, actor);
    if (c.type === "batch.get") return this.storage.transaction(async (tx) => ({ batch: (await this.currentBatch(tx, c, actor, "payouts.read")).batch }));
    if (c.type === "batch.review") return this.reviewBatch(c, actor);
    if (c.type === "batch.submit") return this.submitBatch(c, actor);
    if (c.type === "batch.retry") return this.retryBatch(c, actor);
    if (c.type === "batch.reconcile") return this.reconcileBatch(c, actor);
    if (c.type === "batch.authorizeItem" || c.type === "batch.claimPrivateProposal") return this.authorizeItem(c, actor);
    if (c.type === "schedule.save") return this.saveSchedule(c, actor);
    if (c.type === "schedule.state") return this.scheduleState(c, actor);
    if (c.type === "schedule.runDue") return this.runDue(c, actor);
    if (c.type === "expense.submit") return this.expense(c, actor);
    if (c.type === "expense.review") return this.reviewExpense(c, actor);
    if (c.type === "expense.reimburse") return this.reimburseExpense(c, actor);
    if (c.type === "accounting.annotate") return this.annotate(c, actor);
    if (c.type === "export.preview") return this.previewExport(c, actor);
    if (c.type === "export.download") return this.downloadExport(c, actor);
    if (c.type === "support.send") return this.support(c, actor);
    return null;
  }
  async snapshot(c, actor) {
    need(Object.hasOwn(prefixFor, c.collection), "invalid_collection", "Choose an available record type.", 400);
    return this.storage.transaction(async (tx) => {
      const { business } = await this.access(tx, actor, c.walletId, capFor[c.collection]);
      const prefix = prefixFor[c.collection] + c.walletId + ":";
      need(!c.cursor || typeof c.cursor === "string" && c.cursor.startsWith(prefix), "invalid_cursor", "Restart this record list.", 400);
      const entries = await tx.list({ prefix, limit: 50, ...(c.cursor ? { startAfter: c.cursor } : {}) });
      // Receipts are only returned on explicit claim inspection, never in treasury/export/support.
      const records = [];
      for (const { receipt, ...record } of entries.values()) {
        const batch = c.collection === "annotations" ? await tx.get("batch:" + c.walletId + ":" + record.batchId) : record;
        if (batch?.kind === "payroll") {
          try { await this.access(tx, actor, c.walletId, "payroll.read"); } catch { continue; }
        }
        records.push({ ...record, ...(receipt ? { hasReceipt: true } : {}) });
      }
      if (c.collection === "recipients" && !c.cursor) {
        const shared = await tx.list({ prefix: "business-recipient:", limit: 100 });
        for (const record of shared.values()) if (!records.some((local) => local.id === record.id)) {
          const { walletId: sourceWalletId, history, proposedBy, ...publicRecord } = record;
          records.push({ ...publicRecord, walletId: c.walletId, managedElsewhere: true });
        }
      }
      return { records, policy: await tx.get("policy:" + c.walletId) || { revision: 0, limits: {} },
        cursor: entries.size === 50 ? [...entries.keys()].at(-1) : null, subscriptionActive: subscriptionActive(business.subscription, this.now()) };
    });
  }
  async treasury(c, actor) {
    const snapshot = await this.storage.transaction(async (tx) => {
      const member = await tx.get("member:" + actor), business = await tx.get("business");
      requireBusinessMember(member, this.scope); const wallets = [];
      for (const wallet of Object.values(business.wallets)) {
        try { await this.access(tx, actor, wallet.id, "treasury.read"); } catch { continue; }
        const pending = await tx.list({ prefix: "batch:" + wallet.id + ":", limit: 100 });
        wallets.push({ id: wallet.id, label: wallet.label, pending: [...pending.values()]
          .filter((batch) => ["approval-pending", "partial"].includes(batch.status))
          .map((batch) => ({ id: batch.id, kind: batch.kind, status: batch.status, totals: batch.totals,
            items: batch.rows.map(({ id, asset, amountAtomic, status, proposalId }) => ({ id, asset, amountAtomic, status, proposalId })) })) });
      }
      return { wallets, memberRevision: member.revision };
    });
    const wallets = await Promise.all(snapshot.wallets.map(async (wallet) => ({ ...wallet,
      balances: await this.ledger.readBalances(wallet.id).catch(() => ({ ZEC: { status: "unavailable" }, SOL: { status: "unavailable" } })) })));
    // No stale member response is allowed after a slow balance provider call.
    return this.storage.transaction(async (tx) => {
      for (const wallet of wallets) {
        await this.access(tx, actor, wallet.id, "treasury.read");
        let payrollAllowed = false;
        try { await this.access(tx, actor, wallet.id, "payroll.read"); payrollAllowed = true; } catch {}
        wallet.pending = wallet.pending.filter((batch) => batch.kind !== "payroll" || payrollAllowed)
          .map(({ kind, ...batch }) => batch);
      }
      return { wallets, totals: aggregateTreasury(wallets), asOf: this.now() };
    });
  }
  async recipient(c, actor) {
    need(ID.test(c.id || ""), "invalid_recipient", "Use a stable recipient reference.", 400);
    need(validOperationDestination(c.asset, c.route, c.address, billingNetwork(this.ledger.env)), "invalid_destination", "Check this destination and its route.", 400);
    need(["wallet", "business"].includes(c.visibilityScope), "invalid_scope", "Choose who may use this recipient.", 400);
    return this.storage.transaction(async (tx) => {
      await this.access(tx, actor, c.walletId, "recipients.propose");
      const key = "recipient:" + c.walletId + ":" + c.id, old = await tx.get(key);
      const shared = await tx.get("business-recipient:" + c.id);
      need(!shared || shared.walletId === c.walletId, "recipient_scope_conflict", "Change this shared recipient from its originating wallet.");
      if (old?.pending?.operationId === c.operationId && ID.test(c.operationId || "")) return { recipient: old };
      need(ID.test(c.operationId || ""), "invalid_operation", "Keep the recipient change reference.", 400);
      need((old?.revision || 0) === (c.expectedRevision || 0), "record_changed", "This recipient changed. Review the current destination.");
      const record = old || { id: c.id, walletId: c.walletId, revision: 0, status: "pending" };
      record.pending = { label: text(c.label, 80) || "Recipient", asset: c.asset, route: c.route, address: c.address,
        visibilityScope: c.visibilityScope, operationId: c.operationId, proposedBy: actor, proposedAt: this.now(),
        oldDestination: old?.address || null };
      record.revision++; await tx.put(key, record);
      if (old?.visibilityScope === "business") await tx.put("business-recipient:" + record.id, record);
      return { recipient: record };
    });
  }
  async approveRecipient(c, actor) {
    return this.storage.transaction(async (tx) => {
      await this.access(tx, actor, c.walletId, "recipients.approve");
      const key = "recipient:" + c.walletId + ":" + c.id, record = await tx.get(key);
      need(record?.pending && record.revision === c.expectedRevision, "record_changed", "Review the current old and new destinations.");
      need(record.pending.proposedBy !== actor, "independent_review", "Another authorized reviewer must approve the destination change.", 403);
      const { oldDestination, operationId, ...destination } = record.pending;
      record.history = [...(record.history || []), { oldDestination, newDestination: destination.address, approvedBy: actor, at: this.now() }].slice(-100);
      Object.assign(record, destination, { pending: null, status: "approved", revision: record.revision + 1 });
      await tx.put(key, record);
      if (record.visibilityScope === "business") await tx.put("business-recipient:" + record.id, record);
      else await tx.delete("business-recipient:" + record.id);
      return { recipient: record };
    });
  }
  async policy(c, actor) {
    return this.storage.transaction(async (tx) => {
      const { member } = await this.access(tx, actor, c.walletId, "proposals.review");
      requireBusinessMember(member, this.scope, "team.manage");
      const limits = {};
      for (const [asset, value] of Object.entries(c.limits || {})) {
        need(["ZEC", "SOL"].includes(asset), "invalid_asset", "Choose a supported asset.", 400);
        limits[asset] = atomicAmount(value, { positive: true }).toString();
      }
      const previous = await tx.get("policy:" + c.walletId) || { revision: 0 };
      need(previous.revision === c.expectedRevision, "policy_changed", "Refresh the payment controls before changing them.");
      const policy = { limits, revision: previous.revision + 1, updatedBy: actor, updatedAt: this.now() };
      await tx.put("policy:" + c.walletId, policy); return { policy };
    });
  }
  async normalizeRows(tx, rows, walletId, payroll) {
    const prepared = [];
    for (const row of rows || []) {
      if (!row.recipientId) { prepared.push(row); continue; }
      const recipient = await tx.get("recipient:" + walletId + ":" + row.recipientId) || await tx.get("business-recipient:" + row.recipientId);
      need(recipient?.status === "approved" && !recipient.pending, "recipient_pending", "Approve the trusted destination before using this recipient.");
      prepared.push({ ...row, address: recipient.address, asset: recipient.asset, route: recipient.route, recipientRevision: recipient.revision });
    }
    const result = validatePayoutRows(prepared, { payroll, network: billingNetwork(this.ledger.env) });
    need(result.valid, "invalid_batch", result.errors.map((e) => (e.row ? `Row ${e.row}: ` : "") + e.issues.join(" ")).join(" "), 400);
    return result;
  }
  async saveBatch(c, actor) {
    need(ID.test(c.id || ""), "invalid_batch", "Use a stable batch reference.", 400);
    need(["payout", "payroll", "template"].includes(c.kind), "invalid_batch", "Choose a payout or payroll batch.", 400);
    return this.storage.transaction(async (tx) => {
      await this.access(tx, actor, c.walletId, c.kind === "payroll" ? "payroll.prepare" : "payouts.prepare");
      const key = "batch:" + c.walletId + ":" + c.id, old = await tx.get(key);
      if (old?.kind === "payroll") await this.access(tx, actor, c.walletId, "payroll.prepare");
      const commandHash = await termsFingerprint({ rows: c.rows, kind: c.kind, label: c.label || "" });
      if (old && old.operationId === c.operationId && ID.test(c.operationId || "")) {
        need(old.commandHash === commandHash, "operation_changed", "This saved operation has different content. Check the existing batch before starting a new revision.");
        return { batch: old };
      }
      need(ID.test(c.operationId || "") && (old?.revision || 0) === (c.expectedRevision || 0), "record_changed", "Refresh this batch before saving changes.");
      need(!old || ["draft", "reviewed", "template"].includes(old.status), "batch_locked", "This batch has payment activity. Retry only failed items or copy it into a new draft.");
      const result = await this.normalizeRows(tx, c.rows, c.walletId, c.kind === "payroll");
      const policy = await tx.get("policy:" + c.walletId);
      this.checkLimits(result.totals, policy);
      const batch = { id: c.id, operationId: c.operationId, commandHash, walletId: c.walletId, label: text(c.label, 80) || "Payout batch",
        kind: c.kind, rows: result.rows.map((row) => ({ ...row, status: "draft", attempt: 0 })), totals: result.totals,
        status: c.kind === "template" ? "template" : "draft", revision: (old?.revision || 0) + 1,
        createdBy: old?.createdBy || actor, createdAt: old?.createdAt || this.now(), updatedAt: this.now() };
      await tx.put(key, batch); return { batch };
    });
  }
  checkLimits(totals, policy) {
    for (const [asset, limit] of Object.entries(policy?.limits || {})) need(!totals[asset] || BigInt(totals[asset]) <= BigInt(limit),
      "policy_limit", `The ${asset} batch total exceeds the current payment control. Ask an admin to review it.`);
  }
  async currentBatch(tx, c, actor, capability) {
    const context = await this.access(tx, actor, c.walletId, capability);
    const batch = await tx.get("batch:" + c.walletId + ":" + c.id);
    need(batch, "batch_unavailable", "This batch is unavailable.", 404);
    if (batch.kind === "payroll") await this.access(tx, actor, c.walletId, "payroll.read");
    return { ...context, batch, policy: await tx.get("policy:" + c.walletId) || { revision: 0, limits: {} } };
  }
  async reviewBatch(c, actor) {
    return this.storage.transaction(async (tx) => {
      const { batch, business, policy } = await this.currentBatch(tx, c, actor, "payouts.read");
      await this.access(tx, actor, c.walletId, batch.kind === "payroll" ? "payroll.prepare" : "payouts.prepare");
      need(["draft", "reviewed"].includes(batch.status), "batch_locked", "Only unsubmitted rows can be reviewed.");
      const normalized = await this.normalizeRows(tx, batch.rows, c.walletId, batch.kind === "payroll");
      const changed = await termsFingerprint((await payoutTerms({ ...batch, rows: normalized.rows }, policy, business.revision)).rows)
        !== await termsFingerprint((await payoutTerms(batch, policy, business.revision)).rows);
      if (changed) { batch.rows = normalized.rows.map((row, i) => ({ ...row, status: "draft", attempt: batch.rows[i].attempt || 0 })); batch.revision++; }
      batch.totals = normalized.totals; this.checkLimits(batch.totals, policy);
      const review = await reviewPayout(batch, policy, business.revision, this.now());
      batch.status = "reviewed"; batch.review = { ...review, actor };
      await tx.put("batch:" + c.walletId + ":" + c.id, batch); return { batch, review };
    });
  }
  async submitBatch(c, actor) {
    return this.storage.transaction(async (tx) => {
      const { batch, business, policy } = await this.currentBatch(tx, c, actor, "payouts.read");
      await this.access(tx, actor, c.walletId, batch.kind === "payroll" ? "payroll.prepare" : "payouts.prepare");
      if (["approval-pending", "partial", "settled"].includes(batch.status) && batch.submissionId === c.submissionId) return { batch };
      need(ID.test(c.submissionId || "") && batch.status === "reviewed" && batch.review?.actor === actor,
        "review_required", "Review this batch with the current destinations and controls.");
      const normalized = await this.normalizeRows(tx, batch.rows, c.walletId, batch.kind === "payroll");
      const current = { ...batch, rows: normalized.rows };
      await assertFreshReview({ ...batch.review, fingerprint: c.fingerprint }, await payoutTerms(current, policy, business.revision), this.now());
      this.checkLimits(normalized.totals, policy);
      batch.status = "approval-pending"; batch.submissionId = c.submissionId;
      batch.rows = batch.rows.map((row) => ({ ...row, status: "awaiting-wallet-proposal",
        intentId: `${this.scope}:${batch.id}:${row.id}:${row.attempt}`, proposalId: null }));
      await tx.put("batch:" + c.walletId + ":" + c.id, batch);
      return { batch, signaturesRequired: true, automaticSigning: false };
    });
  }
  async reconcileBatch(c, actor) {
    const initial = await this.storage.transaction(async (tx) => this.currentBatch(tx, c, actor, "payouts.read"));
    need(["approval-pending", "partial", "settled", "reversed"].includes(initial.batch.status),
      "batch_not_submitted", "Request wallet approvals before checking settlement for this batch.");
    const result = await this.ledger.readSettlement({ walletId: c.walletId, batchId: c.id,
      items: initial.batch.rows.map(({ id, intentId, address, amountAtomic, route, asset, proposalId }) => ({ id, intentId, address, amountAtomic, route, asset, proposalId })) });
    need(Array.isArray(result?.items), "settlement_unavailable", "Verified settlement status is unavailable. Do not resubmit payments.", 503);
    return this.storage.transaction(async (tx) => {
      const { batch } = await this.currentBatch(tx, c, actor, "payouts.read");
      const seen = new Set();
      for (const observed of result.items) {
        need(observed && typeof observed.intentId === "string" && !seen.has(observed.intentId),
          "invalid_settlement", "Each payment requires one settlement observation.", 503);
        seen.add(observed.intentId);
        const row = batch.rows.find((r) => r.intentId && r.intentId === observed.intentId);
        if (row?.route === "sol-private" && (!row.privateClaim ||
            initial.batch.rows.find((item) => item.intentId === row.intentId)?.proposalId !== row.proposalId ||
            observed.proposalId !== row.proposalId)) continue;
        if (!row || row.status === "reversed" || row.status === "settled" && observed.status !== "reversed") continue;
        need(["settled", "failed-final", "approval-pending", "reversed"].includes(observed.status), "invalid_settlement", "The settlement response could not be verified.", 503);
        if (["settled", "reversed"].includes(observed.status)) need(typeof observed.settlementId === "string" && observed.settlementId.length > 0,
          "invalid_settlement", "A finalized settlement reference is required.", 503);
        if (row.status === "failed-final" && row.failureConfirmed) continue;
        if (observed.status === "failed-final") {
          if (observed.terminal !== true || observed.inputsUnspent !== true) continue;
          row.failureConfirmed = true;
        }
        if (observed.status === "reversed") {
          need(row.status === "settled" && observed.reversalOf === row.settlementId &&
            observed.settlementId !== row.settlementId, "invalid_settlement",
            "A reversal must identify the original settled payment.", 503);
        }
        if (row.route === "sol-private" && observed.status === "settled") {
          const key = "executed-proposal:" + observed.proposalAccount;
          const original = await tx.get(key);
          need(!original || original === row.intentId, "invalid_settlement",
            "This native execution already belongs to another payment.", 409);
          await tx.put(key, row.intentId);
        }
        Object.assign(row, { status: observed.status, settlementId: observed.settlementId || null,
          proposalId: row.privateClaim ? row.proposalId : observed.proposalId || null, settledAt: observed.settledAt || null,
          reversalOf: observed.reversalOf || null,
          zigsFeeAtomic: atomicAmount(observed.zigsFeeAtomic || "0").toString(),
          networkFeeAtomic: atomicAmount(observed.networkFeeAtomic || "0").toString(),
          providerFeeAtomic: atomicAmount(observed.providerFeeAtomic || "0").toString() });
      }
      const settled = batch.rows.filter((r) => r.status === "settled").length;
      batch.status = settled === batch.rows.length ? "settled" : batch.rows.every((r) => r.status === "reversed") ? "reversed" : settled ? "partial" : "approval-pending";
      await tx.put("batch:" + c.walletId + ":" + c.id, batch);
      if (batch.expenseId && batch.status === "settled") {
        const key = "expense:" + c.walletId + ":" + batch.expenseId, claim = await tx.get(key);
        if (claim?.reimbursementId === batch.id) { claim.status = "reimbursed"; claim.settlementId = batch.rows[0].settlementId; await tx.put(key, claim); }
      }
      return { batch };
    });
  }
  async authorizeItem(c, actor) {
    return this.storage.transaction(async (tx) => {
      const { batch, policy, business } = await this.currentBatch(tx, c, actor, "payouts.read");
      try { await this.access(tx, actor, c.walletId, "proposals.review"); }
      catch { await this.access(tx, actor, c.walletId, batch.kind === "payroll" ? "payroll.prepare" : "payouts.prepare"); }
      need(subscriptionActive(business.subscription, this.now()), "subscription_inactive", "Business automation is paused. Existing native approvals and ordinary transfers remain available.", 403);
      const row = batch.rows.find((row) => row.id === c.itemId);
      need(row?.intentId === c.intentId && ["awaiting-wallet-proposal", "approval-pending"].includes(row.status),
        "item_unavailable", "This item is already settled, failed, or no longer awaiting its original proposal.");
      const normalized = await this.normalizeRows(tx, batch.rows, c.walletId, batch.kind === "payroll");
      const current = normalized.rows.find((entry) => entry.id === row.id);
      need(current.address === row.address && current.amountAtomic === row.amountAtomic && current.recipientRevision === row.recipientRevision,
        "review_expired", "The destination changed. Stop this payment and create a fresh review.");
      this.checkLimits(normalized.totals, policy);
      const privateSol = row.route === "sol-private" && row.asset === "SOL";
      const proposalId = (await termsFingerprint(row.intentId)).slice(0, privateSol ? 32 : 20);
      if (c.type === "batch.claimPrivateProposal") {
        need(privateSol && validOperationDestination(row.asset, row.route, row.address, billingNetwork(this.ledger.env)), "unsupported_route", "Choose a private SOL destination on the configured network.");
        need(c.address === row.address && c.amountAtomic === row.amountAtomic, "review_expired", "Review the exact recipient and amount again.");
        if (row.privateClaim) return { created: false, proposalId, row };
        need(row.status === "awaiting-wallet-proposal" && !row.proposalId, "item_unavailable", "Check the existing proposal before taking any further action.");
        row.privateClaim = true;
        row.proposalId = proposalId;
        row.status = "approval-pending";
        await tx.put("batch:" + c.walletId + ":" + batch.id, batch);
        return { created: true, proposalId, row };
      }
      return { row: { ...row }, proposalId, signaturesRequired: true };
    });
  }
  async retryBatch(c, actor) {
    return this.storage.transaction(async (tx) => {
      const { batch } = await this.currentBatch(tx, c, actor, "payouts.prepare");
      if (batch.kind === "payroll") await this.access(tx, actor, c.walletId, "payroll.prepare");
      const rows = batch.rows.filter((row) => row.status === "failed-final" && row.failureConfirmed === true);
      need(rows.length && ID.test(c.retryId || ""), "retry_unavailable", "Only definitively failed, unspent items may be retried. Check pending status first.");
      const key = "batch:" + c.walletId + ":" + c.retryId, existing = await tx.get(key);
      if (existing) { need(existing.retryOf === batch.id, "retry_conflict", "This retry reference is already in use."); return { batch: existing, original: batch }; }
      need(!batch.retryId, "retry_exists", "Open the existing retry instead of creating another.");
      const normalized = await this.normalizeRows(tx, rows, c.walletId, batch.kind === "payroll");
      const retry = { id: c.retryId, walletId: c.walletId, label: batch.label + " · retry", kind: batch.kind,
        rows: normalized.rows.map((row, i) => ({ ...row, originalItemId: rows[i].id, status: "draft", attempt: rows[i].attempt + 1 })),
        totals: normalized.totals, status: "draft", revision: 1, retryOf: batch.id, createdBy: actor, createdAt: this.now() };
      batch.retryId = retry.id; await tx.put("batch:" + c.walletId + ":" + batch.id, batch); await tx.put(key, retry);
      return { batch: retry, original: batch, excludedSettledItems: batch.rows.length - rows.length };
    });
  }
  async saveSchedule(c, actor) {
    return this.storage.transaction(async (tx) => {
      await this.access(tx, actor, c.walletId, "schedules.manage");
      const source = await tx.get("batch:" + c.walletId + ":" + c.batchId);
      need(source && source.kind === "template" && ID.test(c.id || ""), "template_required", "Save a reusable batch before scheduling it.");
      need(Number.isSafeInteger(c.nextAt) && c.nextAt >= this.now() && [1, 7, 14, 30].includes(c.intervalDays), "invalid_schedule", "Choose a future start and a supported day interval.", 400);
      const intentKey = "schedule-intent:" + await termsFingerprint({ actor, walletId: c.walletId,
        batchId: c.batchId, nextAt: c.nextAt, intervalDays: c.intervalDays });
      const key = "schedule:" + c.walletId + ":" + c.id, old = await tx.get(key);
      if (old) {
        need(old.intentHash === intentKey, "operation_changed", "This schedule reference already has different terms. Review it before creating another schedule.");
        return { schedule: old };
      }
      const previousId = await tx.get(intentKey);
      if (previousId) return { schedule: await tx.get("schedule:" + c.walletId + ":" + previousId), alreadyCreated: true };
      const schedule = { id: c.id, walletId: c.walletId, batchId: c.batchId, nextAt: c.nextAt,
        intentHash: intentKey, intervalDays: c.intervalDays, status: "active", createdBy: actor, createdAt: this.now(), periods: 0 };
      await tx.put(key, schedule); await tx.put(intentKey, schedule.id);
      await this.wakeFor(tx, c.nextAt); return { schedule };
    });
  }
  async scheduleState(c, actor) {
    need(["active", "paused", "cancelled"].includes(c.status), "invalid_schedule", "Choose pause, resume, or cancel.", 400);
    return this.storage.transaction(async (tx) => {
      await this.access(tx, actor, c.walletId, "schedules.manage");
      const key = "schedule:" + c.walletId + ":" + c.id, schedule = await tx.get(key);
      need(schedule && schedule.status !== "cancelled", "schedule_unavailable", "This schedule is unavailable.");
      schedule.status = c.status; await tx.put(key, schedule);
      if (c.status === "active") await this.wakeFor(tx, schedule.nextAt);
      return { schedule };
    });
  }
  async runDue(c, actor) {
    return this.storage.transaction(async (tx) => {
      await this.access(tx, actor, c.walletId, "schedules.manage");
      const key = "schedule:" + c.walletId + ":" + c.id, schedule = await tx.get(key);
      need(schedule?.status === "active", "schedule_paused", "Resume this schedule before creating a due review.");
      if (schedule.nextAt > this.now()) return { schedule, created: false };
      const template = await tx.get("batch:" + c.walletId + ":" + schedule.batchId);
      need(template?.kind === "template", "template_required", "The schedule's template is unavailable.");
      const normalized = await this.normalizeRows(tx, template.rows, c.walletId, false);
      const policy = await tx.get("policy:" + c.walletId); this.checkLimits(normalized.totals, policy);
      const id = (await termsFingerprint({ scheduleId: schedule.id, dueAt: schedule.nextAt })).slice(0, 32);
      const batchKey = "batch:" + c.walletId + ":" + id;
      let batch = await tx.get(batchKey);
      if (!batch) {
        batch = { id, walletId: c.walletId, kind: "payout", label: template.label + " · scheduled review",
          rows: normalized.rows.map((row) => ({ ...row, status: "draft", attempt: 0 })), totals: normalized.totals,
          status: "draft", revision: 1, scheduleId: schedule.id, dueAt: schedule.nextAt, createdBy: actor, createdAt: this.now() };
        await tx.put(batchKey, batch);
      }
      // Catch-up makes one review per invocation. It never authorizes or signs a transfer.
      schedule.nextAt += schedule.intervalDays * 86_400_000; schedule.periods++;
      await tx.put(key, schedule); await this.wakeFor(tx, Math.max(this.now() + 60_000, schedule.nextAt));
      return { schedule, batch, created: true, automaticSigning: false };
    });
  }
  async expense(c, actor) {
    need(ID.test(c.id || "") && validOperationDestination(c.asset, c.route, c.address, billingNetwork(this.ledger.env)), "invalid_expense", "Check the claim's reference, asset, and wallet destination.", 400);
    const amountAtomic = atomicAmount(c.amountAtomic, { positive: true }).toString();
    need(c.receipt && ["image/png", "image/jpeg", "application/pdf"].includes(c.receipt.type)
      && typeof c.receipt.data === "string" && /^[A-Za-z0-9+/]*={0,2}$/.test(c.receipt.data) && c.receipt.data.length > 0 && c.receipt.data.length <= 87_384,
    "invalid_receipt", "Attach a PNG, JPEG, or PDF receipt up to 64 KiB.", 400);
    return this.storage.transaction(async (tx) => {
      await this.access(tx, actor, c.walletId, "expenses.submit");
      const key = "expense:" + c.walletId + ":" + c.id, old = await tx.get(key);
      if (old && old.operationId === c.operationId && ID.test(c.operationId || "")) {
        const details = ({ asset, route, address, amountAtomic, description, receipt }) =>
          ({ asset, route, address, amountAtomic, description: text(description), receipt: { type: receipt.type, data: receipt.data } });
        need(await termsFingerprint(details(old)) === await termsFingerprint(details({ ...c, amountAtomic })),
          "operation_changed", "This claim reference already contains different content. Review its existing state before changing it.");
        return { claim: { ...old, receipt: undefined } };
      }
      need(ID.test(c.operationId || "") && (!old || old.createdBy === actor && old.status === "returned" && old.revision === c.expectedRevision),
        "expense_locked", "Only a returned claim can be corrected by its submitter.");
      const claim = { id: c.id, walletId: c.walletId, operationId: c.operationId, asset: c.asset, route: c.route,
        address: c.address, amountAtomic, description: text(c.description), receipt: { type: c.receipt.type, data: c.receipt.data },
        status: "submitted", revision: (old?.revision || 0) + 1, createdBy: actor, createdAt: old?.createdAt || this.now(),
        history: [...(old?.history || []), { action: "submitted", actor, at: this.now() }] };
      await tx.put(key, claim); return { claim: { ...claim, receipt: undefined } };
    });
  }
  async reviewExpense(c, actor) {
    return this.storage.transaction(async (tx) => {
      await this.access(tx, actor, c.walletId, "expenses.review");
      const key = "expense:" + c.walletId + ":" + c.id, claim = await tx.get(key);
      need(claim, "expense_unavailable", "This claim is unavailable.", 404);
      if (c.action === "receipt") return { receipt: claim.receipt };
      need(claim.status === "submitted" && claim.revision === c.expectedRevision && ["approved", "returned", "rejected"].includes(c.action),
        "expense_changed", "Review the latest submitted claim.");
      need(claim.createdBy !== actor, "independent_review", "Another authorized reviewer must review this claim.", 403);
      need(c.action === "approved" || text(c.reason).length > 0, "reason_required", "Explain the return or rejection.", 400);
      claim.status = c.action; claim.revision++;
      claim.history.push({ action: c.action, reason: text(c.reason), actor, at: this.now() });
      await tx.put(key, claim); return { claim: { ...claim, receipt: undefined } };
    });
  }
  async reimburseExpense(c, actor) {
    return this.storage.transaction(async (tx) => {
      await this.access(tx, actor, c.walletId, "payouts.prepare");
      const key = "expense:" + c.walletId + ":" + c.id, claim = await tx.get(key);
      need(claim && ["approved", "reimbursement-pending", "reimbursed"].includes(claim.status), "expense_not_approved", "Approve this claim before reimbursement.");
      if (claim.reimbursementId) return { batch: await tx.get("batch:" + c.walletId + ":" + claim.reimbursementId), alreadyCreated: true };
      const id = (await termsFingerprint({ expenseId: claim.id, walletId: c.walletId })).slice(0, 32);
      const batch = { id, walletId: c.walletId, kind: "payout", expenseId: claim.id, label: "Expense reimbursement",
        rows: [{ id: "1", label: claim.description.slice(0, 80), asset: claim.asset, route: claim.route, address: claim.address,
          amountAtomic: claim.amountAtomic, recipientId: null, recipientRevision: null, status: "draft", attempt: 0 }],
        totals: { [claim.asset]: claim.amountAtomic }, status: "draft", revision: 1, createdBy: actor, createdAt: this.now() };
      claim.reimbursementId = id; claim.status = "reimbursement-pending"; claim.revision++;
      await tx.put("batch:" + c.walletId + ":" + id, batch); await tx.put(key, claim);
      return { batch, signaturesRequired: true };
    });
  }
  async annotate(c, actor) {
    return this.storage.transaction(async (tx) => {
      await this.access(tx, actor, c.walletId, "accounting.write");
      need(ID.test(c.batchId || "") && /^[0-9]{1,3}$/.test(c.itemId || ""), "invalid_record", "Choose a transaction item.", 400);
      const batch = await tx.get("batch:" + c.walletId + ":" + c.batchId);
      need(batch?.rows.some((row) => row.id === c.itemId), "record_unavailable", "This record is unavailable.", 404);
      if (batch.kind === "payroll") await this.access(tx, actor, c.walletId, "payroll.read");
      const key = "annotation:" + c.walletId + ":" + c.batchId + ":" + c.itemId, old = await tx.get(key) || { revision: 0, history: [] };
      need(old.revision === c.expectedRevision, "annotation_changed", "Review the latest annotation before editing.");
      const annotation = { walletId: c.walletId, batchId: c.batchId, itemId: c.itemId,
        category: text(c.category, 80), reference: text(c.reference, 160), revision: old.revision + 1,
        history: [...old.history, { category: old.category || "", reference: old.reference || "", actor, at: this.now() }].slice(-100) };
      await tx.put(key, annotation); return { annotation, chainFactsChanged: false };
    });
  }
  async exportRows(tx, c, actor) {
    need(Array.isArray(c.walletIds) && c.walletIds.length > 0 && c.walletIds.length <= 10,
      "export_scope_required", "Choose one or more authorized wallets.", 400);
    need(Number.isSafeInteger(c.from) && Number.isSafeInteger(c.to) && c.from <= c.to, "invalid_range", "Choose a valid date range.", 400);
    const rows = [];
    for (const walletId of [...new Set(c.walletIds)]) {
      await this.access(tx, actor, walletId, "exports.read");
      let cursor;
      do {
        const entries = await tx.list({ prefix: "batch:" + walletId + ":", limit: 100, ...(cursor ? { startAfter: cursor } : {}) });
        for (const batch of entries.values()) {
          if (batch.kind === "template" || c.batchId && batch.id !== c.batchId) continue;
          if (batch.kind === "payroll") {
            try { await this.access(tx, actor, walletId, "payroll.read"); } catch { continue; }
          }
          for (const item of batch.rows) {
            const at = item.settledAt || batch.createdAt;
            if (at < c.from || at > c.to) continue;
            const annotation = await tx.get("annotation:" + walletId + ":" + batch.id + ":" + item.id);
            rows.push({ walletId, batchId: batch.id, itemId: item.id, status: item.status, asset: item.asset,
              amountAtomic: item.amountAtomic, zigsFeeAtomic: item.zigsFeeAtomic ?? "", networkFeeAtomic: item.networkFeeAtomic ?? "",
              providerFeeAtomic: item.providerFeeAtomic ?? "", category: annotation?.category || "", reference: annotation?.reference || "",
              settlementId: item.settlementId || "", reversalOf: item.reversalOf || "", settledAt: item.settledAt || "" });
            need(rows.length <= 5000, "export_too_large", "Narrow the date range to export at most 5,000 items.", 413);
          }
        }
        cursor = entries.size === 100 ? [...entries.keys()].at(-1) : null;
      } while (cursor);
    }
    return rows;
  }
  async previewExport(c, actor) {
    return this.storage.transaction(async (tx) => {
      const rows = await this.exportRows(tx, c, actor), fields = [...ACCOUNTING_FIELDS];
      const scope = { walletIds: [...new Set(c.walletIds)].sort(), from: c.from, to: c.to, batchId: c.batchId || null };
      const preview = { scope, rowCount: rows.length, fields, fingerprint: await termsFingerprint({ scope, rows }), expiresAt: this.now() + 5 * 60_000 };
      return { preview, sample: rows.slice(0, 5), empty: rows.length === 0 };
    });
  }
  async downloadExport(c, actor) {
    return this.storage.transaction(async (tx) => {
      const rows = await this.exportRows(tx, c.preview?.scope || {}, actor);
      await assertFreshReview(c.preview, { scope: c.preview.scope, rows }, this.now());
      return { csv: accountingCsv(rows), rowCount: rows.length, fields: [...ACCOUNTING_FIELDS] };
    });
  }
  async support(c, actor) {
    need(ID.test(c.id || "") && text(c.message, 4000).length > 0 && c.contextConfirmed === true,
      "support_review_required", "Review the message and selected context before sending.", 400);
    return this.storage.transaction(async (tx) => {
      requireBusinessMember(await tx.get("member:" + actor), this.scope, "support.send");
      const context = {};
      if (c.walletId) { await this.access(tx, actor, c.walletId, "treasury.read"); context.walletId = c.walletId; }
      if (c.batchId) {
        const { batch } = await this.currentBatch(tx, { ...c, id: c.batchId }, actor, "payouts.read");
        context.batchId = batch.id; context.status = batch.status;
      }
      const key = "support:" + actor + ":" + c.id, previous = await tx.get(key);
      if (previous) {
        need(previous.message === text(c.message, 4000) && JSON.stringify(previous.context) === JSON.stringify(context),
          "operation_changed", "This support request already contains different content. Check the existing reference before sending another request.");
        return { ticket: previous };
      }
      const ticket = { id: c.id, message: text(c.message, 4000), context, createdBy: actor, createdAt: this.now(), status: "received" };
      await tx.put(key, ticket); return { ticket, attachments: [] };
    });
  }
}
