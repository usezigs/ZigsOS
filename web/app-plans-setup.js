import { el, act } from "./app-dom.js";
import { ui } from "./app-state.js";
import { passkeyProtected } from "./app-keystore.js";
import { render } from "./app-loop.js";
import { sidebarIcon } from "./sidebar-icons.js";
import { planPrice as commercialPrice, promotionStatus, subscriptionActive } from "./wallet-plan-model.js";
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
      ? `${value.remaining.toLocaleString("en-US")} free places available. Pending reservations are held separately.`
      : "Checking the server counter. No place is claimed until wallet creation is confirmed.")));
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
      el("span", { class: "wallet-plan-choice-copy" }, el("strong", {}, business ? "Business wallet" : "Individual wallet"),
        el("span", { class: "small muted" }, business ? "Team treasury, payroll, expenses, and accounting."
          : "Shared control across your devices, payments, and recovery."),
        el("span", { class: "wallet-plan-choice-price" }, business ? "1 SOL" : price.display,
          el("span", { class: "small muted" }, business ? " per business / month" : " once per wallet")),
        el("span", { class: "small muted" }, business ? "Pro plan · up to 10 wallets · unlimited members"
          : "First 10,000 free · then 0.1 SOL · no monthly fee")));
  };
  return el("section", { class: "wallet-plan-start" },
    el("fieldset", { class: "wallet-plan-choices" }, el("legend", { class: "sr-only" }, "Wallet type"), option("individual"), option("business")),
    freeWalletCounter(), selected === "business" ? el("p", { class: "small muted" },
      "Business administration uses this browser's passkey-protected identity. Billing access never grants a signing share.") : null);
}
export function businessSetupSelector() {
  if (!plansFeatureEnabled() || ui.walletPlanKind !== "business") return null;
  const snapshots = Object.values(planState.snapshots), selected = planState.snapshots[planState.selectedBusiness];
  return el("section", { class: "business-setup-selection" }, el("h4", {}, "Business and subscription"),
    snapshots.length ? el("label", { class: "field" }, el("span", {}, "Business"),
      el("select", { class: "input", value: planState.selectedBusiness, onchange: (event) => {
        planState.selectedBusiness = event.target.value; planState.invoice = null; render();
      } }, el("option", { value: "" }, "Choose a business"), snapshots.map((s) => el("option", {
        value: s.business.id, selected: s.business.id === planState.selectedBusiness,
      }, s.business.label)))) : el("p", { class: "small muted" }, "No business is selected for this browser."),
    selected ? el("p", { class: "small" }, selected.business.label + " · " + selected.business.walletCount + " of 10 wallet places used. "
      + (subscriptionActive(selected.business.subscription) ? "Pro subscription active." : "Pro payment confirmation required.")) : null,
    el("div", { class: "business-create-row" }, el("label", { class: "field" }, el("span", {}, "New business name"),
      el("input", { class: "input", id: "setup-business-name", value: ui.businessName || "", maxlength: "80",
        oninput: (event) => { ui.businessName = event.target.value; } })),
    el("button", { class: "btn", type: "button", disabled: !passkeyProtected() || planState.working,
      onclick: act(async () => {
        planState.working = true;
        try { await createBusinessProfile(ui.businessName || "Business"); }
        finally { planState.working = false; render(); }
      }) }, "Create business profile")),
    selected && !subscriptionActive(selected.business.subscription) ? el("button", { class: "btn", type: "button",
      disabled: !selected.billingReady || selected.member.role !== "admin", onclick: act(async () => {
        const result = await planServiceClient().command(selected.business.id, { type: "billing.invoice" });
        planState.invoice = { ...result.invoice, scope: selected.business.id }; render();
      }) }, selected.member.role === "admin" ? "Review 1 SOL monthly Pro payment" : "Ask an admin to subscribe") : null,
    selected && !selected.billingReady ? el("p", { class: "small muted" }, "Private billing is not configured on this server. No payment is requested.") : null,
    planState.invoice ? planInvoiceReview() : null,
    planState.error ? el("p", { class: "callout bad", role: "alert" }, planState.error) : null);
}
export function planInvoiceReview() {
  const invoice = planState.invoice;
  if (!invoice) return null;
  const amount = invoice.amountLamports === "1000000000" ? "1 SOL" : "0.1 SOL";
  return el("section", { class: "plan-invoice-review", "aria-label": "Private payment invoice" },
    el("h4", {}, invoice.kind === "pro" ? "Business wallet · Pro plan" : "Individual wallet purchase"),
    el("dl", { class: "kv" }, el("dt", {}, "Price"), el("dd", {}, amount + (invoice.kind === "pro" ? " per business / month" : " once per wallet")),
      el("dt", {}, "Network and route"), el("dd", {}, (invoice.network === "devnet" ? "Solana Devnet" : "Solana Mainnet") + " · Zolana private payment"),
      el("dt", {}, "Payment state"), el("dd", {}, invoice.status === "paid" ? "Confirmed by the server" : "Awaiting verified private receipt")),
    invoice.receiver ? el("details", {}, el("summary", {}, "Private payment destination"),
      el("p", { class: "hex" }, invoice.receiver), el("p", { class: "small muted" },
        "Authorize the exact amount in a supported private wallet. Network fees are separate. Never send a public transfer as a substitute.")) : null,
    el("label", { class: "field" }, el("span", {}, "Private receipt reference"), el("input", { class: "input",
      value: ui.billingReceipt || "", oninput: (event) => { ui.billingReceipt = event.target.value; }, autocomplete: "off" })),
    el("button", { class: "btn", type: "button", onclick: act(async () => {
      const result = await planServiceClient().command(invoice.scope, { type: "billing.confirm",
        invoiceId: invoice.id, receiptHint: ui.billingReceipt || "" });
      planState.invoice = { ...result.invoice, scope: invoice.scope };
      if (invoice.scope !== "campaign") await refreshBusiness(invoice.scope);
      render();
    }) }, "Check private payment"),
    el("p", { class: "small muted" }, "A submitted reference does not grant access. Check status before making another payment."));
}
export function walletPlanReview() {
  if (!plansFeatureEnabled()) return null;
  const kind = ui.walletPlanKind || "individual", price = commercialPrice(kind, planState.campaign);
  return el("section", { class: "wallet-plan-review" }, el("h4", {}, price.label),
    el("p", {}, kind === "business" ? "1 SOL per business per month. Up to ten wallets; unlimited members."
      : price.promotionEligible ? "Free launch place, subject to the server reservation. No monthly fee."
        : "0.1 SOL once per wallet after the free launch offer. No monthly fee."),
    el("p", { class: "small muted" }, "Swaps: " + (kind === "business" ? "0.10%" : "0.50%")
      + " Zigs fee. New DeFi deposits and staking: " + (kind === "business" ? "0%" : "0.20%")
      + ". Applicable actions review their fee basis, amount, and net separately from network/provider costs."),
    kind === "business" ? businessSetupSelector() : planState.invoice?.scope === "campaign" ? planInvoiceReview() : null);
}
