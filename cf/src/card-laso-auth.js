// Laso identity only. An authenticated Zigs session and a verified Solana payer
// must already exist. This transport neither submits a payment nor refreshes tokens.
import { lasoCardSignIn } from "../../web/card-laso-signin.js";
import { base58Bytes, isAddress, isSignature } from "../../web/sol/plain/guard.js";
import { keyOfBase58 } from "../../web/sol/docs.js";

const ENDPOINT = "https://laso.finance/auth";
const DEADLINE_MS = 7_500;
const MAX_BODY_BYTES = 64 * 1024;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const REFERENCE = /^[a-z0-9:_-]{1,160}$/i;
const REVISION = /^[a-f0-9]{32}$/;
const text = new TextEncoder();
const decoder = () => new TextDecoder("utf-8", { fatal: true });
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const validRef = (value) => typeof value === "string" && REFERENCE.test(value);
const validTime = (value) => Number.isSafeInteger(value) && value >= 0;
const validVersion = (value) => Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;

const messages = {
  scope: "This card wallet could not be verified for the signed-in owner.",
  challenge: "Start a new Laso sign-in and sign the new challenge.",
  unavailable: "Laso sign-in is unavailable. Try again later.",
  credentials: "The Laso session could not be saved securely.",
};

export class LasoCardAuthError extends Error {
  constructor(code) {
    super(messages[code]);
    this.name = "LasoCardAuthError";
    this.code = code;
  }
}

const failure = (code) => new LasoCardAuthError(code);

function decodeHeader(value, max) {
  if (typeof value !== "string" || !value.length || value.length > max || !BASE64.test(value)) throw failure("challenge");
  const raw = atob(value);
  if (btoa(raw) !== value) throw failure("challenge");
  return JSON.parse(decoder().decode(Uint8Array.from(raw, (char) => char.charCodeAt(0))));
}

function discardBody(response) {
  if (response.body) void response.body.cancel().catch(() => {});
}

async function readBody(response) {
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const length = response.headers.get("content-length");
  if (type !== "application/json" || !response.body
    || (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES))) {
    discardBody(response);
    throw failure("credentials");
  }
  const reader = response.body.getReader();
  const decode = decoder();
  let size = 0, json = "", complete = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) throw failure("credentials");
      json += decode.decode(value, { stream: true });
    }
    complete = true;
    return JSON.parse(json + decode.decode());
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function normalizeChallenge(header, payer, at) {
  const envelope = decodeHeader(header, 16_384);
  if (envelope?.x402Version !== 2) throw failure("challenge");
  const { fields, expires: expiresAt } = lasoCardSignIn(envelope.extensions?.["sign-in-with-x"], payer, at);
  const { address, chainId, type, ...info } = fields;
  const challenge = { info, supportedChains: [{ chainId, type }] };
  return { challenge, expiresAt };
}

function sameProof(fields, proof) {
  if (Object.keys(proof).length !== Object.keys(fields).length + 1) return false;
  return Object.entries(fields).every(([name, value]) => name === "resources"
    ? Array.isArray(proof.resources) && proof.resources.length === 1 && proof.resources[0] === value[0]
    : proof[name] === value);
}

export function createLasoCardAuth({ ownership, credentials, storage, codec, verifyWalletSignatureStrict,
  fetchFn = fetch, now = Date.now } = {}) {
  if (typeof ownership?.getLink !== "function" || typeof credentials?.readForService !== "function"
    || typeof credentials?.save !== "function" || typeof storage?.transaction !== "function"
    || typeof codec?.seal !== "function" || typeof codec?.open !== "function"
    || typeof verifyWalletSignatureStrict !== "function" || typeof fetchFn !== "function" || typeof now !== "function") {
    throw new Error("Laso sign-in needs trusted ownership, signature and credential services.");
  }

  async function scope(session) {
    const { ownerId, sessionId } = session ?? {};
    if (!validRef(ownerId) || !validRef(sessionId)) throw failure("scope");
    let link;
    try { link = await ownership.getLink(session); }
    catch { throw failure("scope"); }
    if (link?.ownerId !== ownerId || !isAddress(link.payer)) throw failure("scope");
    const context = JSON.stringify(["zigs-card-laso-signin-v1", ownerId, sessionId, link.payer]);
    const digest = await crypto.subtle.digest("SHA-256", text.encode(context));
    return { payer: link.payer, context, key: `cards:laso:signin:v1:${hex(new Uint8Array(digest))}` };
  }

  async function request(header) {
    let response;
    try {
      response = await fetchFn(ENDPOINT, {
        method: "GET", redirect: "error", credentials: "omit", cache: "no-store",
        referrerPolicy: "no-referrer", signal: AbortSignal.timeout(DEADLINE_MS),
        headers: { accept: "application/json", ...(header ? { "SIGN-IN-WITH-X": header } : {}) },
      });
    } catch {
      throw failure("unavailable");
    }
    if (response.redirected || (response.url && response.url !== ENDPOINT)) {
      discardBody(response);
      throw failure("unavailable");
    }
    return response;
  }

  return Object.freeze({
    async begin(session) {
      const account = await scope(session);
      const response = await request();
      if (response.status !== 402) {
        discardBody(response);
        throw failure("unavailable");
      }
      discardBody(response);
      try {
        const age = response.headers.get("age");
        if (age !== null && !/^0+$/.test(age)) throw failure("challenge");
        const pending = normalizeChallenge(response.headers.get("payment-required"), account.payer, now());
        const revision = hex(crypto.getRandomValues(new Uint8Array(16)));
        const sealed = await codec.seal(account.context, JSON.stringify({ ...pending, revision }));
        if (!sealed) throw failure("challenge");
        await storage.transaction((tx) => tx.put(account.key, sealed));
        return Object.freeze(pending);
      } catch {
        throw failure("challenge");
      }
    },

    async exchange(session, header) {
      const account = await scope(session);
      let revision, expiresAt;
      try {
        const proof = decodeHeader(header, 4096);
        if (!isSignature(proof?.signature) || proof.address !== account.payer) throw failure("challenge");
        const sealed = await storage.transaction((tx) => tx.get(account.key));
        if (!sealed) throw failure("challenge");
        const pending = JSON.parse(await codec.open(account.context, sealed));
        const { fields, message, expires } = lasoCardSignIn(pending.challenge, account.payer, now());
        expiresAt = expires;
        revision = pending.revision;
        if (typeof revision !== "string" || !REVISION.test(revision) || expires !== pending.expiresAt || !sameProof(fields, proof)
          || (await verifyWalletSignatureStrict(keyOfBase58(account.payer), text.encode(message),
            hex(base58Bytes(proof.signature)))) !== true) throw failure("challenge");
      } catch {
        throw failure("challenge");
      }

      let version;
      try {
        const pair = await credentials.readForService(session, account.payer);
        version = pair?.version ?? 0;
        if (!validVersion(version)) throw failure("credentials");
      } catch {
        throw failure("credentials");
      }

      try {
        await storage.transaction(async (tx) => {
          const sealed = await tx.get(account.key);
          const pending = sealed && JSON.parse(await codec.open(account.context, sealed));
          const at = now();
          if (!validTime(at) || at >= expiresAt || pending?.revision !== revision) throw failure("challenge");
          await tx.delete(account.key);
        });
      } catch {
        throw failure("challenge");
      }
      if (now() >= expiresAt) throw failure("challenge");

      const response = await request(header);
      if (response.status !== 200) {
        discardBody(response);
        throw failure(response.status === 402 ? "challenge" : "unavailable");
      }

      try {
        const result = await readBody(response);
        const userIdOk = result?.user_id === account.payer
          || result?.user_id === account.payer.toLowerCase();
        if (!userIdOk || !result.auth) throw failure("credentials");
        const { id_token, refresh_token, expires_in } = result.auth;
        const responsePair = { user_id: result.user_id, auth: { id_token, refresh_token, expires_in } };
        const saved = await credentials.save(session, { payer: account.payer, expectedVersion: version, response: responsePair });
        if (saved?.version !== version + 1 || !validTime(saved.expiresAt) || saved.expiresAt <= now()) throw failure("credentials");
        return Object.freeze({ version: saved.version, expiresAt: saved.expiresAt });
      } catch {
        throw failure("credentials");
      }
    },
  });
}
