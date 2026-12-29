import { hardwareChainReceiptBytes, verifyHardwareChainReceipts } from "./roster.js";
import { createSoftwareHardwareDkg, hardwareSoftwareDkgEngine } from "./software-dkg.js";
import { deriveSoftwareReceivingHash } from "./software-receiving.js";
import { createSoftwareViewingSession } from "./software-viewing.js";

async function signReceipt(roster, chain, receipt, signer) {
  const { seat, identity } = signer;
  const message = await hardwareChainReceiptBytes(roster, chain, receipt, seat);
  const bytes = await crypto.subtle.sign("Ed25519", identity.privateKey, message);
  return Object.freeze({ seat, signature: new Uint8Array(bytes).toHex() });
}

/** Run in the browser that owns this seat. The transport receives signed public records only. */
export function createSoftwareSetupSeat({ enrollment, chain, signer, wasm, saveLocal }) {
  const { roster } = enrollment;
  const { seat } = signer;
  let dkg;
  let stage;
  let viewing;
  let receiving;
  let active = true;
  let setupKeys = createSoftwareHardwareDkg({ enrollment, chain, signer,
    engine: hardwareSoftwareDkgEngine(chain, wasm),
    saveLocal(local) { if (active) stage = local; } });
  function requireActive() {
    if (!active) throw new Error("This software setup seat has closed");
  }

  function discard() {
    active = false;
    setupKeys = undefined;
    viewing?.abort();
    stage?.viewingSeed?.fill(0);
    stage = undefined;
    viewing = undefined;
    dkg = undefined;
    receiving = undefined;
  }

  async function whileActive(operation, ...args) {
    requireActive();
    if (!operation) throw new Error("Start the local receiving-address check first");
    const result = await operation(...args);
    requireActive();
    return result;
  }

  async function finishDkg(records) {
    requireActive();
    const result = await setupKeys.finish(records);
    requireActive();
    dkg = result;
    return Object.freeze({ ...dkg, transcriptHash: stage.transcriptHash });
  }

  function beginViewing() {
    requireActive();
    if (!stage || !dkg || viewing) throw new Error("Finish the local key exchange first");
    viewing = createSoftwareViewingSession({ enrollment, chain, signer,
      dkgTranscript: stage.transcriptHash,
      async useViewingSeed(seed) {
        const hash = await deriveSoftwareReceivingHash(wasm, chain, stage, dkg.groupKey, seed);
        requireActive();
        stage.viewingSeed = seed.slice();
        return hash;
      },
    });
    return whileActive(viewing.begin);
  }

  async function finishViewing(records) {
    requireActive();
    if (!viewing) throw new Error("Start the local receiving-address check first");
    const receivingAddressesHash = await viewing.finish(records);
    requireActive();
    const receipt = Object.freeze({ publicPackageHash: dkg.publicPackageHash,
      receivingAddressesHash });
    const proof = await signReceipt(roster, chain, receipt, signer);
    requireActive();
    receiving = Object.freeze({ receipt, proof });
    return receiving;
  }

  async function finalize(proofs) {
    requireActive();
    if (!receiving) throw new Error("Verify the local receiving addresses before saving");
    const signatures = proofs.map(({ seat, signature }) => ({ seat, signature }));
    const { receipt } = receiving;
    if (signatures[seat - 1]?.signature !== receiving.proof.signature
      || !await verifyHardwareChainReceipts(roster, chain, receipt, signatures)) {
      throw new Error("All three seats must verify the same receiving addresses");
    }
    requireActive();
    active = false;
    const saved = { ...stage, viewingSeed: stage.viewingSeed.slice(), receipt, signatures };
    try {
      await saveLocal(saved);
    } catch (error) {
      saved.viewingSeed.fill(0);
      throw error;
    } finally {
      discard();
    }
  }

  return Object.freeze({
    beginDkg: () => whileActive(setupKeys?.begin),
    advanceDkg: records => whileActive(setupKeys?.advance, records),
    finishDkg, beginViewing,
    revealViewing: records => whileActive(viewing?.reveal, records),
    finishViewing, finalize, discard,
  });
}
