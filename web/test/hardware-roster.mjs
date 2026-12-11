import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hardwareChainReceiptBytes,
  hardwareProposalScopeBytes,
  hardwareRosterBytes, hardwareRosterCode, hardwareRosterConsentBytes,
  isAuthorizedHardwareEnrollment, verifyArchivedHardwareRoster, verifyHardwareEnrollment,
  verifyHardwareChainReceipts,
} from "../hardware/roster.js";

const word = (n, length = 32) => n.toString(16).padStart(2, "0").repeat(length);
const roster = {
  walletId: word(0x20, 10),
  zcashCeremony: word(0x21),
  solanaCeremony: word(0x22),
  seats: [1, 2, 3].map(number => ({
    number,
    kind: number === 3 ? "hardware" : "software",
    identity: word(number),
    zcashBox: word(number + 3),
    solanaBox: word(number + 6),
  })),
};
const receipt = {
  publicPackageHash: word(0x23),
  receivingAddressesHash: word(0x24),
};

test("roster bytes have a fixed network profile and seat order", () => {
  const encoded = hardwareRosterBytes(roster);
  const prefix = new TextEncoder().encode("Zigs_HardwareRoster_v1\0");
  assert.deepEqual(encoded.slice(0, prefix.length), prefix);
  assert.deepEqual(encoded.slice(prefix.length, prefix.length + 3), Uint8Array.of(1, 2, 3));
  assert.equal(encoded.length, prefix.length + 3 + 10 + 64 + 3 * 98);
  assert.throws(() => hardwareRosterBytes({ ...roster, seats: roster.seats.toReversed() }));
  assert.throws(() => hardwareRosterBytes({ ...roster, solanaCeremony: roster.zcashCeremony }));
  const reused = structuredClone(roster);
  reused.seats[0].zcashBox = reused.seats[2].solanaBox;
  assert.throws(() => hardwareRosterBytes(reused));
});

test("all three seats confirm the exact roster and the paired device matches it", async () => {
  const keys = await Promise.all(roster.seats.map(() =>
    crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"])));
  const enrolled = structuredClone(roster);
  for (const [index, key] of keys.entries()) {
    const raw = await crypto.subtle.exportKey("raw", key.publicKey);
    enrolled.seats[index].identity = new Uint8Array(raw).toHex();
  }
  const signatures = await Promise.all(keys.map(async (key, index) => {
    const seat = index + 1;
    const message = await hardwareRosterConsentBytes(enrolled, seat);
    const signed = await crypto.subtle.sign("Ed25519", key.privateKey, message);
    return { seat, signature: new Uint8Array(signed).toHex() };
  }));
  const paired = { ...enrolled.seats[2], seat: 3, walletId: enrolled.walletId };
  const authorized = await verifyHardwareEnrollment(enrolled, signatures, paired);
  const archived = await verifyArchivedHardwareRoster(authorized.roster, authorized.consents,
    authorized.rosterHash);
  assert.deepEqual(archived, authorized);
  assert.equal(isAuthorizedHardwareEnrollment(archived), false);
  await assert.rejects(verifyArchivedHardwareRoster(authorized.roster, authorized.consents,
    word(0x2d)), /does not match the saved wallet/);
  const code = await hardwareRosterCode(enrolled);
  assert.equal(code.replaceAll(" ", "").toLowerCase(), authorized.rosterHash.slice(0, 32));
  await assert.rejects(verifyHardwareEnrollment(enrolled, signatures.slice(0, 2), paired));
  await assert.rejects(verifyHardwareEnrollment(enrolled, signatures, {
    ...paired, zcashBox: enrolled.seats[1].zcashBox,
  }));
  enrolled.solanaCeremony = word(0x71);
  assert.notEqual(enrolled.solanaCeremony, authorized.roster.solanaCeremony);
  await assert.rejects(verifyHardwareEnrollment(enrolled, signatures, paired));
});

test("each identity attests the same chain, public package and receiving addresses", async () => {
  const keys = await Promise.all(roster.seats.map(() =>
    crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])));
  const enrolled = structuredClone(roster);
  for (const [index, key] of keys.entries()) {
    const raw = await crypto.subtle.exportKey("raw", key.publicKey);
    enrolled.seats[index].identity = new Uint8Array(raw).toHex();
  }
  const signatures = await Promise.all(keys.map(async (key, index) => {
    const seat = index + 1;
    const message = await hardwareChainReceiptBytes(enrolled, "zcash", receipt, seat);
    const signed = await crypto.subtle.sign("Ed25519", key.privateKey, message);
    return { seat, signature: new Uint8Array(signed).toHex() };
  }));
  assert.equal(await verifyHardwareChainReceipts(enrolled, "zcash", receipt, signatures), true);
  assert.equal(await verifyHardwareChainReceipts(enrolled, "solana", receipt, signatures), false);
  assert.equal(await verifyHardwareChainReceipts(
    enrolled, "zcash", { ...receipt, receivingAddressesHash: word(0x25) }, signatures,
  ), false);
  assert.equal(await verifyHardwareChainReceipts(
    enrolled, "zcash", receipt, signatures.slice(0, 2),
  ), false);
  const stale = { ...enrolled, zcashCeremony: word(0x26) };
  assert.equal(await verifyHardwareChainReceipts(stale, "zcash", receipt, signatures), false);
});

test("proposal scope binds pair, attempt, chain path and transaction", async () => {
  const proposal = {
    path: "public-solana",
    proposalId: word(0x23),
    attemptId: word(0x24),
    groupKeyHash: word(0x25),
    transactionDigest: word(0x26),
    pair: [1, 3],
  };
  const expected = await hardwareProposalScopeBytes(roster, proposal);
  for (const change of [
    { pair: [1, 2] },
    { attemptId: word(0x27) },
    { transactionDigest: word(0x28) },
    { groupKeyHash: word(0x29) },
    { path: "private-solana" },
    { path: "shielded-zcash" },
  ]) {
    const changed = await hardwareProposalScopeBytes(roster, { ...proposal, ...change });
    assert.notDeepEqual(changed, expected);
  }
  await assert.rejects(hardwareProposalScopeBytes(roster, { ...proposal, pair: [3, 1] }));
  await assert.rejects(hardwareProposalScopeBytes(roster, { ...proposal, pair: [1, 1] }));
});
