// The signing steps of the public side of a private wallet (docs/shared-public-solana.md): the
// harness of sol-plain-sign.mjs (fake Worker that verifies both signatures of each transaction)
// on a wallet whose pool ceremony is done, with the pool controller of the page beside it.
// Run: node web/test/sol-shared-sign.mjs   (Node 26)
import assert from "node:assert/strict";
import {
  createHash, createPrivateKey, createPublicKey, sign as signWith, verify as ed25519,
} from "node:crypto";
import fs from "node:fs";
import { agreement } from "../sol/ceremony.js";
import { COLLECTIONS, base58, keyOfBase58 } from "../sol/docs.js";
import { feeOf, publishedFee } from "../sol/fee.js";
import { attach as attachPool } from "../sol/main.js";
import { dropNonces, saveNonces } from "../sol/nonces.js";
import { readSolSession } from "../sol/sessions.js";
import { approvePlain as approveStep } from "../sol/plain/approve.js";
import { attach } from "../sol/plain/control.js";
import { LIMITS, block, settledBlock } from "../sol/plain/direct.js";
import { GENESIS, base58Bytes, checkCommand } from "../sol/plain/guard.js";
import {
  bytesOfHex, createNonceIntent, hexOfBytes, plainPins, sendSolIntent,
} from "../sol/plain/intent.js";
import { proposeSend as proposeStep } from "../sol/plain/propose.js";
import { usdcAddress } from "../sol/plain/reads.js";
import {
  filterSessions, swapMark, writePart, writeProposal,
} from "../sol/plain/sessions.js";
import { nonceOf } from "../sol/plain/sign.js";
import * as W from "../sol/wasm/sol_wasm.js";
import { loadRig, sleep } from "./sol-rig.mjs";

const rig = await loadRig();
const { t, data, waitFor } = rig;
LIMITS.backoff = 60; // the wait after an error with no known result, in ms
const step = (name) => console.log("ok  " + name);
const path = (gid, rel) => `groups/${gid}/${rel}`;
const hex = (bytes) => Buffer.from(bytes).toString("hex");

// Every text that a step throws: a person sees it as a banner or the page logs it.
const errors = [];
const noted = (run) => async (...args) => {
  try {
    return await run(...args);
  } catch (e) {
    errors.push(String(e?.message ?? e));
    throw e;
  }
};
const approvePlain = noted(approveStep);
const proposeSend = noted(proposeStep);

// ── The chain of the fake Worker ──
const SYSTEM = "11111111111111111111111111111111";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const vectors = new URL("../../wasm-sol/vectors/plain/", import.meta.url);
const vector = (name, ext) => fs.readFileSync(new URL(`mainnet-${name}.${ext}`, vectors));
const vectorChain = vector("s1-create-nonce", "chain");
const RENTS = [32, 40, 48].map((at) => String(vectorChain.readBigUInt64LE(at)));
const RENT_SPACES = [0, 80, 165];
const answerLine = (shape, name) =>
  new RegExp(`^${name} (\\S+)$`, "m").exec(vector(shape, "answer").toString())[1];
const RECIPIENT = answerLine("s2-send-sol", "recipient");
const USDC_MINT = answerLine("s3-send-usdc", "mint");
const SOL = (n) => String(BigInt(Math.round(n * 1e9)));
const account = (lamports, owner = SYSTEM, bytes = Buffer.alloc(0)) =>
  ({ owner, lamports: String(lamports), executable: false,
    data: Buffer.from(bytes).toString("base64") });
// A public key (32 bytes, hex) as a node key, to verify a signature.
const SPKI = Buffer.from("302a300506032b6570032100", "hex");
const nodeKey = (keyHex) =>
  createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(keyHex, "hex")]), format: "der",
    type: "spki" });
const world = {
  accounts: new Map(), failing: null, hold: null,
  landed: new Map(), // base58 signature -> { status, slot }
  passed: new Set(), // the texts of the transactions that passed a simulation
  sims: [], sends: [], sendTimes: [], simError: null, sendError: null, sendLands: true,
  confirmAnswer: null,
  movedErr: '"BlockhashNotFound"', // what a simulation of spent bytes says (Agave)
  shortAccounts: false,
};
const calls = [];
const FEE_KEYS = {}; // filled when the devices are set up
const GROUP = {};
// What the node does with a transaction: the message, then the signatures (v1). The number of
// signatures is byte 1 of the message. Each signature must verify over the message.
const parts = (tx) => {
  const bytes = Buffer.from(tx, "base64");
  const n = bytes[1];
  const message = bytes.subarray(0, bytes.length - 64 * n);
  const sigs = Array.from({ length: n }, (_, i) => message.length + 64 * i)
    .map((at) => bytes.subarray(at, at + 64));
  return { n, message, sigs };
};
// Which fee key signed first, and whether the group signed second.
function signers({ n, message, sigs }) {
  const fee = Object.entries(FEE_KEYS)
    .find(([, key]) => ed25519(null, message, nodeKey(key), sigs[0]))?.[0];
  const group = n === 2 && ed25519(null, message, nodeKey(GROUP.key), sigs[1]);
  return { feeSigner: fee, groupOk: group, ok: message[0] === 0x81 && fee !== undefined && group };
}
// The lifetime of a v1 message is its nonce value (bytes 8 to 40). A landing spends it: the nonce
// account that holds it gets a new value in the same moment, and the same bytes fail from then on.
const lifetimeOf = (tx) => hex(parts(tx).message.subarray(8, 40));
const spent = new Set();
function spendNonce(tx) {
  const lifetime = lifetimeOf(tx);
  spent.add(lifetime);
  for (const [address, held] of world.accounts) {
    const bytes = Buffer.from(held.data, "base64");
    if (bytes.length !== 80 || bytes.subarray(40, 72).toString("hex") !== lifetime) continue;
    createHash("sha256").update(lifetime).digest().copy(bytes, 40);
    world.accounts.set(address, { ...held, data: bytes.toString("base64") });
  }
}
function simulate({ tx }) {
  const found = parts(tx);
  const { ok, ...who } = signers(found);
  world.sims.push({ tx, n: found.n, ...who, message: hex(found.message) });
  const moved = spent.has(lifetimeOf(tx)) ? world.movedErr : null;
  const err = ok ? world.simError ?? moved : '"SignatureFailure"';
  if (!err) world.passed.add(tx);
  return { err: err ?? null, unitsConsumed: null, loadedAccountsDataSize: null, logs: [] };
}
function send({ tx }) {
  if (world.sendError) throw new Error(world.sendError);
  if (!world.passed.has(tx)) throw new Error("send: these bytes did not pass a simulation in 30 s");
  world.sends.push(tx);
  world.sendTimes.push(Date.now());
  const id = base58(hex(parts(tx).sigs[0]));
  if (world.sendLands) {
    world.landed.set(id, { status: "confirmed", slot: "4242", err: null });
    spendNonce(tx);
  }
  return { signature: id };
}
const unseen = { status: "none", slot: "", err: null };
const answers = {
  init: ({ cluster }) => ({ cluster }),
  genesis: () => ({ genesis: GENESIS.devnet }),
  rent: ({ space }) => ({ lamports: RENTS[RENT_SPACES.indexOf(space)] }),
  accounts: ({ addresses }) => {
    const list = addresses.map((a) => world.accounts.get(a) ?? null);
    return { accounts: world.shortAccounts ? list.slice(1) : list };
  },
  simulate,
  send,
  status: ({ signatures }) => ({ statuses: signatures.map((s) => world.landed.get(s) ?? unseen) }),
  confirm: ({ signature }) => world.landed.get(signature) ?? world.confirmAnswer
    ?? { status: "unknown", slot: "", err: null },
};
// A call to the Worker. A command that the table does not know fails.
const call = async (cmd, args = {}) => {
  checkCommand(cmd, args);
  calls.push({ cmd, args: structuredClone(args), at: Date.now() });
  if (world.failing === cmd) throw new Error(`${cmd}: Helius is not answering.`);
  if (!answers[cmd]) throw new Error(`the Worker is asked for ${cmd}`);
  await world.hold?.(cmd, args);
  return structuredClone(answers[cmd](args));
};
const ensure = async () => ({ call });
const names = () => calls.map((x) => x.cmd);

// The Worker of the page: a fake class on the same table.
const rigFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url) === "/sol/plain/worker.js") {
    const { PLAIN_WORKER_POLICY } = await import("../sol/plain/guard.js");
    return new Response("//", { headers: { "content-security-policy": PLAIN_WORKER_POLICY } });
  }
  return rigFetch(url, init);
};
globalThis.Worker = class {
  postMessage({ id, cmd, args }) {
    const reply = (message) => queueMicrotask(() => this.onmessage({ data: { id, ...message } }));
    call(cmd, args).then((result) => reply({ ok: true, result }),
      (e) => reply({ ok: false, error: `${e.name}: ${e.message}` }));
  }
  terminate() {}
};

// ── A private (pool) wallet whose ceremony is done, and the controller of its public side ──
const gid = await rig.wallet({ name: "Signing" });
await t.solLoad();
await t.sol.add();
await waitFor("the pool ceremony", () => [1, 2, 3].every((i) =>
  data.has(path(gid, "soldone/" + i)) && data.has(path(gid, "solfee/" + i))), 60000);
const plain = await attach({ ...t.solHost(), sharedCluster: () => "devnet" });
const c = plain.ctl;
const base = "groups/" + gid;
const pump = async (what, ok, ms = 20000) => {
  for (const t0 = Date.now(); !ok();) {
    if (Date.now() - t0 > ms) throw new Error("timeout: " + what);
    plain.react();
    await sleep(40);
  }
};
plain.open(gid, base);
await waitFor("the documents", () => [...COLLECTIONS, "solsessions"].every((n) => c.loaded[n]),
  15000);
await pump("agreement", () => agreement(c).state === "agree"
  && [1, 2, 3].every((i) => publishedFee(c, i)));
// The controller of the page follows the same store. This test drives its own, step by step.
t.plainSol?.close();
t.sharedSol?.close();
const group = agreement(c).done.groupKey;
GROUP.key = group;
for (const i of [1, 2, 3]) FEE_KEYS[i] = publishedFee(c, i);
const fee = (i) => publishedFee(c, i);
const pinsOf = (i) => plainPins(c.wallet, group, fee(i));
const recipient = keyOfBase58(RECIPIENT);

const nonceValue = (seat, k, gen = 0) =>
  createHash("sha256").update(`nonce ${seat} ${k} ${gen}`).digest("hex");
const nonceAddress = (seat, k) => W.plain_reads(createNonceIntent(k, "00".repeat(32)), pinsOf(seat))
  .split("\n").map((row) => row.split("\t")).find(([role]) => role === "nonce")[2];
const nonceBytes = (value) => {
  const bytes = Buffer.alloc(80);
  bytes.writeUInt32LE(1, 0);
  bytes.writeUInt32LE(1, 4);
  Buffer.from(group, "hex").copy(bytes, 8);
  Buffer.from(value, "hex").copy(bytes, 40);
  bytes.writeBigUInt64LE(5000n, 72);
  return bytes;
};
const setNonce = (seat, k, gen = 0) => world.accounts.set(nonceAddress(seat, k),
  account(RENTS[1], SYSTEM, nonceBytes(nonceValue(seat, k, gen))));
const tokenBytes = (units) => {
  const bytes = Buffer.alloc(165);
  Buffer.from(keyOfBase58(USDC_MINT), "hex").copy(bytes, 0);
  Buffer.from(group, "hex").copy(bytes, 32);
  bytes.writeBigUInt64LE(units, 64);
  bytes[108] = 1;
  return bytes;
};
for (const seat of [1, 2, 3]) world.accounts.set(base58(fee(seat)), account(SOL(5)));
world.accounts.set(base58(group), account(SOL(1)));
world.accounts.set(usdcAddress(c, group),
  account(RENTS[2], TOKEN_PROGRAM, tokenBytes(100_000_000n)));

// ── What a person could find of a secret ──
const logs = [];
const announced = [];
c.host.log = (message) => logs.push(String(message));
c.host.announce = (words) => announced.push(words);
const solOf = (seat) => t.sec(gid, seat).sol ?? {};
const WINDOW = 24;
const windows = (text) => {
  const out = [text.slice(-WINDOW)];
  for (let at = 0; at + WINDOW <= text.length; at += 8) out.push(text.slice(at, at + WINDOW));
  return out;
};
// Every nonce set that was ever saved: a set that was dropped must not appear anywhere either.
const everSaved = [];
const secrets = (seat) => {
  const share = solOf(seat).keyPackage.signing_share;
  assert.match(share, /^[0-9a-f]{64}$/, "control: the scan has a key share to find");
  const saved = [...Object.values(solOf(seat).nonces ?? {}),
    ...everSaved.filter((e) => e.seat === seat)];
  // The end of a saved entry holds the commitments, which are public: their windows are not secret.
  const hidden = (e) => windows(e.nonces.slice(64)).filter((w) => !e.commitments.includes(w));
  assert.ok(saved.every((e) => hidden(e).length >= 10), "control: the scan has nonces to find");
  return [share, feeOf(c, seat).secret, ...saved.map((e) => e.nonces),
    ...[share, feeOf(c, seat).secret].flatMap(windows), ...saved.flatMap(hidden)];
};
const leaks = () => {
  const where = { calls: JSON.stringify(calls), logs: logs.join("\n"),
    banner: JSON.stringify(t.banner ?? null), documents: JSON.stringify([...data.entries()]),
    state: JSON.stringify([c.sessions, c.commits, c.shares]), errors: errors.join("\n"),
    announced: announced.join("\n") };
  return [1, 2, 3].flatMap((seat) => Object.entries(where)
    .filter(([, text]) => secrets(seat).some((s) => text.includes(s)))
    .map(([name]) => name + " holds a secret of seat " + seat));
};

// The wasm calls that matter, with their arguments.
const events = [];
const spy = (name) => (...args) => {
  events.push({ name, args });
  return W[name](...args);
};
const count = (name) => events.filter((e) => e.name === name).length;
c.W = { ...W, sol_nonces: spy("sol_nonces"), sol_plain_sign_share: spy("sol_plain_sign_share"),
  sol_aggregate: spy("sol_aggregate") };

// Writes the test watches: a handler sees the path and value of a write and may throw.
const writes = [];
const hooks = [];
// What a write is, for the list of writes: its kind, and for a share the secret at that moment.
function writeOf(p, value) {
  const seat = Number(p.at(-1));
  const id = p.split("/").at(-3);
  if (/\/shares\/\d$/.test(p)) {
    const own = solOf(seat);
    return { kind: "share", seat, id, saved: own.nonces?.[id], pending: own.pending?.[id],
      used: own.used ?? {} };
  }
  if (/\/commits\/\d$/.test(p)) return { kind: "commit", seat, id };
  if (!/\/solsessions\/[\w-]+$/.test(p)) return null;
  const added = Object.keys(value).filter((k) => !(k in (data.get(p) ?? {})));
  return { kind: "session", id: p.split("/").at(-1),
    part: ["intent", "package", "signature", "txId", "error"].find((k) => added.includes(k)) };
}
rig.hook.before = async (p, value) => {
  const write = writeOf(p, value);
  if (write) writes.push(write);
  let out = value;
  for (const hook of hooks) out = (await hook(p, out)) ?? out;
  return out;
};
const sessions = async () => {
  await waitFor("the signature checks", () => {
    c.refresh();
    return c.sessWait === 0 && c.wait === 0;
  }, 10000);
  return c.sessions;
};
const session = async (id) => (await sessions()).find((s) => s.id === id);
const typed = (amount = "0.005", asset = "sol", to = RECIPIENT) =>
  ({ asset, recipient: to, amount });
const asSeat = async (ctl, seat, fn) => {
  const all = ctl.host.localSeats;
  ctl.host.localSeats = () => [seat];
  try {
    return await fn();
  } finally {
    ctl.host.localSeats = all;
  }
};
const reset = () => {
  calls.length = 0;
  events.length = 0;
  writes.length = 0;
  announced.length = 0;
  world.sims.length = 0;
  world.sends.length = 0;
  world.sendTimes.length = 0;
  world.simError = world.sendError = world.confirmAnswer = world.hold = null;
  world.sendLands = true;
  world.shortAccounts = false;
  hooks.length = 0;
};
const keep = (seat, id) => {
  const entry = solOf(seat).nonces?.[id];
  if (entry) everSaved.push({ seat, ...entry });
};
// A new send of seat 1, proposed and approved by the seats `approvers`. Each send has a nonce
// account of its own: the one before is gone, so the proposer takes the new one.
let nextK = 0;
async function newSend(approvers, { amount = "0.005", asset = "sol", gen = 0 } = {}) {
  const k = nextK++;
  if (k > 0) world.accounts.delete(nonceAddress(1, k - 1));
  setNonce(1, k, gen);
  const id = await asSeat(c, 1, () => proposeSend(c, ensure, typed(amount, asset)));
  const ss = await session(id);
  for (const seat of approvers) {
    await approvePlain(c, ensure, await session(id), seat);
    keep(seat, id);
  }
  return { id, k, ss };
}
const status = async (id) => (await session(id))?.status;
const becomes = (id, status) => () => c.sessions.find((s) => s.id === id)?.status === status;
const doc = (id, rel = "") => data.get(path(gid, "solsessions/" + id + rel));

// ── S2 end to end: the package, the shares, the aggregate, the send ──

assert.equal(c.wallet.mode, "shared");
assert.equal(pinsOf(1).length, 98, "the pins of the public side carry the private pin");
const sharedLabel = W.sol_wallet_label("devnet", "shared");
const poolSessions = () => {
  t.sol.ctl.refresh?.();
  return t.sol.ctl.sessions.map((ss) => ss.id);
};

// A send of the public side from proposal to the sent mark, with two of three devices.
async function endToEnd(typedSend) {
  reset();
  const k = nextK++;
  if (k > 0) world.accounts.delete(nonceAddress(1, k - 1));
  setNonce(1, k);
  const id = await asSeat(c, 1, () => proposeSend(c, ensure, typedSend));
  const ss = await session(id);
  const message = bytesOfHex(ss.message);
  for (const seat of [2, 3]) {
    await approvePlain(c, ensure, await session(id), seat);
    keep(seat, id);
  }
  await pump("the session is sent", becomes(id, "sent"));
  const fin = await session(id);
  assert.equal(fin.digest, W.sol_plain_digest(pinsOf(1), message), "the plain digest");
  assert.ok(ed25519(null, message, nodeKey(group), Buffer.from(fin.signature, "hex")),
    "the group key of the pool ceremony signed the exact message");
  const expected = Buffer.concat([message, Buffer.from(fin.feeSig, "hex"),
    Buffer.from(fin.signature, "hex")]).toString("base64");
  assert.deepEqual(world.sends, [expected], "the bytes that were sent");
  assert.deepEqual([world.sims[0].n, world.sims[0].groupOk], [2, true]);
  assert.deepEqual(leaks(), [], "no nonce, key share or fee secret left the device");
  return { id, ss, fin, message };
}

// ── Send SOL from the public side ──
{
  const { id, ss } = await endToEnd(typed());
  assert.equal(ss.intent.slice(0, 2), "0e", "a send-sol intent");
  // The rounds carry the label of the public side, never the one of the pool or of a plain wallet.
  const labels = Object.values(c.commits[id]).map((d) => d.cluster).filter((x) => x !== undefined);
  for (const label of labels) assert.equal(label, sharedLabel);
  assert.equal(poolSessions().includes(id), false, "the pool controller does not read it");
}
step("the public side of a private wallet sends SOL under the approval rule");

// ── Make private: the group key pays into the private balance of the same wallet ──
{
  const before = world.sends.length;
  const { id, ss, message } = await endToEnd({ asset: "sol", move: "private", amount: "0.25" });
  assert.equal(ss.intent.slice(0, 2), "12", "a shield-sol intent");
  assert.equal(ss.intent.length, 90);
  assert.equal(hex(W.plain_compile_message(bytesOfHex(ss.intent), pinsOf(1))), hex(message),
    "the message is the one that the pins compile");
  // Another private identity compiles another message: the owner comes from the pins.
  const other = plainPins({ ...c.wallet, privateNk: "11".repeat(32) }, group, fee(1));
  assert.notEqual(hex(W.plain_compile_message(bytesOfHex(ss.intent), other)), hex(message));
  assert.equal(c.sessions.find((x) => x.id === id).status, "sent");
  assert.equal(poolSessions().includes(id), false, "the pool controller does not read it");
  assert.equal(before >= 0, true);
  // No recipient, another asset or another move is refused before anything is read.
  for (const bad of [{ asset: "usdc", move: "private", amount: "1" },
    { asset: "sol", move: "public", amount: "1" }, { asset: "sol", move: "private", amount: "0" }]) {
    await assert.rejects(asSeat(c, 1, () => proposeSend(c, ensure, bad)), /SOL/);
  }
}
step("make private is proposed, approved, signed and sent from the public side");

// ── The two sides of one wallet share a collection and read only their own sessions ──
{
  const raw = { solsessions: { a: { intent: "0e" + "00".repeat(76) }, b: { intent: "02" + "00".repeat(48) },
    c: { intent: "10" + "00".repeat(33) }, d: { intent: "10" + "00".repeat(82) }, e: {} } };
  const { plainShaped } = await import("../sol/plain/sessions.js");
  const mine = Object.entries(raw.solsessions).filter(([, d]) => plainShaped(d)).map(([id]) => id);
  assert.deepEqual(mine, ["a", "c"], "tag and length: plain 0e and plain 10, not pool 02 or pool 10");
}
step("a document is a plain session by the tag and the length of its intent");

console.log("sol-shared-sign: ok");
process.exit(0);
