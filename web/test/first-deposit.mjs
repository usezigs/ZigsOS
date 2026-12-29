import assert from "node:assert/strict";
import { firstDepositState } from "../first-deposit-model.js";

const empty = { available: 0, pending: 0, mempool: 0, stale: false };
const project = (sol, zec = empty) => firstDepositState({ sol, zec });

assert.equal(project(null).phase, "start", "unobserved balances establish no funding state");
assert.equal(project({ observed: true, lamports: "0" }).phase, "start");
assert.equal(project({ lamports: "100" }).phase, "checking", "a saved positive SOL balance is not a fresh read");
assert.equal(project({ lamports: "100", observed: true, stale: true }).phase, "checking");
assert.equal(project({ lamports: "100", observed: true }).phase, "balance");
assert.equal(project({ attempt: "unknown", lamports: "20", observed: true }).phase, "incoming",
  "an unrelated balance cannot confirm the last deposit");
assert.equal(project({ attempt: "pending" }).solAttempt, "Confirmation pending");
assert.equal(project({ attempt: "confirmed", lamports: "0", observed: true }).phase, "incoming",
  "chain confirmation does not establish spendable balance");
const confirmed = { attempt: "finalized", lamports: "100", observed: true, attemptAt: 20 };
assert.equal(project({ ...confirmed, observedAt: 10 }).phase, "incoming",
  "an earlier balance does not settle the deposit's progress");
assert.deepEqual(project({ ...confirmed, observedAt: 10 }).balanceAssets, ["sol"],
  "the wallet's earlier balance is still a separate observation");
assert.equal(project({ ...confirmed, observedAt: 30 }).phase, "balance");
assert.equal(project({ attempt: "failed" }).phase, "action");
assert.equal(project({ attempt: "failed", observed: true, lamports: "100" }).phase, "action");
assert.equal(project(null, { ...empty, mempool: 10 }).phase, "incoming");
assert.equal(project(null, { ...empty, mempool: 10, stale: true }).phase, "incoming",
  "a fresh mempool read can detect a transfer while the balance is stale");
assert.equal(project(null, { ...empty, pending: 10 }).phase, "incoming");
assert.equal(project(null, { ...empty, pending: 10, stale: true }).phase, "start");
assert.equal(project(null, { ...empty, available: 10 }).phase, "balance");
assert.equal(project(null, { ...empty, available: 10, stale: true }).phase, "checking");

assert.deepEqual(project({ observed: true, lamports: "100" },
  { ...empty, available: 1700 }).balanceAssets, ["sol", "zec"], "observed balances stay separate by asset");
assert.deepEqual(project({ observed: true, lamports: "100", stale: true },
  { ...empty, available: 1700 }).balanceAssets, ["zec"], "a saved SOL amount never appears in the synced balances");
assert.deepEqual(project({ attempt: "confirmed", lamports: "0", observed: true }).balanceAssets, [],
  "chain confirmation alone supplies no positive balance");

console.log("First deposit distinguishes observed balances, pending activity, and confirmed deposits.");
