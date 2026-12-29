// Plan tier rules: Pro adds optional tools to an Individual wallet and fails closed.
import assert from "node:assert/strict";
import { ESSENTIALS, PRO_FEATURES, PRO_LAPSE, PRO_RENEWAL_NOTICE_MS, planAllows, planTier, proAccess,
  proStatusText } from "../plan-tier-model.js";

const now = Date.UTC(2030, 0, 15), DAY = 86_400_000;
const pro = (status, periodEnd) => ({ kind: "individual", pro: { status, periodEnd } });

assert.equal(planTier(undefined, now), "individual", "no plan is Individual");
assert.equal(planTier({ kind: "individual" }, now), "individual");
assert.equal(planTier({ kind: "business" }, now), "enterprise");
assert.equal(planTier(pro("active", now + 20 * DAY), now), "pro");

assert.equal(proAccess(pro("active", now + 20 * DAY), now).state, "active");
assert.equal(proAccess(pro("active", now + PRO_RENEWAL_NOTICE_MS), now).state, "ending");
assert.equal(proAccess(pro("cancelled", now + 20 * DAY), now).state, "ending", "cancelled runs to period end");
assert.equal(proAccess(pro("cancelled", now + 20 * DAY), now).renews, false);
assert.equal(proAccess(pro("active", now), now).state, "expired", "period end is exclusive");
assert.equal(planTier(pro("active", now - 1), now), "individual", "expired Pro is Individual");

// Anything the service did not state clearly is not Pro.
for (const bad of [pro("paid", now + DAY), pro("active", "soon"), pro("active", NaN), pro("active", 1.5),
  { kind: "individual", pro: true }, { kind: "business", pro: { status: "active", periodEnd: now + DAY } }]) {
  assert.notEqual(planTier(bad, now), "pro", "unclear Pro record fails closed");
}
assert.equal(proAccess(pro("paid", now + DAY), now).state, "unverified");

const on = { plansEnabled: true, now };
assert.equal(planAllows({ kind: "individual" }, "messages.onchain", on), false);
assert.equal(planAllows({ kind: "individual" }, "batch.create", on), false);
assert.equal(planAllows({ kind: "individual" }, "connection.tor", on), false);
assert.equal(planAllows(pro("active", now + DAY), "connection.tor", on), true);
assert.equal(planAllows({ kind: "individual" }, "connection.tor", { plansEnabled: false, now }), true);
assert.equal(planAllows(pro("active", now + DAY), "messages.onchain", on), true);
assert.equal(planAllows(pro("cancelled", now + DAY), "batch.create", on), true);
assert.equal(planAllows(pro("active", now - DAY), "batch.create", on), false, "expiry pauses new batches");
assert.equal(planAllows({ kind: "business" }, "batch.create", on), true);
assert.equal(planAllows({ kind: "individual" }, "batch.create", { plansEnabled: false, now }), true,
  "a deployment without plans holds nothing back");
assert.equal(planAllows(pro("active", now + DAY), "portfolio.views", on), false,
  "planned Pro tools are unavailable until they launch");
assert.equal(planAllows({ kind: "individual" }, "cards.personal", on), true,
  "personal cards use service availability and eligibility; they are part of Individual");
assert.equal(planAllows({ kind: "individual" }, "send", on), true, "ordinary actions are never gated");

assert.ok(PRO_FEATURES.every((item) => ["available", "planned"].includes(item.status)));
assert.ok(ESSENTIALS.some((line) => /recovery/i.test(line)) && ESSENTIALS.some((line) => /Approval/.test(line)));
assert.ok(PRO_LAPSE.kept.some((line) => /messaging account/.test(line)), "lapse keeps the messaging account");
assert.match(proStatusText(pro("cancelled", now + DAY), now), /will not renew/);
assert.match(proStatusText(pro("active", now - DAY), now), /^Pro ended /);
assert.equal(proStatusText({ kind: "individual" }, now), "");
console.log("plan tier model: ok");
