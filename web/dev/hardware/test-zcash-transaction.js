import {
  beginLedgerZcashTransactionFixture, readLedgerTestAttempt,
} from "../../hardware/ledger-app.js";
import {
  createHardwarePaymentProposal, verifyHardwarePaymentProposal,
} from "../../hardware/payment-proposal.js";

const tip = 4_500_000;

async function fixtureWallet(wasm, stage) {
  const publicKeys = JSON.stringify(stage.publicKeyPackage);
  const wallet = JSON.parse(wasm.walletCreateV2(publicKeys, "testnet", stage.viewingSeed.toHex()));
  const group = Uint8Array.fromHex(wallet.group_verifying_key);
  const groupKeyHash = new Uint8Array(await crypto.subtle.digest("SHA-256", group)).toHex();
  return { publicKeys, fvk: wallet.orchard_fvk, groupKeyHash };
}

function inspectFixture(wasm, pczt, wallet, generation) {
  const { sighash, spends } = JSON.parse(wasm.inspect(pczt, wallet.fvk));
  if (spends.length !== 1) throw new Error("The fixture must spend one synthetic note.");
  return { path: "shielded-zcash", transactionDigest: sighash,
    groupKeyHash: wallet.groupKeyHash, generation };
}

async function reviewedFixture(context, buildPczt) {
  const { stage, wasm, transport, walletHash, signer, enrollment } = context;
  const wallet = await fixtureWallet(wasm, stage);
  const pczt = await buildPczt(wallet.fvk);
  const status = await readLedgerTestAttempt(transport, "zcash");
  if (status.walletHash !== walletHash) throw new Error("The simulated wallet changed.");
  const review = inspectFixture(wasm, pczt, wallet, status.generation + 1n);
  const pair = [signer.seat, 3];
  const approval = await createHardwarePaymentProposal(enrollment, review, pair, signer);
  const projection = wasm.hardwareZcashReviewProjection(pczt);
  return { ...wallet, pczt, projection, review, pair, approval };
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
  return aggregateFixture(wasm, { pczt, fvk, publicKeys, pair }, software.signingPackage, shares);
}

function aggregateFixture(wasm, payment, signingPackage, shares) {
  const { pczt, fvk, publicKeys, pair } = payment;
  const signed = JSON.parse(wasm.hardwareZcashAggregate(pczt, fvk, publicKeys,
    signingPackage, shares, Uint8Array.from(pair)));
  if (signed.signatures.length !== 1 || typeof signed.signed_pczt !== "string") {
    throw new Error("The synthetic Zcash payment did not receive its reviewed signature.");
  }
  return { pair, actions: signed.signatures.length };
}

/** Exercise the two disposable software seats while the Ledger is offline. */
export async function signSoftwareZcashFixture(context, stages, buildPczt) {
  const { wasm, enrollment, signer } = context;
  const wallets = await Promise.all(stages.map(stage => fixtureWallet(wasm, stage)));
  const pczt = await buildPczt(wallets[0].fvk);
  const pair = stages.map(stage => stage.seat);
  const reviews = wallets.map(wallet => inspectFixture(wasm, pczt, wallet, 1n));
  const record = await createHardwarePaymentProposal(enrollment, reviews[0], pair, signer);
  const rounds = [];
  for (const [index, stage] of stages.entries()) {
    await verifyHardwarePaymentProposal(enrollment, record, reviews[index], stage.seat);
    const key = JSON.stringify(stage.keyPackage);
    const local = JSON.parse(wasm.signCommit(pczt, wallets[index].fvk, key, tip));
    rounds.push({ seat: stage.seat, key, local, fvk: wallets[index].fvk });
  }
  const commitments = Object.fromEntries(rounds.map(r => [r.seat, r.local.commitments]));
  const pkg = wasm.signPackage(pczt, wallets[0].fvk, JSON.stringify(commitments), pair.length);
  const shares = {};
  for (const { seat, key, local, fvk } of rounds) {
    const approval = JSON.stringify({ ...local, sighash: record.scope.transactionDigest });
    shares[seat] = JSON.parse(wasm.signShare(pczt, fvk, pkg, approval, key, seat));
  }
  return aggregateFixture(wasm, { ...wallets[0], pczt, pair }, pkg, JSON.stringify(shares));
}
