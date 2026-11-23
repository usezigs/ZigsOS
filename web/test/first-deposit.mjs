import assert from "node:assert/strict";
import { firstDepositState } from "../first-deposit-model.js";

const empty = { available: 0, pending: 0, mempool: 0, stale: false };
const project = (sol, zec = empty) => firstDepositState({ sol, zec });

assert.equal(project(null).phase, "start", "unobserved balances establish no funding state");
assert.equal(project({ observed: true, lamports: "0" }).phase, "start");
assert.equal(project({ lamports: "100" }).phase, "checking", "a saved positive SOL balance is not a fresh read");
assert.equal(project({ lamports: "100", observed: true, stale: true }).phase, "checking");
assert.equal(project({ lamports: "100", observed: true }).phase, "available");
assert.equal(project({ attempt: "unknown", lamports: "20", observed: true }).phase, "incoming",
  "an unrelated balance cannot confirm the last deposit");
assert.equal(project({ attempt: "pending" }).solAttempt, "Confirmation pending");
assert.equal(project({ attempt: "confirmed", lamports: "0", observed: true }).phase, "incoming",
  "chain confirmation does not establish spendable balance");
assert.equal(project({ attempt: "finalized", lamports: "100", observed: true }).phase, "available");
assert.equal(project({ attempt: "failed" }).phase, "action");
assert.equal(project(null, { ...empty, mempool: 10 }).phase, "incoming");
assert.equal(project(null, { ...empty, pending: 10 }).phase, "incoming");
assert.equal(project(null, { ...empty, available: 10 }).phase, "available");
assert.equal(project(null, { ...empty, available: 10, stale: true }).phase, "checking");

assert.deepEqual(project({ observed: true, lamports: "100" },
  { ...empty, available: 1700 }).availableAssets, ["sol", "zec"], "confirmed balances stay separate by asset");
assert.deepEqual(project({ observed: true, lamports: "100", stale: true },
  { ...empty, available: 1700 }).availableAssets, ["zec"], "a saved SOL amount never appears in the confirmation");
assert.deepEqual(project({ attempt: "confirmed", lamports: "0", observed: true }).availableAssets, [],
  "chain confirmation alone supplies no available amount");

console.log("First deposit distinguishes observed balances, pending activity, and confirmed deposits.");
