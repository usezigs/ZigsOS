// Presentation only: callers supply the existing payment facts, never membership/connectivity.
// Standalone DOM builder keeps this display component independent of wallet actions/state.
const counted = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== null && value !== undefined && value !== false) node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false)
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return node;
};

const svg = (tag, attrs, ...children) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
};

const MILESTONE_PATHS = {
  setup: "M5 15c2 0 3-.8 4-3l2-5 2 9 2-4c1-2 2-3 4-3",
  approval: "M6 12c2 0 3 1 5 3 2-3 4-5 7-7",
  signature: "M5 16c1-2 2-3 4-4l6-6 3 3-6 6c-2 1-4 2-7 1Zm1 3c3-2 6-2 9-1 2 .5 3 .5 4 0",
  proof: "m12 5 6 3.5v7L12 19l-6-3.5v-7L12 5Zm-3 7 2 2 4-4",
  submitted: "M5 18c1-5 4-8 10-9l-2-3 6-1v6l-3-2c-5 1-8 4-11 9",
  confirmed: "M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm-4 8 3 3 5-6",
};

// A settled glyph provides the same meaning with or without animation.
export function milestoneMark(stage) {
  if (!globalThis.document?.createElementNS) return null;
  return svg("svg", { class: "wallet-milestone", viewBox: "0 0 24 24",
    "aria-hidden": "true", focusable: "false" },
  svg("path", { class: "wallet-milestone-trace", d: MILESTONE_PATHS[stage],
    pathLength: "100", fill: "none" }));
}

function approvalQuorum(confirmed, required, known) {
  const ratio = known && Number.isInteger(required) && required > 0
    ? Math.min(1, confirmed / required) : 0;
  return el("span", { class: "approval-quorum", "aria-hidden": "true" },
    svg("svg", { class: "approval-quorum-ring", viewBox: "0 0 80 80", focusable: "false" },
      svg("circle", { class: "approval-quorum-track", cx: "40", cy: "40", r: "34", fill: "none" }),
      svg("circle", { class: "approval-quorum-value", cx: "40", cy: "40", r: "34", fill: "none",
        pathLength: "100", visibility: ratio > 0 ? "visible" : "hidden",
        "stroke-dasharray": `${ratio * 100} 100` })),
    ratio === 1 ? milestoneMark("approval") : el("span", { class: "approval-quorum-center" }));
}

// Neutral hardware geometry denotes a configured participant, never online presence.
export const SignerConnection = () => el("span", { class: "signer-connection", "aria-hidden": "true" });
export function SignerNode({ id, name, detail, received = false, joined = true, motionValue }) {
  return el("li", { class: "signer-node approval-device" + (received ? " received" : "")
    + (joined ? "" : " unjoined"),
    "data-motion-watch": motionValue === undefined ? null : "approval:zec:" + id,
    "data-motion-value": motionValue },
    SignerConnection(),
    el("span", { class: "approval-node signer-hardware", "aria-hidden": "true", "data-motion-mark": "" },
      el("span", { class: "signer-hardware-face" },
        received ? milestoneMark("approval") : String(id))),
    el("span", { class: "signer-node-name approval-device-name" }, name),
    el("span", { class: "signer-node-state approval-device-state" }, detail));
}

export const ThresholdIndicator = ({ required, total }) => el("div", { class: "threshold-indicator" },
  el("span", { class: "threshold-numeral", "aria-hidden": "true" }, String(required),
    el("span", {}, " / " + total)),
  el("div", {}, el("strong", {}, counted(required, "approval") + " required"),
    el("span", {}, "From " + total + " configured devices")));

/** Configuration only. Joined records never stand in for transaction approval or connectivity. */
export function SharedControlVisual({ required, total, participants = [], loaded = false }) {
  const joined = participants.filter((p) => p.joined).length;
  return el("section", { class: "shared-control", "aria-label": "Shared control configuration" },
    el("div", { class: "shared-control-heading" }, el("span", { class: "label" }, "Shared between your devices"),
      el("h3", {}, required + " of " + total + " devices approve each payment.")),
    ThresholdIndicator({ required, total }),
    total <= 7 && participants.length === total
      ? el("ol", { class: "shared-control-nodes", "aria-label": "Configured devices" },
        participants.map((p) => SignerNode({ ...p, detail: !loaded ? "Reading record" : p.joined ? "Joined" : "Not joined" })))
      : el("p", { class: "small muted" }, "Individual device records are unavailable."),
    el("div", { class: "shared-control-foot" },
      el("p", { class: "shared-control-joined" }, loaded ? joined + " of " + total + " devices joined" : "Reading joined devices…"),
      el("p", {}, "Devices cooperate to authorise payments. Signing shares stay separate."),
      el("p", { class: "shared-control-disclosure" }, "Joined does not mean online or approved. This is your wallet configuration, not payment progress.")));
}

/** Approval records are distinct from signing shares, submission and network confirmation.
 * `participants` is optional and contains only already-visible device labels and approval facts.
 * Without those facts the component renders an aggregate, never invented device statuses.
 */
export function ApprovalVisualization({ required, total, confirmed, previous, stage, participants,
  error = false, isBusy = false, context = "", showStage = true }) {
  const known = Number.isInteger(confirmed) && confirmed >= 0 && confirmed <= total;
  const count = known ? confirmed + " of " + required : "Count unavailable";
  const lastChecked = !known && Number.isInteger(previous) && previous > 0 && previous <= total
    ? "Last checked: " + previous + " approval record" + (previous === 1 ? "" : "s") + "." : "";
  const summary = (known ? confirmed + " of " + required + " required approvals received. "
    : "Approval count unavailable. ") + (lastChecked ? lastChecked + " " : "")
    + (isBusy ? "Checking approval records. " : "")
    + stage.title + ". " + stage.detail;
  const individual = known && total <= 5 && participants?.length === total
    && participants.every((p) => typeof p.confirmed === "boolean")
    && participants.filter((p) => p.confirmed).length === confirmed;
  const tone = error ? "attention" : isBusy ? "checking" : "active";
  return el("section", { class: "approval-visualization " + tone,
    "aria-label": "Payment approval progress", "data-approval-context": context,
    "data-approval-summary": summary },
  el("div", { class: "approval-policy" },
    el("span", {}, "Approval rule"), el("strong", {}, required + " of " + total + " devices")),
  el("div", { class: "approval-stage" },
    approvalQuorum(confirmed, required, known),
    el("div", { class: known ? "approval-count" : "approval-count unavailable" }, el("strong", {}, count),
      el("span", {}, known ? "required approvals received" : "Approval records not available")),
    lastChecked ? el("p", { class: "small muted" }, lastChecked) : null,
    showStage ? el("p", { class: "approval-current" }, stage.title) : null,
    isBusy ? el("p", { class: "small muted" }, "Checking approval records…") : null),
  individual ? el("ol", { class: "approval-constellation", "aria-label": "Device approval records" },
    participants.map((p) => SignerNode({ ...p, received: p.confirmed,
      detail: p.confirmed ? "Approval recorded" : "Not received",
      motionValue: error || isBusy ? "unknown" : p.motionValue })))
    : el("div", { class: "approval-aggregate" },
      el("p", {}, known ? counted(confirmed, "approval record") + " received across " + counted(total, "device") + "."
        : "Individual approval records are unavailable."),
      el("p", { class: "small muted" }, "Aggregate progress · no individual device status shown")),
  el("p", { class: "approval-legend" },
    (individual ? "✓ Approval received · · Not received. Device positions are illustrative, not network connections. "
      : "Approval records are shown as a count, not individual device status. ")
    + "Approvals do not mean the payment is signed, submitted or in a block."));
}

// The app rebuilds its drawer on redraw. Keep one live region outside that replaced subtree,
// within the persistent modal host. Announce only changed summaries for the same open payment.
let live, previous;
export function announceApprovalProgress(document) {
  const panel = document.querySelector(".approval-visualization");
  if (!panel) { live?.remove(); live = null; previous = null; return; }
  const context = panel.dataset.approvalContext, summary = panel.dataset.approvalSummary;
  if (!live?.isConnected) {
    live = el("div", { class: "sr-only", role: "status", "aria-live": "polite", "aria-atomic": "true" });
    document.getElementById("app").after(live);
  }
  // aria-modal restricts exploration to the dialog; explicitly own the persistent announcement.
  live.id = "payment-approval-announcement";
  panel.closest("[role=dialog]")?.setAttribute("aria-owns", live.id);
  if (previous?.context === context && previous.summary !== summary) live.textContent = summary;
  else if (previous?.context !== context) live.textContent = "";
  previous = { context, summary };
}
