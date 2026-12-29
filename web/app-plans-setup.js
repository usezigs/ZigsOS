import { icon } from "./app-icons.js";
import { el, act, copyBtn } from "./app-dom.js";
import { ui } from "./app-state.js";
import { PRO_INTERVAL, PRO_PRICE_DISPLAY } from "./plan-tier-model.js";
import { setupProtectionReady } from "./app-keystore.js";
import { focusAfter, render } from "./app-loop.js";
import { presentEducation } from "./app-motion.js";
import { onboardingCue } from "./onboarding-visuals.js";
import { FREE_INDIVIDUAL_LIMIT, INDIVIDUAL_PRICE_LAMPORTS,
  planPrice as commercialPrice, promotionStatus } from "./wallet-plan-model.js";
import { launchCounterCard } from "./app-plan-counter-motion.js";
import { atomic as invoiceUnits, exactAmount } from "./payment-impact.js";
import { planServiceClient, planState,
  plansFeatureEnabled, proServiceClient, refreshWalletPro, refreshPlanCampaign, savedIndividualPrice, warmPlanCampaign } from "./app-plan-state.js";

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
        el("span", { class: "plan-price-row" }, PRO_PRICE_DISPLAY + " / " + PRO_INTERVAL),
        el("span", { class: "plan-price-sub" }, "Up to 10 wallets · Free on Seeker")),
      el("span", { class: "small muted plan-addon-note", id: "wallet-plan-add-pro-note" },
        ready ? "Optional. Pay after setup for up to 10 wallets. No automatic charges."
          : "Pro needs private SOL billing. Check availability later in Plans.")));
}

export function walletTypeChoices() {
  if (!plansFeatureEnabled()) return null;
  const individual = ui.walletPlanKind !== "business";
  const option = el("label", { class: "wallet-plan-choice" + (individual ? " selected" : "") },
    el("input", { type: "radio", name: "wallet-plan", value: "individual", checked: individual,
      "data-key": "wallet-plan-individual",
      onchange: () => {
        if (!individual) planState.invoice = null;
        ui.walletPlanKind = "individual"; ui.createError = null; render();
      } }),
    planArt3d("individual"),
    el("span", { class: "wallet-plan-choice-copy" }, el("strong", {}, "Personal wallet"),
      el("span", { class: "small muted" }, "Personal or shared use"),
      individualPriceNode(commercialPrice("individual", planState.campaign))));
  const later = (title, text, link) => el("section", { class: "wallet-plan-enterprise",
    "aria-label": title }, planArt3d("enterprise"), el("div", { class: "wallet-plan-enterprise-copy" },
    el("h3", {}, title), el("p", { class: "small muted" }, text), link || null));
  return el("section", { class: "wallet-plan-start" },
    el("fieldset", { class: "wallet-plan-choices" }, el("legend", { class: "sr-only" }, "Wallet type"),
      option),
    individual ? addProChoice() : null,
    later("Business", "For organizations. Set up with our sales team.",
      el("span", { class: "wallet-plan-links" },
        el("a", { href: "mailto:contact@zigs.app?subject=Zigs%20Business%20access" }, "Contact sales"),
        el("a", { href: "/workspace.html#enterprise", target: "_blank", rel: "noopener noreferrer" },
          "Explore Business example"))),
    freeWalletCounter());
}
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
  if (ui.walletPlanKind === "business") return null;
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
  if (ui.walletPlanKind === "business") {
    return { ...action("create", "Contact sales to set up Business access."), offerIndividual: true };
  }
  const invoice = planCheckoutInvoice();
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
    ? "This service can’t accept private SOL payments. Keep your setup and refresh availability later. Public transfers won’t qualify." : "");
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

async function checkPlanPayment(invoice) {
  if (invoice.checking || invoice.status === "paid" || planState.invoice !== invoice) return;
  const receiptHint = invoice.receiptHint?.trim() || "";
  if (!receiptHint || receiptHint.length > 2048) {
    invoice.error = "Paste the private receipt reference from the wallet you paid with.";
    focusAfter("plan-checkout-receipt", true, { revealField: true });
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
    if (current.kind === "wallet-pro" && current.status === "paid") await refreshWalletPro(current.walletId);
  } catch (error) {
    if (planState.invoice === current) {
      if (current.status === "paid") {
        current.error = "Payment confirmed. Reopen Plans to check Pro access before paying again.";
        return;
      }
      current.checkResult = ["payment_not_verified", "payment_reused", "invalid_receipt"].includes(error?.code)
        ? "unverified" : "unknown";
      current.error = error?.message || "Couldn’t verify this receipt. Check the same reference again.";
    }
  } finally { invoice.checking = false; render(); }
}

function invoicePresentation(invoice, expired) {
  if (invoice.status === "paid") return ["confirmed", "Payment confirmed", "This payment was verified for the original invoice."];
  if (invoice.checking) return ["checking", "Checking payment", "Keep this invoice open while Zigs checks the receipt."];
  if (invoice.status === "cancelled") return ["cancelled", "Invoice cancelled", "Check the original receipt if you already sent a payment."];
  if (expired) return ["expired", "Payment window expired", "If you already paid, check the original receipt before sending anything else."];
  if (invoice.checkResult === "pending") return ["pending", "Awaiting confirmation", "Check the same payment again before sending anything else."];
  if (invoice.checkResult === "unverified") return ["unverified", "Receipt didn’t verify", "Check the original receipt and invoice details before sending anything else."];
  if (invoice.checkResult === "unknown" || invoice.status !== "pending") return ["unknown", "Payment status unknown", "Keep this invoice and check the same receipt again before sending anything else."];
  return ["awaiting", "Awaiting payment", "Already paid? Check before paying again."];
}

export function planInvoiceReview(invoice = planState.invoice) {
  if (!invoice || invoice.kind === "pro") return null;
  const paid = invoice.status === "paid";
  const reviewInvoice = invoice === planCheckoutInvoice();
  const scope = invoice.network === "devnet" ? "Solana Devnet"
    : invoice.network === "mainnet" ? "Solana Mainnet" : null;
  const amount = exactAmount(invoice.amountLamports, 9, "SOL");
  const payBy = Number.isSafeInteger(invoice.expiresAt) && Number.isFinite(new Date(invoice.expiresAt).getTime())
    ? new Date(invoice.expiresAt) : null;
  const expired = planInvoiceExpired(invoice);
  const complete = scope && payBy && typeof invoice.receiver === "string" && invoice.receiver.trim()
    && typeof invoice.id === "string" && invoice.id.trim() && invoice.route === "zolana-private"
    && invoiceUnits(invoice.amountLamports) > 0n;
  const cutoff = payBy ? el("p", { class: "small muted" }, expired ? "Payment cutoff was " : "Payment must arrive by ",
    el("time", { datetime: payBy.toISOString() }, payBy.toLocaleString([], { year: "numeric", month: "short", day: "numeric",
      hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" })),
    ". You can verify an on-time payment later.") : null;
  const [paymentState, statusLabel, instruction] = invoicePresentation(invoice, expired);
  if (!paid && !expired && payBy) watchInvoiceExpiry(invoice.expiresAt);
  return el("section", { class: "plan-invoice-review", "aria-label": "Private payment invoice" },
    el("div", { class: "plan-payment-header" },
      el("div", {}, el("p", { class: "plan-payment-amount" }, amount),
        el("p", { class: "small muted" }, invoice.kind === "wallet-pro" ? "One month of Pro for this wallet" : "One time per wallet")),
      el("p", { class: "plan-payment-status" + (paid ? " is-confirmed" : ""), role: "status" },
        icon(paid ? "check" : "activity"), statusLabel)),
    el("p", { class: "small muted plan-payment-network" }, "Private SOL payment · " + (scope || "Network unavailable")),
    el("p", { class: "small muted" }, instruction),
    !paid && paymentState !== "awaiting" ? cutoff : null,
    paymentState === "awaiting" && !complete
      ? el("p", { class: "callout warn" }, "Incomplete invoice. Check the amount, network, destination and deadline before paying.")
      : paymentState === "awaiting" ? el("details", { class: "plan-disclosure plan-destination-details", "data-link": "",
        ontoggle: ({ currentTarget }) => {
          if (currentTarget.open) presentEducation(currentTarget.querySelector("[data-education]"));
        } },
        el("summary", {}, "Private payment destination", icon("chevronDown")),
        reviewInvoice ? el("div", { class: "plan-receipt-cue" },
          onboardingCue(el, "plan-receipt", "lock", "copy")) : null,
        el("p", { class: "small muted" }, "Send exactly " + amount + " as a private SOL transfer. Network fees are separate."),
        cutoff,
        el("div", { class: "plan-payment-destination" }, el("p", { class: "hex" }, invoice.receiver),
          copyBtn(invoice.receiver, "Copy destination"))) : null,
    paid ? null : el("div", { class: "plan-receipt-check" },
      el("label", { class: "field" }, el("span", {}, "Private receipt reference"),
        el("input", { class: "input", value: invoice.receiptHint || "", maxlength: "2048", autocomplete: "off",
          "data-key": "plan-checkout-receipt", "aria-describedby": "plan-receipt-help",
          readOnly: invoice.checking, spellcheck: "false", autocapitalize: "none",
          oninput: (event) => { invoice.receiptHint = event.target.value; },
          onkeydown: (event) => { if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault(); event.target.closest(".plan-receipt-check").querySelector("button").click();
          } } })),
      el("button", { class: "btn primary", type: "button", disabled: invoice.checking,
        "data-key": "check-plan-payment", onclick: act(() => checkPlanPayment(invoice), { requestedFocusKey: "plan-checkout-receipt" }) }, invoice.checking ? "Checking payment…" : "Check private payment"),
      el("p", { class: "small muted", id: "plan-receipt-help" },
        "Use the sender’s receipt. Never paste a recovery phrase or public transaction ID."),
      el("p", { class: "small muted" }, "Invoice · ", el("span", { class: "hex" }, invoice.id))),
    invoice.error ? el("p", { class: "callout bad", role: "alert" }, invoice.error) : null);
}

export function walletPlanReview() {
  if (!plansFeatureEnabled()) return null;
  if (ui.walletPlanKind === "business") {
    return el("section", { class: "wallet-plan-review", "aria-label": "Wallet plan" },
      el("div", { class: "wallet-plan-review-row" }, el("strong", {}, "Business access"),
        el("span", {}, "Contact sales")));
  }
  const invoice = planCheckoutInvoice(), price = individualReviewPrice();
  const amount = invoice ? exactAmount(invoice.amountLamports, 9, "SOL") + " one-time" : individualPriceLabel(price);
  return el("section", { class: "wallet-plan-review wallet-plan-review-compact", "aria-label": "Wallet plan" },
    el("div", { class: "wallet-plan-review-row" }, el("strong", {}, "Individual wallet"),
      el("span", {}, amount)),
    ui.addPro ? el("div", { class: "wallet-plan-review-row", "data-key": "review-add-pro" },
      el("strong", {}, "Pro"),
      el("span", {}, PRO_PRICE_DISPLAY + " / " + PRO_INTERVAL + " · invoice after setup")) : null,
    invoice?.status === "paid" ? el("p", { class: "small plan-payment-status is-confirmed", role: "status" },
      icon("check"), "Payment confirmed") : null,
    !price.confirmed && !invoice ? freeWalletCounter() : null,
    invoice?.status === "paid" && invoice?.error ? el("p", { class: "callout bad", role: "alert" }, invoice.error) : null,
    el("details", { class: "plan-disclosure" }, el("summary", {}, "Transaction fees"),
      el("p", { class: "small muted" }, "Wallet setup · ", amount,
        ". A paid setup also requires a network fee. Optional Pro costs ", PRO_PRICE_DISPLAY, " per ", PRO_INTERVAL,
        " and has a separate invoice after setup."),
      el("p", { class: "small muted" }, "Later, a 10 SOL swap costs 0.05 SOL in Zigs fees (0.50%). "
        + "A 10 SOL DeFi deposit or stake costs 0.02 SOL (0.20%). Network and provider costs vary. Review the net amount before approval.")));
}
