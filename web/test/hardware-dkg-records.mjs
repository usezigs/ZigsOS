import assert from "node:assert/strict";
import { test } from "node:test";
import { createPrivateKey, createPublicKey } from "node:crypto";
import {
  hardwareDkgTranscript, makeHardwareIdentity, signHardwareDkgRecord, verifyHardwareDkgContribution,
} from "../hardware/dkg-records.js";
import {
  makeHardwareDkgBoxKey, openHardwareDkgPacket, sealHardwareDkgPacket,
} from "../hardware/dkg-box.js";
import { hardwareRosterBytes } from "../hardware/roster.js";

const fill = (n, size = 32) => n.toString(16).padStart(2, "0").repeat(size);
const CHAIN = "zcash";

async function setup() {
  const identities = await Promise.all([1, 2, 3].map(() => makeHardwareIdentity()));
  const zcash = await Promise.all([1, 2, 3].map(() => makeHardwareDkgBoxKey()));
  const roster = {
    walletId: fill(0x20, 10),
    zcashCeremony: fill(0x21),
    solanaCeremony: fill(0x22),
    seats: identities.map((identity, index) => ({
      number: index + 1,
      kind: index === 2 ? "hardware" : "software",
      identity: identity.publicKey,
      zcashBox: zcash[index].publicKey,
      solanaBox: fill(0x30 + index),
    })),
  };
  const broadcasts = await Promise.all(identities.map((identity, index) =>
    signHardwareDkgRecord(identity.privateKey, roster, CHAIN, {
      sender: index + 1, recipient: 0, round: 1, payload: fill(0x42 + index, 135),
    })));
  const transcriptHash = await hardwareDkgTranscript(roster, CHAIN, broadcasts);
  return { roster, identities, zcash, broadcasts, transcriptHash };
}

test("every seat signs the exact ordered hardware ceremony transcript", async () => {
  const { roster, identities, broadcasts, transcriptHash } = await setup();
  assert.equal(identities[0].privateKey.extractable, false);
  assert.match(transcriptHash, /^[a-f0-9]{64}$/);
  await assert.rejects(hardwareDkgTranscript(roster, CHAIN, broadcasts.toReversed()));
  await assert.rejects(hardwareDkgTranscript(roster, CHAIN, broadcasts.slice(0, 2)));
  await assert.rejects(hardwareDkgTranscript(roster, "solana", broadcasts));
  const changed = { ...broadcasts[0], payload: fill(0x51, 135) };
  await assert.rejects(hardwareDkgTranscript(roster, CHAIN, [changed, ...broadcasts.slice(1)]));
  const equivocation = await signHardwareDkgRecord(
    identities[0].privateKey, roster, CHAIN, changed,
  );
  assert.notEqual(await hardwareDkgTranscript(
    roster, CHAIN, [equivocation, ...broadcasts.slice(1)],
  ), transcriptHash);
});

test("the receiving seat verifies the signed transcript and route before decrypting", async () => {
  const { roster, identities, zcash, transcriptHash } = await setup();
  const rosterHash = new Uint8Array(await crypto.subtle.digest("SHA-256",
    hardwareRosterBytes(roster))).toHex();
  const route = {
    chain: CHAIN, sender: 1, recipient: 3, sequence: 2, rosterHash,
    ceremonyId: roster.zcashCeremony, transcriptHash,
  };
  const plaintext = Uint8Array.fromHex(fill(5, 37));
  const ciphertext = await sealHardwareDkgPacket(
    zcash[0].privateKey, zcash[2].publicKey, route, plaintext,
  );
  const record = await signHardwareDkgRecord(identities[0].privateKey, roster, CHAIN, {
    sender: 1, recipient: 3, round: 2, transcriptHash, payload: ciphertext.toHex(),
  });
  const expected = { sender: 1, seat: 3, transcriptHash };
  const authenticated = await verifyHardwareDkgContribution(roster, CHAIN, expected, record);
  const decrypted = await openHardwareDkgPacket(
    zcash[2].privateKey, zcash[0].publicKey, route, authenticated,
  );
  assert.deepEqual(decrypted, plaintext);
  await assert.rejects(verifyHardwareDkgContribution(
    roster, CHAIN, { ...expected, transcriptHash: fill(0x51) }, record,
  ));
  await assert.rejects(verifyHardwareDkgContribution(roster, CHAIN, expected, {
    ...record, payload: fill(0x51, ciphertext.length),
  }));
});

test("the browser transcript matches the device reference", async () => {
  const identities = await Promise.all([1, 2, 3].map(async number => {
    const pkcs8 = Uint8Array.fromHex("302e020100300506032b657004220420" + fill(number));
    const key = createPrivateKey({ key: Buffer.from(pkcs8), format: "der", type: "pkcs8" });
    const spki = createPublicKey(key).export({ format: "der", type: "spki" });
    return {
      publicKey: spki.subarray(-32).toString("hex"),
      privateKey: await crypto.subtle.importKey("pkcs8", pkcs8, "Ed25519", false, ["sign"]),
    };
  }));
  const roster = {
    walletId: fill(0x20, 10), zcashCeremony: fill(0x21), solanaCeremony: fill(0x22),
    seats: identities.map((identity, index) => ({
      number: index + 1, kind: index === 2 ? "hardware" : "software",
      identity: identity.publicKey, zcashBox: fill(4 + index), solanaBox: fill(7 + index),
    })),
  };
  const broadcasts = await Promise.all(identities.map((identity, index) =>
    signHardwareDkgRecord(identity.privateKey, roster, CHAIN, {
      sender: index + 1, recipient: 0, round: 1, payload: fill(0x42 + index, 135),
    })));
  assert.equal(await hardwareDkgTranscript(roster, CHAIN, broadcasts),
    "9d18f01060b7dc0ced7df03960a9abcf746f70b6ad8f2cf8529a9a832240c1e0");
});
