import { newRoom, validId, validPk } from "../chat.js";
import { relayNamespace, relayWriteKey } from "../relay-write-auth.js";

const domain = new TextEncoder().encode("Zigs_HardwareSetupInvite_v1\0");
const invitePattern = new RegExp(
  "^#hardware/([0-9a-f]{20})[.]([A-Za-z0-9_-]{43})[.]([0-9a-f]{64})[.]([0-9a-f]{128})$",
);
const policy = Uint8Array.of(1, 2, 3, 1, 2); // Testnet profile, threshold, seats, desktop, phone.
const verified = new WeakSet();

function invalid() {
  return new Error("Open a complete hardware wallet invitation from the desktop.");
}

function secretBytes(secret) {
  const base64 = secret.replaceAll("-", "+").replaceAll("_", "/") + "=";
  const decoded = atob(base64);
  if (btoa(decoded) !== base64) throw invalid();
  return Uint8Array.from(decoded, char => char.charCodeAt(0));
}

function invitationBytes(walletId, secret, desktop) {
  const secretRaw = secretBytes(secret);
  try {
    return Uint8Array.of(...domain, ...policy, ...Uint8Array.fromHex(walletId),
      ...Uint8Array.fromHex(desktop), ...secretRaw);
  } finally { secretRaw.fill(0); }
}

export async function makeHardwareSetupInvite(walletId, identity) {
  if (!validId(walletId) || !validPk(identity?.publicKey)) throw invalid();
  const desktop = identity.publicKey;
  const secret = newRoom().key;
  const bytes = invitationBytes(walletId, secret, desktop);
  try {
    const signed = await crypto.subtle.sign("Ed25519", identity.privateKey, bytes);
    return "#hardware/" + [walletId, secret, desktop, new Uint8Array(signed).toHex()].join(".");
  } finally { bytes.fill(0); }
}

/** An invite is a bearer secret. Keep it in memory until the user accepts or closes setup. */
export async function openHardwareSetupInvite(fragment) {
  const fields = typeof fragment === "string" && invitePattern.exec(fragment);
  if (!fields || fields[0] !== fragment) throw invalid();
  const [, walletId, secret, desktop, signature] = fields;
  const bytes = invitationBytes(walletId, secret, desktop);
  try {
    const key = await crypto.subtle.importKey("raw", Uint8Array.fromHex(desktop),
      "Ed25519", false, ["verify"]);
    if (!await crypto.subtle.verify("Ed25519", key, Uint8Array.fromHex(signature), bytes)) {
      throw invalid();
    }
    const namespace = await relayNamespace(await relayWriteKey(secret));
    if (namespace === walletId) throw invalid();
    const result = Object.freeze({ walletId, desktop, secret, namespace });
    verified.add(result);
    return result;
  } finally { bytes.fill(0); }
}

export function isVerifiedHardwareInvite(invite) {
  return verified.has(invite);
}

export function inviteMatchesHardwareRoster(invite, roster) {
  if (!verified.has(invite) || roster?.walletId !== invite.walletId
    || !Array.isArray(roster.seats) || roster.seats.length !== 3) return false;
  const roles = ["software", "software", "hardware"];
  return roster.seats[0]?.identity === invite.desktop && roles.every((kind, index) => {
    const seat = roster.seats[index];
    return seat?.number === index + 1 && seat.kind === kind;
  });
}
