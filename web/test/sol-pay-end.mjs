// Payments against the fake chain, part 6 of sol-pay.mjs: how a signed payment ends when its
// account is gone, open or incomplete in the history, and the sent mark.
// Run: node web/test/sol-pay-end.mjs   (Node 26)
import assert from "node:assert/strict";
import { approve } from "../sol/approve.js";
import { base58 } from "../sol/docs.js";
import { readSolSession } from "../sol/sessions.js";
import { c, chain, notify, ssOf, waitFor } from "./sol-setup.mjs";
import { step } from "./sol-vector.mjs";
import {
  DAY,
  count,
  cur,
  forgetPairs,
  installTestGroup,
  later,
  proposedPay,
  realNow,
} from "./sol-pay-rig.mjs";

await installTestGroup();

// ── Expiry alone cannot establish the outcome of an approved payment ──
for (const exists of [false, true]) {
  await forgetPairs();
  const id = await proposedPay();
  cur.id = id;
  chain.refuse = "Custom 9999";
  await approve(c, ssOf(id), 1);
  await approve(c, ssOf(id), 2);
  await waitFor("a refused try", () => (c.tries[id] ?? 0) >= 1);
  const address = base58(ssOf(id).account);
  if (!exists) chain.accounts.delete(address);
  const calls = [count("send"), count("history"), count("transaction")];
  try {
    later(DAY);
    notify();
    await waitFor("expired outcome stays unverified", () => c.execUncertain[id]);
    assert.equal(ssOf(id).status, "signed");
    assert.equal(ssOf(id).txId, undefined);
    assert.equal(ssOf(id).error, undefined);
    assert.deepEqual([count("send"), count("history"), count("transaction")], calls);
  } finally {
    Date.now = realNow;
    chain.refuse = null;
  }
}
step("signed expiry is uncertain whether or not the proposal account is still present");

// ── The sent mark of a payment needs the approval signature and a transaction id ──
{
  const ss = c.sessions.find((session) => session.status === "signed");
  const PARTS = ["intent", "plan", "inputIds", "salt", "transact", "account", "body", "createTx"];
  const d = Object.fromEntries([...PARTS, "expiry", "createdAt"].map((k) => [k, ss[k]]));
  Object.assign(d, { package: "{}", signers: [1, 2], digest: "d".repeat(64) });
  Object.assign(d, { signature: "55".repeat(64), slot: "1", outcome: "confirmed" });
  const read = (txId) => readSolSession("x", { ...d, txId }, () => "yes").ss?.status;
  assert.equal(read("4".repeat(88)), "sent", "the control");
  assert.equal(read("short"), "signed", "a sent mark with no transaction id does not count");
  const failedMark = { ...d, txId: "4".repeat(88), outcome: "failed" };
  const status = readSolSession("x", failedMark, () => "yes").ss?.status;
  assert.equal(status, "signed", "a failed execute does not count as sent");
}
step("the sent mark of a payment needs a transaction id");
console.log("sol-pay-end: ok");
process.exit(0);
