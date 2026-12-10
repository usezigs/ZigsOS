import {
  advanceLedgerTestCounter, readLedgerAppInfo, readLedgerTestCounter, runLedgerFixedVectors,
} from "../../hardware/ledger-app.js";
import { connectLedgerHid, ledgerHidAvailable } from "../../hardware/ledger-hid.js";

const get = id => document.getElementById("probe-" + id);
const connect = get("connect");
const disconnect = get("disconnect");
const checks = get("checks");
const status = get("status");
const error = get("error");
const buttons = ["vectors", "read", "write"].map(get);
const problems = new Map([
  ["device-not-selected", "Choose the Flex in Chrome’s device picker to connect."],
  ["device-locked", "Unlock the Ledger, open Zigs Test, and reconnect."],
  ["wrong-app", "Open Zigs Test on the Ledger, then reconnect."],
  ["unsupported-app-version", "Install the matching Zigs Test firmware, then reconnect."],
  ["permission-denied", "Allow device access in Chrome, then reconnect."],
  ["device-unavailable", "Close any other app using the Ledger, then reconnect."],
  ["device-rejected", "The test was cancelled on the Ledger."],
  ["disconnected", "The Ledger disconnected. Check the cable and reconnect."],
  ["timeout", "The device stopped responding. Check its screen before reconnecting."],
]);
let transport;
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
  const testNames = ["pallas", "ed25519", "entropy", "solana"];
  for (const result of testNames) get(result).textContent = "Not run";
  get("counter").textContent = "Not read";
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
    if (transport === selection) sayProblem(failure.code);
  } finally {
    if (transport === selection) {
      status.textContent = readyText;
      setBusy(false);
      button.focus();
    } else {
      setBusy(false);
      connect.focus();
    }
  }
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
    showVectorResults(await runLedgerFixedVectors(selection));
  }));
get("read").addEventListener("click", event => run(event.currentTarget, "Reading the test record.",
  async selection => {
    get("counter").textContent = String(await readLedgerTestCounter(selection));
  }));
get("write").addEventListener("click", event => run(event.currentTarget,
  "Confirm Run test on the Ledger to write the record.", async selection => {
    get("counter").textContent = String(await advanceLedgerTestCounter(selection));
  }));

if (!ledgerHidAvailable()) {
  connect.disabled = true;
  error.textContent = "Open this local page in desktop Chrome to connect over USB.";
  error.hidden = false;
}
