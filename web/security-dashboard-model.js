import { validShape } from "./signed.js";
// Display-only interpretation of existing wallet facts. Never used by a security/payment gate.
// A remote report is not a local file check or evidence of device independence.
const knownScope = (f) => f.formed && f.rosterKnown !== false
  && ["none", "ready"].includes(f.solScope);
const localChecked = (p) => p.local && p.has && p.checked === true;
const localSaved = (p) => p.local && p.has && p.saved === true;
const uncheckedRecord = (p) => p.local && p.has && !localChecked(p)
  && (p.saved === true || p.restored === true);
const reportedChecked = (p) => !p.local && p.reported && p.checked === true;
const needsSave = (p) => p.local && p.has && !p.saved && !p.checked;
const needsCheck = (p) => p.local && p.has && !p.checked && p.checkable;
const localFilesComplete = (total, checked, storageIssue, files) => total > 0
  && checked === total && !storageIssue && files.every((p) => !p.unknown && !p.missing);

function recoveryCounts(f, valid, files, chains) {
  const total = valid && knownScope(f) ? f.n * chains.length : null;
  const checked = files.filter(localChecked).length;
  const saved = files.filter(localSaved);
  const local = files.filter((p) => p.local);
  const localTotal = total === null ? null : local.length;
  const localComplete = localFilesComplete(localTotal, checked, f.storageIssue, local);
  const allChecked = total !== null && checked === total && !f.storageIssue;
  return { total, localTotal, localComplete, checked, allChecked,
    saved: saved.length,
    recordedUnchecked: files.filter(uncheckedRecord).length,
    reported: files.filter(reportedChecked).length,
    unavailable: total === null || !!f.storageIssue,
    readiness: allChecked ? "Files checked" : "Not established",
    chainCounts: chains.map((chain) => ({ chain,
      checked: files.filter((p) => p.chain === chain && localChecked(p)).length,
      localTotal: total === null ? null : local.filter((p) => p.chain === chain).length,
      total: valid && f.formed ? f.n : null })),
  };
}

const missingMaterial = (f) => f.rosterKnown !== false && f.signers.find((s) => s.local
  && (f.formed && !s.zec.has || s.sol?.missing));
function missingText(s) {
  if (!s) return "";
  const asset = s.sol?.missing ? (s.zec.has ? "Solana" : "Zcash and Solana") : "Zcash";
  return "Device " + s.id + " has signing material missing from this browser for " + asset
    + ". It cannot approve here for that network. Check the original device or restore its "
    + "matching recovery file. A backup report alone does not make a device available.";
}

function securityStatus(critical, counts, concentrated) {
  if (critical) return { label: "Action needed", tone: "bad" };
  if (counts.unavailable) return { label: "Status unavailable", tone: "neutral" };
  if (!concentrated && counts.localComplete)
    return { label: "Local files checked", tone: "neutral" };
  if (counts.localTotal === 0) return { label: "No signing shares held here", tone: "neutral" };
  return { label: "Attention recommended", tone: "warn" };
}

const fileAction = (file, kind, verb) => ({ ...file, kind,
  label: verb + " device " + file.id + (kind === "check" ? " file" : " share")
    + " · " + (file.chain === "zec" ? "Zcash" : "Solana") });
function nextAction(critical, missing, files, localComplete) {
  if (critical) return missing ? { kind: "restore", label: "Restore a device" }
    : { kind: "setup", label: "Review wallet setup" };
  const save = files.find(needsSave);
  if (save) return fileAction(save, "backup", "Back up");
  const check = files.find(needsCheck);
  if (check) return fileAction(check, "check", "Check");
  return { kind: "files", label: localComplete
    ? "Review recovery files" : "Review backup progress" };
}

function concentrationText(f, held, valid) {
  if (held <= 1) return null;
  const all = held === 2 ? "Both signing shares are held in this browser."
    : "All " + held + " signing shares are held in this browser.";
  return {
    title: held === f.n ? all : held + " signing shares are held in this browser.",
    detail: (valid && held > f.n - f.t
      ? "Losing access to this browser could prevent payments. "
      : "These shares share one storage environment. ")
      + "Keep independent recovery copies of each share and protect their separate passphrases.",
  };
}

export function deriveSecurityDashboard(f) {
  const valid = validShape(f.n, f.t);
  const chains = f.solScope === "ready" ? ["zec", "sol"] : ["zec"];
  const files = f.signers.flatMap((s) => chains.map((chain) => ({ ...s[chain],
    id: s.id, chain, local: s.local })));
  const counts = recoveryCounts(f, valid, files, chains);
  const held = f.signers.filter((s) => s.local && s.zec.has).length;
  const concentrated = held > 1, missing = missingMaterial(f);
  const critical = f.blocked || missingText(missing);
  return { valid, ...counts, held, concentrated, critical,
    ...securityStatus(critical, counts, concentrated),
    concentration: concentrationText(f, held, valid),
    next: valid ? nextAction(critical, missing, files, counts.localComplete)
      : { kind: "devices", label: "Review signing devices" },
    rule: valid ? f.t + " of " + f.n + " required" : "Rule unavailable" };
}

function remoteFileStatus(file) {
  if (!file?.reported) return "No device report · file access unknown";
  if (file.checked) return "Reported checked";
  return file.saved ? "Reported saved · not checked" : "No file reported saved";
}

function localFileStatus(file) {
  if (!file?.has) return "Setup pending · cannot approve here";
  if (file.checked) return "Checked in this browser";
  if (file.saved && file.restored) return "Save or restore recorded · file unchecked";
  if (file.saved) return "Save recorded · file unchecked";
  return file.restored ? "Restore recorded · file unchecked" : "No save or check recorded";
}

export function recoveryFileStatus(file, local) {
  if (file?.unknown) return file.failed ? "Status unavailable" : "Reading status…";
  if (file?.missing) return "Share missing here";
  return local ? localFileStatus(file) : remoteFileStatus(file);
}

function localSignerStatus(files) {
  if (files.some((f) => f.unknown)) return ["Status unavailable", "neutral"];
  if (files.some((f) => !f.has)) return ["Share not ready", "neutral"];
  if (files.every((f) => f.checked)) return ["Files checked", "ok"];
  return files.some((f) => !f.saved) ? ["Backup needed", "warn"]
    : ["File check available", "neutral"];
}

function remoteSignerStatus(files) {
  if (files.every((f) => f.reported && f.checked)) return ["Reported checked", "neutral"];
  return [files.some((f) => f.reported) ? "Progress reported" : "Status not reported", "neutral"];
}

export function signerRecoveryStatus(s) {
  const files = [s.zec, s.sol].filter(Boolean);
  if (s.rosterUnknown) return ["Reading device…", "neutral"];
  if (files.some((f) => f.missing)) return ["Share missing", "bad"];
  return s.local ? localSignerStatus(files) : remoteSignerStatus(files);
}
