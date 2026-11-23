// Real page/engine setup for 1-of-1, 1-of-2 and 1-of-7, then one-share Solana signing.
// The accepted create-nonce template is compiled and signed entirely offline;
// no Worker, RPC, simulation, transaction submission or funded asset is used.
// Run with Node.js 26: node web/test/sol-one-signer.mjs
import assert from "node:assert/strict";
import { createPublicKey, randomBytes, verify } from "node:crypto";
import { loadRig, sleep } from "./sol-rig.mjs";
import { agreement } from "../sol/ceremony.js";
import { feeOf, publishedFee } from "../sol/fee.js";
import { backupText, backupWords, restoreSolana } from "../sol/backup.js";
import { validSolBackup } from "../device-backup.js";

const rig = await loadRig();
const { t, W, data, waitFor } = rig;
const J = JSON.parse, S = JSON.stringify;
const fromHex = (text) => Uint8Array.from(Buffer.from(text, "hex"));
const bytes = (...parts) => Uint8Array.from(Buffer.concat(parts.map((part) => Buffer.from(part))));
const DEVNET_GENESIS = "ce59db5080fc2c6d3bcf7ca90712d3c2e5e6c28f27f0dfbb9953bdb0894c03ab";
const CLUSTER = "devnet";
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const signers = (n) => Array.from({ length: n }, (_, at) => at + 1);

async function makeWallet(n) {
  if (n === 1) return rig.wallet({ name: "One-device signing test", n, k: 1 });
  await t.createGroup("Either-device signing test", n, 1, null, "testnet");
  const gid = t.state.gid;
  await waitFor("first device joined", () => !!t.state.seats[1]);
  await sleep(150);
  assert.equal(t.state.wallet, null, "threshold one does not skip the second setup participant");
  assert.equal(t.sec(gid, 1).keyPackage, undefined);
  for (const seat of signers(n).slice(1)) await t.takeSeat(seat, 3);
  await waitFor("both setup devices verified", () => Object.keys(t.state.verify).length === n && !!t.state.wallet);
  return gid;
}

function signedByOne(c, seat) {
  const part = t.sec(c.gid, seat).sol;
  const roles = J(W.sol_roles(part.solSeed, part.groupKey));
  const pda = J(W.sol_pda_roles(CLUSTER, part.solSeed, part.groupKey));
  const fee = feeOf(c, seat);
  // Pins retain the group identity while the selected device alone pays.
  const pins = fromHex("01" + part.groupKey + roles.nullifier_pk + roles.viewing_pk
    + fee.key + pda.nullifier_pk + DEVNET_GENESIS);
  const intent = bytes([0], randomBytes(32));
  const message = W.compile_message(intent, pins, new Uint8Array(0));
  const snapshot = bytes(fromHex(roles.nullifier_secret), fromHex(roles.viewing_sk),
    new Uint8Array(8), [0], new Uint8Array(2));
  const now = Math.floor(Date.now() / 1000);
  assert.match(W.check_message(message, intent, pins, snapshot, BigInt(now)), /^accepted/);
  const digest = W.sol_digest(CLUSTER, message);
  const nonce = J(W.sol_nonces(S(part.keyPackage), digest));
  const commitments = { [seat]: nonce.commitments };
  const round = { now, cluster: CLUSTER, keyPackage: part.keyPackage,
    nonces: nonce.nonces, commitments };
  const share = J(W.sol_sign_share(message, intent, pins, snapshot, S(round))).share;
  const shares = { [seat]: share };
  assert.equal(Object.keys(shares).length, 1, "only the chosen seat supplies a signing share");
  const signature = W.sol_aggregate(message, S(part.publicKeyPackage), S(commitments), S(shares));
  const key = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(part.groupKey, "hex")]),
    format: "der", type: "spki" });
  assert.equal(verify(null, message, key, fromHex(signature)), true,
    "Node independently verifies a signature made with one device's share");
  const changed = Uint8Array.from(message);
  changed[changed.length - 1] ^= 1;
  assert.equal(verify(null, changed, key, fromHex(signature)), false);
  assert.throws(() => W.sol_aggregate(message, S(part.publicKeyPackage), S(commitments), "{}"),
    "zero shares cannot satisfy threshold one");
}

for (const n of [1, 2, 7]) {
  const gid = await makeWallet(n);
  assert.equal(t.state.g.t, 1);
  assert.equal(t.state.g.n, n);
  assert.equal(t.state.g.unreadable, false);
  await t.solLoad();
  await t.sol.add();
  const c = t.sol.ctl;
  await waitFor("all Solana key shares and fee documents", () => agreement(c).state === "agree"
    && signers(n).every((seat) => data.has("groups/" + gid + "/soldone/" + seat)
      && publishedFee(c, seat) === feeOf(c, seat)?.key), 45000);
  assert.equal(Object.keys(c.docs.soldone).length, n);
  if (n === 1) {
    assert.equal(Object.keys(c.docs.soldkg2).length, 0,
      "one-device formation finishes without a round-two peer message");
  }
  const fees = [];
  for (const seat of signers(n)) {
    const part = t.sec(gid, seat).sol;
    assert.equal(W.sol_share_fits(S(part.keyPackage)), true);
    assert.equal(part.keyPackage.min_signers, 1);
    assert.equal(part.groupKey, t.sec(gid, 1).sol.groupKey);
    assert.equal(part.solSeed, t.sec(gid, 1).sol.solSeed);
    const firstFee = feeOf(c, seat);
    fees.push(firstFee.key);
    assert.throws(() => backupWords({ ...c, docs: { ...c.docs, solfee: {} } }, seat),
      /fee address.*not published/, "save waits for the fee address needed to verify restores");
    const saved = J(backupText(c.host, gid, seat));
    assert.equal(validSolBackup(saved), true);
    assert.equal(validSolBackup({ ...saved, feeSeed: undefined }), false);
    assert.throws(() => W.sol_fee_key(S(saved.keyPackage)), /independent fee key/,
      "the shared FROST scalar does not derive the device fee seed");
    assert.equal(W.sol_fee_public(saved.feeSeed), firstFee.key);
    await t.exclusive("secrets", () => t.putSecHeld(gid, seat, { sol: undefined }));
    assert.equal(feeOf(c, seat), null);
    await assert.rejects(restoreSolana(c, { ...saved, feeSeed: randomBytes(32).toString("hex") }, true),
      /does not fit this wallet/);
    assert.equal(feeOf(c, seat), null, "a fee seed for a different address is not stored");
    await restoreSolana(c, saved, true);
    assert.deepEqual(feeOf(c, seat), firstFee);
    assert.equal(publishedFee(c, seat), firstFee.key);
    signedByOne(c, seat);
    assert.equal(feeOf(c, seat).key, firstFee.key, "signing does not rotate the fee key");
  }
  assert.equal(new Set(fees).size, n, "each device retains its own fee address");
  console.log("ok  1-of-" + n + " setup and each single signer independently verified offline");
}

console.log("sol-one-signer: ok (real ceremonies, one-share signatures, stable per-device fee keys)");
process.exit(0);
