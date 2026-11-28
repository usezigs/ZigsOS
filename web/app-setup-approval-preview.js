import { counted } from "./app-kit.js";
import { el } from "./app-dom.js";
import { icon } from "./app-icons.js";
import { approvalParticipantLabel } from "./onboarding-intent.js";

// A local planning example. The selected wallet rule and setup state are separate.
export function setupApprovalPreview(draft, heading = "Try the approval rule") {
  const { n, t, ownership } = draft;
  const shared = ownership === "shared";
  const unavailable = new Set(draft.exampleUnavailable?.filter(index => index < n));
  const result = el("p", { class: "intent-approval-result", role: "status", "aria-atomic": "true" });
  const updateResult = () => {
    const available = n - unavailable.size;
    result.textContent = available + " of " + n + (shared ? " people" : " devices") + " available. "
      + (available >= t ? "Enough to meet the rule." : "Too few to approve a payment.")
      + " Each payment needs " + counted(t, "approval") + ".";
  };
  const participants = Array.from({ length: n }, (_, i) => {
    const label = approvalParticipantLabel(ownership, i);
    const state = el("span", { class: "small muted", "aria-hidden": "true" });
    const button = el("button", { type: "button", class: "intent-example-device",
      "data-key": "approval-example-" + i, "aria-label": label + " available in example",
      onclick: () => {
        if (unavailable.has(i)) unavailable.delete(i);
        else unavailable.add(i);
        draft.exampleUnavailable = [...unavailable];
        updateButton();
        updateResult();
      } },
      icon(shared ? "people" : "browser"), el("span", {},
        el("strong", {}, label), state));
    const updateButton = () => {
      const available = !unavailable.has(i);
      state.textContent = available ? "Available" : "Unavailable";
      button.setAttribute("aria-pressed", String(available));
    };
    updateButton();
    return el("li", {}, button);
  });
  updateResult();
  return el("section", { class: "intent-approval-example", "aria-labelledby": "approval-example-title" },
    el("h4", { id: "approval-example-title" }, heading),
    el("p", { class: "small muted" }, shared
      ? "Each person uses one device. Change who’s available in this example after setup."
      : "Change which devices are available in this example after setup."),
    el("ul", {}, participants),
    result,
    !shared && n === 3 ? el("p", { class: "small muted" },
      "A reserve device can approve. A recovery file restores an enrolled device’s access.") : null);
}
