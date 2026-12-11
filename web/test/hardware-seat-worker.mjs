import { readFile } from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";
import { makeHardwareDkgBoxKey } from "../hardware/dkg-box.js";
import {
  hardwareRosterCode, hardwareRosterConsentBytes, verifyHardwareEnrollment,
} from "../hardware/roster.js";
import { makeRestorableSoftwareIdentity } from "../hardware/software-identity.js";
import { createSoftwareSetupSeat } from "../hardware/software-setup-seat.js";

const { seat } = workerData;
const { identity, seed } = await makeRestorableSoftwareIdentity();
seed.fill(0);
const boxes = {
  zcash: await makeHardwareDkgBoxKey(),
  solana: await makeHardwareDkgBoxKey(),
};
const member = { number: seat, kind: "software", identity: identity.publicKey,
  zcashBox: boxes.zcash.publicKey, solanaBox: boxes.solana.publicKey };
const saved = new Map();
const modules = new Map();
let consent;
let enrollment;
let participant;
let nonce;

async function engine(chain) {
  const name = chain === "zcash" ? "../pkg/zigs_engine" : "../sol/wasm/sol_wasm";
  const wasm = await import(name + ".js");
  const path = new URL(name + "_bg.wasm", import.meta.url);
  await wasm.default({ module_or_path: await readFile(path) });
  return wasm;
}

const operations = {
  member: () => member,
  async consent(roster, confirmedCode) {
    if (consent || await hardwareRosterCode(roster) !== confirmedCode
      || Object.keys(member).some(key => member[key] !== roster.seats[seat - 1]?.[key])) {
      throw new Error("The confirmed roster does not match this software seat");
    }
    const message = await hardwareRosterConsentBytes(roster, seat);
    const signature = new Uint8Array(
      await crypto.subtle.sign("Ed25519", identity.privateKey, message),
    ).toHex();
    consent = { seat, signature };
    return consent;
  },
  async authorize(roster, signatures, pairing) {
    if (!consent || enrollment || signatures[seat - 1]?.signature !== consent.signature) {
      throw new Error("This software seat did not confirm the requested roster");
    }
    enrollment = await verifyHardwareEnrollment(roster, signatures, pairing);
    return enrollment.rosterHash;
  },
  async prepare(chain) {
    if (participant || modules.has(chain) || !enrollment) {
      throw new Error("Cannot restart the same software key exchange");
    }
    const wasm = await engine(chain);
    modules.set(chain, wasm);
    participant = createSoftwareSetupSeat({ enrollment, chain, wasm,
      signer: { seat, identity, peerKey: boxes[chain] },
      saveLocal(record) { saved.set(chain, record); },
    });
  },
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
