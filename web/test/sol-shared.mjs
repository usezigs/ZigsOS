// The public side of a private wallet (docs/shared-public-solana.md, web/sol/plain/control.js)
// against the real page modules and the real wasm (see sol-rig.mjs). A second controller follows
// the wallet whose pool ceremony is done. It shows: the wallet of the controller is the shared
// one, with the label and the program of the pool and its own label for signing rounds; the
// setup reads as ready from the documents of the pool ceremony; the controller writes no
// ceremony document and refuses to start a ceremony; its pins carry the shared mode byte; and a
// host without a shared cluster for the wallet opens nothing.
// Run: node web/test/sol-shared.mjs   (Node 26)
import assert from "node:assert/strict";
import { agreement } from "../sol/ceremony.js";
import { base58 } from "../sol/docs.js";
import { attach } from "../sol/plain/control.js";
import { plainPins } from "../sol/plain/intent.js";
import { labelOf, sharedWalletOf, signLabelOf, walletOf } from "../sol/wallet.js";
import { loadRig, sleep } from "./sol-rig.mjs";

const rig = await loadRig();
const { t, W, data, waitFor } = rig;
const step = (name) => console.log("ok  " + name);
const path = (gid, rel) => `groups/${gid}/${rel}`;
const haveDones = (gid) => [1, 2, 3].every((i) => data.has(path(gid, "soldone/" + i)));
const ceremonyDocs = (gid) => [...data.keys()].filter((k) => k.startsWith(path(gid, "sol"))).sort();

// ── The shared wallet row ──
{
  const pool = JSON.parse(W.sol_pool_wallet("devnet"));
  const shared = sharedWalletOf(W, "devnet");
  assert.equal(shared.mode, "shared");
  assert.equal(shared.label, pool.label, "the documents keep the label of the pool");
  assert.equal(shared.program, pool.program, "and its program");
  assert.notEqual(shared.signs, pool.label, "signing rounds have another label");
  assert.notEqual(shared.signs, W.sol_wallet_label("mainnet", "plain"));
  assert.notEqual(sharedWalletOf(W, "mainnet").signs, shared.signs, "one per cluster");
  assert.equal(sharedWalletOf(W, "testnet"), null, "an unknown cluster has no row");
  assert.equal(sharedWalletOf(W, null), null);
  assert.equal(signLabelOf({ wallet: shared }), shared.signs);
  const plain = walletOf(W, "mainnet");
  assert.equal(signLabelOf({ wallet: plain }), labelOf({ wallet: plain }), "a plain wallet: one label");
  const key = "ab".repeat(32), payer = "cd".repeat(32);
  assert.throws(() => plainPins(shared, key, payer), /private identity/,
    "no pins of the public side before the private identity is known");
  const pins = plainPins({ ...shared, privateNk: "ef".repeat(32) }, key, payer);
  assert.equal(pins[1], 3, "the pins of the public side: mode byte 3");
  assert.equal(pins.length, 98, "with the private pin after the payer");
  assert.equal(Buffer.from(pins.slice(66)).toString("hex"), "ef".repeat(32));
  assert.equal(plainPins(plain, key, payer).length, 66, "a plain wallet: 66 bytes as before");
  assert.equal(plainPins(plain, key, payer)[1], 1, "the pins of a plain wallet: mode byte 1");
}
step("the shared wallet keeps the pool label for documents and signs under its own");

// ── A controller of the public side beside the pool controller ──
const gid = await rig.wallet({ name: "Private" });
await t.solLoad();
await t.sol.add();
await waitFor("the pool ceremony", () => haveDones(gid), 60000);
await waitFor("the fee addresses of the pool controller",
  () => [1, 2, 3].every((i) => data.has(path(gid, "solfee/" + i))), 60000);
const before = ceremonyDocs(gid);
const cluster = { of: (g) => (g === gid ? "devnet" : null) };
const shared = await attach({ ...t.solHost(), sharedCluster: (g) => cluster.of(g) });
shared.open(gid, "groups/" + gid);
const c = shared.ctl;
assert.equal(c.gid, gid, "it follows the private wallet");
assert.equal(c.wallet.mode, "shared");
assert.equal(c.host.mode, "pool", "the ceremony checks read the pool documents");
for (let i = 0; i < 40 && shared.setup()?.status !== "ready"; i++) {
  shared.react();
  await sleep(250);
}
assert.equal(shared.setup().status, "ready", "the setup is the one of the pool ceremony");
assert.equal(agreement(c).done.groupKey, agreement(t.sol.ctl).done.groupKey,
  "the public address is the group key of the pool ceremony");
assert.equal(shared.address(), base58(agreement(t.sol.ctl).done.groupKey),
  "address() returns the canonical base58 group key for Receive");
assert.equal(c.wallet.privateNk, agreement(t.sol.ctl).done.pdaNullifierPk,
  "its private pin is the PDA identity that the pool ceremony agreed on");
assert.match(c.wallet.privateNk, /^[0-9a-f]{64}$/);
await assert.rejects(async () => shared.add(), /no setup of its own/, "it starts no ceremony");
for (let i = 0; i < 8; i++) {
  shared.react();
  await sleep(250);
}
assert.deepEqual(ceremonyDocs(gid), before, "it wrote no ceremony document");
assert.equal(t.sol.ctl.gid, gid, "the pool controller still follows the wallet");
step("the public side reads the pool ceremony and writes none of its own");

// ── No shared cluster: nothing opens ──
cluster.of = () => null;
shared.open(gid, "groups/" + gid);
assert.equal(shared.ctl.gid, null, "a wallet without a public side is not opened");
step("a wallet without a shared cluster is not opened");

console.log("sol-shared: ok");
process.exit(0);
