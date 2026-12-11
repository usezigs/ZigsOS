import { saveHardwareSoftwareSeat } from "./app-hardware-seat-store.js";
import { coordinateTestChain } from "./hardware/ceremony-coordinator.js";
import { createRelayCeremonyPeer, runRelaySoftwareSeat, waitForPeer } from "./hardware/ceremony-relay.js";
import {
  readLedgerTestWallet, readLedgerTestWalletProof, saveLedgerTestWallet, verifyLedgerTestWalletProof,
} from "./hardware/ledger-app.js";
import { createHardwareSetup, testWalletSummary } from "./hardware/setup.js";
import { verifyHardwareSigningRecord } from "./hardware/signing-records.js";
import { createSoftwareSetupSeat } from "./hardware/software-setup-seat.js";

const chains = ["zcash", "solana"];
const saveSlot = "solana/saved";
const saveDomain = new globalThis.TextEncoder().encode("Zigs_HardwareTestSoftwareSaved_v1\0");

function saveMessage(enrollment, walletHash, challenge) {
  if (typeof challenge !== "string" || challenge.length !== 64 || !/^[0-9a-f]+$/.test(challenge)) {
    throw new Error("The phone's save challenge is invalid.");
  }
  return Uint8Array.of(...saveDomain, ...Uint8Array.fromHex(enrollment.rosterHash),
    ...Uint8Array.fromHex(walletHash), ...Uint8Array.fromHex(challenge), 2);
}

async function confirmPhoneSave({ enrollment, channel, signal, identity }, walletHash, progress) {
  const challenge = crypto.getRandomValues(new Uint8Array(32)).toHex();
  const message = saveMessage(enrollment, walletHash, challenge);
  const signed = await crypto.subtle.sign("Ed25519", identity.privateKey, message);
  await channel.publish(saveSlot, { walletHash, challenge, signature: new Uint8Array(signed).toHex() });
  progress("waiting-ledger");
  const saved = await waitForPeer(channel, saveSlot, signal);
  const hardware = enrollment.roster.seats.find(member => member.kind === "hardware");
  if (!await verifyLedgerTestWalletProof(hardware.identity, saved, walletHash, challenge)) {
    throw new Error("This phone could not verify the Ledger's saved test wallet.");
  }
}

async function confirmTestWallet({ enrollment, transport, channel, signal }, setup,
  walletHash, progress) {
  progress("waiting-phone-save");
  const phone = await waitForPeer(channel, saveSlot, signal);
  const phoneIdentity = enrollment.roster.seats[1].identity;
  const message = saveMessage(enrollment, walletHash, phone.challenge);
  if (phone.walletHash !== walletHash
    || !await verifyHardwareSigningRecord(phoneIdentity, phone.signature, message)) {
    throw new Error("The phone's protected test wallet could not be verified.");
  }
  signal.throwIfAborted();
  progress("saving-ledger");
  await setup.save(walletHash, () => saveLedgerTestWallet(transport, enrollment),
    () => readLedgerTestWallet(transport));
  signal.throwIfAborted();
  const proof = await readLedgerTestWalletProof(transport, enrollment, walletHash, phone.challenge);
  signal.throwIfAborted();
  await channel.publish(saveSlot, proof);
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
      progress(chain, Object.keys(setup.snapshot().receipts));
      const verified = await runTestChain(context, chain, stages);
      await setup.verify(chain, verified);
    }
    signal.throwIfAborted();
    progress("saving-browser", Object.keys(setup.snapshot().receipts));
    await saveHardwareSoftwareSeat({ seed, chains: stages }, { enrollment, seat, engines });
    const walletHash = await testWalletSummary(enrollment.roster, setup.snapshot().receipts);
    signal.throwIfAborted();
    if (seat === 2) await confirmPhoneSave(context, walletHash, progress);
    else await confirmTestWallet(context, setup, walletHash, progress);
    return walletHash;
  } finally {
    seed.fill(0);
    for (const stage of Object.values(stages)) stage.viewingSeed.fill(0);
  }
}
