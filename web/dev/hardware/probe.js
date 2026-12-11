import {
  advanceLedgerTestCounter, beginLedgerTestPairing, readLedgerAppInfo, readLedgerTestCounter,
  readLedgerTestAttempt, readLedgerTestWallet, runLedgerFixedVectors, runLedgerFrostProbe,
} from "../../hardware/ledger-app.js";
import { connectLedgerHid, ledgerHidAvailable } from "../../hardware/ledger-hid.js";
import { makeTestRoster } from "./test-roster.js";

const get = id => document.getElementById("probe-" + id);
const connect = get("connect");
const disconnect = get("disconnect");
const checks = get("checks");
const status = get("status");
const error = get("error");
const buttons = [
  "vectors", "read", "write", "frost", "pair", "confirm", "cancel", "review-roster", "exchange",
  "save-wallet", "read-wallet", "run-signing", "read-journals", "rehearse",
].map(get);
const pairingCode = get("pairing-code");
const pairingStatus = get("pair-status");
const problems = new Map([
  ["device-not-selected", "Choose the Flex in Chrome’s device picker to connect."],
  ["device-locked", "Unlock the Ledger, open Zigs Test, and reconnect."],
  ["wrong-app", "Open Zigs Test on the Ledger, then reconnect."],
  ["unsupported-app-version", "Install the matching Zigs Test firmware, then reconnect."],
  ["permission-denied", "Allow device access in Chrome, then reconnect."],
  ["device-unavailable", "Close any other app using the Ledger, then reconnect."],
  ["device-rejected", "The test was cancelled on the Ledger."],
  ["pairing-restart", "Start a new pairing check on this device."],
  ["pairing-proof-failed", "The device could not prove control of the test identity."],
  ["disconnected", "The Ledger disconnected. Check the cable and reconnect."],
  ["timeout", "The device stopped responding. Check its screen before reconnecting."],
]);
let transport;
let pairing;
let roster;
let rosterSupported = false;
let exchangeSupported = false;
let hardwareProtocol = 0;
let exchangeTest;
let saveTest;
let uncertainSave;
let verifiedSummary;
let runSavedSigning;
let runSoftwareRecovery;
let working = false;

function sayProblem(code) {
  error.textContent = problems.get(code) ?? "Connect the Ledger again before continuing.";
  error.hidden = false;
}

function clearProblem() {
  error.hidden = true;
  error.textContent = "";
}

function setBusy(busy) {
  working = busy;
  connect.disabled = busy || !ledgerHidAvailable();
  disconnect.disabled = busy;
  for (const button of buttons) button.disabled = busy;
}

function showDisconnected() {
  status.textContent = "No device connected.";
  connect.hidden = false;
  disconnect.hidden = true;
  checks.hidden = true;
  const testNames = ["pallas", "ed25519", "entropy", "solana", "frost-zcash", "frost-solana"];
  for (const result of testNames) get(result).textContent = "Not run";
  get("counter").textContent = "Not read";
  get("wallet-status").hidden = true;
  clearPairing();
}

function configureFirmwareControls(minor) {
  get("frost-section").hidden = minor < 3 || minor >= 8;
  rosterSupported = minor >= 4;
  exchangeSupported = minor >= 5;
  hardwareProtocol = minor;
  get("signing").hidden = minor < 8;
  get("run-signing").hidden = minor < 8 || !runSavedSigning;
  get("read-wallet").hidden = !supportsStorage();
  get("frost").textContent = supportsStorage() ? "Run receiving checks" : "Run multisig check";
  get("frost-title").textContent = supportsStorage() ? "Receiving checks" : "Multisig check";
  const kind = supportsStorage() ? "receiving derivation" : "multisig round";
  get("frost-zcash-kind").textContent = "Zcash " + kind;
  get("frost-solana-kind").textContent = "Solana " + kind;
}

async function start() {
  if (working) return;
  setBusy(true);
  clearProblem();
  status.textContent = "Choose your Ledger.";
  let selection;
  try {
    selection = await connectLedgerHid();
    status.textContent = "Reading the device app.";
    const app = await readLedgerAppInfo(selection);
    if (app.deviceClass !== 1 || app.capabilities !== 0) {
      sayProblem("wrong-app");
      await selection.close();
      showDisconnected();
      return;
    }
    transport = selection;
    selection.disconnected.addEventListener("abort", () => lost(selection), { once: true });
    status.textContent = "Zigs Test " + app.appVersion + " responding over USB.";
    connect.hidden = true;
    disconnect.hidden = false;
    configureFirmwareControls(app.protocolMinor);
    checks.hidden = false;
  } catch (failure) {
    await selection?.close();
    showDisconnected();
    sayProblem(failure.code);
  } finally {
    setBusy(false);
    if (transport) get("vectors").focus();
  }
}

function lost(selection) {
  if (transport !== selection) return;
  const focus = document.activeElement;
  const wasFocused = checks.contains(focus) || focus === disconnect;
  transport = undefined;
  showDisconnected();
  if (selection.disconnected.reason?.code !== "closed") {
    sayProblem(selection.disconnected.reason?.code);
  }
  if (wasFocused) {
    setBusy(false);
    connect.focus();
  }
}

async function run(button, message, action) {
  if (working || !transport) return;
  const selection = transport;
  const readyText = status.textContent;
  setBusy(true);
  clearProblem();
  status.textContent = message;
  try {
    await action(selection);
  } catch (failure) {
    if (transport === selection || failure.code === "pairing-proof-failed") {
      sayProblem(failure.code);
    }
  } finally {
    if (transport === selection) {
      status.textContent = readyText;
      setBusy(false);
      if (!button.hidden) button.focus();
    } else {
      setBusy(false);
      connect.focus();
    }
  }
}

function supportsStorage() {
  return hardwareProtocol >= 7;
}

function clearRoster() {
  if (saveTest) {
    saveTest.abort();
    showSetupPhase(saveTest.snapshot().phase);
  }
  roster?.abort();
  exchangeTest?.abort();
  roster = undefined;
  exchangeTest = undefined;
  saveTest = undefined;
  get("save-wallet").hidden = true;
  get("exchange").hidden = true;
  get("exchange-results").hidden = true;
  get("exchange-zcash").textContent = "Not run";
  get("exchange-solana").textContent = "Not run";
  get("roster-code").hidden = true;
  get("roster-status").hidden = true;
  get("roster-fingerprint").textContent = "";
  get("review-roster").hidden = true;
}

function clearPairing() {
  clearRoster();
  pairing = undefined;
  pairingCode.hidden = true;
  pairingStatus.hidden = true;
  get("code").textContent = "";
  get("pair").hidden = false;
  get("confirm").hidden = true;
  get("cancel").hidden = true;
}

function showCode(output, code) {
  const words = code.split(" ").map(word => {
    const group = document.createElement("span");
    group.textContent = word;
    return group;
  });
  output.replaceChildren(...words.flatMap((word, i) => i ? [" ", word] : [word]));
}

function showPairing(candidate) {
  clearRoster();
  pairing = candidate;
  showCode(get("code"), candidate.code);
  pairingCode.hidden = false;
  pairingStatus.hidden = true;
  get("pair").hidden = true;
  get("confirm").hidden = false;
  get("cancel").hidden = false;
}

function showRoster(draft) {
  roster = draft;
  showCode(get("roster-fingerprint"), draft.code);
  get("roster-code").hidden = false;
  get("review-roster").hidden = false;
}

function showPairingStatus(message) {
  pairingStatus.textContent = message;
  pairingStatus.hidden = false;
}

function showVectorResults(results) {
  get("pallas").textContent = results.pallas ? "Passed" : "Failed";
  get("ed25519").textContent = results.ed25519 ? "Passed" : "Failed";
  get("entropy").textContent = results.entropySource ? "Passed" : "Failed";
  get("solana").textContent = results.solanaAddress ? "Passed" : "Failed";
}

connect.addEventListener("click", start);
disconnect.addEventListener("click", () => transport?.close());
get("vectors").addEventListener("click", event => run(event.currentTarget,
  "Confirm Run test on the Ledger.", async selection => {
    clearPairing();
    showVectorResults(await runLedgerFixedVectors(selection));
  }));
get("frost").addEventListener("click", event => run(event.currentTarget,
  "Confirm the multisig check on the Ledger.", async selection => {
    clearPairing();
    get("frost-zcash").textContent = "Not run";
    get("frost-solana").textContent = "Not run";
    const results = await runLedgerFrostProbe(selection);
    get("frost-zcash").textContent = results.zcash ? "Passed" : "Failed";
    get("frost-solana").textContent = results.solana ? "Passed" : "Failed";
  }));
get("read").addEventListener("click", event => run(event.currentTarget, "Reading the test record.",
  async selection => {
    clearPairing();
    get("counter").textContent = String(await readLedgerTestCounter(selection));
  }));
get("write").addEventListener("click", event => run(event.currentTarget,
  "Confirm Run test on the Ledger to write the record.", async selection => {
    clearPairing();
    get("counter").textContent = String(await advanceLedgerTestCounter(selection));
  }));

get("pair").addEventListener("click", async event => {
  await run(event.currentTarget, "Preparing a test identity.", async selection => {
    clearRoster();
    const candidate = await beginLedgerTestPairing(selection, "42".repeat(10), 3);
    showPairing(candidate);
  });
  if (pairing) get("confirm").focus();
});
get("confirm").addEventListener("click", async event => {
  const candidate = pairing;
  if (!candidate) return;
  await run(event.currentTarget, "Compare the pairing code on the Ledger.", async selection => {
    try {
      const paired = await candidate.confirm();
      clearPairing();
      showPairingStatus("The Ledger proved control of the test identity.");
      if (rosterSupported) {
        const draft = await makeTestRoster(selection, paired);
        if (transport === selection) showRoster(draft);
      }
    } catch (failure) {
      clearPairing();
      throw failure;
    }
  });
  if (transport) get(roster ? "review-roster" : "pair").focus();
});
get("review-roster").addEventListener("click", async event => {
  const draft = roster;
  if (!draft) return;
  await run(event.currentTarget, "Compare the roster code on the Ledger.", async selection => {
    try {
      const enrollment = await draft.confirm();
      if (transport !== selection) {
        draft.abort();
        return;
      }
      roster = undefined;
      clearRoster();
      if (exchangeSupported) {
        exchangeTest = {
          run: progress => draft.exchange(enrollment, progress, hardwareProtocol),
          save: () => draft.save(enrollment),
          reconcile: selection => draft.reconcile(selection),
          snapshot: () => draft.snapshot(),
          abort: () => draft.abort(),
          recover: () => draft.rehearseRecovery(enrollment),
          sign: (selection, summary, progress) => draft.sign(
            selection, enrollment, summary, progress,
          ),
        };
        get("exchange").hidden = false;
        get("exchange-results").hidden = false;
      }
      get("roster-status").textContent = "The Ledger verified all three test roster signatures.";
      get("roster-status").hidden = false;
    } catch (failure) {
      clearRoster();
      throw failure;
    }
  });
  if (transport) get(exchangeTest ? "exchange" : "pair").focus();
});
get("exchange").addEventListener("click", async event => {
  const execute = exchangeTest;
  if (!execute) return;
  await run(event.currentTarget, "Exchanging encrypted test contributions.", async selection => {
    exchangeTest = undefined;
    get("exchange").hidden = true;
    try {
      await execute.run((chain, result) => {
        if (transport === selection) get("exchange-" + chain).textContent = result;
        if (transport === selection && hardwareProtocol >= 6) {
          showSetupPhase(execute.snapshot().phase);
        }
      });
    } catch (failure) {
      showSetupPhase(execute.snapshot().phase);
      throw failure;
    }
    if (supportsStorage() && transport === selection) {
      saveTest = execute;
      get("save-wallet").hidden = false;
    }
  });
  if (transport) get(saveTest ? "save-wallet" : "pair").focus();
});
function showWalletStatus(message) {
  get("wallet-status").textContent = message;
  get("wallet-status").hidden = false;
}

const setupLabels = new Map([
  ["ZEC_DKG_PENDING", "Preparing Zcash test keys."],
  ["ZEC_DKG_VERIFIED", "Zcash verified. Solana still needs to finish."],
  ["SOL_DKG_PENDING", "Zcash verified. Preparing Solana test keys."],
  ["SOL_DKG_VERIFIED", "Both networks verified. Save the disposable keys on the Ledger."],
  ["BOTH_VERIFIED", "The Ledger saved and read back both test signing shares."],
  ["ABORTED", "Test setup stopped. Start a new pairing check to try again."],
  ["RECOVERY_REQUIRED",
    "The save could not be verified. Keep this tab open and read the saved wallet on the Ledger."],
]);

function showSetupPhase(phase) {
  const section = get("setup-status");
  section.textContent = setupLabels.get(phase) ?? "";
  section.hidden = !section.textContent;
}

function activateSavedWallet(save, walletHash) {
  uncertainSave = undefined;
  verifiedSummary = walletHash;
  if (hardwareProtocol >= 8) {
    runSavedSigning = save.sign;
    runSoftwareRecovery = save.recover;
    get("run-signing").hidden = false;
    get("recovery").hidden = false;
  }
  showSetupPhase(save.snapshot().phase);
}

get("save-wallet").addEventListener("click", async event => {
  await run(event.currentTarget, "Confirm Save test data on the Ledger.", async () => {
    const save = saveTest;
    if (!save) return;
    saveTest = undefined;
    get("save-wallet").hidden = true;
    try {
      activateSavedWallet(save, await save.save());
    } catch (failure) {
      const { phase } = save.snapshot();
      if (phase === "RECOVERY_REQUIRED") uncertainSave = save;
      showSetupPhase(phase);
      throw failure;
    }
  });
  if (transport) get(runSavedSigning ? "run-signing" : "read-wallet").focus();
});

get("read-wallet").addEventListener("click", event => run(event.currentTarget,
  "Reading the saved test wallet.", async selection => {
    clearPairing();
    if (uncertainSave) {
      try {
        activateSavedWallet(uncertainSave, await uncertainSave.reconcile(selection));
      } catch {
        showWalletStatus("The Ledger did not confirm the expected test wallet.");
      }
      return;
    }
    const saved = await readLedgerTestWallet(selection);
    if (!saved) showWalletStatus("No test wallet saved.");
    else if (!verifiedSummary) showWalletStatus("The Ledger has a saved test wallet.");
    else if (saved === verifiedSummary) showWalletStatus("The same test wallet is still saved.");
    else showWalletStatus("The saved test wallet differs from the last verified record.");
  }));

async function readSigningJournals(selection) {
  for (const chain of ["zcash", "solana"]) {
    const record = await readLedgerTestAttempt(selection, chain);
    if (verifiedSummary && record.walletHash !== verifiedSummary) {
      throw new Error("The connected Ledger has a different test wallet.");
    }
    const progress = record.status === "fresh" ? "No attempts"
      : "Attempt " + record.generation + " " + record.status;
    get("journal-" + chain).textContent = progress;
  }
}

get("read-journals").addEventListener("click", event => run(event.currentTarget,
  "Reading the saved signing journals.", readSigningJournals));

get("run-signing").addEventListener("click", event => run(event.currentTarget,
  "Verify each signing pair on the Ledger.", async selection => {
    if (!runSavedSigning || hardwareProtocol < 8) return;
    await runSavedSigning(selection, verifiedSummary, (chain, result) => {
      get("sign-" + chain).textContent = result;
    });
    await readSigningJournals(selection);
  }));

get("rehearse").addEventListener("click", async event => {
  if (!runSoftwareRecovery || working) return;
  const button = event.currentTarget;
  const result = get("recovery-status");
  setBusy(true);
  result.textContent = "Restoring the two disposable software seats.";
  try {
    await runSoftwareRecovery();
    result.textContent = "Both restored seats verified test signatures on Zcash and Solana.";
  } catch {
    result.textContent = "The software recovery check could not verify both chains.";
  } finally {
    setBusy(false);
    button.focus();
  }
});

get("cancel").addEventListener("click", () => {
  clearPairing();
  get("pair").focus();
});

if (!ledgerHidAvailable()) {
  connect.disabled = true;
  error.textContent = "Open this local page in desktop Chrome to connect over USB.";
  error.hidden = false;
}
