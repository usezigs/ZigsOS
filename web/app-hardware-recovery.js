import { downloads } from "./app-groups.js";
import { el } from "./app-dom.js";
import { engineOffThread } from "./app-engine.js";
import { exportHardwareSoftwareSeat } from "./app-hardware-seat-store.js";
import { requirePasskeyProtection } from "./app-keystore.js";
import {
  HARDWARE_BACKUP_MAX_BYTES, openHardwareSoftwareSeat,
} from "./hardware/software-seat-backup.js";
import { passIssue, PASS_MIN } from "./util.js";

export async function saveHardwareRecoveryFile(scope, passphrase, signal) {
  if (!downloads) throw new Error("Recovery downloads are unavailable in this browser.");
  const name = "zigs-test-" + (scope.seat === 1 ? "desktop" : "phone") + ".zigsbackup";
  const sealed = await exportHardwareSoftwareSeat(scope, passphrase);
  signal.throwIfAborted();
  try {
    await downloads.save({ filename: name, data: sealed });
    return true;
  } catch (error) {
    if (error?.code === "declined") return false;
    throw new Error("The recovery file could not be saved.");
  }
}

export async function checkHardwareRecoveryFile(scope, file, passphrase) {
  requirePasskeyProtection();
  if (!file || file.size === 0 || file.size > HARDWARE_BACKUP_MAX_BYTES) {
    throw new Error("Choose the encrypted recovery file you just saved from this device.");
  }
  try {
    await openHardwareSoftwareSeat(await file.text(), { ...scope, cipher: engineOffThread },
      passphrase);
  } catch {
    throw new Error("This file did not open for this wallet and device. Check the passphrase and file.");
  }
  requirePasskeyProtection();
}

function password(label, name, disabled, retry) {
  return el("label", { class: "field" }, el("span", {}, label),
    el("input", { name, "data-key": "hardware-recovery-" + name, type: "password",
      required: true, minLength: PASS_MIN, disabled,
      autocomplete: retry ? "current-password" : "new-password" }));
}

function submitRecoveryForm(event, verify, submit) {
  event.preventDefault();
  const inputs = event.currentTarget.elements;
  const passphrase = inputs.namedItem("phrase");
  const file = verify ? inputs.namedItem("backup") : null;
  const again = verify ? null : inputs.namedItem("again");
  const pass = passphrase.value;
  const issue = again && passIssue(pass, again.value);
  const selectedFile = file?.files?.[0];
  passphrase.value = "";
  if (again) again.value = "";
  void submit(pass, selectedFile, issue);
}

export function hardwareRecoveryForm({ verify, busy, disabled, submit }) {
  const locked = busy || disabled;
  return el("form", { class: "hardware-recovery-form",
    onsubmit: event => submitRecoveryForm(event, verify, submit) },
  verify ? el("label", { class: "field" }, el("span", {}, "Saved recovery file"),
    el("input", { name: "backup", "data-key": "hardware-recovery-file",
      accept: ".zigsbackup,application/json", type: "file", required: true, disabled: locked }))
    : null,
  password("Recovery passphrase", "phrase", locked, verify),
  verify ? null : password("Confirm passphrase", "again", locked, false),
  el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "submit",
    disabled: locked }, busy ? "Working…" : verify ? "Check recovery file" : "Save recovery file")));
}
