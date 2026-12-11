// The software seat can restore its own identity from an encrypted seat backup.
const seedHeader = Uint8Array.fromHex("302e020100300506032b657004220420");
const restoreDomain = new TextEncoder().encode("Zigs_HardwareSoftwareIdentityRestore_v1\0");

async function importPrivateKey(seed) {
  if (!(seed instanceof Uint8Array) || seed.length !== 32) {
    throw new Error("Invalid software signing identity");
  }
  const bytes = Uint8Array.of(...seedHeader, ...seed);
  try {
    return await crypto.subtle.importKey("pkcs8", bytes, "Ed25519", false, ["sign"]);
  } finally {
    bytes.fill(0);
  }
}

export async function makeRestorableSoftwareIdentity() {
  const keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  const packet = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
  try {
    if (packet.length !== seedHeader.length + 32
      || !seedHeader.every((byte, i) => byte === packet[i])) {
      throw new Error("Could not prepare the software signing identity");
    }
    const seed = packet.slice(seedHeader.length);
    try {
      const privateKey = await importPrivateKey(seed);
      return { identity: Object.freeze({ publicKey: raw.toHex(), privateKey }), seed };
    } catch (error) {
      seed.fill(0);
      throw error;
    }
  } finally {
    packet.fill(0);
  }
}

export async function restoreSoftwareIdentity(seed, publicHex) {
  const privateKey = await importPrivateKey(seed);
  const bytes = Uint8Array.fromHex(publicHex);
  const publicKey = await crypto.subtle.importKey("raw", bytes, "Ed25519", false, ["verify"]);
  const challenge = Uint8Array.of(...restoreDomain, ...crypto.getRandomValues(new Uint8Array(32)));
  const signed = await crypto.subtle.sign("Ed25519", privateKey, challenge);
  if (!await crypto.subtle.verify("Ed25519", publicKey, signed, challenge)) {
    throw new Error("The backup identity does not match the enrolled software seat");
  }
  return Object.freeze({ publicKey: publicHex, privateKey });
}
