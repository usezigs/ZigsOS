// Phase 5 step 3: Public ZEC send coordination (app-p2sh-send.js) and Make public ZEC locking.
// Run: node web/test/public-zcash-send.mjs
import assert from "node:assert/strict";
import { loadRig } from "./sol-rig.mjs";

const rig = await loadRig();
const { t, Z } = rig;
const { NETWORKS } = await import("../app-chain.js");
const { groupTaddress, readTaddressBalance } = await import("../app-taddress.js");
const {
  approveP2shSend, openP2shSend, pendingP2shSendCard, proposeP2shSend, sendP2shSend,
} = await import("../app-p2sh-send.js");
const { endSend, openMakePublicZec } = await import("../app-send.js");
const { ui } = await import("../app-state.js");
const { slowCall } = await import("../util.js");

const PCZT = "cGN6dF9wdWJsaWNfc2VuZF8x";
const DIGEST = "dg_p2sh_send_01";
const TXID = "a".repeat(64);
const RECIPIENT = "tm9iMLAuYSiJ61P2aB3y1a1b2c3d4e5f6g7";
const KEY1 = "02" + "1".repeat(64);
const KEY2 = "03" + "2".repeat(64);

// Create a real 2-of-3 v3 wallet and wait for its P2SH group address.
const gid = await rig.wallet({ name: "PublicZec" });
await rig.waitFor("group P2SH address", () => groupTaddress().address);
const { address, keys } = groupTaddress();
assert.match(address, /^t2/, "testnet P2SH address");

// 1. Make public ZEC locks recipient to group P2SH address and resets cleanly on endSend().
openMakePublicZec(address);
assert.equal(ui.zecMakePublic, address);
assert.equal(ui.pay.length, 1);
assert.equal(ui.pay[0].to, address);
assert.equal(ui.pay[0].locked, true);
assert.equal(ui.sendZecSide, "private");
endSend();
assert.equal(ui.zecMakePublic, null);
assert.equal(ui.sendZecSide, "private");

// 2. Wire mock engine + chain wallet for public ZEC send.
const calls = [];
let signCount = 0;
const listed = [{ txid: "b".repeat(64), index: 0, value: 500_000 }];
t.setZ({
  ...Z,
  latestHeight: async () => 105,
  transparentUtxos: async () => JSON.stringify({ total: 500_000, utxos: listed, more: false }),
  p2shSendCheck: (p, _g, fvk, net) => {
    if (p !== PCZT) throw new Error("unexpected pczt");
    assert.ok(typeof fvk === "string" && fvk.length > 0, "p2shSendCheck receives wallet FVK");
    assert.equal(net, "testnet");
    return JSON.stringify({
      inputs: 1, total: 500_000, to: RECIPIENT, amount: 200_000, change: 290_000, fee: 10_000,
      shielded: false, txid: TXID, digest: DIGEST, expiry_height: 200,
    });
  },
  p2shSendSign: (_p, _g, fvk, net, tip) => {
    assert.ok(typeof fvk === "string" && fvk.length > 0, "p2shSendSign receives wallet FVK");
    assert.equal(net, "testnet");
    assert.equal(tip, 105);
    signCount++;
    return JSON.stringify({
      digest: DIGEST, key: signCount === 1 ? KEY1 : KEY2, signatures: ["304401"],
    });
  },
  p2shSendFinish: (p, sets, tt) => {
    calls.push(["finish", p, JSON.parse(sets).map((s) => s.key), tt]);
    return JSON.stringify({ tx_hex: "04000080", txid: TXID, size: 4, version: "V6" });
  },
  ChainWallet: class {
    async broadcast(hex) { calls.push(["broadcast", hex]); return JSON.stringify({}); }
    free() {}
  },
});

const cw = {
  createP2shSend: async (_utxos, _g, to, amount, memo) => {
    calls.push(["create", to, amount, memo]);
    return JSON.stringify({ pczt: PCZT, amount: 200_000, change: 290_000, fee: 10_000, inputs: 1 });
  },
};
t.setChain({
  gid, cw, url: "http://127.0.0.1:9067", net: NETWORKS.testnet, birthday: 1, ms: 0, error: null,
  bal: { height: 100, tip: 100, spendable: 500_000, pending: 0 }, received: [], sent: new Set(),
  syncing: false,
});

// 3. slowCall invokes real WASM p2shSendFinish (and rejects invalid PCZT cleanly).
assert.throws(() => slowCall(Z, "p2shSendFinish", [PCZT, "[]", 2]), /pczt parse/);
calls.length = 0;

// 4. Propose -> Approvals card -> 2 approvals -> Finish + broadcast + sent.
const reread = () => readTaddressBalance(address);
await reread();
assert.equal(openP2shSend(keys), null);
assert.equal(pendingP2shSendCard(keys), null);

await proposeP2shSend(keys, reread, { to: RECIPIENT, amountZat: 200_000, memo: "" });
assert.deepEqual(calls.splice(0), [["create", RECIPIENT, 200_000, ""]]);
assert.equal(rig.data.get(`groups/${gid}/p2sh_send/proposal`).pczt, PCZT);
assert.equal(rig.data.get(`groups/${gid}/sweep/proposal`), undefined,
  "separate collection from sweep");

await rig.waitFor("open public ZEC send", () => openP2shSend(keys)?.ck?.digest === DIGEST);
assert.ok(pendingP2shSendCard(keys), "open proposal renders in Approvals");

await approveP2shSend(1, keys, DIGEST);
await approveP2shSend(2, keys, DIGEST);
await rig.waitFor("2 approvals", () => openP2shSend(keys)?.count === 2);

await assert.rejects(() => approveP2shSend(1, keys, "wrong"), /changed or expired/);
await assert.rejects(() => sendP2shSend(keys, "wrong"), /changed or expired/);

await sendP2shSend(keys, DIGEST);
assert.equal(rig.data.get(`groups/${gid}/p2sh_send/sent`).txid, TXID);
await rig.waitFor("sent state", () => openP2shSend(keys)?.sent === true);
assert.equal(pendingP2shSendCard(keys), null, "sent proposal leaves Approvals");
assert.equal(calls.some((c) => c[0] === "finish"), true);
assert.equal(calls.some((c) => c[0] === "broadcast" && c[1] === "04000080"), true);

console.log("public-zcash-send ok");
process.exit(0);
