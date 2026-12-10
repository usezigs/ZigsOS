import { icon } from "./app-icons.js";
import { el, act, copyBtn } from "./app-dom.js";
import { ui } from "./app-state.js";
import { PRO_INTERVAL, PRO_PRICE_DISPLAY } from "./plan-tier-model.js";
import { setupProtectionReady } from "./app-keystore.js";
import { render } from "./app-loop.js";
import { presentEducation } from "./app-motion.js";
import { onboardingCue } from "./onboarding-visuals.js";
import { sidebarIcon } from "./sidebar-icons.js";
import { BUSINESS_WALLET_LIMIT, FREE_INDIVIDUAL_LIMIT, INDIVIDUAL_PRICE_LAMPORTS, PlanError,
  planPrice as commercialPrice, promotionStatus, subscriptionActive } from "./wallet-plan-model.js";
import { launchCounterCard } from "./app-plan-counter-motion.js";
import { exactAmount } from "./payment-impact.js";
import { createBusinessProfile, loadKnownBusinesses, planServiceClient, planState,
  plansFeatureEnabled, proServiceClient, refreshBusiness, refreshWalletPro, refreshPlanCampaign, savedIndividualPrice, warmPlanCampaign } from "./app-plan-state.js";

export function freeWalletCounter({ alwaysShow = false } = {}) {
  const enabled = plansFeatureEnabled();
  if (!enabled && !alwaysShow) return null;
  if (enabled) warmPlanCampaign();
  const value = enabled ? promotionStatus(planState.campaign) : null;
  const live = Boolean(value?.available);
  return launchCounterCard({
    count: live ? value.remaining : FREE_INDIVIDUAL_LIMIT,
    limit: FREE_INDIVIDUAL_LIMIT,
    live,
    statusText: live ? value.text : (enabled ? value.text : ""),
    error: enabled ? planState.campaignError : "",
    loading: planState.campaignLoading,
    onRefresh: enabled ? () => refreshPlanCampaign(true) : null,
  });
}
function planArt3d(kind) {
  return el("span", { class: "plan-3d-badge", "aria-hidden": "true" },
    el("img", {
      class: "plan-3d-art",
      src: `/assets/plan-3d-${kind}.png`,
      alt: "",
      width: "48",
      height: "48",
      decoding: "async",
    }));
}

function individualPriceLabel(price) {
  if (!price.confirmed) return planState.campaignError ? "Price unavailable" : "Checking price";
  return price.promotionEligible ? "Free (0.1 SOL waived for launch)" : "0.1 SOL once";
}

function individualPriceNode(price) {
  if (!price.confirmed) {
    return el("span", { class: "wallet-plan-choice-price" },
      planState.campaignError ? "Price unavailable" : "Checking price");
  }
  if (!price.promotionEligible) {
    return el("span", { class: "wallet-plan-choice-price" }, "0.1 SOL once");
  }
  return el("span", { class: "wallet-plan-choice-price plan-price-stack" },
    el("span", { class: "plan-price-row" },
      el("del", { class: "plan-price-strike", "aria-label": "Normally 0.1 SOL once" }, "0.1 SOL"),
      el("span", { class: "plan-price-waived" }, "Free")),
    el("span", { class: "plan-price-sub" }, "Waived for launch"));
}

// Pro is paid for after the wallet exists. This only remembers to open its invoice then;
// leaving that invoice unpaid keeps an Individual wallet.
function addProChoice() {
  const ready = planState.campaign?.billingReady === true;
  if (!ready && ui.addPro) ui.addPro = false;
  return el("label", { class: "wallet-plan-choice wallet-plan-addon" + (ui.addPro ? " selected" : "") },
    el("input", { type: "checkbox", checked: ui.addPro === true, disabled: !ready,
      "data-key": "wallet-plan-add-pro", "aria-describedby": "wallet-plan-add-pro-note",
      onchange: (ev) => { ui.addPro = ev.target.checked; render(); } }),
    planArt3d("pro"),
    el("span", { class: "wallet-plan-choice-copy" }, el("strong", {}, "Add Pro"),
      el("span", { class: "small muted" }, "On-chain messages and Tor routing"),
      el("span", { class: "wallet-plan-choice-price plan-price-stack" },
        el("span", { class: "plan-price-row" }, "1 SOL / " + PRO_INTERVAL),
        el("span", { class: "plan-price-sub" }, "Up to 10 wallets · Free on Seeker")),
      el("span", { class: "small muted plan-addon-note", id: "wallet-plan-add-pro-note" },
        "Covers up to 10 wallets for 1 SOL / " + PRO_INTERVAL + ". Optional and never auto-charged.")));
}

export function walletTypeChoices() {
  if (!plansFeatureEnabled()) return null;
  const selected = ui.walletPlanKind || "individual";
  const option = (kind) => {
    const business = kind === "business";
    const priceNode = business
      ? el("span", { class: "wallet-plan-choice-price" }, "1 SOL / month")
      : individualPriceNode(commercialPrice(kind, planState.campaign));
    return el("label", { class: "wallet-plan-choice" + (kind === selected ? " selected" : "") },
      el("input", { type: "radio", name: "wallet-plan", value: kind, checked: kind === selected,
        "data-key": "wallet-plan-" + kind,
        onchange: () => {
          if (ui.walletPlanKind !== kind) planState.invoice = null;
          ui.walletPlanKind = kind; ui.createError = null; render();
          if (business) void loadKnownBusinesses();
        } }),
      planArt3d(business ? "pro" : "individual"),
      el("span", { class: "wallet-plan-choice-copy" },
        el("strong", {}, business ? "Enterprise wallet" : "Personal wallet"),
        el("span", { class: "small muted" },
          business ? "Up to 10 wallets · unlimited members"
            : "Shielded Zcash, private Solana, swaps & cards"),
        priceNode));
  };
  // Enterprise is arranged with sales; it cannot be created here.
  const later = (title, text, link) => el("section", { class: "wallet-plan-enterprise",
    "aria-label": title }, planArt3d("enterprise"), el("div", { class: "wallet-plan-enterprise-copy" },
    el("h3", {}, title), el("p", { class: "small muted" }, text), link || null));
  return el("section", { class: "wallet-plan-start" },
    el("fieldset", { class: "wallet-plan-choices" }, el("legend", { class: "sr-only" }, "Wallet type"),
      option("individual"), selected === "business" ? option("business") : null),
    selected === "individual" ? addProChoice() : null,
    later("Enterprise", "For organizations. Set up with our sales team.",
      el("span", { class: "wallet-plan-links" },
        el("a", { href: "mailto:contact@zigs.app?subject=Zigs%20Enterprise%20access" }, "Contact sales"),
        el("a", { href: "/workspace.html#enterprise", target: "_blank", rel: "noopener noreferrer" },
          "Explore Enterprise example"))),
    freeWalletCounter());
}
export function businessSetupSelector({ review = false } = {}) {
  if (!plansFeatureEnabled() || ui.walletPlanKind !== "business") return null;
  const snapshots = Object.values(planState.snapshots), selected = planState.snapshots[planState.selectedBusiness];
  if (!review && planCheckoutInvoice()) return el("section", { class: "business-setup-selection" },
    planInvoiceReview(), el("button", { type: "button", class: "btn", onclick: () => { planState.invoice = null; render(); } }, "Back to subscription"));
  return el("section", { class: "business-setup-selection", "aria-label": "Business and subscription" },
    snapshots.length ? el("label", { class: "field" }, el("span", {}, "Business"),
      el("select", { class: "input", value: planState.selectedBusiness, disabled: planState.working, onchange: (event) => {
        planState.selectedBusiness = event.target.value; planState.invoice = null; render();
      } }, el("option", { value: "" }, "Choose a business"), snapshots.map((s) => el("option", {
        value: s.business.id, selected: s.business.id === planState.selectedBusiness,
      }, s.business.label)))) : el("p", { class: "small muted", role: "status" },
      planState.profileLoading ? "Looking for your Business profile…" : "Create a Business profile to continue."),
    selected ? el("p", { class: "small muted" },
      (subscriptionActive(selected.business.subscription) ? "Active subscription · " : "")
      + selected.business.walletCount + " of " + BUSINESS_WALLET_LIMIT + " wallet places used") : null,
    el(selected ? "details" : "div", { class: "business-profile-create" }, selected ? el("summary", {}, "Create another business") : null,
    el("div", { class: "business-create-row" }, el("label", { class: "field" }, el("span", {}, "New business name"),
      el("input", { class: "input", id: "setup-business-name", value: ui.businessName || "", maxlength: "80",
        oninput: (event) => { ui.businessName = event.target.value; },
        onkeydown: (event) => { if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault(); event.currentTarget.closest(".business-create-row").querySelector("button").click();
        } } })),
    el("button", { class: selected ? "btn" : "btn primary", type: "button", disabled: !setupProtectionReady() || planState.working,
      onclick: act(async () => {
        planState.working = true;
        try { await createBusinessProfile(ui.businessName || "Business"); }
        finally { planState.working = false; render(); }
      }) }, "Create business profile"))),
    !review && selected && !subscriptionActive(selected.business.subscription) ? el("button", { class: "btn", type: "button",
      disabled: !selected.billingReady || selected.member.role !== "admin", onclick: act(async () => {
        const result = await planServiceClient().command(selected.business.id, { type: "billing.invoice" });
        planState.invoice = { ...result.invoice, scope: selected.business.id }; render();
      }) }, selected.member.role === "admin" ? "Review 1 SOL monthly Pro payment" : "Ask an admin to subscribe") : null,
    !review && selected && !selected.billingReady ? el("p", { class: "small muted" }, "Private billing is unavailable here.") : null,
    planState.error ? el("p", { class: "callout bad", role: "alert" }, planState.error) : null);
}
// Campaign invoices belong to one saved wallet setup. A different approval rule or name
// must never show that invoice as the terms for a new wallet.
function matchesIndividualDraft(draft) {
  const asked = ui.createDraft;
  if (draft?.kind !== "individual" || !asked) return false;
  const name = asked.name?.trim() || (asked.ownership === "shared" ? "Shared wallet"
    : asked.ownership === "personal" ? "My wallet" : "Treasury");
  return draft.setup.network === ui.net && draft.setup.n === asked.n
    && draft.setup.t === asked.t && draft.setup.name === name;
}

export function planCheckoutInvoice() {
  const invoice = planState.invoice;
  if (!invoice || !plansFeatureEnabled()) return null;
  if (ui.walletPlanKind === "business") {
    const selected = planState.snapshots[planState.selectedBusiness];
    return invoice.kind === "pro" && selected && invoice.scope === selected.business.id
      && selected.member.role === "admin" && selected.business.walletCount < BUSINESS_WALLET_LIMIT
      && (invoice.status === "paid" || !subscriptionActive(selected.business.subscription)) ? invoice : null;
  }
  const draft = planState.resume;
  return invoice.kind === "individual" && invoice.scope === "campaign" && invoice.walletId === draft?.walletId
    && matchesIndividualDraft(draft) ? invoice : null;
}

export function individualPlanNameLocked() {
  const draft = planState.resume;
  return plansFeatureEnabled() && ui.walletPlanKind !== "business" && !!draft?.invoice && matchesIndividualDraft(draft);
}

function individualReviewPrice() {
  const draft = planState.resume;
  const saved = matchesIndividualDraft(draft) ? savedIndividualPrice(draft) : null;
  if (["0", INDIVIDUAL_PRICE_LAMPORTS].includes(saved)) {
    return { confirmed: true, promotionEligible: saved === "0" };
  }
  return commercialPrice("individual", planState.campaign);
}

export function planReviewState() {
  const action = (value, blocker = "") => ({ action: value, blocker });
  if (!plansFeatureEnabled()) return action("create");
  const invoice = planCheckoutInvoice();
  if (ui.walletPlanKind !== "business") {
    if (invoice) return action(invoice.status === "paid" ? "create" : "checkout");
    const draft = planState.resume;
    if (draft?.kind === "individual" && draft.invoice && !matchesIndividualDraft(draft)) {
      return action("checkout", "Resume the saved wallet setup to use its existing payment.");
    }
    const price = individualReviewPrice();
    if (!price.confirmed) return action("create", "Refresh availability to confirm your price.");
    if (price.promotionEligible) return action("create");
    const alreadyReserved = matchesIndividualDraft(draft) && draft.invoice;
    return action("checkout", !alreadyReserved && planState.campaign?.billingReady === false
      ? "Private billing is unavailable here." : "");
  }
  const selected = planState.snapshots[planState.selectedBusiness];
  if (!selected) return action("create", "Choose or create a business to continue.");
  if (selected.member.role !== "admin") return action("create", "A billing admin must create this wallet.");
  if (selected.business.walletCount >= BUSINESS_WALLET_LIMIT) {
    return action("create", "All " + BUSINESS_WALLET_LIMIT + " wallet places are in use.");
  }
  if (subscriptionActive(selected.business.subscription)) return action("create");
  if (invoice?.status === "paid") return action("create", "Refresh the subscription status to continue.");
  if (invoice) return action("checkout");
  if (selected.billingReady) return action("checkout");
  const individual = individualReviewPrice(), draft = planState.resume;
  const compatibleDraft = !draft || draft.status === "complete" || matchesIndividualDraft(draft);
  return { ...action("checkout", "Business billing is unavailable here."),
    offerIndividual: compatibleDraft && individual.confirmed
      && (individual.promotionEligible || planState.campaign?.billingReady === true) };
}

export function planInvoiceExpired(invoice) {
  return invoice?.status !== "paid" && Number.isSafeInteger(invoice?.expiresAt)
    && (invoice.expiredByService === true || Date.now() >= invoice.expiresAt);
}

let invoiceExpiryTimer, invoiceExpiryDeadline;
function watchInvoiceExpiry(deadline) {
  if (invoiceExpiryDeadline === deadline) return;
  clearTimeout(invoiceExpiryTimer);
  invoiceExpiryDeadline = deadline;
  invoiceExpiryTimer = setTimeout(() => {
    invoiceExpiryDeadline = null;
    if (planState.invoice?.expiresAt === deadline) render();
  }, Math.min(Math.max(0, deadline - Date.now()), 2147483647));
}

export async function requestBusinessCheckout({ replaceExpired = false } = {}) {
  const { action, blocker } = planReviewState();
  if (ui.walletPlanKind !== "business" || action !== "checkout" || blocker) {
    throw new PlanError("checkout_unavailable", blocker || "Business checkout is unavailable.", 409);
  }
  const existing = planCheckoutInvoice();
  if (existing && (!replaceExpired || !planInvoiceExpired(existing))) return existing;
  const scope = planState.selectedBusiness;
  const stillSelected = () => ui.create && ui.walletPlanKind === "business" && scope === planState.selectedBusiness;
  // A different tab may have already activated this business while Review was open.
  await refreshBusiness(scope);
  if (!stillSelected()) return null;
  const current = planReviewState();
  if (current.blocker) throw new PlanError("checkout_unavailable", current.blocker, 409);
  if (current.action !== "checkout") {
    if (replaceExpired && planState.invoice === existing) planState.invoice = null;
    return null;
  }
  const result = await planServiceClient().command(scope, { type: "billing.invoice" });
  if (!stillSelected()) return null;
  planState.invoice = { ...result.invoice, scope };
  render();
  return planCheckoutInvoice();
}

async function checkPlanPayment(invoice) {
  if (invoice.checking || invoice.status === "paid" || planState.invoice !== invoice) return;
  const receiptHint = invoice.receiptHint?.trim() || "";
  if (!receiptHint || receiptHint.length > 2048) {
    invoice.error = "Paste the private receipt reference from the wallet you paid with.";
    render(); return;
  }
  invoice.checking = true; invoice.error = ""; render();
  let current = invoice;
  try {
    const client = invoice.kind === "wallet-pro" ? proServiceClient() : planServiceClient();
    const result = await client.command(invoice.scope, { type: "billing.confirm",
      invoiceId: invoice.id, receiptHint });
    if (planState.invoice !== invoice) return;
    if (result.invoice?.id !== invoice.id) throw new Error("Invoice mismatch");
    current = { ...result.invoice, scope: invoice.scope, walletId: invoice.walletId,
      receiptHint: result.invoice.status === "paid" ? "" : receiptHint,
      ...(result.invoice.status === "paid" ? {} : { checkResult: result.pending ? "pending" : "unknown" }) };
    planState.invoice = current;
    if (current.scope !== "campaign" && current.status === "paid") await refreshBusiness(current.scope);
    if (current.kind === "wallet-pro" && current.status === "paid") await refreshWalletPro(current.walletId);
  } catch (error) {
    if (planState.invoice === current) {
      current.checkResult = ["payment_not_verified", "payment_reused", "invalid_receipt"].includes(error?.code)
        ? "unverified" : "unknown";
      current.error = error?.message || "Could not check this payment. Try again.";
    }
  } finally { invoice.checking = false; render(); }
}

async function replaceBusinessInvoice(invoice) {
  if (invoice.checking || invoice !== planCheckoutInvoice() || !planInvoiceExpired(invoice)) return;
  invoice.checking = true; invoice.error = ""; render();
  try { await requestBusinessCheckout({ replaceExpired: true }); }
  catch (error) {
    if (planState.invoice === invoice) invoice.error = error.message || "Could not request a new invoice. Try again.";
  } finally { invoice.checking = false; render(); }
}

function refreshPaidSubscription(invoice) {
  if (invoice.checking || planState.invoice !== invoice) return;
  invoice.checking = true; invoice.error = ""; render();
  return refreshBusiness(invoice.scope)
    .catch((error) => { invoice.error = error.message || "Could not refresh the subscription status. Try again."; })
    .finally(() => { invoice.checking = false; render(); });
}

function refreshSubscriptionAction(invoice) {
  const subscription = planState.snapshots[invoice?.scope]?.business.subscription;
  if (invoice?.kind !== "pro" || invoice.status !== "paid" || subscriptionActive(subscription)) return null;
  return el("button", { type: "button", class: "btn", disabled: invoice.checking,
    "data-key": "refresh-paid-subscription", onclick: act(() => refreshPaidSubscription(invoice)) },
    invoice.checking ? "Refreshing subscription…" : "Refresh subscription status");
}

function invoicePresentation(invoice, expired) {
  if (invoice.status === "paid") return ["confirmed", "Payment confirmed", "This payment was verified for the original invoice."];
  if (invoice.checking) return ["checking", "Checking payment", "Keep this invoice open while Zigs checks the receipt."];
  if (invoice.status === "cancelled") return ["cancelled", "Invoice cancelled", "Check the original receipt if you already sent a payment."];
  if (expired) return ["expired", "Payment window expired", "If you already paid, check the original receipt before sending anything else."];
  if (invoice.checkResult === "pending") return ["pending", "Awaiting confirmation", "Check the same payment again before sending anything else."];
  if (invoice.checkResult === "unverified") return ["unverified", "Receipt didn’t verify", "Check the original receipt and invoice details before sending anything else."];
  if (invoice.checkResult === "unknown" || invoice.status !== "pending") return ["unknown", "Payment status unknown", "Keep this invoice and check the same receipt again before sending anything else."];
  return ["awaiting", "Awaiting payment", "If you’ve already paid, check the original receipt before sending anything else."];
}

export function planInvoiceReview(invoice = planState.invoice, { checkout = false } = {}) {
  if (!invoice) return null;
  const paid = invoice.status === "paid", business = invoice.kind === "pro";
  const reviewInvoice = invoice === planCheckoutInvoice();
  const scope = invoice.network === "devnet" ? "Solana Devnet" : "Solana Mainnet";
  const amount = exactAmount(invoice.amountLamports, 9, "SOL");
  const payBy = Number.isSafeInteger(invoice.expiresAt) ? new Date(invoice.expiresAt) : null;
  const expired = planInvoiceExpired(invoice);
  const [paymentState, statusLabel, instruction] = invoicePresentation(invoice, expired);
  if (!paid && !expired && payBy) watchInvoiceExpiry(invoice.expiresAt);
  return el("section", { class: "plan-invoice-review", "aria-label": "Private payment invoice" },
    el("div", { class: "plan-payment-header" },
      el("div", {}, el("p", { class: "plan-payment-amount" }, amount),
        el("p", { class: "small muted" }, business ? "Monthly per business"
          : invoice.kind === "wallet-pro" ? "One month of Pro for this wallet" : "One time per wallet")),
      el("p", { class: "plan-payment-status" + (paid ? " is-confirmed" : ""), role: "status" },
        icon(paid ? "check" : "activity"), statusLabel)),
    el("p", { class: "small muted plan-payment-network" }, "Private SOL payment · " + scope),
    el("p", { class: "small muted" }, instruction),
    paymentState === "awaiting" && invoice.receiver ? el("details", { class: "plan-disclosure plan-destination-details", "data-link": "",
        ontoggle: ({ currentTarget }) => {
          if (currentTarget.open) presentEducation(currentTarget.querySelector("[data-education]"));
        } },
        el("summary", {}, "Private payment destination", icon("chevronDown")),
        reviewInvoice ? el("div", { class: "plan-receipt-cue" },
          onboardingCue(el, "plan-receipt", "lock", "copy")) : null,
        el("p", { class: "small muted" }, "Send exactly " + amount + " as a private SOL transfer. Network fees are separate."),
        payBy ? el("p", { class: "small muted" }, "Pay by ", el("time", { datetime: payBy.toISOString() },
          payBy.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZoneName: "short" })), ".") : null,
        el("div", { class: "plan-payment-destination" }, el("p", { class: "hex" }, invoice.receiver),
          copyBtn(invoice.receiver, "Copy destination"))) : null,
    paid ? null : el("div", { class: "plan-receipt-check" },
      checkout ? el("h3", { class: "plan-receipt-heading" }, "Already sent the payment?") : null,
      el("label", { class: "field" }, el("span", {}, "Private receipt reference"),
        el("input", { class: "input", value: invoice.receiptHint || "", maxlength: "2048", autocomplete: "off",
          "data-key": checkout ? "plan-checkout-receipt" : null,
          oninput: (event) => { invoice.receiptHint = event.target.value; },
          onkeydown: (event) => { if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault(); event.target.closest(".plan-receipt-check").querySelector("button").click();
          } } })),
      el("button", { class: "btn primary", type: "button", disabled: invoice.checking,
        "data-key": "check-plan-payment", onclick: act(() => checkPlanPayment(invoice)) }, invoice.checking ? "Checking payment…" : "Check private payment"),
      el("p", { class: "small muted" }, "Check the receipt from your sending wallet before paying again.")),
    reviewInvoice && business && expired ? el("button", { class: "btn", type: "button", disabled: invoice.checking,
      onclick: act(() => replaceBusinessInvoice(invoice)) }, "Request a new invoice") : null,
    reviewInvoice ? refreshSubscriptionAction(invoice) : null,
    invoice.error ? el("p", { class: "callout bad", role: "alert" }, invoice.error) : null);
}

export function walletPlanReview() {
  if (!plansFeatureEnabled()) return null;
  const business = ui.walletPlanKind === "business", invoice = planCheckoutInvoice();
  const price = business ? null : individualReviewPrice();
  const selected = planState.snapshots[planState.selectedBusiness];
  const active = business && subscriptionActive(selected?.business.subscription);
  const amount = business ? active ? "Included in your plan" : "1 SOL monthly"
    : invoice ? exactAmount(invoice.amountLamports, 9, "SOL") + " one-time" : individualPriceLabel(price);
  return el("section", { class: "wallet-plan-review wallet-plan-review-compact", "aria-label": "Wallet plan" },
    el("div", { class: "wallet-plan-review-row" }, el("strong", {}, business ? "Business wallet" : "Individual wallet"),
      el("span", {}, amount)),
    !business && ui.addPro ? el("div", { class: "wallet-plan-review-row", "data-key": "review-add-pro" },
      el("strong", {}, "Pro"),
      el("span", {}, PRO_PRICE_DISPLAY + " / " + PRO_INTERVAL + " · invoice after setup")) : null,
    invoice?.status === "paid" ? el("p", { class: "small plan-payment-status is-confirmed", role: "status" },
      icon("check"), "Payment confirmed") : null,
    business ? businessSetupSelector({ review: true }) : !price.confirmed && !invoice ? freeWalletCounter() : null,
    refreshSubscriptionAction(invoice),
    invoice?.status === "paid" && invoice?.error ? el("p", { class: "callout bad", role: "alert" }, invoice.error) : null,
    el("details", { class: "plan-disclosure" }, el("summary", {}, "Transaction fees"),
      el("p", { class: "small muted" }, "Zigs charges " + (business ? "0.10%" : "0.50%") + " on swaps and "
        + (business ? "0%" : "0.20%")
        + " on new DeFi deposits and staking. Review the fee and net amount before each transaction. Network and provider costs are shown separately.")));
}
