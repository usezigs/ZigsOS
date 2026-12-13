import assert from "node:assert/strict";
import {
  atomicAmount, assertFreshReview, feeBreakdown, nextMonthlyBoundary, planPrice, promotionStatus,
  requireBusinessMember, requireWalletPermission, termsFingerprint, walletPlan,
} from "../wallet-plan-model.js";
import { visibilityFingerprint, visibilityPreview } from "../visibility-model.js";
import { assessLostDevice } from "../recovery-check-model.js";

const legacy = Object.freeze({ id: "ab".repeat(10), n: 3, t: 2, pending: ["synthetic-proposal"] });
assert.equal(walletPlan(legacy).kind, "individual");
assert.equal(walletPlan(legacy).legacy, true);
assert.deepEqual(legacy.pending, ["synthetic-proposal"]);
assert.equal(planPrice("individual", { available: true, claimed: 9999 }).lamports, "0");
assert.equal(planPrice("individual", { available: true, claimed: 10000 }).lamports, "100000000");
assert.equal(planPrice("business").lamports, "1000000000");
assert.equal(planPrice("business").walletLimit, 10);
assert.equal(promotionStatus(null).claimed, null);
assert.equal(planPrice("individual", null).promotionEligible, false);
assert.throws(() => promotionStatus({ available: true, claimed: 10000, reserved: 1 }));

const individual = feeBreakdown({ kind: "individual", action: "swap", amountAtomic: "1000000000", asset: "SOL" });
const business = feeBreakdown({ kind: "business", action: "swap", amountAtomic: "1000000000", asset: "SOL" });
assert.equal(individual.zigsFeeAtomic, "5000000");
assert.equal(business.zigsFeeAtomic, "1000000");
assert.equal(business.rate, "0.10%");
assert.equal(feeBreakdown({ kind: "individual", action: "staking", amountAtomic: "1000000000", asset: "SOL" }).zigsFeeAtomic, "2000000");
assert.equal(feeBreakdown({ kind: "business", action: "staking", amountAtomic: "1000000000", asset: "SOL" }).zigsFeeAtomic, "0");
assert.equal(feeBreakdown({ kind: "individual", action: "swap", amountAtomic: "199", asset: "SOL" }).zigsFeeAtomic, "0");
assert.equal(atomicAmount("900719925474099312345"), 900719925474099312345n);
for (const value of [0.1, "0.1", "-1", "01", "1e9", "Infinity", String(1n << 128n)]) {
  assert.throws(() => atomicAmount(value));
}

const now = Date.UTC(2026, 10, 21), businessId = "bd".repeat(10), walletId = legacy.id;
const member = { businessId, status: "accepted", role: "bookkeeper", wallets: { [walletId]: ["exports.read"] } };
const subscription = { status: "active", periodEnd: now + 10000 };
assert.equal(requireWalletPermission({ member, businessId, walletId, capability: "exports.read", subscription, now }), true);
for (const capability of ["payroll.prepare", "billing.manage", "wallet.sign"]) {
  assert.throws(() => requireWalletPermission({ member, businessId, walletId, capability, subscription, now }));
}
assert.throws(() => requireBusinessMember(member, businessId, "billing.manage"));
assert.throws(() => requireWalletPermission({ member: { ...member, status: "revoked" }, businessId, walletId,
  capability: "exports.read", subscription, now }));
assert.throws(() => requireWalletPermission({ member, businessId, walletId: "cd".repeat(10), capability: "exports.read", subscription, now }));
const admin = { businessId, status: "accepted", role: "admin", wallets: {} };
assert.throws(() => requireWalletPermission({ member: admin, businessId, walletId, capability: "treasury.read", subscription, now }),
  "billing admin still needs an explicit grant to each wallet");
assert.equal(requireWalletPermission({ member, businessId, walletId, capability: "exports.read", subscription: null, now }), true);

const terms = { walletId, planRevision: 1, action: "swap", route: "near-confidential", fees: individual, recipient: "synthetic-recipient" };
const review = { fingerprint: await termsFingerprint(terms), expiresAt: now + 10000 };
assert.equal(await assertFreshReview(review, terms, now), true);
await assert.rejects(() => assertFreshReview(review, { ...terms, planRevision: 2, fees: business }, now));
await assert.rejects(() => assertFreshReview(review, terms, now + 10001));
assert.equal(await termsFingerprint({ b: 2, a: 1 }), await termsFingerprint({ a: 1, b: 2 }));
const january = Date.UTC(2027, 0, 31, 12), february = nextMonthlyBoundary(january);
assert.equal(february, Date.UTC(2027, 1, 28, 12));
assert.equal(nextMonthlyBoundary(february, 31), Date.UTC(2027, 2, 31, 12));

const shared = { action: "request", route: "zec-shielded", audience: "recipient", fields: ["asset", "amount"] };
assert.match(visibilityPreview(shared).notice, /never authorizes/);
assert.throws(() => visibilityPreview({ route: "unknown-private-route" }));
assert.match(visibilityPreview({ route: "sol-public", audience: "outside" }).visible.join(" "), /amounts/i);
assert.deepEqual(visibilityPreview({ route: "zec-mixed", audience: "recipient" }).visible,
  ["Public recipients receive ZEC at a visible address",
    "Private recipients can read their own received amounts and memos"]);
assert.notEqual(await visibilityFingerprint({ ...shared, paymentTerms: terms }),
  await visibilityFingerprint({ ...shared, audience: "outside", paymentTerms: terms }));

const devices = Object.freeze([
  Object.freeze({ id: 1, verified: true, available: true }),
  Object.freeze({ id: 2, verified: true, available: true }),
  Object.freeze({ id: 3, verified: true, available: false, reportedBackup: true }),
]);
assert.equal(assessLostDevice({ threshold: 2, deviceCount: 3, devices, lostIds: [3] }).canOfferExistingProcedure, true);
const lost = assessLostDevice({ threshold: 2, deviceCount: 3, devices, lostIds: [2, 3] });
assert.equal(lost.available, 1);
assert.equal(lost.status, "insufficient-known-options");
assert.equal(lost.canOfferExistingProcedure, false);
assert.equal(lost.readOnly, true);
assert.equal(assessLostDevice({ threshold: 2, deviceCount: 3, devices: [devices[0], devices[0]] }).available, 1);
assert.equal(assessLostDevice({ threshold: 2, deviceCount: 3, devices: [devices[0], { id: 2, checkedBackup: true }] }).status, "restore-required");
console.log("wallet plans: legacy access, exact SOL pricing, fee review, scoped roles, calendar periods, visibility, and read-only recovery pass");
