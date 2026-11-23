// Display only. A transaction status and a spendable wallet balance are separate observations.
const positive = (value) => typeof value === "string" && /^\d+$/.test(value) && /[1-9]/.test(value);
const solAttempts = {
  unknown: "Confirmation pending",
  pending: "Confirmation pending",
  confirmed: "Confirmed on Solana",
  finalized: "Confirmed on Solana",
  failed: "Failed on Solana",
};

export function firstDepositState({ sol, zec, checking }) {
  const attempt = Object.hasOwn(solAttempts, sol?.attempt) ? sol.attempt : null;
  const hasSol = positive(sol?.lamports);
  const solAvailable = hasSol && sol.observed && !sol.stale;
  const zecAvailable = !zec.stale && zec.available > 0;
  const zecIncoming = !zec.stale && (zec.pending > 0 || zec.mempool > 0);
  const waitingForSol = ["unknown", "pending"].includes(attempt)
    || !solAvailable && ["confirmed", "finalized"].includes(attempt);
  const priorBalance = hasSol || zec.available > 0;
  const phase = zecIncoming || waitingForSol ? "incoming"
    : solAvailable || zecAvailable ? "available"
      : attempt === "failed" ? "action" : priorBalance ? "checking" : "start";

  const availableAssets = [
    ...(solAvailable ? ["sol"] : []),
    ...(zecAvailable ? ["zec"] : []),
  ];
  return { phase, waitingForSol, availableAssets,
    solAttempt: attempt ? solAttempts[attempt] : null,
    refreshing: !!checking };
}
