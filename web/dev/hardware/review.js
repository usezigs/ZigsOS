const payments = {
  zcash: { network: "Zcash Testnet", amount: "0.00100000 ZEC", kind: "Shielded payment",
    fee: "0.00010000 ZEC", address: "example-zcash-testnet-" + "sample".repeat(18) },
  "public-sol": { network: "Solana Devnet", amount: "0.012345678 SOL", kind: "Public payment",
    fee: "0.000005000 SOL", payer: true, address: "example-solana-devnet-public-recipient" },
  spl: { network: "Solana Devnet", amount: "12.340000 USDC", kind: "Public token payment",
    fee: "0.000005000 SOL", payer: true, address: "example-solana-devnet-token-recipient" },
  "private-sol": { network: "Solana Devnet", amount: "0.008900000 SOL", kind: "Private payment",
    fee: null, address: "example-solana-devnet-private-recipient" },
};

const paymentStates = {
  pending: { label: "Pending", note: "Waiting for the selected devices.", tone: "neutral" },
  disconnected: { label: "Pending", note: "Reconnect the Ledger Flex to continue review.",
    ledger: "Disconnected", tone: "attention" },
  approved: { label: "Approved", note: "The selected devices approved this payment.",
    tone: "neutral" },
  signing: { label: "Signing", note: "The selected devices are signing.", tone: "neutral" },
  submitted: { label: "Submitted", note: "Waiting for confirmation on the network.",
    tone: "neutral" },
  confirmed: { label: "Confirmed", note: "The network confirmed this payment.", tone: "success" },
  rejected: { label: "Rejected", note: "A selected device declined this payment.",
    tone: "attention" },
  failed: { label: "Failed", note: "This example payment failed.", tone: "attention" },
  unverified: { label: "Unverified", tone: "attention",
    note: "The payment outcome is unknown. Check wallet activity before making another payment." },
};

const replacementReasons = {
  lost: "Ledger Flex was lost",
  reset: "Ledger Flex was reset",
  "app-deleted": "The Ledger app was deleted",
  replaced: "Ledger Flex is being replaced",
};

const replacementStates = {
  setup: { wallet: "Setting up", zcash: "Waiting for setup", solana: "Waiting for setup",
    label: "Setting up replacement", note: "Continue setup on the desktop and phone.",
    tone: "neutral" },
  reconciling: { wallet: "Studio replacement", zcash: "Reconciled", solana: "Reconciling",
    label: "One network still reconciling", note: "Solana Devnet is still reconciling.",
    tone: "neutral" },
  unverified: { wallet: "Studio replacement", zcash: "Reconciled", solana: "Unverified",
    label: "Outcome unverified", note: "Check the Solana Devnet transfer in Activity.",
    tone: "attention" },
  complete: { wallet: "Studio replacement", zcash: "Reconciled", solana: "Reconciled",
    label: "Reconciliation complete", note: "Both networks reconcile to the replacement wallet.",
    tone: "success" },
};

const field = id => document.getElementById(id);

function showPayment() {
  const payment = payments[field("payment-example").value];
  field("payment-network").textContent = payment.network;
  field("payment-amount").textContent = payment.amount;
  field("payment-visibility").textContent = payment.kind;
  field("recipient-address").textContent = payment.address;
  field("payment-fee").textContent = payment.fee ?? "Unavailable in this example";
  field("fee-payer-row").hidden = !payment.payer;
  field("copy-status").textContent = "";
}

function showPaymentStatus() {
  const state = paymentStates[field("payment-state").value];
  const ledger = field("ledger-status");
  ledger.textContent = state.ledger ?? "";
  ledger.hidden = !state.ledger;
  field("payment-result").dataset.tone = state.tone;
  field("payment-status-label").textContent = state.label;
  field("payment-status-note").textContent = state.note;
}

function showReplacementStatus() {
  const state = replacementStates[field("replacement-state").value];
  field("replacement-wallet-name").textContent = state.wallet;
  field("replacement-zcash").textContent = state.zcash;
  field("replacement-solana").textContent = state.solana;
  field("replacement-result").dataset.tone = state.tone;
  field("replacement-status-label").textContent = state.label;
  field("replacement-status-note").textContent = state.note;
}

function showReplacementReason() {
  field("replacement-device").textContent = replacementReasons[field("replacement-reason").value];
}

field("payment-example").addEventListener("change", showPayment);
field("payment-state").addEventListener("change", showPaymentStatus);
field("replacement-state").addEventListener("change", showReplacementStatus);
field("replacement-reason").addEventListener("change", showReplacementReason);
field("copy-address").addEventListener("click", async () => {
  const address = field("recipient-address").textContent;
  let message = "Select and copy the sample address above.";
  try {
    await navigator.clipboard.writeText(address);
    message = "Sample address copied.";
  } catch { /* Leave the address open for manual copying. */ }
  if (address === field("recipient-address").textContent) {
    field("copy-status").textContent = message;
  }
});

showPayment();
showPaymentStatus();
showReplacementReason();
showReplacementStatus();
