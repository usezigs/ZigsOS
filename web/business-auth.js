// Business identity is separate from wallet spending keys. Requests bind method, URL and body.
import { newSignKey, signMsg, validPk, verifyMsg } from "./chat.js";
import { PlanError, termsFingerprint } from "./wallet-plan-model.js";

export const BUSINESS_AUTH_WINDOW_MS = 120_000;
export async function newBusinessIdentity() {
  return { ...(await newSignKey()), purpose: "zigs-business-v1" };
}
export const businessRequestText = ({ method, path, timestamp, nonce, bodyHash }) =>
  JSON.stringify(["zigs-business-v1", method, path, timestamp, nonce, bodyHash]);
export async function signedBusinessRequest(identity, url, { method = "POST", body, now = Date.now(), nonce } = {}) {
  if (identity?.purpose !== "zigs-business-v1" || !validPk(identity.signPk)) {
    throw new PlanError("identity_required", "Create or unlock your business identity first.", 401);
  }
  const target = new URL(url, typeof location === "undefined" ? "https://local.invalid" : location.origin);
  const text = body === undefined ? "" : JSON.stringify(body);
  nonce ??= Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
  const signed = businessRequestText({ method, path: target.pathname + target.search,
    timestamp: now, nonce, bodyHash: await termsFingerprint(text) });
  const signature = identity.signKey
    ? btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("Ed25519", identity.signKey, new TextEncoder().encode(signed)))))
    : await signMsg(identity.signSk, signed);
  return new Request(target, { method, body: method === "GET" ? undefined : text,
    headers: { "content-type": "application/json", "x-zigs-key": identity.signPk,
      "x-zigs-time": String(now), "x-zigs-nonce": nonce, "x-zigs-signature": signature } });
}
export async function verifyBusinessRequest(req, text, now = Date.now()) {
  const actor = req.headers.get("x-zigs-key"), timestamp = Number(req.headers.get("x-zigs-time")),
    nonce = req.headers.get("x-zigs-nonce"), signature = req.headers.get("x-zigs-signature");
  const url = new URL(req.url);
  if (!validPk(actor) || !Number.isSafeInteger(timestamp) || !/^[a-f0-9]{32}$/.test(nonce || "")
    || typeof signature !== "string" || signature.length > 100
    || now - timestamp > BUSINESS_AUTH_WINDOW_MS || timestamp - now > 5000) {
    throw new PlanError("authentication_required", "Unlock your business identity and try again.", 401);
  }
  const valid = await verifyMsg(actor, signature, businessRequestText({ method: req.method,
    path: url.pathname + url.search, timestamp, nonce, bodyHash: await termsFingerprint(text) }));
  if (!valid) throw new PlanError("authentication_required", "The request could not be authenticated.", 401);
  return { actor, nonce, expiresAt: timestamp + BUSINESS_AUTH_WINDOW_MS };
}
