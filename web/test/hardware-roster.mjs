import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createHardwarePaymentProposal, verifyHardwarePaymentProposal,
} from "../hardware/payment-proposal.js";
import {
  inviteMatchesHardwareRoster, makeHardwareSetupInvite, openHardwareSetupInvite,
} from "../hardware/setup-invite.js";
import { createHardwareSetup } from "../hardware/setup.js";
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

async function signedRoster() {
  const keys = await Promise.all(roster.seats.map(() =>
    crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"])));
  const enrolled = structuredClone(roster);
  for (const [index, key] of keys.entries()) {
    const raw = await crypto.subtle.exportKey("raw", key.publicKey);
    enrolled.seats[index].identity = new Uint8Array(raw).toHex();
  }
  return { keys, enrolled };
}

async function signSeats(keys, message) {
  return Promise.all(keys.map(async (key, index) => {
    const seat = index + 1;
    const signed = await crypto.subtle.sign("Ed25519", key.privateKey, await message(seat));
    return { seat, signature: new Uint8Array(signed).toHex() };
  }));
}

test("the phone invitation pins the desktop identity and the three expected device roles",
  async () => {
    const { keys, enrolled } = await signedRoster();
    const identity = { publicKey: enrolled.seats[0].identity, privateKey: keys[0].privateKey };
    const link = await makeHardwareSetupInvite(enrolled.walletId, identity);
    const invite = await openHardwareSetupInvite(link);
    assert.ok(inviteMatchesHardwareRoster(invite, enrolled));
    assert.notEqual(invite.namespace, enrolled.walletId);
    assert.equal(inviteMatchesHardwareRoster(structuredClone(invite), enrolled), false);
    const switched = structuredClone(enrolled);
    switched.seats[0].identity = word(0x73);
    assert.equal(inviteMatchesHardwareRoster(invite, switched), false);
    switched.seats[0].identity = identity.publicKey;
    switched.seats[1].kind = "hardware";
    assert.equal(inviteMatchesHardwareRoster(invite, switched), false);
    await assert.rejects(openHardwareSetupInvite(link + "\n"), /complete hardware wallet/);
    await assert.rejects(openHardwareSetupInvite(link.replace(enrolled.walletId, word(0x74, 10))),
      /complete hardware wallet/);
  });

test("all three seats confirm the exact roster and the paired device matches it", async () => {
  const { keys, enrolled } = await signedRoster();
  const signatures = await signSeats(keys, seat => hardwareRosterConsentBytes(enrolled, seat));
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
  const { keys, enrolled } = await signedRoster();
  const signatures = await signSeats(keys,
    seat => hardwareChainReceiptBytes(enrolled, "zcash", receipt, seat));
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


async function setupFixture() {
  const { keys, enrolled } = await signedRoster();
  const consents = await signSeats(keys, seat => hardwareRosterConsentBytes(enrolled, seat));
  const paired = { ...enrolled.seats[2], seat: 3, walletId: enrolled.walletId };
  const enrollment = await verifyHardwareEnrollment(enrolled, consents, paired);
  const proof = async chain => ({ receipt,
    signatures: await signSeats(keys,
      seat => hardwareChainReceiptBytes(enrolled, chain, receipt, seat)) });
  return { enrollment, proof };
}

test("hardware setup refuses a partial wallet and cannot restart an aborted ceremony", async () => {
  const { enrollment, proof } = await setupFixture();
  const setup = createHardwareSetup(enrollment);
  assert.throws(() => setup.begin("solana"), /different phase/);
  setup.begin("zcash");
  await setup.verify("zcash", await proof("zcash"));
  assert.equal(setup.snapshot().phase, "ZEC_DKG_VERIFIED");
  const noWrite = () => assert.fail("A partial wallet must never be saved");
  await assert.rejects(setup.save(word(1), noWrite, noWrite), /different phase/);
  setup.begin("solana");
  await assert.rejects(setup.verify("solana", await proof("zcash")), /verified receiving receipts/);
  assert.equal(setup.abort(), true);
  assert.equal(setup.snapshot().phase, "ABORTED");
  assert.deepEqual(setup.snapshot().receipts, {});
  assert.throws(() => setup.begin("zcash"), /different phase/);
});

test("hardware setup reconciles an uncertain save only by reading the expected hash", async () => {
  const { enrollment, proof } = await setupFixture();
  const setup = createHardwareSetup(enrollment);
  for (const chain of ["zcash", "solana"]) {
    setup.begin(chain);
    await setup.verify(chain, await proof(chain));
  }
  assert.equal(setup.snapshot().phase, "SOL_DKG_VERIFIED");
  assert.equal(setup.snapshot().walletHash, undefined);
  const noRead = () => assert.fail("A missing write reply cannot establish a successful save");
  const hash = word(1);
  const failedWrite = () => Promise.reject(new Error("Device disconnected"));
  await assert.rejects(setup.save(hash, failedWrite, noRead), /Device disconnected/);
  assert.equal(setup.snapshot().phase, "RECOVERY_REQUIRED");
  assert.equal(setup.abort(), false);
  await assert.rejects(setup.save(hash, failedWrite, noRead), /different phase/);
  await assert.rejects(setup.reconcile(() => word(2)), /differs from the verified setup/);
  assert.equal(setup.snapshot().walletHash, undefined);
  assert.equal(await setup.reconcile(() => hash), hash);
  assert.equal(setup.snapshot().phase, "BOTH_VERIFIED");
});

test("a hardware payment proposal keeps its selected pair and reviewed generation", async () => {
  const { keys, enrolled } = await signedRoster();
  const consent = await signSeats(keys, seat => hardwareRosterConsentBytes(enrolled, seat));
  const paired = { ...enrolled.seats[2], seat: 3, walletId: enrolled.walletId };
  const enrollment = await verifyHardwareEnrollment(enrolled, consent, paired);
  const review = { path: "public-solana", groupKeyHash: word(0x55), transactionDigest: word(0x56),
    generation: (1n << 53n) + 1n };
  const signer = { seat: 1, identity: {
    publicKey: enrolled.seats[0].identity, privateKey: keys[0].privateKey,
  } };
  const selected = [2, 3];
  const published = await createHardwarePaymentProposal(enrollment, review, selected, signer);
  assert.deepEqual(published.scope.pair, [2, 3]);
  assert.ok(Object.isFrozen(published.scope.pair));
  for (const seat of selected) {
    assert.deepEqual(await verifyHardwarePaymentProposal(enrollment, published, review, seat),
      published.scope);
  }
  selected.shift();
  assert.deepEqual(published.scope.pair, [2, 3]);
  await assert.rejects(verifyHardwarePaymentProposal(enrollment, published, review, 1),
    /signing devices/);
  const changedPair = { ...published, scope: { ...published.scope, pair: [1, 3] } };
  await assert.rejects(verifyHardwarePaymentProposal(enrollment, changedPair, review, 3),
    /author could not be verified/);
  const generation = review.generation + 1n;
  const changedGeneration = { ...published, scope: { ...published.scope,
    generation: generation.toString(16).padStart(16, "0") } };
  await assert.rejects(verifyHardwarePaymentProposal(enrollment, changedGeneration,
    { ...review, generation }, 3), /author could not be verified/);
  await assert.rejects(verifyHardwarePaymentProposal(enrollment, published,
    { ...review, transactionDigest: word(0x57) }, 3), /reviewed payment/);
  const replacement = await createHardwarePaymentProposal(enrollment, review, [1, 3], signer);
  assert.notEqual(replacement.scope.proposalId, published.scope.proposalId);
  assert.notEqual(replacement.scope.attemptId, published.scope.attemptId);
});
