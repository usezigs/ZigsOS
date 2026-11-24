// Verify the public part of a private Solana execute without opening wallet documents.
import { verifyMsg } from "../../web/chat.js";
import { CLUSTERS } from "../../web/sol/clusters.js";
import { base58, keyOfBase58 } from "../../web/sol/docs.js";
import { hexOf, bytesOf } from "../../web/sol/intent.js";
import { executionRelayFields, executionRelayPath } from "../../web/sol/execution-relay-protocol.js";

export const isHash = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export const denied = () => Object.assign(new Error("Payment submission could not be authorized."), {
  code: "permission_denied",
});
const ED25519 = keyOfBase58("Ed25519SigVerify111111111111111111111111111");
const APPROVAL_OFFSETS = "01003000ffff1000ffff70002000ffff";
const EXECUTE_TAG = 1;
const APPROVAL_DOMAIN = new TextEncoder().encode("Zigs_SolApproval_v1");
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const binary = (text, limit) => {
  if (typeof text !== "string" || text.length > Math.ceil(limit / 3) * 4) throw denied();
  const bytes = Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));
  if (bytes.length > limit || b64(bytes) !== text) throw denied();
  return bytes;
};

const hash = async (...chunks) => {
  const input = new Uint8Array(chunks.reduce((size, bytes) => size + bytes.length, 0));
  let pos = 0;
  for (const bytes of chunks) { input.set(bytes, pos); pos += bytes.length; }
  return hexOf(new Uint8Array(await crypto.subtle.digest("SHA-256", input)));
};

async function verifies(key, signature, bytes) {
  const publicKey = await crypto.subtle.importKey("raw", bytesOf(key), "Ed25519", false, ["verify"]);
  return crypto.subtle.verify("Ed25519", publicKey, signature, bytes);
}

// The currently compiled one-signer, no-priority-fee, two-instruction template.
// The app's v1 wire places signatures after the message (wasm-sol/src/v1.rs).
function decodeExecute(wire, program) {
  const bytes = binary(wire, 4096);
  const view = new DataView(bytes.buffer);
  const keyCount = bytes[41];
  if (bytes.length < 106 || bytes[0] !== 0x81 || bytes[1] !== 1 || bytes[2] !== 0 ||
    view.getUint32(4, true) !== 12 || bytes[40] !== 2 || keyCount < 3 || keyCount > 64 ||
    bytes[3] >= keyCount) throw denied();
  const keys = Array.from({ length: keyCount }, (_, index) =>
    hexOf(bytes.subarray(42 + index * 32, 74 + index * 32)));
  const config = 42 + keyCount * 32;
  if (config + 16 + 64 > bytes.length || new Set(keys).size !== keyCount ||
    view.getUint32(config, true) !== 227_156 || view.getUint32(config + 4, true) !== 64 * 1024 * 1024) {
    throw denied();
  }
  const first = config + 8;
  const second = first + 4;
  const accountCount = bytes[second + 1];
  const approval = bytes.subarray(second + 4, second + 148);
  const accountsStart = second + 148;
  const execute = accountsStart + accountCount;
  const txSignatureAt = execute + view.getUint16(second + 2, true);
  if (keys[bytes[first]] !== ED25519 || bytes[first + 1] !== 0 ||
    view.getUint16(first + 2, true) !== 144 || approval.length !== 144 ||
    hexOf(approval.subarray(0, 16)) !== APPROVAL_OFFSETS ||
    keys[bytes[second]] !== keyOfBase58(program) || accountCount < 7 ||
    execute >= txSignatureAt || txSignatureAt + 64 !== bytes.length ||
    bytes[accountsStart] !== 0 || bytes[execute] !== EXECUTE_TAG ||
    bytes.subarray(accountsStart, execute).some((index) => index >= keys.length)) throw denied();
  const signature = bytes.subarray(txSignatureAt);
  return {
    bytes, payer: keys[0], proposal: keys[bytes[accountsStart + 1]],
    groupKey: hexOf(approval.subarray(16, 48)),
    groupSignature: approval.subarray(48, 112),
    digest: hexOf(approval.subarray(112)),
    signature, message: bytes.subarray(0, txSignatureAt), txId: base58(hexOf(signature)),
  };
}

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
  return seat;
}

// Pin the wallet and executor outside browser-controlled documents. Then use the pinned
// network's existing approvals program simulation to bind the wire proof and exact proposal.
// The RPC sees signed wire bytes and public chain data. The wallet's private snapshot stays local.
export async function verifyExecutionCandidate({ request, seat, enrollment, rpc }) {
  try {
    const { cluster, digest, fingerprint, txId, tx, by, expected } = request;
    if (!isHash(seat.feeKey) || !isHash(enrollment.groupKey) || !isHash(fingerprint) ||
      !Number.isSafeInteger(expected) || expected < 0 || expected >= Number.MAX_SAFE_INTEGER) throw denied();
    const net = CLUSTERS[cluster];
    const wire = decodeExecute(tx, net.program);
    if (wire.txId !== txId || wire.payer !== seat.feeKey || wire.groupKey !== enrollment.groupKey ||
      wire.digest !== digest || !await verifies(wire.payer, wire.signature, wire.message) ||
      !await verifies(wire.groupKey, wire.groupSignature, bytesOf(digest))) throw denied();

    if (await rpc("getGenesisHash", []) !== net.genesis) throw denied();
    const account = (await rpc("getAccountInfo", [base58(wire.proposal), {
      encoding: "base64", commitment: "confirmed",
    }]))?.value;
    if (account?.owner !== net.program || account.executable !== false || account.data?.[1] !== "base64") throw denied();
    const data = binary(account.data[0], 239);
    const body = data.subarray(2);
    if (data[0] !== 1 || body.length < 105 || body[104] > 4 || body.length !== 105 + body[104] * 32 ||
      hexOf(body.subarray(32, 64)) !== wire.groupKey) throw denied();
    const expiry = new DataView(body.buffer, body.byteOffset, body.byteLength).getBigUint64(64, true);
    if (expiry <= BigInt(Math.floor(Date.now() / 1000)) || expiry > BigInt(Number.MAX_SAFE_INTEGER) ||
      await hash(APPROVAL_DOMAIN, bytesOf(keyOfBase58(net.genesis)), bytesOf(keyOfBase58(net.program)),
        bytesOf(wire.proposal), body) !== digest) throw denied();
    const result = await rpc("simulateTransaction", [tx, {
      encoding: "base64", commitment: "confirmed", sigVerify: true, replaceRecentBlockhash: false,
    }]);
    if (result?.value?.err !== null) throw denied();
    return { txId, fingerprint, seat: by, wireHash: await hash(wire.bytes), expiry: Number(expiry) };
  } catch {
    throw denied();
  }
}
