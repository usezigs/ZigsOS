// Read-only assessment. This module never reads, requests, changes, or reconstructs a secret.
import { PlanError } from "./wallet-plan-model.js";

export function assessLostDevice({ threshold, deviceCount, devices, lostIds = [] }) {
  if (!Number.isInteger(threshold) || !Number.isInteger(deviceCount)
    || threshold < 2 || threshold > deviceCount || deviceCount > 7 || !Array.isArray(devices)) {
    throw new PlanError("invalid_recovery_rule", "The wallet's verified approval rule is required.");
  }
  const lost = new Set(lostIds.map(String)), unique = new Map();
  for (const device of devices) {
    const id = String(device.id);
    if (!/^[1-7]$/.test(id) || Number(id) > deviceCount) {
      throw new PlanError("invalid_recovery_device", "A device does not belong to this approval rule.");
    }
    const previous = unique.get(id);
    unique.set(id, { id, available: !lost.has(id) && device.available === true && device.verified === true
      || previous?.available === true, checkedBackup: device.checkedBackup === true || previous?.checkedBackup === true,
    reportedBackup: device.reportedBackup === true || previous?.reportedBackup === true });
  }
  if ([...lost].some((id) => !/^[1-7]$/.test(id) || Number(id) > deviceCount)) {
    throw new PlanError("invalid_recovery_device", "A lost-device selection is invalid.");
  }
  const available = [...unique.values()].filter((d) => d.available).length;
  const checkedRestores = [...unique.values()].filter((d) => !d.available && d.checkedBackup).length;
  const reportedOnly = [...unique.values()].filter((d) => !d.available && !d.checkedBackup && d.reportedBackup).length;
  const enough = available >= threshold;
  return { readOnly: true, threshold, deviceCount, available, checkedRestores, reportedOnly,
    missingForThreshold: Math.max(0, threshold - available),
    status: enough ? "remaining-threshold" : available + checkedRestores >= threshold
      ? "restore-required" : "insufficient-known-options",
    canOfferExistingProcedure: enough,
    heading: enough ? "Enough selected devices remain" : "Recovery needs more verified shares",
    message: enough
      ? "Use the existing verified recovery or device-change procedure. The wallet still requires its normal approvals."
      : "Restore a valid share backup with its passphrase, or recover access to another authorized device. The approval threshold cannot be lowered.",
    caveat: "This is a read-only check based on the selected devices. A reported backup is not a checked file or a restored share.",
  };
}
