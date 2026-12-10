import assert from "node:assert/strict";
import { test } from "node:test";
import {
  makeHardwareDkgBoxKey, openHardwareDkgPacket, sealHardwareDkgPacket,
} from "../hardware/dkg-box.js";

const scope = {
  chain: "zcash",
  sender: 1,
  recipient: 3,
  sequence: 4,
  rosterHash: "42".repeat(32),
  ceremonyId: "43".repeat(32),
  transcriptHash: "44".repeat(32),
};

test("a DKG contribution opens with the intended wallet and peer keys", async () => {
  const [sender, recipient, other] = await Promise.all(
    Array.from({ length: 3 }, () => makeHardwareDkgBoxKey()),
  );
  assert.equal(sender.privateKey.extractable, false);
  assert.equal(recipient.privateKey.extractable, false);
  const contribution = Uint8Array.of(1, 2, 3, 4);
  const packet = await sealHardwareDkgPacket(sender.privateKey, recipient.publicKey, scope,
    contribution);
  const opened = await openHardwareDkgPacket(recipient.privateKey, sender.publicKey, scope, packet);
  assert.deepEqual(opened, contribution);
  await assert.rejects(openHardwareDkgPacket(other.privateKey, sender.publicKey, scope, packet));
  await assert.rejects(openHardwareDkgPacket(recipient.privateKey, other.publicKey, scope, packet));
});

test("packet authentication binds the chain, transcript, pair and round sequence", async () => {
  const [sender, recipient] = await Promise.all(
    Array.from({ length: 2 }, () => makeHardwareDkgBoxKey()),
  );
  const value = Uint8Array.of(1);
  const packet = await sealHardwareDkgPacket(sender.privateKey, recipient.publicKey, scope, value);
  const open = (modified, data = packet) => openHardwareDkgPacket(
    recipient.privateKey, sender.publicKey, { ...scope, ...modified }, data,
  );
  for (const change of [
    { chain: "solana" },
    { rosterHash: "45".repeat(32) },
    { ceremonyId: "46".repeat(32) },
    { transcriptHash: "47".repeat(32) },
    { recipient: 2 },
    { sender: 2 },
    { sender: 3, recipient: 1 },
    { sequence: 5 },
  ]) {
    await assert.rejects(open(change), /failed authentication/);
  }
  const tampered = packet.slice();
  tampered[tampered.length - 1] ^= 1;
  await assert.rejects(open({}, tampered), /failed authentication/);
  await assert.rejects(open({}, tampered.slice(0, 27)), /Invalid hardware ceremony packet/);
});
