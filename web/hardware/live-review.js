import { beginLedgerPaymentSigning } from "./ledger-payment.js";
import {
  createHardwarePaymentProposal, verifyHardwarePaymentProposal,
} from "./payment-proposal.js";

const SEAT_LABELS = { 1: "Desktop", 2: "Phone", 3: "Ledger Flex" };

function samePair(left, right) {
  return Array.isArray(left) && Array.isArray(right)
    && left.length === 2 && right.length === 2
    && left[0] === right[0] && left[1] === right[1];
}

function pairDevices(pair) {
  const unselected = [1, 2, 3].find(seat => !pair.includes(seat));
  return {
    first: SEAT_LABELS[pair[0]],
    second: SEAT_LABELS[pair[1]],
    unselected: `${SEAT_LABELS[unselected]} is not part of this signing pair.`,
  };
}

function statusPayload(label, note, tone, devices) {
  const verified = devices.filter(item => item.verified).length;
  return {
    label,
    note,
    tone,
    firstDeviceNote: devices[0].label,
    secondDeviceNote: devices[1].label,
    progress: `${verified} of 2 verified shares`,
  };
}

function classifyFailure(error) {
  const code = error?.code;
  if (code === "device-rejected") {
    return {
      state: "rejected",
      label: "Rejected",
      note: "A selected device declined this payment.",
      device: "Declined",
    };
  }
  if (code === "disconnected") {
    return {
      state: "pending",
      label: "Pending",
      note: "Reconnect the Ledger Flex to continue review.",
      device: "Disconnected",
    };
  }
  return {
    state: "failed",
    label: "Failed",
    note: error?.message || "The second device's signing share is unavailable.",
    device: "Share unavailable",
  };
}

function renderState(view, state) {
  if (!view) return;
  view.showStatus(statusPayload(state.label, state.note, state.tone, state.devices));
}

async function runHardwarePair(context, proposal, setState) {
  const { enrollment, transport, walletHash, review, body, signLocal, aggregate } = context;
  const { pair } = proposal.scope;
  const softwareSeat = pair[0] === 3 ? pair[1] : pair[0];
  setState({ state: "signing", label: "Signing", note: "Review and confirm on the Ledger Flex.",
    tone: "neutral", devices: [{ label: "Approved" }, { label: "Waiting for approval" }] });
  const attempt = await beginLedgerPaymentSigning(transport, {
    enrollment, walletHash, path: review.path, proposal, body,
  });
  setState({ state: "signing", label: "Signing", note: "Waiting for verified signing shares.",
    tone: "neutral",
    devices: [{ label: "Signing" }, { label: "Share verified", verified: true }] });
  const local = await signLocal({ seat: softwareSeat, proposal, remoteCommitment: attempt });
  const shares = await attempt.finish(local.commitments);
  setState({ state: "signing", label: "Signing", note: "Verifying both signing shares.",
    tone: "neutral",
    devices: [{ label: "Share verified", verified: true },
      { label: "Share verified", verified: true }] });
  return aggregate({
    pair, proposal, softwareSeat, localShare: local.shares, hardwareShares: shares,
  });
}

async function runSoftwarePair(context, proposal, setState) {
  const { signSoftwareOnly } = context;
  setState({ state: "signing", label: "Signing",
    note: "Signing with the two software devices.", tone: "neutral",
    devices: [{ label: "Signing" }, { label: "Signing" }] });
  const signed = await signSoftwareOnly({ pair: proposal.scope.pair, proposal });
  setState({ state: "signing", label: "Signing",
    note: "Both software signing shares verified.", tone: "neutral",
    devices: [{ label: "Share verified", verified: true },
      { label: "Share verified", verified: true }] });
  return signed;
}

async function submitDirectPayment(submitDirect, signed, setState) {
  const verified = [{ label: "Share verified", verified: true },
    { label: "Share verified", verified: true }];
  setState({ state: "submitted", label: "Submitted",
    note: "Waiting for confirmation on the network.", tone: "neutral", devices: verified });
  try {
    const outcome = await submitDirect(signed);
    if (outcome?.status === "confirmed") {
      return setState({ state: "confirmed", label: "Confirmed",
        note: "The network confirmed this payment.", tone: "success",
        devices: verified, reference: outcome.reference ?? null });
    }
    return setState({ state: "unverified", label: "Unverified",
      note: "The payment outcome is unknown. Check wallet activity before making another payment.",
      tone: "attention", devices: verified, reference: outcome?.reference ?? null });
  } catch {
    return setState({ state: "unverified", label: "Unverified",
      note: "The payment outcome is unknown. Check wallet activity before making another payment.",
      tone: "attention", devices: verified, reference: null });
  }
}

/** Connects hardware payment proposals, selected-pair immutability, Ledger signing and direct
 * chain submission to the OpenGlass payment review view. The relay never submits payments. */
export function createLiveHardwarePaymentSession({ enrollment, review, display, view }) {
  let activePair = null;
  let proposal = null;
  let current = {
    state: "pending",
    label: "Pending",
    note: "Select two signing devices to prepare this payment.",
    tone: "neutral",
    devices: [{ label: "Waiting for approval" }, { label: "Waiting for approval" }],
    reference: null,
  };

  function setState(next) {
    current = { reference: null, ...next };
    renderState(view, current);
    return current;
  }

  function selectPair(pair) {
    const changed = !samePair(activePair, pair);
    activePair = [pair[0], pair[1]];
    if (changed) {
      proposal = null;
      if (view && display) view.showPayment({ ...display, ...pairDevices(activePair) });
      setState({ state: "pending", label: "Pending", note: "Waiting for the selected devices.",
        tone: "neutral",
        devices: [{ label: "Waiting for approval" }, { label: "Waiting for approval" }] });
    }
    return { pair: [...activePair], invalidated: changed };
  }

  async function propose(signer) {
    if (!activePair) throw new Error("Select two signing devices first.");
    proposal = await createHardwarePaymentProposal(enrollment, review, activePair, signer);
    setState({ state: "pending", label: "Pending",
      note: "Proposal bound to the selected signing pair.", tone: "neutral",
      devices: [{ label: "Approved" }, { label: "Waiting for approval" }] });
    return proposal;
  }

  async function verifyForSeat(record, localSeat) {
    if (!activePair || !samePair(record?.scope?.pair, activePair)) {
      throw new Error("The selected signing pair changed. Create a new proposal.");
    }
    return verifyHardwarePaymentProposal(enrollment, record, review, localSeat);
  }

  async function execute(context) {
    if (!proposal || !samePair(proposal.scope.pair, activePair)) {
      throw new Error("No active proposal matches the selected signing pair.");
    }
    let signed;
    try {
      signed = proposal.scope.pair.includes(3)
        ? await runHardwarePair({ ...context, enrollment, review }, proposal, setState)
        : await runSoftwarePair(context, proposal, setState);
    } catch (error) {
      const failure = classifyFailure(error);
      setState({ state: failure.state, label: failure.label, note: failure.note,
        tone: "attention", devices: [{ label: "Approved" }, { label: failure.device }] });
      throw error;
    }
    return submitDirectPayment(context.submitDirect, signed, setState);
  }

  return {
    selectPair,
    propose,
    verifyForSeat,
    execute,
    snapshot: () => ({ ...current, pair: activePair ? [...activePair] : null, proposal }),
  };
}

function summarizeReplacement(networks) {
  const states = networks.map(item => item.state);
  if (states.every(item => item === "Reconciled")) {
    return {
      label: "Reconciliation complete",
      note: "Both networks reconcile to the replacement wallet.",
      tone: "success",
    };
  }
  const unverified = networks.find(item => item.state === "Unverified");
  if (unverified) {
    return {
      label: "Outcome unverified",
      note: `Open the ${unverified.name} transfer details to see the last recorded status.`,
      tone: "attention",
    };
  }
  const active = networks.find(item => item.state === "Reconciling");
  if (active) {
    return {
      label: "One network still reconciling",
      note: `${active.name} is still reconciling.`,
      tone: "neutral",
    };
  }
  return {
    label: "Setting up replacement",
    note: "Continue setup on the desktop and phone.",
    tone: "neutral",
  };
}

/** Tracks live two-device replacement reconciliation across Zcash Testnet and Solana Devnet. */
export function createLiveHardwareReplacementSession({ oldWallet, device, view }) {
  const state = {
    old: oldWallet,
    replacement: "Setting up",
    device,
    networks: [
      { id: "zcash-network", name: "Zcash Testnet", amount: "", state: "Waiting for setup",
        transferStatus: null, reference: null },
      { id: "solana-network", name: "Solana Devnet", amount: "", state: "Waiting for setup",
        transferStatus: null, reference: null },
    ],
  };

  function sync() {
    if (!view) return;
    view.showDevice(state.device);
    view.showWallets({ old: state.old, replacement: state.replacement, networks: state.networks });
    view.showStatus(summarizeReplacement(state.networks));
  }

  sync();

  return {
    setReplacementWallet(name) {
      state.replacement = name;
      sync();
    },
    recordTransfer(networkId, update) {
      const target = state.networks.find(item => item.id === networkId);
      if (!target) throw new Error("Unknown replacement network.");
      Object.assign(target, update);
      sync();
    },
    snapshot: () => ({
      ...state,
      networks: state.networks.map(item => ({ ...item })),
      status: summarizeReplacement(state.networks),
    }),
  };
}
