// Only the transaction prepared by this browser can establish its own creation.
import { CLUSTERS } from "./clusters.js";
import { base58, keyOfBase58 } from "./docs.js";
import { signingBlock } from "./gate.js";
import { SESSIONS, partFields, writePart } from "./sessions.js";
import { labelOf } from "./wallet.js";

export const CREATE_PENDING =
  "The proposal outcome is unverified. Check the interrupted proposal before trying again.";
const CONFIRMED = new Set(["confirmed", "finalized"]);
const WRITE_REFUSED = new Set(["invalid_argument", "resource_exhausted"]);
const SAVE_PENDING = "The proposal record could not be verified. Check it again before creating another.";

function validRecord(record) {
  if (!record?.fields) return false;
  return /^[0-9a-f]{32}$/.test(record.id) && Number.isSafeInteger(record.seat) && record.seat > 0 &&
    /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(record.fields.createTx) &&
    /^[0-9a-f]{64}$/.test(record.fields.account) &&
    /^(?:[0-9a-f]{2}){105,233}$/.test(record.fields.body);
}

export function savedCreate(c, scope) {
  try {
    const record = c.host.solCreateStore.load(scope);
    if (record === null || validRecord(record)) return record;
  } catch {
    // An unreadable attempt may still have been submitted.
  }
  throw new Error("The saved proposal could not be read. Its stored copy was kept.");
}

function proposalAccount(c, account, fields) {
  const cluster = labelOf(c) === "mainnet-private" ? "mainnet" : "devnet";
  const owner = keyOfBase58(CLUSTERS[cluster].program);
  return account?.exists === true && account.owner === owner &&
    typeof account.data === "string" &&
    /^01[0-9a-f]{2}/.test(account.data) && account.data.slice(4) === fields.body;
}

async function existingProposal(c, record, assertWallet) {
  const { id, seat, fields } = record;
  const rel = SESSIONS + "/" + id;
  const snap = await c.host.sdb.doc(c.base + "/" + rel).get();
  assertWallet();
  if (snap.unreadable) throw new Error(SAVE_PENDING);
  if (!snap.exists) return false;
  const data = snap.data(), current = partFields("proposal", data);
  const keys = Object.keys(fields);
  const same = keys.length === Object.keys(current).length &&
    keys.every((key) => JSON.stringify(fields[key]) === JSON.stringify(current[key]));
  if (data.by !== seat || !same) {
    throw new Error("The saved proposal does not match the wallet record. Check before trying again.");
  }
  const verdict = await c.host.partNow(c.gid, { rel, by: seat, sig: data.sig, fields: current });
  assertWallet();
  if (verdict !== "yes") throw new Error(SAVE_PENDING);
  return true;
}

async function publish(c, record, { scope, assertWallet }) {
  const { id, seat, fields } = record;
  const guard = () => {
    assertWallet();
    const why = signingBlock(c);
    if (why) throw new Error(why);
  };
  guard();
  let started = false;
  try {
    await writePart(c, id, "proposal", fields, { seat, create: true, guard: () => {
      guard();
      c.host.solCreateStore.save(scope, { ...record, writing: true });
      started = true;
    } });
  } catch (error) {
    if (!started) throw error;
    // An explicit server rejection can be retried. An unknown write may still appear.
    if (WRITE_REFUSED.has(error.code)) c.host.solCreateStore.save(scope, record);
    throw new Error(SAVE_PENDING);
  }
}

export async function completeCreate(c, record, worker, seen, context) {
  const { scope, assertWallet } = context;
  const { fields, id } = record;
  assertWallet();
  if (!(await existingProposal(c, record, assertWallet))) {
    if (record.writing) throw new Error(SAVE_PENDING);
    if (seen.status === "failed") {
      c.host.solCreateStore.clear(scope);
      c.createPending = false;
      throw new Error("The proposal creation failed on chain.");
    }
    if (!CONFIRMED.has(seen.status)) throw new Error(CREATE_PENDING);
    const account = await worker.call("account", { account: base58(fields.account) });
    assertWallet();
    if (!proposalAccount(c, account, fields)) throw new Error(CREATE_PENDING);
    await publish(c, record, context);
    assertWallet();
  }
  c.host.solCreateStore.clear(scope);
  c.createPending = false;
  return id;
}
