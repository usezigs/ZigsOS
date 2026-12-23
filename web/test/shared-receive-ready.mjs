import assert from "node:assert/strict";
import { receiveBlock, verifyReceiveRent } from "../sol/plain/shared-receive-ready.js";
import { readBalances } from "../sol/plain/reads.js";
import { DEVNET_USDC_MINT } from "../solana-asset-mints.js";

const identity = { groupKey: "ab".repeat(32), cluster: "devnet", seat: 1, feeKey: "cd".repeat(32) };
const ready = {
  receive: { ...identity, started: 100, rentVerified: true }, at: 200, next: 30100,
  sol: 0n, usdc: 0n, fees: { 1: 1_094_075n }, nonces: { seat: 1 },
};
const check = (asset, change = {}, who = {}, free = 1, now = 300) =>
  receiveBlock(asset, { ...ready, ...change }, { ...identity, ...who }, free, now);
for (const asset of ["sol", "usdc"]) {
  assert.equal(check(asset), null);
  for (const change of [
    { receive: null }, { error: "offline" }, { sol: null }, { at: null },
    { at: 301 }, { next: 0 }, { fees: {} }, { fees: { 1: 0n } },
    { nonces: null }, { nonces: { seat: 2 } },
  ]) assert.ok(check(asset, change));
  for (const who of [{ cluster: "mainnet" }, { seat: 2 }, { groupKey: "other" }, { feeKey: "other" }]) {
    assert.ok(check(asset, {}, who));
  }
  assert.ok(check(asset, { next: 40000 }, {}, 1, 30100));
  assert.ok(check(asset, {}, {}, 0));
  assert.ok(check(asset, {}, {}, null));
}
assert.ok(check("other"));
const rents = { 0: "329600", 80: "535600", 165: "754475" };
const mockRent = values => ({ call: async (method, { space }) => {
  assert.equal(method, "rent");
  return { lamports: values[space] };
} });
assert.equal(await verifyReceiveRent(mockRent(rents)), true);
for (const space of Object.keys(rents)) {
  assert.equal(await verifyReceiveRent(mockRent({ ...rents, [space]: "1" })), false);
}
assert.equal(await verifyReceiveRent({ call: async () => { throw new Error("offline"); } }), false);
for (const rentVerified of [false, undefined]) {
  assert.ok(check("sol", { receive: { ...ready.receive, rentVerified } }));
  assert.ok(check("usdc", { receive: { ...ready.receive, rentVerified } }));
}
assert.ok(check("sol", { fees: { 1: 339_599n } }));
assert.equal(check("sol", { fees: { 1: 339_600n } }), null);
assert.ok(check("usdc", { fees: { 1: 1_094_074n } }));
for (const change of [{ usdc: null }, { usdcError: "invalid" }, { usdc: -1n }]) {
  assert.ok(check("usdc", change));
  assert.equal(check("sol", change), null);
}

// A valid token layout alone cannot prove either the mint or its authority.
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const mint = [...DEVNET_USDC_MINT].reduce((n, ch) => n * 58n + BigInt(alphabet.indexOf(ch)), 0n);
const data = Buffer.alloc(165);
data.write(mint.toString(16).padStart(64, "0"), 0, "hex");
data.write(identity.groupKey, 32, "hex");
data[108] = 1;
const read = () => readBalances({
  W: { plain_reads: () => "source\t0\ttest" }, host: { seatIds: () => [] },
  wallet: { mode: "shared", cluster: "devnet", privateNk: "ef".repeat(32) },
}, {
  call: async kind => kind === "balance" ? { lamports: "0" } : { accounts: [{
    owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", data: data.toString("base64"),
  }] },
}, identity.groupKey);
assert.equal((await read()).usdc, 0n);
for (const i of [0, 32, 108]) {
  data[i] ^= 1;
  assert.ok((await read()).usdcError);
  data[i] ^= 1;
}
console.log("shared-receive-ready: ok");
