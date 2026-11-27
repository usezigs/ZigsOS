// One state language for payments, swaps, approvals, Activity and receipts. Presentation only:
// callers pass a state their own model already established; nothing here derives an outcome.
import { el } from "./app-dom.js";
import { icon as nativeIcon } from "./app-icons.js";

// The OpenGlass icon set draws these marks; without the bridge the nearest native symbol stands in.
const NATIVE = { send: "send", check: "check", close: "close" };
const pillIcon = (name) => globalThis.zigsGlass?.icon?.(name, { size: 16 })
  ?? nativeIcon(NATIVE[name] || "info");

/** state -> [word, icon, tone, meaning shown under the pill]. The words are the product's own. */
export const STATUS_STATES = Object.freeze({
  draft: ["Draft", "clock", "muted", "Not sent for approval yet."],
  pending: ["Pending", "approve-pending", "pending", ""],
  approved: ["Approved", "approve", "info", "Approved. Devices are signing."],
  signing: ["Signing", "approve", "info", "Approved. Devices are signing."],
  submitted: ["Submitted", "send", "info", "Sent to the network. Waiting for confirmation."],
  confirmed: ["Confirmed", "check", "ok", "Confirmed."],
  rejected: ["Rejected", "close", "bad", ""],
  failed: ["Failed", "warning", "bad", ""],
  unverified: ["Unverified", "warning", "unverified",
    "We couldn’t confirm what happened. Don’t send again until you’ve checked."],
});

/**
 * @param {string} state a key of STATUS_STATES.
 * @param {{word?: string, mine?: boolean}} [options] `word` replaces the label with the caller's
 *   existing wording; `mine` marks a pending item that waits for this device.
 */
export function statusPill(state, { word, mine = false } = {}) {
  const [label, mark, tone] = STATUS_STATES[state];
  return el("span", { class: "status-pill", "data-status": state, "data-status-tone": tone,
    "data-status-mine": mine && state === "pending" ? "" : null },
  el("span", { class: "status-pill-icon", "aria-hidden": "true" }, pillIcon(mark)),
  el("span", { class: "status-pill-word" }, word || label));
}

/** The pill with its one-line meaning. `detail` replaces the default line with model facts. */
export function statusLine(state, { detail, ...options } = {}) {
  const meaning = detail ?? STATUS_STATES[state][3];
  return el("div", { class: "status-line", "data-status": state }, statusPill(state, options),
    meaning ? el("p", { class: "status-line-meaning" }, meaning) : null);
}

/**
 * Four stops. A stop is marked reached only when the caller reports it.
 * @param {string} label accessible name of the list.
 * @param {{label: string, reached: boolean}[]} stops
 */
export function statusTimeline(label, stops) {
  const current = stops.reduce((last, stop, index) => stop.reached ? index : last, -1);
  return el("ol", { class: "status-timeline", "aria-label": label },
    stops.map((stop, index) => el("li", { class: "status-timeline-stop",
      "data-reached": stop.reached ? "" : null, "aria-current": index === current ? "step" : null },
    el("span", { class: "status-timeline-mark", "aria-hidden": "true" },
      stop.reached ? pillIcon("check") : null),
    el("span", { class: "status-timeline-label" }, stop.label))));
}
