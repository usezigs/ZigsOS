import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deriveHardwareViewingSeed, hardwareViewingCommitment, hardwareReceivingAddressesHash,
} from "../hardware/viewing-seed.js";

const zcash = {
  chain: "zcash", rosterHash: "42".repeat(32), ceremonyId: "43".repeat(32),
  transcriptHash: "44".repeat(32),
};

test("the viewing key agreement matches the firmware vector and binds the transcript", async () => {
  const reveals = await Promise.all([1, 2, 3].map(async seat => {
    const secret = new Uint8Array(32).fill(seat);
    return { secret, commitment: await hardwareViewingCommitment(zcash, seat, secret) };
  }));
  const seed = await deriveHardwareViewingSeed(zcash, reveals);
  assert.equal(seed.toHex(), "45f83597a27766fd0e658685399dbf60ae01ba11b3df0d0e98934755add27f19");
  await assert.rejects(deriveHardwareViewingSeed(zcash, reveals.slice(0, 2)));
  await assert.rejects(deriveHardwareViewingSeed(zcash, reveals.toReversed()));
  await assert.rejects(deriveHardwareViewingSeed({ ...zcash, chain: "solana" }, reveals));
  await assert.rejects(deriveHardwareViewingSeed({
    ...zcash, transcriptHash: "45".repeat(32),
  }, reveals));
});

test("receiving addresses hash exactly once in chain order", async () => {
  const addresses = ["TestPublic", "TestPrivate"];
  const hash = await hardwareReceivingAddressesHash("solana", addresses);
  assert.equal(hash, "e6b63b6ca78480817e92d0005da3da418a2fa1f84eae60f09b0c0c6a92f269a8");
  assert.notEqual(await hardwareReceivingAddressesHash("solana", addresses.toReversed()), hash);
  await assert.rejects(hardwareReceivingAddressesHash("solana", addresses.slice(0, 1)));
  await assert.rejects(hardwareReceivingAddressesHash("zcash", addresses));
  await assert.rejects(hardwareReceivingAddressesHash("zcash", ["Test\nPublic"]));
});
