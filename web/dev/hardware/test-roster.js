import {
  beginLedgerTestRoster, createLedgerTestDkg, createLedgerTestViewing, saveLedgerTestWallet,
} from "../../hardware/ledger-app.js";
import { createSavedSigningTest } from "./test-signing.js";
import { rehearseTestSoftwareRecovery } from "./test-recovery.js";
import { makeHardwareDkgBoxKey } from "../../hardware/dkg-box.js";
import { makeRestorableSoftwareIdentity } from "../../hardware/software-identity.js";
import {
  hardwareChainReceiptBytes, hardwareRosterConsentBytes, verifyHardwareChainReceipts,
} from "../../hardware/roster.js";
import { deriveSoftwareReceivingHash } from "../../hardware/software-receiving.js";
import { createSoftwareViewingSession } from "../../hardware/software-viewing.js";
import {
  createSoftwareHardwareDkg, hardwareSoftwareDkgEngine,
} from "../../hardware/software-dkg.js";

const randomId = () => crypto.getRandomValues(new Uint8Array(32)).toHex();

async function makePeer(number) {
  const { identity, seed } = await makeRestorableSoftwareIdentity();
  const [zcash, solana] = await Promise.all([makeHardwareDkgBoxKey(), makeHardwareDkgBoxKey()]);
  return {
    identity, seed, zcash, solana,
    seat: {
      number, kind: "software", identity: identity.publicKey,
      zcashBox: zcash.publicKey, solanaBox: solana.publicKey,
    },
  };
}

export async function makeTestRoster(transport, paired) {
  const peers = await Promise.all([1, 2].map(makePeer));
  const roster = {
    walletId: paired.walletId, zcashCeremony: randomId(), solanaCeremony: randomId(),
    seats: [...peers.map(peer => peer.seat), {
      number: 3, kind: "hardware", identity: paired.identity,
      zcashBox: paired.zcashBox, solanaBox: paired.solanaBox,
    }],
  };
  const draft = await beginLedgerTestRoster(transport, roster, paired);
  const signing = new Map();
  const recovery = new Map();
  return Object.freeze({
    code: draft.code,
    async confirm() {
      const hardware = await draft.review();
      const software = await Promise.all(peers.map(async peer => {
        const seat = peer.seat.number;
        const message = await hardwareRosterConsentBytes(roster, seat);
        const signature = await crypto.subtle.sign("Ed25519", peer.identity.privateKey, message);
        return { seat, signature: new Uint8Array(signature).toHex() };
      }));
      return draft.verify([...software, hardware]);
    },
    async exchange(enrollment, progress, protocol) {
      for (const chain of ["zcash", "solana"]) {
        progress(chain, "Running");
        try {
          const result = await runChain(transport, enrollment, chain, peers, protocol);
          if (protocol >= 8) {
            signing.set(chain, result.sign);
            recovery.set(chain, { wasm: result.wasm, stages: result.stages });
          }
          progress(chain, "Passed");
        } catch (error) {
          progress(chain, "Failed");
          throw error;
        }
      }
    },
    async sign(selection, enrollment, walletHash, progress) {
      for (const [chain, run] of signing) {
        try {
          await run(selection, enrollment, chain, walletHash, progress);
        } catch (error) {
          progress(chain, "Could not verify the signing pairs");
          throw error;
        }
      }
    },
    rehearseRecovery(enrollment) {
      return rehearseTestSoftwareRecovery(enrollment, peers, recovery);
    },
    save(enrollment) {
      return saveLedgerTestWallet(transport, enrollment);
    },
  });
}

async function runChain(transport, enrollment, chain, peers, protocol) {
  const wasm = chain === "zcash" ? await import("../../pkg/zigs_engine.js")
    : await import("../../sol/wasm/sol_wasm.js");
  await wasm.default();
  const engine = hardwareSoftwareDkgEngine(chain, wasm);
  const stages = [];
  const signers = peers.map(peer => ({
    seat: peer.seat.number, identity: peer.identity, peerKey: peer[chain],
  }));
  const [first, second] = signers.map(signer => createSoftwareHardwareDkg({
    enrollment, chain, engine, signer,
    saveLocal(stage) { stages[signer.seat - 1] = stage; },
  }));
  const device = createLedgerTestDkg(transport, enrollment, chain);
  const broadcasts = await Promise.all([first.begin(), second.begin(), device.begin()]);
  const [one, two, hardware] = await Promise.all(
    [first.advance(broadcasts), second.advance(broadcasts), device.advance(broadcasts)],
  );
  const results = await Promise.all([
    first.finish([two[0], hardware[0]]),
    second.finish([one[0], hardware[1]]),
    device.finish([one[1], two[1]]),
  ]);
  if (!results.every(result => result.publicPackageHash === results[0].publicPackageHash)) {
    throw new Error("The three test devices derived different group keys.");
  }
  if (protocol >= 6) {
    await prepareReceiving({ transport, enrollment, chain, wasm, signers, stages, results,
      storeSupported: protocol >= 7, recoverySupported: protocol >= 8 });
  }
  return {
    wasm, stages,
    sign: createSavedSigningTest({ wasm, signers, stages, groupKey: results[0].groupKey }),
  };
}

async function prepareReceiving(input) {
  const { transport, enrollment, chain, wasm, signers, stages, results,
    storeSupported, recoverySupported } = input;
  const dkgTranscript = stages[0].transcriptHash;
  const [first, second] = signers.map((signer, index) => createSoftwareViewingSession({
    enrollment, chain, signer, dkgTranscript,
    async useViewingSeed(seed) {
      const stage = stages[index];
      const hash = await deriveSoftwareReceivingHash(wasm, chain, stage,
        results[index].groupKey, seed);
      if (recoverySupported) stage.viewingSeed = seed.slice();
      return hash;
    },
  }));
  const device = createLedgerTestViewing(transport, enrollment, chain, dkgTranscript);
  const commitments = await Promise.all([first.begin(), second.begin(), device.begin()]);
  const [one, two, hardware] = await Promise.all(
    [first.reveal(commitments), second.reveal(commitments), device.reveal(commitments)],
  );
  const [left, right, confirmed] = await Promise.all([
    first.finish([two[0], hardware[0]]),
    second.finish([one[0], hardware[1]]),
    device.finish([one[1], two[1]]),
  ]);
  if (left !== right || left !== confirmed.receivingAddressesHash) {
    throw new Error("The three test devices derived different receiving addresses.");
  }
  const receipt = { publicPackageHash: results[0].publicPackageHash, receivingAddressesHash: left };
  const signed = await verifyReceiveReceipts(
    enrollment.roster, chain, signers, receipt, confirmed.receipt,
  );
  if (storeSupported) await device.confirm(receipt.publicPackageHash, signed);
  if (recoverySupported) {
    for (const stage of stages) {
      stage.receipt = receipt;
      stage.signatures = signed;
    }
  }
}

async function verifyReceiveReceipts(roster, chain, signers, receipt, hardware) {
  const software = await Promise.all(signers.map(async signer => {
    const { seat, identity } = signer;
    const message = await hardwareChainReceiptBytes(roster, chain, receipt, seat);
    const signature = await crypto.subtle.sign("Ed25519", identity.privateKey, message);
    return { seat, signature: new Uint8Array(signature).toHex() };
  }));
  const all = [...software, hardware];
  if (!await verifyHardwareChainReceipts(roster, chain, receipt, all)) {
    throw new Error("The test receiving address signatures could not be verified.");
  }
  return all;
}
