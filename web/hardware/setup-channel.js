import { relayWriteKey } from "../relay-write-auth.js";
import { isVerifiedHardwareInvite } from "./setup-invite.js";

const domain = "Zigs_HardwareSetupRelay_v1";
const utf8 = new TextEncoder();
const readLimit = 12_288;
const writeLimit = 8_192;
const bootstrap = new Map([
  ["member", 2], ["roster", 1], ["consent", 2], ["enrollment", 1],
]);
const ceremonyStage = new Set([
  "broadcast", "contribution", "key-package", "view-commitment", "view-reveal", "receipt",
  "chain-confirmation", "saved", "recovery-commitment", "recovery-share",
]);

function setupSlot(name, sender) {
  if (bootstrap.has(name)) return bootstrap.get(name) === sender;
  const parts = name.split("/");
  const [chain, phase] = parts;
  return parts.length === 2 && (chain === "zcash" || chain === "solana")
    && ceremonyStage.has(phase);
}

function refusal() {
  return new Error("The hardware setup message could not be verified.");
}

async function setupPath(invite, name, sender) {
  if (typeof name !== "string" || !setupSlot(name, sender)) throw refusal();
  const address = utf8.encode([domain, invite.secret, name, sender].join("\n"));
  try {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", address));
    return "groups/" + invite.namespace + "/hardware-setup/" + digest.toHex();
  } finally { address.fill(0); }
}

function encodePacket(message) {
  if (!message || typeof message !== "object") throw refusal();
  const plain = JSON.stringify(message);
  if (typeof plain !== "string" || utf8.encode(plain).length > writeLimit) throw refusal();
  return plain;
}

function openPacket(engine, invite, path, document) {
  if (!document.exists) return null;
  const { sealed } = document.data() ?? {};
  if (typeof sealed !== "string" || sealed.length > readLimit) throw refusal();
  try {
    const plaintext = engine.secretOpen(invite.secret, domain + "\n" + path, sealed);
    if (typeof plaintext !== "string" || utf8.encode(plaintext).length > writeLimit) {
      throw refusal();
    }
    return plaintext;
  } catch { throw refusal(); }
}

// One open setup channel per namespace in this browser context.
const writeKeys = new Map();

export function hardwareSetupRelayWriteKey(namespace) {
  return writeKeys.get(namespace) ?? null;
}

function requireConnection(db, engine) {
  if (typeof db?.doc !== "function" || typeof engine?.secretSeal !== "function"
    || typeof engine.secretOpen !== "function") {
    throw new Error("The hardware setup connection is unavailable.");
  }
}

/** Carry setup records. The recipient checks roster identities and ceremony signatures. */
export async function connectHardwareSetupChannel({ invite, seat, db, engine }) {
  if (!isVerifiedHardwareInvite(invite) || (seat !== 1 && seat !== 2)) throw refusal();
  requireConnection(db, engine);
  const { namespace } = invite;
  const credential = await relayWriteKey(invite.secret);
  if (writeKeys.has(namespace)) throw new Error("This hardware setup is already open.");
  writeKeys.set(namespace, credential);
  const observed = new Map();
  let active = true;
  let writing = false;

  function requireActive() {
    if (!active) throw new Error("This hardware setup is closed.");
  }

  async function publish(name, message) {
    requireActive();
    if (writing) throw new Error("The previous hardware setup message is still saving.");
    writing = true;
    try {
      const plain = encodePacket(message);
      const path = await setupPath(invite, name, seat);
      requireActive();
      const ref = db.doc(path);
      const old = openPacket(engine, invite, path, await ref.get());
      requireActive();
      if (old === plain) return;
      if (old !== null) throw refusal();
      const sealed = engine.secretSeal(invite.secret, domain + "\n" + path, plain);
      if (typeof sealed !== "string" || sealed.length > readLimit) throw refusal();
      await ref.set({ sealed });
      requireActive();
    } finally { writing = false; }
  }

  async function read(name) {
    requireActive();
    const path = await setupPath(invite, name, 3 - seat);
    requireActive();
    const document = await db.doc(path).get();
    requireActive();
    try {
      const result = openPacket(engine, invite, path, document);
      if (observed.has(path) && observed.get(path) !== result) throw refusal();
      if (result === null) return null;
      const message = JSON.parse(result);
      if (!message || typeof message !== "object") throw refusal();
      observed.set(path, result);
      return message;
    } catch {
      close();
      throw refusal();
    }
  }

  function close() {
    if (!active) return;
    active = false;
    observed.clear();
    writeKeys.delete(namespace);
  }

  return Object.freeze({ publish, read, close });
}
