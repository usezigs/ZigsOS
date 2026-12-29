// Shared presentation only. Progress never grants wallet readiness or payment authority.
import { SETUP_STAGES } from "./setup-model.js";
import { icon } from "./interface-icons.js";

export function setupHeader(el, wallet, solWanted, onExit) {
  return el("header", { class: "guided-header" },
    el("div", {}, el("h1", { "data-key": "wallet-entry-title", tabindex: "-1" }, wallet.name),
      el("p", { class: "small muted guided-wallet-context" }, "Setup networks: Zcash " + (wallet.network || "testnet")
        + (solWanted ? wallet.network === "mainnet" ? " · Solana Mainnet" : " · Solana Devnet" : "") + " · Any " + wallet.t + " of " + wallet.n + " devices")),
    el("button", { class: "btn ghost", type: "button", onclick: onExit }, "Save and exit"));
}

// One rail for the plan dialog and the device setup page: the same five stages and numbers.
export const SETUP_RAIL = {
  rule: ["Approval rule", "signers", "security"], protect: ["Protect this browser", "lock", "key"],
  review: ["Review wallet", "wallet", "wallet"],
  devices: ["Add your devices", "devices", "devices"],
  match: ["Check devices match", "approve", "approvals"],
  recovery: ["Save recovery file", "recovery", "restore"],
};
export const RAIL_ORDER = ["rule", "protect", "devices", "match", "recovery"];
const railIcon = (id) => {
  const make = globalThis.zigsGlass?.icon;
  const [, name, fallback] = SETUP_RAIL[id] ?? ["", "warning", "security"];
  if (!make) return icon(fallback);
  try { return make(name); } catch { return icon(fallback); }
};
function railMark(el, id, state) {
  const sign = state === "skipped" ? railIcon("warning") : state === "done" ? icon("check") : null;
  return el("span", { class: "setup-stage-mark", "aria-hidden": "true" }, railIcon(id),
    sign ? el("span", { class: "setup-stage-sign" }, sign) : null);
}
/**
 * @param {object} o order: stage ids as the flow runs them; at: the shown stage; reached: the
 *   furthest stage of the real flow; unprotected: browser protection was passed without a
 *   passphrase; scope, cls, label: the navigation; open: (i) => handler for a reachable stage;
 *   note: text after the status line.
 */
export function setupRail(el, o) {
  const { order = RAIL_ORDER, at, reached = at, open } = o;
  const state = (id, i) => (id === "protect" && o.unprotected && i < reached ? "skipped"
    : i < reached ? "done" : i === at ? "current" : "");
  const items = order.map((id, i) => {
    const st = state(id, i), name = st === "skipped" ? "Not protected" : SETUP_RAIL[id][0];
    const body = [railMark(el, id, st), el("span", { class: "setup-stage-label" }, name)];
    const go = open && i <= reached ? open(i) : null;
    return el("li", { class: [i === at ? "current" : "", st === "current" ? "" : st].join(" ").trim(),
      "data-stage": id, "aria-current": i === reached ? "step" : null },
    go ? el("button", { type: "button", class: "guided-stage-button", "data-key": go.key,
      onclick: go.onclick }, body) : el("span", { class: "guided-stage-label" }, body));
  });
  const name = SETUP_RAIL[order[at]][0];
  return el("nav", { class: "setup-rail " + o.cls, "aria-label": o.label,
    "data-setup-navigation": o.scope, "data-active-step": String(at), "data-stage-count": "5",
    style: "--setup-step-count:5;--setup-active:" + at },
  el("p", { class: o.visibleStatus ? "guided-stage-summary" : "sr-only", role: "status" },
    o.visibleStatus ? el("strong", {}, o.visibleStatus) : null,
    el("span", { class: "guided-mobile-stage" },
      "Step " + (at + 1) + " of 5: " + name + (o.note ? ". " + o.note : o.visibleStatus ? "." : ""))),
  el("span", { class: "setup-progress-active", "data-motion-marker": "", "aria-hidden": "true" }),
  el("ol", {}, items),
  o.reviewing ? el("p", { class: "guided-stage-review", role: "status" },
    "Reviewing " + name + ". Current step: " + SETUP_RAIL[order[reached]][0] + ".") : null);
}

// The page's own stages (Plan, Connect, Verify, Prepare, Back up) on the shared rail. Prepare
// is the second half of checking that the devices match.
const RAIL_OF = [0, 2, 3, 3, 4];
/** A stage of the setup model as its place on the shared rail: zero-based index and name. */
export const railStage = (index) => ({ at: RAIL_OF[index],
  name: SETUP_RAIL[RAIL_ORDER[RAIL_OF[index]]][0] });
export function setupProgress(el, index, review, onReview, stages = SETUP_STAGES, facts = {}) {
  const shown = review ?? index, reviewing = shown < index;
  const target = (i) => (i < 2 ? 0 : i === 2 ? 1 : i === 3 ? Math.min(Math.max(index, 2), 3) : 4);
  const plan = (i) => i === 1 && index >= 1;   // both plan stages are one page: one button
  const open = onReview && stages === SETUP_STAGES ? (i) => (plan(i) ? null
    : { key: "guided-stage-" + target(i), onclick: () => onReview(target(i)) }) : null;
  const reached = index === 0 ? 0 : RAIL_OF[index];
  return setupRail(el, { at: RAIL_OF[shown], reached, open,
    unprotected: facts.unprotected, scope: "guided", cls: "guided-progress",
    label: "Device setup progress", visibleStatus: "Device setup", reviewing,
    note: !reviewing && shown === 1 ? "Every device joins with the invite link." : "" });
}
