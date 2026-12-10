import { beginLedgerTestRoster } from "../../hardware/ledger-app.js";
import { makeHardwareDkgBoxKey } from "../../hardware/dkg-box.js";
import { makeHardwareIdentity } from "../../hardware/dkg-records.js";
import { hardwareRosterConsentBytes } from "../../hardware/roster.js";

const randomId = () => crypto.getRandomValues(new Uint8Array(32)).toHex();

async function makePeer(number) {
  const identity = await makeHardwareIdentity();
  const [zcash, solana] = await Promise.all([makeHardwareDkgBoxKey(), makeHardwareDkgBoxKey()]);
  return {
    key: identity.privateKey,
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
        const signature = await crypto.subtle.sign("Ed25519", peer.key, message);
        return { seat, signature: new Uint8Array(signature).toHex() };
      }));
      return draft.verify([...software, hardware]);
    },
  });
}
