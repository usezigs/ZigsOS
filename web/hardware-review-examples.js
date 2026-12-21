import { hardwarePaymentView, hardwareReplacementView } from "./hardware-review-views.js";

const payments = {
  zcash: { label: "Shielded ZEC", network: "Zcash Testnet",
    amount: "0.00100000 ZEC", kind: "Shielded payment",
    fee: "0.00010000 ZEC", address: "example-zcash-testnet-" + "sample".repeat(18) },
  "public-sol": { label: "Public SOL", network: "Solana Devnet",
    amount: "0.012345678 SOL", kind: "Public payment", fee: "0.000005000 SOL",
    feePaidByProposer: true,
    address: "example-solana-devnet-public-recipient" },
  spl: { label: "Public SPL token", network: "Solana Devnet",
    amount: "12.340000 USDC", kind: "Public token payment", fee: "0.000005000 SOL",
    feePaidByProposer: true,
    address: "example-solana-devnet-token-recipient" },
  "private-sol": { label: "Private SOL", network: "Solana Devnet",
    amount: "0.008900000 SOL", kind: "Private payment",
    fee: null, path: "private-solana",
    address: "aa".repeat(33) + "bc".repeat(33) + "de".repeat(33) },
};

const signingPairExamples = [
  { first: "Desktop", second: "Ledger Flex", other: "Phone" },
  { first: "Desktop", second: "Phone", other: "Ledger Flex" },
  { first: "Phone", second: "Ledger Flex", other: "Desktop" },
];

const waiting = { label: "Waiting for approval" };
const approved = { label: "Approved" };
const signing = { label: "Signing" };
const verified = { label: "Share verified", verified: true };
const declined = { label: "Declined" };
const ledgerDisconnected = { label: "Disconnected" };
const incomplete = { label: "Share unavailable" };

const paymentStates = {
  pending: { label: "Pending", note: "Waiting for the selected devices.", tone: "neutral",
    devices: [waiting, waiting] },
  "one-approved": { label: "Pending", choice: "One device approved", tone: "neutral",
    note: "The second device still needs to approve.", devices: [approved, waiting] },
  disconnected: { label: "Pending", note: "Reconnect the Ledger Flex to continue review.",
    choice: "Ledger disconnected", tone: "attention", devices: [waiting, ledgerDisconnected] },
  approved: { label: "Approved", note: "The selected devices approved this payment.",
    tone: "neutral", devices: [approved, approved] },
  signing: { label: "Signing", note: "Waiting for the second signing share.", tone: "neutral",
    devices: [verified, signing] },
  submitted: { label: "Submitted", note: "Waiting for confirmation on the network.",
    tone: "neutral", devices: [verified, verified] },
  confirmed: { label: "Confirmed", note: "The network confirmed this payment.", tone: "success",
    devices: [verified, verified] },
  rejected: { label: "Rejected", note: "A selected device declined this payment.",
    tone: "attention", devices: [approved, declined] },
  failed: { label: "Failed", note: "The second device's signing share is unavailable.",
    tone: "attention", devices: [verified, incomplete] },
  unverified: { label: "Unverified", tone: "attention", devices: [verified, verified],
    note: "The payment outcome is unknown. Check wallet activity before making another payment." },
};

const replacementReasons = {
  lost: { label: "Lost", detail: "Ledger Flex was lost" },
  reset: { label: "Reset", detail: "Ledger Flex was reset" },
  "app-deleted": { label: "App deleted", detail: "The Ledger app was deleted" },
  replaced: { label: "Being replaced", detail: "Ledger Flex is being replaced" },
};

const replacementStates = {
  setup: { wallet: "Setting up", zcash: "Waiting for setup", solana: "Waiting for setup",
    label: "Setting up replacement", note: "Continue setup on the desktop and phone.",
    tone: "neutral" },
  reconciling: { wallet: "Studio replacement", zcash: "Reconciled", solana: "Reconciling",
    zcashTransfer: "Confirmed", solanaTransfer: "Submitted",
    label: "One network still reconciling", note: "Solana Devnet is still reconciling.",
    tone: "neutral" },
  unverified: { wallet: "Studio replacement", zcash: "Reconciled", solana: "Unverified",
    zcashTransfer: "Confirmed", solanaTransfer: "Unverified",
    label: "Outcome unverified",
    note: "Open the Solana Devnet transfer details to see the last recorded status.",
    tone: "attention" },
  complete: { wallet: "Studio replacement", zcash: "Reconciled", solana: "Reconciled",
    zcashTransfer: "Confirmed", solanaTransfer: "Confirmed",
    label: "Reconciliation complete", note: "Both networks reconcile to the replacement wallet.",
    tone: "success" },
};

function exampleSelect(id, caption, options, apply) {
  const label = document.createElement("label");
  const select = document.createElement("select");
  select.id = id;
  select.dataset.key = `hardware-review-${id}`;
  for (const [value, option] of Object.entries(options)) {
    select.add(new Option(option.choice ?? option.label, value));
  }
  const update = () => apply(options[select.value]);
  select.addEventListener("change", update);
  label.append(caption, select);
  update();
  return label;
}

function reviewSection(id, view, controls, ...extras) {
  const section = document.createElement("section");
  section.className = "hw-review-screen";
  section.id = id;
  section.setAttribute("aria-labelledby", `${id}-title`);
  const scenarios = document.createElement("div");
  scenarios.className = "hw-review-scenario";
  scenarios.append(...controls);
  section.append(scenarios, ...extras, view.panel);
  return section;
}

function pairChoice(pair, index) {
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "radio";
  input.name = "example-signing-pair";
  input.value = String(index);
  input.checked = index === 0;
  input.dataset.key = `hardware-review-pair-${index}`;
  label.append(input, `${pair.first} and ${pair.second}`);
  return label;
}

function samplePairChooser(openReview) {
  const details = document.createElement("details");
  details.className = "hw-review-pair-picker";
  details.dataset.key = "hardware-review-pair-picker";
  const summary = document.createElement("summary");
  summary.dataset.key = "hardware-review-choose-pair";
  summary.textContent = "Choose signing devices for the example";
  const options = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = "Choose two devices";
  const apply = document.createElement("button");
  apply.className = "hw-review-button";
  apply.type = "button";
  apply.dataset.key = "hardware-review-apply-pair";
  apply.textContent = "Open fresh sample review";
  apply.disabled = true;
  let selected = "0";
  options.append(legend, ...signingPairExamples.map(pairChoice), apply);
  options.addEventListener("change", event => {
    apply.disabled = event.target.value === selected;
  });
  apply.addEventListener("click", () => {
    selected = options.querySelector("input:checked").value;
    openReview(signingPairExamples[Number(selected)]);
    apply.disabled = true;
    details.open = false;
    summary.focus();
  });
  details.append(summary, options);
  return details;
}

function showSamplePayment(view, payment, pair) {
  view.showPayment({ ...payment, wallet: "Studio test wallet", recipient: "Sample recipient",
    addressLabel: "Show sample address", copyLabel: "Copy sample address",
    copied: "Sample address copied.", copyFailed: "Select and copy the sample address above.",
    first: pair.first, second: pair.second, unselected: `${pair.other} is not selected`,
    fee: payment.fee ?? "Unavailable in this example",
    payer: payment.feePaidByProposer ? pair.first : undefined });
}

function showSamplePaymentStatus(view, status) {
  const [first, second] = status.devices;
  const count = status.devices.filter(device => device.verified).length;
  view.showStatus({
    ...status, firstDeviceNote: first.label, secondDeviceNote: second.label,
    progress: `${count} of 2 signing shares verified`,
  });
}

function paymentExamples(nested) {
  const view = hardwarePaymentView({ nested });
  let pair = signingPairExamples[0], payment;
  const status = exampleSelect("payment-state", "Example status", paymentStates,
    state => showSamplePaymentStatus(view, state));
  const statusSelect = status.querySelector("select");
  const disconnected = statusSelect.querySelector('option[value="disconnected"]');
  const startReview = (initialStatus = paymentStates.pending) => {
    statusSelect.value = "pending";
    showSamplePayment(view, payment, pair);
    showSamplePaymentStatus(view, initialStatus);
  };
  const example = exampleSelect("payment-example", "Example payment", payments, selected => {
    payment = selected;
    startReview();
  });
  const chooser = samplePairChooser(selected => {
    pair = selected;
    disconnected.disabled = pair.second !== "Ledger Flex";
    startReview({ ...paymentStates.pending,
      note: "New sample review. Waiting for the devices." });
  });
  return reviewSection("payment", view, [example, status], chooser);
}

function replacementExamples(nested) {
  const view = hardwareReplacementView({ nested });
  const showReplacement = state => {
    view.showWallets({ old: "Studio test wallet", replacement: state.wallet, networks: [
      { id: "replacement-zcash", name: "Zcash Testnet", amount: "0.00890000 ZEC",
        state: state.zcash, transferStatus: state.zcashTransfer, reference: "SAMPLE-ZEC-01" },
      { id: "replacement-solana", name: "Solana Devnet", amount: "0.420000000 SOL",
        state: state.solana, transferStatus: state.solanaTransfer, reference: "SAMPLE-SOL-01" },
    ] });
    view.showStatus(state);
  };
  const status = exampleSelect("replacement-state", "Example status", replacementStates,
    showReplacement);
  const statusSelect = status.querySelector("select");
  const reason = exampleSelect("replacement-reason", "Example device issue", replacementReasons,
    device => {
      view.showDevice(device.detail);
      statusSelect.value = "setup";
      showReplacement(replacementStates.setup);
    });
  return reviewSection("replacement", view, [reason, status]);
}

function showExample(current, screens, buttons) {
  screens.forEach((screen, index) => { screen.hidden = index !== current; });
  buttons.forEach((button, index) => button.setAttribute("aria-pressed", index === current));
}

function exampleNavigation(screens) {
  const nav = document.createElement("div");
  nav.className = "hw-review-nav";
  nav.setAttribute("role", "group");
  nav.setAttribute("aria-label", "Example screens");
  const buttons = ["Payment review", "Wallet replacement"].map((label, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hw-review-button";
    button.dataset.key = `hardware-review-screen-${index}`;
    button.textContent = label;
    button.setAttribute("aria-controls", screens[index].id);
    button.addEventListener("click", () => showExample(index, screens, buttons));
    return button;
  });
  buttons[0].setAttribute("data-first-focus", "");
  showExample(0, screens, buttons);
  nav.append(...buttons);
  return nav;
}

export function hardwareReviewExamples({ singleScreen = false } = {}) {
  const examples = document.createElement("div");
  examples.className = "hardware-review-examples";
  const screens = [paymentExamples(singleScreen), replacementExamples(singleScreen)];
  if (singleScreen) examples.append(exampleNavigation(screens));
  examples.append(...screens);
  return examples;
}
