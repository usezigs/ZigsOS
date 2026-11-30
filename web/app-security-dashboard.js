// Security presentation. All operations are supplied existing application handlers.
import { el } from "./app-dom.js";
import { icon, sculptedIcon } from "./app-icons.js";
import { deriveSecurityDashboard, recoveryFileStatus, signerRecoveryStatus } from "./security-dashboard-model.js";
import { SECURITY_DISCLOSURES } from "./security-disclosures.js";
import { assessLostDevice } from "./recovery-check-model.js";
import { RECOVERY_FILE_TIMING } from "./app-recovery-files.js";
import { recoveryEvidenceArt } from "./recovery-evidence-art.js";

const CHAIN = { zec: "Zcash", sol: "Solana" };
const lossScenarios = new WeakMap();
const badge = (text, tone = "neutral", attrs = {}) =>
  el("span", { class: "security-status security-status--" + tone, ...attrs }, text);
const button = (label, onclick, attrs = {}) => el("button", {
  class: "btn sm", type: "button", onclick, ...attrs,
}, label);
const paragraph = (text, cls = "") => el("p", { class: cls }, text);

function reveal(id) {
  const details = document.getElementById(id);
  if (!details) return;
  details.open = true;
  details.querySelector("summary").focus();
  details.scrollIntoView({ block: "nearest" });
}

// Transfer an in-memory scenario only between consecutive renders of the same wallet and rule.
// The previous view is discarded normally when users leave Security or lock the browser.
export function preserveDeviceLossScenario(previous, next) {
  const prior = previous.querySelector("[data-device-loss-scenario]");
  const current = next.querySelector("[data-device-loss-scenario]");
  const from = lossScenarios.get(prior), to = lossScenarios.get(current);
  if (!from?.walletId || from.walletId !== to?.walletId || from.rule !== to.rule) return false;
  if (prior !== current) to.restore(from.unavailable, prior.open);
  return true;
}

const REMINDER_KEY = "zigs.backup.reminder.v1";
const getReminder = () => {
  try { return localStorage.getItem(REMINDER_KEY) || "90d"; } catch { return "90d"; }
};
const setReminder = (v) => { try { localStorage.setItem(REMINDER_KEY, v); } catch { /* ignore */ } };

function securityHealthCard(f, m, signers) {
  const passkeyOk = !!f.passkeyEnabled || !f.passkeyMissing;
  const backupOk = !!m.localComplete;
  const devicesOk = f.rosterKnown !== false && signers.length > 0;
  const items = [
    ["Browser lock", passkeyOk, passkeyOk ? "Protected" : "Set up in Settings"],
    ["Recovery backup", backupOk, backupOk ? "Checked" : "Needs check"],
    ["Devices verified", devicesOk, devicesOk ? signers.length + " verified" : "Checking"],
  ];
  const done = items.filter(([, ok]) => ok).length;
  const pct = Math.round((done / items.length) * 100);
  return el("section", { class: "security-health-card", "aria-label": "Security health", style: "--shield-fill:" + pct + "%" },
    el("div", { class: "security-health-head" },
      el("div", { class: "security-health-title-row" },
        el("span", { class: "security-health-shield", "aria-hidden": "true" },
          el("span", { class: "security-health-shield-base" }, icon("security")),
          el("span", { class: "security-health-shield-fill" }, icon("security"))),
        el("div", {}, el("h3", {}, "Security health"),
          paragraph(done + " of " + items.length + " checks complete", "small muted"))),
      el("span", { class: "security-health-pct" }, pct + "%")),
    el("div", { class: "security-health-track", "aria-hidden": "true" },
      el("span", { class: "security-health-fill", style: "width:" + (done / items.length) * 100 + "%" })),
    el("ul", { class: "security-health-list" }, items.map(([name, ok, stateText]) =>
      el("li", { class: "security-health-item" + (ok ? " is-ok" : "") },
        el("span", { class: "security-health-dot", "aria-hidden": "true" }, ok ? "✓" : "·"),
        el("span", { class: "security-health-name" }, name),
        el("span", { class: "small muted" }, stateText)))));
}

export function securityDashboard(f, actions, advanced) {
  const m = deriveSecurityDashboard(f);
  const signers = f.rosterKnown === false ? f.signers.filter((s) => s.joined) : f.signers;
  const nextDevice = f.rosterKnown !== false && !m.critical
    && ["backup", "check"].includes(m.next.kind) ? m.next.id : null;
  const primary = (ev) => {
    const next = m.next;
    if (next.kind === "backup") actions.backup(next.id, next.chain, ev);
    else if (next.kind === "check") actions.check(next.id, next.chain);
    else if (next.kind === "setup") actions.setup();
    else reveal(next.kind === "restore" ? "security-restore" : "security-files");
  };
  return el("div", { class: "security-recovery-page security-dashboard" },
    securityHealthCard(f, m, signers),
    securityOverview(f, m, primary),
    el("section", { class: "security-signers", "aria-labelledby": "security-signers-title" },
      el("div", { class: "security-section-head" },
        el("div", {}, el("h3", { id: "security-signers-title" }, "Signing devices"),
          paragraph(m.valid ? f.t === f.n ? "All " + f.n + " devices must approve each transaction."
            : "Any " + f.t + " of " + f.n + " devices must approve each transaction."
            : "The signing rule is unavailable.")),
        m.valid ? badge(f.t + "-of-" + f.n) : null),
      signers.length ? el("div", { class: "security-signer-list" }, signers.map((s) => signerRow(s, f, actions, nextDevice)))
        : paragraph("Devices appear after their records are checked.", "small muted"),
      el("details", { class: "security-explainer" },
        el("summary", {}, "What is a signing share?"),
        paragraph("Each device holds a separate part of the wallet’s signing authority. "
          + "The configured approval rule determines how many distinct shares must work together. "
          + "Two copies of the same share still count as one device. A label does not prove a person’s identity or a separate physical device."),
        paragraph(m.valid ? (f.n === f.t ? "Every share is required. If one is lost, restore it from its file before the wallet can pay."
          : "The Zcash wallet can tolerate losing " + (f.n - f.t) + " distinct shares while the remaining " + f.t + " can still approve.") : "Check the wallet’s configuration before relying on its recovery arrangement."),
        paragraph("Viewing access is separate from spending authority. Devices with viewing access can see this wallet’s balances and history."))),
    recoveryAccess(f, m, actions, advanced),
    lostDeviceCheck(f),
    actions.approvals ? el("section", { class: "security-browser-link", "aria-label": "Wallet approvals" },
      icon("approvals"), paragraph("See which payments are waiting and which devices have already approved."),
      button("View payment approvals", actions.approvals, { class: "btn ghost sm" })) : null,
    el("details", { class: "security-explainer", id: "security-disclosures" },
      el("summary", {}, "Security model and disclosures"),
      SECURITY_DISCLOSURES.map(([title, copy]) => el("div", {},
        el("h4", {}, title), paragraph(copy)))),
    advanced.solana,
    el("div", { class: "security-browser-link" }, icon("lock"),
      paragraph("Browser protection is managed in Settings. A passkey unlocks local data; it does not replace a recovery file."),
      button("Browser access", actions.settings, { class: "btn ghost sm" })));
}

function lostDeviceCheck(f) {
  if (!f.formed) return null;
  const paused = f.rosterKnown === false;
  const unavailable = new Set(), result = el("div", { role: "status", "aria-live": "polite" });
  const restore = () => button("Review restore steps", () => reveal("security-restore"));
  if (paused) result.append(
    el("h4", {}, "Device-loss estimate paused"),
    paragraph(f.rosterIssue === "failed" ? "Retry reading devices to resume. Your choices are kept."
      : "The estimate resumes after the device records are checked. Your choices are kept.", "small"),
    restore());
  const draw = () => {
    if (paused) return;
    const check = assessLostDevice({ threshold: f.t, deviceCount: f.n, lostIds: [...unavailable],
      devices: f.signers.map((signer) => ({ id: signer.id, available: signer.joined,
        verified: !signer.rosterUnknown, checkedBackup: signer.zec?.checked === true,
        reportedBackup: signer.zec?.reported === true })) });
    const canMeetRule = check.canOfferExistingProcedure;
    const joined = check.available === 1 ? "1 joined device remains" : `${check.available} joined devices remain`;
    result.replaceChildren(...[
      el("h4", {}, canMeetRule ? "The remaining devices could meet the approval rule"
        : "Too few devices to meet the approval rule"),
      paragraph(`${joined} in this scenario. The wallet requires ${check.threshold} approvals.`, "small"),
      canMeetRule ? null : paragraph("Restore a share with its recovery file and passphrase, or regain access to another signing device."),
      paragraph("A backup report does not confirm that you can use the file to restore a share.", "small muted"),
      restore(),
    ].filter(Boolean));
  }; draw();
  const scenario = el("details", { class: "security-explainer", "data-device-loss-scenario": "" },
    el("summary", { "data-key": "security-loss-summary" }, "Check Zcash recovery after losing a device"),
    paused ? result : paragraph("This estimate assumes that every joined device you leave unmarked can approve. Confirm access to those devices before relying on it."),
    el("fieldset", { class: "business-checks" }, el("legend", {}, paused ? "Marked devices" : "Mark unavailable devices"),
      f.signers.map((device) => {
        const id = String(device.id);
        return el("label", { class: paused ? "muted" : null },
          el("input", { type: "checkbox", value: id, "data-key": "security-loss-device-" + id,
          "aria-disabled": paused ? "true" : null,
          onclick: paused ? event => event.preventDefault() : null,
          onchange: (event) => {
            if (paused) return;
            if (event.target.checked) unavailable.add(id);
            else unavailable.delete(id);
            draw();
          } }), `Device ${device.id}${device.label === "Device" ? "" : " · " + device.label}`);
      })), paused ? null : result);
  lossScenarios.set(scenario, { walletId: f.walletId, rule: `${f.t}/${f.n}`, unavailable,
    restore: (previous, open) => {
      scenario.open = open;
      for (const input of scenario.querySelectorAll("input[type=checkbox]")) {
        if (!previous.has(input.value)) continue;
        input.checked = true;
        unavailable.add(input.value);
      }
      if (unavailable.size) draw();
    },
  });
  return scenario;
}

function securityOverview(f, m, primary) {
  const scopeText = f.solScope === "ready" ? "Zcash + Solana · same approval rule"
    : f.solScope === "none" ? "Zcash" : "Zcash · Solana status separate";
  const scopeUnknown = !["ready", "none"].includes(f.solScope);
  const rosterUnknown = f.rosterKnown === false;
  const unknownFiles = f.rosterIssue === "failed" ? "Status unavailable" : "Waiting for device records";
  return el("section", { class: "security-overview", "aria-labelledby": "wallet-security-title" },
    el("div", { class: "security-overview-head" },
      el("div", { class: "security-overview-title" },
        el("span", { class: "security-emblem", "aria-hidden": "true" }, sculptedIcon("security")),
        el("h3", { id: "wallet-security-title" }, "Security & access")),
      el("div", { class: "security-overview-tools" }, badge(m.label, m.tone),
        button("Restore a device", () => reveal("security-restore"), {
          class: "btn sm security-restore-shortcut", "data-key": "security-restore-shortcut",
          "aria-controls": "security-restore" }))),
    f.rosterNotice,
    el("dl", { class: "security-metrics" },
      metric("Payment approval rule", m.rule, scopeText),
      metric("Files checked here", rosterUnknown ? unknownFiles : m.localTotal === null ? m.checked + " checked"
        : m.checked + " of " + m.localTotal + " checked", rosterUnknown ? "" : uncheckedProgress(m.recordedUnchecked)),
      metric("Other devices’ reports", rosterUnknown ? unknownFiles : remoteProgress(m),
        "Self-reported; files are not checked here.")),
    rosterUnknown ? paragraph(f.rosterIssue
      ? "Signing availability and recovery status are not established until the device records are checked."
      : "Device records are still loading or awaiting checks. Signing availability and recovery status are not established yet.",
    "security-scope-note") : null,
    scopeUnknown ? el("div", { class: "security-scope-note" },
      paragraph("Solana · " + ({ pending: "Status is still being read or setup is unfinished.",
        stopped: "Setup stopped. Do not use the Solana part.",
        unavailable: "Status could not be read. Reload to retry." }[f.solScope] || "Status unavailable.")),
      paragraph((rosterUnknown ? "" : "Zcash files checked here: " + m.chainCounts[0].checked + ". ")
        + "The total recovery-file requirement is not established yet."),
      actionsSolana(f)) : null,
    el("div", { class: "security-overview-footer" },
      el("div", { class: "security-overview-message" },
        m.critical ? el("div", { class: "security-notice security-notice--bad", role: "alert" },
          el("strong", {}, "Signing material needs attention"), paragraph(m.critical)) : null,
        m.localComplete ? el("div", { class: "security-checked-copy" },
          el("strong", {}, "Files for the shares held here have been checked."),
          paragraph("Each required file for shares held here has been opened and matched. Check files for other shares on their own devices. No file check proves continued accessibility or guarantees recovery.")) : null,
        m.concentration ? el("div", { class: "security-notice" },
          el("strong", {}, m.concentration.title), paragraph(m.concentration.detail),
          rosterUnknown ? paragraph("Based on previously read device records.", "small muted") : null) : null,
        !m.critical && !m.concentration && !m.localComplete ? el("div", {},
          el("strong", {}, m.held ? "Keep recovery within reach." : "Review each device’s recovery progress."),
          paragraph(rosterUnknown ? m.held ? "You can still save a backup or check a saved file for a local share."
            : f.rosterIssue === "failed" ? "Retry reading devices to review recovery progress."
              : "Wait for the existing device checks before reviewing recovery progress."
            : m.held ? "Save each share’s recovery file. Keep its passphrase separately, then reopen the file to check it."
            : "This browser holds no completed Zcash share. Other devices’ locations and file accessibility cannot be verified here.")) : null),
      el("div", { class: "security-next-action" },
        el("span", {}, f.rosterKnown !== false && m.next.id && m.next.chain
          ? "Next · Device " + m.next.id + " · " + CHAIN[m.next.chain] + " file" : "Next step"),
        button(m.next.label, primary, { class: "btn primary security-primary", "data-key": "security-primary" }))),
    f.storageIssue || f.reportIssue ? el("div", { class: "security-progress-issue", role: "status" },
      f.storageIssue ? paragraph(f.storageIssue) : null,
      f.reportIssue ? paragraph(f.reportIssue) : null) : null);
}

// The caller includes only the existing navigation action, never a background chain operation.
const actionsSolana = (f) => f.openSolana ? button("Review Solana status", f.openSolana, { class: "btn ghost sm" }) : null;
const uncheckedProgress = (count) => count === 0 ? "No unchecked saves or restores recorded"
  : count === 1 ? "1 save or restore recorded · file unchecked"
    : count + " saves or restores recorded · files unchecked";
const remoteProgress = (m) => m.total === null ? m.reported + " files reported checked"
  : m.total === m.localTotal ? "No other devices"
    : m.reported + " of " + (m.total - m.localTotal) + " files reported checked";
const metric = (label, value, detail) => el("div", {}, el("dt", {}, label),
  el("dd", {}, value), detail ? el("dd", { class: "security-metric-detail" }, paragraph(detail)) : null);

function signerRow(s, f, actions, nextDevice) {
  const id = "security-signer-" + s.id;
  const retained = s.rosterUnknown && s.joined;
  const unread = f.rosterIssue === "failed" ? "Status unavailable" : "Reading device details…";
  const [status, tone] = retained ? ["Last read", "neutral"]
    : s.rosterUnknown && f.rosterIssue === "failed" ? ["Status unavailable", "neutral"] : signerRecoveryStatus(s);
  const file = (chain) => recoveryFileRow(s, chain, actions);
  return el("article", { class: "security-signer", "data-next-device": s.id === nextDevice ? "true" : null },
    el("details", { id, "data-disclosure-key": f.walletId ? "security-device:" + f.walletId + ":" + s.id : null },
      el("summary", { "aria-describedby": id + "-status", "data-key": id + "-summary" },
        el("span", { class: "security-device-avatar", "aria-hidden": "true" }, String(s.id).padStart(2, "0")),
        el("span", { class: "security-signer-name" },
          el("strong", {}, (s.label || "Device") + " · " + s.id),
          el("span", {}, "Device " + s.id + " · " + (retained ? "Previously read device" : s.rosterUnknown ? unread
            : s.local ? "This browser" : s.joined ? "Location unknown" : "Not joined")),
          el("span", { class: "security-file-previews" },
            filePreview(s, "zec", unread), s.sol ? filePreview(s, "sol", unread) : null)),
        badge(status, tone, { class: "security-status security-status--" + tone + " security-signer-status", id: id + "-status" }),
        el("span", { class: "security-details-link" }, el("span", { class: "security-details-closed" }, "View details"),
          el("span", { class: "security-details-open" }, "Hide details"), el("span", { "aria-hidden": "true" }, icon("chevronDown")))),
      el("div", { class: "security-signer-body" },
        el("dl", { class: "security-signer-facts" },
          fact("Device label", s.label || "No label supplied"),
          fact("Storage location", s.local ? retained ? "This browser · last read" : "This browser" : "Not known by this browser"),
          s.joinedAt ? fact("Joined", s.joinedAt) : null,
          fact("Zcash address", retained ? s.address + " · last read" : s.rosterUnknown ? unread : s.address)),
        el("h4", {}, "Recovery files"), file("zec"), s.sol ? file("sol") : null,
        !s.local ? paragraph("Other devices’ progress is self-reported. This browser has not opened their files. Save or check a file in the browser holding that share.", "security-file-help") : null)));
}

// Existing file-status wording remains authoritative; a remote report is never a local check.
function filePreview(s, chain, unread) {
  return el("span", { class: "security-file-preview" }, el("span", {}, CHAIN[chain]),
    el("span", {}, s.rosterUnknown ? unread : recoveryFileStatus(s[chain], s.local)));
}

const fact = (title, value) => el("div", {}, el("dt", {}, title), el("dd", {}, value));
function recoveryFileRow(s, chain, actions) {
  const f = s[chain], local = s.local, label = CHAIN[chain] + " key share";
  return el("div", { class: "security-file-row" },
    el("span", { class: "security-file-mark", "aria-hidden": "true" }, icon(chain)),
    el("div", { class: "security-file-copy" }, el("strong", {}, label),
      el("span", {}, recoveryFileStatus(f, local))),
    el("div", { class: "security-file-actions" },
      local && f.has && !f.unknown && !f.missing ? [
        button("Back up", (ev) => actions.backup(s.id, chain, ev), {
          "aria-label": "Back up " + CHAIN[chain] + " share for device " + s.id,
          "data-key": "security-backup-" + s.id + "-" + chain }),
        button("Check file", () => actions.check(s.id, chain), { disabled: !f.checkable,
          title: f.checkable ? "Open a saved file without restoring it" : "Wait for the existing address and setup checks",
          "aria-label": "Check file for the " + CHAIN[chain] + " share of device " + s.id,
          "data-key": "security-check-" + s.id + "-" + chain }),
      ] : local && f.missing ? button("Restore file", () => reveal("security-restore")) : null));
}

function recoveryAccess(f, m, actions, advanced) {
  const curReminder = getReminder();
  const reminderSel = el("select", {
    class: "input sm security-reminder-select", "aria-label": "Backup check reminder schedule",
    onchange: (ev) => setReminder(ev.target.value),
  }, [["30d", "Every 30 days"], ["90d", "Every 90 days"], ["off", "Off"]].map(([v, label]) =>
    el("option", { value: v, selected: v === curReminder }, label)));
  const disclosure = (id, symbol, title, copy, ...body) => el("details", { class: "security-access-entry", id },
    el("summary", { "data-key": id + "-summary" },
      el("span", { class: "security-access-icon", "aria-hidden": "true" }, icon(symbol)),
      el("span", {}, el("strong", {}, title), el("span", {}, copy)),
      el("span", { class: "security-access-chevron", "aria-hidden": "true" }, icon("plus"))),
    el("div", { class: "security-access-body" }, ...body));
  return el("section", { class: "security-access", "aria-labelledby": "security-access-title" },
    el("div", { class: "security-section-head" }, el("h3", { id: "security-access-title" }, "Recovery & Access"),
      el("span", { class: "security-optional" }, "At your own pace")),
    el("div", { class: "security-backup-meta" },
      el("div", {}, el("strong", {}, "Last backup checked"),
        paragraph(m.localComplete ? "Verified in this browser" : "Not checked yet", "small muted")),
      el("div", { class: "security-reminder-row" },
        el("span", { class: "small muted" }, "Reminder"), reminderSel)),
    el("div", { class: "security-access-list" },
      disclosure("security-files", "download", "Back up & check files", "Save your shares. Check the files you keep.",
        paragraph("Backups and file checks are optional. For recovery without the original browsers, keep files for at least "
          + f.t + " distinct devices for each chain, together with their separate passphrases. Extra copies of one share do not add another device."),
        f.rosterKnown === false ? paragraph("Check the device records to review recovery progress.", "small muted")
          : el("div", { class: "security-chain-progress" }, m.chainCounts.map((c) => paragraph(CHAIN[c.chain] + " · " + c.checked
            + (c.localTotal === null ? " checked here" : " of " + c.localTotal + " checked here")))),
        paragraph("Choose View details on a device above to save one device file for both prepared chains, or check its Zcash and Solana contents. Checking reopens a file without restoring shares or changing wallet keys."),
        button("Open recovery guide", actions.guide, { "data-key": "security-guide" }),
        el("details", { class: "security-explainer" }, el("summary", {}, "What the progress can tell you"),
          el("div", { class: "security-evidence-pair" },
            el("section", { class: "security-evidence-explanation" },
              el("div", { class: "security-evidence-heading" }, recoveryEvidenceArt("local-file"),
                el("h4", {}, "File check in this browser")),
              paragraph("Save and restore records describe file actions recorded by this browser. A file check matches the copy you reopen to the share held here at that time.")),
            el("section", { class: "security-evidence-explanation" },
              el("div", { class: "security-evidence-heading" }, recoveryEvidenceArt("device-report"),
                el("h4", {}, "Report from another device")),
              paragraph("Other devices’ signed reports describe their own progress. This browser has not opened their files."))),
          paragraph("Access to a file and its passphrase can change after a check."),
          paragraph("Store each file and its passphrase safely and separately. The personal account has its own backup in Settings. Other wallets need their own files, and direct chats are not included in recovery files."))),
      disclosure("security-restore", "restore", "Restore an existing device", "Recover a share in another browser or device.",
        paragraph("Use the encrypted recovery file and the passphrase chosen when it was saved. New device files include Zcash and Solana together when both shares were ready when saved. For older separate files, restore Zcash first, then Solana. A passkey or backup passphrase alone cannot restore a share."),
        paragraph("A restored copy represents the same device; it does not add another approval. Keep working copies intact and avoid using two copies of the same device at once."),
        el("p", { id: "security-restore-timing" }, RECOVERY_FILE_TIMING),
        actions.restoreInput,
        button("Choose recovery file", actions.restore, { "data-key": "security-restore-file",
          "aria-describedby": "security-restore-timing" }),
        advanced.invite,
        el("details", { class: "security-explainer" }, el("summary", {}, "If a device is lost"),
          paragraph(advanced.lost))),
      disclosure("security-advanced", "settings", "Advanced wallet management", "Change devices or review the wallet configuration.",
        paragraph("Changing devices or the approval rule requires a replacement wallet. Read the chain-specific limits before continuing."),
        advanced.management,
        button("Open wallet settings", actions.settings, { class: "btn ghost sm" }))));
}
