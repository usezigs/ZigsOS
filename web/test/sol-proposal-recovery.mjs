// Real WASM prepares the proposal. Only synthetic RPC, relay and storage are used.
import assert from "node:assert/strict";
import { base58 } from "../sol/docs.js";
import { resumeCreate } from "../sol/propose.js";
import { c, chain, data, hook, notify, ssOf, waitFor } from "./sol-setup.mjs";
import { storage } from "./sol-rig.mjs";
import { count, forgetPairs, installTestGroup, proposedPay } from "./sol-pay-rig.mjs";

await installTestGroup();
const scope = { gid: c.gid, cluster: c.wallet?.cluster ?? "devnet" };
const saved = () => c.host.solCreateStore.load(scope);
const relayPath = (attempt) => c.base + "/solsessions/" + attempt.id;

{
  await forgetPairs();
  const sends = count("send"), store = c.host.solCreateStore;
  const locks = navigator.locks;
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  try {
    await assert.rejects(proposedPay, /coordinate proposal recovery across tabs/);
    assert.equal(count("send"), sends);
  } finally {
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
  }
  c.host.solCreateStore = { ...store, reserve() { throw new Error("Storage quota reached."); } };
  try {
    await assert.rejects(proposedPay, /No create was sent/);
    assert.equal(count("send"), sends);
  } finally {
    c.host.solCreateStore = store;
  }
}

{
  await forgetPairs();
  const sends = count("send"), worker = c.worker, call = worker.call.bind(worker);
  worker.call = async (command, args) => {
    if (command === "send") {
      await call(command, args);
      throw new Error("Submission response unavailable.");
    }
    if (command === "confirm") throw new Error("Confirmation unavailable.");
    return call(command, args);
  };
  try {
    await assert.rejects(proposedPay, /outcome is unverified/);
  } finally {
    worker.call = call;
  }
  const attempt = saved();
  assert.equal(data.has(relayPath(attempt)), false);
  const sealed = storage.get("zf-sol-create:" + scope.gid + ":" + scope.cluster);
  assert.ok(sealed);
  assert.ok(!sealed.includes(attempt.fields.createTx), "the attempt is sealed");
  await assert.rejects(proposedPay, /Check the interrupted proposal/);

  const reopened = { ...c, opened: c.opened + 1, createPending: false };
  worker.call = async (command, args) => {
    if (command === "account") return { exists: false };
    return call(command, args);
  };
  try {
    await assert.rejects(() => resumeCreate(reopened), /outcome is unverified/);
    assert.deepEqual(saved(), attempt, "a lagging account read preserves the attempt");
  } finally {
    worker.call = call;
  }
  worker.call = async (command, args) => {
    const reply = await call(command, args);
    return command === "account" ? { ...reply, owner: "00".repeat(32) } : reply;
  };
  try {
    await assert.rejects(() => resumeCreate(reopened), /outcome is unverified/);
    assert.equal(data.has(relayPath(attempt)), false, "a different account owner cannot be adopted");
  } finally {
    worker.call = call;
  }
  assert.equal(await resumeCreate(reopened), attempt.id);
  await waitFor("original proposal is visible", () => ssOf(attempt.id));
  assert.equal(ssOf(attempt.id).createTx, attempt.fields.createTx);
  assert.equal(count("send"), sends + 1, "checking after reload did not send again");
  assert.equal(saved(), null);
  chain.accounts.delete(base58(attempt.fields.account));
}

{
  await forgetPairs();
  const sends = count("send"), original = hook.before;
  hook.before = (path, value) => {
    if (path.includes("/solsessions/") && value.createTx) {
      data.set(path, value);
      notify();
      throw new Error("Record acknowledgment unavailable.");
    }
    return original(path, value);
  };
  try {
    await assert.rejects(proposedPay, /proposal record could not be verified/);
  } finally {
    hook.before = original;
  }
  const attempt = saved(), published = data.get(relayPath(attempt));
  hook.before = (path, value) => {
    assert.notEqual(path, relayPath(attempt), "the acknowledged record must not be replaced");
    return original(path, value);
  };
  try {
    assert.equal(await resumeCreate(c), attempt.id);
    await waitFor("the saved record is visible", () => ssOf(attempt.id));
    assert.equal(data.get(relayPath(attempt)), published);
    assert.equal(count("send"), sends + 1);
    assert.equal(saved(), null);
    chain.accounts.delete(base58(attempt.fields.account));
  } finally {
    hook.before = original;
  }
}

{
  await forgetPairs();
  const sends = count("send"), original = hook.before;
  hook.before = (path, value) => {
    if (path.includes("/solsessions/") && value.createTx) {
      throw Object.assign(new Error("Relay storage limit."), { code: "resource_exhausted" });
    }
    return original(path, value);
  };
  try {
    await assert.rejects(proposedPay, /proposal record could not be verified/);
  } finally {
    hook.before = original;
  }
  const attempt = saved();
  assert.equal(attempt.writing, undefined, "an explicit refusal permits retrying publication");
  const abort = c.docs.solabort;
  c.docs.solabort = { 1: { reason: "Synthetic stopped wallet" } };
  try {
    await assert.rejects(() => resumeCreate(c), /stopped the Solana part/);
    assert.deepEqual(saved(), attempt);
  } finally {
    c.docs.solabort = abort;
  }
  assert.equal(await resumeCreate(c), attempt.id);
  await waitFor("the republished record is visible", () => ssOf(attempt.id));
  assert.equal(count("send"), sends + 1, "retrying publication does not create again");
  chain.accounts.delete(base58(attempt.fields.account));
}

{
  await forgetPairs();
  const sends = count("send"), original = hook.before;
  hook.before = (path, value) => {
    if (path.includes("/solsessions/") && value.createTx) {
      throw new Error("Record acknowledgment unavailable.");
    }
    return original(path, value);
  };
  try {
    await assert.rejects(proposedPay, /proposal record could not be verified/);
  } finally {
    hook.before = original;
  }
  const attempt = saved();
  assert.equal(attempt.writing, true);
  await assert.rejects(() => resumeCreate(c), /proposal record could not be verified/);
  assert.equal(data.has(relayPath(attempt)), false, "an absent read cannot authorize replacing a record");
  assert.equal(count("send"), sends + 1);
}

console.log("sol-proposal-recovery: ok");
process.exit(0);
