// Mainnet share concentration stays visible independently of the local setup acknowledgement.
import { state, ui } from "./app-state.js";
import { el } from "./app-dom.js";
import { sec } from "./app-keystore.js";
import { localSeats } from "./app-seats.js";
import { seatCheck } from "./app-dkg.js";
import { canWriteAs, signedMode } from "./app-filter.js";
import { focusAfter, render } from "./app-loop.js";
import { icon } from "./app-icons.js";
import { positionOverviewPopover } from "./overview-popover.js";
import {
  allowMainnetLocalDevices, localDeviceRisk, mainnetLocalDevicesAllowed,
} from "./local-devices.js";

export function localDevicesWarning(g = state.g, { compact = false } = {}) {
  if (!g || g.id !== state.gid) return null;
  const ready = !!state.wallet && state.seatsLoaded
    && (!signedMode(g.id) || state.seatsSettled) && !state.pending && !g.shapeMoved;
  const shares = localSeats().map((id) => ({ id, has: !!sec(g.id, id)?.keyPackage,
    verified: ready && seatCheck(id) === true && canWriteAs(id) }));
  const risk = localDeviceRisk(g, shares);
  const oneApproval = compact && g.network === "mainnet" && g.t === 1
    && shares.some(share => share.has && share.verified);
  if (!risk && !oneApproval) return null;
  const canApprove = risk?.canApproveZcash || oneApproval;
  const kind = canApprove ? "threshold" : "shared";
  const details = risk
    ? risk.held + " distinct shares are stored together. This wallet requires " + risk.required
      + " to approve. These shares do not provide separate-device protection."
    : "One signing share on this browser meets the wallet’s one-approval rule.";
  const note = el("div", { class: "local-devices-warning", role: "note",
    "data-local-devices-warning": compact ? null : kind },
  el("strong", {}, canApprove ? "This browser can approve Zcash payments by itself."
    : risk.held + " Zcash signing shares are held in this browser."),
  el("p", {}, details + " Keep each share’s recovery file and its separate passphrase safe."));
  if (!compact) return note;
  note.id = "wallet-device-warning-" + g.id;
  note.classList.add("overview-detail-popover", "wallet-device-warning-popover");
  const label = canApprove ? "This browser can approve Zcash payments alone" : "Several signing shares are stored in this browser";
  const trigger = el("button", { class: "icon-btn wallet-device-warning", type: "button",
    "aria-label": "Wallet device warning · " + label,
    popovertarget: note.id, title: label }, icon("security"));
  positionOverviewPopover(trigger, note);
  return el("div", { class: "wallet-warning-control", "data-local-devices-warning": kind }, trigger, note);
}

const cancelLocalDevices = () => {
  ui.localDevicesReview = null; ui.localDevicesError = "";
  focusAfter("review-mainnet-local-devices", true); render();
};

export function mainnetLocalDevicesChoice(g, disabled, nextSeat) {
  if (mainnetLocalDevicesAllowed(g)) return null;
  if (ui.localDevicesReview !== g.id) return el("button", {
    class: "btn", type: "button", disabled, "data-key": "review-mainnet-local-devices",
    onclick: () => {
      ui.localDevicesReview = g.id; ui.localDevicesError = "";
      focusAfter("cancel-mainnet-local-devices", true); render();
    },
  }, "Review single-browser mainnet setup");
  const enable = () => {
    if (disabled || state.gid !== g.id || state.g?.network !== "mainnet") return;
    try {
      allowMainnetLocalDevices(state.g); ui.localDevicesReview = null;
      focusAfter("play-device-" + nextSeat, true); render();
    } catch (e) {
      ui.localDevicesError = e.message; render();
    }
  };
  return el("section", { class: "local-devices-choice", "aria-labelledby": "local-devices-title" },
    el("h3", { id: "local-devices-title" }, "Keep mainnet shares in one browser?"),
    el("p", {}, "This wallet requires " + g.t + " of " + g.n + " signing shares. "
      + "Each device you set up here adds one share. Once this browser holds " + g.t
      + ", it can approve real mainnet payments by itself."),
    el("p", {}, "A passkey protects storage. Shares kept together still depend on this browser."),
    el("p", {}, "This choice applies only to this wallet in this browser."
      + " Keep a recovery file and separate passphrase for every share."),
    ui.localDevicesError ? el("p", { role: "alert", class: "small bad" },
      ui.localDevicesError) : null,
    el("div", { class: "row-actions" },
      el("button", { class: "btn", type: "button", "data-key": "cancel-mainnet-local-devices",
        onclick: cancelLocalDevices }, "Keep devices separate"),
      el("button", { class: "btn primary", type: "button", disabled,
        onclick: enable }, "Allow multiple shares in this browser")));
}
