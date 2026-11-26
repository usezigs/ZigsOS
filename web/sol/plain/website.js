// Website transfers use the existing exact-message checker and threshold session protocol.
// Only transactions prepared here are accepted. No generic message signing is exposed.
import { prepareSend, publishPreparedSend } from "./propose.js";
import { join, plainPins } from "./intent.js";
import { readChain } from "./chain.js";
import { canApprove, reviewText, screenRows, stopText } from "./review.js";
import { agreement } from "../ceremony.js";
import { readyFee } from "../fee.js";
import { stillOpen } from "./direct.js";
import { toBase64 } from "./guard.js";

const prepared = new WeakMap();
const TTL = 120_000;
const identity = (origin, transaction) => origin + "\n" + transaction;
function entries(c) {
  let list = prepared.get(c);
  if (!list) { list = new Map(); prepared.set(c, list); }
  for (const [key, run] of list) if (run.opened !== c.opened || !run.consumed &&
    Date.now() - run.at > TTL) list.delete(key);
  return list;
}
export async function prepareWebsiteTransfer(c, ensure, origin, typed) {
  if (Object.keys(typed).some(k => !["asset", "recipient", "amount"].includes(k)))
    throw new Error("Only a SOL or USDC transfer can be prepared.");
  const run = await prepareSend(c, ensure, typed);
  if (run.message[0] !== 0x81 || run.message[1] !==
    2) throw new Error("This transfer template is unsupported by the website connector.");
  const transaction = toBase64(join(run.message, new Uint8Array(128)));
  const list = entries(c);
  if ([...list.values()].some(value => value.transaction === transaction && value.consumed))
    throw new Error("This transaction was already proposed. Check Approvals and Activity " +
      "before preparing another payment.");
  if (list.size >= 128 || [...list.values()].filter(value => !value.consumed).length >= 8)
    throw new Error("Too many prepared transfers. Finish existing proposals or reopen the " +
      "wallet after checking Activity.");
  list.set(identity(origin, transaction), { ...run, transaction, at: Date.now(), consumed: false });
  return { transaction, expiresAt: Date.now() + TTL, rows: screenRows(run.review) };
}
export async function reviewWebsiteTransfer(c, ensure, origin, transaction) {
  const run = entries(c).get(identity(origin, transaction));
  if (!run || run.consumed) throw new Error(
    "Prepare this transfer in Zigs first. Unprepared, expired, or previously proposed " +
      "transactions are refused.");
  return checkRun(c, ensure, run);
}
async function checkRun(c, ensure, run) {
  stillOpen(c, run.opened);
  const pins = plainPins(c.wallet, agreement(c).done.groupKey, readyFee(c, run.seat).key);
  if (toBase64(pins) !==
    toBase64(run.pins)) throw new Error("The wallet’s fee configuration changed.");
  const worker = await ensure();
  const chain = await readChain(c, worker, run.intent, run.pins);
  stillOpen(c, run.opened);
  if (Date.now() - run.at > TTL) throw new Error(
    "The prepared transfer expired. Prepare and review again.");
  const review = reviewText(c, run.message, run.intent, run.pins, chain);
  if (!canApprove(review)) throw new Error(stopText(review));
  return { run: { ...run, chain, review }, rows: screenRows(review) };
}
export async function proposeWebsiteTransfer(c, ensure, origin, transaction, shown) {
  const key = identity(origin, transaction), stored = entries(c).get(key);
  if (!stored || stored.consumed) throw new Error(
    "This transfer is unavailable or already proposed.");
  // Claim before asynchronous reads: double clicks never create two proposals.
  stored.consumed = true;
  // A relay write may have succeeded. Never release the claim to retry blindly.
  const fresh = await checkRun(c, ensure, stored);
  if (JSON.stringify(fresh.rows) !==
    JSON.stringify(shown)) throw new Error("The checked costs changed. Prepare and review again.");
  return await publishPreparedSend(c, fresh.run);
}
