// Call only within an authorized issuer integration. The caller must verify the user and
// match the card to a settled order before normalizing provider data. No network or reveal.
const CARD_ID = /^[a-z0-9_-]{1,128}$/i;
const NONRELOADABLE = "Non-Reloadable U.S.";
const statuses = new Set(["pending", "ready"]);

function usdCents(value) {
  if (typeof value === "number") value = String(value);
  if (typeof value !== "string") return null;
  const fields = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/.exec(value);
  if (!fields) return null;
  return Number(fields[1]) * 100 + Number((fields[2] ?? "").padEnd(2, "0"));
}

function readState(body, faceCents) {
  if (!Number.isSafeInteger(faceCents) || faceCents <= 0
    || typeof body?.card_id !== "string" || !CARD_ID.test(body.card_id)
    || !statuses.has(body.status) || body.country !== "US"
    || (body.card_type !== undefined && body.card_type !== NONRELOADABLE)
    || usdCents(body.usd_amount) !== faceCents) {
    throw new Error("The issuer did not confirm the expected U.S. prepaid card.");
  }
  return { id: body.card_id, status: body.status };
}

/** Accept the typed issuance acknowledgement only after payment settlement is reconciled. */
export function readLasoIssuanceAcknowledgement(body, { faceCents }) {
  const state = readState(body?.card, faceCents);
  if (state.status !== "pending") throw new Error("The card issuance acknowledgement is invalid.");
  return Object.freeze(state);
}

/** Drop everything other than the safe card summary, including tokens, full PAN and CVV. */
export function readLasoCardSummary(body, { id, faceCents }) {
  const state = readState(body, faceCents);
  if (state.id !== id) throw new Error("The issuer returned a different card.");
  if (state.status === "pending") return Object.freeze(state);

  const details = body.card_details;
  const number = typeof details?.card_number === "string" ? details.card_number.replace(/[ -]/g, "") : "";
  const month = String(details?.exp_month ?? "").padStart(2, "0");
  const year = String(details?.exp_year ?? "");
  const balanceCents = usdCents(details?.available_balance);
  if (!/^\d{12,19}$/.test(number) || !/^(?:0[1-9]|1[0-2])$/.test(month)
    || !/^(?:20)?\d{2}$/.test(year) || balanceCents === null || balanceCents > faceCents) {
    throw new Error("The issuer did not confirm valid card summary details.");
  }
  return Object.freeze({ ...state, lastFour: number.slice(-4), balanceCents,
    expiry: month + "/" + year.slice(-2) });
}
