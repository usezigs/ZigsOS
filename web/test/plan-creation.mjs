import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { PlanError } from "../wallet-plan-model.js";
import { loadRig } from "./sol-rig.mjs";
import { fakePasskey } from "./passkey-fixture.mjs";
const { t, data, waitFor } = await loadRig();
const ks = await import("../app-keystore.js");
Object.defineProperty(globalThis, "navigator", { configurable: true, value: fakePasskey() });
t.setIdb(async () => null); await ks.lockWithPasskey();
const { relayWriteKey, relayNamespace } = await import("../relay-write-auth.js");
const reservationKey = Buffer.alloc(32, 11).toString("base64url");
const id = await relayNamespace(await relayWriteKey(reservationKey));
await ks.putKey(id, reservationKey);
await assert.rejects(() => t.createGroup("Unbound reservation", 3, 2, null, "testnet", { id: "ab".repeat(10) }),
  /no verified relay credential/, "unbound pre-payment reservations cannot be claimed by first registration");
const first = await t.createGroup("Example wallet", 3, 2, null, "testnet", { id });
await waitFor("first device", () => t.state.seats[1]);
const key = t.gkeys[id], root = JSON.stringify(data.get("groups/" + id));
assert.equal(first, id);
assert.equal(await t.createGroup("Example wallet", 3, 2, null, "testnet", { id }), id);
assert.equal(t.gkeys[id], key, "resume keeps the wallet's original viewing key");
assert.equal(JSON.stringify(data.get("groups/" + id)), root, "resume does not rewrite the original wallet document");
assert.equal([...data.keys()].filter((path) => /^groups\/[a-f0-9]{20}$/.test(path)).length, 1);
await assert.rejects(() => t.createGroup("Example wallet", 3, 3, null, "testnet", { id }), /original approval rule/);
const keys = { ...t.gkeys }; delete keys[id]; ks.setGkeys(keys);
// Keep the persisted key too: another tab's saved key is intentionally restored under the lock.
assert.equal(await t.createGroup("Example wallet", 3, 2, null, "testnet", { id }), id);
assert.equal(t.gkeys[id], key);
// Exercise the actual pre-reservation boundary with an old paid draft. A migration
// failure must happen before any reserve/payment request, not after charging again.
const planSource = readFileSync(new URL("../app-plan-state.js", import.meta.url), "utf8");
const start = planSource.indexOf("function requireIndividualSetup(");
const end = planSource.indexOf("export async function finalizePlanCreation(", start);
assert.ok(start >= 0 && end > start);
let paymentCalls = 0;
const oldId = "cd".repeat(10), input = { name: "Legacy reservation", n: 3, t: 2 };
const context = { PlanError, relayWriteKey, relayNamespace, Date,
  plansFeatureEnabled: () => true, ui: { net: "testnet", walletPlanKind: "individual" },
  planState: {}, gkeys: { [oldId]: reservationKey }, newRoom: () => ({ key: reservationKey }),
  planRandomId: () => "ef".repeat(16), putKey: () => { throw Error("must preserve old draft"); },
  beginCreationDraft: async () => ({ walletId: oldId, status: "payment-confirmed", kind: "individual",
    setup: { ...input, network: "testnet" } }),
  planServiceClient: () => { paymentCalls++; throw Error("must not reserve or pay again"); }, input };
await assert.rejects(runInNewContext(planSource.slice(start, end).replaceAll("export ", "")
  + "\npreparePlanCreation(input)", context), { code: "creation_migration_required" });
context.ui.walletPlanKind = "business";
context.newRoom = () => { throw Error("must not start a Business setup"); };
await assert.rejects(runInNewContext(planSource.slice(start, end).replaceAll("export ", "")
  + "\npreparePlanCreation(input)", context), { code: "contact_sales" });
assert.equal(paymentCalls, 0);
console.log("resumable creation: reserved ID, saved key, original quorum, and one native wallet pass");
process.exit(0);
