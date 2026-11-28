// Recovery has a direct destination, using the existing export/check/restore handlers.
import { state, ui } from "./app-state.js";
import { el } from "./app-dom.js";
import { icon, sculptedIcon } from "./app-icons.js";
import { localSeats } from "./app-seats.js";
import { sec } from "./app-keystore.js";
import { Z } from "./app-engine.js";
import { seatCheck } from "./app-dkg.js";
import { guidedState } from "./app-guided-setup.js";
import { deviceRosterKnown, deviceRosterReadNotice } from "./app-setup.js";
import { seatBackedUp } from "./util.js";
import { recoveryFileStatus } from "./security-dashboard-model.js";
import { openBackup, openBackupCheck, restore, restoreProgressNote } from "./app-backups.js";
import { openZigsLesson } from "./app-how-zigs-works.js";
import { focusAfter, render } from "./app-loop.js";

export const RECOVERY_FILE_TIMING = "Encrypted files ask for their passphrase so you can review the contents before restoring. A supported unencrypted file can start restoring as soon as you select it.";

export function recoveryFilesWorkspace() {
  const go = tab => { ui.tab = tab; focusAfter("panel-" + tab, true); render(); };
  const file = el("input", { id: "restore-recovery-page", type: "file", hidden: true, accept: ".zigsbackup,.json,application/json",
    onchange: event => { const selected = event.target.files?.[0]; event.target.value = ""; if (selected) void restore(selected); } });
  const button = (label, run, { disabled = false, glyph, ...attrs } = {}) =>
    el("button", { type: "button", class: "btn", disabled, onclick: run, ...attrs },
      glyph ? icon(glyph) : null, label);
  const seats = state.g && state.gid ? localSeats() : [];
  const progress = Z && state.wallet && seats.length ? guidedState().backups : [];
  const rosterKnown = deviceRosterKnown();
  const rosterNotice = state.g ? deviceRosterReadNotice("panel-recovery-files") : null;
  return el("section", { class: "page business-workspace recovery-files-workspace", id: "panel-recovery-files",
    "data-key": "panel-recovery-files", tabindex: "-1" },
    el("header", { class: "business-page-title" }, sculptedIcon("restore"),
      el("div", {}, el("h1", {}, "Recovery"), el("p", { class: "small muted" },
        "Save or check one recovery file per device for Zcash and Solana. Restore a device or account from a backup."))),
    restoreProgressNote(),
    file,
    el("section", { class: "live-recovery-intro" }, el("h2", {}, "Keep your recovery plan ready"),
      el("p", {}, state.g ? state.g.name + " · " + state.g.t + " of " + state.g.n + " signing devices required."
        : "Open a wallet to review its device shares, or restore from a recovery file."),
      el("p", { class: "small muted", id: "restore-file-scope" },
        "A device file applies to its original wallet and device. Messaging and Business access backups recover their own records. The wallet’s approval rule still applies.",
        seats.length ? " Check recovery file verifies a saved copy." : null),
      el("p", { class: "small muted", id: "restore-file-guidance" }, RECOVERY_FILE_TIMING),
      el("div", { class: "row-actions" }, button("Restore from a file", () => file.click(),
        { glyph: "restore", "aria-describedby": "restore-file-scope restore-file-guidance" }),
        state.g ? null : button("Review signing devices", () => go("recovery"))),
      button("Try a device loss example", () => openZigsLesson("recovery"),
        { class: "btn ghost", "aria-haspopup": "dialog", "data-key": "recovery-device-loss-lesson" })),
    el("section", { class: "business-content" }, el("h2", {}, "Device shares in this browser"),
      rosterNotice,
      !rosterKnown && seats.length ? el("p", { class: "small muted" },
        "The devices shown are from the last available records.") : null,
      seats.length ? seats.map(id => {
        const held = sec(state.gid, id), backup = progress.find(item => item.seat === id);
        const hasShare = !!held?.keyPackage;
        const hasSol = !!(held?.sol?.keyPackage && held.sol.solSeed && held.sol.groupKey);
        const checked = !!backup?.zecChecked, saved = !!held && seatBackedUp(held);
        const label = state.seats[id]?.name;
        const target = label ? label + ", device " + id : "device " + id;
        return el("section", { class: "business-record" }, el("div", {},
          el("strong", {}, (label || "Device") + " · " + id),
          el("p", { class: "small muted" }, "Zcash · " + recoveryFileStatus({ has: hasShare, checked, saved, restored: !!held?.restored }, true)),
          el("p", { class: "small muted" }, hasSol ? "Zcash + Solana · one encrypted file" : "Zcash only · save a new file after adding Solana"),
          hasSol ? el("p", { class: "small muted" }, "Solana · " + recoveryFileStatus({ has: true, checked: !!backup?.solChecked, saved: !!held.sol.backupSaved, restored: !!held.sol.restored }, true)) : null),
          button("Save recovery file", () => openBackup(id),
            { glyph: "download", disabled: !hasShare || !Z, "aria-label": "Save recovery file for " + target }),
          button("Check recovery file", () => openBackupCheck(id, "device"),
            { glyph: "search", disabled: !hasShare || !Z || seatCheck(id) !== true,
              "aria-label": "Check recovery file for " + target }));
      }) : rosterNotice ? null : el("p", { class: "business-empty", role: "status" }, !state.g
        ? "No wallet selected." : rosterKnown
          ? "This browser has no local signing devices for this wallet."
          : "Reading device records…"),
      state.g && rosterKnown && !rosterNotice && !seats.length ? el("p", { class: "small muted" },
        "To save or check a file, open this wallet in the browser that holds the device’s signing share. "
        + "To recover a device here, use Restore from a file.") : null,
      state.g ? el("p", { class: "small muted" },
        "One file includes both chains when their shares are ready here. Save a new file after adding Solana. Existing separate files still work. Security shows reports from other devices.") : null,
      state.g ? button("View recovery status in Security", () => go("recovery")) : null));
}
