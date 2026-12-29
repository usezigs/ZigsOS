// Backup and restore: logic and dialogs.
import { icon, sculptedIcon } from "./app-icons.js";
import {
  backupName, boxPairMatches, heldRefusal, keysOf, lateFields, makePassphrase, passIssue,
  passLength, PASS_DISTINCT, PASS_MIN, restoredSecret, settledFields, shareShape, skey,
  staleRestore, takenKeys, undoPlan,
} from "./util.js";
import { signPairMatches, validId, validRoom } from "./chat.js";
import {
  accountBackupName, backupPayload, KIND as PERSONAL_KIND, salvageBackup,
} from "./personal.js";
import { clearBadBanner, log, showBanner, state, ui } from "./app-state.js";
import { isObj, J, S } from "./app-kit.js";
import { engineOffThread, Z } from "./app-engine.js";
import { curNet, validNet } from "./app-chain.js";
import { acknowledgeUnprotectedSetup, canSkipPasskeyProtection, gkeys, lockedElsewhere, lockedVault, mySeatSecrets, persist,
  putKey, putSec, sec, secrets, setupProtectionReady } from "./app-keystore.js";
import { fitState } from "./app-seats.js";
import { isChatId } from "./app-links.js";
import { downloads, openGroup } from "./app-groups.js";
import { act, announce, copyBtn, dialogForm, el, noteFor, setNote } from "./app-dom.js";
import { groupVersion, seatCheck } from "./app-dkg.js";
import { netConfirmed } from "./app-filter.js";
import {
  changePersonal, personal, personalDamaged, personalEnv, restoreAccount,
} from "./app-account.js";
import { focusAfter, once, react, render } from "./app-loop.js";
import { solBackupPayload, solReady, solRestore } from "./app-sol.js";
import { DEVICE_BACKUP_KIND, SOL_BACKUP_KIND, deviceBackup, readDeviceBackup, solBackupPart, validSolBackup } from "./device-backup.js";
import { heldApprovals } from "./app-payments.js";
import { MAX_CHECK_BYTES, checkBackupPayload, checkSavedBackup, openSavedBackup } from "./backup-check.js";
import { markBackupChecked, reportBackupSaved } from "./app-guided-setup.js";
import { restoreBusinessAccess } from "./app-business-backup.js";
import { BUSINESS_ACCESS_BACKUP_KIND } from "./business-store.js";
import { errorFeedback } from "./error-feedback.js";
import { validShape } from "./signed.js";
import { checkFilePairing, exportFilePairing, fileRecoveryPaused, knownFileWallet,
  progress as pairingProgress, restoreFilePairing } from "./file-setup-store.js";

// Decrypted data belongs to the active review only. Render only its summary.
const restoreReviews = new WeakMap();
import { contextualLesson } from "./app-context-education.js";
const backupLessonFlows = new WeakMap();
let backupLessonSequence = 0;

// A backup file is the key share, sealed with a passphrase (PROTOCOL.md section 9). The engine
// does the Argon2id and the cipher. The passphrase lives only in the dialog's input and in the
// worker call, never in `ui`.
const BACKUP_KIND = "zigs-key-share";   // what the sealed text holds, also in a plain file
// The key share files changed on 16 October 2026 (PROTOCOL.md section 9). Only the restore of an
// older file says it: a new person has no older file.
const NOT_A_BACKUP = "This file is not a Zigs backup, or an older version of Zigs made it. "
  + "The backup format changed on 16 October 2026, and older files no longer open. "
  + "Make a new backup in a browser that still holds the key share.";
const NOT_ENCRYPTED = "This backup file is not encrypted. Make a new encrypted backup now.";
const MAX_BACKUP_BYTES = MAX_CHECK_BYTES;
const ACCOUNT_PASS_NOTE = "This passphrase opens the backup of your personal account. Zigs cannot "
  + "recover it. Write it down and keep it apart from the file.";
const ACCOUNT_FILE_NOTE = "The file holds the seed of the account and your contacts. Anyone who "
  + "has the file and the passphrase can spend the account and read the contacts. It holds no "
  + "messages.";
const PASS_NOTE = "Recovery needs both the file and its passphrase. Keep them in separate places. Zigs cannot recover the passphrase.";

// Nonces stay out: a restored copy must never sign with a nonce this browser may also use. The
// marks of the payments (ZEC-13) stay out too: a restore does not take them back. So does the
// Solana choice of seat 1 (solAuto): a restored seat 1 adds Solana with its button.
export function backupText(i) {
  const {
    nonces: _nonces, backupSaved: _saved, backedUp: _oldFlag, sol: _sol, marks: _marks,
    solAuto: _auto, combinedRestorePending: _pending, ...s
  } = sec(state.gid, i);
  s.uid = s.uid || state.seats[i].uid;
  return S({
    kind: BACKUP_KIND, group: state.gid, groupName: state.g.name, seat: i,
    threshold: state.g.t, of: state.g.n, key: gkeys[state.gid], wallet: state.wallet, secret: s,
  });
}

export function openBackup(i) {
  if (!downloads) { showBanner("bad", "Downloads are not available in this view."); return; }
  ui.backup = { seat: i, gid: state.gid, made: false, busy: false };
  render();
}

export function closeBackup() {
  if ((ui.backup || ui.restore || {}).busy) return;
  discardRestore();
  ui.backup = null;
  render();
}

export function discardRestore() {
  if (ui.restore) restoreReviews.delete(ui.restore);
  ui.restore = null;
}

// Seals `plain`, opens the file again in memory to prove it holds the same text, and only then
// offers the download. Returns false when the person declined to save.
export async function sealAndSave(pass, plain, filename) {
  const sealed = await engineOffThread("backupSeal", pass, plain);
  if (new globalThis.TextEncoder().encode(sealed).length > MAX_BACKUP_BYTES) {
    throw new Error("This backup is too large to reopen with this version of Zigs. No file was saved.");
  }
  if (await engineOffThread("backupOpen", pass, sealed) !== plain) {
    throw new Error("The backup did not open to the same data, so it was not saved. Try again.");
  }
  try {
    await downloads.save({ filename, data: sealed });
  } catch (e) {
    if (e && e.code === "declined") return false;
    throw new Error("Backup not saved: " + (e.message || e.code));
  }
  return true;
}

export async function saveBackup(i, pass, { zcashOnly = false, onSaved } = {}) {
  // The wallet that is open can change while the engine works (the Back button).
  const gid = state.gid, wallet = state.g.name;
  const plain = await deviceBackupText(i, { zcashOnly }), payload = J(plain);
  if (state.gid !== gid) throw new Error("The selected wallet changed. Open its recovery options again.");
  if (!(await sealAndSave(pass, plain, backupName(wallet, i)))) return false;
  await putSec(gid, i, { backupSaved: true });
  if (payload.solana) {
    const { putSol } = await import("./sol/secrets.js");
    const { solHost } = await import("./app-sol.js");
    await putSol(solHost(), gid, i, { backupSaved: true });
  }
  onSaved?.({ zcash: payload.zcash.wallet?.network, solana: payload.solana?.cluster });
  return true;
}

export async function deviceBackupText(i, { zcashOnly = false } = {}) {
  const gid = state.gid, zcash = J(backupText(i)), s = sec(gid, i)?.sol;
  const solana = !zcashOnly && s?.keyPackage && s.solSeed && s.groupKey ? await solBackupPayload(i) : undefined;
  const active = () => state.gid === gid && !lockedVault && !lockedElsewhere();
  if (!active()) throw new Error("The selected wallet changed or locked. Open its recovery options again.");
  const pairing = knownFileWallet(gid) ? await exportFilePairing(gid, i, {
    key: gkeys[gid], secret: seat => sec(gid, seat), active, solana: !!solana,
  }) : undefined;
  if (pairing) await checkFilePairing(pairing, zcash, solana, Z);
  if (!active()) throw new Error("The selected wallet changed or locked. Open its recovery options again.");
  // A controller load may have refreshed storage. Refuse a snapshot of a different local share.
  checkBackupPayload(zcash, J(backupText(i)));
  return S(deviceBackup(zcash, solana, pairing));
}

// The backup of the personal account: the seed, the network, the birthday and the contacts. An
// account that does not read gives what can be read of it.
export async function saveAccountBackup(pass) {
  const payload = personal ? backupPayload(personal)
    : salvageBackup(personalDamaged, personalEnv());
  if (!payload) {
    throw new Error("This page cannot read the seed of the saved account, so it cannot make a "
      + "backup.");
  }
  if (!(await sealAndSave(pass, S(payload), accountBackupName(payload.network)))) return false;
  if (personal) await changePersonal((p) => { p.backedUp = true; p.everBackedUp = true; });
  return true;
}

export function openAccountBackup() {
  if (!downloads) { showBanner("bad", "Downloads are not available in this view."); return; }
  ui.backup = { personal: true, made: false, busy: false };
  render();
}

// The words of the backup dialog and the call that saves, for a seat and for the account.
const seatBackup = (i, zcashOnly = false) => ({
  title: "Back up device " + i, pass: PASS_NOTE,
  save: (pass, onSaved) => saveBackup(i, pass, { zcashOnly, onSaved }),
  file: !zcashOnly && hasSolBackup(i)
    ? "Includes Zcash and Solana for this device in one encrypted file with one passphrase. Anyone with both can sign as this device on both chains and spend its Solana fee balance."
    : zcashOnly ? "Includes Zcash for this device. Solana is excluded from this file. Save a combined file to back up both chains. Anyone with the file and passphrase can sign as this device on Zcash."
      : "Includes Zcash for this device. Solana is not included yet; save a new file after its setup or recovery finishes. Anyone with the file and passphrase can sign as this device on Zcash.",
});
const hasSolBackup = (i, gid = state.gid) => {
  const s = sec(gid, i)?.sol;
  return !!(s?.keyPackage && s.solSeed && s.groupKey);
};
const ACCOUNT_BACKUP = {
  title: "Back up the personal account", pass: ACCOUNT_PASS_NOTE, file: ACCOUNT_FILE_NOTE,
  save: (pass) => saveAccountBackup(pass),
};

const BACKUP_SCOPE = "backup-wallet-scope";
const zcashBackupNetwork = () => validNet(state.g?.network) ? "Zcash " + curNet().label : "Zcash";
function solanaBackupNetwork(cluster) {
  if (cluster === "devnet") return "Solana Devnet";
  return ["mainnet", "mainnet-plain", "mainnet-private"].includes(cluster) ? "Solana Mainnet" : "Solana";
}
const zcashFileNetwork = network => recoveryNetwork(network) ? "Zcash " + recoveryNetwork(network) : "Zcash";
function recoveryDeviceLabel(seat) {
  const name = state.seats[seat]?.name;
  return "Device " + seat + (name ? " · " + name : "");
}
function walletBackupScope(gid, network) {
  if (!gid || state.gid !== gid || state.g?.id !== gid) return null;
  return el("p", { id: BACKUP_SCOPE, class: "small muted" }, state.g.name || "Selected wallet", " · ", network);
}

// The note under the passphrase fields. It is red when the second field is as long as a good first
// one and still differs: that field is wrong. Before that, the note says what is still needed.
export function passNote(pass, again) {
  const issue = passIssue(pass, again);
  if (!issue) return ["The passphrases match.", "hint ok"];
  const wrong = passLength(again) >= passLength(pass) && passIssue(pass, pass) === "";
  return [issue, wrong ? "hint bad" : "hint "];
}

function passphraseField(id, input, dialog) {
  const label = () => dialog.showPass ? "Hide passphrase" : "Show passphrase";
  return el("div", { class: "field recovery-passphrase-field" },
    el("label", { for: id }, "Passphrase"),
    el("button", { class: "btn ghost sm", type: "button", "data-key": id + "-visibility",
      "aria-controls": id, disabled: dialog.busy, onclick: ev => {
        dialog.showPass = !dialog.showPass;
        input.type = dialog.showPass ? "text" : "password";
        const content = ev.currentTarget.querySelector(".openglass-native") || ev.currentTarget;
        content.textContent = label();
      } }, label()), input);
}

function backupProgress(active) {
  const stages = ["Create", "Save", "Verify"];
  const index = stages.indexOf(active);
  return el("ol", { class: "backup-progress", "aria-label": "Recovery file progress" },
    stages.map((stage, i) => el("li", { class: i <= index ? "reached" : "",
      "aria-current": i === index ? "step" : null }, stage)));
}

function backupReceipt(b, receipt, verified = false) {
  const waitingForSolana = receipt.includesSolana && !solReady();
  const canCheck = !verified && state.gid === b.gid && localSeatReady(b.seat) && !waitingForSolana;
  const titleId = verified ? "backup-verified-title" : "backup-saved-title";
  return dialogForm({ class: "dialog recovery-sheet", role: "dialog", "aria-modal": "true",
    "aria-labelledby": titleId },
  el("div", { class: "card-head" },
    el("h2", { id: titleId, tabindex: "-1", "data-key": titleId, "data-first-focus": "" },
      verified ? "Recovery file verified" : "Recovery file saved"),
    el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: closeBackup }, icon("close"))),
  backupProgress(verified ? "Verify" : "Save"),
  el("dl", { class: "kv recovery-receipt" },
    el("dt", {}, "Wallet"), el("dd", {}, receipt.wallet),
    el("dt", {}, "Restores access for"), el("dd", {}, receipt.device),
    el("dt", {}, "Networks"), el("dd", {}, receipt.networks),
    verified ? el("dt", {}, "Checked in this browser") : null,
    verified ? el("dd", {}, receipt.date) : null),
  el("p", { class: "small muted", role: "status" }, verified
    ? "The saved file opened and matched this device’s wallet access. Keep the file and its passphrase in separate places."
    : canCheck ? "This file is saved and still unchecked. Reopen the saved copy with its passphrase to make sure it matches this device."
      : waitingForSolana ? "This file is saved and still unchecked. Verify it in Recovery after this device finishes its Solana address checks."
        : "This file is saved and still unchecked. Return to this wallet on the device that saved it to verify the file."),
  el("div", { class: "dialog-actions" },
    el("button", { class: canCheck ? "btn" : "btn primary", type: "button",
      "data-key": verified ? "backup-verified-done" : "backup-save-done", onclick: closeBackup },
      verified ? "Done" : "Done for now"),
    canCheck ? el("button", { class: "btn primary", type: "button",
      onclick: () => openBackupCheck(b.seat, "device", { showReceipt: true }) }, "Verify saved file") : null));
}

export function backupDialog() {
  if (ui.backup.check) return backupCheckDialog();
  const b = ui.backup, words = b.words ?? (b.personal ? ACCOUNT_BACKUP : seatBackup(b.seat, b.zcashOnly));
  if (b.saved) return backupReceipt(b, b.saved);
  const deviceBackupFlow = !b.personal && !b.words;
  const localShare = deviceBackupFlow && b.gid && b.gid === state.gid ? sec(b.gid, b.seat) : null;
  const teachRecovery = localShare?.keyPackage && !lockedVault && !b.busy && !!Z;
  if (teachRecovery && !backupLessonFlows.has(b)) backupLessonFlows.set(b, ++backupLessonSequence);
  const scope = words.scope ? walletBackupScope(words.scope.gid, solanaBackupNetwork(words.scope.cluster))
    : b.personal ? null : walletBackupScope(b.gid ?? state.gid, zcashBackupNetwork()
      + (!b.zcashOnly && hasSolBackup(b.seat, b.gid ?? state.gid)
        ? " · " + solanaBackupNetwork(sec(b.gid ?? state.gid, b.seat).sol.cluster) : ""));
  const pass = el("input", {
    class: "input mono", id: "bk-pass", type: b.showPass ? "text" : "password", autocomplete: "off",
    spellcheck: "false", autocapitalize: "off", disabled: b.busy, "aria-describedby": "bk-rules bk-hint",
  });
  const again = el("input", {
    class: "input mono", id: "bk-again", type: "password", autocomplete: "off",
    spellcheck: "false", autocapitalize: "off", disabled: b.busy, "aria-describedby": "bk-hint",
  });
  const hint = el("span", { class: "hint", id: "bk-hint" });
  const go = el("button", { class: "btn primary", type: "submit" },
    b.busy ? "Encrypting…" : "Encrypt and save file");
  noteFor(hint, again);
  const update = () => {
    const [text, cls] = passNote(pass.value, again.value);
    setNote(hint, pass.value || again.value ? text : "", cls);
    go.disabled = !!passIssue(pass.value, again.value) || b.busy || !Z;
  };
  // The new values are set on the inputs, because a redraw keeps what the inputs hold.
  const make = () => {
    pass.value = makePassphrase(crypto.getRandomValues(new Uint8Array(30)));
    again.value = "";
    b.made = true;
    b.showPass = true;
    render();
  };
  const submit = act(async () => {
    const p = pass.value;
    if (passIssue(p, again.value)) return;
    const gid = state.gid, seats = mySeatSecrets(gid).map(([i]) => i);
    if (b.gid && b.gid !== gid) throw new Error("The selected wallet changed. Open its recovery options again.");
    const wallet = state.g?.name, device = deviceBackupFlow ? recoveryDeviceLabel(b.seat) : null;
    b.busy = true; b.showPass = false; render();
    try {
      let coverage;
      if (!(await words.save(p, (saved) => { coverage = saved; }))) return;
      if (!b.personal) for (const i of seats) reportBackupSaved(gid, i);
      if (ui.backup === b && deviceBackupFlow && coverage && state.gid === gid) {
        b.saved = { wallet, device, includesSolana: !!coverage.solana, networks: [zcashFileNetwork(coverage.zcash),
          coverage.solana && solanaBackupNetwork(coverage.solana)].filter(Boolean).join(" · ") };
      } else {
        if (ui.backup === b) ui.backup = null;
        showBanner("ok", "Backup saved. Keep the passphrase apart from the file.");
      }
    } finally { b.busy = false; }
  });
  const form = dialogForm({
    class: "dialog recovery-sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "backup-title",
    "aria-describedby": scope ? BACKUP_SCOPE : null,
    oninput: update, onsubmit: submit,
  },
  el("div", { class: "card-head" },
    el("div", { class: "recovery-dialog-heading" }, sculptedIcon("lock"),
      el("h2", { id: "backup-title", tabindex: "-1", "data-key": "backup-title", "data-first-focus": "" }, words.title)),
    el("button", {
      class: "icon-btn", type: "button", "aria-label": "Close", onclick: closeBackup,
    }, icon("close"))),
  deviceBackupFlow ? backupProgress(b.busy ? "Save" : "Create") : null,
  scope,
  deviceBackupFlow ? el("p", { class: "small muted" }, recoveryDeviceLabel(b.seat)) : null,
  !b.personal && !b.words && hasSolBackup(b.seat) ? el("label", { class: "field" },
    el("span", {}, el("input", { type: "checkbox", checked: !b.zcashOnly, disabled: b.busy,
      onchange: (ev) => { b.zcashOnly = !ev.target.checked; render(); } }), " Include Solana in this file"),
    !solReady() ? el("span", { class: "hint" }, "Solana’s address checks are pending. You can save Zcash alone now and verify a combined file when those checks finish.") : null) : null,
  el("p", { class: "small" }, words.pass),
  deviceBackupFlow ? el("p", { class: "small muted" },
    "Recovery restores the original signing device. The wallet’s approval rule still applies.") : null,
  teachRecovery ? contextualLesson("recovery", {
    placement: "device-backup",
    scope: [backupLessonFlows.get(b), b.seat, zcashBackupNetwork(),
      !b.zcashOnly && hasSolBackup(b.seat) ? localShare.sol.cluster : "zcash-only"].join(":"),
    label: "See what this file restores",
  }) : null,
  el("p", { class: "small muted", id: "bk-rules" },
    "Use at least " + PASS_MIN + " characters, including " + PASS_DISTINCT + " different characters."),
  passphraseField("bk-pass", pass, b),
  el("div", { class: "row-actions" },
    el("button", { class: "btn sm", type: "button", disabled: b.busy, onclick: make },
      "Make a passphrase for me"),
    b.made && !b.busy ? copyBtn(() => pass.value, "Copy passphrase") : null),
  b.made && !b.busy ? el("p", { class: "small" }, "Copy keeps the passphrase on the clipboard until you copy "
    + "something else. Write it down, then clear the clipboard.") : null,
  el("label", { class: "field" }, el("span", {}, "Confirm passphrase"), again, hint),
  el("div", { class: "callout" }, words.file),
  !b.personal && !b.words && knownFileWallet(state.gid) && !fileRecoveryPaused(state.gid)
    ? el("p", { class: "small muted" }, "For recovery after clearing browser storage, exchange the latest setup files on both devices before saving. Then use Check saved file to verify that the pairing history was included.") : null,
  el("div", { class: "dialog-actions" },
    el("button", {
      class: "btn", type: "button", disabled: b.busy, onclick: closeBackup,
    }, "Cancel"),
    go));
  update();
  return form;
}

// Verification is deliberately separate from restore: reopening a saved file cannot overwrite
// a share, consume a nonce, replace a room key, or select another wallet.
export function backupCheckExpected(gid, seat, chain) {
  if (gid !== state.gid || !localSeatReady(seat)) {
    throw new Error("Open this wallet on the device that saved the file and finish its address check first.");
  }
  if (chain === "zec") return J(backupText(seat));
  if (chain === "device") return deviceBackup(backupCheckExpected(gid, seat, "zec"),
    hasSolBackup(seat, gid) && solReady() ? backupCheckExpected(gid, seat, "sol") : undefined);
  const s = sec(gid, seat)?.sol;
  if (chain !== "sol" || !solReady() || !s?.keyPackage
      || !s.solSeed || !s.groupKey || s.aborted) {
    throw new Error("Wait for this device’s Solana address checks before checking its Solana recovery file.");
  }
  return structuredClone(solBackupPart(s, gid, seat));
}
const localSeatReady = (seat) => mySeatSecrets(state.gid).some(([i]) => i === seat)
  && seatCheck(seat) === true;

export function openBackupCheck(seat, chain = "zec", { showReceipt = false } = {}) {
  try {
    const expected = backupCheckExpected(state.gid, seat, chain);
    ui.backup = { check: true, gid: state.gid, seat, chain, busy: false, file: null, error: "", showReceipt,
      cluster: chain === "sol" ? expected.cluster : null };
    render();
  } catch (e) { showBanner("bad", e.message); }
}

function backupCheckDialog() {
  const b = ui.backup;
  if (b.verified) return backupReceipt(b, b.verified, true);
  const scope = walletBackupScope(b.gid, b.chain === "sol" ? solanaBackupNetwork(b.cluster)
    : zcashBackupNetwork() + (b.chain === "device" && sec(b.gid, b.seat)?.sol?.keyPackage
      ? " · " + solanaBackupNetwork(sec(b.gid, b.seat).sol.cluster) : ""));
  const pass = el("input", { class: "input mono", id: "bc-pass", type: b.showPass ? "text" : "password",
    autocomplete: "off", autocapitalize: "off", spellcheck: "false", disabled: b.busy,
    "data-key": "bc-pass", "aria-describedby": b.error ? "bc-help bc-error" : "bc-help" });
  const file = el("input", { class: "input", id: "bc-file", type: "file",
    accept: ".zigsbackup,.json,application/json", disabled: b.busy, hidden: true,
    onchange: (ev) => {
      b.file = ev.target.files[0] ?? null; b.error = "";
      announce(b.file ? "Recovery file selected: " + b.file.name : "No recovery file selected.");
      focusAfter("bc-choose-file", false); render();
    } });
  const picker = el("div", { class: "field recovery-file-picker" },
    el("span", {}, "Saved recovery file"), file,
    el("button", { class: "btn", type: "button", disabled: b.busy,
      "data-key": "bc-choose-file", "data-first-focus": "",
      "aria-describedby": b.error ? "bc-file-name bc-error" : "bc-file-name",
      onclick: () => file.click() }, b.file ? "Choose another file" : "Choose recovery file"),
    el("p", { id: "bc-file-name", class: "small muted recovery-file-name" },
      b.file ? b.file.name || "Selected recovery file" : "No file selected"));
  const submit = async (ev) => {
    ev.preventDefault();
    if (b.busy || ui.backup !== b) return;
    b.busy = true; b.error = "";
    const p = pass.value, chosen = b.file;
    b.showPass = false;
    pass.value = ""; render();
    try {
      const expected = backupCheckExpected(b.gid, b.seat, b.chain);
      const pairedWallet = knownFileWallet(b.gid);
      let chains = [b.chain], pairingChecked = false;
      if (b.chain === "device") {
        const payload = await openSavedBackup(chosen, p, (phrase, text) => engineOffThread("backupOpen", phrase, text));
        if (payload?.kind === DEVICE_BACKUP_KIND) {
          if (payload.solana && !expected.solana) backupCheckExpected(b.gid, b.seat, "sol");
          checkBackupPayload(payload, payload.solana ? expected : deviceBackup(expected.zcash));
          if (payload.pairing) {
            await checkFilePairing(payload.pairing, payload.zcash, payload.solana, Z);
            pairingChecked = true;
          }
          chains = payload.solana ? ["zec", "sol"] : ["zec"];
        } else {
          chains = payload?.kind === SOL_BACKUP_KIND ? ["sol"] : ["zec"];
          if (chains[0] === "sol" && !expected.solana) backupCheckExpected(b.gid, b.seat, "sol");
          checkBackupPayload(payload, chains[0] === "sol" ? expected.solana : expected.zcash);
        }
      } else await checkSavedBackup(chosen, p, expected, (phrase, text) => engineOffThread("backupOpen", phrase, text));
      // A changed or closed wallet during decryption cannot acknowledge another local share.
      checkBackupPayload(expected, backupCheckExpected(b.gid, b.seat, b.chain));
      if (!pairedWallet || pairingChecked) {
        for (const chain of chains) await markBackupChecked(b.gid, b.seat, chain);
      }
      if (pairedWallet) {
        if (ui.backup === b) ui.backup = null;
        showBanner(pairingChecked ? "ok" : "info", pairingChecked
          ? "Recovery file checked. It includes the original signed pairing history."
          : "The key share matches. For recovery after a browser wipe, exchange the latest setup files on both devices and save a new recovery file.");
      } else if (ui.backup === b && b.showReceipt && state.gid === b.gid) {
        b.verified = { wallet: state.g.name, device: recoveryDeviceLabel(b.seat),
          networks: chains.map(chain => chain === "sol"
            ? solanaBackupNetwork((expected.solana ?? expected).cluster)
            : zcashFileNetwork((expected.zcash ?? expected).wallet?.network)).join(" · "),
          date: new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date()) };
        b.file = null;
      } else {
        if (ui.backup === b) ui.backup = null;
        showBanner("ok", chains.map(chain => chain === "sol" ? "SOL" : "ZEC").join(" and ")
          + " recovery file reopened and checked on this device. No key shares were changed.");
      }
    } catch (e) {
      if (ui.backup === b) {
        b.error = e?.message || "The recovery file could not be checked.";
        const target = e?.checkInput === "file" ? "bc-choose-file" : e?.checkInput === "passphrase" ? "bc-pass" : "bc-error";
        focusAfter(target, true, { revealField: true });
      }
    }
    finally { b.busy = false; render(); }
  };
  return dialogForm({ class: "dialog recovery-sheet", role: "dialog", "aria-modal": "true",
    "aria-labelledby": "backup-title", "aria-describedby": scope ? BACKUP_SCOPE + " bc-help" : "bc-help", onsubmit: submit },
  el("div", { class: "card-head" }, el("h2", { id: "backup-title" },
    b.chain === "device" ? "Check device recovery file" : "Check saved " + (b.chain === "sol" ? "SOL" : "ZEC") + " file"),
  el("button", { class: "icon-btn", type: "button", "aria-label": "Close", disabled: b.busy,
    onclick: closeBackup }, icon("close"))),
  b.showReceipt ? backupProgress("Verify") : null,
  scope,
  el("p", { class: "small", id: "bc-help" }, "Choose the encrypted file you saved for device "
    + b.seat + " of this wallet, then enter its separate passphrase. This check opens it without restoring or changing any key shares. File contents, filenames and passphrases are never sent to the other devices."),
  picker,
  passphraseField("bc-pass", pass, b),
  b.error ? el("p", { class: "callout bad", role: "alert", id: "bc-error", "data-key": "bc-error", tabindex: "-1" }, b.error) : null,
  el("div", { class: "dialog-actions" },
    el("button", { class: "btn", type: "button", disabled: b.busy, onclick: closeBackup }, "Cancel"),
    el("button", { class: "btn primary", type: "submit", disabled: b.busy || !Z },
      b.busy ? "Checking file…" : "Check saved file")));
}

export function restoreDialog() {
  const r = ui.restore;
  const review = restoreReviews.get(r);
  const businessWarning = (!review || review.payload.kind === BUSINESS_ACCESS_BACKUP_KIND)
    && canSkipPasskeyProtection();
  const pass = el("input", {
    class: "input mono", id: "rs-pass", type: r.showPass ? "text" : "password", autocomplete: "off",
    spellcheck: "false", autocapitalize: "off", disabled: r.busy, "data-key": "rs-pass",
    "aria-describedby": ["restore-file-help", businessWarning && "restore-business-warning",
      r.error && "restore-error"].filter(Boolean).join(" "),
  });
  const submit = async (ev) => {
    ev.preventDefault();
    if (review || restoreReviews.has(r) || r.busy || ui.restore !== r || lockedVault) return;
    const phrase = pass.value;
    let opened = false;
    try {
      if (!phrase) throw new Error("Enter the passphrase of this backup.");
      r.busy = true;
      r.error = "";
      r.showPass = false;
      pass.value = "";
      render();
      const plain = await engineOffThread("backupOpen", phrase, r.text);
      if (ui.restore !== r || lockedVault) return;
      opened = true;
      const payload = parseBackup(plain);
      restoreReviews.set(r, { payload, summary: recoverySummary(payload) });
      focusAfter("restore-title", true);
    } catch (e) {
      const { message, detail } = errorFeedback(e);
      if (detail) log(detail);
      if (ui.restore === r) {
        r.error = message;
        focusAfter(opened ? "restore-change-file" : "rs-pass", true, { revealField: true });
      }
    } finally {
      r.busy = false;
      render();
      react();
    }
  };
  const confirm = async () => {
    if (!review || r.busy || ui.restore !== r || restoreReviews.get(r) !== review || lockedVault) return;
    r.busy = true;
    r.error = "";
    render();
    try {
      if (review.payload.kind === BUSINESS_ACCESS_BACKUP_KIND && !setupProtectionReady()) {
        acknowledgeUnprotectedSetup();
      }
      await applyBackup(review.payload, true);
      if (ui.restore === r) discardRestore();
      clearBadBanner();
    } catch (e) {
      const { message, detail } = errorFeedback(e);
      if (detail) log(detail);
      if (ui.restore === r) {
        r.error = message;
        focusAfter("restore-error", true);
      }
    } finally {
      r.busy = false;
      render();
      react();
    }
  };
  const file = el("input", { type: "file", hidden: true, accept: ".zigsbackup,.json,application/json",
    onchange: ev => {
      const selected = ev.target.files?.[0];
      ev.target.value = "";
      if (selected && ui.restore === r && !r.busy) void chooseRecoveryFile(selected, r);
    },
  });
  return dialogForm({
    class: "dialog recovery-sheet restore-flow", role: "dialog", "aria-modal": "true", "aria-labelledby": "restore-title",
    "data-restore-stage": review ? "review" : "unlock",
    onsubmit: submit,
  },
  el("div", { class: "card-head" },
    el("div", { class: "recovery-dialog-heading" }, sculptedIcon("restore"),
      el("h2", { id: "restore-title", tabindex: "-1", "data-key": "restore-title", "data-first-focus": "" },
        review ? "Review recovery file" : "Restore a backup")),
    el("button", {
      class: "icon-btn", type: "button", "aria-label": "Close", disabled: r.busy, onclick: closeBackup,
    }, icon("close"))),
  el("div", { class: "restore-selected-file" },
    el("p", { class: "small recovery-file-name" }, "Selected file: " + r.name),
    file, el("button", { class: "btn ghost sm", type: "button", disabled: r.busy,
      "data-key": "restore-change-file", onclick: () => file.click() }, "Choose another file")),
  review ? restoreReviewBody(review.summary) : [
    el("p", { class: "small ux-flow-summary", id: "restore-file-help" },
      "Enter the recovery file’s passphrase to review which wallet and device it covers before restoring access."),
    passphraseField("rs-pass", pass, r),
  ],
  businessWarning ? el("p", { class: "small muted", id: "restore-business-warning" },
    "If this file restores Business access, continuing saves that access on this browser without passkey protection.") : null,
  r.error ? el("p", { class: "callout bad", id: "restore-error", "data-key": "restore-error",
    role: "alert", tabindex: "-1" }, r.error) : null,
  el("div", { class: "dialog-actions" },
    el("button", {
      class: "btn", type: "button", disabled: r.busy, onclick: closeBackup,
    }, "Cancel"),
    review ? el("button", { class: "btn primary", type: "button", disabled: r.busy || !Z,
      "aria-describedby": businessWarning ? "restore-business-warning" : null, onclick: confirm },
      r.busy ? "Restoring…" : "Restore access")
      : el("button", { class: "btn primary", type: "submit", disabled: r.busy || !Z },
        r.busy ? "Opening backup…" : "Review file")));
}

function parseBackup(text) {
  try { return J(text); } catch { throw new Error(NOT_A_BACKUP); }
}

function recoveryNetwork(network) {
  return network === "mainnet" ? "Mainnet" : network === "testnet" ? "Testnet" : null;
}

function recoverySummary(b) {
  const combined = b?.kind === DEVICE_BACKUP_KIND ? readDeviceBackup(b) : null;
  const zcash = combined?.zcash || (b?.kind === BACKUP_KIND ? b : null);
  const solana = combined?.solana || (b?.kind === SOL_BACKUP_KIND ? b : null);
  if (zcash) checkShape(zcash);
  if (solana && !validSolBackup(solana)) throw new Error("This file is not a supported Zigs Solana backup.");
  if (zcash || solana) {
    const source = zcash || solana;
    const walletName = typeof source.groupName === "string" ? source.groupName.trim().slice(0, 80) : "";
    const network = recoveryNetwork(zcash?.wallet?.network);
    const chains = [zcash && (network ? "Zcash " + network : "Zcash"), solana && solanaBackupNetwork(solana.cluster)]
      .filter(Boolean).join(" and ");
    const { threshold, of } = zcash || {};
    const rule = validShape(of, threshold) ? threshold + " of " + of + (threshold === 1 ? " approval" : " approvals") : null;
    const paired = !!combined?.pairing;
    const missingPairing = !!globalThis.zigsFileSetup && !paired && !knownFileWallet(source.group);
    return {
      rows: [["Wallet name in file", walletName || "Name not saved"], ["Signing access", "Device " + source.seat],
        ["Wallet reference in file", source.group.slice(-10).toUpperCase()], ["Included networks", chains],
        ...(rule ? [["Approval rule in file", rule]] : [])],
      explanation: paired ? "Zigs checks the original signed pairing history and restores this device in offline view. Spending stays paused."
        : "This file restores one existing device’s signing access. Zigs checks it against the original wallet, and the wallet’s current approval rule still applies.",
      next: missingPairing ? MISSING_FILE_PAIRING
        : combined?.solana ? "Zcash is checked first. If Solana needs another attempt, you can reopen this file." : null,
      differentWallet: !!state.gid && state.gid !== source.group,
    };
  }
  if (b?.kind === PERSONAL_KIND) {
    return { rows: [["Access to restore", "Messaging account"],
      ["Network", recoveryNetwork(b.network) || "Network not recognized"]],
    explanation: "This restores the messaging account saved in this file. Wallet signing devices are managed separately." };
  }
  if (b?.kind === BUSINESS_ACCESS_BACKUP_KIND) {
    return { rows: [["Access to restore", "Business access"]],
      explanation: "This restores the saved Business identity in this browser." };
  }
  throw new Error(NOT_A_BACKUP);
}

function restoreReviewBody(summary) {
  return el("section", { class: "restore-review", "aria-label": "Recovery file details" },
    el("dl", { class: "kv restore-review-details" }, summary.rows.flatMap(([label, value]) =>
      [el("dt", {}, label), el("dd", {}, value)])),
    summary.differentWallet ? el("p", { class: "callout warn" },
      "This file is for a different wallet. Confirm only if you want to restore access to the wallet named here.") : null,
    el("p", { class: "small" }, summary.explanation),
    summary.next ? el("p", { class: "small muted" }, summary.next) : null);
}

// An encrypted file asks for its passphrase. A plain file of the current kind restores at once and
// leaves the backup note up, so the person makes an encrypted file. A plain file of an older
// version has another kind: checkShape refuses it.
export async function restore(file) {
  return chooseRecoveryFile(file);
}

let recoveryFileRead = 0;
async function chooseRecoveryFile(file, previous = null) {
  if (lockedVault || ui.restore?.busy) return;
  const reading = ++recoveryFileRead;
  const current = () => reading === recoveryFileRead && !lockedVault && (!previous || ui.restore === previous);
  if (previous) {
    restoreReviews.delete(previous);
    previous.busy = true;
    previous.error = "";
    render();
  }
  try {
    if (file.size > MAX_BACKUP_BYTES) throw new Error(NOT_A_BACKUP);
    const text = await file.text();
    if (!current()) return;
    const b = parseBackup(text);
    if (b && b.kind === "zigs-backup") {
      discardRestore();
      ui.restore = { text, name: file.name, busy: false };
      if (previous) focusAfter("restore-title", true);
      render();
      return;
    }
    // Keep the historical direct import at legacy file-picker entry points. The in-dialog
    // replacement picker accepts encrypted files only, so it cannot bypass an active review.
    if (previous) throw new Error("Choose an encrypted recovery file here. For a legacy unencrypted file, close this dialog and use the original file picker.");
    await applyBackup(b, false);
  } catch (e) {
    if (!current()) return;
    if (!previous) { showBanner("bad", e.message); return; }
    previous.error = e.message;
    focusAfter("restore-error", true);
  } finally {
    if (previous) {
      previous.busy = false;
      if (current()) render();
    }
  }
}
const BACKUP_SEAT_MAX = 7;
const wellFormed = (b) => isObj(b) && b.kind === BACKUP_KIND && isObj(b.secret);
const validSeatRef = (b) => validId(b.group) && Number.isInteger(b.seat) && b.seat >= 1
  && b.seat <= BACKUP_SEAT_MAX;
const validKey = (b) => b.key === undefined || validRoom({ id: b.group, key: b.key });
const NO_FIT = "This backup does not fit this wallet. It was not used.";
const RESTORE_PENDING = "A restore of this device is still being checked. Open the wallet and "
  + "wait, then try again.";
const MISSING_FILE_PAIRING = "This file lacks the signed pairing history needed after a browser wipe. Choose a checked recovery file for this device. If the original browser still opens the wallet, exchange the latest setup files on both devices and save a new backup there.";

export function checkShape(b) {
  if (!(wellFormed(b) && validSeatRef(b) && validKey(b))) throw new Error(NOT_A_BACKUP);
  if (!shareShape(b.secret.keyPackage)) throw new Error("This backup holds no key share.");
}

// A restore must not replace what this browser holds: not the wallet secret (the rule for invite
// links, too), not a seat that is still in setup, not the key share of the seat, and not a chat
// that has the id of the wallet.
function checkClash({ group, seat, key, secret }) {
  const held = heldRefusal(sec(group, seat), secret.keyPackage, seat);
  const found = [
    [key && gkeys[group] && gkeys[group] !== key, "This backup has a different wallet secret for "
      + "a wallet you already have, so it was not restored."],
    [isChatId(group), "A chat that you have uses the id of this wallet, so the backup was not "
      + "restored."],
    [held, held],
    [restoreWatch.has(skey(group, seat)), RESTORE_PENDING],
  ].find(([clash]) => clash);
  if (found) throw new Error(found[1]);
}

// Throws unless the page can store `b`. A wallet that is open already shows if the backup fits.
// While a document that decides it has not loaded, settleRestore decides later.
function checkBackup(b) {
  checkShape(b);
  checkClash(b);
  if (state.gid === b.group && fitState(b.seat, b.secret) === false) throw new Error(NO_FIT);
}

// A restore waits here until the documents of its seat have loaded (settleRestore), by wallet and
// seat. `keys` holds the key pairs of the file, and `late` its version and room. They are not
// stored before the published keys of the seat and the wallet document check them.
export const restoreWatch = new Map();

// What a restore stores now: the allowed fields of the file without its key pairs, version and
// room, which wait for the check of settleRestore. Older backups hold nonces: a restored nonce
// could sign a second, different package, so a restore takes none and the nonces of this browser
// stay (the patch names no nonce, and persist takes them from storage). A seat that held a key
// share stays what it was: the flag `restored` would put the seat of this browser under the fit
// rule of seatOwned.
export function restoredFor(b, held) {
  return { ...restoredSecret(b.secret, held), ...(held ? {} : { restored: true }),
    backupSaved: false };
}

// The files that are no key share of a seat. A Map, because the kind comes from a file: a plain
// object would answer for "constructor".
const OTHER_BACKUPS = new Map([[PERSONAL_KIND, restoreAccount], [SOL_BACKUP_KIND, solRestore], [BUSINESS_ACCESS_BACKUP_KIND, restoreBusinessAccess]]);

// Stores the key share of a backup, from the fields that restoredFields allows. `encrypted` says
// the file was sealed: only then does the seat count as backed up, and only when the backup fits
// the wallet.
export async function applyBackup(b, encrypted) {
  let combined;
  if (b?.kind === DEVICE_BACKUP_KIND) {
    if (!encrypted) throw new Error("This device backup is not encrypted. Choose its encrypted recovery file.");
    combined = readDeviceBackup(b);
    b = combined.zcash;
  }
  const other = isObj(b) ? OTHER_BACKUPS.get(b.kind) : undefined;
  if (other) return other(b, encrypted);
  checkBackup(b);
  const { group, seat, key } = b;
  if (combined?.pairing) {
    if (!globalThis.zigsFileSetup || globalThis.zigsPrivateSession) {
      throw new Error("Open the offline wallet to restore this paired device.");
    }
    const active = () => !lockedVault && !lockedElsewhere();
    const checked = await checkFilePairing(combined.pairing, b, combined.solana, Z);
    if (!await signPairMatches(b.secret.signSk, b.secret.signPk)) throw new Error(NO_FIT);
    if (mySeatSecrets(group).some(([i]) => i !== seat)) {
      throw new Error("This browser already holds another device of this wallet. Restore into a separate browser profile.");
    }
    return restoreFilePairing(group, checked, {
      active, holdsSeat: !!sec(group, seat)?.keyPackage,
      stage: () => stageBackup(b, encrypted, combined),
    });
  }
  if (knownFileWallet(group)) {
    if (!globalThis.zigsFileSetup || pairingProgress(group).role !== seat || !sec(group, seat)?.keyPackage) {
      throw new Error(MISSING_FILE_PAIRING);
    }
  } else if (globalThis.zigsFileSetup) throw new Error(MISSING_FILE_PAIRING);
  return stageBackup(b, encrypted, combined);
}

async function stageBackup(b, encrypted, combined) {
  checkBackup(b);
  const { group, seat, key } = b;
  if (combined?.pairing && mySeatSecrets(group).some(([i]) => i !== seat)) {
    throw new Error("This browser already holds another device of this wallet. Restore into a separate browser profile.");
  }
  const held = secrets[skey(group, seat)];
  const before = held && structuredClone(held);
  const addedKey = !!key && !gkeys[group];
  if (key) putKey(group, key);
  if (!(await putSec(group, seat, { ...restoredFor(b, held),
    ...(combined?.solana ? { combinedRestorePending: true } : {}) }))) {
    throw new Error("This browser could not save the restored key share.");
  }
  const where = "device " + seat + " of " + (b.groupName || "wallet");
  restoreWatch.set(skey(group, seat), {
    gid: group, seat, encrypted, before, addedKey, where, keys: keysOf(b.secret),
    late: lateFields(b.secret, held),
    solana: combined?.solana,
  });
  announceRestore(where, encrypted, !!combined?.solana);
  openGroup(group);
}

function announceRestore(where, encrypted, includesSolana) {
  const text = "Backup opened for " + where + ". Checking that this share matches the wallet. Keep the wallet open."
    + (includesSolana ? " This file also includes Solana access, which is checked after Zcash." : "");
  if (encrypted) showBanner("info", text);
  else showBanner("bad", text + " " + NOT_ENCRYPTED);
}

// Visible after the file dialog closes, including a restored share awaiting data after reload.
// This reads the existing fit checks; it cannot import keys or declare a restore successful.
export function restoreProgressNote() {
  if (!state.gid) return null;
  const active = [...restoreWatch.values()].filter(w => w.gid === state.gid);
  const solana = new Set(active.filter(w => w.phase === "solana").map(w => w.seat));
  const pending = new Set(active.filter(w => !solana.has(w.seat)).map(w => w.seat));
  const incomplete = mySeatSecrets(state.gid).filter(([seat, s]) => s.combinedRestorePending
    && !restoreWatch.has(skey(state.gid, seat))).map(([seat]) => seat);
  for (const [seat, secret] of mySeatSecrets(state.gid)) {
    if (!solana.has(seat) && secret.restored && fitState(seat, secret) === null) pending.add(seat);
  }
  if (incomplete.length) return el("div", { class: "callout warn", role: "status", "data-restore-progress": "partial" },
    "Solana recovery is incomplete for device " + incomplete.join(", ")
      + ". Reopen the same combined recovery file to finish. The Zcash share has its own wallet checks.");
  if (!pending.size && !solana.size) return null;
  return el("div", { class: "callout", role: "status", "data-restore-progress": "checking" },
    pending.size ? "Backup opened. Checking " + [...pending].map(i => "device " + i).join(", ")
      + " against this wallet. " : null,
    solana.size ? "Zcash matched for " + [...solana].map(i => "device " + i).join(", ")
      + ". Checking the Solana part. " : null,
    "Keep this wallet open while recovery is being checked.");
}

// Removes the seat secret that the restore made (undoPlan). Returns false when it leaves the seat
// alone, else true when the wallet went away too.
export function undoRestore(w) {
  if (undoPlan(w.before) === "keep") return false;
  delete secrets[skey(w.gid, w.seat)];
  const dropped = releaseKey(w);
  persist();
  return dropped;
}

// The restore that added the wallet secret removes it again, unless a seat of the wallet remains.
// A restore of the same wallet that still waits takes over the duty to remove it.
function releaseKey({ gid, addedKey }) {
  const heir = [...restoreWatch.values()].find((o) => o.gid === gid);
  if (heir) heir.addedKey = heir.addedKey || addedKey;
  const drop = addedKey && !mySeatSecrets(gid).length;
  if (drop) delete gkeys[gid];
  return drop;
}

// A restored key share counts when the key data of the seat equals what the wallet published
// for it, which is known when the documents of the seat have loaded. Else the restore is undone.
// Each restore settles alone, and the first one may close the wallet.
export function settleRestore() {
  let settled = false;
  for (const [key, w] of [...restoreWatch]) settled = settleOne(key, w) || settled;
  if (settled) render();
}

function settleOne(key, w) {
  if (w.phase === "solana") return false;
  if (w.gid !== state.gid || !state.seats[w.seat]) return false;
  if (w.phase === "waitingForNetwork") {
    if (seatCheck(w.seat) !== true || netConfirmed(w.gid) !== "mainnet") return false;
    w.phase = "solana";
    void finishDeviceRestore(key, w);
    return true;
  }
  const fit = fitState(w.seat, sec(w.gid, w.seat) || {});
  if (fit === null) return false;
  if (fit && w.solana) {
    w.phase = fileRecoveryPaused(w.gid) ? "waitingForNetwork" : "solana";
    acceptRestore(w, state.seats[w.seat]);
    if (w.phase === "solana") void finishDeviceRestore(key, w);
  } else {
    restoreWatch.delete(key);
    if (fit) acceptRestore(w, state.seats[w.seat]);
    else rejectRestore(w);
  }
  return true;
}

function rejectRestore(w) {
  if (undoRestore(w)) openGroup(null);
  showBanner("bad", NO_FIT);
}

// A restored seat that does not fit is no seat of this browser (seatOwned). The watch of a restore
// is in memory, so after a reload no restore settles it: the note stays.
// Removing it deletes only this browser's copy. The wallet's verdict can come from a document that
// any holder of the invite link can rewrite, so removal asks first. A seat whose approval still
// holds Send stays: its removal would end that hold (ZEC-13).
const STALE_RESTORE = "This restored device does not match the wallet, so this browser does not "
  + "use it. Remove it from this browser, then restore the right backup.";
const STALE_HOLDS = "This restored device does not match the wallet, so this browser does not "
  + "use it. It approved a payment that can still go on chain, so it stays until a block holds "
  + "that payment or it expires. Then remove it and restore the right backup.";
const holdsApproval = (gid, i) => heldApprovals().some((sid) => (sec(gid, i).marks || {})[sid]);
export function staleRestoreNote() {
  const gid = state.gid, stale = mySeatSecrets(gid).filter(([i, s]) =>
    staleRestore(s, () => fitState(i, s), restoreWatch.has(skey(gid, i)))).map(([i]) => i);
  if (!stale.length) return null;
  if (stale.some((i) => holdsApproval(gid, i))) {
    return el("div", { class: "callout bad", role: "alert" }, STALE_HOLDS);
  }
  const sure = ui.dropStale === gid;
  const drop = () => {
    for (const i of stale) delete secrets[skey(gid, i)];
    ui.dropStale = null; persist(); render();
  };
  const keep = () => { ui.dropStale = null; render(); };
  return el("div", { class: "callout bad", role: "alert" }, STALE_RESTORE,
    el("div", { class: "dialog-actions" },
      sure ? el("button", { class: "btn", type: "button", onclick: keep }, "Keep it") : null,
      el("button", {
        class: sure ? "btn danger" : "btn", type: "button",
        onclick: sure ? drop : () => { ui.dropStale = gid; render(); },
      }, sure ? "Remove device " + stale.join(", ") + " from this browser"
        : "Remove from this browser")));
}

// The version and room of the file join the seat only when they equal the wallet's own.
function acceptRestore(w, published) {
  once("restore-keys:" + skey(w.gid, w.seat), () => takeRestoredKeys(w, published));
  const later = settledFields(w.late, groupVersion(), state.g.room);
  if (Object.keys(later).length) putSec(w.gid, w.seat, later);
  if (!w.encrypted) return;
  putSec(w.gid, w.seat, { backupSaved: true });
  if (!w.solana) showBanner("ok", "Restored " + w.where + ". It matches the wallet.");
}

async function finishDeviceRestore(key, w) {
  try {
    if (state.gid !== w.gid) throw new Error("Open this wallet and try again.");
    const held = sec(w.gid, w.seat)?.sol;
    if (held?.keyPackage && held.solSeed && held.groupKey) {
      // An exact existing part needs no write. In particular, keep its live nonce state.
      checkBackupPayload(w.solana, await solBackupPayload(w.seat));
    } else await solRestore(w.solana, true);
    if (!(await putSec(w.gid, w.seat, { combinedRestorePending: null }))) {
      throw new Error("This browser could not save recovery completion.");
    }
    showBanner("ok", "Restored Zcash and Solana for " + w.where + ". Both match the wallet.");
  } catch (e) {
    showBanner("bad", "Zcash share verified; Solana recovery is incomplete. "
      + (e?.message || "Solana could not be restored.")
      + " Reopen the same combined recovery file to try again.");
  } finally {
    restoreWatch.delete(key);
    render();
  }
}

// A pair checks out when the secret key of the file makes the public key that the seat published.
const PAIR_CHECKS = {
  box: async (f, p) => boxPairMatches(Z, f.boxSk, p.boxPk),
  sign: async (f, p) => signPairMatches(f.signSk, p.signPk),
};

// Adds the key pairs of a restored file to the seat once each is the pair that the seat published.
// A pair that does not check out is dropped.
async function takeRestoredKeys({ gid, seat, keys }, published) {
  const good = [];
  for (const [name, check] of Object.entries(PAIR_CHECKS)) {
    if (await check(keys, published)) good.push(name);
  }
  const held = sec(gid, seat);
  if (held) await putSec(gid, seat, takenKeys(keys, held, good, published));
}
