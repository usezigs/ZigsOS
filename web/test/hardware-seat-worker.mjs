import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";
import { makeHardwareDkgBoxKey } from "../hardware/dkg-box.js";
import {
  hardwarePairingMatchesRoster, hardwareRosterCode, hardwareRosterConsentBytes,
  verifyHardwareEnrollment,
} from "../hardware/roster.js";
import { verifyLedgerTestPairingEvidence } from "../hardware/ledger-app.js";
import { makeRestorableSoftwareIdentity } from "../hardware/software-identity.js";
import {
  inviteMatchesHardwareRoster, makeHardwareSetupInvite, openHardwareSetupInvite,
} from "../hardware/setup-invite.js";
import { connectHardwareSetupChannel } from "../hardware/setup-channel.js";
import { createSoftwareSetupSeat } from "../hardware/software-setup-seat.js";

const { seat, relayPort } = workerData;
const { identity, seed } = await makeRestorableSoftwareIdentity();
const boxes = {
  zcash: await makeHardwareDkgBoxKey(),
  solana: await makeHardwareDkgBoxKey(),
};
const member = { number: seat, kind: "software", identity: identity.publicKey,
  zcashBox: boxes.zcash.publicKey, solanaBox: boxes.solana.publicKey };
const saved = new Map();
const modules = new Map();
let consent;
let invitation;
let channel;
let setupEngine;
let challenge;
let phonePairing;
let enrollment;
let participant;
let nonce;

function relayRequest(op, path, record) {
  return new Promise(resolve => {
    relayPort.once("message", resolve);
    relayPort.postMessage({ op, path, record });
  });
}

const setupRelay = { doc: path => ({
  async get() {
    const row = await relayRequest("get", path);
    return { exists: !!row, data: () => row };
  },
  set: record => relayRequest("set", path, record),
}) };

async function connectInvite(fragment) {
  invitation = await openHardwareSetupInvite(fragment);
  setupEngine = await engine("zcash");
  channel = await connectHardwareSetupChannel({ invite: invitation, seat,
    db: setupRelay, engine: setupEngine });
}

async function engine(chain) {
  const name = chain === "zcash" ? "../pkg/zigs_engine" : "../sol/wasm/sol_wasm";
  const wasm = await import(name + ".js");
  const path = new URL(name + "_bg.wasm", import.meta.url);
  await wasm.default({ module_or_path: await readFile(path) });
  return wasm;
}

async function checkDamagedSeat(load, storage, key) {
  const { parseVault, open, seal } = await import("../vault.js");
  const original = storage.get("zf-vault");
  const metadata = parseVault(original);
  const tampered = await open(key, metadata);
  const storedSeat = Object.keys(tampered.secrets).find(
    id => id.startsWith("@zigs-hardware-seat-v1:"),
  );
  assert.ok(storedSeat);
  tampered.secrets[storedSeat] = "damaged test seat";
  const sealed = JSON.stringify(await seal(key, metadata, tampered));
  storage.set("zf-vault", sealed);
  await assert.rejects(load, /hardware seat record is unreadable/);
  assert.equal(storage.get("zf-vault"), sealed);
  storage.set("zf-vault", original);
}

async function persistAndUnlock() {
  const { loadRig, storage } = await import("./sol-rig.mjs");
  const { parseVault } = await import("../vault.js");
  await loadRig();
  globalThis.zigs = { use: async () => undefined };
  const keys = await import("../app-keystore.js");
  const { saveHardwareSoftwareSeat, loadHardwareSoftwareSeat } =
    await import("../app-hardware-seat-store.js");
  const prf = crypto.getRandomValues(new Uint8Array(32));
  const authenticator = {
    rawId: crypto.getRandomValues(new Uint8Array(24)),
    getClientExtensionResults: () => ({ prf: { enabled: true, results: { first: prf } } }),
  };
  Object.defineProperty(navigator, "credentials", { configurable: true, value: {
    create: async () => authenticator, get: async () => authenticator,
  } });
  const walletId = enrollment.roster.walletId;
  const engines = Object.fromEntries(modules);
  const scope = { walletId, seat, engines };
  const input = { seed, chains: Object.fromEntries(saved) };
  await assert.rejects(saveHardwareSoftwareSeat(input, { enrollment, seat, engines }),
    /Protect this browser with a passkey/);
  await keys.lockWithPasskey();
  const previous = await saveHardwareSoftwareSeat(input, { enrollment, seat, engines });
  const repeated = await saveHardwareSoftwareSeat(input, { enrollment, seat, engines });
  assert.deepEqual(repeated, previous);
  assert.equal(storage.has("zf-secrets"), false);
  assert.equal(storage.get("zf-vault").includes(seed.toHex()), false);
  keys.setVault(null);
  keys.setLocked(parseVault(storage.get("zf-vault")));
  keys.setSecrets({});
  seed.fill(0);
  saved.clear();
  await assert.rejects(loadHardwareSoftwareSeat(scope), /Protect this browser with a passkey/);
  await keys.unlockVault();
  const restored = await loadHardwareSoftwareSeat(scope);
  assert.equal(restored.seat, seat);
  assert.equal(restored.identity.privateKey.extractable, false);
  await checkDamagedSeat(() => loadHardwareSoftwareSeat(scope), storage, keys.vault.key);
  saved.set("zcash", restored.zcash);
  saved.set("solana", restored.solana);
  prf.fill(0);
  return true;
}

async function phoneRoster() {
  const { roster, pairing, evidence } = await channel.read("roster");
  if (!hardwarePairingMatchesRoster(roster, pairing)
    || !await verifyLedgerTestPairingEvidence(pairing, evidence, challenge)) {
    throw new Error("The Ledger did not answer this phone's setup challenge");
  }
  phonePairing = pairing;
  return roster;
}

const operations = {
  member: () => member,
  async invite(walletId) {
    if (seat !== 1 || invitation) throw new Error("This seat cannot send another invitation");
    const invite = await makeHardwareSetupInvite(walletId, identity);
    await connectInvite(invite);
    return invite;
  },
  async accept(invite) {
    if (seat !== 2 || invitation) throw new Error("This seat cannot accept another invitation");
    await connectInvite(invite);
    challenge = crypto.getRandomValues(new Uint8Array(32)).toHex();
    await channel.publish("member", { member, challenge });
  },
  readSetup: name => channel.read(name),
  publishSetup: (name, value) => channel.publish(name, value),
  async consent(suppliedRoster, confirmedCode) {
    const roster = seat === 1 ? suppliedRoster : await phoneRoster();
    if (consent || !inviteMatchesHardwareRoster(invitation, roster)
      || await hardwareRosterCode(roster) !== confirmedCode
      || Object.keys(member).some(key => member[key] !== roster.seats[seat - 1]?.[key])) {
      throw new Error("The confirmed roster does not match this software seat");
    }
    const message = await hardwareRosterConsentBytes(roster, seat);
    const signature = new Uint8Array(
      await crypto.subtle.sign("Ed25519", identity.privateKey, message),
    ).toHex();
    consent = { seat, signature };
    if (seat === 2) await channel.publish("consent", consent);
    return seat === 1 ? consent : undefined;
  },
  async authorize(value) {
    const { roster, signatures, pairing } = seat === 1 ? value : await channel.read("enrollment");
    if (!consent || enrollment || !inviteMatchesHardwareRoster(invitation, roster)
      || signatures[seat - 1]?.signature !== consent.signature) {
      throw new Error("This software seat did not confirm the requested roster");
    }
    enrollment = await verifyHardwareEnrollment(roster, signatures,
      seat === 1 ? pairing : phonePairing);
    channel.close();
    return enrollment.rosterHash;
  },
  async prepare(chain) {
    if (participant || modules.has(chain) || !enrollment) {
      throw new Error("Cannot restart the same software key exchange");
    }
    const wasm = chain === "zcash" ? setupEngine : await engine(chain);
    modules.set(chain, wasm);
    participant = createSoftwareSetupSeat({ enrollment, chain, wasm,
      signer: { seat, identity, peerKey: boxes[chain] },
      saveLocal(record) { saved.set(chain, record); },
    });
  },
  persist: persistAndUnlock,
  close() {
    participant?.discard();
    participant = undefined;
  },
  commit(chain) {
    if (saved.size !== 2) throw new Error("Complete both test networks before signing");
    const { keyPackage } = saved.get(chain);
    if (nonce) throw new Error("A test signing attempt is already active");
    const wasm = modules.get(chain);
    nonce = new wasm.HardwareTestSigner(JSON.stringify(keyPackage), seat);
    return nonce.commitment().toHex();
  },
  sign(encoded) {
    const ticket = nonce;
    nonce = undefined;
    if (!ticket) throw new Error("The test signing attempt has closed");
    return ticket.finish(encoded).toHex();
  },
  verify(chain, encoded, shares) {
    const { publicKeyPackage } = saved.get(chain);
    const wasm = modules.get(chain);
    return wasm.hardwareTestAggregate(JSON.stringify(publicKeyPackage), encoded, shares).length === 64;
  },
};

const rounds = new Set([
  "beginDkg", "advanceDkg", "finishDkg", "beginViewing", "revealViewing", "finishViewing", "finalize",
]);

parentPort.on("message", async ({ id, method, args }) => {
  try {
    const handler = rounds.has(method) ? participant?.[method]
      : Object.hasOwn(operations, method) && operations[method];
    if (typeof handler !== "function") throw new Error("Unknown software seat operation");
    const result = await handler(...args);
    parentPort.postMessage({ id, result });
  } catch {
    parentPort.postMessage({ id, failed: true });
  }
});
