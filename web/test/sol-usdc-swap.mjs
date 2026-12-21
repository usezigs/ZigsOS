// Isolated threshold withdrawal with a synthetic NEAR report and fake Solana chain.
// The provider adapter's signature boundary is exercised separately in swapflow.mjs.
import assert from "node:assert/strict";
import { approve } from "../sol/approve.js";
import { base58 } from "../sol/docs.js";
import { decodeIntent } from "../sol/intent.js";
import { propose } from "../sol/propose.js";
import { ensureWorker } from "../sol/session.js";
import { poolSwapOf, poolSwapProblem, poolUsdcSwapMark } from "../sol/swap.js";
import { G, preparedOf, transactOf, utxoOf } from "./sol-fixture.mjs";
import { count, installTestGroup, rowsOf } from "./sol-pay-rig.mjs";
import { c, chain, feeAddress, ssOf, waitFor, waitStatus } from "./sol-setup.mjs";

const { checkSolSwap } = await import("../app-swap-sol.js");
await installTestGroup();
await ensureWorker(c);
c.wallet = { cluster: "mainnet", mode: "pool", label: "devnet" };
const deadline = new Date(Date.now() + 6 * 3600_000).toISOString();
const cutoff = Math.floor((Date.parse(deadline) - 30 * 60_000) / 1000);
const depositAddress = base58(G.withdraw.withdraw.recipient);
const recipient = base58("72".repeat(32)), refundTo = feeAddress(1);
const quote = { depositAddress, deadline, confidentiality: "public", recipient,
  amountOut: "5000000", minAmountOut: "4950000" };
const mark = poolUsdcSwapMark(quote);
assert.throws(() => poolUsdcSwapMark({ ...quote, confidentiality: "basic" }), /invalid payout/);
assert.throws(() => poolUsdcSwapMark({ ...quote, recipient: depositAddress }), /invalid payout/);
assert.throws(() => poolUsdcSwapMark({ ...quote,
  recipient: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }), /invalid payout/);
assert.throws(() => poolUsdcSwapMark({ ...quote, minAmountOut: "5000001" }), /invalid payout/);
assert.throws(() => poolUsdcSwapMark({ ...quote, amountOut: "18446744073709551616" }), /invalid payout/);

const valid = { from: "sol", to: "usdc", confidentiality: "public", plain: true, fundingEnabled: true,
  recipient, refundTo, amountIn: "2000000", amountOut: quote.amountOut,
  minAmountOut: quote.minAmountOut, deadline };
let report = valid;
let observeAfterSimulation = null;
const statuses = [];
const reads = [];
c.host.swapCheck = async (ask) => {
  reads.push(ask);
  return checkSolSwap(ask, {
    async swapStatus(address) {
      assert.equal(address, depositAddress);
      const status = observeAfterSimulation !== null && count("simulate") > observeAfterSimulation
        ? "KNOWN_DEPOSIT_TX" : "PENDING_DEPOSIT";
      statuses.push(status);
      return { status, swap: report };
    },
  }, { refundTo });
};

chain.utxos = [utxoOf(G.withdraw)];
chain.prepared = (args) => {
  assert.equal(args.recipient, G.withdraw.withdraw.recipient);
  assert.equal(Number(args.expiry), cutoff);
  return preparedOf(G.withdraw, args);
};
let id;
chain.reproved = () => ({ data: transactOf(G.withdraw, decodeIntent(ssOf(id).intent).expiry,
  { proof: "05", root: 300 }) });
id = await propose(c, "withdraw", { recipient: depositAddress, amount: "0.002", swap: mark });
await waitFor("USDC withdrawal review", () => c.snaps[id] && c.seen[id]);
assert.equal(ssOf(id).swap, mark);
assert.equal(poolSwapOf(ssOf(id)).recipient, recipient);
assert.equal(poolSwapProblem(ssOf(id)), null);
assert.deepEqual(reads[0], {
  mode: "private", deposit: depositAddress, lamports: valid.amountIn, deadline, refundTo,
  confidentiality: "public", to: "usdc", recipient, amountOut: quote.amountOut,
  minAmountOut: quote.minAmountOut,
});
assert.equal(rowsOf(id)["USDC recipient"], recipient, "the full USDC recipient is visible");
assert.equal(rowsOf(id)["Minimum USDC payout"], "4.95 USDC", "the minimum payout is visible");

for (const [key, value, problem] of [
  ["from", "zec", /not for a swap/],
  ["to", "zec", /not for a swap/],
  ["recipient", refundTo, /different USDC recipient/],
  ["refundTo", recipient, /refunds to another/],
  ["amountIn", "2000001", /takes another amount/],
  ["amountOut", "5000001", /quoted USDC payout differs/],
  ["minAmountOut", "4949999", /minimum USDC payout differs/],
  ["deadline", new Date(Date.parse(deadline) - 1000).toISOString(), /deadline/],
  ["plain", false, /another form/],
  ["fundingEnabled", false, /funding is disabled/],
  ["confidentiality", "basic", /routing mode/],
]) {
  report = { ...valid, [key]: value };
  await assert.rejects(approve(c, ssOf(id), 1), problem);
  assert.ok(!c.commits[id]?.[1], "the rejected quote publishes no approval");
}

report = valid;
const sends = count("send");
if (process.argv.includes("--observed-after-simulation")) {
  observeAfterSimulation = count("simulate");
}
await approve(c, ssOf(id), 1);
await approve(c, ssOf(id), 2);
if (observeAfterSimulation !== null) {
  await waitFor("late provider refusal", () => /does not wait for a deposit/.test(c.execErrors[id]));
  assert.ok(count("simulate") > observeAfterSimulation, "simulation ran before the last check");
  const observed = statuses.indexOf("KNOWN_DEPOSIT_TX");
  assert.equal(statuses[observed - 1], "PENDING_DEPOSIT");
  assert.equal(count("send"), sends, "an observed deposit stops broadcast after simulation");
  console.log("Private SOL to USDC: the last provider check stopped a second deposit before broadcast.");
  process.exit(0);
}
await waitStatus(id, "sent", 60_000);
assert.ok(reads.length >= 17, "proposal, separate approvals, and pre-broadcast check verify the same terms");
assert.equal(ssOf(id).outcome, "confirmed");
console.log("Private SOL to USDC: quote binding, two approvals, and withdrawal verified on the fake chain.");
process.exit(0);
