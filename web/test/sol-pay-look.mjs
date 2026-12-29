// Payments against the fake chain, part 5 of sol-pay.mjs: a tab with no funded seat that reads
// the proposal account once a minute, and an account that another device executed.
// Run: node web/test/sol-pay-look.mjs   (Node 26)
import assert from "node:assert/strict";
import { approve } from "../sol/approve.js";
import { base58 } from "../sol/docs.js";
import { forgetBalances, maybeExecute } from "../sol/execute.js";
import { activityRows } from "../sol/view.js";
import { c, chain, ssOf, waitFor, waitStatus } from "./sol-setup.mjs";
import { step } from "./sol-vector.mjs";
import {
  FUNDED,
  count,
  cur,
  forgetPairs,
  fund,
  installTestGroup,
  marked,
  textOf,
  proposedPay,
} from "./sol-pay-rig.mjs";

await installTestGroup();

// ── An unfunded tab: a refused account read shows its text, no try, one read a minute ──
{
  await forgetPairs();
  const id = await proposedPay();
  cur.id = id;
  fund([0n, 0n, 0n]);
  await approve(c, ssOf(id), 1);
  await approve(c, ssOf(id), 2);
  await waitFor("signed", () => ssOf(id).status === "signed");
  const refused = "Helius refused this website. Its key does not allow this domain.";
  const address = base58(ssOf(id).account);
  const get = chain.accounts.get;
  chain.accounts.get = function (key) {
    if (key === address) throw new Error(refused);
    return get.call(this, key);
  };
  forgetBalances();
  await waitFor("the text of the refused read", () => c.execErrors[id] === refused, 30000);
  assert.equal(c.tries[id] ?? 0, 0, "a refused account read counts no try");
  const reads = count("account");
  await new Promise((done) => setTimeout(done, 16_000)); // one more pass of the tab
  assert.equal(count("account"), reads, "no second account read within a minute");
  assert.equal(c.execErrors[id], refused, "the text stays between the reads");
  delete chain.accounts.get;
  fund(FUNDED);
  await waitStatus(id, "sent", 90000);
}
step("a tab with no funded seat shows a refused account read and reads once a minute");

// Real WASM builds and signs the approval. The fake chain cannot establish execution.
{
  await forgetPairs();
  const id = await proposedPay();
  cur.id = id;
  chain.refuse = "Custom 9999";
  await approve(c, ssOf(id), 1);
  await approve(c, ssOf(id), 2);
  await waitFor("a refused try", () => (c.tries[id] ?? 0) >= 1);
  const address = base58(ssOf(id).account);
  const reads = [count("history"), count("transaction")];
  const sends = count("send");
  chain.accounts.set(address, { owner: "00".repeat(32), data: "" });
  chain.refuse = null;
  await waitFor("unverified outcome", () => c.execUncertain[id]);
  const row = activityRows(c).find((item) => item.id === id);
  assert.equal(row.word, "Outcome unverified");
  assert.match(textOf(marked("exec-uncertain-" + id)[0]), /could not verify/);
  assert.equal(marked("execute-" + id).length, 0);
  assert.equal(ssOf(id).status, "signed");
  assert.equal(ssOf(id).txId, undefined);
  assert.deepEqual([count("history"), count("transaction")], reads);
  assert.equal(count("send"), sends);
}
step("a changed proposal account leaves the approved payment unverified");

{
  const ss = ssOf(cur.id);
  let run, respond;
  const delayed = {
    ...c, tries: {}, sending: {}, execUncertain: {}, execWait: {}, execErrors: {},
    host: { ...c.host, sdb: { doc: () => ({ acquire: async () => ({ acquired: true }) }) } },
    worker: { call: (command, args) => command === "account"
      ? new Promise((resolve) => { respond = resolve; })
      : c.worker.call(command, args) },
  };
  maybeExecute(delayed, ss, { launch: (_c, _key, task) => { run = task(); } });
  await waitFor("the account read is in flight", () => respond);
  delayed.opened++;
  respond({ exists: false });
  await run;
  assert.deepEqual(delayed.execUncertain, {}, "the old read cannot annotate the new wallet");
  assert.deepEqual(delayed.execErrors, {});
}
step("an account observation is discarded after the wallet switches");
console.log("sol-pay-look: ok");
process.exit(0);
