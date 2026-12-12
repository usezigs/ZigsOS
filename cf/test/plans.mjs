import assert from "node:assert/strict";
import { PlansLedger } from "../src/plans-ledger.js";
import { bindWalletAssignment, PlansService, plansRoute } from "../src/plans.js";
import { billingNetwork, privateBillingReady, verifyPrivateInvoice } from "../src/private-billing.js";
import { newBusinessIdentity, signedBusinessRequest } from "../../web/business-auth.js";
import { termsFingerprint } from "../../web/wallet-plan-model.js";
import { MemoryStorage } from "./plans-fixture.mjs";

let now = Date.UTC(2026, 10, 21, 12), sequence = 0;
const id = () => (++sequence).toString(16).padStart(32, "0");
const walletId = (n) => n.toString(16).padStart(20, "0");
const owner = "ab".repeat(32), bookkeeper = "cd".repeat(32), stranger = "ef".repeat(32);
const receiver = "solana-mainnet:" + "00".repeat(99); // Deliberately synthetic fixture, never a live receiver.
let receiptStatus = "pending", invalidReceipt = {};
const env = { BUSINESS_FEATURES_READY: "1", ZOLANA_BILLING_RECEIVER: receiver,
  ZOLANA_BILLING_VERIFIER: { async fetch(req) {
    const input = await req.json();
    if (new URL(req.url).pathname === "/prepare-private-invoice") return Response.json({ invoiceId: input.invoiceId, bindingHash: input.bindingHash, ready: true, private: true,
      network: "mainnet", receiverHash: await termsFingerprint(receiver) });
    if (receiptStatus === "pending") return Response.json({ status: "pending" });
    return Response.json({ verified: true, private: true, network: "mainnet", commitment: "finalized",
      invoiceId: input.invoiceId, bindingHash: input.bindingHash, receiverHash: await termsFingerprint(receiver),
      amountLamports: input.amountLamports, paymentId: await termsFingerprint(input.invoiceId), paidAt: now, ...invalidReceipt });
  } } };
const receipts = new Map();
const options = { now: () => now, id, claimPayment({ network, paymentId, bindingHash }) {
  const key = network + ":" + paymentId;
  if (!receipts.has(key)) receipts.set(key, bindingHash);
  return receipts.get(key) === bindingHash;
} };
const claimStorage = new MemoryStorage();
await claimStorage.put("campaign", { claimed: 9999, reserved: 0 });
const exists = new Set();
let existenceUnknown = false;
const campaign = new PlansLedger(claimStorage, env, { ...options,
  walletExists: async (value) => existenceUnknown ? null : exists.has(value) });
const claims = [1, 2].map((n) => ({ type: "creation.reserve", walletId: walletId(n), creationId: id(), expectedPriceLamports: "0" }));
const race = await Promise.allSettled(claims.map((c) => campaign.run(c, owner)));
assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
const winner = race.findIndex((r) => r.status === "fulfilled"), winning = claims[winner];
assert.equal((await campaign.campaign()).reserved, 1);
assert.equal((await campaign.run(winning, owner)).claim.walletId, winning.walletId);
exists.add(winning.walletId);
const confirm = { ...winning, type: "creation.confirm" };
await campaign.run(confirm, owner); await campaign.run(confirm, owner);
assert.equal((await campaign.campaign()).claimed, 10000);
assert.equal((await campaign.campaign()).reserved, 0);
assert.ok(!JSON.stringify(await campaign.campaign()).includes(owner), "the public counter contains aggregate counts only");
const unconfigured = new PlansLedger(claimStorage, {}, options);
await assert.rejects(() => unconfigured.run({ type: "creation.reserve", walletId: walletId(3), creationId: id(), expectedPriceLamports: "100000000" }, owner),
  (e) => e.code === "billing_unavailable");

const expiryStorage = new MemoryStorage();
const expiry = new PlansLedger(expiryStorage, env, { ...options, walletExists: async (value) => existenceUnknown ? null : exists.has(value) });
const delayed = { type: "creation.reserve", walletId: walletId(4), creationId: id(), expectedPriceLamports: "0" };
await expiry.run(delayed, owner); now += 31 * 60000; existenceUnknown = true;
assert.equal((await expiry.campaign()).reserved, 1, "uncertain creation keeps its place");
existenceUnknown = false; exists.add(delayed.walletId);
assert.equal((await expiry.campaign()).claimed, 1, "a disconnected completed creation is reconciled once");
assert.equal((await expiry.run({ ...delayed, type: "creation.status" }, owner)).claim.plan.kind, "individual");

// Pro on an Individual wallet: prepaid monthly periods (1 SOL for up to 10 wallets), no automatic charge, custody untouched.
{
  const DAY = 86_400_000, PRICE = "1000000000", start = now;
  const storage = new MemoryStorage(), wallet = walletId(40), other = walletId(41);
  const extraWallets = Array.from({ length: 10 }, (_, i) => walletId(50 + i));
  const known = new Set([wallet, other, ...extraWallets]);
  const pro = new PlansLedger(storage, env, { ...options, walletExists: async (value) => known.has(value) });
  const ask = (extra = {}, actor = owner) => pro.run({ type: "pro.invoice", walletId: wallet,
    expectedPriceLamports: PRICE, expectedRevision: 0, ...extra }, actor);
  assert.equal((await pro.run({ type: "pro.status", walletId: wallet }, stranger)).pro, null);
  await assert.rejects(() => pro.run({ type: "pro.status", walletId: walletId(42) }, owner), (e) => e.code === "access_denied");
  await assert.rejects(() => ask({ expectedPriceLamports: "1" }), (e) => e.code === "price_changed");
  await assert.rejects(() => new PlansLedger(storage, {}, { ...options, walletExists: async () => true })
    .run({ type: "pro.invoice", walletId: wallet, expectedPriceLamports: PRICE, expectedRevision: 0 }, owner),
  (e) => e.code === "billing_unavailable");
  await storage.put("assignment:" + other, { walletId: other, businessId: id() });
  await assert.rejects(() => pro.run({ type: "pro.status", walletId: other }, owner), (e) => e.code === "plan_changed");

  receiptStatus = "pending";
  const first = await ask();
  assert.equal(first.invoice.kind, "wallet-pro"); assert.equal(first.invoice.amountLamports, PRICE);
  assert.equal(first.invoice.binding.walletId, wallet); assert.equal(first.automaticDebits, false);
  assert.equal((await ask()).invoice.id, first.invoice.id, "the same device resumes its open invoice");
  await assert.rejects(() => ask({}, bookkeeper), (e) => e.code === "invoice_pending");
  const confirm = (invoiceId, actor = owner) => pro.run({ type: "billing.confirm", invoiceId, receiptHint: "receipt" }, actor);
  await assert.rejects(() => confirm(first.invoice.id, stranger), (e) => e.code === "access_denied");
  assert.equal((await confirm(first.invoice.id)).pending, true);
  assert.equal((await pro.run({ type: "pro.status", walletId: wallet }, owner)).pro, null, "an unpaid invoice grants nothing");

  receiptStatus = "verified";
  await confirm(first.invoice.id); await confirm(first.invoice.id);
  let status = await pro.run({ type: "pro.status", walletId: wallet }, stranger);
  assert.deepEqual([status.pro.status, status.pro.periodStart, status.pro.revision], ["active", start, 1]);
  const firstEnd = status.pro.periodEnd;
  assert.ok(firstEnd > start + 27 * DAY && firstEnd <= start + 31 * DAY, "one calendar month");
  assert.ok(!JSON.stringify(status).includes(owner), "status does not name the paying device");
  await assert.rejects(() => ask(), (e) => e.code === "period_changed");

  // Renewing early extends from the current end; it does not shorten or restart the period.
  now += 10 * DAY;
  const renewal = await ask({ expectedRevision: 1 }); await confirm(renewal.invoice.id);
  status = await pro.run({ type: "pro.status", walletId: wallet }, owner);
  assert.ok(status.pro.periodEnd > firstEnd + 27 * DAY && status.pro.periodStart === start && status.pro.revision === 2);

  // One 1 SOL Pro subscription covers up to 10 wallets via pro.attach / pro.detach.
  const secondStatus = await pro.run({ type: "pro.status", walletId: extraWallets[0] }, owner);
  assert.equal(secondStatus.canAttach, true);
  assert.equal(secondStatus.atWalletLimit, false);
  for (let i = 0; i < 9; i++) {
    const attached = await pro.run({ type: "pro.attach", walletId: extraWallets[i] }, owner);
    assert.equal(attached.pro.status, "active");
    assert.equal(attached.pro.periodEnd, status.pro.periodEnd);
    assert.equal(attached.canDetach, true);
  }
  const eleventh = await pro.run({ type: "pro.status", walletId: extraWallets[9] }, owner);
  assert.equal(eleventh.canAttach, false);
  assert.equal(eleventh.atWalletLimit, true);
  await assert.rejects(() => pro.run({ type: "pro.attach", walletId: extraWallets[9] }, owner), (e) => e.code === "wallet_limit");
  await pro.run({ type: "pro.detach", walletId: extraWallets[8] }, owner);
  const swappedIn = await pro.run({ type: "pro.attach", walletId: extraWallets[9] }, owner);
  assert.equal(swappedIn.pro.status, "active");

  await assert.rejects(() => pro.run({ type: "pro.cancel", walletId: wallet }, stranger), (e) => e.code === "access_denied");
  const stopped = await pro.run({ type: "pro.cancel", walletId: wallet }, owner);
  assert.deepEqual([stopped.pro.status, stopped.pro.periodEnd, stopped.custodyPreserved], ["cancelled", status.pro.periodEnd, true]);
  assert.equal((await pro.run({ type: "pro.status", walletId: extraWallets[0] }, owner)).pro.status, "cancelled");

  // After the period the record stays readable; a later payment starts a new period from payment.
  now = status.pro.periodEnd + 5 * DAY;
  await assert.rejects(() => pro.run({ type: "pro.cancel", walletId: wallet }, owner), (e) => e.code === "pro_inactive");
  const lapsed = await pro.run({ type: "pro.status", walletId: wallet }, owner);
  assert.ok(lapsed.pro.periodEnd < lapsed.serverTime, "the service reports its own clock for expiry");
  const back = await ask({ expectedRevision: 2 }, bookkeeper); await confirm(back.invoice.id, bookkeeper);
  status = await pro.run({ type: "pro.status", walletId: wallet }, owner);
  assert.deepEqual([status.pro.status, status.pro.periodStart, status.pro.revision], ["active", now, 3]);
  // A payer who returns after the window gets the same invoice back to check their receipt,
  // and only an explicit request replaces it.
  receiptStatus = "pending";
  const late = await ask({ expectedRevision: 3 }, bookkeeper);
  now += 31 * 60_000;
  assert.equal((await ask({ expectedRevision: 3 }, bookkeeper)).invoice.id, late.invoice.id);
  const fresh = await ask({ expectedRevision: 3 }, owner);
  assert.notEqual(fresh.invoice.id, late.invoice.id, "another device is not blocked by an expired invoice");
  now += 31 * 60_000;
  assert.notEqual((await ask({ expectedRevision: 3, replaceExpired: true }, owner)).invoice.id, fresh.invoice.id);
  now = start;
}

const businessId = id(), businessStorage = new MemoryStorage(), assignments = new MemoryStorage();
let quorum = false;
const business = new PlansLedger(businessStorage, env, { ...options, scope: businessId,
  verifyQuorum: async () => quorum, bindWallet: (input) => bindWalletAssignment(assignments, input) });
await business.run({ type: "business.create", label: "Example treasury" }, owner);
await assert.rejects(() => business.run({ type: "business.snapshot" }, stranger), (e) => e.code === "access_denied");
const firstInvoice = await business.run({ type: "billing.invoice" }, owner);
assert.equal(firstInvoice.invoice.amountLamports, "1000000000");
assert.equal(firstInvoice.invoice.id, (await business.run({ type: "billing.invoice" }, owner)).invoice.id);
const confirmation = { type: "billing.confirm", invoiceId: firstInvoice.invoice.id, receiptHint: "synthetic-private-receipt" };
assert.equal((await business.run(confirmation, owner)).pending, true);
assert.equal((await businessStorage.get("business")).subscription, null);
receiptStatus = "verified";
invalidReceipt = { private: false };
await assert.rejects(() => business.run(confirmation, owner), (e) => e.code === "payment_not_verified");
invalidReceipt = { amountLamports: "1" };
await assert.rejects(() => business.run(confirmation, owner), (e) => e.code === "payment_not_verified");
invalidReceipt = { network: "devnet" };
await assert.rejects(() => business.run(confirmation, owner), (e) => e.code === "payment_not_verified");
invalidReceipt = {};
await business.run(confirmation, owner);
const periodEnd = (await businessStorage.get("business")).subscription.periodEnd;
await business.run(confirmation, owner);
assert.equal((await businessStorage.get("business")).subscription.periodEnd, periodEnd, "callback replay does not extend a subscription twice");

const devEnv = { ...env, PLANS_TEST_NETWORK: "devnet", DEVNET_WALLET_PLANS: {},
  ZOLANA_BILLING_RECEIVER: receiver.replace("mainnet", "devnet") };
assert.equal(billingNetwork({ ...devEnv, WALLET_PLANS: {} }), "mainnet");
assert.equal(privateBillingReady({ ...devEnv, WALLET_PLANS: {} }), false);
assert.equal(privateBillingReady(devEnv), true);
devEnv.ZOLANA_BILLING_VERIFIER = { async fetch(req) {
  const input = await req.json();
  assert.equal(input.network, "devnet");
  const receiverHash = await termsFingerprint(devEnv.ZOLANA_BILLING_RECEIVER);
  if (new URL(req.url).pathname === "/prepare-private-invoice") return Response.json({ invoiceId: input.invoiceId, bindingHash: input.bindingHash, ready: true,
    network: "devnet", private: true, receiverHash });
  return Response.json({ verified: true, private: true, network: "devnet", commitment: "finalized",
    invoiceId: input.invoiceId, bindingHash: input.bindingHash, amountLamports: input.amountLamports,
    receiverHash, paidAt: now, paymentId: await termsFingerprint(input.invoiceId) });
} };
const wrongBinding = { ...devEnv, ZOLANA_BILLING_VERIFIER: { fetch: async () =>
  Response.json({ ready: true, private: true, network: "devnet", receiverHash: await termsFingerprint(devEnv.ZOLANA_BILLING_RECEIVER) }) } };
const unbound = new PlansLedger(new MemoryStorage(), wrongBinding, { ...options, scope: id() });
await unbound.run({ type: "business.create" }, owner);
await assert.rejects(unbound.run({ type: "billing.invoice" }, owner), (error) => error.code === "billing_unavailable");
const devBusiness = new PlansLedger(new MemoryStorage(), devEnv, { ...options, scope: id() });
await devBusiness.run({ type: "business.create" }, owner);
const devInvoice = (await devBusiness.run({ type: "billing.invoice" }, owner)).invoice;
assert.equal(devInvoice.network, "devnet");
assert.equal((await devBusiness.run({ ...confirmation, invoiceId: devInvoice.id }, owner)).invoice.status, "paid");
await assert.rejects(() => verifyPrivateInvoice(env, devInvoice, "synthetic"), (e) => e.code === "payment_not_verified");

const paidRequest = { type: "creation.reserve", walletId: walletId(3), creationId: id(), expectedPriceLamports: "100000000" };
const paidCreation = await campaign.run(paidRequest, owner);
const confirmPurchase = { ...confirmation, invoiceId: paidCreation.invoice.id };
invalidReceipt = { paymentId: await termsFingerprint(firstInvoice.invoice.id) };
await assert.rejects(() => campaign.run(confirmPurchase, owner), (e) => e.code === "payment_reused");
assert.equal((await campaign.run({ ...paidRequest, type: "creation.status" }, owner)).invoice.status, "pending");
invalidReceipt = {};
assert.equal((await campaign.run(confirmPurchase, owner)).invoice.status, "paid");
exists.add(paidRequest.walletId);
await campaign.run({ ...paidRequest, type: "creation.confirm" }, owner);
assert.equal((await campaign.campaign()).claimed, 10000);

const state = await businessStorage.get("business");
for (let n = 10; n < 19; n++) state.wallets[walletId(n)] = { id: walletId(n), label: "Example wallet " + n, status: "attached" };
await businessStorage.put("business", state);
const slotRequests = [19, 20].map((n) => ({ type: "wallet.reserve", walletId: walletId(n), operationId: id() }));
const slots = await Promise.allSettled(slotRequests.map((c) => business.run(c, owner)));
assert.equal(slots.filter((r) => r.status === "fulfilled").length, 1, "only one concurrent final-slot allocation succeeds");
await assert.rejects(() => business.run({ type: "billing.invoice", forWallet: walletId(21) }, owner), (e) => e.code === "wallet_limit");
const slotWinner = slotRequests[slots.findIndex((r) => r.status === "fulfilled")];
await assert.rejects(() => business.run({ ...slotWinner, type: "wallet.attach", proof: {} }, owner), (e) => e.code === "quorum_required");
quorum = true;
const attached = await business.run({ ...slotWinner, type: "wallet.attach", proof: { fixture: true } }, owner);
assert.equal(attached.walletDataChanged, false);
assert.equal(attached.signingAuthorityGranted, false);
await business.run({ ...slotWinner, type: "wallet.attach", proof: { fixture: true } }, owner);
assert.equal((await business.run({ type: "business.snapshot" }, owner)).business.walletCount, 10);

const invite = await business.run({ type: "member.invite", role: "bookkeeper", label: "Bookkeeper",
  wallets: { [slotWinner.walletId]: ["exports.read", "treasury.read"] } }, owner);
await business.run({ type: "member.accept", inviteId: invite.invitation.id, token: invite.token }, bookkeeper);
await business.run({ type: "member.accept", inviteId: invite.invitation.id, token: invite.token }, bookkeeper);
const snapshot = await business.run({ type: "business.snapshot" }, bookkeeper);
assert.deepEqual(snapshot.wallets.map((w) => w.id), [slotWinner.walletId]);
await business.run({ type: "wallet.permission", walletId: slotWinner.walletId, capability: "exports.read" }, bookkeeper);
for (const type of ["billing.invoice", "member.invite", "wallet.reserve"]) {
  await assert.rejects(() => business.run({ type }, bookkeeper), (e) => e.code === "access_denied");
}
await assert.rejects(() => business.run({ type: "wallet.permission", walletId: slotWinner.walletId, capability: "payroll.prepare" }, bookkeeper),
  (e) => e.code === "access_denied");
await business.run({ type: "member.revoke", memberId: bookkeeper }, owner);
await assert.rejects(() => business.run({ type: "business.snapshot" }, bookkeeper), (e) => e.code === "access_denied");
await assert.rejects(() => business.run({ type: "member.accept", inviteId: invite.invitation.id, token: invite.token }, bookkeeper),
  (e) => e.code === "access_denied");
await assert.rejects(() => business.run({ type: "member.revoke", memberId: owner }, owner), (e) => e.code === "last_admin");
await business.run({ type: "billing.cancel" }, owner);
assert.equal((await businessStorage.get("business")).subscription.cancelAtPeriodEnd, true);
now = periodEnd + 1000;
const renewal = await business.run({ type: "billing.invoice" }, owner);
assert.notEqual(renewal.invoice.id, firstInvoice.invoice.id, "a lapsed subscription can be renewed without reusing its first invoice");

const duplicateBindings = await Promise.allSettled([businessId, id()].map((scope) => bindWalletAssignment(assignments,
  { walletId: walletId(100), businessId: scope, operationId: id() })));
assert.equal(duplicateBindings.filter((r) => r.status === "fulfilled").length, 1);

const apiIdentity = await newBusinessIdentity(), outsider = await newBusinessIdentity();
const apiStorage = new MemoryStorage(), apiScope = id();
const api = new PlansService(apiStorage, {}, { now: () => now });
async function request(body, identity = apiIdentity) {
  const req = await signedBusinessRequest(identity, "https://local.invalid/api/business/" + apiScope + "/commands", { body, now });
  req.headers.set("x-zigs-plans-scope", apiScope); return req;
}
assert.equal((await api.fetch(new Request("https://local.invalid/api/business/" + apiScope))).status, 401);
const create = await request({ type: "business.create", label: "Private fixture business" });
const salesOnly = await api.fetch(create.clone());
assert.equal(salesOnly.status, 403);
assert.equal((await salesOnly.json()).error.code, "contact_sales");
assert.equal(await apiStorage.get("business"), undefined);
assert.equal((await api.fetch(create.clone())).status, 409);
// An assigned organization still has to pass membership and signature checks.
await new PlansLedger(apiStorage, {}, { scope: apiScope, now: () => now })
  .run({ type: "business.create", label: "Private fixture business" }, apiIdentity.signPk);
assert.equal((await api.fetch(await request({ type: "business.snapshot" }))).status, 200);
for (const type of ["billing.invoice", "wallet.reserve", "wallet.attach"]) {
  const response = await api.fetch(await request({ type }));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error.code, "contact_sales");
}
const denied = await api.fetch(await request({ type: "business.snapshot" }, outsider));
assert.equal(denied.status, 403);
assert.ok(!(await denied.text()).includes("Private fixture business"));
const original = await request({ type: "business.snapshot" });
const altered = new Request(original.url, { method: "POST", headers: original.headers,
  body: JSON.stringify({ type: "billing.invoice" }) });
assert.equal((await api.fetch(altered)).status, 401, "changing the signed body invalidates authentication");
assert.equal((await plansRoute(new Request("https://local.invalid/api/plans/campaign"), {})).status, 503);
assert.equal(privateBillingReady({}), false);
await assert.rejects(() => verifyPrivateInvoice({}, {}, "synthetic"), (e) => e.code === "billing_unavailable");
console.log("plans service: final free-slot race, exact private invoices, callback replay, ten-wallet cap, scoped membership, revocation, and signed-API denial pass");


{
  const { plansLedgerOptions } = await import("../src/plans.js");
  const { signMsg, newSignKey } = await import("../../web/chat.js");
  const { termsFingerprint } = await import("../../web/wallet-plan-model.js");
  const engine = await import("../../web/pkg/zigs_engine.js");
  const { readFileSync } = await import("node:fs");
  engine.initSync({ module: readFileSync(new URL("../../web/pkg/zigs_engine_bg.wasm", import.meta.url)) });
  const seats = await Promise.all([newSignKey(), newSignKey(), newSignKey()]);
  const binding = { walletId: walletId(33), businessId, operationId: id(), billingAdmin: owner };
  const enrollment = { threshold: 2, seatKeys: seats.map((s) => s.signPk) };
  const verifier = plansLedgerOptions({ WALLET_SIGNER_ENROLLMENTS: JSON.stringify({ [binding.walletId]: enrollment }) }, businessId);
  const bindingHash = await termsFingerprint(binding);
  const approvals = await Promise.all(seats.slice(0, 2).map(async (seat, i) => {
    const path = binding.operationId + "-" + (i + 1), fields = { purpose: "business-conversion", bindingHash, at: Date.now() };
    const payload = engine.docPayload(binding.walletId, "plan-approvals/" + path, i + 1, JSON.stringify(fields));
    return { path, document: { ...fields, by: i + 1, sig: await signMsg(seat.signSk, payload) } };
  }));
  const verify = (items, overrides = {}) => verifier.verifyQuorum({ ...binding, ...overrides, proof: { approvals: items } });
  assert.equal(await verify(approvals), true);
  assert.equal(await verify([approvals[0], approvals[0]]), false);
  assert.equal(await verify(approvals, { billingAdmin: stranger }), false);
  assert.equal(await verify(approvals, { walletId: walletId(34) }), false);
}
