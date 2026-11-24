import assert from "node:assert/strict";
import { readLasoCardSummary, readLasoIssuanceAcknowledgement } from "../src/laso-card-summary.js";

const pending = { card_id: "example-card-1", country: "US", status: "pending", usd_amount: 5.25 };
const order = { id: pending.card_id, faceCents: 525 };
const safePending = { id: pending.card_id, status: "pending" };
assert.deepEqual(readLasoIssuanceAcknowledgement({
  card: pending, auth: { id_token: "synthetic-token", refresh_token: "synthetic-refresh" },
}, order), safePending);
assert.deepEqual(readLasoCardSummary(pending, order), safePending);

const ready = { ...pending, status: "ready", card_details: {
  card_number: "4242 4242 4242 4242", cvv: "000", exp_month: "04", exp_year: "2029",
  available_balance: "5.25", billing_address: { name: "Example card" },
} };
assert.deepEqual(readLasoCardSummary(ready, order), {
  id: pending.card_id, status: "ready", lastFour: "4242", balanceCents: 525, expiry: "04/29",
});
assert.throws(() => readLasoCardSummary(ready, { ...order, id: "other-card" }), /different card/);
for (const changed of [
  { country: "CA" }, { status: "active" }, { usd_amount: 5.26 }, { card_type: "Reloadable" },
  { card_details: { ...ready.card_details, available_balance: "5.26" } },
  { card_details: { ...ready.card_details, exp_month: "99" } },
]) assert.throws(() => readLasoCardSummary({ ...ready, ...changed }, order), /did not confirm/);
console.log("Laso card summary: matched provider states and omitted all raw credentials.");
