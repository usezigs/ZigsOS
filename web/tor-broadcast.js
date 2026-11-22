// A deterministic opaque claim lets independent devices reconcile the same signed
// transaction. The group secret and clear transaction ID stay out of the claim request.
import { relayWriteKey, signedRelayCommand } from "./relay-write-auth.js";
export async function claimTorBroadcast(call, gid, secret, txid) {
  if (!/^[a-f0-9]{20}$/.test(gid) || typeof secret !== "string" || secret.length < 32 ||
      !/^[a-f0-9]{64}$/.test(txid)) throw new Error("Wallet authorization unavailable");
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, enc.encode("tor-zcash-testnet-v1/" + gid + "/" + txid));
  const token = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
  const writeKey = await relayWriteKey(secret);
  const registration = await call({ kind: "group", gid, command: { op: "register-writer", writeKey } }, AbortSignal.timeout(55000));
  if (JSON.parse(new TextDecoder().decode(registration.body)).ok !== true) throw new Error("Relay write migration is required");
  const reply = await call({ kind: "group", gid, command: await signedRelayCommand(writeKey, gid,
    { op: "claim-broadcast", token }) }, AbortSignal.timeout(55000));
  const result = JSON.parse(new TextDecoder().decode(reply.body));
  if (result?.ok !== true || typeof result.claimed !== "boolean") throw new Error("Submission status unavailable");
  return result.claimed;
}
