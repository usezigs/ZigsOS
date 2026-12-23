import { copyBtn, el, qrBox } from "./app-dom.js";
import { Z } from "./app-engine.js";
import { db } from "./app-groups.js";
import { requirePasskeyProtection } from "./app-keystore.js";
import { focusAfter, render } from "./app-loop.js";
import { resetCreate, ui } from "./app-state.js";
import { icon } from "./app-icons.js";
import {
  ledgerFlexCompareVisual, ledgerFlexConnectGuide, ledgerFlexGlyph,
  ledgerFlexHeroCard, ledgerFlexHowItWorks,
} from "./app-hardware-flex-visual.js";
import { makeHardwareDkgBoxKey } from "./hardware/dkg-box.js";
import { makeRestorableSoftwareIdentity } from "./hardware/software-identity.js";
import {
  createOpenGlassHardwarePaymentPanel, createOpenGlassHardwareReplacementPanel,
} from "./app-hardware-live.js";
import { loadHardwareSoftwareSeat } from "./app-hardware-seat-store.js";
import { createDirectSubmitter } from "./hardware/direct-submit.js";
import {
  hardwareRecoveryForm, openHardwareRecoveryFile, saveHardwareRecoveryFile,
} from "./app-hardware-recovery.js";
import { prepareHardwareTestWallet } from "./app-hardware-wallet-setup.js";
import { beginHardwareDesktopEnrollment, joinHardwarePhoneEnrollment } from "./hardware/enrollment.js";
import {
  beginLedgerTestPairing, beginLedgerTestRoster, ledgerTestPairingEvidence, readLedgerAppInfo,
} from "./hardware/ledger-app.js";
import { connectLedgerHid, ledgerHidAvailable } from "./hardware/ledger-hid.js";
import { rehearseHardwareRecovery } from "./hardware/recovery-rehearsal.js";

const testId = "42".repeat(10);
let active;

export { hardwareSetupPreviewAvailable } from "./app-hardware-preview.js";

// Browsers can cache a failed module request until the document closes.
let exampleAttempt = 0;
export async function loadReviewExamples() {
  try {
    return await import("./hardware-review-examples.js"
      + (exampleAttempt ? "?retry=" + exampleAttempt : ""));
  } catch (error) {
    exampleAttempt++;
    throw error;
  }
}

export function startHardwareSetupPreview(fragment = null) {
  closeHardwareSetupPreview();
  resetCreate();
  ui.create = true;
  ui.intentEntry = "hardware";
  active = { role: fragment ? "phone" : "desktop", fragment, stage: "start",
    abort: new globalThis.AbortController() };
  render();
}

export function closeHardwareSetupPreview() {
  if (!active) return;
  const setup = active;
  active = undefined;
  setup.abort.abort();
  setup.local?.seed.fill(0);
  setup.local = null;
  setup.fragment = null;
  setup.invite = null;
  setup.flow?.close();
  setup.recoveryChannel?.close();
  setup.transport?.close().catch(() => {});
}

export function isHardwareSetupPreviewOpen() {
  return ui.intentEntry === "hardware" && !!active;
}

const errors = new Map([
  ["device-not-selected", "Choose your Ledger Flex to continue."],
  ["device-unavailable", "Close any app using this Ledger and reconnect it."],
  ["permission-denied", "Allow Zigs to connect to the Ledger and try again."],
  ["device-locked", "Unlock the Ledger and try again."],
  ["wrong-app", "Open Zigs Test on the Ledger before connecting."],
  ["unsupported-app-version", "This preview requires the dual-chain Zigs Test app 0.9.0."],
  ["disconnected", "The Ledger disconnected. Reconnect it to continue."],
  ["device-rejected", "The Ledger declined this step. Close setup and start again."],
]);

function checkActive(setup) {
  if (active !== setup) throw new Error("Hardware setup closed.");
}

function updateStage(setup, stage) {
  checkActive(setup);
  setup.stage = stage;
  focusAfter("hardware-step-title", true);
}

function run(setup, action) {
  return async () => {
    if (active !== setup || setup.busy) return;
    setup.busy = true;
    setup.error = "";
    try {
      const job = action(setup);
      render();
      await job;
    } catch (error) {
      if (active !== setup) return;
      setup.error = errors.get(error?.code) || stages[setup.stage][1]
        + " · Verification failed. Stop here. Closing ends this pairing session. "
        + "Keep any saved test keys and files. Start again with the intended devices.";
    } finally {
      if (active === setup) {
        setup.busy = false;
        render();
      }
    }
  };
}

async function setupCredentials() {
  requirePasskeyProtection();
  const [credentials, zcash, solana] = await Promise.all([
    makeRestorableSoftwareIdentity(), makeHardwareDkgBoxKey(), makeHardwareDkgBoxKey(),
  ]);
  return { ...credentials, boxes: { zcash, solana } };
}

async function start(setup) {
  const local = await setupCredentials();
  try {
    checkActive(setup);
    const { identity, boxes } = local;
    const context = { identity, boxes, db, engine: Z };
    const flow = setup.role === "desktop"
      ? await beginHardwareDesktopEnrollment({ walletId: testId, ...context })
      : await joinHardwarePhoneEnrollment({ fragment: setup.fragment, ...context });
    if (active !== setup) { flow.close(); return; }
    setup.local = local;
    setup.flow = flow;
    setup.fragment = null;
    if (setup.role === "desktop") setup.invite = location.origin + location.pathname
      + location.search + flow.fragment;
    updateStage(setup, setup.role === "desktop" ? "invite" : "waiting-roster");
  } finally {
    if (setup.local !== local) local.seed.fill(0);
  }
}

async function checkPhone(setup) {
  const challenge = await setup.flow.readPhone();
  if (!challenge) return;
  setup.challenge = challenge;
  setup.invite = null;
  updateStage(setup, "connect");
}

async function connectLedger(setup) {
  const transport = await connectLedgerHid();
  if (active !== setup) { await transport.close(); return; }
  setup.transport = transport;
  render();
  try {
    const info = await readLedgerAppInfo(transport);
    checkActive(setup);
    const supportedMinor = info.protocolMinor >= 9 && info.protocolMinor <= 11;
    const supportedCapabilities = (info.capabilities & ~0x07) === 0;
    if (info.appVersion !== "0.9.0" || !supportedMinor || !supportedCapabilities) {
      throw Object.assign(new Error("Unsupported Ledger test app."), {
        code: "unsupported-app-version",
      });
    }
    setup.appVersion = info.appVersion;
    setup.protocolMinor = info.protocolMinor;
    setup.capabilities = info.capabilities;
    updateStage(setup, "app-checked");
    transport.disconnected.addEventListener("abort", () => {
      if (active !== setup || setup.transport !== transport || setup.stage !== "app-checked"
        || setup.busy) return;
      setup.transport = undefined;
      setup.error = errors.get("disconnected");
      updateStage(setup, "connect");
      render();
    }, { once: true });
  } catch (error) {
    await transport.close();
    if (active === setup) setup.transport = undefined;
    throw error;
  }
}

async function preparePairing(setup) {
  const { transport } = setup;
  try {
    setup.pair = await beginLedgerTestPairing(transport, testId, 3,
      { challenge: setup.challenge });
    updateStage(setup, "pair");
  } catch (error) {
    await transport.close();
    if (active === setup) {
      setup.transport = undefined;
      updateStage(setup, "connect");
    }
    throw error;
  }
}

async function reviewPair(setup) {
  const confirmed = await setup.pair.confirm();
  checkActive(setup);
  const proposed = await setup.flow.propose(confirmed, ledgerTestPairingEvidence(confirmed));
  checkActive(setup);
  setup.roster = await beginLedgerTestRoster(setup.transport, proposed.roster, confirmed);
  setup.code = proposed.code;
  updateStage(setup, "roster");
}

async function readRoster(setup) {
  const verified = await setup.flow.readRoster();
  if (!verified) return;
  setup.code = verified.code;
  updateStage(setup, "roster");
}

async function confirmRoster(setup) {
  if (setup.role === "desktop") setup.ledgerConsent = await setup.roster.review();
  checkActive(setup);
  await setup.flow.confirm(setup.code);
  updateStage(setup, "waiting-consent");
}

async function finishRoster(setup) {
  if (setup.role === "phone") {
    setup.enrollment = await setup.flow.finish();
    if (!setup.enrollment) return;
  } else {
    const signatures = await setup.flow.collectConsents(setup.ledgerConsent);
    if (!signatures) return;
    checkActive(setup);
    setup.ledgerEnrollment ??= await setup.roster.verify(signatures);
    await setup.flow.finish(setup.ledgerEnrollment.rosterHash);
    setup.enrollment = setup.ledgerEnrollment;
  }
  updateStage(setup, "verified");
}

async function prepareWallet(setup) {
  requirePasskeyProtection();
  updateStage(setup, "ceremony");
  const solana = await import("./sol/wasm/sol_wasm.js");
  await solana.default();
  checkActive(setup);
  const channel = await setup.flow.ceremonyChannel();
  const context = {
    ...setup.local, enrollment: setup.enrollment, seat: setup.role === "desktop" ? 1 : 2,
    engines: { zcash: Z, solana }, transport: setup.transport, channel,
    signal: globalThis.AbortSignal.any([setup.abort.signal, globalThis.AbortSignal.timeout(180_000)]),
  };
  const walletHash = await prepareHardwareTestWallet(context, (stage, verifiedNetworks) => {
    checkActive(setup);
    setup.progress = stage;
    if (verifiedNetworks) setup.verifiedNetworks = verifiedNetworks;
    render();
  });
  checkActive(setup);
  setup.walletHash = walletHash;
  setup.seatIdentity = context.identity;
  setup.recoveryChannel = channel;
  setup.flow = null;
  setup.local = null;
  await setup.transport?.close();
  checkActive(setup);
  setup.transport = null;
  setup.recoveryScope = { walletId: testId, seat: context.seat,
    engines: context.engines, rosterHash: setup.enrollment.rosterHash };
  updateStage(setup, "saved");
}

function startRecovery(setup) {
  requirePasskeyProtection();
  updateStage(setup, "recovery-save");
}

async function rehearseRecovery(setup, restored) {
  checkActive(setup);
  updateStage(setup, "recovery-rehearsal");
  const signal = globalThis.AbortSignal.any([setup.abort.signal,
    globalThis.AbortSignal.timeout(600_000)]);
  const guard = () => {
    checkActive(setup);
    requirePasskeyProtection();
  };
  try {
    await rehearseHardwareRecovery(restored, { ...setup.recoveryScope,
      channel: setup.recoveryChannel, enrollment: setup.enrollment, signal, guard }, chain => {
      setup.progress = chain;
      render();
    });
    updateStage(setup, "recovery-checked");
  } catch {
    if (active === setup) updateStage(setup, "recovery-interrupted");
  } finally {
    setup.recoveryChannel.close();
    setup.recoveryChannel = null;
  }
}

async function checkRecovery(setup, passphrase, file) {
  let restored;
  try {
    const opened = openHardwareRecoveryFile(setup.recoveryScope, file, passphrase);
    passphrase = "";
    file = null;
    restored = await opened;
  } catch {
    setup.error = "The file could not be opened for this wallet and device. "
      + "Check that you selected this " + setup.role + "’s file from the current test setup "
      + "and entered its matching passphrase.";
    focusAfter("hardware-recovery-phrase", true, { revealField: true });
    return;
  }
  await rehearseRecovery(setup, restored);
}

async function submitRecovery(setup, passphrase, file, issue) {
  if (issue) {
    setup.error = issue;
    focusAfter("hardware-recovery-phrase", true, { revealField: true });
    return;
  }
  if (setup.stage === "recovery-check") return checkRecovery(setup, passphrase, file);
  const saved = await saveHardwareRecoveryFile(setup.recoveryScope, passphrase, setup.abort.signal);
  if (saved) updateStage(setup, "recovery-check");
}

function openLivePayment(setup) {
  const submitDirect = createDirectSubmitter(setup.liveHooks?.directOptions);
  const loadSeat = () => loadHardwareSoftwareSeat(setup.recoveryScope);
  const { root } = createOpenGlassHardwarePaymentPanel({
    enrollment: setup.enrollment,
    walletHash: setup.walletHash,
    author: { seat: setup.recoveryScope?.seat ?? 1, identity: setup.seatIdentity },
    payment: {
      wallet: "Hardware test wallet", network: "Solana Devnet", amount: "0.01 SOL",
      kind: "Public transfer", recipient: "Direct chain submission", address: "", fee: "0.000005 SOL",
    },
    buildProposal: async pair => {
      const seat = await loadSeat();
      if (!seat) throw new Error("Unlock and save the hardware test wallet first.");
      if (setup.liveHooks?.buildProposal) return setup.liveHooks.buildProposal(pair, seat);
      return { path: "public-solana", transactionDigest: setup.walletHash,
        groupKeyHash: setup.enrollment.rosterHash, generation: 1n };
    },
    buildExecution: async state => {
      const seat = await loadSeat();
      if (!seat) throw new Error("Unlock and save the hardware test wallet first.");
      if (setup.liveHooks?.buildExecution) {
        const custom = await setup.liveHooks.buildExecution(state, seat);
        return { submitDirect, ...custom };
      }
      return { submitDirect };
    },
  });
  setup.livePanel = root;
  updateStage(setup, "live-payment");
}

function openLiveReplacement(setup) {
  const submitDirect = createDirectSubmitter(setup.liveHooks?.directOptions);
  const { root } = createOpenGlassHardwareReplacementPanel({
    oldWallet: "Hardware test wallet",
    device: "Ledger Flex",
    recoveryScope: setup.recoveryScope,
    onStartReplacement: () => setup.liveHooks?.startReplacement?.()
      ?? Promise.resolve({ name: "Replacement hardware wallet", networks: [
        { network: "Zcash Testnet", amount: "Ready to sweep", state: "Checking" },
        { network: "Solana Devnet", amount: "Ready to sweep", state: "Checking" },
      ] }),
    onSweepNetwork: setup.liveHooks?.sweepNetwork
      ? state => setup.liveHooks.sweepNetwork(state, submitDirect)
      : undefined,
  });
  setup.liveReplacement = root;
  updateStage(setup, "live-replacement");
}

const stages = {
  start: ["Devices", "Set up a hardware wallet", "Start setup", start],
  invite: ["Devices", "Invite your phone", "Check for phone", checkPhone],
  connect: ["Devices", "Connect your Ledger", "Connect Ledger", connectLedger],
  "app-checked": ["Pairing", "Test app compatibility checked", "Start pairing", preparePairing],
  pair: ["Pairing", "Match the pairing code", "Show code on Ledger", reviewPair],
  "waiting-roster": ["Pairing", "Waiting for your desktop", "Check for roster", readRoster],
  roster: ["Pairing", "Match the roster code", "Confirm signing devices", confirmRoster],
  "waiting-consent": ["Pairing", "Confirm all three devices", "Check confirmations", finishRoster],
  verified: ["Wallet", "Signing roster verified", "Prepare test keys", prepareWallet],
  ceremony: ["Wallet", "Preparing test wallet"],
  saved: ["Wallet", "Test wallet verified", "Set up recovery", startRecovery],
  "recovery-save": ["Recovery", "Save your recovery file"],
  "recovery-check": ["Recovery", "Check your saved file"],
  "recovery-rehearsal": ["Recovery", "Checking recovery on both devices"],
  "recovery-checked": ["Recovery", "Recovery check complete"],
  "recovery-interrupted": ["Recovery", "Recovery check interrupted"],
  "live-payment": ["Wallet", "Live hardware payment review"],
  "live-replacement": ["Recovery", "Live wallet replacement"],
};

function hardwareSetupProgress(current) {
  return el("ol", { class: "hardware-setup-progress", role: "list",
    "aria-label": "Hardware wallet setup progress" },
  ["Devices", "Pairing", "Wallet", "Recovery"].map(step => el("li", {
    "aria-current": step === current ? "step" : null }, step)));
}

const deviceProgress = {
  "app-checked": ["Joined", "Joined", "Detected"],
  roster: ["Joined", "Joined", "Identity verified"],
  verified: ["Enrolled", "Enrolled", "Enrolled"],
  saved: ["Test keys saved", "Test keys saved", "Test keys saved"],
  "recovery-checked": ["Preview ready", "Preview ready", "Preview ready"],
};

export { ledgerFlexGlyph as hardwareEntryGlyph };

function deviceList({ role, stage }) {
  const progress = deviceProgress[stage];
  if (!progress && stage !== "start") return null;
  const desktop = role === "desktop";
  const roles = [["laptop", desktop ? "This desktop" : "Desktop"],
    ["phone", desktop ? "Your phone" : "This phone"], ["flex", "Ledger Flex"]];
  return el("ul", { class: "hardware-seat-list", role: "list", "aria-label": "Signing devices" },
    roles.map(([symbol, name], index) => el("li", {
      class: symbol === "flex" ? "hardware-seat-flex" : null,
    }, symbol === "flex" ? ledgerFlexGlyph(20) : icon(symbol), el("span", {}, name),
    progress ? el("span", { class: "hardware-seat-status" }, progress[index]) : null)));
}

function inviteControls(invite) {
  return el("div", { class: "hardware-invite" },
    copyBtn(invite, "Copy phone invite", "btn"),
    el("details", { class: "qr-toggle", "data-key": "hardware-invite-qr" },
      el("summary", {}, "Show QR code and link"),
      el("div", { class: "hardware-invite-qr-panel" },
        qrBox(invite, "Phone setup invitation", 164),
        el("input", { class: "input mono hardware-invite-link",
          "aria-label": "Phone setup link", readonly: true, value: invite }))));
}

function codeToCompare(value, label, mode) {
  const output = el("output", { class: "hardware-compare-code", "aria-label": label }, value);
  if (!mode) return output;
  return el("div", { class: "hardware-compare-row" },
    ledgerFlexCompareVisual(mode), output);
}

const progressNotes = new Map([
  ["zcash", "Checking the Zcash keys and receiving address."],
  ["solana", "Checking the Solana keys and receiving addresses."],
  ["saving-browser", "Saving your browser’s verified test keys."],
  ["waiting-phone-save", "Waiting for your phone to save its test keys."],
  ["waiting-ledger", "Waiting for the Ledger to save and verify the test wallet."],
  ["saving-ledger", "Confirm the test wallet save on your Ledger."],
]);

const setupNetworks = [["zcash", "Zcash Testnet"], ["solana", "Solana Devnet"]];

function networkStatus(setup, id) {
  if (setup.verifiedNetworks?.includes(id)) return "Verified";
  if (setup.progress === id) return setup.error ? "Incomplete" : "Checking";
  return "Waiting";
}

function networkSetupList(setup) {
  return el("ul", { class: "hardware-network-list", role: "list",
    "aria-label": "Network verification" }, setupNetworks.map(([id, label]) => {
    const status = networkStatus(setup, id);
    return el("li", {}, el("span", {}, label),
      el("span", { class: status === "Verified" ? "ok" : "muted" }, status));
  }));
}

function stageContent(setup) {
  switch (setup.stage) {
    case "start":
      return [ledgerFlexHeroCard(), ledgerFlexHowItWorks(),
        el("p", { class: "small muted" }, "Networks: Zcash Testnet and Solana Devnet")];
    case "invite":
      return [el("p", { class: "muted" },
        "Keep this page open. Open the private link on your phone, then select Check for phone here."),
        inviteControls(setup.invite)];
    case "connect":
      if (setup.transport) return ledgerFlexConnectGuide(true);
      return ledgerHidAvailable() ? ledgerFlexConnectGuide(false) : el("p", { class: "muted" },
        "Connect your Ledger Flex from a desktop browser that supports WebHID, such as Chrome.");
    case "app-checked":
      return el("p", { class: "muted" }, "Zigs Test " + setup.appVersion
        + " is compatible with this preview. Start pairing to verify your Ledger Flex’s identity.");
    case "pair":
      return [el("p", { class: "muted" }, "Match the pairing code on your Ledger to verify its identity. "
        + "Restarting the Ledger ends this pairing."),
        codeToCompare(setup.pair.code, "Ledger pairing code", "pair")];
    case "waiting-roster":
      return el("p", { class: "muted" },
        "Your phone joined. Keep this page open while you pair Ledger Flex on your desktop.");
    case "roster":
      return [el("p", { class: "muted" },
        "Ledger identity verified. Compare the roster code on desktop, phone and Ledger. "
        + "Confirm these three signing devices only if all codes match."),
        codeToCompare(setup.code, "Signing roster code", "roster")];
    case "waiting-consent":
      return el("p", { class: "muted" }, setup.role === "desktop"
        ? "Confirm on your phone, then return here and check confirmations."
        : "Your phone has confirmed. Once the desktop and Ledger confirm, check again here.");
    case "verified":
      return el("p", { class: "muted" },
        "Continue on both software devices to verify each network and save the test keys.");
    case "ceremony":
      return [setup.error ? null : el("p", { class: "muted", role: "status" },
        progressNotes.get(setup.progress) || "Getting both networks ready."),
      networkSetupList(setup)];
    case "saved":
      return [el("p", { class: "muted" },
        "The test wallet is saved. You can disconnect the Ledger. Keep Zigs open on your "
        + "desktop and phone to check recovery."),
      networkSetupList(setup)];
    case "recovery-save":
      return el("p", { class: "muted" },
        "This encrypted file restores this device’s Zcash and Solana keys. Keep its passphrase separately.");
    case "recovery-check":
      return el("p", { class: "muted" },
        "Use zigs-test-" + setup.role + ".zigsbackup from this test wallet’s " + setup.role
        + ". A filename alone cannot confirm a match. Enter its passphrase to check the file here.");
    case "recovery-rehearsal":
      return el("p", { class: "muted", role: "status" }, setup.progress === "solana"
        ? "Checking the recovered Solana keys with the other software device."
        : "Your file matched. Keep this open while the other device checks its file.");
    case "recovery-checked":
      return [el("p", { class: "muted", role: "status" },
        "The test setup is complete. Your desktop and phone finished the recovery check for "
        + "both test networks."), networkSetupList(setup)];
    case "recovery-interrupted":
      return el("p", { class: "callout warn", role: "status" },
        "Your file matched this device. The two-device rehearsal could not finish. "
        + "Both devices must verify their recovered keys together on both test networks. "
        + "Keep both files and their separate passphrases. This session has ended.");
    case "live-payment":
      return setup.livePanel ?? null;
    case "live-replacement":
      return setup.liveReplacement ?? null;
    default:
      return null;
  }
}

export function hardwareSetupPreviewBody(protection, protectedBrowser, onFinish) {
  const setup = active;
  if (!setup) return null;
  const [step, title, label, action] = stages[setup.stage];
  const canAct = protectedBrowser && (setup.stage !== "connect" || ledgerHidAvailable());
  const recovery = setup.stage === "recovery-save" || setup.stage === "recovery-check";
  return el("div", { class: "hardware-setup-body", "data-hardware-stage": setup.stage,
    "aria-busy": setup.busy ? "true" : null },
  el("h3", { tabindex: "-1", "data-key": "hardware-step-title", "data-first-focus": "" }, title),
  hardwareSetupProgress(step),
  stageContent(setup), deviceList(setup), setup.stage === "start" ? protection : null,
  setup.error ? el("p", { class: "callout bad", role: "alert" }, setup.error) : null,
  setup.stage === "recovery-checked" ? el("div", { class: "row-actions" },
    el("button", { class: "btn primary", type: "button", "data-key": "hardware-finish-preview",
      onclick: onFinish }, "Finish preview"),
    setup.walletHash && setup.enrollment ? el("button", { class: "btn", type: "button",
      "data-key": "hardware-open-live-payment",
      onclick: () => openLivePayment(setup) }, "Review live payment") : null,
    setup.walletHash && setup.enrollment ? el("button", { class: "btn", type: "button",
      "data-key": "hardware-open-live-replacement",
      onclick: () => openLiveReplacement(setup) }, "Replace wallet") : null) : null,
  recovery ? hardwareRecoveryForm({ verify: setup.stage === "recovery-check",
    busy: setup.busy, disabled: !protectedBrowser,
    submit: (passphrase, file, issue) => run(setup, current => {
      const job = submitRecovery(current, passphrase, file, issue);
      passphrase = "";
      file = null;
      return job;
    })(),
  }) : null,
  label ? el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "button",
    "data-key": "hardware-continue", disabled: !canAct || setup.busy, onclick: run(setup, action) },
  setup.busy ? "Working…" : label)) : null);
}
