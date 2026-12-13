import { readLedgerTestAttempt } from "../../hardware/ledger-app.js";
import {
  beginLedgerPaymentSigning,
  encodePrivateSolanaPaymentBody,
  encodePublicSolanaPaymentBody,
  encodeZcashPaymentBody,
} from "../../hardware/ledger-payment.js";
import {
  createHardwarePaymentProposal,
  verifyHardwarePaymentProposal,
} from "../../hardware/payment-proposal.js";

function solanaGroupHex(stage) {
  return stage.publicKeyPackage.verifying_key;
}

async function sha256Hex(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
}

function solanaPeerShare(wasm, stage, spec, commitMap, nonces) {
  const round = JSON.stringify({
    now: Math.floor(Date.now() / 1000),
    cluster: wasm.sol_wallet_label("devnet", "plain"),
    keyPackage: stage.keyPackage,
    nonces,
    commitments: commitMap,
  });
  return JSON.parse(wasm.sol_plain_sign_share(
    spec.message, spec.intent, spec.pins, spec.chain, round,
  )).share;
}

export async function signLivePublicSolana(context, pair, specOrBuilder) {
  const { wasm, stages, enrollment, peers, transport, walletHash } = context;
  const [first, second] = pair;
  const groupKey = solanaGroupHex(stages[0]);
  const spec = typeof specOrBuilder === "function" ? await specOrBuilder(groupKey) : specOrBuilder;
  const groupKeyHash = await sha256Hex(Uint8Array.fromHex(groupKey));
  const transactionDigest = await sha256Hex(spec.message);
  const signer = { seat: first, identity: peers[first - 1].identity };
  if (second === 2) {
    const review = { path: "public-solana", transactionDigest, groupKeyHash, generation: 1n };
    const approval = await createHardwarePaymentProposal(enrollment, review, pair, signer);
    const nonces = [];
    const commitMap = {};
    for (const stage of stages) {
      await verifyHardwarePaymentProposal(enrollment, approval, review, stage.seat);
      const made = JSON.parse(wasm.sol_nonces(JSON.stringify(stage.keyPackage), spec.plainDigest));
      nonces.push(made);
      commitMap[stage.seat] = made.commitments;
    }
    const pkg = JSON.stringify(commitMap);
    const shares = {};
    for (const [idx, stage] of stages.entries()) {
      shares[stage.seat] = solanaPeerShare(wasm, stage, spec, commitMap, nonces[idx].nonces);
    }
    const signature = wasm.sol_aggregate(
      spec.message, JSON.stringify(stages[0].publicKeyPackage), pkg, JSON.stringify(shares),
    );
    return { pair, signature };
  }
  const status = await readLedgerTestAttempt(transport, "solana");
  if (status.walletHash !== walletHash) throw new Error("The saved wallet changed.");
  const generation = spec.generation ?? (status.generation + 1n);
  const review = { path: "public-solana", transactionDigest, groupKeyHash, generation };
  const approval = await createHardwarePaymentProposal(enrollment, review, pair, signer);
  const body = encodePublicSolanaPaymentBody(spec.upload);
  const attempt = await beginLedgerPaymentSigning(transport, {
    enrollment, approval, review, signer, walletHash, body,
  });
  const stage = stages[first - 1];
  const local = JSON.parse(wasm.sol_nonces(JSON.stringify(stage.keyPackage), spec.plainDigest));
  const commitMap = { [stage.seat]: local.commitments, 3: attempt.commitment };
  const pkg = JSON.stringify(commitMap);
  const localShare = solanaPeerShare(wasm, stage, spec, commitMap, local.nonces);
  const finishCommitment = spec.corruptPeerCommitment ? "00".repeat(69) : local.commitments;
  const [remoteShare] = await attempt.finish(finishCommitment);
  const shares = JSON.stringify({ [stage.seat]: localShare, 3: remoteShare });
  const signature = wasm.sol_aggregate(
    spec.message, JSON.stringify(stage.publicKeyPackage), pkg, shares,
  );
  return { pair, signature, generation };
}

export async function signLiveZcashPayment(context, pair, tip, buildPczt) {
  const { wasm, stages, enrollment, peers, transport, walletHash } = context;
  const [first, second] = pair;
  const stage = stages[first - 1];
  const publicKeys = JSON.stringify(stage.publicKeyPackage);
  const wallet = JSON.parse(wasm.walletCreateV2(publicKeys, "testnet", stage.viewingSeed.toHex()));
  const groupKeyHash = await sha256Hex(Uint8Array.fromHex(wallet.group_verifying_key));
  const pczt = await buildPczt(wallet.orchard_fvk);
  const { sighash, spends } = JSON.parse(wasm.inspect(pczt, wallet.orchard_fvk));
  if (spends.length < 1) throw new Error("Expected at least one spend.");
  const status = await readLedgerTestAttempt(transport, "zcash");
  if (status.walletHash !== walletHash) throw new Error("The saved wallet changed.");
  const generation = status.generation + 1n;
  const review = { path: "shielded-zcash", transactionDigest: sighash, groupKeyHash, generation };
  const signer = { seat: first, identity: peers[first - 1].identity };
  const approval = await createHardwarePaymentProposal(enrollment, review, [first, second], signer);
  const projection = wasm.hardwareZcashReviewProjection(pczt);
  const body = encodeZcashPaymentBody(tip, projection);
  const attempt = await beginLedgerPaymentSigning(transport, {
    enrollment, approval, review, signer, walletHash, body,
  });
  const key = JSON.stringify(stage.keyPackage);
  const local = JSON.parse(wasm.signCommit(pczt, wallet.orchard_fvk, key, tip));
  const localWire = wasm.hardwareSigningWire(
    "encode-commitments", JSON.stringify(local.commitments),
  );
  const remoteCommit = JSON.parse(
    wasm.hardwareSigningWire("decode-commitments", attempt.commitment),
  );
  const commitments = JSON.stringify({ [stage.seat]: local.commitments, 3: remoteCommit });
  const signingPackage = wasm.signPackage(pczt, wallet.orchard_fvk, commitments, 2);
  const localApproval = JSON.stringify({ ...local, sighash });
  const localShares = JSON.parse(
    wasm.signShare(pczt, wallet.orchard_fvk, signingPackage, localApproval, key, stage.seat),
  );
  const [remoteShareWire] = await attempt.finish(localWire);
  const shares = JSON.stringify({
    [stage.seat]: localShares,
    3: JSON.parse(wasm.hardwareSigningWire("decode-shares", remoteShareWire)),
  });
  const signed = JSON.parse(wasm.hardwareZcashAggregate(
    pczt, wallet.orchard_fvk, publicKeys, signingPackage, shares, Uint8Array.from([first, second]),
  ));
  if (signed.signatures.length !== spends.length || typeof signed.signed_pczt !== "string") {
    throw new Error("The live Zcash payment did not receive its verified signature.");
  }
  return { pair: [first, second], actions: signed.signatures.length, generation };
}

async function privateSoftwareSign(wasm, stages, spec, digestBytes) {
  const nonces = [];
  const commitMap = {};
  for (const stage of stages) {
    const made = JSON.parse(wasm.sol_nonces(JSON.stringify(stage.keyPackage), spec.approvalDigest));
    nonces.push(made);
    commitMap[stage.seat] = made.commitments;
  }
  const shares = {};
  for (const [idx, stage] of stages.entries()) {
    shares[stage.seat] = await spec.signShare(
      stage, spec.approvalDigest, commitMap, nonces[idx].nonces,
    );
  }
  return wasm.sol_aggregate(
    digestBytes, JSON.stringify(stages[0].publicKeyPackage),
    JSON.stringify(commitMap), JSON.stringify(shares),
  );
}

export async function signLivePrivateSolana(context, pair, buildSpec) {
  const { wasm, stages, enrollment, peers, transport, walletHash } = context;
  const [first, second] = pair;
  const groupKey = solanaGroupHex(stages[0]);
  const spec = await buildSpec(groupKey, stages[0].viewingSeed.toHex());
  const groupKeyHash = await sha256Hex(Uint8Array.fromHex(groupKey));
  const digestBytes = Uint8Array.fromHex(spec.approvalDigest);
  const signer = { seat: first, identity: peers[first - 1].identity };
  if (second === 2) {
    const review = {
      path: "private-solana", transactionDigest: spec.approvalDigest, groupKeyHash, generation: 1n,
    };
    const approval = await createHardwarePaymentProposal(enrollment, review, pair, signer);
    for (const stage of stages) {
      await verifyHardwarePaymentProposal(enrollment, approval, review, stage.seat);
    }
    return { pair, signature: await privateSoftwareSign(wasm, stages, spec, digestBytes) };
  }
  const status = await readLedgerTestAttempt(transport, "solana");
  if (status.walletHash !== walletHash) throw new Error("The saved wallet changed.");
  const generation = spec.generation ?? (status.generation + 1n);
  const review = {
    path: "private-solana", transactionDigest: spec.approvalDigest, groupKeyHash, generation,
  };
  const approval = await createHardwarePaymentProposal(enrollment, review, pair, signer);
  const body = spec.malformedBody ?? encodePrivateSolanaPaymentBody(spec);
  const attempt = await beginLedgerPaymentSigning(transport, {
    enrollment, approval, review, signer, walletHash, body,
  });
  const stage = stages[first - 1];
  const local = JSON.parse(wasm.sol_nonces(JSON.stringify(stage.keyPackage), spec.approvalDigest));
  const commitMap = { [stage.seat]: local.commitments, 3: attempt.commitment };
  const localShare = await spec.signShare(stage, spec.approvalDigest, commitMap, local.nonces);
  const [remoteShare] = await attempt.finish(local.commitments);
  const shares = JSON.stringify({ [stage.seat]: localShare, 3: remoteShare });
  const signature = wasm.sol_aggregate(
    digestBytes, JSON.stringify(stage.publicKeyPackage), JSON.stringify(commitMap), shares,
  );
  return { pair, signature, generation };
}
