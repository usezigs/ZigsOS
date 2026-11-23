// Recovery has a direct destination, using the existing export/check/restore handlers.
import { state, ui } from "./app-state.js";
import { el } from "./app-dom.js";
import { sculptedIcon } from "./app-icons.js";
import { localSeats } from "./app-seats.js";
import { sec } from "./app-keystore.js";
import { Z } from "./app-engine.js";
import { seatCheck } from "./app-dkg.js";
import { guidedState } from "./app-guided-setup.js";
import { seatBackedUp } from "./util.js";
import { openBackup, openBackupCheck, restore } from "./app-backups.js";
import { focusAfter, render } from "./app-loop.js";

export function recoveryFilesWorkspace() {
  const go = tab => { ui.tab = tab; focusAfter("panel-" + tab, true); render(); };
  const file = el("input", { type: "file", hidden: true, accept: ".zigsbackup,.json,application/json",
    onchange: event => { const selected = event.target.files?.[0]; event.target.value = ""; if (selected) void restore(selected); } });
  const button = (label, run, disabled = false) => el("button", { type: "button", class: "btn", disabled, onclick: run }, label);
  const seats = state.g && state.gid ? localSeats() : [];
  const progress = Z && state.wallet && seats.length ? guidedState().backups : [];
  return el("section", { class: "page business-workspace recovery-files-workspace", id: "panel-recovery-files",
    "data-key": "panel-recovery-files", tabindex: "-1" },
    el("header", { class: "business-page-title" }, sculptedIcon("key"),
      el("div", {}, el("h1", {}, "Recovery"), el("p", { class: "small muted" }, "Save, check and restore the shares held in this browser."))),
    file,
    el("section", { class: "live-recovery-intro" }, el("h2", {}, "Keep your recovery plan ready"),
      el("p", {}, state.g ? state.g.name + " · " + state.g.t + " of " + state.g.n + " signing devices required."
        : "Open a wallet to review its local shares, or restore an existing device from a recovery file."),
      el("p", { class: "small muted" }, "A backup restores its original device share. It does not replace other signers or lower the approval threshold."),
      el("div", { class: "row-actions" }, button("Restore a device", () => file.click()),
        button("Review signing devices", () => go("recovery")))),
    el("section", { class: "business-content" }, el("h2", {}, "Shares in this browser"),
      seats.length ? seats.map(id => {
        const held = sec(state.gid, id), backup = progress.find(item => item.seat === id);
        const hasShare = !!held?.keyPackage;
        const checked = !!backup?.zecChecked, saved = !!held && seatBackedUp(held);
        const label = state.seats[id]?.name;
        const target = label ? label + ", device " + id : "device " + id;
        return el("section", { class: "business-record" }, el("div", {},
          el("strong", {}, (label || "Device") + " · " + id),
          el("p", { class: "small muted" }, !hasShare ? "No completed Zcash share in this browser."
            : checked ? "Recovery file checked in this browser." : saved ? "File saved · check the copy you keep." : "No saved recovery file recorded here.")),
          button("Save recovery file", () => openBackup(id), !hasShare || !Z,
            { "aria-label": "Save recovery file for " + target }),
          button("Check recovery file", () => openBackupCheck(id, "zec"), !hasShare || !Z || seatCheck(id) !== true,
            { "aria-label": "Check recovery file for " + target }));
      }) : el("p", { class: "business-empty" }, "No signing shares from this wallet are held here. Files reported by other devices are shown separately in Security."),
      button("Open Security", () => go("recovery"))));
}
