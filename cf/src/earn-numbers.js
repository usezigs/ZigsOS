// Providers mix JSON numbers and decimal strings. Null, blanks and booleans
// must never be displayed as reported zeroes.
export function marketNumber(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string" || !/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw.trim())) {
    return null;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}
