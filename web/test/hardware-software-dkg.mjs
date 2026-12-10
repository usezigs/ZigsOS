import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  createSoftwareHardwareDkg, hardwareSoftwareDkgEngine,
} from "../hardware/software-dkg.js";
import {
  hardwareDkgTranscript, makeHardwareIdentity, signHardwareDkgRecord, verifyHardwareDkgContribution,
} from "../hardware/dkg-records.js";
import {
  makeHardwareDkgBoxKey, openHardwareDkgPacket, sealHardwareDkgPacket,
} from "../hardware/dkg-box.js";
import {
  hardwareRosterBytes, hardwareRosterConsentBytes, verifyHardwareEnrollment,
} from "../hardware/roster.js";
import {
  beginLedgerTestPairing, beginLedgerTestRoster, createLedgerTestDkg,
} from "../hardware/ledger-app.js";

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

function fixtureDkgInstructions(engine, chain, mock) {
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
      const encoded = engine.convert("encode-public-package",
        JSON.stringify(result.public_key_package));
      return new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.fromHex(encoded)));
    },
  };
}

async function pairFixture(engine, chain, mock) {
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
    ...fixtureDkgInstructions(engine, chain, mock),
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

for (const chain of ["zcash", "solana"]) {
  test("two " + chain + " software seats and a synthetic device complete the actual Wasm DKG",
    async () => {
      const [url, bg] = layout[chain];
      const module = await import(url);
      await module.default({ module_or_path: await readFile(new URL(bg, url)) });
      const engine = hardwareSoftwareDkgEngine(chain, module);
      const mock = await setup(chain);
      const { identities, keys } = mock;
      const { transport, enrollment } = await pairFixture(engine, chain, mock);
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
    });
}
