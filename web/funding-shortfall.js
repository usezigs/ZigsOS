import { atomic } from "./payment-impact.js";

// A stale balance cannot establish a shortfall. Reserved notes are not available to pay again.
export function fundingShortfall({ amount, balance, reserved = 0n, observedAt, now = Date.now() }) {
  const want = atomic(amount), have = atomic(balance), held = atomic(reserved);
  if (want === null || want === 0n || have === null || held === null
    || !Number.isSafeInteger(observedAt) || now < observedAt || now - observedAt > 60_000) return null;
  const available = have > held ? have - held : 0n;
  return { amount: want, available, missing: want > available ? want - available : 0n };
}
