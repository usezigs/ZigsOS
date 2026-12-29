import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createDirectSubmitter } from "../hardware/direct-submit.js";
import {
  hardwareRosterConsentBytes, verifyHardwareEnrollment,
} from "../hardware/roster.js";
import {
  createLiveHardwarePaymentSession, createLiveHardwareReplacementSession,
} from "../hardware/live-review.js";

async function makeEd25519Key() {
  const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { publicKey: raw.toHex(), privateKey: pair.privateKey };
}

function sha256Hex(text) {
  return createHash("sha256").update(text).digest("hex");
}

async function makeEnrollment() {
  const [s1, s2, s3] = await Promise.all([makeEd25519Key(), makeEd25519Key(), makeEd25519Key()]);
  const roster = {
    walletId: "42".repeat(10),
    zcashCeremony: "aa".repeat(32),
    solanaCeremony: "bb".repeat(32),
    seats: [
      { number: 1, kind: "software", identity: s1.publicKey,
        zcashBox: "11".repeat(32), solanaBox: "12".repeat(32) },
      { number: 2, kind: "software", identity: s2.publicKey,
        zcashBox: "21".repeat(32), solanaBox: "22".repeat(32) },
      { number: 3, kind: "hardware", identity: s3.publicKey,
        zcashBox: "31".repeat(32), solanaBox: "32".repeat(32) },
    ],
  };
  const signatures = await Promise.all([1, 2, 3].map(async (seat) => {
    const msg = await hardwareRosterConsentBytes(roster, seat);
    const key = [s1, s2, s3][seat - 1];
    const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", key.privateKey, msg)).toHex();
    return { seat, signature: sig };
  }));
  const paired = {
    walletId: roster.walletId,
    seat: 3,
    identity: s3.publicKey,
    zcashBox: "31".repeat(32),
    solanaBox: "32".repeat(32),
  };
  const enrollment = await verifyHardwareEnrollment(roster, signatures, paired);
  return { enrollment, keys: [s1, s2, s3] };
}

const { enrollment, keys } = await makeEnrollment();
const review = {
  path: "public-solana",
  groupKeyHash: sha256Hex("group"),
  transactionDigest: sha256Hex("tx"),
  generation: 1n,
};

const statusHistory = [];
const mockView = {
  showPayment() {},
  showStatus(status) { statusHistory.push(status); },
};

const session = createLiveHardwarePaymentSession({
  enrollment,
  review,
  display: {
    wallet: "Test Wallet",
    network: "Solana Devnet",
    amount: "0.01 SOL",
    kind: "Public payment",
    recipient: "Recipient",
    addressLabel: "Show address",
    address: "example-address",
    copyLabel: "Copy",
    fee: "0.000005 SOL",
    copied: "Copied",
    copyFailed: "Copy failed",
  },
  view: mockView,
});

// 1. Selecting pair [1, 3] and creating proposal binds the pair.
assert.equal(session.selectPair([1, 3]).invalidated, true);
const p1 = await session.propose({ seat: 1, identity: keys[0] });
assert.deepEqual(p1.scope.pair, [1, 3]);

// 2. Changing pair to [1, 2] invalidates the previous proposal.
assert.equal(session.selectPair([1, 2]).invalidated, true);
await assert.rejects(
  () => session.verifyForSeat(p1, 1),
  /selected signing pair changed/,
);
await assert.rejects(
  () => session.execute({
    signSoftwareOnly: async () => "tx",
    submitDirect: async () => ({ status: "confirmed" }),
  }),
  /No active proposal/,
);

// 3. Software pair [1, 2] executes with zero Ledger transport calls and direct submission.
const p2 = await session.propose({ seat: 1, identity: keys[0] });
await session.verifyForSeat(p2, 2);
let directCalls = 0;
const confirmed = await session.execute({
  transport: { exchange() { throw new Error("Ledger must not be called for pair [1, 2]"); } },
  signSoftwareOnly: async ({ pair }) => {
    assert.deepEqual(pair, [1, 2]);
    return "signed-tx-bytes";
  },
  submitDirect: async (tx) => {
    assert.equal(tx, "signed-tx-bytes");
    directCalls += 1;
    return { status: "confirmed", reference: "sig-test-1" };
  },
});
assert.equal(directCalls, 1);
assert.equal(confirmed.state, "confirmed");
assert.equal(confirmed.reference, "sig-test-1");

// 4. Uncertain submission outcome records "unverified" rather than false success or retry.
const unverified = await session.execute({
  signSoftwareOnly: async () => "signed-tx-2",
  submitDirect: async () => { throw new Error("RPC timeout"); },
});
assert.equal(unverified.state, "unverified");

// 5. Replacement session reconciles both Zcash Testnet and Solana Devnet.
const replacement = createLiveHardwareReplacementSession({
  oldWallet: "Old Test Wallet",
  device: "Ledger Flex was lost",
});
assert.equal(replacement.snapshot().status.label, "Setting up replacement");
replacement.setReplacementWallet("Replacement Test Wallet");
replacement.recordTransfer("zcash-network", {
  amount: "0.00100000 ZEC", state: "Reconciled",
  transferStatus: "Confirmed", reference: "zec-tx-1",
});
replacement.recordTransfer("solana-network", {
  amount: "0.010000000 SOL", state: "Reconciling",
  transferStatus: "Submitted", reference: "sol-sig-1",
});
assert.equal(replacement.snapshot().status.label, "One network still reconciling");
replacement.recordTransfer("solana-network", {
  state: "Reconciled", transferStatus: "Confirmed",
});
assert.equal(replacement.snapshot().status.label, "Reconciliation complete");
assert.equal(replacement.snapshot().status.tone, "success");

// 6. Direct submitter routes Zcash and Solana straight to chain RPC (no relay) and preserves
// confirmed, unverified, and refused outcomes.
const submitDirect = createDirectSubmitter({
  solanaRpcUrl: "https://example.invalid/solana-devnet",
  broadcastZcash: async (txHex, where, verified) => {
    assert.equal(txHex, "deadbeef");
    assert.equal(where.net, "testnet");
    assert.equal(verified, true);
    return { txid: "zec-direct-1" };
  },
  fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.method === "sendTransaction") {
      return { ok: true, json: async () => ({ result: "sol-direct-sig-1" }) };
    }
    return {
      ok: true,
      json: async () => ({ result: { value: [{ confirmationStatus: "confirmed", err: null }] } }),
    };
  },
});
assert.deepEqual(
  await submitDirect({ path: "shielded-zcash", txHex: "deadbeef", ufvk: "utest1", birthday: 1 }),
  { status: "confirmed", reference: "zec-direct-1" },
);
assert.deepEqual(
  await submitDirect({ path: "public-solana", txBase64: "AQID" }),
  { status: "confirmed", reference: "sol-direct-sig-1" },
);
const timeoutSubmitter = createDirectSubmitter({
  fetchImpl: async () => { throw new Error("network timeout"); },
});
assert.deepEqual(
  await timeoutSubmitter({ path: "private-solana", txBase64: "AQID" }),
  { status: "unverified", reference: null },
);

console.log("hardware-live-review checks passed.");
