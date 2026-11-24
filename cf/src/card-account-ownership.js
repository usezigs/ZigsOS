// Server-side foundations. The service supplies an authenticated session and one
// shared transactional namespace across card owners and payers. No route, provider
// credential, session authentication or WebAuthn implementation lives here.
import { cardAccountLinkMessage, isCardAccountToken, validCardAccountAudience } from "../../web/card-account-link.js";
import { isAddress } from "../../web/sol/plain/guard.js";
import { keyOfBase58 } from "../../web/sol/docs.js";

const LINK_MS = 300_000;
const REVEAL_CHALLENGE_MS = 120_000;
const REVEAL_GRANT_MS = 30_000;
const encode = new TextEncoder();
const validId = (value) => typeof value === "string" && /^[a-z0-9:_-]{1,160}$/i.test(value);
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const digest = async (text) => b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encode.encode(text))));
const badProof = () => new Error("The wallet ownership proof could not be verified. Start a new link.");
const badReveal = () => new Error("Card details require fresh verification for this card.");

async function proofMatches(challenge, signature, verifyWalletSignatureStrict) {
  if (typeof signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(signature)) return false;
  try {
    const bytes = Uint8Array.from(atob(signature.replace(/-/g, "+").replace(/_/g, "/") + "=="), (char) => char.charCodeAt(0));
    if (b64url(bytes) !== signature) return false;
    const publicKey = keyOfBase58(challenge.payer);
    const signatureHex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return !!publicKey && (await verifyWalletSignatureStrict(publicKey,
      encode.encode(cardAccountLinkMessage(challenge)), signatureHex)) === true;
  } catch {
    return false;
  }
}

export function createCardAccountOwnership({ storage, codec, audience, now = Date.now,
  verifyWalletSignatureStrict, verifyRevealAssertion, canRevealCard } = {}) {
  const revealEnabled = typeof verifyRevealAssertion === "function" && typeof canRevealCard === "function";
  if (typeof storage?.transaction !== "function" || typeof codec?.seal !== "function" || typeof codec?.open !== "function"
    || !validCardAccountAudience(audience) || typeof now !== "function" || typeof verifyWalletSignatureStrict !== "function"
    || ((verifyRevealAssertion !== undefined || canRevealCard !== undefined) && !revealEnabled)) {
    throw new Error("Card ownership needs authenticated services and encrypted transactional storage.");
  }

  const context = (...parts) => JSON.stringify(["zigs-card-ownership-v1", audience, ...parts]);
  const keyFor = async (kind, ...parts) => `cards:ownership:v1:${kind}:${await digest(context(kind, ...parts))}`;
  const fresh = (entry) => Number.isSafeInteger(entry?.expiresAt) && now() < entry.expiresAt;

  function authenticated(session) {
    const { ownerId, sessionId } = session ?? {};
    if (!validId(ownerId) || !validId(sessionId)) throw new Error("Sign in to manage the card wallet.");
    return { ownerId, sessionId };
  }

  async function read(tx, key) {
    const value = await tx.get(key);
    if (value == null) return null;
    try {
      const entry = JSON.parse(await codec.open(context(key), value));
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error();
      return entry;
    } catch {
      throw new Error("The protected card account could not be read.");
    }
  }

  async function write(tx, key, entry) {
    const sealed = await codec.seal(context(key), JSON.stringify(entry));
    if (!sealed) throw new Error("The card account could not be protected for storage.");
    await tx.put(key, sealed);
  }

  async function bindingFor(tx, ownerId) {
    const binding = await read(tx, await keyFor("owner", ownerId));
    if (!binding) return null;
    const reverse = isAddress(binding.payer) && await read(tx, await keyFor("payer", binding.payer));
    if (binding.ownerId !== ownerId || !Number.isSafeInteger(binding.linkedAt)
      || reverse?.ownerId !== ownerId || reverse.payer !== binding.payer) {
      throw new Error("The saved card wallet binding could not be verified.");
    }
    return binding;
  }

  async function checkBinding(tx, ownerId, payer) {
    const binding = await bindingFor(tx, ownerId);
    const reverse = await read(tx, await keyFor("payer", payer));
    if ((binding && binding.payer !== payer) || (!binding && reverse)) {
      throw new Error("Restore the original card wallet address to continue.");
    }
    return binding;
  }

  function requireReveal(cardId) {
    if (!revealEnabled || (cardId !== undefined && !validId(cardId))) throw badReveal();
  }

  // Read the active card from the trusted local registry in this transaction.
  // The callback must be read-only and must not contact the issuer.
  async function revealScope(tx, scope, cardId) {
    if (!validId(cardId)) throw badReveal();
    const binding = await bindingFor(tx, scope.ownerId);
    if (!binding) throw badReveal();
    const authorization = Object.freeze({ ...scope, payer: binding.payer, cardId });
    if ((await canRevealCard(authorization, tx)) !== true) throw badReveal();
    return authorization;
  }

  return Object.freeze({
    async beginLink(session, payer) {
      const { ownerId, sessionId } = authenticated(session);
      if (!isAddress(payer)) throw badProof();
      const nonce = randomToken();
      const binding = await digest(context("challenge", ownerId, sessionId, payer, nonce));
      const key = await keyFor("link", ownerId, sessionId);
      return storage.transaction(async (tx) => {
        await checkBinding(tx, ownerId, payer);
        const challenge = Object.freeze({ audience, binding, payer, nonce, expiresAt: now() + LINK_MS });
        cardAccountLinkMessage(challenge);
        await write(tx, key, challenge);
        return challenge;
      });
    },

    async completeLink(session, { nonce, signature } = {}) {
      const { ownerId, sessionId } = authenticated(session);
      if (!isCardAccountToken(nonce)) throw badProof();
      const key = await keyFor("link", ownerId, sessionId);
      return storage.transaction(async (tx) => {
        const challenge = await read(tx, key);
        if (!fresh(challenge) || challenge.nonce !== nonce || challenge.audience !== audience
          || challenge.binding !== await digest(context("challenge", ownerId, sessionId, challenge.payer, nonce))
          || !(await proofMatches(challenge, signature, verifyWalletSignatureStrict)) || !fresh(challenge)) throw badProof();
        const { payer } = challenge;
        const existing = await checkBinding(tx, ownerId, payer);
        const binding = Object.freeze({ ownerId, payer, linkedAt: existing?.linkedAt ?? now() });
        if (!existing) {
          await write(tx, await keyFor("owner", ownerId), binding);
          await write(tx, await keyFor("payer", payer), { ownerId, payer });
        }
        await tx.delete(key);
        return binding;
      });
    },

    async getLink(session) {
      const { ownerId } = authenticated(session);
      const binding = await storage.transaction((tx) => bindingFor(tx, ownerId));
      return binding && Object.freeze({ ownerId, payer: binding.payer, linkedAt: binding.linkedAt });
    },

    async beginReveal(session, cardId) {
      const scope = authenticated(session);
      requireReveal(cardId);
      const key = await keyFor("reveal", scope.ownerId, scope.sessionId);
      return storage.transaction(async (tx) => {
        const { payer } = await revealScope(tx, scope, cardId);
        const challenge = Object.freeze({ audience, cardId, nonce: randomToken(), expiresAt: now() + REVEAL_CHALLENGE_MS });
        await write(tx, key, { ...challenge, payer, state: "challenge" });
        return challenge;
      });
    },

    async authorizeReveal(session, { nonce, assertion } = {}) {
      const scope = authenticated(session);
      requireReveal();
      if (!isCardAccountToken(nonce) || !assertion) throw badReveal();
      const key = await keyFor("reveal", scope.ownerId, scope.sessionId);
      const challenge = await storage.transaction((tx) => read(tx, key));
      if (!fresh(challenge) || challenge.state !== "challenge" || challenge.nonce !== nonce
        || challenge.audience !== audience) throw badReveal();
      const { cardId, payer } = challenge;
      // This dependency verifies origin, challenge, RP ID, UV, credential ownership
      // and signature against the signed-in owner's enrolled passkey on the server.
      if ((await verifyRevealAssertion(Object.freeze({ ...scope, challenge: nonce, audience, cardId, payer, assertion }))) !== true) {
        throw badReveal();
      }
      const grant = randomToken();
      const proof = await digest(context("reveal-grant", grant));
      return storage.transaction(async (tx) => {
        const current = await read(tx, key);
        if (!fresh(current) || current.state !== "challenge" || current.nonce !== nonce
          || current.cardId !== cardId || current.payer !== payer) throw badReveal();
        if ((await revealScope(tx, scope, cardId)).payer !== payer || !fresh(current)) throw badReveal();
        const expiresAt = now() + REVEAL_GRANT_MS;
        await write(tx, key, { state: "grant", cardId, payer, proof, expiresAt });
        return Object.freeze({ cardId, grant, expiresAt });
      });
    },

    async consumeReveal(session, { grant, cardId } = {}) {
      const scope = authenticated(session);
      requireReveal(cardId);
      if (!isCardAccountToken(grant)) throw badReveal();
      const key = await keyFor("reveal", scope.ownerId, scope.sessionId);
      const proof = await digest(context("reveal-grant", grant));
      return storage.transaction(async (tx) => {
        const current = await read(tx, key);
        if (!fresh(current) || current.state !== "grant" || current.cardId !== cardId || current.proof !== proof) {
          throw badReveal();
        }
        const authorization = await revealScope(tx, scope, cardId);
        if (authorization.payer !== current.payer || !fresh(current)) throw badReveal();
        await tx.delete(key);
        return authorization;
      });
    },
  });
}
