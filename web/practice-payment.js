import { createInterfaceMotionScope } from "./interface-motion.js";

// These illustrative terms and steps belong only to the practice panel.
const stages = [
  { id: "review", title: "Review the demo payment", detail: "Both demo devices must approve.",
    action: "Request demo approvals", laptop: "Starts the request", phone: "Waiting", approvals: 0 },
  { id: "laptop", title: "Laptop acts next", detail: "The request is open. The laptop can now approve.",
    action: "Approve on demo laptop", laptop: "Acts next", phone: "Waiting", approvals: 0 },
  { id: "phone", title: "Phone acts next", detail: "On the phone, open Approvals and check the same payment.",
    action: "Approve on demo phone", laptop: "Approved", phone: "Acts next", approvals: 1 },
  { id: "prepare", title: "Both devices approved", detail: "The devices sign and Zigs builds a proof before sending.",
    action: "Simulate preparation", laptop: "Approved", phone: "Approved", approvals: 2 },
  { id: "ready", title: "Ready to send", detail: "Demo signing and preparation are complete. Sending is a separate action.",
    action: "Finish practice", laptop: "Approved", phone: "Approved", approvals: 2 },
];

export function createPracticePayment(el, icon, { onFinish }) {
  const terms = el("dl", { class: "practice-payment-terms" },
    term("Network", "Zcash Testnet"), term("Recipient", "Example recipient"),
    term("Amount", "0.25 ZEC", true), term("Network fee", "0.0001 ZEC", true),
    term("Total", "0.2501 ZEC", true, "practice-payment-total"));
  function term(label, value, monetary = false, className) {
    return el("div", { class: className },
      el("dt", {}, label), el("dd", { class: monetary ? "practice-payment-value" : null }, value));
  }

  function device(name, iconName) {
    const status = el("span", { class: "practice-payment-device-state" });
    const node = el("div", { class: "practice-payment-device" },
      el("span", { class: "practice-payment-device-icon" }, icon(iconName)), el("span", {}, name), status);
    return { status, node };
  }
  const laptop = device("Laptop", "laptop"), phone = device("Phone", "phone");
  const connector = el("span", { class: "practice-payment-connector", "data-practice-handoff": "",
    "aria-hidden": "true" }, el("span", { class: "practice-payment-pulse" }));
  const diagram = el("div", { class: "practice-payment-diagram", "aria-hidden": "true" }, laptop.node, connector, phone.node);
  const title = el("h4", { class: "practice-payment-stage-title" });
  const detail = el("p", { class: "practice-payment-stage-detail" });
  const count = el("span", { class: "practice-payment-count" });
  const status = el("div", { class: "practice-payment-status", role: "status", "aria-atomic": "true" },
    el("div", { class: "practice-payment-status-heading" }, title, count), detail);
  const primary = el("button", { class: "btn primary", type: "button", "data-practice-advance": "",
    "data-key": "practice-payment-advance", onclick: advance });
  const skip = el("button", { class: "btn ghost", type: "button", "data-practice-skip": "",
    "data-key": "practice-payment-skip", onclick: () => { if (active) onFinish("skipped"); } }, "Skip practice");
  const element = el("section", { class: "practice-payment", "data-practice-payment": "", "aria-label": "Practice payment" },
    el("header", { class: "practice-payment-header" }, el("h3", {}, "Demo wallet"),
      el("p", {}, "No funds move.")),
    el("div", { class: "practice-payment-body" }, terms, el("div", { class: "practice-payment-flow" },
      diagram, status, el("div", { class: "practice-payment-actions" }, primary, skip))));

  let active = false, index = 0;
  const motion = createInterfaceMotionScope(element, { onChange: () => { if (!motion.allowed()) stopHandoff(); } });
  motion.on(connector, "animationend", event => {
    if (event.animationName === "practice-approval-handoff") stopHandoff();
  });

  function stopHandoff() {
    connector.removeAttribute("data-crossing");
  }

  function playHandoff() {
    if (!motion.allowed() || connector.closest("[hidden],[inert]")) return;
    const { top, bottom, right, left } = connector.getBoundingClientRect();
    const view = connector.ownerDocument.defaultView;
    if (bottom > 0 && top < view.innerHeight && right > 0 && left < view.innerWidth) {
      connector.setAttribute("data-crossing", "");
    }
  }

  function paint() {
    const stage = stages[index];
    element.dataset.practiceStage = stage.id;
    title.textContent = stage.title;
    count.textContent = `${stage.approvals} of 2 approvals`;
    detail.textContent = stage.detail;
    primary.textContent = stage.action;
    for (const [node, label] of [[laptop, stage.laptop], [phone, stage.phone]]) {
      node.status.textContent = label;
      node.node.dataset.deviceState = label === "Approved" ? "approved" : label === "Acts next" ? "next" : "waiting";
    }
    skip.hidden = stage.id === "ready";
  }

  function advance() {
    if (!active) return;
    if (index === stages.length - 1) return onFinish("completed");
    stopHandoff();
    index += 1;
    paint();
    // Longer instructions can add a line without changing keyboard focus.
    const dock = element.ownerDocument.getElementById("tab-bar")?.getBoundingClientRect();
    if (dock?.height && element.ownerDocument.activeElement === primary) {
      const overlap = primary.getBoundingClientRect().bottom + 8 - dock.top;
      if (overlap > 0) element.ownerDocument.defaultView.scrollBy({ top: overlap, behavior: "instant" });
    }
    if (stages[index].id === "phone") playHandoff();
  }

  paint();
  return {
    element,
    setActive(next) {
      active = next;
      if (!active) stopHandoff();
    },
    beforeReattach: stopHandoff,
    destroy() {
      active = false;
      stopHandoff();
      motion.destroy();
    },
  };
}
