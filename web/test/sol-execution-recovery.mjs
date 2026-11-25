// Real WASM wallet flow with synthetic RPC, relay and storage.
import assert from "node:assert/strict";
import { approve } from "../sol/approve.js";
import { executionContext, readExecution } from "../sol/execution-journal.js";
import { c, chain, hook, notify, ssOf, waitFor, waitStatus } from "./sol-setup.mjs";
import { count, cur, forgetPairs, installTestGroup, proposedPay } from "./sol-pay-rig.mjs";

await installTestGroup();

async function approvedPayment(beforeApproval = () => {}) {
  const id = await proposedPay();
  cur.id = id;
  const before = count("send");
  beforeApproval();
  await approve(c, ssOf(id), 1);
  await approve(c, ssOf(id), 2);
  await waitStatus(id, "signed");
  return { id, before, ctx: await executionContext(c, ssOf(id)) };
}

{
  await forgetPairs();
  const { id, before, ctx } = await approvedPayment(() => {
    chain.sendMode = "fail";
    chain.failureCommitment = "confirmed";
  });
  await waitFor("the dispatched transaction is recorded", () => !!readExecution(ctx));
  const original = readExecution(ctx);
  const laterReads = count("status") + 1;
  c.sending = {}; // The wallet controller loses memory, as it does on reload.
  notify();
  await waitFor("the wallet checks the recorded transaction", () => count("status") >= laterReads);
  assert.equal(count("send"), before + 1, "a confirmed failure cannot authorize another send");
  assert.equal(readExecution(ctx).txId, original.txId);
  assert.equal(c.execUncertain[id], true);

  chain.failureCommitment = "finalized";
  chain.sendMode = null;
  await waitStatus(id, "sent", 90000);
  assert.equal(count("send"), before + 2, "the finalized failure permits one retry");
  assert.notEqual(ssOf(id).txId, original.txId);
  assert.equal(readExecution(ctx).txId, ssOf(id).txId, "the successful transaction retains its marker");
}

{
  await forgetPairs();
  const previous = hook.before;
  let refused = false;
  hook.before = (path, value) => {
    if (value.outcome === "confirmed" && value.txId) {
      refused = true;
      throw new Error("Receipt write unavailable.");
    }
    return previous(path, value);
  };
  const { id, before, ctx } = await approvedPayment();
  try {
    await waitFor("the receipt write failed", () => refused);
    assert.equal(ssOf(id).status, "signed");
    assert.ok(readExecution(ctx));
    assert.equal(count("send"), before + 1);
  } finally {
    hook.before = previous;
  }
  await waitStatus(id, "sent", 60000);
  assert.equal(readExecution(ctx).txId, ssOf(id).txId);
  assert.equal(count("send"), before + 1, "receipt recovery never dispatches again");
}

{
  await forgetPairs();
  const beforeSim = count("simulate");
  const acquire = hook.lease;
  const timer = performance.now.bind(performance);
  let skew = 0, delayed = false;
  const { id, before, ctx } = await approvedPayment(() => {
    const minimum = Math.max(count("simulate"), beforeSim + 1);
    performance.now = () => timer() + skew;
    hook.lease = (path, options) => {
      if (path.endsWith("/" + cur.id) && count("simulate") > minimum) {
        delayed = true;
        skew = 61_000;
      }
      return acquire(path, options);
    };
  });
  try {
    await waitFor("the final lease took too long", () => delayed);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(readExecution(ctx), null, "an expired lease does not reserve the attempt");
    assert.equal(count("send"), before, "an expired lease does not dispatch");
  } finally {
    hook.lease = acquire;
    performance.now = timer;
  }
  await waitStatus(id, "sent");
}

{
  await forgetPairs();
  const actions = [];
  const { id, before, ctx } = await approvedPayment(() => {
    c.host.sdb.solExecutionMode = async () => true;
    c.host.sdb.solExecution = async (_wallet, request) => {
      actions.push(request.action);
      assert.equal(request.action, "read");
      // A still-running historical Worker may advertise submission eligibility.
      return { eligible: true, entry: null, seen: { status: "unknown" } };
    };
  });
  await waitFor("the protected wallet checks recovery without trying another submission", () => c.execUncertain[id]);
  assert.ok(actions.length > 0);
  assert.ok(actions.every(action => action === "read"));
  assert.equal(count("send"), before);
  assert.equal(readExecution(ctx), null);
}

console.log("sol-execution-recovery: ok");
process.exit(0);
