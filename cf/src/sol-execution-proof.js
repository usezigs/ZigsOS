// Authenticate reads of historical Solana submission records.
import { verifyMsg } from "../../web/chat.js";
import { executionRelayFields, executionRelayPath } from "../../web/sol/execution-relay-protocol.js";

export const isHash = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export const denied = () => Object.assign(new Error("Payment recovery request refused."), {
  code: "permission_denied",
});

export async function verifyExecutionSeat(gid, request, enrollment) {
  const { action, digest, by, sig, challenge, validUntil } = request;
  const now = Math.floor(Date.now() / 1000);
  if (typeof challenge !== "string" || !/^[a-f0-9-]{36}$/.test(challenge) ||
    !Number.isSafeInteger(validUntil) || validUntil <= now || validUntil > now + 30) throw denied();
  const seat = Number.isInteger(by) && by >= 1 && by <= 7 && Object.hasOwn(enrollment?.seats ?? {}, by)
    ? enrollment.seats[by] : null;
  if (!seat || !isHash(seat.docKey) || typeof sig !== "string" || sig.length > 128) throw denied();
  const text = JSON.stringify(["zigs-doc-v1", gid, executionRelayPath(action, digest, challenge), by,
    executionRelayFields(request)]);
  if (!await verifyMsg(seat.docKey, sig, text)) throw denied();
}
