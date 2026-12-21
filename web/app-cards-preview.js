// Cards lab surface. Keep the native view separate from the wallet engine and render loop.

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? "" : value);
  }
  node.append(...kids.flat(Infinity).filter((child) => child != null && child !== false));
  return node;
}

const ACTIVE = new Set(["review", "sourcePending", "funded", "paymentReview", "dispatching",
  "issuing", "uncertain", "credit", "failed", "expired"]);
const ACCOUNT_STAGE = new Map([["setup", "account-setup"], ["backup", "account-backup"],
  ["recovery", "account-recovery"], ["passkey-unavailable", "passkey-unavailable"]]);
const AUTO_PROGRESS = new Set(["sourcePending", "funded", "issuing"]);
const ORDER_LABEL = {
  review: "Funding review", sourcePending: "Funding pending", funded: "Funding confirmed", paymentReview: "Payment review",
  dispatching: "Submitting payment", issuing: "Issuing", uncertain: "Payment outcome unknown",
  credit: "Provider credit recorded", ready: "Ready", failed: "Stopped", expired: "Expired",
  cancelled: "Canceled",
};
const STATUS_TEXT = {
  sourcePending: ["Funding pending", "Your wallet may still need approvals. You can review the card payment once the USDC arrives."],
  funded: ["Funding confirmed", "The USDC has arrived in your card account. The next step is to review the card payment."],
  dispatching: ["Submitting card payment", "The approved USDC payment is being submitted."],
  issuing: ["Issuing your card", "The card payment was confirmed. Your virtual card is being prepared."],
  uncertain: ["Payment outcome unknown", "The payment may have settled. Return to this order to check its status before making another payment."],
  credit: ["Issuer credit recorded", "The payment was credited to your card account. Keep the references below if you need support."],
  failed: ["Order stopped", "Check the existing order before starting another purchase."],
  expired: ["Review expired", "Get a new quote before approving another payment."],
};
const FUND_LOCATION = {
  sourcePending: "USDC delivery unconfirmed",
  funded: "In your card account",
  dispatching: "Payment confirmation pending",
  issuing: "Paid to card issuer",
  uncertain: "Payment unconfirmed",
  credit: "Credited by card issuer",
};
const FUNDING_OPTIONS = {
  "public-usdc": {
    label: "Use public USDC",
    description: "Send public USDC directly to your card account on Solana.",
    asset: "USDC",
    decimals: 6,
    network: "Solana",
    action: "Public USDC to send",
  },
  "shielded-usdc": {
    label: "Use private USDC",
    description: "Make USDC public into your card account on Solana.",
    asset: "USDC",
    decimals: 6,
    network: "Solana",
    action: "Private USDC to make public",
  },
  "public-sol": {
    label: "Use public SOL",
    description: "Swap public SOL for USDC in your card account.",
    asset: "SOL",
    decimals: 9,
    network: "Solana",
    action: "Public SOL to swap",
  },
  "shielded-sol": {
    label: "Use private SOL",
    description: "Withdraw and swap SOL for USDC in your card account.",
    asset: "SOL",
    decimals: 9,
    network: "Solana",
    action: "Private SOL to convert",
  },
  "shielded-zec": {
    label: "Use private ZEC",
    description: "Swap ZEC for Solana USDC before approving the card payment.",
    asset: "ZEC",
    decimals: 8,
    network: "Zcash",
    action: "Private ZEC to swap",
  },
  "receive-usdc": {
    label: "Receive Solana USDC",
    description: "Add USDC to your card account from another wallet.",
  },
};
const CARD_STATUS = { ready: "Ready", expired: "Expired", depleted: "Balance spent" };
const CARD_VALUES_CENTS = [5_000, 10_000, 25_000, 50_000, 100_000];
const REVEAL_MS = 30_000;
const GOOGLE_WALLET_HELP = "https://support.google.com/wallet/answer/12058983?co=genie.platform%3Dandroid&hl=en";
const LASO_DECLINE_HELP = "https://help.laso.finance/en/articles/12400902-why-are-laso-finance-prepaid-cards-not-accepted-by-some-merchants";
const LASO_HELP_CENTER = "https://help.laso.finance/";
const nf = new Intl.NumberFormat("en-US", { currency: "USD", style: "currency" });
const wholeDollars = new Intl.NumberFormat("en-US", { currency: "USD", style: "currency", maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

function money(cents) {
  return Number.isSafeInteger(cents) ? nf.format(cents / 100) : "Unavailable";
}

function units(value, places, symbol) {
  if (!/^\d{1,40}$/.test(String(value)) || !Number.isInteger(places) || places < 0 || places > 40) return "Unavailable";
  const scale = 10n ** BigInt(places), amount = BigInt(value);
  const whole = (amount / scale).toLocaleString("en-US");
  const fraction = (amount % scale).toString().padStart(places, "0").replace(/0+$/, "");
  return whole + (fraction ? "." + fraction : "") + " " + symbol;
}

function atomic(value) {
  return typeof value === "string" && /^\d{1,40}$/.test(value) ? BigInt(value) : null;
}

function isZecSwapPending(order) {
  return order?.state === "sourcePending" && order.fundingSource?.asset === "ZEC" && order.fundingPhase === "swapPending";
}

function orderStatus(order) {
  if (isZecSwapPending(order)) return ["ZEC swap pending",
    "The ZEC withdrawal was confirmed. You can review the card payment once the USDC payout is confirmed in your Solana card account."];
  return STATUS_TEXT[order?.state];
}

function canUseCard(card) {
  return card?.status === "ready";
}

function timestamp(value) {
  if (value == null) return null;
  const milliseconds = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(milliseconds)) return null;
  return milliseconds;
}

function time(value) {
  const milliseconds = timestamp(value);
  if (milliseconds === null) return null;
  const stamp = new Date(milliseconds);
  if (!Number.isFinite(stamp.getTime())) return null;
  return el("time", { datetime: stamp.toISOString() }, date.format(stamp) + " UTC");
}

const p = (words, cls = "cards-preview-muted") => el("p", { class: cls }, words);
const term = (label, value, isAddress = false, emphasized = false) => el("div",
  { class: emphasized ? "cards-preview-term cards-preview-term-emphasis" : "cards-preview-term" },
  el("dt", {}, label), el("dd", { class: isAddress ? "cards-preview-identifier" : null }, value));
const terms = (...rows) => el("dl", { class: "cards-preview-terms" }, rows);
const actions = (...buttons) => el("div", { class: "cards-preview-actions" }, buttons);
const example = () => el("span", { class: "cards-preview-example" }, "Example");

function helpLink(label, href, key) {
  return el("a", { class: "cards-preview-help", href, target: "_blank", rel: "noopener noreferrer",
    "data-cards-focus": key }, label + " (opens in a new tab)");
}

function button(label, key, fn, { primary = false, kind = "button", keepEnabled = false, unavailable = false } = {}) {
  return el("button", { class: primary ? "btn primary" : "btn", type: kind,
    "data-cards-focus": key, "data-cards-action": keepEnabled ? null : key,
    "data-cards-unavailable": unavailable ? "" : null, onclick: fn }, label);
}

function specimen(card) {
  return el("figure", { class: "cards-preview-specimen", "aria-labelledby": "cards-preview-specimen-note" },
    el("div", { class: "cards-preview-specimen-face", "aria-hidden": "true" },
      el("div", { class: "cards-preview-specimen-top" },
        el("span", { class: "cards-preview-wordmark" }, "Zigs"), example()),
      el("div", { class: "cards-preview-mark" }),
      el("div", { class: "cards-preview-specimen-bottom" },
        el("span", {}, "Virtual prepaid"), card && el("span", {}, "•••• " + card.lastFour))),
    el("figcaption", { id: "cards-preview-specimen-note" },
      "Example card. It has no payment capability."));
}

function paymentTerms(order, availableUsdcAtomic, simulatedPilot) {
  const expiry = time(order.challenge?.validUntil);
  return terms(
    term("Card value", money(order.faceCents)),
    term(simulatedPilot ? "Payment to mock issuer" : "Payment to card issuer", units(order.paymentUsdcAtomic, 6, "USDC"), false, true),
    term("Card provider fee", units(order.providerFeeUsdcAtomic, 6, "USDC")),
    availableUsdcAtomic != null && term("Available in card wallet", units(availableUsdcAtomic, 6, "USDC")),
    term("Settlement network", simulatedPilot ? "Solana · simulated" : "Solana Mainnet · example"),
    term("Approval", "One card account approval"),
    !simulatedPilot && order.payer && term("Card account address", order.payer, true),
    !simulatedPilot && order.challenge?.payee && term("Payee", order.challenge.payee, true),
    !simulatedPilot && order.challenge?.feePayer && term("Network fee payer", order.challenge.feePayer, true),
    expiry && term("Review expires", expiry));
}

function fundingBreakdown(order, balance, shortfall, minimumMatchesShortfall) {
  const fee = atomic(order.providerFeeUsdcAtomic);
  const needsPaymentTotal = fee > 0n || (balance.required !== null && Number.isSafeInteger(order.faceCents)
    && balance.required !== BigInt(order.faceCents) * 10_000n);
  const floorId = "cards-preview-funding-floor";
  return el("section", { class: "cards-preview-funding-breakdown", "aria-label": "Card funding breakdown" },
    el("dl", { class: "cards-preview-funding-value" }, el("dt", {}, "Card value"), el("dd", {}, money(order.faceCents))),
    needsPaymentTotal && terms(
      fee > 0n && term("Card provider fee", units(fee, 6, "USDC")),
      term("Total card payment", units(balance.required, 6, "USDC"))),
    shortfall !== null && el("meter", { class: "cards-preview-funding-meter", "aria-hidden": "true",
      min: 0, max: String(balance.required), value: String(balance.available) }),
    el("dl", { class: "cards-preview-funding-parts" },
      el("div", {}, el("dt", {}, "Available in card wallet"), el("dd", {}, units(balance.available, 6, "USDC"))),
      shortfall !== null && el("div", {}, el("dt", {}, "USDC shortfall"),
        el("dd", { "aria-describedby": minimumMatchesShortfall ? floorId : null }, units(shortfall, 6, "USDC")),
        minimumMatchesShortfall && el("dd", { id: floorId, "aria-hidden": "true", class: "cards-preview-funding-floor" },
          "Minimum USDC from swap"))));
}

function fundingCosts(order, minimum, minimumMatchesShortfall) {
  const funding = order.fundingSource;
  const fundingMethod = funding && FUNDING_OPTIONS[funding.id];
  const asset = funding?.asset ?? "SOL", decimals = funding?.decimals ?? 9;
  const feeAsset = funding?.networkFeeAsset ?? "SOL", feeDecimals = funding?.feeDecimals ?? 9;
  const amount = atomic(funding?.amountAtomic ?? order.sourceLamports);
  const fee = atomic(funding?.networkFeeAtomic ?? order.networkFeeLamports);
  const total = asset === feeAsset && decimals === feeDecimals && amount !== null && fee > 0n ? amount + fee : null;
  return terms(
    term(fundingMethod?.action ?? "Private SOL to convert", units(amount, decimals, asset), false, true),
    fee !== null && term(feeAsset === "SOL" ? "Network fee from public SOL" : "Network fee",
      units(fee, feeDecimals, feeAsset)),
    total !== null && term("Total " + asset + " cost", units(total, decimals, asset)),
    asset !== "USDC" && minimum !== null && !minimumMatchesShortfall
      && term("Minimum USDC from swap", units(minimum, 6, "USDC")));
}

function compareMinimum(minimum, shortfall) {
  if (shortfall === null) return null;
  if (minimum === null) return p("Minimum payout unavailable. Check the quote before funding.");
  if (minimum < shortfall) {
    return p("At the minimum payout, you’d still need " + units(shortfall - minimum, 6, "USDC")
      + " for the card payment. Review the card value before funding.");
  }
  return p(minimum === shortfall ? "The minimum payout covers the shortfall exactly."
    : "The minimum payout covers the shortfall with " + units(minimum - shortfall, 6, "USDC")
      + " left over.");
}

function fundingDetails(order, open) {
  const source = order.fundingSource;
  const expiry = time(order.validUntil);
  return el("details", { class: "cards-preview-transaction-details", open, "data-review-order": order.id },
    el("summary", { "data-cards-focus": "funding-details" }, "Transaction details"),
    terms(order.payer && term("Card account address", order.payer, true),
      source?.depositAddress && term("Zcash swap deposit", source.depositAddress, true),
      source?.refundAddress && term("Zcash refund address", source.refundAddress, true),
      source?.destination && term("Example USDC destination", source.destination, true),
      order.depositAddress && term("Conversion deposit", order.depositAddress, true),
      order.refundTo && term("SOL refund address", order.refundTo, true),
      expiry && term("Review expires", expiry)));
}

function fundingSteps(asset) {
  const withdrawalNetwork = asset === "ZEC" ? "Zcash" : "Solana Mainnet";
  return el("ol", { class: "cards-preview-funding-steps", "aria-label": "Approval steps", role: "list" },
    el("li", {}, el("span", { "aria-hidden": "true" }, "1"),
      el("div", {}, el("strong", {}, (asset === "USDC" ? "Withdraw shielded " : "Convert shielded ") + asset),
        p("Your wallet’s withdrawal approvals · " + withdrawalNetwork))),
    el("li", {}, el("span", { "aria-hidden": "true" }, "2"),
      el("div", {}, el("strong", {}, "Approve card payment"),
        p("Card account approval after USDC is confirmed on Solana Mainnet."))));
}

let mountPilot;
let pilotView;

// Only the explicitly started loopback workbench installs a simulated controller.
export function installLocalCardsPilot(controller) {
  if (location.protocol !== "http:" || location.hostname !== "127.0.0.1"
    || location.pathname !== "/__cards_pilot__") return false;
  mountPilot = root => mountCardsPreview(root, controller, { simulatedPilot: true });
  return true;
}

// The independent staging host registers its own preflight view. An ordinary
// wallet, query parameter or local preview cannot activate the staging service.
export function installStagingCardsPreflight(mount) {
  if (location.origin !== "https://staging.zigs.app" || typeof mount !== "function") return false;
  mountPilot = mount;
  return true;
}

// The standalone Cards Worker registers the live Cards view once /api/cards/config
// confirms enabled: true on a secure origin (or local loopback for development).
export function installLiveCardsHost(mount) {
  const host = globalThis.location;
  const secure = host?.protocol === "https:"
    || (host?.protocol === "http:" && (host.hostname === "127.0.0.1" || host.hostname === "localhost"));
  if (!secure || typeof mount !== "function" || mountPilot) return false;
  mountPilot = mount;
  return true;
}

// Check availability before fetching the optional issuer and payment modules.
export async function probeAndInstallLiveCards({
  fetchFn = globalThis.fetch,
  onInstalled,
  onError,
} = {}) {
  if (typeof window === "undefined" || typeof fetchFn !== "function") return false;
  if (globalThis.zigsTorWallet || globalThis.zigsPrivateSession || globalThis.zigsFileSetup) return false;
  try {
    const res = await fetchFn("/api/cards/config", { credentials: "omit", cache: "no-store" });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error("Cards unavailable");
    const data = await res.json();
    if (data?.enabled === false) return false;
    if (data?.enabled !== true || data.product !== "usa_prepaid_card") throw new Error("Unknown Cards configuration");
    const { mountLiveCards } = await import("./card-live-host.js");
    const installed = installLiveCardsHost((root) => mountLiveCards(root, { fetchFn, config: data }));
    if (installed && typeof onInstalled === "function") onInstalled();
    return installed;
  } catch {
    onError?.();
    return false;
  }
}

export function cardsPilotView() {
  if (!mountPilot) return null;
  if (!pilotView) {
    const id = "panel-feature-personal-cards";
    const element = el("div", { id, "data-key": id, tabindex: "-1" });
    pilotView = { element, dispose: mountPilot(element) };
  }
  return pilotView.element;
}

export function disposeInactiveCardsPilot(view) {
  if (pilotView && view !== pilotView.element && !view?.contains?.(pilotView.element)) {
    pilotView.dispose();
    pilotView = null;
  }
}

function cardControlsStrip() {
  let frozen = false;
  const statusEl = el("span", { class: "cards-preview-muted" }, "Active · $500 limit");
  const freezeBtn = el("button", {
    class: "btn sm", type: "button", "aria-pressed": "false",
    onclick: () => {
      frozen = !frozen;
      freezeBtn.setAttribute("aria-pressed", String(frozen));
      freezeBtn.textContent = frozen ? "Unfreeze card" : "Freeze card";
      statusEl.textContent = (frozen ? "Frozen" : "Active") + " · " + limitSel.value;
    },
  }, "Freeze card");
  const limitSel = el("select", {
    class: "input sm cards-limit-select", "aria-label": "Spending limit",
    onchange: () => { statusEl.textContent = (frozen ? "Frozen" : "Active") + " · " + limitSel.value; },
  }, ["$250 limit", "$500 limit", "$1,000 limit", "No limit"].map((v) =>
    el("option", { value: v, selected: v === "$500 limit" }, v)));
  return el("div", { class: "cards-controls-strip" },
    el("div", { class: "cards-metal-zebra" },
      el("span", { class: "cards-metal-brand" }, "ZIGS"),
      el("span", { class: "cards-metal-chip", "aria-hidden": "true" }),
      el("span", { class: "cards-metal-meta" }, statusEl)),
    el("div", { class: "cards-controls-actions" }, freezeBtn, limitSel));
}

export function mountCardsPreview(root, controller, { simulatedPilot = false } = {}) {
  const heading = el("h1", { id: "cards-preview-title" }, "Cards");
  const work = el("div", { class: "cards-preview-work" });
  const context = el("aside", { class: "cards-preview-context", "aria-label": "Example card and funding context" });
  const errorLine = el("p", { class: "cards-preview-error", id: "cards-preview-error", role: "alert", hidden: true });
  const receive = el("section", { id: "cards-preview-receive", hidden: true });
  const notice = el("p", { class: "cards-preview-notice", role: "status", "aria-atomic": "true", hidden: true });
  const page = el("section", { class: "page cards-preview", "aria-labelledby": heading.id },
    el("header", { class: "cards-preview-header" },
      el("div", { class: "cards-preview-heading-line" }, heading, example()),
      p(simulatedPilot ? "Local Cards pilot. Funding, payments and issuance are simulated. Do not send funds."
        : "Try creating a virtual prepaid card with an example wallet. No money moves.")),
    cardControlsStrip(),
    el("div", { class: "cards-preview-layout" },
      el("div", { class: "cards-preview-document" }, work, errorLine, receive, notice), context));
  root.replaceChildren(page);

  let composing = false, chosenCardCents = null, selectedId = null, localError = "";
  let fundingSelection = null;
  let restoringAccount = false, editingEligibility = false;
  let busy = null, previousKey = "", previousStage, previousFundingPhase, previousSpecimen;
  let previousAccountAddress = null;
  let revealEpoch = 0, verifyingId = null, revealing = false, details = null, revealTimer;
  let walletGuideId = null;
  let reviewDeadline = null, reviewTimer;
  let disposed = false;

  function say(text) {
    notice.hidden = !text;
    if (notice.textContent !== text) notice.textContent = text;
  }

  function invalidateReveal() {
    revealEpoch += 1;
    verifyingId = null;
    revealing = false;
    details = null;
    clearTimeout(revealTimer);
  }

  function hideDetails(message) {
    if (!details && !revealing && !verifyingId) return;
    invalidateReveal();
    if (message) say(message);
    render();
  }

  function beginDetailVerification(card) {
    if (!details && !verifyingId) {
      verifyingId = card.id;
      localError = "";
      say("");
      render();
    }
    focusControl("details");
  }

  function toggleWalletGuide(card) {
    say("");
    if (walletGuideId === card.id) {
      walletGuideId = null;
      hideDetails();
      render();
      focusControl("google-wallet");
    } else {
      walletGuideId = card.id;
      render();
      focusControl("google-wallet-title");
    }
  }

  function create() {
    const { cardAccount: account, eligibility } = controller.snapshot();
    if ((account && account.state !== "ready") || (eligibility && eligibility.state !== "eligible")) return;
    chosenCardCents = null;
    fundingSelection = null;
    composing = true;
    localError = "";
    say("");
    render(true);
  }

  async function perform(key, task, fallback) {
    if (busy || disposed) return;
    const stage = previousStage;
    busy = { key };
    localError = "";
    say("");
    render();
    try {
      await task();
    } catch {
      if (!disposed && !controller.snapshot().error) localError = fallback;
    } finally {
      busy = null;
      if (!disposed) {
        render();
        if (stage === previousStage) {
          if (key === "status" && !errorLine.textContent) {
            say("Status checked. " + (orderStatus(controller.snapshot().activeOrder)?.[0] || "Review the current terms."));
          }
          focusControl(key);
        } else if (previousStage === "create") focusCardValue();
      }
    }
  }

  function focusControl(key) {
    if (!key) return false;
    for (const control of work.querySelectorAll("[data-cards-focus]")) {
      if (control.dataset.cardsFocus === key && !control.disabled) {
        control.focus();
        return true;
      }
    }
    return false;
  }

  async function reveal(card) {
    if (disposed || document.hidden || revealing || selectedId !== card.id || verifyingId !== card.id) return;
    const epoch = ++revealEpoch;
    revealing = true;
    localError = "";
    say("");
    render();
    try {
      const shown = await controller.reveal(card.id);
      if (disposed || epoch !== revealEpoch || document.hidden || selectedId !== card.id) return;
      if (!shown || typeof shown.number !== "string" || typeof shown.cvv !== "string") {
        localError = "Card details could not be verified. Try again.";
        return;
      }
      details = { id: card.id, number: shown.number, cvv: shown.cvv, expiry: shown.expiry };
      verifyingId = null;
      revealTimer = setTimeout(() => hideDetails("Example card details hidden."), REVEAL_MS);
      say("Example card details revealed for 30 seconds.");
    } catch {
      if (!disposed && epoch === revealEpoch) localError = "Card details could not be verified. Try again.";
    } finally {
      if (!disposed && epoch === revealEpoch) {
        revealing = false;
        render();
        focusControl("details");
      }
    }
  }

  async function copy(field, cardId) {
    if (document.hidden || details?.id !== cardId) return;
    const epoch = revealEpoch, value = details[field];
    try {
      await navigator.clipboard.writeText(value);
      if (epoch === revealEpoch) say(field === "number" ? "Example card number copied." : "Example security code copied.");
    } catch {
      if (epoch === revealEpoch) say("Clipboard unavailable. Select the example value to copy it.");
    }
  }

  function title(text) {
    return el("h2", { tabindex: "-1", "data-cards-focus": "step-title" }, text);
  }

  function checkEligibility() {
    const submit = (answer, key) => void perform(key, async () => {
      editingEligibility = false;
      await controller.setEligibility(answer);
    }, "Your answer could not be saved. Try again.");
    return [title("Check card eligibility"),
      p("This example represents a prepaid card for eligible U.S. merchants. You load it once, and unused balance expires six months after issuance."),
      p(simulatedPilot ? "Choose where you would use this example card."
        : "Where will you use it? The card issuer sets the rules for live cards."),
      actions(button("Use outside the U.S.", "eligibility-outside", () => submit(false, "eligibility-outside")),
        button("Use in the U.S.", "eligibility-us", () => submit(true, "eligibility-us"), { primary: true }))];
  }

  function ineligible() {
    return [title("This card is U.S. only"),
      p("This prepaid card is limited to eligible U.S. merchants. You can change your answer if you plan to use it in the U.S."),
      actions(button("Change answer", "change-eligibility", () => {
        editingEligibility = true;
        localError = "";
        say("");
        render(true);
      }, { primary: true }))];
  }

  function passkeyUnavailable() {
    return [title("Passkey unavailable"),
      p("Open Cards on a device or browser that supports Zigs passkeys to continue."),
      p("Already have a card account? Choose Restore card account on that device with your encrypted backup file and passphrase.")];
  }

  function setupAccount() {
    return [title("Set up your card account"),
      p(simulatedPilot ? "Use a dedicated example account funded with simulated public Solana USDC."
        : "Approve payments from your personal Solana card account. Private SOL withdrawals use your wallet’s approval rules."),
      p("The example simulates passkey setup. You’ll check your backup before funding."),
      actions(button("Restore card account", "restore-account", () => {
        restoringAccount = true;
        localError = "";
        say("");
        render(true);
      }), button("Create card account", "setup-account", () => {
        void perform("setup-account", () => controller.setupCardAccount(), "Card account setup is unavailable. Try again.");
      }, { primary: true }))];
  }

  function checkAccountBackup() {
    return [title("Verify your backup"),
      p("A verified backup lets you restore the same Solana address on a new device. Your cards stay linked to that address."),
      p("Keep your encrypted backup file and its passphrase separately. You can reload Cards and return to this step."),
      actions(button("Simulate backup check", "check-account-backup", () => {
        void perform("check-account-backup", async () => {
          await controller.verifyCardBackup();
          say("Example card account linked.");
        }, "The backup check could not be completed. Try again.");
      }, { primary: true }))];
  }

  function restoreAccount(canGoBack) {
    return [title("Restore your card account"),
      p("On a new device, use your encrypted backup and its passphrase to recover the address your cards are linked to."),
      p("The preview uses an example backup."),
      actions(canGoBack && button("Back", "back-to-account-setup", () => {
        restoringAccount = false;
        localError = "";
        say("");
        render();
        focusControl("restore-account");
      }), button("Simulate restore", "confirm-account-restore", () => {
        void perform("confirm-account-restore", async () => {
          await controller.restoreCardAccount();
          restoringAccount = false;
          say("Example card account restored.");
        }, "The card account could not be restored. Try again.");
      }, { primary: true }))];
  }

  const valueKey = (faceCents) => `card-value-${faceCents}`;

  function focusCardValue() {
    if (!focusControl(valueKey(chosenCardCents)) && !focusControl(valueKey(CARD_VALUES_CENTS[0]))) {
      focusControl("step-title");
    }
  }

  function chooseCardValue(faceCents) {
    if (busy || disposed) return;
    const { cardAccount: account, eligibility } = controller.snapshot();
    if ((account && account.state !== "ready") || (eligibility && eligibility.state !== "eligible")) {
      render(true);
      return;
    }
    chosenCardCents = faceCents;
    void perform(valueKey(faceCents), async () => {
      say("Checking the card wallet balance…");
      try {
        await controller.quote(String(faceCents / 100));
        if (controller.snapshot().activeOrder) composing = false;
      } finally {
        say("");
      }
    }, "Could not get a quote. Choose a card value to try again.");
  }

  function cardValues({ availableUsdcAtomic }) {
    return [title("Choose a prepaid card"), p("Example prepaid card for eligible U.S. merchants. You load it once, and any unused balance expires after six months."),
      terms(term("Available in card wallet", units(availableUsdcAtomic, 6, "USDC"))),
      el("div", { class: "cards-preview-values", role: "group", "aria-label": "Card values in US dollars" },
        CARD_VALUES_CENTS.map((faceCents) => button(wholeDollars.format(faceCents / 100),
          valueKey(faceCents), () => chooseCardValue(faceCents)))),
      actions(button("Back to cards", "back", () => {
        composing = false;
        localError = "";
        say("");
        render(true);
        focusControl("create");
      }))];
  }

  function editAmount(order) {
    return button("Change card value", "edit", () => {
      chosenCardCents = order.faceCents;
      composing = true;
      void perform("edit", () => controller.cancel(order.id), "Could not change the card value. Check the current order.");
    });
  }

  function fundingChoices(plan) {
    const options = plan.options.filter((option) => option.available && Object.hasOwn(FUNDING_OPTIONS, option.id));
    const receiveOnly = options.length === 1 && options[0].id === "receive-usdc";
    const selectedReceive = plan.selected === "receive-usdc";
    const selected = options.find((option) => option.id === fundingSelection)
      || options.find((option) => option.id === plan.selected) || options[0];
    let picked = selected?.id;
    const canContinue = () => !!picked && picked !== plan.selected;
    const edit = button("Change card value", "edit-funding", () => {
      chosenCardCents = plan.faceCents;
      composing = true;
      fundingSelection = null;
      void perform("edit-funding", () => controller.clearFundingPlan(), "Could not change the card value. Try again.");
    });
    const summary = terms(term("Card value", money(plan.faceCents)),
      term("Card payment", units(plan.paymentUsdcAtomic, 6, "USDC")),
      term("Available in example card account", units(plan.availableUsdcAtomic, 6, "USDC")),
      term("Still needed", units(plan.shortfallUsdcAtomic, 6, "USDC"), false, true));
    const recheck = () => button(simulatedPilot ? "Simulate USDC deposit" : "Check USDC balance", "recheck-funding", async () => {
      await perform("recheck-funding", () => controller.recheckFunding(),
        "Could not check the card account balance. Try again.");
      if (!errorLine.textContent && controller.snapshot().fundingPlan?.selected === "receive-usdc") {
        say("Balance checked. More USDC is still needed.");
      }
    }, { primary: true });
    const receiveInstructions = [
      p("A real transfer would show the sender, destination and amount on Solana. This example uses simulated funds."),
      plan.tokenAccount && terms(term("Example public USDC token account", plan.tokenAccount, true)),
    ];
    if (receiveOnly) return [title("Receive Solana USDC"),
      p(simulatedPilot ? "Simulate a deposit of public Solana USDC to cover the shortfall. Do not send real funds."
        : "None of your available funding sources covers the shortfall. Receive USDC on Solana to continue."),
      summary, ...(simulatedPilot ? [] : receiveInstructions), actions(edit, recheck())];
    if (!options.length) return [title("No funding sources available"), summary, actions(edit)];
    const next = button("Continue", "choose-funding", null,
      { kind: "submit", primary: true, unavailable: !canContinue() });
    const choices = el("fieldset", { class: "cards-preview-funding-choices" },
      el("legend", {}, "Funding source"),
      options.map((option) => {
        const { label, description, asset, decimals } = FUNDING_OPTIONS[option.id];
        const nameId = "cards-preview-option-" + option.id;
        const balance = asset && atomic(option.balanceAtomic) !== null ? units(option.balanceAtomic, decimals, asset) : null;
        const describedBy = balance ? nameId + "-balance " + nameId + "-note" : nameId + "-note";
        return el("label", { class: "cards-preview-funding-choice" },
          el("input", { type: "radio", name: "card-funding-source", value: option.id,
            checked: option.id === selected?.id, "aria-labelledby": nameId, "aria-describedby": describedBy,
            "data-cards-action": "source-" + option.id, "data-cards-focus": "source-" + option.id,
            onchange: () => {
              picked = option.id;
              fundingSelection = option.id;
              next.toggleAttribute("data-cards-unavailable", !canContinue());
              next.disabled = !!busy || !canContinue();
            } }),
          el("span", { class: "cards-preview-funding-copy" },
            el("span", { class: "cards-preview-funding-option-head" }, el("span", { id: nameId }, label),
              balance && el("span", { class: "cards-preview-funding-balance", id: nameId + "-balance" }, balance + " available")),
            el("span", { class: "cards-preview-muted", id: nameId + "-note" }, description)));
      }));
    const form = el("form", { class: "cards-preview-funding-form", onsubmit: async (event) => {
      event.preventDefault();
      if (!canContinue()) return;
      const source = picked;
      await perform("choose-funding", () => controller.selectFunding(source),
        "Could not review this funding source. Try again or select another source.");
      if (source === "receive-usdc" && controller.snapshot().fundingPlan?.selected === source) {
        focusControl("receive-funding-title");
      }
    } }, choices, actions(edit, next));
    const receiveSection = selectedReceive && el("section",
      { class: "cards-preview-funding-receive", "aria-labelledby": "cards-preview-funding-receive-title" },
      el("h3", { id: "cards-preview-funding-receive-title", tabindex: "-1",
        "data-cards-focus": "receive-funding-title" }, "Receive Solana USDC"),
      receiveInstructions, actions(recheck()));
    return [title("Choose how to fund your card"),
      p("Choose how to add the missing Solana USDC. You’ll review the funding before approving it."),
      summary, receiveSection, form];
  }

  function funding(order, expired, openDetails) {
    const asset = order.fundingSource?.asset ?? "SOL";
    const balance = { available: atomic(order.openingUsdcAtomic), required: atomic(order.paymentUsdcAtomic) };
    const shortfall = balance.available !== null && balance.required !== null && balance.required > balance.available
      ? balance.required - balance.available : null;
    const minimum = atomic(order.minimumOutUsdcAtomic);
    const minimumMatchesShortfall = asset !== "USDC" && shortfall !== null && minimum === shortfall;
    const publicTransfers = asset === "ZEC"
      ? "The transparent Zcash deposit, Solana payout and card payment are public and can be linked."
      : "The withdrawal and card payment are public on Solana and can be linked.";
    const providerVisibility = asset === "USDC" ? "" : " The swap provider sees your deposit and payout addresses.";
    return [title("Review funding"),
      fundingBreakdown(order, balance, shortfall, minimumMatchesShortfall),
      fundingCosts(order, minimum, minimumMatchesShortfall),
      asset !== "USDC" && compareMinimum(minimum, shortfall),
      fundingSteps(asset),
      fundingDetails(order, openDetails),
      p(publicTransfers + providerVisibility + " The card issuer sees your card account address and card activity.", "cards-preview-disclosure"),
      expired && p("This quote expired. Choose a card value to get a new quote."),
      actions(editAmount(order), button(asset === "ZEC" ? "Approve ZEC withdrawal" : "Approve funding", "fund", () => {
        void perform("fund", () => controller.begin(order.id), "Funding could not be started. Check the current order.");
      }, { primary: true, unavailable: expired }))];
  }

  function payment(order, expired, availableUsdcAtomic) {
    return [title("Review card payment"),
      p(order.fundingRef || order.receivedUsdcAtomic || order.minimumOutUsdcAtomic !== "0"
        ? "The USDC has arrived. Use your card account to approve the separate card payment."
        : "The card account has enough USDC. Review the payment, then approve it with your card account."),
      paymentTerms(order, availableUsdcAtomic, simulatedPilot),
      p(simulatedPilot ? "This example uses public Solana USDC and a mock issuer. Your approval only advances the simulated order."
        : "The USDC payment is public on Solana. The card issuer receives the card account address and handles your card activity.",
        "cards-preview-disclosure"),
      expired && p("The payment quote expired. Refresh it and review the terms again."),
      actions(order.minimumOutUsdcAtomic !== undefined && editAmount(order), expired ? button("Refresh payment quote", "status", () => {
        void perform("status", () => controller.checkStatus(order.id), "Could not refresh this payment. Keep the order and try again.");
      }, { primary: true }) : button("Approve card payment", "pay", () => {
        void perform("pay", () => controller.approvePayment(order.id), "The payment outcome could not be confirmed. Check this order.");
      }, { primary: true }))];
  }

  function progress(order, autoProgress, autoReconcile) {
    const [label, description] = orderStatus(order) || ["Order status unavailable", "Check the existing order before taking another action."];
    const canCheck = ["sourcePending", "funded", "dispatching", "issuing", "uncertain"].includes(order.state);
    const location = FUND_LOCATION[order.state];
    const checkingAutomatically = autoProgress && AUTO_PROGRESS.has(order.state) || autoReconcile && order.state === "uncertain";
    const sourceStatus = order.fundingRef || order.receivedUsdcAtomic ? "USDC received in the card account"
      : isZecSwapPending(order) ? "Awaiting Solana USDC from the swap"
      : order.fundingPhase === "withdrawalPending" ? "ZEC withdrawal pending"
      : order.state === "sourcePending" ? "USDC delivery unconfirmed" : null;
    const paymentStatus = order.settlementRef ? "Payment confirmed"
      : order.state === "uncertain" ? "Outcome unknown"
      : order.state === "dispatching" ? "Submission in progress" : null;
    const issuerStatus = order.creditRef ? "Credit recorded by card issuer"
      : order.state === "issuing" && order.settlementRef ? "Preparing card" : null;
    return [title(label), p(simulatedPilot && order.state === "issuing"
      ? "The simulated payment was confirmed. The mock issuer is preparing the example card." : description),
      checkingAutomatically && p("This screen checks for updates while it’s visible."),
      terms(term("Card value", money(order.faceCents)),
      term("Card payment", units(order.paymentUsdcAtomic, 6, "USDC")),
      ...(order.fundingSource || order.receivedUsdcAtomic ? [
        sourceStatus && term("Funding", sourceStatus),
        paymentStatus && term("Payment", paymentStatus),
        issuerStatus && term("Issuer status", issuerStatus),
      ] : location ? [term("Funds status", location)] : []),
      term("Order reference", order.id, true),
      ...(order.creditRef ? [term("Provider credit reference", order.creditRef, true)] : [])),
      ...(canCheck ? [actions(order.state === "funded" && order.minimumOutUsdcAtomic !== undefined && editAmount(order),
        button(order.state === "funded" && order.fundingSource ? "Review card payment" : "Check status", "status", () => {
        void perform("status", () => controller.checkStatus(order.id), "Status unavailable. Keep this order and check again.");
        }, { primary: !checkingAutomatically }))] : []),
      !simulatedPilot && (order.state === "uncertain" || order.state === "credit") && helpLink("Card support", LASO_HELP_CENTER, "order-help")];
  }

  function cardDetails(card) {
    const usable = canUseCard(card);
    const shown = usable && details?.id === card.id ? details : null;
    const verifying = usable && verifyingId === card.id;
    const balanceAsOf = time(card.balanceAsOf);
    const expiresAt = time(card.expiresAt);
    return el("section", { class: "cards-preview-card-details", "aria-label": "Example card details" },
      terms(term("Card status", Object.hasOwn(CARD_STATUS, card.status) ? CARD_STATUS[card.status] : "Unverified"),
        term(usable ? "Available balance" : "Last reported balance", money(card.balanceCents), false, true),
        ...(balanceAsOf ? [term("Balance checked", balanceAsOf)] : []),
        term("Card number", shown ? shown.number : "•••• •••• •••• " + card.lastFour, true),
        term("Card number expiry", (shown?.expiry || card.expiry) || "Unavailable"),
        ...(expiresAt ? [term("Balance expires", expiresAt)] : []),
        term("Security code", shown ? shown.cvv : "•••", true)),
      !Object.hasOwn(CARD_STATUS, card.status) && p("Check the current card status before using this balance."),
      card.status === "expired" && p("The card has expired and any remaining balance is no longer spendable."),
      card.status === "depleted" && p("The card balance has been spent. Create another prepaid card to pay again."),
      verifying && p("Simulate verifying access to this example card."),
      usable && actions(
        button(shown ? "Hide details" : verifying ? "Simulate verification" : "Reveal details", "details", () => {
          if (shown) hideDetails("Example card details hidden.");
          else if (verifying) void reveal(card);
          else beginDetailVerification(card);
        }, { primary: true }),
        ...(verifying ? [button("Cancel verification", "cancel-details", () => {
          hideDetails();
          focusControl("details");
        })] : []),
        ...(shown ? [button("Copy card number", "copy-number", () => void copy("number", card.id)),
          button("Copy security code", "copy-cvv", () => void copy("cvv", card.id))] : [])),
      p("Card details are for the example only."),
      !simulatedPilot && helpLink("Help with a declined payment", LASO_DECLINE_HELP, "decline-help"));
  }

  function mobileWallets(card) {
    const expanded = walletGuideId === card.id;
    const guideId = "cards-google-wallet-guide";
    const googleAvailable = canUseCard(card);
    const toggle = button("Add to Google Wallet", "google-wallet", () => toggleWalletGuide(card));
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.setAttribute("aria-controls", guideId);
    toggle.setAttribute("aria-describedby", "cards-wallet-setup-method");
    return el("section", { class: "cards-preview-wallets", "aria-labelledby": "cards-mobile-wallets" },
      el("h3", { id: "cards-mobile-wallets" }, "Mobile wallets"),
      googleAvailable ? el("p", { id: "cards-wallet-setup-method", class: "cards-preview-muted" }, "Manual setup on Android.")
        : p("Choose a card with a usable balance to set up Google Wallet."),
      googleAvailable && actions(toggle),
      googleAvailable && el("section", { class: "cards-preview-wallet-guide", id: guideId, hidden: !expanded,
        "aria-labelledby": "cards-google-wallet-title" },
        el("h4", { id: "cards-google-wallet-title", tabindex: "-1", "data-cards-focus": "google-wallet-title" },
          "Set up Google Wallet"),
        p("Use these steps for an issued card. This example card can’t be added."),
        el("ol", {},
          el("li", {}, "On Android, open Google Wallet and tap ", el("strong", {}, "Add to Wallet"), "."),
          el("li", {}, "Choose ", el("strong", {}, "Payment card"), ", then ",
            el("strong", {}, "New credit or debit card"), "."),
          el("li", {}, "Enter the card number, expiry, and security code manually. Follow Google Wallet’s verification prompts.")),
        actions(button("Go to card details", "wallet-card-details", () => beginDetailVerification(card)),
          button("Close setup", "close-wallet-guide", () => toggleWalletGuide(card))),
        helpLink("Google Wallet help", GOOGLE_WALLET_HELP, "wallet-help")),
      el("div", { class: "cards-preview-wallet-availability" },
        el("div", { class: "cards-preview-wallet-status" }, el("span", {}, "Apple Pay"),
          el("span", { class: "cards-preview-example" }, "Coming soon")),
        p("Planned for a future card program.")));
  }

  function dashboard(cards, card, orders) {
    if (!card) return [title("No cards yet"), p("Create a virtual prepaid card to try the funding and approval flow."),
      actions(button("Create card", "create", create, { primary: true }))];
    const switcher = cards.length > 1 ? el("div", { class: "cards-preview-card-picker", "aria-label": "Choose a card" },
      cards.map((item, index) => {
        const choice = button("Card ending " + item.lastFour, "card-" + index, () => {
          if (selectedId === item.id) return;
          selectedId = item.id;
          invalidateReveal();
          localError = "";
          say("");
          render();
        }, { keepEnabled: true });
        choice.setAttribute("aria-pressed", String(item.id === card.id));
        return choice;
      })) : null;
    return [title("Your cards"), switcher, cardDetails(card), !simulatedPilot && mobileWallets(card),
      actions(button("Create card", "create", create)),
      ...(orders.length ? [el("section", { class: "cards-preview-recent", "aria-label": "Recent card orders" },
        el("h3", {}, "Recent orders"),
        terms(...orders.slice(0, 3).map((order) =>
          term(money(order.faceCents) + " prepaid card", ORDER_LABEL[order.state] || "Status unavailable"))))] : [])];
  }

  function render(moveFocus = false) {
    if (disposed) return;
    const snap = controller.snapshot();
    const account = snap.cardAccount;
    const eligibility = snap.eligibility;
    const address = account?.state === "ready" ? account.address : null;
    if (previousAccountAddress !== address) {
      previousAccountAddress = address;
      selectedId = null;
      walletGuideId = null;
      invalidateReveal();
    }
    const orders = (Array.isArray(snap.orders) ? snap.orders : []).filter((item) => !account || item.payer === address);
    const cards = (Array.isArray(snap.cards) ? snap.cards : []).filter((item) =>
      !account || orders.some((order) => order.cardId === item.id));
    const order = snap.activeOrder;
    const plan = snap.fundingPlan;
    const hasShortfall = Array.isArray(plan?.options) && (atomic(plan.shortfallUsdcAtomic) ?? 0n) > 0n;
    const wrongAccount = address && order?.payer && order.payer !== address;
    const accountStage = account && account.state !== "ready"
      ? ACCOUNT_STAGE.get(account.state) || "account-unavailable" : null;
    const eligibilityStage = eligibility && eligibility.state !== "eligible"
      ? eligibility.state === "required" || editingEligibility ? "eligibility" : "ineligible"
      : null;
    const stage = eligibilityStage || (wrongAccount || (account?.state === "ready" && !address) ? "account-unavailable"
      : accountStage === "account-setup" && restoringAccount ? "account-recovery"
      : accountStage || (ACTIVE.has(order?.state) ? order.state : hasShortfall ? "chooseFunding" : composing ? "create" : "home"));
    if (eligibilityStage || accountStage || (previousStage === "chooseFunding" && ACTIVE.has(stage))) composing = false;
    const expires = timestamp(stage === "review" ? order?.validUntil
      : stage === "paymentReview" ? order?.challenge?.validUntil : null);
    const expired = expires !== null && Date.now() >= expires;
    if (reviewDeadline !== expires) {
      clearTimeout(reviewTimer);
      reviewDeadline = expires;
      if (expires !== null && !expired) reviewTimer = setTimeout(render, Math.min(expires - Date.now() + 10, 2_147_483_647));
    }
    if (stage === "home" && previousStage === "issuing") {
      selectedId = orders.find((item) => item.state === "ready")?.cardId || selectedId;
    }
    const card = cards.find((item) => item.id === selectedId) || cards[0];
    selectedId = card?.id ?? null;
    if (walletGuideId && (stage !== "home" || walletGuideId !== selectedId || !canUseCard(card))) walletGuideId = null;
    if ((details || verifyingId) && (stage !== "home" || (details?.id || verifyingId) !== selectedId || !canUseCard(card))) invalidateReveal();
    const changed = previousStage !== stage;
    const changedFundingPhase = !changed && isZecSwapPending(order) && previousFundingPhase !== order.fundingPhase;
    const priorFocus = work.contains(document.activeElement) ? document.activeElement.dataset.cardsFocus : null;
    const key = JSON.stringify([stage, account?.state, address, card?.id, walletGuideId, !!details, verifyingId, expired, renderedTerms(order), lastSummary(cards),
      orderStates(orders), snap.availableUsdcAtomic, snap.fundingNeed,
      hasShortfall ? plan : null, snap.autoProgress, snap.autoReconcile]);
    if (key !== previousKey) {
      let nodes;
      if (stage === "eligibility") nodes = checkEligibility();
      else if (stage === "ineligible") nodes = ineligible();
      else if (stage === "account-setup") nodes = setupAccount();
      else if (stage === "account-backup") nodes = checkAccountBackup();
      else if (stage === "account-recovery") nodes = restoreAccount(accountStage === "account-setup");
      else if (stage === "passkey-unavailable") nodes = passkeyUnavailable();
      else if (stage === "account-unavailable") nodes = [title("Card account unavailable"),
        p(wrongAccount ? "This order belongs to a different card account. Reopen Cards to check the linked account."
          : "Reopen Cards to check your account before ordering a card.")];
      else if (stage === "create") nodes = cardValues(snap);
      else if (stage === "chooseFunding") nodes = fundingChoices(plan);
      else if (stage === "review") {
        const openDetails = work.querySelector("details[open][data-review-order]")?.dataset.reviewOrder === order.id;
        nodes = funding(order, expired, openDetails);
      }
      else if (stage === "paymentReview") nodes = payment(order, expired, snap.availableUsdcAtomic);
      else if (ACTIVE.has(stage)) nodes = progress(order, snap.autoProgress, snap.autoReconcile);
      else nodes = dashboard(cards, card, orders);
      work.replaceChildren(...nodes.filter(Boolean));
      page.dataset.cardStage = stage;
      previousKey = key;
    }
    const specimenCard = stage === "home" ? card : null;
    const contextAddress = simulatedPilot || stage === "review" ? null : address;
    const specimenKey = JSON.stringify([specimenCard?.id, contextAddress]);
    if (previousSpecimen !== specimenKey) {
      context.replaceChildren(specimen(specimenCard),
        terms(term("Network", "Solana"), term("Card issuer", simulatedPilot ? "Mock issuer" : "Zigs Prepaid · simulated"),
          contextAddress && term("Linked example card account", contextAddress, true)));
      previousSpecimen = specimenKey;
    }
    const error = localError || (typeof snap.error === "string" ? snap.error : "");
    errorLine.hidden = !error;
    if (errorLine.textContent !== error) errorLine.textContent = error;
    const additional = stage === "create" && !busy && chosenCardCents !== null
      && snap.fundingNeed?.input === String(chosenCardCents / 100) ? snap.fundingNeed.shortfallUsdcAtomic : null;
    receive.hidden = additional === null;
    if (additional !== null && receive.dataset.shortfall !== additional) {
      receive.replaceChildren(el("h3", {}, "Add Solana USDC"),
        p("In the live flow, you could receive USDC on Solana in the card wallet and check the order again once it arrives."),
        terms(term("Additional USDC needed", units(additional, 6, "USDC"))));
      receive.dataset.shortfall = additional;
    }
    for (const control of work.querySelectorAll("[data-cards-action]")) {
      control.disabled = !!busy || control.hasAttribute("data-cards-unavailable")
        || (revealing && control.dataset.cardsAction === "details");
    }
    if (busy) work.setAttribute("aria-busy", "true");
    else work.removeAttribute("aria-busy");
    if ((changed || changedFundingPhase) && snap.autoProgress && AUTO_PROGRESS.has(previousStage) && !busy) {
      const status = stage === "home" && previousStage === "issuing" && canUseCard(card) ? "Your card is ready."
        : stage === "paymentReview" ? "USDC arrived. The card payment is ready for review."
        : orderStatus(order)?.[0] || "";
      say(changedFundingPhase || !priorFocus ? status : "");
    }
    if ((changed && (priorFocus || busy)) || moveFocus) {
      if (stage === "create") focusCardValue();
      else focusControl("step-title");
    } else if (priorFocus && document.activeElement === document.body) {
      if (!focusControl(priorFocus)) {
        if (["copy-number", "copy-cvv", "cancel-details", "google-wallet", "google-wallet-title",
          "wallet-card-details", "close-wallet-guide", "wallet-help", "details"].includes(priorFocus)) {
          if (!focusControl("details")) focusControl("step-title");
        } else if (priorFocus === "pay" && expired) focusControl("status");
        else if (priorFocus === "fund" && expired) focusControl("edit");
      }
    }
    previousStage = stage;
    previousFundingPhase = order?.fundingPhase;
  }

  function visibility() {
    if (document.hidden) hideDetails();
  }
  const pageHide = () => hideDetails();
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", pageHide);
  const unsubscribe = controller.subscribe(() => render());
  render();

  return () => {
    disposed = true;
    invalidateReveal();
    clearTimeout(reviewTimer);
    const openDetails = work.querySelector(".cards-preview-card-details");
    if (openDetails) openDetails.replaceChildren();
    unsubscribe?.();
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("pagehide", pageHide);
  };
}

const lastSummary = (cards) => cards.map((card) =>
  [card.id, card.lastFour, card.balanceCents, card.expiry, card.expiresAt, card.status, card.balanceAsOf]);
const orderStates = (orders) => orders.map((order) => [order.id, order.faceCents, order.state]);
const renderedTerms = (order) => order && [order.id, order.state, order.faceCents,
  String(order.providerFeeUsdcAtomic), String(order.paymentUsdcAtomic), String(order.sourceLamports),
  String(order.networkFeeLamports), order.openingUsdcAtomic, order.minimumOutUsdcAtomic,
  order.payer, order.depositAddress, order.refundTo, order.validUntil,
  order.challenge?.payee, order.challenge?.feePayer, order.challenge?.validUntil,
  order.fundingSource, order.fundingPhase, order.fundingRef, order.receivedUsdcAtomic, order.settlementRef, order.creditRef];
