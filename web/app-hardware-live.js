import { saveHardwareRecoveryFile } from "./app-hardware-recovery.js";
import { connectLedgerHid } from "./hardware/ledger-hid.js";
import {
  createLiveHardwarePaymentSession, createLiveHardwareReplacementSession,
} from "./hardware/live-review.js";
import { hardwarePaymentView, hardwareReplacementView } from "./hardware-review-views.js";

const PAIRS = [
  { id: "1-2", pair: [1, 2], label: "Desktop + phone" },
  { id: "1-3", pair: [1, 3], label: "Desktop + Ledger Flex" },
  { id: "2-3", pair: [2, 3], label: "Phone + Ledger Flex" },
];

function button(label, key, onClick, variant = "btn") {
  const node = document.createElement("button");
  node.type = "button";
  node.className = variant;
  node.dataset.key = key;
  node.textContent = label;
  node.addEventListener("click", onClick);
  return node;
}

function pairBar(onSelect) {
  const bar = document.createElement("div");
  bar.className = "row-actions hardware-pair-bar";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Signing pair");
  const buttons = PAIRS.map(entry => {
    const node = button(entry.label, `hardware-live-pair-${entry.id}`, () => {
      for (const item of buttons) item.setAttribute("aria-pressed", String(item === node));
      onSelect(entry.pair);
    });
    node.setAttribute("aria-pressed", String(entry.id === "1-3"));
    bar.append(node);
    return node;
  });
  return bar;
}

function defaultPaymentView(payment, pair) {
  const labels = { 1: "This desktop", 2: "Your phone", 3: "Ledger Flex" };
  const third = [1, 2, 3].find(seat => !pair.includes(seat));
  return {
    wallet: payment.wallet || "Hardware test wallet",
    network: payment.network,
    amount: payment.amount,
    kind: payment.kind,
    recipient: payment.recipient,
    addressLabel: "Show full address",
    address: payment.address,
    path: payment.path,
    copyLabel: "Copy address",
    copied: "Address copied.",
    copyFailed: "Copy failed.",
    fee: payment.fee,
    payer: payment.payer ?? null,
    first: labels[pair[0]],
    second: labels[pair[1]],
    unselected: `${labels[third]} is not part of this signing pair.`,
  };
}

function liveViewAdapter(panelView, payment, getPair) {
  return {
    showPayment() { panelView.showPayment(defaultPaymentView(payment, getPair())); },
    showStatus(status) { panelView.showStatus(status); },
  };
}

async function runPaymentAction(session, approveBtn, buildInput, openTransport) {
  approveBtn.disabled = true;
  let transport = null;
  let owned = false;
  try {
    const input = await buildInput(session.snapshot());
    if (session.snapshot().pair.includes(3)) {
      transport = input.transport ?? await openTransport();
      owned = !input.transport;
    }
    return await session.execute({ ...input, transport });
  } finally {
    if (owned && transport) await transport.close().catch(() => {});
    approveBtn.disabled = !session.snapshot().proposal;
  }
}

export function createOpenGlassHardwarePaymentPanel(config) {
  const { enrollment, walletHash, author, payment, buildProposal, buildExecution } = config;
  const openTransport = config.openTransport ?? connectLedgerHid;
  const root = document.createElement("section");
  root.className = "hardware-live-payment";
  const panelView = hardwarePaymentView({ nested: true });
  let selectedPair = config.initialPair ?? [1, 3];
  const session = createLiveHardwarePaymentSession({
    enrollment, walletHash, author,
    view: liveViewAdapter(panelView, payment, () => selectedPair),
  });
  const approveBtn = button("Approve and submit", "hardware-live-approve", () => {
    void runPaymentAction(session, approveBtn, buildExecution, openTransport);
  }, "btn primary");
  approveBtn.disabled = true;
  const prepareBtn = button("Prepare proposal", "hardware-live-prepare", async () => {
    prepareBtn.disabled = true;
    try {
      const request = await buildProposal(selectedPair);
      await session.prepare({ ...request, pair: selectedPair });
      approveBtn.disabled = false;
    } finally {
      prepareBtn.disabled = false;
    }
  });
  const controls = pairBar(pair => {
    selectedPair = pair;
    session.selectPair(pair);
    approveBtn.disabled = true;
  });
  const actions = document.createElement("div");
  actions.className = "row-actions";
  actions.append(prepareBtn, approveBtn);
  root.append(controls, panelView.panel, actions);
  session.selectPair(selectedPair);
  return { root, session };
}

export function createOpenGlassHardwareReplacementPanel(config) {
  const { oldWallet, device, recoveryScope, onStartReplacement, onSweepNetwork } = config;
  const root = document.createElement("section");
  root.className = "hardware-live-replacement";
  const panelView = hardwareReplacementView({ nested: true });
  const session = createLiveHardwareReplacementSession({ oldWallet, device, view: panelView });
  const actions = document.createElement("div");
  actions.className = "row-actions";
  const startBtn = button("Create replacement wallet", "hardware-replace-start", async () => {
    startBtn.disabled = true;
    try {
      const next = await onStartReplacement();
      session.begin(next.name, next.networks);
    } finally {
      startBtn.disabled = false;
    }
  }, "btn primary");
  actions.append(startBtn);
  if (recoveryScope) {
    actions.append(button("Save replacement recovery", "hardware-replace-recovery", async () => {
      if (config.getPassphrase) {
        const phrase = await config.getPassphrase();
        if (phrase) await saveHardwareRecoveryFile(recoveryScope, phrase);
      }
    }));
  }
  if (onSweepNetwork) {
    actions.append(button("Sweep remaining balances", "hardware-replace-sweep", async () => {
      const results = await onSweepNetwork(session.snapshot());
      for (const item of results) session.recordTransfer(item.network, item);
    }));
  }
  root.append(panelView.panel, actions);
  return { root, session };
}
