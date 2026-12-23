// Diagnostic only. Input is the { err, logs } returned by worker.js runSimulation.
// Custom errors are program-specific. Require the pool's failure line even when
// the outer instruction belongs to the approval program. Missing evidence stays generic.
const POOL = "ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW";

function customCode(err) {
  try {
    const pair = JSON.parse(err)?.InstructionError;
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [index, detail] = pair;
    if (!Number.isInteger(index) || index < 0 || index > 255) return null;
    return detail?.Custom;
  } catch {
    return null;
  }
}

/** Returns null to preserve the existing refusal message for all other errors. */
export function attestationRefusal(run) {
  const code = customCode(run?.err);
  if (code !== 7090 && code !== 7091) return null;
  const line = `Program ${POOL} failed: custom program error: 0x${code.toString(16)}`;
  if (!Array.isArray(run.logs) || !run.logs.includes(line)) return null;
  return code === 7090
    ? "The privacy pool rejected the proof signature (7090). Check for a wallet update."
    : "The privacy pool requires a signed proof (7091). Check for a wallet update.";
}
