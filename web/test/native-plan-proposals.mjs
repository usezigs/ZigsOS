// Native signed proposal storage only. No valid spend, broadcast, or funded chain fixture.
import assert from "node:assert/strict";
import { loadRig } from "./sol-rig.mjs";
const { t, data, hook, waitFor } = await loadRig();
const { proposePrepared, reopenIntentProposal } = await import("../app-payments.js");
const gid = await t.createGroup("Example wallet", 2, 2);
await waitFor("first device", () => t.state.seats[1]);
t.setChain({ gid, bal: { spendable: 100000000, pending: 0, height: 1000 }, cw: { free() {} } });
const proposalId = "cd".repeat(10), payees = [{ to: "utest1" + "q".repeat(70), amount: 10000000 }];
const prep = { gid, payees, t: { pczt: "synthetic-storage-only", amount: 10000000,
  pool: "orchard", fee: 10000, change: 0, note_value: 10010000 }, at: Date.now() };
let writes = 0;
hook.before = (path, value) => { if (path === `groups/${gid}/sessions/${proposalId}`) writes++; return value; };
assert.equal(await proposePrepared(prep, "Example intent", proposalId), proposalId);
const saved = JSON.stringify(data.get(`groups/${gid}/sessions/${proposalId}`));
// Existing activity may block a fresh spend; reopening the same intent is read-only.
t.ui.proposing = true;
assert.equal(await proposePrepared(prep, "Retrying the same intent", proposalId), proposalId);
assert.equal(writes, 1);
assert.equal(JSON.stringify(data.get(`groups/${gid}/sessions/${proposalId}`)), saved);
await assert.rejects(() => reopenIntentProposal(gid, proposalId, [{ ...payees[0], amount: 20000000 }]), /different proposal/);
await assert.rejects(() => reopenIntentProposal("ef".repeat(10), proposalId, payees), /original wallet/);
assert.equal(await reopenIntentProposal(gid, "ab".repeat(10), payees), false);
t.ui.proposing = false;
hook.lease = () => false;
await assert.rejects(() => proposePrepared(prep, "Another intent", "ef".repeat(10)), /Another device/);
assert.equal(writes, 1);
console.log("native plan intents: one signed proposal, read-only replay, immutable payees, wallet scope, and lease refusal pass");
process.exit(0);
