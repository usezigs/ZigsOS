import { beginLedgerTestRoster, createLedgerTestDkg } from "../../hardware/ledger-app.js";
import { makeHardwareDkgBoxKey } from "../../hardware/dkg-box.js";
import { makeHardwareIdentity } from "../../hardware/dkg-records.js";
import { hardwareRosterConsentBytes } from "../../hardware/roster.js";
import {
  createSoftwareHardwareDkg, hardwareSoftwareDkgEngine,
} from "../../hardware/software-dkg.js";

const randomId = () => crypto.getRandomValues(new Uint8Array(32)).toHex();

async function makePeer(number) {
  const identity = await makeHardwareIdentity();
  const [zcash, solana] = await Promise.all([makeHardwareDkgBoxKey(), makeHardwareDkgBoxKey()]);
  return {
    identity, zcash, solana,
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
    async exchange(enrollment, progress) {
      for (const chain of ["zcash", "solana"]) {
        progress(chain, "Running");
        try {
          await runChain(transport, enrollment, chain, peers);
          progress(chain, "Passed");
        } catch (error) {
          progress(chain, "Failed");
          throw error;
        }
      }
    },
  });
}

async function runChain(transport, enrollment, chain, peers) {
  const wasm = chain === "zcash" ? await import("../../pkg/zigs_engine.js")
    : await import("../../sol/wasm/sol_wasm.js");
  await wasm.default();
  const engine = hardwareSoftwareDkgEngine(chain, wasm);
  const [first, second] = peers.map(peer => createSoftwareHardwareDkg({
    enrollment, chain, engine, saveLocal() {},
    signer: { seat: peer.seat.number, identity: peer.identity, peerKey: peer[chain] },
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
}
