import {
  beginLedgerTestRoster, readLedgerAppInfo,
  readLedgerTestWallet, saveLedgerTestWallet,
} from "../../hardware/ledger-app.js";
import {
  signLivePrivateSolana, signLivePublicSolana, signLiveZcashPayment,
} from "./test-live-payments.js";
import { signSimulatedZcash, signSoftwareZcashFixture } from "./test-zcash-transaction.js";
import { createSavedSigningTest } from "./test-signing.js";
import { rehearseTestSoftwareRecovery } from "./test-recovery.js";
import { makeHardwareDkgBoxKey } from "../../hardware/dkg-box.js";
import { makeRestorableSoftwareIdentity } from "../../hardware/software-identity.js";
import { hardwareRosterConsentBytes } from "../../hardware/roster.js";
import { createHardwareSetup, testWalletSummary } from "../../hardware/setup.js";
import { createSoftwareSetupSeat } from "../../hardware/software-setup-seat.js";

import { coordinateTestChain } from "../../hardware/ceremony-coordinator.js";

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
  return createTestSetup(transport, draft, peers, roster);
}

async function confirmTestRoster(draft, roster, peers) {
  const hardware = await draft.review();
  const software = await Promise.all(peers.map(async peer => {
    const seat = peer.seat.number;
    const message = await hardwareRosterConsentBytes(roster, seat);
    const signature = await crypto.subtle.sign("Ed25519", peer.identity.privateKey, message);
    return { seat, signature: new Uint8Array(signature).toHex() };
  }));
  return draft.verify([...software, hardware]);
}

function createTestSetup(transport, draft, peers, roster) {
  const signing = new Map();
  const recovery = new Map();
  let setup;
  let activeEnrollment;

  return Object.freeze({
    code: draft.code,
    async confirm() {
      activeEnrollment = await confirmTestRoster(draft, roster, peers);
      setup = createHardwareSetup(activeEnrollment);
      return activeEnrollment;
    },
    snapshot() { return setup.snapshot(); },
    abort() { discardTestSetup({ setup, signing, recovery, peers }); },
    async exchange(enrollment, progress, protocol) {
      if (enrollment !== activeEnrollment) throw new Error("The confirmed test roster changed");
      const context = { transport, enrollment, peers, protocol, setup };
      for (const chain of ["zcash", "solana"]) {
        try {
          if (protocol >= 6) setup.begin(chain);
          progress(chain, "Running");
          const result = await runChain(context, chain);
          if (protocol >= 8) {
            signing.set(chain, result.sign);
            recovery.set(chain, { wasm: result.wasm, stages: result.stages });
          }
          progress(chain, "Passed");
        } catch (error) {
          progress(chain, "Failed");
          discardTestSetup({ setup, signing, recovery, peers });
          // This read also drops any provisional setup remaining in the test app.
          await readLedgerAppInfo(transport).catch(() => {});
          throw error;
        }
      }
    },
    async sign(selection, enrollment, walletHash, progress) {
      if (enrollment !== activeEnrollment || setup.snapshot().walletHash !== walletHash
        || !walletHash) throw new Error("Verify the saved test wallet before signing");
      for (const [chain, run] of signing) {
        try {
          await run(selection, enrollment, chain, walletHash, progress);
        } catch (error) {
          progress(chain, "Could not verify the signing pairs");
          throw error;
        }
      }
    },
    async signSimulatedZcash(enrollment, pair, buildPczt) {
      const { walletHash } = setup.snapshot();
      if (enrollment !== activeEnrollment || !walletHash) {
        throw new Error("Verify the saved test wallet before signing the simulated payment");
      }
      const { wasm, stages } = recovery.get("zcash");
      const [first, second] = pair;
      if (pair.length !== 2 || ![1, 2].includes(first) || ![2, 3].includes(second)
        || first >= second) throw new Error("Choose two enrolled signing devices");
      const signer = { seat: first, identity: peers[first - 1].identity };
      const context = { enrollment, signer, wasm };
      if (second === 2) return signSoftwareZcashFixture(context, stages, buildPczt);
      return signSimulatedZcash({ ...context, transport, walletHash, stage: stages[first - 1] },
        buildPczt);
    },
    signLivePublicSolana(enrollment, pair, spec) {
      return signLivePublicSolana(liveContext({ setup, activeEnrollment, enrollment,
        recovery, chain: "solana", peers, transport }), pair, spec);
    },
    signLivePrivateSolana(enrollment, pair, buildSpec) {
      return signLivePrivateSolana(liveContext({ setup, activeEnrollment, enrollment,
        recovery, chain: "solana", peers, transport }), pair, buildSpec);
    },
    signLiveZcash(enrollment, pair, tip, buildPczt) {
      return signLiveZcashPayment(liveContext({ setup, activeEnrollment, enrollment,
        recovery, chain: "zcash", peers, transport }), pair, tip, buildPczt);
    },
    rehearseRecovery(enrollment) {
      if (enrollment !== activeEnrollment || !setup.snapshot().walletHash) {
        throw new Error("Verify the saved test wallet before rehearsing recovery");
      }
      return rehearseTestSoftwareRecovery(enrollment, peers, recovery);
    },
    async save(enrollment) {
      if (enrollment !== activeEnrollment) throw new Error("The confirmed test roster changed");
      const hash = await testWalletSummary(enrollment.roster, setup.snapshot().receipts);
      try {
        return await setup.save(hash, () => saveLedgerTestWallet(transport, enrollment),
          () => readLedgerTestWallet(transport));
      } catch (error) {
        if (setup.snapshot().phase === "ABORTED") {
          discardTestSetup({ setup, signing, recovery, peers });
        }
        throw error;
      }
    },
    reconcile(selection) {
      return setup.reconcile(() => readLedgerTestWallet(selection));
    },
  });
}

function liveContext({ setup, activeEnrollment, enrollment, recovery, chain, peers, transport }) {
  const { walletHash } = setup.snapshot();
  if (enrollment !== activeEnrollment || !walletHash) throw new Error("Save test wallet first");
  const { wasm, stages } = recovery.get(chain);
  return { wasm, stages, enrollment, peers, transport, walletHash };
}

function discardTestSetup({ setup, signing, recovery, peers }) {
  if (setup && !setup.abort()) return;
  for (const result of recovery.values()) clearStages(result.stages);
  signing.clear();
  recovery.clear();
  for (const peer of peers) peer.seed.fill(0);
  peers.length = 0;
}

function clearStages(stages) {
  for (const stage of stages) {
    stage.viewingSeed?.fill(0);
  }
  stages.length = 0;
}


async function runChain(context, chain) {
  const stages = [];
  try {
    const result = await prepareChain({ ...context, stages }, chain);
    if (result.receiving) await context.setup.verify(chain, result.receiving);
    return result;
  } catch (error) {
    clearStages(stages);
    throw error;
  }
}

async function prepareChain({ transport, enrollment, peers, protocol, stages }, chain) {
  const wasm = chain === "zcash" ? await import("../../pkg/zigs_engine.js")
    : await import("../../sol/wasm/sol_wasm.js");
  await wasm.default();
  const signers = peers.map(peer => ({
    seat: peer.seat.number, identity: peer.identity, peerKey: peer[chain],
  }));
  const participants = signers.map(signer => createSoftwareSetupSeat({
    enrollment, chain, wasm, signer,
    saveLocal(stage) {
      if (protocol >= 8) stages[signer.seat - 1] = stage;
      else stage.viewingSeed.fill(0);
    },
  }));
  try {
    const result = await coordinateTestChain({ transport, enrollment, chain, protocol,
      participants });
    const sign = createSavedSigningTest({ wasm, signers, stages, groupKey: result.groupKey });
    return { wasm, stages, receiving: result.receiving, sign };
  } finally {
    participants.forEach(participant => participant.discard());
  }
}
