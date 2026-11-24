import { isAddress } from "./sol/plain/guard.js";

// Both 32-byte fields use canonical, unpadded base64url. The final character has
// two unused low bits, which must be zero.
export const isCardAccountToken = (value) => typeof value === "string"
  && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value);

export function validCardAccountAudience(value) {
  if (typeof value !== "string" || value.length > 255) return false;
  try {
    const url = new URL(value);
    return url.origin === value && (url.protocol === "https:"
      || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)));
  } catch {
    return false;
  }
}

// Sign these exact UTF-8 bytes. The opaque binding commits to the authenticated
// owner and session without sending session identifiers to the browser.
export function cardAccountLinkMessage(challenge) {
  const { audience, binding, payer, nonce, expiresAt } = challenge ?? {};
  if (!validCardAccountAudience(audience) || !isCardAccountToken(binding) || !isAddress(payer)
    || !isCardAccountToken(nonce) || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    throw new Error("The card wallet link challenge is invalid.");
  }
  return JSON.stringify(["zigs-card-account-link-v1", audience, binding, payer, nonce, expiresAt]);
}
