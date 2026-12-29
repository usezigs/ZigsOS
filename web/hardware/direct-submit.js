const DEVNET_RPC = "https://api.devnet.solana.com";
const CONFIRMED = new Set(["confirmed", "finalized"]);

function nonEmptyString(value, message) {
  if (typeof value !== "string" || !value) throw new Error(message);
  return value;
}

function zcashReference(result) {
  if (typeof result === "string") return result || null;
  if (result && result.txid) return result.txid;
  return result && result.tx_id ? result.tx_id : null;
}

function unverifiedOrThrow(error, reference) {
  if (error && error.refused) throw error;
  return { status: "unverified", reference };
}

export async function submitDirectZcash({ txHex, ufvk, birthday, broadcast }) {
  nonEmptyString(txHex, "A signed Zcash transaction hex payload is required.");
  const send = broadcast || (await import("../app-payments.js")).broadcastAnywhere;
  try {
    const sent = await send(txHex, { net: "testnet", ufvk, birthday: birthday || 0 }, true);
    const reference = zcashReference(sent);
    return { status: reference ? "confirmed" : "unverified", reference };
  } catch (error) {
    return unverifiedOrThrow(error, null);
  }
}

async function solanaRpc(rpcUrl, method, params, fetchImpl) {
  const response = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok) throw new Error(`Solana RPC HTTP ${response.status}`);
  const payload = await response.json();
  if (!payload || !payload.error) return payload ? payload.result : null;
  const code = payload.error.code;
  const err = new Error(payload.error.message || `Solana RPC error ${code}`);
  err.refused = code === -32002 || code === -32003;
  throw err;
}

function solanaOutcome(signature, status) {
  const info = status && status.value ? status.value[0] : null;
  if (info && info.err) {
    throw Object.assign(new Error("Transaction failed on chain."), { refused: true });
  }
  const confirmed = info && CONFIRMED.has(info.confirmationStatus);
  return { status: confirmed ? "confirmed" : "unverified", reference: signature };
}

async function sendAndCheckSolana(txBase64, rpcUrl, fetchImpl) {
  const signature = await solanaRpc(rpcUrl, "sendTransaction", [
    txBase64, { encoding: "base64", preflightCommitment: "confirmed" },
  ], fetchImpl);
  if (typeof signature !== "string" || !signature) return { status: "unverified", reference: null };
  try {
    const status = await solanaRpc(rpcUrl, "getSignatureStatuses", [
      [signature], { searchTransactionHistory: true },
    ], fetchImpl);
    return solanaOutcome(signature, status);
  } catch (error) {
    return unverifiedOrThrow(error, signature);
  }
}

export async function submitDirectSolana({ txBase64, rpcUrl, fetchImpl }) {
  nonEmptyString(txBase64, "A signed base64 Solana transaction is required.");
  try {
    return await sendAndCheckSolana(txBase64, rpcUrl || DEVNET_RPC, fetchImpl || globalThis.fetch);
  } catch (error) {
    return unverifiedOrThrow(error, null);
  }
}

export function createDirectSubmitter({
  solanaRpcUrl = DEVNET_RPC, broadcastZcash, fetchImpl = globalThis.fetch,
} = {}) {
  return async function submitDirect(signed) {
    if (signed?.path === "shielded-zcash") {
      return submitDirectZcash({
        txHex: signed.txHex, ufvk: signed.ufvk, birthday: signed.birthday,
        broadcast: broadcastZcash,
      });
    }
    return submitDirectSolana({
      txBase64: signed?.txBase64, rpcUrl: solanaRpcUrl, fetchImpl,
    });
  };
}
