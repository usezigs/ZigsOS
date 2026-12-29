// S4 isolated tests for cluster-bound Zigs approvals and shielded pool ProgramData pinning.
// Covers changed approvals slot, changed pool slot, pointer swap, wrong network, stale/conflicting
// RPC context slots, corrupt/missing accounts, and a deployment change between review & send.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CLUSTERS } from "../sol/clusters.js";
import {
  APPROVALS_CHANGED,
  LOADER,
  PIN_UNAVAILABLE,
  POOL_DATA,
  POOL_PIN_CHANGED,
  WRONG_CLUSTER,
  encodeBase58,
  pinnedApprovals,
  verifyApprovalsPin,
  verifyProgramPins,
} from "../sol/program-pin.js";

const step = (name) => console.log("ok  " + name);
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const toBase64 = (bytes) => Buffer.from(bytes).toString("base64");

function decodeBase58(text) {
  let n = 0n;
  for (const ch of text) {
    const d = ALPHABET.indexOf(ch);
    assert.ok(d >= 0, "valid base58 char");
    n = n * 58n + BigInt(d);
  }
  const out = [];
  while (n > 0n) {
    out.push(Number(n & 0xffn));
    n >>= 8n;
  }
  let zeros = 0;
  while (zeros < text.length && text[zeros] === "1") zeros += 1;
  while (zeros--) out.push(0);
  out.reverse();
  assert.equal(out.length, 32);
  return Uint8Array.from(out);
}

function programBytes(programDataAddress, tag = 2) {
  const bytes = new Uint8Array(36);
  new DataView(bytes.buffer).setUint32(0, tag, true);
  bytes.set(decodeBase58(programDataAddress), 4);
  return bytes;
}

function programDataBytes(slot, tag = 3) {
  const bytes = new Uint8Array(12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, tag, true);
  view.setBigUint64(4, BigInt(slot), true);
  return bytes;
}

function makeRpc(state) {
  return {
    getGenesisHash: () => ({ send: async () => state.genesis }),
    getAccountInfo: (address) => ({
      send: async () => {
        if (state.rpcDown) throw new Error("RPC timeout");
        const entry = state.accounts.get(address);
        if (!entry) return { context: { slot: state.contextSlot }, value: null };
        return typeof entry === "function" ? entry() : entry;
      },
    }),
  };
}

function validState(cluster, poolSlot = "484623741") {
  const pin = CLUSTERS[cluster];
  const accounts = new Map([
    [pin.program, {
      context: { slot: 500000000n },
      value: { owner: LOADER, executable: true, data: [toBase64(programBytes(pin.programData)),
        "base64"] },
    }],
    [pin.programData, {
      context: { slot: 500000001n },
      value: { owner: LOADER, executable: false, data: [toBase64(programDataBytes(
        pin.approvalsSlot)), "base64"] },
    }],
    [POOL_DATA, {
      context: { slot: 500000002n },
      value: { owner: LOADER, executable: false, data: [toBase64(programDataBytes(poolSlot)),
        "base64"] },
    }],
  ]);
  return { genesis: pin.genesis, contextSlot: 500000000n, rpcDown: false, accounts };
}

// 1. Base58 roundtrip and POOL_DATA parity with localprover.js
{
  const lp = readFileSync(new URL("../sol/localprover.js", import.meta.url), "utf8");
  assert.ok(lp.includes(`POOL_DATA = "${POOL_DATA}"`), "POOL_DATA matches localprover.js");
  for (const c of ["devnet", "mainnet"]) {
    assert.equal(encodeBase58(decodeBase58(CLUSTERS[c].programData)), CLUSTERS[c].programData);
  }
  for (const bad of ["evil", "__proto__", "toString", "", null, 42]) {
    assert.equal(pinnedApprovals(bad), undefined, String(bad));
  }
  step("cluster pins, base58 roundtrip, and POOL_DATA parity hold");
}

// 2. Both clusters pass when live accounts match pins
for (const [cluster, poolSlot] of [["mainnet", "484623741"], ["devnet", "535904913"]]) {
  const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const prover = source("../sol/localprover.js");
  assert.ok(prover.includes(`"${CLUSTERS[cluster].host}": "${poolSlot}"`));
  const android = source("../../android/app/src/main/java/app/zigs/android/PublicSolanaRpc.kt");
  const slots = android.replaceAll("_", "").match(/val pinnedSlot = if .*? (\d+)L else (\d+)L/);
  assert.equal(slots[cluster === "mainnet" ? 1 : 2], poolSlot);
  if (cluster === "mainnet") assert.ok(source("../private-wallet-wire.js").includes(`!== ${poolSlot}n`));
  const rpc = makeRpc(validState(cluster, poolSlot));
  const res = await verifyApprovalsPin(rpc, cluster);
  assert.equal(res.ok, true);
  assert.equal(res.slot, CLUSTERS[cluster].approvalsSlot);
  assert.equal(res.text, null);
  const both = await verifyProgramPins(rpc, cluster, poolSlot);
  assert.equal(both.poolSlot, poolSlot);
  const oldSlot = cluster === "mainnet" ? "467127839" : "520179383";
  await assert.rejects(() => verifyProgramPins(makeRpc(validState(cluster, oldSlot)), cluster, poolSlot),
    (err) => err.message === POOL_PIN_CHANGED);
}
step("matching mainnet and devnet pins pass verification");

// 3. Changed Zigs approvals deploy slot fails closed
{
  const s = validState("mainnet");
  s.accounts.set(CLUSTERS.mainnet.programData, {
    context: { slot: 500000005n },
    value: { owner: LOADER, executable: false,
      data: [toBase64(programDataBytes("499999999")), "base64"] },
  });
  const rpc = makeRpc(s);
  const res = await verifyApprovalsPin(rpc, "mainnet");
  assert.equal(res.ok, false);
  assert.equal(res.slot, "499999999");
  assert.equal(res.text, APPROVALS_CHANGED);
  await assert.rejects(() => verifyProgramPins(rpc, "mainnet", "484623741"),
    (err) => err.message === APPROVALS_CHANGED);
  step("changed Zigs approvals deployment slot fails closed");
}

// 4. Changed Program -> ProgramData pointer fails closed
{
  const s = validState("mainnet");
  s.accounts.set(CLUSTERS.mainnet.program, {
    context: { slot: 500000005n },
    value: { owner: LOADER, executable: true,
      data: [toBase64(programBytes(CLUSTERS.devnet.programData)), "base64"] },
  });
  const res = await verifyApprovalsPin(makeRpc(s), "mainnet");
  assert.equal(res.ok, false);
  assert.equal(res.text, APPROVALS_CHANGED);
  step("swapped ProgramData pointer fails closed");
}

// 5. Changed ring1G pool deploy slot fails closed
{
  const s = validState("mainnet", "484623741");
  s.accounts.set(POOL_DATA, {
    context: { slot: 500000005n },
    value: { owner: LOADER, executable: false,
      data: [toBase64(programDataBytes("531722052")), "base64"] },
  });
  await assert.rejects(() => verifyProgramPins(makeRpc(s), "mainnet", "484623741"),
    (err) => err.message === POOL_PIN_CHANGED);
  step("changed shielded pool deployment slot fails closed");
}

// 6. Wrong network (devnet genesis returned for mainnet wallet) fails closed
{
  const s = validState("mainnet");
  s.genesis = CLUSTERS.devnet.genesis;
  await assert.rejects(() => verifyProgramPins(makeRpc(s), "mainnet", "484623741"),
    (err) => err.message === WRONG_CLUSTER);
  step("wrong cluster genesis fails closed");
}

// 7. Stale or conflicting RPC context slot fails closed
{
  const s = validState("mainnet");
  s.accounts.set(CLUSTERS.mainnet.programData, {
    context: { slot: 499999999n }, // older than program context slot 500000000n
    value: { owner: LOADER, executable: false,
      data: [toBase64(programDataBytes(CLUSTERS.mainnet.approvalsSlot)), "base64"] },
  });
  await assert.rejects(() => verifyProgramPins(makeRpc(s), "mainnet", "484623741"),
    (err) => err.message === PIN_UNAVAILABLE);
  step("stale or conflicting RPC context slot fails closed");
}

// 8. Missing, non-executable, wrong-owner, or unreachable RPC fails closed
{
  const down = validState("mainnet");
  down.rpcDown = true;
  await assert.rejects(() => verifyProgramPins(makeRpc(down), "mainnet", "484623741"));

  const notExec = validState("mainnet");
  notExec.accounts.get(CLUSTERS.mainnet.program).value.executable = false;
  await assert.rejects(() => verifyProgramPins(makeRpc(notExec), "mainnet", "484623741"),
    (err) => err.message === PIN_UNAVAILABLE);

  const badOwner = validState("mainnet");
  badOwner.accounts.get(CLUSTERS.mainnet.programData).value.owner =
    "11111111111111111111111111111111";
  await assert.rejects(() => verifyProgramPins(makeRpc(badOwner), "mainnet", "484623741"),
    (err) => err.message === PIN_UNAVAILABLE);

  const badTag = validState("mainnet");
  badTag.accounts.get(CLUSTERS.mainnet.programData).value.data =
    [toBase64(programDataBytes(CLUSTERS.mainnet.approvalsSlot, 9)), "base64"];
  await assert.rejects(() => verifyProgramPins(makeRpc(badTag), "mainnet", "484623741"),
    (err) => err.message === PIN_UNAVAILABLE);
  step("missing, non-executable, wrong-owner, and malformed loader accounts fail closed");
}

// 9. Deployment change between review and submission stops submission
{
  const s = validState("mainnet", "484623741");
  const rpc = makeRpc(s);
  let submitted = 0;
  // Review / prepare succeeds against pinned deployment
  await verifyProgramPins(rpc, "mainnet", "484623741");
  // On-chain upgrade lands before submission
  s.accounts.set(CLUSTERS.mainnet.programData, {
    context: { slot: 500000100n },
    value: { owner: LOADER, executable: false,
      data: [toBase64(programDataBytes("500000099")), "base64"] },
  });
  await assert.rejects(async () => {
    await verifyProgramPins(rpc, "mainnet", "484623741");
    submitted += 1;
  }, (err) => err.message === APPROVALS_CHANGED);
  assert.equal(submitted, 0, "no submission occurs after mid-flow upgrade");
  step("deployment change between review and submission stops submission");
}

console.log("sol-program-pin: ok");
