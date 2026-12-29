import {
  hardwareRosterBytes, isAuthorizedHardwareEnrollment, verifyHardwareChainReceipts,
} from "./roster.js";

const phases = new Map([
  ["zcash", { before: "NOT_STARTED", during: "ZEC_DKG_PENDING", after: "ZEC_DKG_VERIFIED" }],
  ["solana", { before: "ZEC_DKG_VERIFIED", during: "SOL_DKG_PENDING", after: "SOL_DKG_VERIFIED" }],
]);

function chainPhase(chain) {
  const phase = phases.get(chain);
  if (!phase) throw new Error("Unknown hardware setup network");
  return phase;
}

/** Keeps provisional setup separate from a wallet whose two chain records were saved. */
export function createHardwareSetup(enrollment) {
  if (!isAuthorizedHardwareEnrollment(enrollment)) {
    throw new Error("Confirm the signing roster before setting up the wallet");
  }
  let phase = "NOT_STARTED";
  let revision = 0;
  let saving = false;
  let walletHash;
  let expectedWalletHash;
  const receipts = {};

  function requirePhase(expected) {
    if (phase !== expected) throw new Error("The hardware setup is in a different phase");
  }

  function begin(chain) {
    const step = chainPhase(chain);
    requirePhase(step.before);
    phase = step.during;
  }

  async function verify(chain, record) {
    const step = chainPhase(chain);
    requirePhase(step.during);
    const attempt = ++revision;
    const { publicPackageHash, receivingAddressesHash } = record.receipt;
    const receipt = Object.freeze({ publicPackageHash, receivingAddressesHash });
    const signatures = Object.freeze(record.signatures.map(({ seat, signature }) =>
      Object.freeze({ seat, signature })));
    if (!await verifyHardwareChainReceipts(enrollment.roster, chain, receipt, signatures)) {
      throw new Error("The hardware setup is missing verified receiving receipts");
    }
    requirePhase(step.during);
    if (attempt !== revision) throw new Error("The hardware setup receipt was superseded");
    receipts[chain] = Object.freeze({ receipt, signatures });
    phase = step.after;
  }

  function snapshot() {
    return Object.freeze({ phase, walletHash, receipts: Object.freeze({ ...receipts }) });
  }

  function abort() {
    if (saving || phase === "BOTH_VERIFIED" || phase === "RECOVERY_REQUIRED") return false;
    phase = "ABORTED";
    delete receipts.zcash;
    delete receipts.solana;
    return true;
  }

  function confirmStored(hash) {
    if (hash !== expectedWalletHash) {
      throw new Error("The saved hardware record differs from the verified setup");
    }
    walletHash = hash;
    phase = "BOTH_VERIFIED";
    return walletHash;
  }

  async function save(expectedHash, write, read) {
    requirePhase("SOL_DKG_VERIFIED");
    if (saving || typeof expectedHash !== "string" || !/^[0-9a-f]{64}$/.test(expectedHash)) {
      throw new Error("The verified wallet record cannot be saved");
    }
    saving = true;
    expectedWalletHash = expectedHash;
    try {
      if (await write() !== expectedHash) {
        throw new Error("The device returned a different hardware wallet record");
      }
      return confirmStored(await read());
    } catch (error) {
      phase = "RECOVERY_REQUIRED";
      if (error?.code === "device-rejected") {
        saving = false;
        phase = "SOL_DKG_VERIFIED";
        abort();
      }
      throw error;
    } finally {
      saving = false;
    }
  }

  async function reconcile(read) {
    requirePhase("RECOVERY_REQUIRED");
    const observed = await read();
    requirePhase("RECOVERY_REQUIRED");
    return confirmStored(observed);
  }

  return Object.freeze({ begin, verify, snapshot, abort, save, reconcile });
}

const summaryDomain = new TextEncoder().encode("Zigs_TestWalletSummary_v1\0");

export async function testWalletSummary(roster, chains) {
  const encoded = hardwareRosterBytes(roster);
  const bytes = new Uint8Array(summaryDomain.length + encoded.length + 128);
  bytes.set(summaryDomain);
  bytes.set(encoded, summaryDomain.length);
  let offset = summaryDomain.length + encoded.length;
  for (const chain of ["zcash", "solana"]) {
    const { publicPackageHash, receivingAddressesHash } = chains[chain].receipt;
    for (const hash of [publicPackageHash, receivingAddressesHash]) {
      bytes.set(Uint8Array.fromHex(hash), offset);
      offset += 32;
    }
  }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
}
