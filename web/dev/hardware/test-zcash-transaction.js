import {
  beginLedgerZcashTransactionFixture, readLedgerTestAttempt,
} from "../../hardware/ledger-app.js";
import { createHardwarePaymentProposal } from "../../hardware/payment-proposal.js";

const tip = 4_500_000;

async function reviewedFixture(context, buildPczt) {
  const { stage, wasm, transport, walletHash, signer, enrollment } = context;
  const publicKeys = JSON.stringify(stage.publicKeyPackage);
  const wallet = JSON.parse(wasm.walletCreateV2(publicKeys, "testnet", stage.viewingSeed.toHex()));
  const fvk = wallet.orchard_fvk;
  const pczt = await buildPczt(fvk);
  const projection = wasm.hardwareZcashReviewProjection(pczt);
  const { sighash, spends } = JSON.parse(wasm.inspect(pczt, fvk));
  if (spends.length !== 1) throw new Error("The fixture must spend one synthetic note.");
  const group = Uint8Array.fromHex(wallet.group_verifying_key);
  const groupKeyHash = new Uint8Array(await crypto.subtle.digest("SHA-256", group)).toHex();
  const status = await readLedgerTestAttempt(transport, "zcash");
  if (status.walletHash !== walletHash) throw new Error("The simulated wallet changed.");
  const review = { path: "shielded-zcash", transactionDigest: sighash, groupKeyHash,
    generation: status.generation + 1n };
  const pair = [signer.seat, 3];
  const approval = await createHardwarePaymentProposal(enrollment, review, pair, signer);
  return { publicKeys, fvk, pczt, projection, review, pair, approval };
}

function prepareSoftwareFixture(wasm, reviewed, stage, hardwareCommitment) {
  const { pczt, fvk, review, pair } = reviewed;
  const key = JSON.stringify(stage.keyPackage);
  const local = JSON.parse(wasm.signCommit(pczt, fvk, key, tip));
  const encode = wasm.hardwareSigningWire;
  const commitment = encode("encode-commitments", JSON.stringify(local.commitments));
  const remoteCommitments = JSON.parse(encode("decode-commitments", hardwareCommitment));
  const commitments = JSON.stringify({ [stage.seat]: local.commitments, 3: remoteCommitments });
  const signingPackage = wasm.signPackage(pczt, fvk, commitments, pair.length);
  const approval = JSON.stringify({ ...local, sighash: review.transactionDigest });
  const shares = wasm.signShare(pczt, fvk, signingPackage, approval, key, stage.seat);
  return { signingPackage, shares: JSON.parse(shares), commitment };
}

/** Exercise only the transaction fixture that the test firmware recognizes as synthetic. */
export async function signSimulatedZcash(context, buildPczt) {
  const { transport, stage, wasm } = context;
  const payment = await reviewedFixture(context, buildPczt);
  const { pczt, fvk, projection, review, approval, publicKeys, pair } = payment;
  let attempt;
  try {
    attempt = await beginLedgerZcashTransactionFixture(transport, { ...context,
      projection, review, approval });
  } finally { projection.fill(0); }
  const software = prepareSoftwareFixture(wasm, payment, stage, attempt.commitment);
  const remote = await attempt.finish(software.commitment);
  const shares = JSON.stringify({ [stage.seat]: software.shares,
    3: JSON.parse(wasm.hardwareSigningWire("decode-shares", remote)) });
  const signed = JSON.parse(wasm.hardwareZcashAggregate(pczt, fvk, publicKeys,
    software.signingPackage, shares, Uint8Array.from(pair)));
  if (signed.signatures.length !== 1 || typeof signed.signed_pczt !== "string") {
    throw new Error("The synthetic Zcash payment did not receive its reviewed signature.");
  }
  return { seat: stage.seat, actions: signed.signatures.length };
}
