// Regression at the production submission boundary. No network, valid spend, or signing key.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as Z from "../web/pkg/zigs_engine.js";

Z.initSync({ module: readFileSync(new URL("../web/pkg/zigs_engine_bg.wasm", import.meta.url)) });
const { ufvk } = JSON.parse(Z.accountNew("testnet"));
const file = new URL("../web/app-payments.js", import.meta.url);
const source = readFileSync(file, "utf8");
const start = source.indexOf("export const approvedTxid =");
const end = source.indexOf("// Tries each server in turn,", start);
assert.ok(start > 0 && end > start);
const code = source.slice(start, end).replaceAll("export ", "");
// Empty NU5 transaction encoding. Its ZIP-244 digest can be calculated independently
// from the header and the empty transparent, Sapling and Orchard component digests.
const bytes = "050000800a27a726b4d0d6c200000000000000000000000000";
const approved = "8e6b6d721fc653ef162daa85b32bff85144b9245add517cf710d5155cf5876df";
async function submit(hex, returnedId = approved, attempt) {
  const sends = [], updates = [], notices = [];
  const context = { Z: attempt ? { ...Z, fetchTransaction: async (_, hash) => {
      assert.equal(hash, approved.match(/../g).reverse().join(""));
      if (attempt.missing) throw Error("unknown");
      return Buffer.from(bytes, "hex").toString("base64");
    } } : Z, btoa,
    zigsTorWallet: attempt && { claimBroadcast: async () => {
      const fresh = !attempt.claimed; attempt.claimed = true; return fresh;
    } }, gkeys: {}, NETWORKS: { testnet: "testnet" }, state: { gid: "test-wallet", wallet: { ufvk, birthday: 1 } },
    curNet: () => "testnet", preferredServers: () => ["https://unused.invalid"],
    release: (wallet) => wallet.free(), isStr: (v) => typeof v === "string",
    markOf: () => ({ approved: true }), afterOf: () => "test-proposal",
    txidOf: () => approved, swapSendRefusal: () => null, sessionPath: () => "test-path",
    sdb: { doc: () => ({ update: (patch) => updates.push(patch) }) },
    sigPart: async () => ({}), broadcastAnywhere: async (raw) => {
      sends.push(raw);
      if (attempt?.dropReply) throw Error("Response lost");
      return { txid: returnedId };
    },
    curChain: () => null, log: () => {}, showBanner: (kind) => notices.push(kind),
    fixture: { id: "test-session", final: { txid: approved, tx_hex: hex } } };
  await vm.runInNewContext(code + "\nbroadcastTx(fixture)", context);
  return { sends, updates, notices };
}
const accepted = await submit(bytes);
assert.deepEqual(accepted.sends, [bytes], accepted.updates[0]?.broadcastError);
assert.equal(accepted.updates[0].broadcastTxid, approved);
assert.deepEqual(accepted.notices, ["ok"]);
for (const invalid of ["invalid hex", bytes.slice(0, -2), bytes + "00",
  bytes.slice(0, 24) + "01" + bytes.slice(26)]) {
  const rejected = await submit(invalid);
  assert.deepEqual(rejected.sends, []);
  assert.ok(rejected.updates[0].broadcastError);
  assert.deepEqual(rejected.notices, []);
}
const uncertain = await submit(bytes, "0".repeat(64));
assert.equal(uncertain.sends.length, 1);
assert.match(uncertain.updates[0].broadcastError, /unexpected transaction ID/);
assert.equal(uncertain.updates[0].broadcastTxid, undefined);
assert.deepEqual(uncertain.notices, []);
console.log("PASS: engine verifies the exact serialized transaction and submission requires the same node ID.");

const attempt = { dropReply: true };
const lost = await submit(bytes, approved, attempt);
assert.equal(lost.sends.length, 1);
assert.ok(lost.updates[0].broadcastError);
const pending = await submit(bytes, approved, { ...attempt, missing: true });
assert.equal(pending.sends.length, 0);
assert.match(pending.updates[0].broadcastError, /still unconfirmed/);
const recovered = await submit(bytes, approved, attempt);
assert.equal(recovered.sends.length, 0);
assert.equal(recovered.updates[0].broadcastTxid, approved);
console.log("PASS: a lost Tor submission reply reconciles the original ID without resending");
