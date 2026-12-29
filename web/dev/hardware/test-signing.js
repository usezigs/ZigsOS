import { beginLedgerSavedTestSigning } from "../../hardware/ledger-app.js";
import { hardwareTestCommitmentPair } from "../../hardware/signing-records.js";

async function hardwarePair(input) {
  const { transport, enrollment, chain, groupKey, walletHash, signer, stage, wasm } = input;
  const attempt = await beginLedgerSavedTestSigning(transport, {
    enrollment, chain, groupKey, peer: signer, walletHash,
  });
  let nonce = new wasm.HardwareTestSigner(JSON.stringify(stage.keyPackage), stage.seat);
  try {
    const hardware = await attempt.finish(nonce.commitment().toHex());
    const encoded = hardwareTestCommitmentPair(attempt.pair, hardware.commitments);
    const local = nonce;
    nonce = null;
    const shares = attempt.pair.map(seat => seat === stage.seat
      ? local.finish(encoded).toHex() : hardware.share);
    return { encoded, shares: Uint8Array.fromHex(shares.join("")) };
  } finally {
    nonce?.free();
  }
}

function verify(wasm, stage, encoded, shares) {
  const result = wasm.hardwareTestAggregate(JSON.stringify(stage.publicKeyPackage),
    encoded, shares);
  if (!(result instanceof Uint8Array) || result.length !== 64) {
    throw new Error("The test signing pair did not produce a verified signature");
  }
}

export function proveTestSoftwarePair(wasm, stages) {
  const started = [];
  try {
    for (const stage of stages) {
      started.push(new wasm.HardwareTestSigner(JSON.stringify(stage.keyPackage), stage.seat));
    }
    const pair = stages.map(stage => stage.seat);
    const commitments = started.map(nonce => nonce.commitment().toHex());
    const encoded = hardwareTestCommitmentPair(pair, commitments);
    const shares = Uint8Array.of(...started.shift().finish(encoded),
      ...started.shift().finish(encoded));
    verify(wasm, stages[0], encoded, shares);
  } finally {
    for (const nonce of started) nonce.free();
  }
}

/** Holds only disposable software seats in this tab until it is closed. */
export function createSavedSigningTest({ wasm, signers, stages, groupKey }) {
  return async (transport, enrollment, chain, walletHash, progress) => {
    const input = { transport, enrollment, chain, groupKey, walletHash, wasm };
    for (const [index, signer] of signers.entries()) {
      const stage = stages[index];
      progress(chain, "Confirm software seat " + signer.seat + " on the Ledger.");
      const { encoded, shares } = await hardwarePair({ ...input, signer, stage });
      verify(wasm, stage, encoded, shares);
    }
    proveTestSoftwarePair(wasm, stages);
    progress(chain, "Verified all three pairs");
  };
}
