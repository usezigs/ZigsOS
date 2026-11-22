import assert from "node:assert/strict";
import { finalizedExecution } from "../src/sol-settlement.js";
import { PlansLedger } from "../src/plans-ledger.js";
import { MemoryStorage } from "./plans-fixture.mjs";
import { WALLET_PERMISSIONS } from "../../web/wallet-plan-model.js";
import { PAYOUT_CSV_HEADER, accountingCsv, displayToAtomic, parsePayoutCsv,
  validatePayoutRows } from "../../web/business-operations-model.js";

let sequence = 100, now = 1_800_000_000_000;
const id = () => (++sequence).toString(16).padStart(32, "0"), wallet = "01".repeat(10), otherWallet = "02".repeat(10);
const admin = "01".repeat(32), reviewer = "02".repeat(32), bookkeeper = "03".repeat(32), stranger = "04".repeat(32), scope = id();
const storage = new MemoryStorage(); let observations = null;
const ledger = new PlansLedger(storage, {}, { scope, now: () => now, id, readSettlement: async () => observations });
await ledger.run({ type: "business.create" }, admin);
const business = await storage.get("business");
business.subscription = { status: "active", periodEnd: now + 86400000 };
for (const walletId of [wallet, otherWallet]) business.wallets[walletId] = { id: walletId, status: "attached", label: "Example wallet" };
await storage.put("business", business);
for (const [actor, role, walletIds] of [[admin, "admin", [wallet]], [reviewer, "approver", [wallet]], [bookkeeper, "bookkeeper", [otherWallet]]]) {
  await storage.put("member:" + actor, { id: actor, role, businessId: scope, status: "accepted", revision: 1,
    wallets: Object.fromEntries(walletIds.map((key) => [key, [...WALLET_PERMISSIONS[role]]])) });
}
const run = (command, actor = admin) => ledger.run({ walletId: wallet, ...command }, actor);
const row = (n) => ({ label: "Example recipient " + n, asset: "ZEC", route: "zec-shielded", address: "u1" + String(n).repeat(70), amountAtomic: String(10000000 * n) });
assert.equal(displayToAtomic("0.1", "SOL"), "100000000");
assert.throws(() => displayToAtomic("0.0000000001", "SOL"));
assert.equal(parsePayoutCsv(PAYOUT_CSV_HEADER + '\r\n"Example, label",ZEC,zec-shielded,' + row(1).address + ',0.1,')[0].label, "Example, label");
assert.equal(validatePayoutRows([row(1), row(1)]).errors[0].row, 2);
assert.equal(validatePayoutRows([{ ...row(1), route: "zec-transparent" }], { payroll: true }).valid, false);
assert.ok(accountingCsv([{ reference: "=HYPERLINK(example)" }]).includes("'=HYPERLINK"));
await assert.rejects(() => run({ type: "operations.snapshot", collection: "batches" }, stranger), (e) => e.code === "access_denied");
await assert.rejects(() => run({ type: "operations.snapshot", collection: "batches" }, bookkeeper), (e) => e.code === "access_denied");
const treasury = await run({ type: "treasury.snapshot" });
assert.equal(treasury.wallets.length, 1); assert.equal(treasury.totals.complete, false);
assert.deepEqual(treasury.totals.assets, {}, "unknown balances never become zero totals");
const recipientId = id();
let recipient = (await run({ type: "recipients.propose", id: recipientId, operationId: id(), expectedRevision: 0,
  ...row(1), visibilityScope: "wallet" })).recipient;
await assert.rejects(() => run({ type: "recipients.approve", id: recipientId, expectedRevision: recipient.revision }), (e) => e.code === "independent_review");
recipient = (await run({ type: "recipients.approve", id: recipientId, expectedRevision: recipient.revision }, reviewer)).recipient;
const batchId = id();
await run({ type: "batch.save", id: batchId, kind: "payout", operationId: id(), rows: [{ ...row(1), recipientId }, row(2), row(3)] });
await assert.rejects(() => run({ type: "batch.reconcile", id: batchId }), (e) => e.code === "batch_not_submitted");
let review = await run({ type: "batch.review", id: batchId });
await run({ type: "recipients.propose", id: recipientId, operationId: id(), expectedRevision: recipient.revision,
  ...row(4), visibilityScope: "wallet" });
await assert.rejects(() => run({ type: "batch.submit", id: batchId, submissionId: id(), fingerprint: review.review.fingerprint }), (e) => e.code === "recipient_pending");
recipient = (await run({ type: "recipients.approve", id: recipientId, expectedRevision: recipient.revision + 1 }, reviewer)).recipient;
await assert.rejects(() => run({ type: "batch.submit", id: batchId, submissionId: id(), fingerprint: review.review.fingerprint }), (e) => e.code === "review_expired");
review = await run({ type: "batch.review", id: batchId });
const submissionId = id();
const submitted = await run({ type: "batch.submit", id: batchId, submissionId, fingerprint: review.review.fingerprint });
assert.equal(submitted.signaturesRequired, true);
assert.equal((await run({ type: "batch.authorizeItem", id: batchId, itemId: submitted.batch.rows[0].id,
  intentId: submitted.batch.rows[0].intentId }, reviewer)).signaturesRequired, true,
  "an assigned reviewer can open a prepared item without acquiring preparation rights or a signing share");
assert.deepEqual((await run({ type: "batch.submit", id: batchId, submissionId })).batch, submitted.batch);
await assert.rejects(() => run({ type: "batch.reconcile", id: batchId }), (e) => e.code === "settlement_unavailable");
observations = { items: submitted.batch.rows.map((item, index) => ({ intentId: item.intentId,
  terminal: index === 2, inputsUnspent: index === 2,
        status: index < 2 ? "settled" : "failed-final", settlementId: index < 2 ? "synthetic-settlement-" + index : null,
  settledAt: index < 2 ? now : null, networkFeeAtomic: "1000", zigsFeeAtomic: "0", providerFeeAtomic: "0" })) };
const partial = await run({ type: "batch.reconcile", id: batchId });
assert.equal(partial.batch.status, "partial");
assert.equal(partial.batch.rows.filter((r) => r.status === "settled").length, 2);
const retryId = id(), retry = await run({ type: "batch.retry", id: batchId, retryId });
assert.equal(retry.batch.rows.length, 1); assert.equal(retry.batch.rows[0].address, row(3).address);
assert.equal((await run({ type: "batch.retry", id: batchId, retryId })).batch.id, retryId);
await assert.rejects(() => run({ type: "batch.retry", id: batchId, retryId: id() }), (e) => e.code === "retry_exists");
// A private proposal incurs a device fee before the native session is written.
const privateBatch = id();
const privateRow = { label: "Pool recipient", asset: "SOL", route: "sol-private",
  address: "solana-mainnet:" + "01".repeat(99), amountAtomic: "100" };
await run({ type: "batch.save", id: privateBatch, kind: "payout", operationId: id(), rows: [privateRow] });
const privateReview = await run({ type: "batch.review", id: privateBatch });
const privateSubmission = await run({ type: "batch.submit", id: privateBatch, submissionId: id(), fingerprint: privateReview.review.fingerprint });
const item = privateSubmission.batch.rows[0];
const claim = { type: "batch.claimPrivateProposal", id: privateBatch, itemId: item.id,
  intentId: item.intentId, amountAtomic: item.amountAtomic, address: item.address };
await assert.rejects(() => run({ ...claim, amountAtomic: "101" }), (error) => error.code === "review_expired");
await assert.rejects(() => run(claim, stranger), (error) => error.code === "access_denied");
const concurrent = await Promise.all([run(claim), run(claim, reviewer)]);
assert.deepEqual(concurrent.map((result) => result.created).sort(), [false, true]);
assert.match(concurrent[0].proposalId, /^[a-f0-9]{32}$/);
assert.equal(concurrent[0].proposalId, concurrent[1].proposalId);
assert.equal((await run({ type: "batch.get", id: privateBatch })).batch.rows[0].status, "approval-pending");
await assert.rejects(() => run({ type: "batch.retry", id: privateBatch, retryId: id() }), (e) => e.code === "retry_unavailable");
observations = { items: [{ intentId: item.intentId, status: "failed-final", proposalId: id() }] };
assert.equal((await run({ type: "batch.reconcile", id: privateBatch })).batch.rows[0].status, "approval-pending");
observations.items[0].proposalId = concurrent[0].proposalId;
assert.equal((await run({ type: "batch.reconcile", id: privateBatch })).batch.rows[0].status, "approval-pending");
observations.items[0].terminal = true;
observations.items[0].inputsUnspent = true;
assert.equal((await run({ type: "batch.reconcile", id: privateBatch })).batch.rows[0].status, "failed-final");
const witness = { proposalAccount: "synthetic-proposal", settlementId: "synthetic-signature" };
const instruction = { programId: "5PHZEHBMaYbFL9SFmMyP8kUayh3TFEyq2dvEYY3UGjkL",
  accounts: ["synthetic-payer", witness.proposalAccount], data: "5R" }; // base58 for [1, 0].
const executed = { slot: 1, blockTime: 100, transaction: { signatures: [witness.settlementId],
  message: { instructions: [instruction] } }, meta: { err: null, innerInstructions: [
    { index: 0, instructions: [{ programId: "ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW" }] }] } };
assert.ok(finalizedExecution(executed, witness, "devnet"));
assert.equal(finalizedExecution(executed, witness, "mainnet"), false);
assert.equal(finalizedExecution(executed, { ...witness, proposalAccount: "another-proposal" }, "devnet"), false);
instruction.data = "9q"; // cancel instruction
assert.equal(finalizedExecution(executed, witness, "devnet"), false);
const templateId = id(); await run({ type: "batch.save", id: templateId, kind: "template", operationId: id(), rows: [row(1)] });
const scheduleId = id(); await run({ type: "schedule.save", id: scheduleId, batchId: templateId, nextAt: now, intervalDays: 7 });
assert.equal((await run({ type: "schedule.save", id: id(), batchId: templateId, nextAt: now, intervalDays: 7 })).schedule.id, scheduleId,
  "repeating the same scheduling intent does not create a second schedule");
const earliest = await storage.getAlarm();
await run({ type: "schedule.save", id: id(), batchId: templateId, nextAt: now + 86400000, intervalDays: 7 });
assert.equal(await storage.getAlarm(), earliest, "a later schedule preserves the earlier wake-up");
const due = await run({ type: "schedule.runDue", id: scheduleId });
assert.equal(due.batch.status, "draft"); assert.equal(due.automaticSigning, false);
assert.equal((await run({ type: "schedule.runDue", id: scheduleId })).created, false);
await run({ type: "schedule.state", id: scheduleId, status: "paused" });
now += 8 * 86400000;
await assert.rejects(() => run({ type: "schedule.runDue", id: scheduleId }), (e) => ["schedule_paused", "subscription_inactive"].includes(e.code));
business.subscription.periodEnd = now + 86400000; await storage.put("business", business);
const expenseId = id();
await run({ type: "expense.submit", id: expenseId, operationId: id(), ...row(1), description: "Example expense", receipt: { type: "application/pdf", data: "c3ludGhldGlj" } });
await run({ type: "expense.review", id: expenseId, expectedRevision: 1, action: "returned", reason: "Add the reference" }, reviewer);
await run({ type: "expense.submit", id: expenseId, operationId: id(), expectedRevision: 2, ...row(1), receipt: { type: "application/pdf", data: "c3ludGhldGlj" } });
await run({ type: "expense.review", id: expenseId, expectedRevision: 3, action: "approved" }, reviewer);
const reimbursements = await Promise.all([run({ type: "expense.reimburse", id: expenseId }), run({ type: "expense.reimburse", id: expenseId })]);
assert.equal(reimbursements[0].batch.id, reimbursements[1].batch.id);
assert.ok(!(await run({ type: "operations.snapshot", collection: "expenses" })).records[0].receipt);
const exportScope = { walletIds: [wallet], from: 0, to: now + 1000 };
const preview = await run({ type: "export.preview", ...exportScope });
assert.ok(preview.preview.rowCount >= 3);
assert.ok(!preview.preview.fields.includes("address"));
const file = await run({ type: "export.download", preview: preview.preview });
assert.ok(file.csv.includes("synthetic-settlement-0")); assert.ok(file.csv.includes("failed-final"));
const member = await storage.get("member:" + admin); member.wallets = {}; await storage.put("member:" + admin, member);
await assert.rejects(() => run({ type: "export.download", preview: preview.preview }), (e) => e.code === "access_denied");
member.wallets[wallet] = [...WALLET_PERMISSIONS.admin]; await storage.put("member:" + admin, member);
const ticket = await run({ type: "support.send", id: id(), message: "Please review this pending payout.", contextConfirmed: true });
assert.deepEqual(ticket.attachments, []); assert.deepEqual(ticket.ticket.context, { walletId: wallet });

// Payroll remains restricted through secondary surfaces and guessed record identifiers.
const payrollId = id(), payrollOp = id();
await run({ type: "batch.save", id: payrollId, kind: "payroll", operationId: payrollOp, rows: [row(2)] });
const payrollReview = await run({ type: "batch.review", id: payrollId });
await run({ type: "batch.submit", id: payrollId, submissionId: id(), fingerprint: payrollReview.review.fingerprint });
await run({ type: "accounting.annotate", batchId: payrollId, itemId: "1", expectedRevision: 0, reference: "Example private payroll" });
const limited = await storage.get("member:" + bookkeeper);
limited.wallets[wallet] = [...WALLET_PERMISSIONS.bookkeeper]; await storage.put("member:" + bookkeeper, limited);
assert.ok(!(await run({ type: "treasury.snapshot" }, bookkeeper)).wallets[0].pending.some((b) => b.id === payrollId));
assert.ok(!(await run({ type: "operations.snapshot", collection: "annotations" }, bookkeeper)).records.some((r) => r.batchId === payrollId));
assert.equal((await run({ type: "export.preview", ...exportScope, batchId: payrollId }, bookkeeper)).preview.rowCount, 0);
await assert.rejects(() => run({ type: "accounting.annotate", batchId: payrollId, itemId: "1", expectedRevision: 1, reference: "changed" }, bookkeeper), (e) => e.code === "access_denied");
await assert.rejects(() => run({ type: "support.send", id: id(), batchId: payrollId, message: "Example context", contextConfirmed: true }, bookkeeper), (e) => e.code === "access_denied");
const restrictedAdmin = { ...member, wallets: { [wallet]: WALLET_PERMISSIONS.admin.filter((p) => p !== "payroll.prepare") } };
await storage.put("member:" + admin, restrictedAdmin);
await assert.rejects(() => run({ type: "batch.save", id: payrollId, kind: "payout", operationId: id(), expectedRevision: 1, rows: [row(1)] }), (e) => e.code === "access_denied");
const failedPayroll = await storage.get("batch:" + wallet + ":" + payrollId);
failedPayroll.rows[0].status = "failed-final"; await storage.put("batch:" + wallet + ":" + payrollId, failedPayroll);
await assert.rejects(() => run({ type: "batch.retry", id: payrollId, retryId: id() }), (e) => e.code === "access_denied");
await storage.put("member:" + admin, member);
const originalReadBalances = ledger.readBalances;
ledger.readBalances = async () => {
  const current = await storage.get("member:" + admin);
  current.wallets[wallet] = current.wallets[wallet].filter((p) => p !== "payroll.read");
  await storage.put("member:" + admin, current); return { ZEC: { status: "current", amountAtomic: "100000000" } };
};
assert.ok(!(await run({ type: "treasury.snapshot" })).wallets[0].pending.some((b) => b.id === payrollId), "payroll revocation during a balance lookup is rechecked before returning data");
ledger.readBalances = originalReadBalances;
console.log("business operations: scoped records, fresh reviews, partial retry, schedules, expenses, exports, and consent pass");
