const DOMAIN = new TextEncoder().encode("Zigs_HardwareDkgBox_v1\0");
const MAX_PAYLOAD_BYTES = 2_048;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const SUITES = new Map([["zcash", 1], ["solana", 2]]);
const HEX32 = /^[a-f0-9]{64}$/;

function field(value) {
  if (typeof value !== "string" || !HEX32.test(value) || value === "0".repeat(64)) {
    throw new Error("Invalid hardware ceremony field");
  }
  return Uint8Array.fromHex(value);
}

function seated(value) {
  return value === 1 || value === 2 || value === 3;
}

function envelope(scope) {
  const suite = SUITES.get(scope.chain);
  if (!suite || !seated(scope.sender) || !seated(scope.recipient)
    || scope.sender === scope.recipient) {
    throw new Error("Invalid hardware ceremony route");
  }
  if (!Number.isInteger(scope.sequence) || scope.sequence < 1 || scope.sequence > 0xffff_ffff) {
    throw new Error("Invalid hardware ceremony sequence");
  }
  const bytes = new Uint8Array(DOMAIN.length + 3 + 4 + 3 * 32);
  bytes.set(DOMAIN);
  bytes.set([suite, scope.sender, scope.recipient], DOMAIN.length);
  const fields = DOMAIN.length + 7;
  new DataView(bytes.buffer).setUint32(DOMAIN.length + 3, scope.sequence);
  bytes.set(field(scope.rosterHash), fields);
  bytes.set(field(scope.ceremonyId), fields + 32);
  bytes.set(field(scope.transcriptHash), fields + 64);
  return bytes;
}

async function encryptionKey(privateKey, peerKey, context, usage) {
  const publicKey = await crypto.subtle.importKey("raw", field(peerKey), "X25519", false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({
    name: "X25519", public: publicKey,
  }, privateKey, 256));
  try {
    const input = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
    const salt = await crypto.subtle.digest("SHA-256", context);
    return await crypto.subtle.deriveKey({
      name: "HKDF", hash: "SHA-256", salt, info: context,
    }, input, { name: "AES-GCM", length: 256 }, false, [usage]);
  } finally {
    secret.fill(0);
  }
}

/** Generate this separately for each chain. This handle is for a software signer. */
export async function makeHardwareDkgBoxKey() {
  const pair = await crypto.subtle.generateKey("X25519", false, ["deriveBits"]);
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  return Object.freeze({ privateKey: pair.privateKey, publicKey: new Uint8Array(raw).toHex() });
}

/** Encrypt a DKG peer contribution to the enrolled recipient. */
export async function sealHardwareDkgPacket(senderKey, recipient, scope, plaintext) {
  if (!(plaintext instanceof Uint8Array) || !plaintext.length
    || plaintext.length > MAX_PAYLOAD_BYTES) {
    throw new Error("Invalid hardware ceremony payload");
  }
  const context = envelope(scope);
  const payload = plaintext.slice();
  try {
    const key = await encryptionKey(senderKey, recipient, context, "encrypt");
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({
      name: "AES-GCM", iv: nonce, additionalData: context, tagLength: TAG_BYTES * 8,
    }, key, payload));
    const packet = new Uint8Array(nonce.length + encrypted.length);
    packet.set(nonce);
    packet.set(encrypted, nonce.length);
    return packet;
  } finally {
    payload.fill(0);
  }
}

/** Decrypt with the enrolled sender's key and the recipient's device-local handle. */
export async function openHardwareDkgPacket(recipientKey, sender, scope, packet) {
  const overhead = NONCE_BYTES + TAG_BYTES;
  if (!(packet instanceof Uint8Array) || packet.length <= overhead
    || packet.length > overhead + MAX_PAYLOAD_BYTES) {
    throw new Error("Invalid hardware ceremony packet");
  }
  const context = envelope(scope);
  const encoded = packet.slice();
  try {
    const key = await encryptionKey(recipientKey, sender, context, "decrypt");
    return new Uint8Array(await crypto.subtle.decrypt({
      name: "AES-GCM", iv: encoded.subarray(0, NONCE_BYTES),
      additionalData: context, tagLength: TAG_BYTES * 8,
    }, key, encoded.subarray(NONCE_BYTES)));
  } catch {
    throw new Error("Hardware ceremony packet failed authentication");
  }
}
