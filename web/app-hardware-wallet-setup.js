import { saveHardwareSoftwareSeat } from "./app-hardware-seat-store.js";
import { coordinateTestChain } from "./hardware/ceremony-coordinator.js";
import { createRelayCeremonyPeer, runRelaySoftwareSeat, waitForPeer } from "./hardware/ceremony-relay.js";
import { saveLedgerTestWallet, readLedgerTestWallet } from "./hardware/ledger-app.js";
import { createHardwareSetup, testWalletSummary } from "./hardware/setup.js";
import { verifyHardwareSigningRecord } from "./hardware/signing-records.js";
import { createSoftwareSetupSeat } from "./hardware/software-setup-seat.js";

const chains = ["zcash", "solana"];
const saveSlot = "solana/saved";
const saveDomain = new globalThis.TextEncoder().encode("Zigs_HardwareTestSoftwareSaved_v1\0");

function saveMessage(enrollment, walletHash, seat) {
  return Uint8Array.of(...saveDomain, ...Uint8Array.fromHex(enrollment.rosterHash),
    ...Uint8Array.fromHex(walletHash), seat);
}

async function confirmTestWallet({ enrollment, transport, channel, signal, identity, seat },
  setup, walletHash, progress) {
  const message = saveMessage(enrollment, walletHash, 2);
  if (seat === 2) {
    const signed = await crypto.subtle.sign("Ed25519", identity.privateKey, message);
    await channel.publish(saveSlot, { walletHash, signature: new Uint8Array(signed).toHex() });
    progress("waiting-ledger");
    const saved = await waitForPeer(channel, saveSlot, signal);
    if (saved.walletHash !== walletHash) throw new Error("The Ledger saved a different test wallet.");
    return;
  }
  progress("waiting-phone-save");
  const phone = await waitForPeer(channel, saveSlot, signal);
  const phoneIdentity = enrollment.roster.seats[1].identity;
  if (phone.walletHash !== walletHash
    || !await verifyHardwareSigningRecord(phoneIdentity, phone.signature, message)) {
    throw new Error("The phone's protected test wallet could not be verified.");
  }
  signal.throwIfAborted();
  progress("saving-ledger");
  await setup.save(walletHash, () => saveLedgerTestWallet(transport, enrollment),
    () => readLedgerTestWallet(transport));
  signal.throwIfAborted();
  await channel.publish(saveSlot, { walletHash });
}

async function runTestChain(context, chain, stages) {
  const { enrollment, seat, identity, boxes, engines, transport, channel, signal } = context;
  const participant = createSoftwareSetupSeat({
    enrollment, chain, wasm: engines[chain], signer: { seat, identity, peerKey: boxes[chain] },
    saveLocal(record) { stages[chain] = record; },
  });
  try {
    if (seat === 1) {
      const peer = createRelayCeremonyPeer({ channel, chain, signal });
      const { receiving } = await coordinateTestChain({ transport, enrollment, chain,
        protocol: 8, participants: [participant, peer] });
      return receiving;
    }
    await runRelaySoftwareSeat({ channel, chain, participant, signal });
    return stages[chain];
  } finally { participant.discard(); }
}

export async function prepareHardwareTestWallet(context, progress) {
  const { enrollment, engines, seat, seed, signal } = context;
  const setup = createHardwareSetup(enrollment);
  const stages = {};
  try {
    for (const chain of chains) {
      signal.throwIfAborted();
      setup.begin(chain);
      progress(chain);
      const verified = await runTestChain(context, chain, stages);
      await setup.verify(chain, verified);
    }
    signal.throwIfAborted();
    progress("saving-browser");
    await saveHardwareSoftwareSeat({ seed, chains: stages }, { enrollment, seat, engines });
    const walletHash = await testWalletSummary(enrollment.roster, setup.snapshot().receipts);
    signal.throwIfAborted();
    await confirmTestWallet(context, setup, walletHash, progress);
    return walletHash;
  } finally {
    seed.fill(0);
    for (const stage of Object.values(stages)) stage.viewingSeed.fill(0);
  }
}
