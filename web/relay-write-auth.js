// Relay-write protocol; deployments require an explicit legacy migration and updated clients.
// The relay receives a separate HKDF-derived write key, never the wallet decryption key.
const enc = new TextEncoder();
const DOMAIN = "Zigs_RelayWrite_v1";
const HEX32 = /^[a-f0-9]{64}$/;
const GROUP = /^[a-f0-9]{20}$/;
const bytes = text => {
  if (!HEX32.test(text)) throw new Error("Invalid relay write key");
  return Uint8Array.from(text.match(/../g), value => parseInt(value, 16));
};
const hex = raw => Array.from(new Uint8Array(raw), value => value.toString(16).padStart(2, "0")).join("");
const key = raw => crypto.subtle.importKey("raw", bytes(raw), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const payload = (gid, envelope) => enc.encode(
  `${DOMAIN}\n${gid}\n${envelope.expires}\n${envelope.id}\n${envelope.body}`);

export async function relayWriteKey(secret) {
  if (typeof secret !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new Error("Invalid wallet secret");
  const raw = Uint8Array.from(atob(secret.replaceAll("-", "+").replaceAll("_", "/") + "="), c => c.charCodeAt(0));
  const input = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  raw.fill(0);
  return hex(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256",
    salt: new Uint8Array(), info: enc.encode(DOMAIN) }, input, 256));
}

// New namespace IDs authenticate their initial write key. Existing random IDs need an
// explicit operator migration; silently accepting the first key would let an ID holder squat.
export async function relayNamespace(writeKey) {
  const value = new Uint8Array(enc.encode(DOMAIN).length + 32);
  value.set(enc.encode(DOMAIN)); value.set(bytes(writeKey), enc.encode(DOMAIN).length);
  return hex(await crypto.subtle.digest("SHA-256", value)).slice(0, 20);
}

export async function signedRelayCommand(writeKey, gid, command, now = Date.now()) {
  if (!GROUP.test(gid)) throw new Error("Invalid namespace");
  const body = JSON.stringify(command);
  if (typeof body !== "string" || enc.encode(body).length > 280000) throw new Error("Relay command too large");
  const envelope = { op: "authorized", v: 1, body, expires: Math.floor(now / 1000) + 60,
    id: hex(crypto.getRandomValues(new Uint8Array(32))) };
  envelope.mac = hex(await crypto.subtle.sign("HMAC", await key(writeKey), payload(gid, envelope)));
  return envelope;
}

export async function verifiedRelayCommand(writeKey, gid, envelope, now = Date.now()) {
  const seconds = Math.floor(now / 1000);
  if (!GROUP.test(gid) || envelope?.op !== "authorized" || envelope.v !== 1
    || !Number.isSafeInteger(envelope.expires) || envelope.expires <= seconds
    || envelope.expires > seconds + 90 || typeof envelope.body !== "string"
    || enc.encode(envelope.body).length > 280000 || !HEX32.test(envelope.id) || !HEX32.test(envelope.mac)) {
    throw new Error("Invalid relay authorization");
  }
  if (!await crypto.subtle.verify("HMAC", await key(writeKey), bytes(envelope.mac), payload(gid, envelope))) {
    throw new Error("Invalid relay authorization");
  }
  const command = JSON.parse(envelope.body);
  if (!command || !["set", "update", "acquire", "claim-broadcast", "sol-execution"].includes(command.op)) {
    throw new Error("Invalid relay operation");
  }
  if (command.op !== "claim-broadcast" && (typeof command.path !== "string"
    || !(command.path === `groups/${gid}` || command.path.startsWith(`groups/${gid}/`)))) {
    throw new Error("Invalid relay namespace");
  }
  return command;
}
