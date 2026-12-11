import assert from "node:assert/strict";
import { test } from "node:test";
import {
  makeRestorableSoftwareIdentity, restoreSoftwareIdentity,
} from "../hardware/software-identity.js";

test("restores only the matching software identity as a nonextractable signing key", async () => {
  const { identity, seed } = await makeRestorableSoftwareIdentity();
  try {
    assert.equal(identity.privateKey.extractable, false);
    await assert.rejects(crypto.subtle.exportKey("pkcs8", identity.privateKey),
      { name: "InvalidAccessError" });
    const restored = await restoreSoftwareIdentity(seed, identity.publicKey);
    assert.equal(restored.publicKey, identity.publicKey);
    assert.equal(restored.privateKey.extractable, false);
    const changed = seed.slice();
    changed[0] ^= 1;
    await assert.rejects(restoreSoftwareIdentity(changed, identity.publicKey), /enrolled/);
    changed.fill(0);
  } finally {
    seed.fill(0);
  }
});
