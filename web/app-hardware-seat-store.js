import { engineOffThread } from "./app-engine.js";
import { exclusive } from "./app-kit.js";
import {
  protectedHardwareSeatHeld, putProtectedHardwareSeatHeld, requirePasskeyProtection, takeStored,
} from "./app-keystore.js";
import {
  prepareHardwareSoftwareSeat, sealVerifiedHardwareSeatPayload, verifyHardwareSoftwareSeatPayload,
} from "./hardware/software-seat-backup.js";

function withProtectedStorage(work) {
  return exclusive("secrets", async () => {
    requirePasskeyProtection();
    const stored = await takeStored();
    requirePasskeyProtection();
    return work(stored.secrets);
  }, { requireCrossTab: true });
}

/** Store one local software seat after its two chain key packages and all six receipts verify. */
export async function saveHardwareSoftwareSeat(input, context) {
  const { enrollment, seat } = context;
  const walletId = enrollment.roster.walletId;
  requirePasskeyProtection();
  const payload = await prepareHardwareSoftwareSeat(input, { ...context, walletId });
  const expected = { version: 1, rosterHash: enrollment.rosterHash, payload };
  return withProtectedStorage(async stored => {
    protectedHardwareSeatHeld(walletId, seat, stored);
    if (!await putProtectedHardwareSeatHeld(walletId, seat, expected)) {
      throw new Error("This browser could not save its protected hardware wallet record");
    }
    const readback = await takeStored();
    const saved = protectedHardwareSeatHeld(walletId, seat, readback.secrets);
    if (saved?.rosterHash !== expected.rosterHash || saved.payload !== expected.payload) {
      throw new Error("This browser could not verify its saved hardware wallet record");
    }
    return Object.freeze({ walletId, seat, rosterHash: saved.rosterHash });
  });
}

/** The local record is usable for recovery after unlock and full verification of both chains. */
export function loadHardwareSoftwareSeat({ walletId, seat, engines }) {
  return withProtectedStorage(async stored => {
    const saved = protectedHardwareSeatHeld(walletId, seat, stored);
    if (!saved) return null;
    return verifyHardwareSoftwareSeatPayload(saved.payload,
      { walletId, seat, engines, rosterHash: saved.rosterHash });
  });
}

/** Export only the encrypted recovery envelope for this protected local seat. */
export function exportHardwareSoftwareSeat(scope, passphrase) {
  const { walletId, seat, rosterHash } = scope;
  return withProtectedStorage(async stored => {
    const saved = protectedHardwareSeatHeld(walletId, seat, stored);
    if (!saved || saved.rosterHash !== rosterHash) {
      throw new Error("Open the browser’s saved hardware wallet before exporting its recovery file.");
    }
    await verifyHardwareSoftwareSeatPayload(saved.payload, scope);
    requirePasskeyProtection();
    const sealed = await sealVerifiedHardwareSeatPayload(saved.payload, engineOffThread, passphrase);
    requirePasskeyProtection();
    return sealed;
  });
}
