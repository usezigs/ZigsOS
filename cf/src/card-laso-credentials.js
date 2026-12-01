// Internal storage for trusted issuer service callers. The caller authenticates
// the session, serializes provider refresh, and keeps this API off browser routes.
import { isAddress } from "../../web/sol/plain/guard.js";

const encode = new TextEncoder();
const ownerId = (value) => typeof value === "string" && /^[a-z0-9:_-]{1,160}$/i.test(value);
const tokenVersion = (value) => Number.isSafeInteger(value) && value >= 0;
const idToken = (value) => typeof value === "string" && value.length <= 16_384
  && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
const refreshToken = (value) => typeof value === "string" && value.length <= 4096
  && /^[A-Za-z0-9._~+/-]+=*$/.test(value);
const invalidPair = () => new Error("Laso did not return credentials for this card wallet.");

function normalize(response, payer, userId, instant) {
  if (response?.user_id !== payer && response?.user_id !== userId) throw invalidPair();
  const auth = response.auth ?? response;
  const { id_token, refresh_token, expires_in } = auth;
  const seconds = typeof expires_in === "string" && /^[1-9][0-9]{0,12}$/.test(expires_in)
    ? Number(expires_in) : expires_in;
  const expiresAt = instant + (Number.isSafeInteger(seconds) ? seconds * 1000 : NaN);
  if (!idToken(id_token) || !refreshToken(refresh_token) || !Number.isSafeInteger(instant)
    || instant < 0 || !Number.isSafeInteger(expiresAt) || expiresAt <= instant) throw invalidPair();
  return { idToken: id_token, refreshToken: refresh_token, expiresAt };
}

export function createCardLasoCredentials({ storage, codec, ownership, now = Date.now } = {}) {
  if (typeof storage?.transaction !== "function" || typeof codec?.seal !== "function"
    || typeof codec?.open !== "function" || typeof ownership?.getLink !== "function" || typeof now !== "function") {
    throw new Error("Laso credentials need verified card ownership and encrypted transactional storage.");
  }

  async function scope(session, payer) {
    if (!isAddress(payer)) throw invalidPair();
    const link = await ownership.getLink(session);
    if (!ownerId(link?.ownerId) || link.payer !== payer) throw invalidPair();
    // Laso identifies the account by the lowercased wallet address. Scope the
    // lookup to that identity and the encryption to the exact payer and owner.
    const userId = payer.toLowerCase();
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", encode.encode(userId)));
    const key = "cards:laso:v1:" + Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return { ownerId: link.ownerId, payer, userId, key,
      context: JSON.stringify(["zigs-card-laso-credentials-v1", key, link.ownerId, payer]) };
  }

  async function read(tx, account) {
    const ciphertext = await tx.get(account.key);
    if (ciphertext == null) return null;
    try {
      const entry = JSON.parse(await codec.open(account.context, ciphertext));
      if (entry?.ownerId !== account.ownerId || entry.payer !== account.payer || entry.userId !== account.userId
        || !tokenVersion(entry.version) || entry.version === 0 || !Number.isSafeInteger(entry.expiresAt)
        || entry.expiresAt <= 0 || !idToken(entry.idToken) || !refreshToken(entry.refreshToken)) throw new Error();
      return entry;
    } catch {
      throw new Error("The protected Laso credentials could not be verified.");
    }
  }

  return Object.freeze({
    async save(session, { payer, expectedVersion, response } = {}) {
      if (!tokenVersion(expectedVersion) || expectedVersion >= Number.MAX_SAFE_INTEGER) throw invalidPair();
      const account = await scope(session, payer);
      const pair = normalize(response, account.payer, account.userId, now());
      return storage.transaction(async (tx) => {
        const current = await read(tx, account);
        if ((current?.version ?? 0) !== expectedVersion) {
          throw new Error("Laso credentials already changed. Read the current version before refreshing again.");
        }
        const version = expectedVersion + 1;
        const entry = { ...pair, version, ownerId: account.ownerId, payer, userId: account.userId };
        let sealed;
        try {
          sealed = await codec.seal(account.context, JSON.stringify(entry));
          if (!sealed) throw new Error();
        } catch {
          throw new Error("Laso credentials could not be protected for storage.");
        }
        await tx.put(account.key, sealed);
        return Object.freeze({ version, expiresAt: pair.expiresAt });
      });
    },

    async readForService(session, payer) {
      const account = await scope(session, payer);
      const entry = await storage.transaction((tx) => read(tx, account));
      if (!entry) return null;
      const { idToken, refreshToken, version, expiresAt } = entry;
      return Object.freeze({ idToken, refreshToken, version, expiresAt });
    },
  });
}
