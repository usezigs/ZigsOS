import { BUSINESS_WALLET_LIMIT, PRO_PRICE_LAMPORTS } from "./wallet-plan-model.js";

// Availability is presentation state for the isolated example, never entitlement authority.
export function createWorkspaceAccess({ node: h, button, render }) {
  let enterprise = false, business = false, exploring = false, pending = null, previousFocus = null;
  let plan = new URLSearchParams(location.search).get("plan") === "individual" ? "individual" : "business";
  const monthlyPrice = (BigInt(PRO_PRICE_LAMPORTS) / 1_000_000_000n).toString() + " SOL";
  const mutating = /^(Create|Issue|Request|Prepare|Invite|Freeze|Unfreeze|Fund|Save|Approve|Activate|Replay|Run delivery|Pause|Submit|Record|Edit settlement|Preview next)/;
  const businessAction = /^(Create|Issue|Request|Prepare|Propose|New |Invite|Fund|Save|Approve|Submit|Record|Add|Allocate|Build|Resolve|Suspend|Restore|Load CSV|Export|Review wallet duties)/;
  const lockedBusiness = () => business && plan === "individual";
  const upgrade = h("dialog", { class: "workspace-surface ws-upgrade-dialog", "aria-labelledby": "workspace-upgrade-title" });
  let upgradeStep = "terms", upgradeSource = null;
  function closeUpgrade() { upgrade.close(); if (upgradeSource?.isConnected) upgradeSource.focus(); }
  function drawUpgrade() {
    const review = upgradeStep === "review";
    upgrade.replaceChildren(h("header", { class: "ws-upgrade-head" }, h("h2", { id: "workspace-upgrade-title", tabindex: "-1" }, review ? "Review Business subscription" : "Upgrade to Business"),
      button("Close", closeUpgrade, false, { class: "ws-access-close", "aria-label": "Close upgrade" })),
    h("div", { class: "ws-upgrade-body" }, h("p", { class: "ws-upgrade-price" }, monthlyPrice, h("span", {}, " / month")),
      h("p", { class: "ws-muted" }, "Per business · up to " + BUSINESS_WALLET_LIMIT + " wallets · unlimited members"),
      review ? h("dl", { class: "ent-facts" }, [["Plan", "Business"], ["Billing period", "One month"], ["Subscription amount", monthlyPrice], ["Network fee", "Separate · requires a live quote"], ["Payment status", "Local preview · no payment collected"]]
        .map(([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, value)))) : h("ul", { class: "ws-upgrade-features" },
        ["Team roles and wallet permissions", "Treasury, shared recipients, and payout runs", "Payroll planning and expense reviews", "Accounting exports and support workflows"].map(text => h("li", {}, text))),
      h("p", { class: "ws-upgrade-disclosure" }, "Your wallet’s signing rule stays in place. Enterprise integrations require separate sales access."),
      h("p", { class: "ws-upgrade-local", role: "note" }, review ? "This local walkthrough does not collect SOL or activate a paid subscription. Live billing requires a verified private-payment invoice and receipt."
        : "You are viewing an example plan. The next step previews subscription review; no funds are collected.")),
    h("footer", { class: "ws-upgrade-actions" }, button(review ? "Back" : "Keep Individual", () => { if (review) { upgradeStep = "terms"; drawUpgrade(); } else closeUpgrade(); }),
      button(review ? "Activate Business preview" : "Subscribe · " + monthlyPrice + " / month", () => {
        if (!review) { upgradeStep = "review"; drawUpgrade(); return; }
        plan = "business"; upgrade.close(); render(); document.querySelector("#workspace-title")?.focus();
      }, true, { "data-access-internal": "true" })));
    upgrade.querySelector("h2").focus();
  }
  function openUpgrade(source) {
    upgradeSource = source || document.activeElement; upgradeStep = "terms";
    if (!upgrade.isConnected) document.body.append(upgrade);
    drawUpgrade(); upgrade.showModal(); upgrade.querySelector("h2").focus();
  }
  upgrade.addEventListener("cancel", event => { event.preventDefault(); closeUpgrade(); });
  const copy = h("p", { class: "ws-access-copy" });
  const sales = h("a", { class: "ws-btn primary", href: "mailto:contact@zigs.app?subject=Zigs%20Enterprise%20access" }, "Contact sales");
  const popover = h("section", { id: "workspace-access", class: "workspace-surface ws-access-popover", popover: "auto", role: "dialog", "aria-labelledby": "workspace-access-title" },
    h("div", { class: "ws-access-heading" }, h("h2", { id: "workspace-access-title" }, "Enterprise access"),
      button("Close", () => popover.hidePopover(), false, { class: "ws-access-close", "aria-label": "Close availability notice" })), copy,
    h("div", { class: "ws-actions" }, sales, button("Explore example flow", () => {
      const run = pending; pending = null; exploring = true; popover.hidePopover();
      if (run) { decorate(document.querySelector("#workspace")); run(); } else render();
    })));
  const labelOf = label => Array.isArray(label) ? label.filter(value => typeof value === "string").join(" ") : String(label);
  function restricted(label) { return (enterprise && !exploring && mutating.test(labelOf(label))) || (lockedBusiness() && businessAction.test(labelOf(label))); }
  function open(label, run, source) {
    if (lockedBusiness()) { openUpgrade(source); return; }
    previousFocus = source || document.activeElement;
    pending = run || null; copy.textContent = "These features are not available yet. Contact sales to discuss access, or explore the example workflow.";
    sales.href = "mailto:contact@zigs.app?subject=" + encodeURIComponent("Zigs Enterprise access — " + label);
    if (!popover.isConnected) document.body.append(popover);
    popover.showPopover();
    sales.focus();
  }
  function decorate(root) {
    if (!root) return;
    root.querySelectorAll("button").forEach(element => {
      const isUpgradeControl = element.classList.contains("ws-upgrade-control");
      const lock = !isUpgradeControl && enterprise && !exploring && (element.type === "submit" || mutating.test(element.textContent.trim()));
      const premium = !isUpgradeControl && lockedBusiness() && (element.type === "submit" || businessAction.test(element.textContent.trim()));
      const generated = element.hasAttribute("data-unavailable") || element.hasAttribute("data-upgrade-required");
      element.toggleAttribute("data-unavailable", lock); element.toggleAttribute("data-upgrade-required", premium);
      if (lock || premium) { element.setAttribute("aria-disabled", "true"); element.setAttribute("aria-haspopup", "dialog"); }
      else if (generated) {
        element.removeAttribute("aria-disabled"); element.removeAttribute("aria-haspopup");
      }
    });
  }
  popover.addEventListener("toggle", event => { if (event.newState === "closed" && !exploring && previousFocus?.isConnected) previousFocus.focus(); });
  return {
    restricted, open, decorate,
    businessLocked: lockedBusiness,
    individual: () => plan === "individual",
    planControl() {
      return h("label", { class: "ws-plan-control" }, h("span", {}, "Example plan"), h("select", { class: "ws-input", "aria-label": "Example plan", value: plan, onchange: event => {
        if (event.target.value === "business" && plan === "individual") { event.target.value = plan; openUpgrade(event.target); }
        else if (event.target.value === "individual") { plan = "individual"; exploring = false; render(); }
      } }, h("option", { value: "individual", selected: plan === "individual" ? "selected" : null }, "Individual"), h("option", { value: "business", selected: plan === "business" ? "selected" : null }, "Business · " + monthlyPrice + "/month")));
    },
    upgradeControl() { return button("Upgrade · " + monthlyPrice + "/month", event => openUpgrade(event.currentTarget), true, { class: "ws-btn primary ws-upgrade-control", "aria-haspopup": "dialog" }); },
    page(tier) { enterprise = tier === "enterprise"; business = tier === "business"; if (!enterprise) { exploring = false; if (popover.matches(":popover-open")) popover.hidePopover(); }
      document.querySelector("#workspace")?.toggleAttribute("data-enterprise-unavailable", enterprise);
      document.querySelector("#workspace")?.toggleAttribute("data-business-locked", lockedBusiness()); },
    control() { return button("Unavailable · Contact sales", event => open("Enterprise features", null, event.currentTarget), false, { class: "ws-btn ws-access-status", "aria-haspopup": "dialog" }); },
    captureSubmit(event) {
      if (!lockedBusiness() && (!enterprise || exploring)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const form = event.target, submitter = event.submitter;
      if (lockedBusiness()) { openUpgrade(submitter); return; }
      open("Enterprise action", () => form.requestSubmit(submitter || undefined), submitter);
    },
  };
}
