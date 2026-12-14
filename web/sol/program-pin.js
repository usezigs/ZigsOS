// Cluster-bound deployment pinning for the Zigs approvals program and shielded pool (S4).
// Verifies genesis hash, executable Program pointer, ProgramData owner/layout, and deploy slot
// before sensitive operations so an unexpected on-chain upgrade stops signing and submission.
import { CLUSTERS } from "./clusters.js";

export const LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
export const POOL_DATA = "CMV9fRyA66cwi1ce4bynyXR9zDU7f99gXZWCUNesp8xr";

export const APPROVALS_CHANGED =
  "The Zigs approvals program changed on Solana after this version of Zigs was pinned to it. " +
  "Nothing was signed or sent, and funds stay safe until Zigs is updated and verified.";
export const POOL_PIN_CHANGED =
  "The Solana shielded pool program changed after this version of Zigs was pinned to it. " +
  "Nothing was signed or sent, and funds stay safe until Zigs is updated and verified.";
export const PIN_UNAVAILABLE =
  "Zigs could not verify the pinned Solana program deployment from RPC. " +
  "Nothing was signed or sent. Try again when RPC is reachable.";
export const WRONG_CLUSTER =
  "The RPC server does not match this wallet's Solana network. Nothing was signed or sent.";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const fromBase64 = (text) => Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));

/** Encodes raw bytes as base58 (used to verify the 32-byte Program -> ProgramData pointer). */
export function encodeBase58(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  return "1".repeat(zeros) + out;
}

/** Cluster-bound approvals pin entry, or undefined for an unknown cluster. */
export const pinnedApprovals = (cluster) =>
  (typeof cluster === "string" && Object.hasOwn(CLUSTERS, cluster)
    ? CLUSTERS[cluster] : undefined);

function contextSlotOf(reply) {
  const raw = reply?.context?.slot;
  if (raw === undefined || raw === null) return null;
  try {
    return BigInt(raw);
  } catch {
    throw new Error(PIN_UNAVAILABLE);
  }
}

function checkedBytes(value, executable, expectedLen) {
  if (!value || value.owner !== LOADER || value.executable !== executable) {
    throw new Error(PIN_UNAVAILABLE);
  }
  if (!Array.isArray(value.data) || value.data[1] !== "base64") {
    throw new Error(PIN_UNAVAILABLE);
  }
  const bytes = fromBase64(value.data[0]);
  if (bytes.length < expectedLen) throw new Error(PIN_UNAVAILABLE);
  return bytes;
}

/** Reads an upgradeable loader-v3 Program account and returns its ProgramData address. */
export async function readProgramPointer(solanaRpc, address) {
  const options = {
    encoding: "base64",
    commitment: "confirmed",
    dataSlice: { offset: 0, length: 36 },
  };
  const reply = await solanaRpc.getAccountInfo(address, options).send();
  const bytes = checkedBytes(reply?.value, true, 36);
  const tag = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
  if (tag !== 2) throw new Error(PIN_UNAVAILABLE);
  return {
    programData: encodeBase58(bytes.subarray(4, 36)),
    contextSlot: contextSlotOf(reply),
  };
}

/** Reads an upgradeable loader-v3 ProgramData account and returns its last-deployed slot. */
export async function readProgramDataSlot(solanaRpc, address, minContextSlot = null) {
  const options = {
    encoding: "base64",
    commitment: "confirmed",
    dataSlice: { offset: 0, length: 12 },
  };
  const reply = await solanaRpc.getAccountInfo(address, options).send();
  const contextSlot = contextSlotOf(reply);
  if (minContextSlot !== null && contextSlot !== null && contextSlot < minContextSlot) {
    throw new Error(PIN_UNAVAILABLE);
  }
  const bytes = checkedBytes(reply?.value, false, 12);
  const view = new DataView(bytes.buffer, bytes.byteOffset, 12);
  if (view.getUint32(0, true) !== 3) throw new Error(PIN_UNAVAILABLE);
  return { slot: view.getBigUint64(4, true).toString(), contextSlot };
}

/**
 * Verifies the cluster-bound Zigs approvals Program + ProgramData deployment slot pin.
 * Fails closed on unknown cluster, wrong genesis hash, missing/corrupt account, pointer
 * mismatch, stale/conflicting RPC context slot, or changed deployment slot.
 */
export async function verifyApprovalsPin(solanaRpc, cluster) {
  const pin = pinnedApprovals(cluster);
  if (!pin?.programData || !pin?.approvalsSlot) throw new Error(PIN_UNAVAILABLE);
  const genesis = await solanaRpc.getGenesisHash().send();
  if (genesis !== pin.genesis) throw new Error(WRONG_CLUSTER);
  const prog = await readProgramPointer(solanaRpc, pin.program);
  if (prog.programData !== pin.programData) {
    return {
      ok: false,
      cluster,
      program: pin.program,
      programData: prog.programData,
      slot: null,
      pinned: pin.approvalsSlot,
      contextSlot: prog.contextSlot,
      text: APPROVALS_CHANGED,
    };
  }
  const pd = await readProgramDataSlot(solanaRpc, pin.programData, prog.contextSlot);
  const ok = pd.slot === pin.approvalsSlot;
  return {
    ok,
    cluster,
    program: pin.program,
    programData: pin.programData,
    slot: pd.slot,
    pinned: pin.approvalsSlot,
    contextSlot: pd.contextSlot,
    text: ok ? null : APPROVALS_CHANGED,
  };
}

/**
 * Verifies both the Zigs approvals ProgramData pin and (when pinned for this host) the ring1G
 * pool ProgramData pin. Throws a user-readable refusal if either changed or cannot be verified.
 */
export async function verifyProgramPins(solanaRpc, cluster, expectedPoolSlot,
  poolChangedText = POOL_PIN_CHANGED) {
  const approvals = await verifyApprovalsPin(solanaRpc, cluster);
  if (!approvals.ok) throw new Error(approvals.text ?? APPROVALS_CHANGED);
  if (expectedPoolSlot === undefined) return { approvals, poolSlot: null };
  const pool = await readProgramDataSlot(solanaRpc, POOL_DATA, approvals.contextSlot);
  if (pool.slot !== expectedPoolSlot) throw new Error(poolChangedText);
  return { approvals, poolSlot: pool.slot };
}
