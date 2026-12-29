// The only inputs of the Quorum piece: { devices, required, approved }. Nothing here infers a
// state the wallet did not report. Plates are positions in a rule, not named devices.
export const MAX_PLATES = 7;
const SPAN = 2.0, MAX_STEP = 0.56, REST_RADIUS = 0.58, SEAT = 0.08;

const whole = value => Number.isInteger(value) ? value : null;

const within = (value, low, high) => whole(value) !== null && value >= low && value <= high;

export function normalizeQuorum(data) {
  if (!within(data?.devices, 1, MAX_PLATES)) return null;
  const devices = data.devices;
  const required = within(data.required, 1, devices) ? data.required : null;
  const count = whole(data.approved);
  const approved = count === null ? null : Math.max(0, Math.min(devices, count));
  return { devices, required, approved };
}

// Seats fill from the middle of the arc outward, so the lit group stays centred.
function seatOrder(devices) {
  const middle = (devices - 1) / 2;
  return Array.from({ length: devices }, (_, index) => index)
    .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle) || a - b);
}

const RESTING = { seat: 0, silver: 0, inlay: 0 }, SEATED = { seat: 1, silver: 1, inlay: 0 };
const WAITING = { seat: 0, silver: 0.3, inlay: 0 }, APPROVING = { seat: 1, silver: 0.2, inlay: 1 };

function plateState(rank, { required, approved }) {
  const inRule = required !== null && rank < required;
  // No payment in view: show the rule only.
  if (approved === null) return inRule ? SEATED : RESTING;
  if (rank >= approved) return inRule ? WAITING : RESTING;
  return required !== null && approved >= required ? SEATED : APPROVING;
}

/** Plates left to right: `{ angle, radius, seat, silver, inlay }`. Empty when data is invalid. */
export function quorumPlates(data) {
  const rule = normalizeQuorum(data);
  if (!rule) return [];
  const rank = new Map(seatOrder(rule.devices).map((index, position) => [index, position]));
  const step = rule.devices === 1 ? 0 : Math.min(MAX_STEP, SPAN / (rule.devices - 1));
  return Array.from({ length: rule.devices }, (_, index) => {
    const state = plateState(rank.get(index), rule);
    return { ...state, angle: (index - (rule.devices - 1) / 2) * step,
      radius: REST_RADIUS + SEAT * state.seat };
  });
}
