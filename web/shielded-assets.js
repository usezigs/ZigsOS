// Canonical USDC mints already pinned by the wallet's Solana network table. Balances
// come only from decrypted, unspent shielded notes, never from public token accounts.
const USDC_MINTS = Object.freeze({
  mainnet: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  devnet: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
});

export function shieldedUsdcUnits(utxos, cluster) {
  const mint = USDC_MINTS[cluster];
  if (!mint || !Array.isArray(utxos)) return null;
  let total = 0n;
  for (const note of utxos) {
    if (note?.mint !== mint || note.spent === true) continue;
    if (!/^(0|[1-9]\d*)$/.test(String(note.amount))) return null;
    total += BigInt(note.amount);
  }
  return String(total);
}

export function formatUsdcUnits(units) {
  if (units == null || !/^(0|[1-9]\d*)$/.test(String(units))) return null;
  const amount = BigInt(units), whole = amount / 1_000_000n;
  const decimals = String(amount % 1_000_000n).padStart(6, "0").replace(/0+$/, "");
  return String(whole) + (decimals ? "." + decimals : "");
}
