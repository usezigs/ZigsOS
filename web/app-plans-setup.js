import { sculptedIcon } from "./app-icons.js";
import { el, act } from "./app-dom.js";
import { ui } from "./app-state.js";
import { passkeyProtected } from "./app-keystore.js";
import { render } from "./app-loop.js";
import { sidebarIcon } from "./sidebar-icons.js";
import { BUSINESS_WALLET_LIMIT, planPrice as commercialPrice, promotionStatus, subscriptionActive } from "./wallet-plan-model.js";
import { createBusinessProfile, loadKnownBusinesses, planServiceClient, planState,
  plansFeatureEnabled, refreshBusiness, refreshPlanCampaign, warmPlanCampaign } from "./app-plan-state.js";

export function freeWalletCounter() {
  if (!plansFeatureEnabled()) return null;
  warmPlanCampaign();
  const value = promotionStatus(planState.campaign);
  return el("section", { class: "wallet-plan-counter", "data-key": "free-wallet-counter", "aria-label": "Free Individual wallet availability" },
    el("div", { class: "wallet-plan-counter-line" }, el("p", {}, value.available ? value.text : "Free wallet availability"),
      el("button", { class: "btn ghost sm", type: "button", disabled: planState.campaignLoading,
        "aria-label": "Refresh free wallet availability", onclick: () => refreshPlanCampaign(true) }, sidebarIcon("restore"))),
    value.available ? el("progress", { max: 10000, value: value.claimed,
      "aria-label": value.text }) : null,
    el("p", { class: "small muted" }, planState.campaignError || (value.available
      ? `${value.remaining.toLocaleString("en-US")} available after reservations.`
      : "Checking availability before reserving your place.")));
}
export function walletTypeChoices() {
  if (!plansFeatureEnabled()) return null;
  const selected = ui.walletPlanKind || "individual";
  const option = (kind) => {
    const price = commercialPrice(kind, planState.campaign), business = kind === "business";
    return el("label", { class: "wallet-plan-choice" + (kind === selected ? " selected" : "") },
      el("input", { type: "radio", name: "wallet-plan", value: kind, checked: kind === selected,
        onchange: () => { ui.walletPlanKind = kind; ui.createError = null; render();
          if (business && passkeyProtected()) void loadKnownBusinesses(); } }),
      sculptedIcon(business ? "devices" : "wallet"),
      el("span", { class: "wallet-plan-choice-copy" }, el("strong", {}, business ? "Business wallet" : "Individual wallet"),
        el("span", { class: "small muted" }, business ? "Treasury and team payments."
          : "Shared device approvals."),
        el("span", { class: "wallet-plan-choice-price" }, business ? "1 SOL" : price.confirmed ? price.display : "Price pending",
          el("span", { class: "small muted" }, business ? " / month" : price.confirmed && !price.promotionEligible ? " once" : "")),
        el("span", { class: "small muted" }, business ? "10 wallets · unlimited members"
          : "First 10,000 free · then 0.1 SOL")));
  };
  return el("section", { class: "wallet-plan-start" },
    el("fieldset", { class: "wallet-plan-choices" }, el("legend", { class: "sr-only" }, "Wallet type"), option("individual"), option("business")),
    freeWalletCounter());
}
export function businessSetupSelector() {
  if (!plansFeatureEnabled() || ui.walletPlanKind !== "business") return null;
  const snapshots = Object.values(planState.snapshots), selected = planState.snapshots[planState.selectedBusiness];
  if (selected && planState.invoice?.scope === selected.business.id) return el("section", { class: "business-setup-selection" },
    planInvoiceReview(), el("button", { type: "button", class: "btn", onclick: () => { planState.invoice = null; render(); } }, "Back to subscription"));
  return el("section", { class: "business-setup-selection", "aria-label": "Business and subscription" },
    snapshots.length ? el("label", { class: "field" }, el("span", {}, "Business"),
      el("select", { class: "input", value: planState.selectedBusiness, onchange: (event) => {
        planState.selectedBusiness = event.target.value; planState.invoice = null; render();
      } }, el("option", { value: "" }, "Choose a business"), snapshots.map((s) => el("option", {
        value: s.business.id, selected: s.business.id === planState.selectedBusiness,
      }, s.business.label)))) : el("p", { class: "small muted" }, "No business is selected for this browser."),
    selected ? el("p", { class: "small" }, selected.business.walletCount + " of 10 wallets · "
      + (subscriptionActive(selected.business.subscription) ? "Pro active." : "Pro payment confirmation required.")) : null,
    el(selected ? "details" : "div", { class: "business-profile-create" }, selected ? el("summary", {}, "Create another business") : null,
    el("div", { class: "business-create-row" }, el("label", { class: "field" }, el("span", {}, "New business name"),
      el("input", { class: "input", id: "setup-business-name", value: ui.businessName || "", maxlength: "80",
        oninput: (event) => { ui.businessName = event.target.value; },
        onkeydown: (event) => { if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault(); event.currentTarget.closest(".business-create-row").querySelector("button").click();
        } } })),
    el("button", { class: selected ? "btn" : "btn primary", type: "button", disabled: !passkeyProtected() || planState.working,
      onclick: act(async () => {
        planState.working = true;
        try { await createBusinessProfile(ui.businessName || "Business"); }
        finally { planState.working = false; render(); }
      }) }, "Create business profile"))),
    selected && !subscriptionActive(selected.business.subscription) ? el("button", { class: "btn", type: "button",
      disabled: !selected.billingReady || selected.member.role !== "admin", onclick: act(async () => {
        const result = await planServiceClient().command(selected.business.id, { type: "billing.invoice" });
        planState.invoice = { ...result.invoice, scope: selected.business.id }; render();
      }) }, selected.member.role === "admin" ? "Review 1 SOL monthly Pro payment" : "Ask an admin to subscribe") : null,
    selected && !selected.billingReady ? el("p", { class: "small muted" }, "Private billing is unavailable here.") : null,
    planState.error ? el("p", { class: "callout bad", role: "alert" }, planState.error) : null);
}
export function planInvoiceReview() {
  const invoice = planState.invoice;
  if (!invoice) return null;
  const amount = invoice.amountLamports === "1000000000" ? "1 SOL" : "0.1 SOL";
  return el("section", { class: "plan-invoice-review", "aria-label": "Private payment invoice" },
    el("h4", {}, amount + (invoice.kind === "pro" ? " per business / month" : " once per wallet")),
    el("p", {}, (invoice.network === "devnet" ? "Solana Devnet" : "Solana Mainnet") + " · Zolana private payment"),
    invoice.receiver ? el("details", {}, el("summary", {}, "Private payment destination"),
      el("p", { class: "hex" }, invoice.receiver), el("p", { class: "small muted" },
        "Authorize the exact amount in a supported private wallet. Network fees are separate. Never send a public transfer as a substitute.")) : null,
    invoice.status === "paid" ? null : el("label", { class: "field" }, el("span", {}, "Private receipt reference"), el("input", { class: "input",
      value: invoice.receiptHint || "", oninput: (event) => { invoice.receiptHint = event.target.value; }, autocomplete: "off" })),
    invoice.status === "paid" ? null : el("button", { class: "btn primary", type: "button", disabled: invoice.checking, onclick: act(async () => {
      if (invoice.checking) return;
      invoice.checking = true; invoice.error = ""; render();
      try {
        const result = await planServiceClient().command(invoice.scope, { type: "billing.confirm",
          invoiceId: invoice.id, receiptHint: invoice.receiptHint || "" });
        if (planState.invoice !== invoice) return;
        planState.invoice = { ...result.invoice, scope: invoice.scope, walletId: invoice.walletId };
        if (invoice.scope !== "campaign") await refreshBusiness(invoice.scope);
      } catch (error) { invoice.error = error.message || "Could not check this payment. Try again."; }
      finally { invoice.checking = false; render(); }
    }) }, invoice.checking ? "Checking payment…" : "Check private payment"),
    invoice.error ? el("p", { class: "callout bad", role: "alert" }, invoice.error) : null,
    el("p", { class: "small muted", role: "status" }, invoice.status === "paid" ? "Payment confirmed." : "Awaiting a verified receipt. Check before paying again."));
}
export function planReviewBlocker() {
  if (ui.walletPlanKind !== "business") {
    if (planState.invoice?.scope === "campaign") return planState.invoice.status === "paid" ? "" : "Verify the payment to continue.";
    return commercialPrice("individual", planState.campaign).confirmed ? "" : "Refresh availability to confirm your price.";
  }
  const selected = planState.snapshots[planState.selectedBusiness];
  if (!selected) return "Choose or create a business to continue.";
  if (selected.member.role !== "admin") return "A billing admin must create this wallet.";
  if (!subscriptionActive(selected.business.subscription)) return "Activate Pro to create this wallet.";
  return selected.business.walletCount >= BUSINESS_WALLET_LIMIT ? "All 10 wallet places are in use." : "";
}
export function walletPlanReview() {
  if (!plansFeatureEnabled()) return null;
  const kind = ui.walletPlanKind || "individual", price = commercialPrice(kind, planState.campaign);
  if (kind === "individual" && planState.invoice?.scope === "campaign") return planInvoiceReview();
  if (kind === "business" && planState.selectedBusiness && planState.invoice?.scope === planState.selectedBusiness) return businessSetupSelector();
  return el("section", { class: "wallet-plan-review" }, el("h4", {}, price.label),
    el("p", {}, kind === "business" ? "1 SOL / month · 10 wallets · unlimited members"
      : !price.confirmed ? "Checking the launch offer. Your price will be confirmed before you create the wallet."
        : price.promotionEligible ? "Free launch place, subject to the server reservation. No monthly fee."
        : "0.1 SOL once per wallet after the free launch offer. No monthly fee."),
    el("details", { class: "plan-disclosure" }, el("summary", {}, "Transaction fees"),
      el("p", {}, "Zigs charges " + (kind === "business" ? "0.10%" : "0.50%") + " on swaps and " + (kind === "business" ? "0%" : "0.20%") + " on new DeFi deposits and staking. Review the fee and net amount before each transaction. Network and provider costs are shown separately.")),
    kind === "business" ? businessSetupSelector() : !price.confirmed ? freeWalletCounter() : null);
}
