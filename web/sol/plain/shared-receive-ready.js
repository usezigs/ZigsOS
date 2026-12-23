// The same payer and group signatures as a plain send. Keep enough SOL to leave
// the payer rent exempt even if the recipient already has a token account.
const FEE = 2n * 5_000n;
const RENT_ZERO = 329_600n;
const RENT_NONCE = 535_600n;
const RENT_TOKEN = 754_475n;
// Read all three pinned minimums alongside the balances on every shared refresh.
// A failed or changed rent quote blocks disclosure without hiding balances.
export async function verifyReceiveRent(worker) {
  const pins = [[0, RENT_ZERO], [80, RENT_NONCE], [165, RENT_TOKEN]];
  try {
    const matches = await Promise.all(pins.map(async ([space, expected]) => {
      const row = await worker.call("rent", { space });
      return row?.lamports === String(expected);
    }));
    return matches.every(Boolean);
  } catch {
    return false;
  }
}

export const READ_AGAIN = "Refresh the public balance and nonce accounts before receiving.";
export const NEED_PAYER = "Open this wallet on a signing device with a verified fee key.";

export function receiveBlock(asset, record, identity, free, now = Date.now()) {
  const { groupKey, cluster, seat, feeKey } = identity;
  const snapshot = record.receive;
  if (!snapshot || snapshot.groupKey !== groupKey || snapshot.cluster !== cluster ||
      snapshot.feeKey !== feeKey || !feeKey || !seat || record.error ||
      !Number.isSafeInteger(record.at) || record.at > now || record.at < snapshot.started ||
      !Number.isSafeInteger(snapshot.started) || now - snapshot.started >= 30_000 ||
      !(record.next > now) || typeof record.sol !== "bigint" || record.sol < 0n ||
      !["sol", "usdc"].includes(asset)) return READ_AGAIN;
  if (snapshot.rentVerified !== true) return "Cannot verify Solana rent. Refresh before receiving.";
  const balance = record.fees?.[seat];
  if (typeof balance !== "bigint") return READ_AGAIN;
  if (balance < RENT_ZERO + FEE + (asset === "usdc" ? RENT_TOKEN : 0n)) {
    return "Add SOL to this device’s fee address before receiving.";
  }
  if (!record.nonces || record.nonces.seat !== seat) return READ_AGAIN;
  if (!Number.isSafeInteger(free) || free < 1) return "Create a free nonce account before receiving.";
  if (asset === "usdc") {
    if (record.usdcError) return "Check the public USDC account before receiving.";
    if (record.usdc === null) return "Enable public USDC before receiving.";
    if (typeof record.usdc !== "bigint" || record.usdc < 0n) return READ_AGAIN;
  }
  return null;
}
