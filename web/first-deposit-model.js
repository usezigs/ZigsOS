// Display only. A transaction status and a synced wallet balance are separate observations.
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
  const solObserved = hasSol && sol.observed && !sol.stale;
  const zecAvailable = !zec.stale && zec.available > 0;
  const zecIncoming = zec.mempool > 0 || !zec.stale && zec.pending > 0;
  const readAfterAttempt = Number.isFinite(sol?.observedAt) && Number.isFinite(sol?.attemptAt)
    && sol.observedAt >= sol.attemptAt;
  const waitingForSol = ["unknown", "pending"].includes(attempt)
    || ["confirmed", "finalized"].includes(attempt) && (!solObserved || !readAfterAttempt);
  const priorBalance = hasSol || zec.available > 0;
  const phase = zecIncoming || waitingForSol ? "incoming"
    : attempt === "failed" ? "action"
      : solObserved || zecAvailable ? "balance" : priorBalance ? "checking" : "start";

  const balanceAssets = [
    ...(solObserved ? ["sol"] : []),
    ...(zecAvailable ? ["zec"] : []),
  ];
  return { phase, waitingForSol, balanceAssets,
    solAttempt: attempt ? solAttempts[attempt] : null,
    refreshing: !!checking };
}
