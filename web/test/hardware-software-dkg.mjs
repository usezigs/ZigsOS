import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  createSoftwareHardwareDkg, hardwareSoftwareDkgEngine,
} from "../hardware/software-dkg.js";
import {
  hardwareDkgTranscript, makeHardwareIdentity, signHardwareDkgRecord, verifyHardwareDkgContribution,
  verifyHardwareViewingRecord,
} from "../hardware/dkg-records.js";
import {
  makeHardwareDkgBoxKey, openHardwareDkgPacket, sealHardwareDkgPacket,
} from "../hardware/dkg-box.js";
import {
  hardwareChainReceiptBytes, hardwareRosterBytes, hardwareRosterConsentBytes,
  verifyHardwareChainReceipts, verifyHardwareEnrollment,
} from "../hardware/roster.js";
import {
  beginLedgerTestPairing, beginLedgerTestRoster, createLedgerTestDkg, createLedgerTestViewing,
} from "../hardware/ledger-app.js";

import { createSavedSigningTest } from "../dev/hardware/test-signing.js";
import {
  hardwareCommitmentBytes, hardwareGenerationBytes, hardwareProposalAuthorBytes,
  hardwareTestCommitmentPair, hardwareTestShareBytes, hardwareTestSigningScope,
  verifyHardwareSigningRecord,
} from "../hardware/signing-records.js";

import { createSoftwareViewingSession } from "../hardware/software-viewing.js";
import { deriveSoftwareReceivingHash } from "../hardware/software-receiving.js";
import {
  deriveHardwareViewingSeed, hardwareViewingCommitment, hardwareViewingTranscript,
} from "../hardware/viewing-seed.js";

const layout = {
  zcash: [new URL("../pkg/zigs_engine.js", import.meta.url), "zigs_engine_bg.wasm"],
  solana: [new URL("../sol/wasm/sol_wasm.js", import.meta.url), "sol_wasm_bg.wasm"],
};
if (process.env.ZIGS_HARDWARE_WASM_DIR) {
  const temp = process.env.ZIGS_HARDWARE_WASM_DIR;
  layout.zcash[0] = "file://" + temp + "/wasm/zigs_engine.js";
  layout.solana[0] = "file://" + temp + "/wasm-sol/sol_wasm.js";
}

async function setup(chain) {
  const seatSet = [1, 2, 3];
  const identities = await Promise.all(seatSet.map(() => makeHardwareIdentity()));
  const zcash = await Promise.all(seatSet.map(() => makeHardwareDkgBoxKey()));
  const solana = await Promise.all(seatSet.map(() => makeHardwareDkgBoxKey()));
  const roster = {
    walletId: "42".repeat(10), zcashCeremony: "21".repeat(32), solanaCeremony: "22".repeat(32),
    seats: seatSet.map((seat, index) => ({
      number: seat, kind: seat === 3 ? "hardware" : "software",
      identity: identities[index].publicKey,
      zcashBox: zcash[index].publicKey, solanaBox: solana[index].publicKey,
    })),
  };
  const signatures = await Promise.all(seatSet.map(async (seat, index) => {
    const bytes = await hardwareRosterConsentBytes(roster, seat);
    const signature = await crypto.subtle.sign("Ed25519", identities[index].privateKey, bytes);
    return { seat, signature: new Uint8Array(signature).toHex() };
  }));
  const enrollment = await verifyHardwareEnrollment(roster, signatures,
    { ...roster.seats[2], seat: 3, walletId: roster.walletId });
  return { enrollment, identities, signatures, keys: chain === "zcash" ? zcash : solana };
}

function syntheticDevice(chain, engine, { enrollment, identities, keys }) {
  const { roster, rosterHash } = enrollment;
  const ceremonyId = chain === "zcash" ? roster.zcashCeremony : roster.solanaCeremony;
  const sign = record => signHardwareDkgRecord(identities[2].privateKey, roster, chain, record);
  const scope = (sender, recipient, transcriptHash) =>
    ({ chain, sender, recipient, sequence: 2, rosterHash, ceremonyId, transcriptHash });
  const first = JSON.parse(engine.begin(3));
  const encode = (type, document) => engine.convert("encode-" + type, JSON.stringify(document));
  const decode = (type, encoded) => JSON.parse(engine.convert("decode-" + type, encoded));
  let second;
  let transcriptHash;
  let publicPeers;
  return {
    broadcast: sign({
      round: 1, sender: 3, recipient: 0, payload: encode("broadcast", first.package),
    }),
    async advance(broadcasts) {
      transcriptHash = await hardwareDkgTranscript(roster, chain, broadcasts);
      publicPeers = Object.fromEntries([1, 2].map(seat =>
        [seat, decode("broadcast", broadcasts[seat - 1].payload)]));
      second = JSON.parse(engine.advance(
        JSON.stringify(first.secret), JSON.stringify(publicPeers),
      ));
      return Promise.all([1, 2].map(async recipient => {
        const payload = Uint8Array.fromHex(encode("contribution", second.outgoing[recipient]));
        const packet = await sealHardwareDkgPacket(
          keys[2].privateKey, keys[recipient - 1].publicKey,
          scope(3, recipient, transcriptHash), payload,
        );
        return sign({ round: 2, sender: 3, recipient, transcriptHash, payload: packet.toHex() });
      }));
    },
    async finish(records) {
      const contributions = await Promise.all([1, 2].map(async sender => {
        const packet = await verifyHardwareDkgContribution(roster, chain,
          { sender, seat: 3, transcriptHash }, records[sender - 1]);
        const plain = await openHardwareDkgPacket(
          keys[2].privateKey, keys[sender - 1].publicKey, scope(sender, 3, transcriptHash), packet,
        );
        return [sender, decode("contribution", plain.toHex())];
      }));
      return JSON.parse(engine.finish(JSON.stringify(second.secret), JSON.stringify(publicPeers),
        JSON.stringify(Object.fromEntries(contributions))));
    },
  };
}

function encodePacket({ payload, signature }) {
  return Uint8Array.fromHex(payload + signature);
}

function decodePacket(count, wire) {
  return {
    sender: wire[0], payload: wire.subarray(1, count + 1).toHex(),
    signature: wire.subarray(count + 1).toHex(),
  };
}

function fixtureDkgInstructions(engine, chain, mock, view) {
  const hardware = syntheticDevice(chain, engine, mock);
  const broadcasts = [];
  const contributions = [];
  const { roster } = mock.enrollment;
  let transcriptHash;
  let outgoing;
  return {
    async 0x23(payload) {
      assert.deepEqual(payload, Uint8Array.of(chain === "zcash" ? 1 : 2));
      return encodePacket(await hardware.broadcast);
    },
    async 0x24(payload) {
      const current = { ...decodePacket(135, payload), round: 1, recipient: 0 };
      broadcasts.push(current);
      if (broadcasts.length === 1) return [0];
      broadcasts.push(await hardware.broadcast);
      transcriptHash = await hardwareDkgTranscript(roster, chain, broadcasts);
      view.dkgTranscript = transcriptHash;
      outgoing = await hardware.advance(broadcasts);
      return [1];
    },
    0x25(payload) {
      const [recipient] = payload;
      return encodePacket(outgoing[recipient - 1]);
    },
    0x26(payload) {
      contributions.push({
        ...decodePacket(65, payload), round: 2, recipient: 3, transcriptHash,
      });
      return [];
    },
    async 0x27() {
      const result = await hardware.finish(contributions);
      view.groupKey = result.group_key;
      view.keyPackage = result.key_package;
      view.publicKeyPackage = result.public_key_package;
      const encoded = engine.convert("encode-public-package",
        JSON.stringify(result.public_key_package));
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",
        Uint8Array.fromHex(encoded)));
      view.publicPackageHash = digest.toHex();
      return digest;
    },
  };
}

const testSummary = "2f".repeat(32);
const generationFrom = (wire, offset) =>
  new DataView(wire.buffer, wire.byteOffset, wire.byteLength).getBigUint64(offset);

function fixtureSigningInstructions(wasm, chain, { identities, enrollment }, view) {
  const { roster } = enrollment;
  const seat = 3;
  const sign = async message => new Uint8Array(
    await crypto.subtle.sign("Ed25519", identities[seat - 1].privateKey, message),
  );
  let generation = 0n;
  let active;
  let status = 0;
  return {
    0x30([suite]) {
      assert.equal(suite, chain === "zcash" ? 1 : 2);
      const value = generation ? hardwareGenerationBytes(generation) : new Uint8Array(8);
      return Uint8Array.of(...Uint8Array.fromHex(testSummary), ...value, status);
    },
    async 0x31(wire) {
      const [suite, peer] = wire;
      assert.equal(suite, chain === "zcash" ? 1 : 2);
      assert.equal(generationFrom(wire, 2), generation + 1n);
      const pair = [peer, seat];
      const scope = await hardwareTestSigningScope({ roster, chain, groupKey: view.groupKey,
        pair, generation: generation + 1n });
      const author = hardwareProposalAuthorBytes(Uint8Array.fromHex(scope.bytes), peer);
      assert.equal(await verifyHardwareSigningRecord(identities[peer - 1].publicKey,
        wire.subarray(10).toHex(), author), true);
      generation += 1n;
      const nonce = new wasm.HardwareTestSigner(JSON.stringify(view.keyPackage), seat);
      const commitment = nonce.commitment().toHex();
      active = { nonce, commitment, scope, pair };
      const record = hardwareCommitmentBytes(scope.hash, seat, generation, [commitment]);
      return Uint8Array.of(...Uint8Array.fromHex(scope.hash + commitment), ...await sign(record));
    },
    async 0x32(wire) {
      const { nonce, commitment, scope, pair } = active;
      active = undefined;
      const [peer] = pair;
      const peerCommitment = wire.subarray(8, 77).toHex();
      const record = hardwareCommitmentBytes(scope.hash, peer, generationFrom(wire, 0),
        [peerCommitment]);
      assert.equal(await verifyHardwareSigningRecord(identities[peer - 1].publicKey,
        wire.subarray(77).toHex(), record), true);
      status = 2;
      const commitments = [peerCommitment, commitment];
      const encoded = hardwareTestCommitmentPair(pair, commitments);
      const share = nonce.finish(encoded);
      const message = hardwareTestShareBytes(scope.hash, seat, generation,
        commitments, share.toHex());
      return Uint8Array.of(...share, ...await sign(message));
    },
  };
}

async function pairFixture(engine, chain, mock, wasm) {
  const { enrollment, identities, signatures } = mock;
  const { roster } = enrollment;
  const signer = identities[2];
  const seat = roster.seats[2];
  const published = Uint8Array.fromHex(seat.identity + seat.zcashBox + seat.solanaBox);
  const rosterBytes = hardwareRosterBytes(roster);
  const record = new TextEncoder().encode("Zigs_HardwarePair_v1\0");
  const sign = async message => new Uint8Array(
    await crypto.subtle.sign("Ed25519", signer.privateKey, message),
  );
  let transcript;
  const view = {};
  const instructions = {
    0x10(payload) {
      transcript = Uint8Array.of(...record, ...payload, ...published);
      return published;
    },
    async 0x11(payload) {
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", transcript));
      assert.deepEqual(payload, hash);
      return sign(transcript);
    },
    0x20(payload) {
      assert.deepEqual(payload, rosterBytes.slice(0, 224));
      return [];
    },
    async 0x21(payload) {
      assert.deepEqual(payload, rosterBytes.slice(224));
      return sign(await hardwareRosterConsentBytes(roster, 3));
    },
    0x22(payload) {
      assert.equal(payload.length, 192);
      return Uint8Array.fromHex(enrollment.rosterHash);
    },
    ...fixtureDkgInstructions(engine, chain, mock, view),
    ...fixtureViewingInstructions(wasm, chain, mock, view),
    ...fixtureSigningInstructions(wasm, chain, mock, view),
  };
  const transport = {
    close() {},
    async exchange(request) {
      assert.equal(request[0], 0xe7);
      const result = await instructions[request[1]](request.slice(5));
      return Uint8Array.of(...result, 0x90, 0);
    },
  };
  const pairing = await beginLedgerTestPairing(transport, roster.walletId, 3);
  const paired = await pairing.confirm();
  const review = await beginLedgerTestRoster(transport, roster, paired);
  const approved = await review.review();
  const verified = await review.verify([...signatures.slice(0, 2), approved]);
  return { transport, enrollment: verified };
}

function fixtureViewingInstructions(wasm, chain, mock, view) {
  const { keys, enrollment, identities } = mock;
  const [roster, rosterHash] = [enrollment.roster, enrollment.rosterHash];
  const sign = record => signHardwareDkgRecord(identities[2].privateKey, roster, chain, record);
  const local = new Uint8Array(32).fill(0x71);
  let own;
  let transcriptHash;
  let outgoing;
  let agreedReceipt;
  const proposals = [];
  const secrets = [undefined, undefined, local];
  const binding = () => ({
    chain, rosterHash, transcriptHash: view.dkgTranscript,
    ceremonyId: chain === "zcash" ? roster.zcashCeremony : roster.solanaCeremony,
  });
  const scope = (sender, recipient) =>
    ({ ...binding(), sender, recipient, sequence: 3, transcriptHash });
  return {
    async 0x28() {
      const payload = await hardwareViewingCommitment(binding(), 3, local);
      own = await sign({ sender: 3, recipient: 0, round: 3,
        transcriptHash: view.dkgTranscript, payload });
      return encodePacket(own);
    },
    async 0x29(wire) {
      proposals.push({ ...decodePacket(32, wire), round: 3, recipient: 0,
        transcriptHash: view.dkgTranscript });
      if (proposals.length === 1) return [0];
      proposals.push(own);
      transcriptHash = await hardwareViewingTranscript(
        binding(), proposals.map(row => row.payload),
      );
      outgoing = await Promise.all([1, 2].map(async recipient => {
        const ciphertext = await sealHardwareDkgPacket(
          keys[2].privateKey, keys[recipient - 1].publicKey, scope(3, recipient), local,
        );
        return sign({
          round: 4, sender: 3, recipient, transcriptHash, payload: ciphertext.toHex(),
        });
      }));
      return [1];
    },
    0x2a([recipient]) { return encodePacket(outgoing[recipient - 1]); },
    async 0x2b(wire) {
      const record = { ...decodePacket(60, wire), round: 4, recipient: 3, transcriptHash };
      const packet = await verifyHardwareViewingRecord(roster, chain, record, record);
      secrets[record.sender - 1] = await openHardwareDkgPacket(
        keys[2].privateKey, keys[record.sender - 1].publicKey,
        scope(record.sender, 3), packet,
      );
      return [];
    },
    async 0x2c() {
      const seed = await deriveHardwareViewingSeed(binding(), proposals.map((record, index) =>
        ({ commitment: record.payload, secret: secrets[index] })));
      const hash = await deriveSoftwareReceivingHash(wasm, chain, view, view.groupKey, seed);
      agreedReceipt = { publicPackageHash: view.publicPackageHash, receivingAddressesHash: hash };
      const bytes = await hardwareChainReceiptBytes(roster, chain, agreedReceipt, 3);
      const signature = await crypto.subtle.sign("Ed25519", identities[2].privateKey, bytes);
      return Uint8Array.of(...Uint8Array.fromHex(hash), ...new Uint8Array(signature));
    },
    async 0x2d(wire) {
      assert.equal(wire.length, 192);
      const signatures = [1, 2, 3].map(seat => ({
        seat, signature: wire.subarray((seat - 1) * 64, seat * 64).toHex(),
      }));
      assert.equal(await verifyHardwareChainReceipts(
        roster, chain, agreedReceipt, signatures,
      ), true);
      agreedReceipt = undefined;
      return [];
    },
  };
}

async function verifyReceiving(input) {
  const { transport, enrollment, chain, wasm, keys, identities, saved, left } = input;
  const dkgTranscript = saved[0].transcriptHash;
  const [first, second] = [1, 2].map(seat => createSoftwareViewingSession({
    enrollment, chain, dkgTranscript,
    signer: { seat, identity: identities[seat - 1], peerKey: keys[seat - 1] },
    useViewingSeed: seed => deriveSoftwareReceivingHash(wasm, chain, saved[seat - 1],
      left.groupKey, seed),
  }));
  const device = createLedgerTestViewing(transport, enrollment, chain, dkgTranscript);
  const commitments = await Promise.all([first.begin(), second.begin(), device.begin()]);
  const [a, b, d] = await Promise.all(
    [first.reveal(commitments), second.reveal(commitments), device.reveal(commitments)],
  );
  const [one, two, hardware] = await Promise.all([
    first.finish([b[0], d[0]]), second.finish([a[0], d[1]]), device.finish([a[1], b[1]]),
  ]);
  assert.equal(one, two);
  assert.equal(one, hardware.receivingAddressesHash);
  const receipt = { publicPackageHash: left.publicPackageHash, receivingAddressesHash: one };
  const signatures = await Promise.all([1, 2].map(async seat => {
    const bytes = await hardwareChainReceiptBytes(enrollment.roster, chain, receipt, seat);
    const signature = await crypto.subtle.sign("Ed25519", identities[seat - 1].privateKey, bytes);
    return { seat, signature: new Uint8Array(signature).toHex() };
  }));
  assert.equal(await verifyHardwareChainReceipts(
    enrollment.roster, chain, receipt, [...signatures, hardware.receipt],
  ), true);
  await device.confirm(receipt.publicPackageHash, [...signatures, hardware.receipt]);
  await assert.rejects(
    device.confirm(receipt.publicPackageHash, [...signatures, hardware.receipt]),
  );

}

const scalarOrder = {
  zcash: 0x40000000000000000000000000000000224698fc0994a8dd8c46eb2100000001n,
  solana: 0x1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3edn,
};

function offsetShare(bytes, delta, modulus) {
  const value = BigInt("0x" + bytes.slice().reverse().toHex());
  const changed = (value + delta + modulus) % modulus;
  return Uint8Array.fromHex(changed.toString(16).padStart(64, "0")).reverse();
}

function verifyHardwareWire(wasm, kind, records) {
  const convert = wasm.hardwareSigningWire;
  const wire = records.join("");
  const decoded = convert("decode-" + kind, wire);
  assert.equal(JSON.parse(decoded).length, records.length);
  assert.equal(convert("encode-" + kind, decoded), wire);
  const five = records[0].repeat(5);
  for (const invalid of ["", wire.slice(0, -2), five, "ff".repeat(wire.length / 2)]) {
    assert.throws(() => convert("decode-" + kind, invalid), /hardware signing contribution/);
  }
  assert.throws(() => convert("encode-" + kind, "[]"), /hardware signing contribution/);
}

function verifySeparateShares(wasm, chain, stages) {
  const [a, b] = stages.map(item =>
    new wasm.HardwareTestSigner(JSON.stringify(item.keyPackage), item.seat));
  const pair = stages.map(item => item.seat);
  const commitments = [a.commitment().toHex(), b.commitment().toHex()];
  const encoded = hardwareTestCommitmentPair(pair, commitments);
  const shares = [a.finish(encoded), b.finish(encoded)];
  verifyHardwareWire(wasm, "commitments", [...commitments, ...commitments]);
  verifyHardwareWire(wasm, "shares", shares.map(value => value.toHex()));
  const group = JSON.stringify(stages[0].publicKeyPackage);
  assert.equal(wasm.hardwareTestAggregate(group, encoded, Uint8Array.of(...shares[0],
    ...shares[1])).length, 64);
  // Offsetting the two response scalars preserves their sum but corrupts each partial share.
  const forged = Uint8Array.of(...offsetShare(shares[0], 1n, scalarOrder[chain]),
    ...offsetShare(shares[1], -1n, scalarOrder[chain]));
  assert.throws(() => wasm.hardwareTestAggregate(group, encoded, forged), /test signing round/);
}

for (const chain of ["zcash", "solana"]) {
  test("two " + chain + " software seats and a synthetic device run Wasm DKG and all signing pairs",
    async () => {
      const [url, bg] = layout[chain];
      const module = await import(url);
      await module.default({ module_or_path: await readFile(new URL(bg, url)) });
      const engine = hardwareSoftwareDkgEngine(chain, module);
      const mock = await setup(chain);
      const { identities, keys } = mock;
      const { transport, enrollment } = await pairFixture(engine, chain, mock, module);
      const saved = [];
      const [first, second] = [1, 2].map(seat => createSoftwareHardwareDkg({
        chain, enrollment, engine,
        signer: { seat, identity: identities[seat - 1], peerKey: keys[seat - 1] },
        saveLocal(record) { saved.push(record); },
      }));
      const device = createLedgerTestDkg(transport, enrollment, chain);
      const broadcasts = await Promise.all([first.begin(), second.begin(), device.begin()]);
      const [firstRound, secondRound, deviceRound] = await Promise.all(
        [first.advance(broadcasts), second.advance(broadcasts), device.advance(broadcasts)],
      );
      const [left, right, hardware] = await Promise.all([
        first.finish([secondRound[0], deviceRound[0]]),
        second.finish([firstRound[0], deviceRound[1]]),
        device.finish([firstRound[1], secondRound[1]]),
      ]);
      assert.deepEqual(left, right);
      assert.equal(left.publicPackageHash, hardware.publicPackageHash);
      assert.deepEqual(Object.keys(left).sort(), ["groupKey", "publicPackageHash"]);
      assert.equal(saved.length, 2);
      assert.notDeepEqual(saved[0].keyPackage, saved[1].keyPackage);
      assert.deepEqual(saved[0].publicKeyPackage, saved[1].publicKeyPackage);
      await assert.rejects(first.begin(), /round has already closed/);
      saved.sort((a, b) => a.seat - b.seat);
      const [local, other] = saved;
      assert.equal(engine.convert("verify-local-package", JSON.stringify({
        seat: local.seat, keyPackage: local.keyPackage, publicKeyPackage: local.publicKeyPackage,
      })), left.groupKey);
      assert.throws(() => engine.convert("verify-local-package", JSON.stringify({
        seat: local.seat, keyPackage: other.keyPackage, publicKeyPackage: local.publicKeyPackage,
      })), /hardware ceremony package/);
      const substituted = { ...local.keyPackage, signing_share: other.keyPackage.signing_share };
      assert.throws(() => engine.convert("verify-local-package", JSON.stringify({
        seat: local.seat, keyPackage: substituted, publicKeyPackage: local.publicKeyPackage,
      })), /hardware ceremony package/);
      await verifyReceiving({ transport, enrollment, chain, wasm: module, keys, identities, saved,
        left });
      const sign = createSavedSigningTest({ wasm: module, stages: saved, groupKey: left.groupKey,
        signers: [1, 2].map(seat => ({ seat, identity: identities[seat - 1] })) });
      const results = [];
      await sign(transport, enrollment, chain, testSummary,
        (network, result) => results.push([network, result]));
      verifySeparateShares(module, chain, saved);
      assert.deepEqual(results, [
        [chain, "Confirm software seat 1 on the Ledger."],
        [chain, "Confirm software seat 2 on the Ledger."],
        [chain, "Verified all three pairs"],
      ]);
    });
}
