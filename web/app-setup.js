import { mainnetSetup } from "./tor-setup-policy.js";
// The setup page: join, invite, safety and progress.
import { numberClash, usesV2 } from "./util.js";
import { showBanner, state, ui } from "./app-state.js";
import { linkView } from "./app-engine.js";
import { mySeatSecrets, passkeyProtected, protectionUnverified, requireSetupProtection, sec,
  setupProtectionReady } from "./app-keystore.js";
import {
  allDone, allSeated, isCreator, keysDiffer, localSeats, seatIds, seatMine, seatStage, STAGE_LABEL,
} from "./app-seats.js";
import { BROWSER_NOTE, inviteLink, senderNote } from "./app-links.js";
import { signedMode } from "./app-filter.js";
import {
  act, avatar, copyBtn, el, guard, nameField, netBadge, qrBox,
  seatLabel, secretQr,
} from "./app-dom.js";
import { mainnetLocalDevicesChoice } from "./app-local-devices.js";
import { mainnetLocalDevicesAllowed } from "./local-devices.js";
import { netName } from "./app-chain.js";
import {
  abortedText, confirmedBy, confirmSeats, confirmSeatsOf, groupVersion, holdsAllSeats,
  rejectedSeats, remoteAborts, safetyNo, SAVE_FAILED, saveFailed, stopSetup, takeSeat,
  verifiedCount,
} from "./app-dkg.js";
import { focusAfter, once, react, render } from "./app-loop.js";
import { activityLog } from "./app-wallet.js";
import { deviceProtection, offOf } from "./app-shell.js";
import { acceptPrivate, newWallet, plainOn, privateAvailability, privateDisclosure, privatePlanned,
  SOL_DISCLOSURE, sol, recheckPrivateSetup, solError, solLoad, solLoading, solOn, solPlanned,
  canRetrySolLoad, recheckSolService, solRetry, solServed, solSetup,
} from "./app-sol.js";
import { quickCode, setupStage } from "./setup-model.js";
import { RAIL_ORDER, railStage, SETUP_RAIL, setupHeader } from "./setup-wizard.js";
import { securityExplanation, tutorialDiagram, tutorialProgress } from "./app-tutorial.js";
import { beginGuided, completeGuided, guidedState, pauseGuided,
  retryGuidedReports, reviewGuided } from "./app-guided-setup.js";
import { openGroup, retrySeatRead } from "./app-groups.js";
import { openBackup, openBackupCheck, restore } from "./app-backups.js";
import { RECOVERY_FILE_TIMING } from "./app-recovery-files.js";
import { icon, sculptedIcon } from "./app-icons.js";
import { walletMark, walletReveal, walletRevealPending } from "./app-wallet-art.js";
import { milestoneMark } from "./approval-visualization.js";
import { onboardingCue } from "./onboarding-visuals.js";

// Invitation display and its pending clipboard request live only in this setup view.
let setupQr = null, setupCopy = null;
export const closeSetupQr = () => { setupQr = null; setupCopy = null; };
function currentSetupInvite(invite) {
  if (invite.gid !== state.gid || invite.tab !== ui.tab || !state.g || ui.menu
    || !deviceRosterKnown() || state.sid || state.cid || state.contact != null
    || ui.backup || ui.restore || ui.newChat || invite.seat && state.seats[invite.seat]) return false;
  const f = guidedState();
  return f.index === 1 && !f.blocked && (f.review === null || f.review === 1)
    && localSeats().length > 0 && invite.link === inviteLink(invite.gid)
    && (invite.copy !== "message" || invite.text === inviteMessage(invite.link));
}
function openSetupQr(invite, opening = null) {
  if (!currentSetupInvite(invite)) return;
  setupCopy = null;
  setupQr = { invite, opening };
  render();
}
function prepareSetupCopy(invite, button) {
  if (!button.isConnected || !currentSetupInvite(invite)) return null;
  const focused = document.activeElement, key = focused?.dataset?.key;
  const stillFocused = () => key ? document.activeElement?.dataset?.key === key : document.activeElement === focused;
  setupCopy = invite;
  return (copied) => {
    if (setupCopy !== invite) return false;
    setupCopy = null;
    if (!currentSetupInvite(invite)) return false;
    if (copied) return true;
    if (!stillFocused()) return false;
    openSetupQr(invite, stillFocused);
    return true;
  };
}
export function setupQrDialog() {
  const invite = setupQr?.invite ?? setupCopy;
  if (!invite) return null;
  if (!currentSetupInvite(invite) || setupQr?.opening && !setupQr.opening()) {
    if (setupQr && invite.gid === state.gid && invite.tab === ui.tab && invite.seat
      && deviceRosterKnown() && state.seats[invite.seat]) {
      focusAfter(allSeated() ? "wallet-entry-title" : "setup-connect-title", true);
    }
    closeSetupQr(); return null;
  }
  if (!setupQr) return null;
  setupQr.opening = null;
  const { link, copy, text, seat } = invite;
  const titleId = copy ? "setup-manual-invitation-title" : "setup-qr-title";
  const linkAction = copy ? null : copyBtn(link, "Copy invitation link", "btn", null, icon,
    (button) => prepareSetupCopy({ ...invite, copy: "link", text: link }, button));
  linkAction?.setAttribute("data-key", "setup-qr-copy-link");
  return el("section", { class: "dialog setup-qr-dialog", role: "dialog", "aria-modal": "true",
    "aria-labelledby": titleId, "aria-describedby": "setup-qr-warning" },
    el("div", { class: "card-head" }, el("h2", { id: titleId }, "Private setup invitation"),
      el("button", { class: "icon-btn", type: "button",
        "data-first-focus": copy ? null : "", onclick: () => { closeSetupQr(); render(); } },
        icon("close"), el("span", { class: "sr-only" }, "Close invitation QR code"))),
    el("div", { class: "setup-qr-instruction" },
      copy ? null : onboardingCue(el, "phone-invitation", "devices", "phone"),
      el("p", { class: "small muted", id: "setup-qr-warning" }, copy
        ? "Your browser could not copy automatically. Check the recipient before copying. "
          + "Send this only to the device or person you intend to join. Anyone with the link can read wallet information."
        : "Scan on your new device and open in its regular browser. "
          + "Share privately. Anyone with this code can read wallet information, interrupt setup, "
          + "or join an open slot. Keep it out of photos and public screens.")),
    linkAction,
    copy ? null : qrBox(link, "Private wallet invitation", 240),
    copy ? el("label", { class: "field" },
      copy === "message" ? "Select and copy the private invite message" : "Select and copy the private link",
      el("textarea", { class: "input secret-link", rows: copy === "message" ? "5" : "2",
        readonly: true, "data-key": "setup-manual-invitation", "data-first-focus": "",
        onfocus: (ev) => ev.currentTarget.select(),
        onclick: (ev) => ev.currentTarget.select() }, text)) : null,
    copy ? el("button", { class: "btn", type: "button", "aria-describedby": "setup-qr-warning",
      "data-key": "setup-select-invite", onclick: event => {
        if (!currentSetupInvite(invite)) return;
        const field = event.currentTarget.closest("section").querySelector("textarea");
        field.focus();
        field.select();
      } }, copy === "message" ? "Select entire message" : "Select entire link") : null,
    copy ? null : el("p", { class: "small muted setup-qr-wait", role: "status" },
      seat ? el("span", { class: "ring-dots", "aria-hidden": "true" }) : null, seat
      ? "Waiting for the next device to join. Keep this screen open."
      : "Keep this screen open. The setup roster updates after a device joins."));
}

export const deviceRosterKnown = () => !state.seatReadIssue
  && state.seatsLoaded && (!signedMode(state.gid) || state.seatsSettled);
const ROSTER_WAITING = "Join and invitation options appear after Zigs checks which device slots are open.";
const ROSTER_RETRY = "retry-device-records";

export function deviceRosterReadNotice(focusTarget = "wallet-entry-title") {
  const issue = state.seatReadIssue;
  if (!issue || issue.gid !== state.gid) return null;
  const retrying = issue.status === "retrying";
  const waiting = retrying && linkNow?.groups?.[issue.gid]?.open === false;
  return el("div", { class: retrying ? "callout" : "callout bad" },
    el("p", { id: "device-roster-read-status", role: retrying ? "status" : "alert" },
      retrying ? (waiting ? "Waiting for this wallet to reconnect…" : "Reading device records again…")
        : "Zigs could not read this wallet’s device records."),
    el("button", {
      class: "btn", type: "button", "data-key": ROSTER_RETRY,
      "aria-disabled": retrying ? "true" : null, "aria-describedby": "device-roster-read-status",
      "data-seat-read-focus": focusTarget, "data-seat-read-tab": ui.tab,
      onclick: () => retrySeatRead(issue),
    }, "Retry reading devices"));
}

const rosterStatus = () => state.seatReadIssue?.status === "failed"
  ? "Device records unavailable" : "Reading device records…";

/** Compact presentation of the same seat/check facts used by the existing setup cards. */
function setupDeviceStatus(f, phase = "connect", joining = false) {
  const mine = localSeats(), known = deviceRosterKnown();
  const shared = f.ownership === "shared";
  const open = known ? seatIds().find((i) => !state.seats[i]) : undefined;
  const sharedBrowser = mine.length > 1;
  const number = safetyNo(), confirmed = confirmedBy(number), complete = f.protocolReady && !f.blocked;
  const matched = i => mine.includes(i) ? !!number && sec(state.gid, i)?.confirmed === number
    : confirmed.includes(i);
  const connect = phase === "connect";
  const waiting = f.blocked || complete ? [] : seatIds().filter((i) => phase === "verify"
    ? !matched(i) : phase === "prepare" ? seatStage(i) < 5 : !state.seats[i]);
  const roleName = (i) => shared ? "Participant " + i : "Device " + i;
  const rowName = (i, here) => shared && here && !sharedBrowser ? "You" : roleName(i) + (here ? " · You" : "");
  return el("section", { class: "setup-wallet-status surface-quiet", "data-setup-phase": phase,
    "data-device-count": String(f.n) },
    el("div", { class: "setup-status-wallet" }, walletMark(state.g),
      el("div", {}, el("h3", {}, state.g.name), el("p", { class: "small muted" },
          "Any " + state.g.t + " of " + f.n + " devices · Zcash " + (state.g.network || "testnet")
            + (f.solWanted ? (state.g.network === "mainnet" ? " · Solana mainnet" : " · Solana Devnet") : "")))),
    !known || waiting.length ? el("p", { class: "setup-waiting-label small muted" },
      !known ? rosterStatus() : "Waiting for " + waiting.map((i) =>
        roleName(i) + (state.seats[i]?.name ? " (" + state.seats[i].name + ")" : "")).join(", ")) : null,
    el("ul", { class: "setup-device-list", "aria-label": shared ? "Wallet participants" : "Participating devices" }, seatIds().map((i) => {
      const here = mine.includes(i), target = joining && i === open, seated = !!state.seats[i];
      const stage = seatStage(i);
      const pending = known && !f.blocked && !complete && (target || here && (phase === "connect"
        || phase === "verify" && !matched(i) || phase === "prepare" && stage < 5));
      const status = !known ? state.seatReadIssue ? seated ? "Last read" : "Status unverified"
        : "Reading device details…"
        : !seated ? target ? "This device · Not joined" : "Waiting to join"
        : phase === "verify" ? here ? matched(i) ? "Confirmed here" : "Compare and confirm here"
          : matched(i) ? "Match reported by device" : "Awaiting device report"
          : complete ? "Wallet checked" : stage === 5 ? "Zcash address checked"
            : stage >= 3 ? "Preparing wallet" : "Joined";
      const checked = known && seated && !f.blocked && (connect
        || (phase === "verify" ? matched(i) : complete || stage === 5));
      return el("li", { class: "setup-device-row" + (here || target ? " active-device" : "")
        + (pending ? " setup-device-pending" : ""),
      "data-device-seat": String(i), "data-device-role": i === 1 ? "initiator" : "joiner",
      "data-setup-device-checked": checked ? "" : null,
      "data-motion-watch": connect ? "setup-device:" + i : null,
      "data-motion-value": connect ? known ? seated ? "on" : "off" : "unknown" : null },
      el("span", { class: "setup-device-mark", "data-motion-mark": connect ? "" : null, "aria-hidden": "true" },
        checked ? connect ? milestoneMark("setup") : icon("check")
          : icon(shared ? "people" : here ? "browser" : "devices")),
      el("div", {}, el("strong", {}, rowName(i, here)),
        el("span", { class: "small muted setup-device-label" + (state.seats[i]?.name ? "" : " setup-device-label-generic"),
          title: state.seats[i]?.name || null }, state.seats[i]?.name
          || (!known ? "Checking device" : here ? "This browser" : seated ? "Device joined" : "Open place"))),
      el("span", { class: "small setup-device-state" }, status));
    })),
    el("p", { class: "small muted" }, phase === "verify"
      ? "Confirm on each actual device. A device’s reported confirmation does not replace your comparison."
      : complete ? sharedBrowser
        ? "This browser holds " + mine.length + " of " + f.n
          + " signing shares. They do not provide separate-device protection."
        : "Wallet checks are complete. Your approval rule applies to every payment."
        : (sharedBrowser ? "This browser holds " + mine.length + " of " + f.n
          + " signing shares. Shares in one browser do not provide separate-device protection. Keep Zigs open until setup finishes."
          : "Device labels show participation, not identity or live connectivity. Use separate physical devices. Every device must keep Zigs open until setup finishes.")
          + (f.solWanted && bothParts() ? " " + BOTH_OPEN : "")));
}

const guideAct = (fn) => () => { try { fn(); } catch (e) { showBanner("bad", e.message); } render(); };
function walletDiagram(kind, extra = {}) {
  return tutorialDiagram(kind, { walletName: state.g?.name || "Your shared wallet", rule: state.g,
    devices: seatIds().map((i) => state.seats[i] ? seatLabel(i) : "Device " + i), ...extra });
}


// Document-local presentation memory: show backup options before the wallet creation animation.
const revealAfterBackup = new Set();

function backupReadyForReveal(f) {
  const local = f.backups.filter((b) => b.local);
  const saved = !local.length || local.every((b) => b.zecSaved && (!b.solRequired || b.solSaved));
  return saved || revealAfterBackup.has(state.gid);
}

function continueAfterReveal(f) {
  if (!f.protocolReady) return;
  if (mainnetSetup()) {
    guideAct(() => { completeGuided(state.gid); openGroup(null); })();
    return;
  }
  guideAct(finishSetupPresentation)();
}

function proceedToRevealOrFinish(f) {
  if (walletRevealPending(state.g) && !revealAfterBackup.has(state.gid)) {
    revealAfterBackup.add(state.gid);
    render();
    return;
  }
  continueAfterReveal(f);
}

/** One presentation shell from joining through local backup checks. No readiness value here
 * is an input to the ceremony or any payment authorization. */
export function guidedSetupView(notices = []) {
  const facts = guidedState();
  const no = safetyNo();
  const localCheckNeeded = safetyOpen() && confirmSeatsOf().some((i) => sec(state.gid, i).confirmed !== no);
  const current = localCheckNeeded ? { ...facts, index: 2, stage: "Verify" } : facts;
  const f = { ...current, review: current.review > current.index ? null : current.review };
  const at = f.review ?? f.index;
  const rosterKnown = deviceRosterKnown();
  const noSlot = rosterKnown && !localSeats().length && seatIds().every((i) => !!state.seats[i]);
  const progress = f.blocked || noSlot ? ""
    : f.index === 2 ? "Compare the safety number on the devices."
      : f.complete ? "Your wallet is ready."
        : f.index === 1 && rosterKnown ? f.seated + " of " + f.n + " devices joined."
          : f.index === 3 ? "The devices are preparing your wallet." : "";
  // Present the verified wallet identity in every setup mode, without replacing
  // an outstanding local safety comparison or a blocked setup state.
  const observing = f.review === null && !noSlot && !f.blocked;
  const ready = observing && f.complete && !localCheckNeeded;
  const revealReady = ready && backupReadyForReveal(f);
  const motionValue = observing ? revealReady ? "on" : "off" : "unknown";
  const revealLabel = mainnetSetup() ? "Finish setup" : "Open wallet";
  const reveal = revealReady ? walletReveal(state.g, () => continueAfterReveal(f),
    setupCompletionGlow(), revealLabel) : null;
  const exit = () => {
    try { pauseGuided(); } catch (e) { showBanner("bad", e.message); }
    openGroup(null); render();
  };
  const review = (i) => guideAct(() => reviewGuided(i === f.index ? null : i))();
  if (reveal) return el("div", { class: "page guided-setup wallet-reveal-page", "data-key": "wallet-entry-title", "data-onboarding-status": progress,
    "data-motion-watch": "setup", "data-motion-value": motionValue,
    tabindex: "-1", role: "region", "aria-label": "Wallet setup for " + state.g.name }, ...notices,
    el("header", { class: "wallet-reveal-nav" }, el("span", { class: "small muted" }, state.g.name),
      el("button", { class: "btn ghost", type: "button", onclick: exit }, "Save and exit")),
    f.storageIssue ? el("div", { class: "callout bad", role: "alert" }, f.storageIssue) : null,
    deviceRosterReadNotice(), saveFailedCard(), reveal);
  const body = noSlot ? guidedExistingDevice(f)
    : f.review !== null && f.review < f.index ? guidedExplanation(at, f)
    : f.complete ? guidedReady(f)
    : at === 1 ? guidedConnect(f) : at === 2 ? guidedVerify(f)
      : at === 3 ? guidedPrepare(f) : at === 4 ? guidedBackups(f) : guidedExplanation(0, f);
  const sharedStatus = f.review === null && !f.complete && at >= 1 && at <= 4 && (at !== 3 || localSeats().length > 1);
  const phase = ["plan", "connect", "verify", "prepare", "backup"][at];
  return el("div", { class: "page guided-setup", "data-key": "guided-setup",
    "data-motion-watch": "setup", "data-motion-value": motionValue,
    "data-onboarding-status": progress,
    "data-enrollment-phase": f.complete ? "complete" : phase },
    ...notices,
    setupHeader(el, state.g, f.solWanted, exit),
    tutorialProgress(f.index, f.review, review, undefined,
      { unprotected: f.index >= 1 && setupProtectionReady() && !passkeyProtected()
        && !protectionUnverified() }),
    f.index >= 1 && f.index <= 3 && !f.blocked ? guidedConnectionNotice() : null,
    deviceRosterReadNotice(),
    f.storageIssue ? el("div", { class: "callout bad", role: "alert" }, f.storageIssue) : null,
    f.blocked ? el("div", { class: "callout bad", role: "alert", tabindex: "-1",
      "data-key": "stop-setup" },
      "Setup stopped at " + railStage(f.index).name + ". " + f.blocked,
      stopReports(),
      el("p", { class: "small" }, "Stop here. Do not send funds or continue with mismatched devices. "
      + "After checking the cause with all devices, create a new wallet if the safety number or address differs."),
      newWalletButton()) : null,
    saveFailedCard(),
    sharedStatus ? el("div", { class: "setup-live-layout" },
      el("div", { class: "setup-live-actions" }, body),
      el("aside", { class: "setup-continuity", "aria-label": "Setup device progress" },
        setupDeviceStatus(f, phase, phase === "connect" && !localSeats().length))) : body,
    f.complete && f.review === null ? null
      : el("p", { class: "small faint guided-footnote" }, "Device names help recognition. Compare the actual safety number to verify the devices."));
}

function setupCompletionGlow() {
  return el("span", { class: "setup-completion-glow", "data-motion-mark": "", "aria-hidden": "true" },
    el("span", { class: "setup-completion-sparks" },
      Array.from({ length: 10 }, () => el("i", {}))));
}

function guidedExplanation(index, f) {
  if (index === 2 && safetyOpen()) return el("section", { class: "guided-card" },
    safetyCard(true), el("button", { class: "btn primary", type: "button",
      onclick: guideAct(() => reviewGuided(null)) }, "Return to current step"));
  const explanations = [
    ["Your wallet, protected together", "shares", "All " + f.n + " devices take part in initial setup. "
      + (state.g.t === f.n ? "Every device must take part in each payment."
        : "Afterwards, any " + state.g.t + " can authorize a payment.")
      + (f.n === 3 && state.g.t === 2 ? " The reserve is a normal Zigs device that must connect when needed." : "")],
    ["Connect independent devices", "connect", "Open the private setup link on separate physical devices. Browser windows on one device are not independent signing devices."],
    ["Check the same safety number", "verify", "Compare all 30 digits on every device. A device label is not proof of who holds it. A mismatch must stop setup."],
    ["Prepare the wallet together", "prepare", "The existing wallet checks prepare Zcash first, then the requested Solana part. Revisiting this explanation never repeats a completed operation."],
    ["Keep each device recoverable", "backup", "Each file copies this device’s share. It needs its passphrase, and copying it does not create another independent device."],
  ];
  const [title, diagram, copy] = explanations[index];
  return el("section", { class: "card card-pad guided-card" }, el("h2", {}, title),
    securityExplanation(["device", "connect", "verify", "prepare", "backup"][index]),
    walletDiagram(diagram), el("p", {}, copy),
    el("button", { class: "btn primary", type: "button",
      onclick: guideAct(() => reviewGuided(null)) }, "Return to current step"));
}

function guidedConnect(f) {
  const known = deviceRosterKnown();
  const open = known ? seatIds().filter((i) => !state.seats[i]) : [];
  const mine = localSeats(), joining = !mine.length;
  const joinedHere = mine.length > 0 && !mine.includes(1);
  const shared = f.ownership === "shared", personal = f.ownership === "personal";
  const reserve = personal && f.n === 3 && state.g.t === 2 && f.seated === 2 && open.length === 1;
  const device = open[0];
  const firstDevicePending = joining && device === 1 && isCreator();
  if (!f.blocked && known && joining && device != null && !firstDevicePending && !mainnetSetup() && !globalThis.zigsFileSetup) {
    return ui.join.preview === state.gid
      ? el("div", { class: "guided-card setup-connect" }, joinCard(device, true, f))
      : invitationPreview(device, f);
  }
  const title = !known ? "Connect devices" : firstDevicePending ? "Finish connecting your first device"
    : joining ? "Connect this device" : reserve ? "Connect your reserve device"
    : shared ? "Invite the other participants"
    : joinedHere ? "This device has joined"
    : f.seated === 1 ? personal ? "Connect your second device" : "Connect the next device"
    : open.length === 1 ? "Connect the remaining device" : "Connect the remaining devices";
  const intro = !known
    ? "Zigs is checking the existing devices before offering a place in this wallet."
    : firstDevicePending ? "Your setup was saved. Connect this browser as the first device to continue."
    : joining ? "Give this device its own place in the wallet. Then compare the safety number together."
    : shared ? "Each participant joins from their own device. Share this invitation privately with the people who will approve payments."
    : reserve ? "Connect your third device and keep it open until setup finishes. Afterwards, store it separately and bring it online when you need its approval."
    : joinedHere ? "Keep Zigs open while the remaining devices join. Then compare the safety number together."
    : null;
  return el("section", { class: "guided-card setup-connect" },
    el("h2", { "data-key": "setup-connect-title", tabindex: "-1" }, title),
    intro ? el("p", { class: "setup-phase-intro muted" }, intro) : null,
    !known && !state.seatReadIssue ? el("p", { class: "small muted" }, ROSTER_WAITING) : null,
    open.length && !f.blocked ? el("div", { class: "setup-action-column" },
      joining ? joinCard(device, true) : inviteCard(open.length, true, personal ? device : null)) : null,
    demoDevices(open, known),
    f.solWanted && solError ? el("p", { class: "small muted", role: "status" },
      "Solana setup is waiting for service availability. You can keep connecting your devices.") : null);
}

function enrollmentFacts(f) {
  const { n, t } = state.g;
  const solana = privatePlanned() ? "Private Solana Mainnet" : "Solana Mainnet";
  const network = netName(state.g) === "mainnet"
    ? "Zcash Mainnet" + (f.solWanted ? " · " + solana : "")
    : "Zcash Testnet" + (f.solWanted ? " · Solana Devnet" : "");
  const approval = t === n ? "All " + n + " devices must approve" : "Any " + t + " of " + n + " devices can approve";
  return { network, approval };
}

function invitationPreview(seat, f) {
  const gid = state.gid, { name } = state.g;
  const creatorDevice = state.seats[1]?.name;
  const { network, approval } = enrollmentFacts(f);
  const facts = [
    ["Network", network],
    ["Payment approval", approval],
    creatorDevice ? ["Device that started setup", creatorDevice] : null,
  ].filter(Boolean);
  return el("section", { class: "guided-card setup-connect setup-invitation-preview",
    "aria-labelledby": "setup-invitation-title" },
  el("div", { class: "setup-invitation-heading" }, sculptedIcon("devices"),
    el("h2", { id: "setup-invitation-title", tabindex: "-1", "data-key": "setup-invitation-title" },
      "You’re invited to join " + name)),
  el("dl", { class: "setup-invitation-facts" }, facts.map(([label, value]) =>
    el("div", {}, el("dt", {}, label), el("dd", {}, value)))),
  el("p", { class: "muted setup-invitation-role" },
    "This device will hold signing access and can help approve payments. Continue on the device you intend to use. You’ll compare a safety number with the other devices."),
  el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "button",
    "data-key": "setup-review-invitation", onclick: () => {
      if (state.gid !== gid || !deviceRosterKnown() || localSeats().length || state.seats[seat]) return;
      ui.join.preview = gid;
      focusAfter("setup-join-title", true); render();
    } }, "Continue to device setup")));
}

function guidedExistingDevice(f) {
  const input = el("input", { type: "file", hidden: true,
    accept: ".zigsbackup,.json,application/json", onchange: (ev) => {
      const file = ev.target.files[0]; ev.target.value = "";
      if (file) restore(file);
    } });
  return el("section", { class: "guided-card setup-existing-device" },
    el("h2", {}, "Every device slot is taken"),
    el("p", { class: "setup-phase-intro muted" }, "To continue setup, open this wallet in the browser where a device already joined."),
    el("p", { class: "small muted", id: "setup-existing-device-recovery" },
      "To restore that device’s signing access here, choose its saved recovery file. " + RECOVERY_FILE_TIMING),
    input,
    el("div", { class: "row-actions" },
      el("button", { class: "btn", type: "button", "data-key": "setup-recover-access",
        "aria-describedby": "setup-existing-device-recovery", onclick: () => input.click() },
        icon("restore"), "Recover access"),
      f.protocolReady && !mainnetSetup() && !globalThis.zigsFileSetup
        ? el("button", { class: "btn", type: "button", onclick: guideAct(finishSetupPresentation) }, "Open Overview") : null));
}

function guidedVerify(f) {
  return el("section", { class: "guided-card setup-verification" },
    el("div", { class: "setup-action-column" }, safetyCard(true),
      f.blocked || !safetyNo() || ui.mismatchAsk === state.gid ? null
        : el("p", { class: "small muted", role: "status" }, verificationWaiting())));
}

function verificationWaiting() {
  const no = safetyNo();
  const local = confirmSeatsOf().filter((i) => sec(state.gid, i).confirmed !== no);
  if (local.length) return "Confirm here for " + local.map(i => "device " + i).join(", ")
    + " after comparing the number on every device. "
    + "A remote report cannot replace your confirmation here.";
  const waiting = seatIds().filter((i) => !confirmedBy(no).includes(i));
  return waiting.length ? "Waiting for " + waiting.map(seatLabel).join(", ")
    + " to confirm. Every device must confirm before wallet preparation starts."
    : "Every device reported a matching number. Preparation continues automatically after the existing local checks.";
}

function preparationWaiting(c, f) {
  const stage = c.d < c.n ? 4 : c.ver < c.n ? 5 : null;
  if (stage) return "Waiting for " + seatIds().filter((i) => seatStage(i) < stage)
    .map(seatLabel).join(", ") + (stage === 4 ? " to finish Zcash preparation." : " to check the Zcash address.");
  if (f.solWanted && f.solStatus === "running" && sol) {
    const waiting = seatIds().filter((i) => !sol.ctl.docs?.soldone?.[i]);
    if (waiting.length) return "Waiting for " + waiting.map(seatLabel).join(", ") + " to finish Solana preparation.";
  }
  if (["stopped", "differs"].includes(f.solStatus)) return "The Zcash address checks are complete. Solana setup stopped.";
  return "Keep all devices connected until their requested chain checks are complete.";
}

function prepareCodeLine(stage, text) {
  const mark = stage === "done" ? "✓" : stage === "bad" ? "!" : stage === "now" ? "›" : "·";
  return el("span", { class: "prepare-code-line " + (stage || "wait") },
    el("span", { class: "prepare-code-mark", "aria-hidden": "true" }, mark),
    el("span", { class: "prepare-code-text" }, text));
}

function preparePill(stage, label) {
  const iconText = stage === "done" ? "✓" : stage === "bad" ? "!" : stage === "now" ? "…" : "·";
  const status = { done: "Complete", now: "In progress", bad: "Action needed" }[stage] || "Waiting";
  return el("span", { class: "prepare-pill " + (stage || "wait"), "aria-label": label + ": " + status },
    el("span", { class: "prepare-pill-mark", "aria-hidden": "true" }, iconText), label);
}

function prepareSolLines(f, summary, unavailable, solStopped, solStage) {
  const done = f.solReady ? f.n : summary?.keys ?? 0;
  const label = unavailable ? "solana.wait(service)"
    : solStopped ? "solana.stopped()" : "solana.prepare(" + done + "/" + f.n + ");";
  const detail = unavailable ? "Solana setup is waiting for service availability."
    + (f.zecReady ? " Your Zcash setup is saved." : "")
    : solStopped ? "Solana setup stopped. Review the existing checks before using Solana."
      : solKeyStep(summary)[1];
  return { code: prepareCodeLine(solStage, label), detail };
}

function privatePausedDetail(status, zecReady) {
  if (status === "checking") return "Checking Private Solana availability…";
  if (status === "denied") return "Sign in to check Private Solana availability.";
  if (status === "indeterminate") return "We couldn’t check Private Solana. Try again.";
  return zecReady ? "Zcash is ready. Private Solana is unavailable."
    : "Private Solana is unavailable on this server.";
}

function setupServiceRetry() {
  const status = ui.solServiceStatus;
  const unavailable = status === 404 || status === 503;
  const message = solError ? "Solana could not load in this browser."
    : unavailable ? "This server is not providing Solana setup."
    : status === "timeout" ? "The Solana connection check timed out."
    : status === 401 || status === 403 ? "Sign in to check Solana availability."
    : "Could not read the Solana configuration. Check your connection.";
  const retry = solError ? canRetrySolLoad() && solRetry
    : !globalThis.zigsTorWallet && recheckSolService;
  return el("div", { class: "setup-preparation-retry" },
    el("p", { class: "small muted" }, message + " Keep this wallet and its existing keys."),
    el("button", { class: "btn", type: "button", "data-key": "retry-sol-service",
      onclick: retry || (() => location.reload()) }, retry ? "Check Solana again" : "Reload to retry connection"));
}

function guidedPrepare(f) {
  if (f.solWanted && !sol && !privatePlanned()) solServed();
  const c = setupCounts(), [keyStage, keyText] = keyStep(c), [addressStage, addressText] = addrStep(c);
  const summary = solSetup();
  const unavailable = f.solWanted && !summary && (f.solStatus === "unavailable"
    || !privatePlanned() && !sol && ui.solServed === false);
  const unsupported = summary?.status === "unavailable";
  const solStopped = ["stopped", "differs"].includes(f.solStatus);
  const automatic = f.zecReady && f.solWanted && !f.solReady && !f.blocked
    && !unsupported && !unavailable && !solStopped && !state.g.movedTo
    && (f.solStatus === "running" || sec(state.gid, 1)?.solAuto === true);
  const solStage = solStopped || unsupported || unavailable ? "bad" : f.solReady ? "done"
    : automatic || f.solStatus === "running" ? "now" : "";
  const solInfo = f.solWanted ? prepareSolLines(f, summary, unavailable, solStopped, solStage) : null;
  const privateStatus = f.privateUnavailable ? privateAvailability() : null;
  const activeDetail = f.privateUnavailable ? privatePausedDetail(privateStatus, f.zecReady)
    : automatic && f.solStatus === "not started" ? "Solana setup starts automatically."
    : solStage === "now" || solStage === "bad" ? solInfo?.detail
    : addressStage === "now" || addressStage === "bad" ? addressText : keyText;
  const zcashOption = mainnetSetup() ? null : continueWithZcash(f, unsupported || unavailable);
  const privatePaused = f.privateUnavailable && f.zecReady && !f.blocked;
  return el("section", { class: "card card-pad guided-card setup-preparing setup-prepare-studio" },
    el("div", { class: "setup-prepare-console", "aria-hidden": "true" },
      el("div", { class: "setup-prepare-console-head" },
        el("span", { class: "setup-prepare-dot" + (f.blocked || privatePaused ? " bad" : "") }),
        el("span", { class: "setup-prepare-console-title" }, (privatePaused ? "Setup paused · " : "Preparing wallet · ") + state.g.t + " of " + c.n)),
      el("code", {},
        prepareCodeLine("done", "wallet.init(" + c.n + (c.n === 1 ? " device);" : " devices);")),
        prepareCodeLine(keyStage, "zcash.keygen(" + c.d + "/" + c.n + ");"),
        prepareCodeLine(addressStage, "zcash.verifyAddress(" + c.ver + "/" + c.n + ");"),
        solInfo ? solInfo.code : null)),
    el("div", { class: "setup-prepare-copy" },
      el("h2", {}, privatePaused ? "Zcash is ready" : "Preparing your wallet"),
      f.blocked || privatePaused ? null
        : el("p", { class: "small muted", role: "status" },
          automatic && f.n === 1 ? "Zcash is ready. Keep this page open." : preparationWaiting(c, f)),
      el("p", { class: "small muted", role: privatePaused ? "status" : null }, activeDetail)),
    el("div", { class: "setup-prepare-pills", "aria-label": "Preparation steps" },
      preparePill(keyStage, "Zcash keys"),
      preparePill(addressStage, "Address check"),
      f.solWanted ? preparePill(solStage, "Solana") : null),
    privatePaused ? el("div", { class: "wallet-reveal-actions" }, zcashOption,
      el("button", { class: "btn", type: "button", "data-key": "retry-private-setup",
        onclick: recheckPrivateSetup }, "Check Solana again"))
      : automatic ? null : zcashOption,
    unavailable && !f.privateUnavailable ? setupServiceRetry() : null,
    guidedSolConsent(f),
    el("details", { class: "setup-prepare-more" }, el("summary", {}, "Setup details"),
      automatic ? zcashOption : null,
      earlyZcashBackups(f),
      el("p", { class: "small muted" }, "Keep Zigs open on each device until checks finish. No fee funding is required for initial preparation."),
      safetyCard(), progressCard(false), seatsCard([])));
}

// Overview holds Send and Receive. A wallet whose Zcash part is checked must not wait for a
// Solana part that is slow, stopped or out of service: Overview shows that part as it sets up.
function continueWithZcash(f, unsupported) {
  if (f.blocked || !f.zecReady || !f.solWanted || f.solReady) return null;
  const stopped = ["stopped", "differs"].includes(f.solStatus);
  const proceed = el("button", { class: "btn primary", type: "button", "data-key": "guided-zcash-only",
    onclick: guideAct(() => finishSetupPresentation(true)) }, "Continue with Zcash");
  if (f.privateUnavailable) return proceed;
  const solState = unsupported ? "Solana is unavailable for this wallet."
    : stopped ? "Solana setup stopped." : "Solana is still in setup.";
  return el("section", { class: "surface-quiet guided-zcash-only" },
    el("h3", {}, "Zcash is ready. " + solState),
    el("p", { class: "small muted" }, "You can open Overview and use the verified Zcash address. "
      + (stopped || unsupported ? "SOL and USDC are unavailable here." : "Wait for Solana’s own address check before sending SOL or USDC here. " + BOTH_OPEN)),
    proceed);
}

function earlyZcashBackups(f) {
  if (!f.zecReady || !f.solWanted || f.solReady) return null;
  return el("section", { class: "surface-quiet guided-backup-device" },
    el("h3", {}, "Keep your Zcash progress recoverable"),
    el("p", { class: "small muted" }, "Your Zcash setup is saved. Saving a separate ZEC recovery file is optional while Solana waits. The file copies this share and needs its separate passphrase. Reopening it is an optional check."),
    f.backups.filter((b) => b.local).map((b) => guidedBackupRow({ ...b, solRequired: false })));
}

function guidedSolConsent(f) {
  if (f.blocked || !f.solWanted || !f.zecReady || f.solReady || f.solStatus !== "not started") return null;
  if (sec(state.gid, 1)?.solAuto === true) return null;
  if (!localSeats().includes(1)) return el("p", { class: "small muted" },
    "Waiting for " + seatLabel(1) + " to review the Solana service disclosure and start its existing setup.");
  const off = offOf({ pending: state.pending }, "why-guided-sol");
  return el("section", { class: "surface-quiet guided-sol-consent" },
    el("h3", {}, privatePlanned() ? "Prepare private Solana on mainnet" : "Prepare Solana Devnet in this wallet"),
    el("p", { class: "small" }, privatePlanned() ? (privateDisclosure() || []).join(" ") : SOL_DISCLOSURE),
    el("p", { class: "small muted" }, "Your Zcash setup is saved. This action uses the existing Solana setup checks and keeps your wallet keys. No public fee funding is needed during preparation."),
    el("button", { class: "btn primary", type: "button", ...off.attrs,
      disabled: !!off.attrs.disabled || !!solLoading && !sol,
      onclick: act(async () => {
        if (!sol) { await solLoad(); return; }
        await sol.add();
      }) }, sol ? "Accept and prepare Solana" : solLoading ? "Checking service…" : "Check Solana service availability"),
    off.note);
}

function guidedBackups(f) {
  return el("section", { class: "card card-pad guided-card setup-recovery-files" },
    el("div", { class: "setup-enrollment-heading" }, el("h2", {}, "Keep a way back in"),
      onboardingCue(el, "recovery-file", "devices", "download", "lock")),
    el("p", { class: "setup-phase-intro muted" }, "Recovery files are optional. Save an encrypted copy of each device’s share to help prepare for a lost device."),
    recoveryExplanation(), recoveryProgress(f),
    el("div", { class: "guided-backup-list" }, f.backups.map(guidedBackupRow)),
    el("details", { class: "setup-context" }, el("summary", {}, "How recovery files work"),
      securityExplanation("backup"), walletDiagram("backup")),
    reportIssueCard(f), overviewAfterSetup(f));
}

const savedFor = (b, chain) => b[chain + "Saved"] === true || b[chain + "Checked"] === true;
const checkedFor = (b, chain) => b[chain + "Checked"] === true;
function backupWords(b, chain) {
  if (checkedFor(b, chain)) return b.local ? "Saved and checked here"
    : "Saved and checked · reported by this device";
  if (savedFor(b, chain)) return b.local ? "Saved, not checked"
    : "Saved, not checked · reported by this device";
  return b.local ? "Not saved yet" : "No saved-file report from this device";
}

function recoveryExplanation() {
  return el("div", { class: "guided-recovery-copy" },
    el("p", {}, "Save one encrypted recovery file per device. It includes Zcash and, when ready on that device, Solana. Save a new file if you add Solana later. Saving and reopening files is optional; you can use Overview after the wallet is prepared."),
    el("p", { class: "small muted" }, "Each file needs its passphrase. Keep the file and passphrase separately. Copying one share does not create another independent device. Recovery still needs "
      + state.g.t + " usable independent shares. Saved payment recipients, general chats and private descriptions are not included in these files."));
}

function recoveryProgress(f) {
  const any = f.backups.filter((b) => savedFor(b, "zec") || savedFor(b, "sol")).length;
  const count = (chain) => f.backups.filter((b) => savedFor(b, chain)).length;
  return el("div", { class: "surface-quiet guided-recovery-progress", role: "status" },
    el("strong", {}, "Saved-file progress · " + any + " of " + f.n + " devices"),
    el("p", { class: "small" }, "ZEC: " + count("zec") + " of " + f.n + " devices saved or reported a file."
      + (f.solWanted ? " SOL: " + count("sol") + " of " + f.n + " devices saved or reported a file." : "")),
    el("p", { class: "small muted" }, any > 0 && any < f.n
      ? "This is partial backup progress. A file count is not a guarantee of recoverability; recovery needs " + state.g.t + " usable independent shares and their passphrases."
      : "Saved-file counts describe progress, not a guarantee of recoverability. Only reopening a file checks that copy; remote checks are reports from the other device."));
}

function guidedBackupRow(b) {
  const chains = b.solRequired ? ["zec", "sol"] : ["zec"];
  const one = (chain) => {
    const upper = chain.toUpperCase();
    return el("div", { class: "guided-backup-chain" },
      el("span", { class: "small" }, upper + " · " + backupWords(b, chain)));
  };
  return el("section", { class: "guided-backup-device surface-quiet" },
    el("h3", {}, el("span", { class: "setup-backup-device-mark", "aria-hidden": "true" }, String(b.seat).padStart(2, "0")),
      seatLabel(b.seat) + (b.local ? " · This browser" : " · Another device")),
    ...chains.map(one),
    b.local ? backupSaveButton(b, "device") : null,
    b.local ? el("details", { class: "optional-backup-check" },
      el("summary", {}, "Optional: check saved files"),
      el("p", { class: "small muted" }, "Reopen a saved file with its passphrase to check this copy without restoring or replacing any key shares."),
      el("div", { class: "row-actions" }, backupCheckButtons(b))) : null);
}

function backupSaveButton(b, chain, compact = false) {
  const label = "Save device backup";
  const statusId = "backup-status-" + b.seat + "-" + chain;
  const part = sec(state.gid, b.seat)?.sol;
  const includesSol = !!(part?.keyPackage && part.solSeed && part.groupKey);
  return el("button", { class: "btn" + (compact ? " compact-backup-save" : ""), type: "button",
    "aria-label": compact ? label : null, "aria-describedby": compact ? statusId : null,
    onclick: () => openBackup(b.seat) },
    compact ? [el("span", {}, label), el("span", { class: "small muted", id: statusId }, (includesSol ? "Zcash + Solana" : "Zcash"))] : label);
}
const backupCheckButtons = (b) => [el("button", {
  class: "btn", type: "button", onclick: () => openBackupCheck(b.seat, "device"),
}, "Check device recovery file")];
function compactBackupRow(b, check = false) {
  return el("section", { class: "compact-backup-device", "data-backup-seat": String(b.seat) },
    el("h3", {}, "Device " + b.seat),
    el("div", { class: "compact-backup-chains", "data-chains": "1" },
      check ? backupCheckButtons(b) : backupSaveButton(b, "device", true)));
}

function finishSetupPresentation(zcashOnly = false) {
  completeGuided(state.gid, { zcashOnly });
  ui.tab = "overview";
}

function overviewAfterSetup(f, receiving = false) {
  if (mainnetSetup()) return el("button", { class: "btn primary", type: "button", disabled: !f.protocolReady,
    onclick: () => proceedToRevealOrFinish(f) }, "Finish setup");

  return el("button", { class: receiving ? "btn" : "btn primary", type: "button", disabled: !f.protocolReady,
    onclick: guideAct(finishSetupPresentation) }, "Open Overview");
}

let skipRecoveryWarnGid = null;

function completionActions(f, local) {
  const need = (b) => !b.zecSaved || (b.solRequired && !b.solSaved);
  const next = local.find(need);
  const checked = local.length && local.every((b) => b.zecChecked && (!b.solRequired || b.solChecked));
  const proceed = () => { skipRecoveryWarnGid = null; proceedToRevealOrFinish(f); };
  if (!next) {
    return el("div", { class: "setup-completion-footer" },
      local.length ? el("p", { class: "setup-completion-saved", role: "status" }, icon("check"),
        "Recovery file saved" + (checked ? " and checked" : "")) : null,
      el("button", { class: "btn primary", type: "button", "data-key": "completion-open",
        "data-primary-action": "", disabled: !f.protocolReady, onclick: proceed }, "Continue"));
  }
  if (skipRecoveryWarnGid === state.gid) {
    return el("div", { class: "setup-completion-footer setup-skip-warning-wrap" },
      el("div", { class: "callout warn small setup-skip-recovery-warn", role: "alert" },
        icon("warning"), el("span", {}, "No recovery file saved yet. If this browser is cleared or"
          + " lost, you could lose access to this device’s signing share.")),
      el("div", { class: "row-actions" },
        el("button", { class: "btn primary", type: "button", "data-key": "completion-save",
          onclick: () => openBackup(next.seat) }, "Save recovery file"),
        el("button", { class: "btn", type: "button", "data-key": "completion-later",
          disabled: !f.protocolReady, onclick: proceed }, "Continue anyway")));
  }
  return el("div", { class: "setup-completion-footer" },
    el("button", { class: "btn primary", type: "button", "data-key": "completion-continue",
      "data-primary-action": "", disabled: !f.protocolReady,
      onclick: () => { skipRecoveryWarnGid = state.gid; focusAfter("completion-save", true); render(); } },
    "Continue"));
}

function guidedReady(f) {
  const local = f.backups.filter((b) => b.local);
  const localLabel = !local.length ? "No recovery file to check on this device."
    : local.every((b) => b.zecChecked && (!b.solRequired || b.solChecked))
      ? "All recovery files for this browser have been checked."
      : local.every((b) => b.zecSaved && (!b.solRequired || b.solSaved))
        ? "Recovery files saved on this browser. A file check is still optional."
        : "Save a recovery file for each signing share kept on this browser.";
  return el("section", { class: "guided-card setup-completion setup-completion-compact",
    "data-device-count": String(f.n) },
    el("section", { class: "setup-action-column setup-completion-actions surface-quiet" },
      el("h2", { "data-key": "setup-completion-title", tabindex: "-1" }, "Backup & recovery"),
      local.length > 1 ? el("p", { class: "callout warn" },
        "This browser holds " + local.length + " of " + f.n + " signing shares. "
        + "They do not provide separate-device protection.") : null,
      el("p", { class: "small muted" }, localLabel + " Keep recovery files and passphrases apart. "
        + "Each file restores one existing share."),
      el("div", { class: "compact-backup-list", "aria-label": "Backup shares on this browser" },
        local.map((b) => compactBackupRow(b))),
      el("div", { class: "setup-completion-details" },
        el("details", { class: "optional-backup-check setup-completion-checks" },
          el("summary", {}, "Optional: check saved files"),
          el("p", { class: "small muted" },
            "Reopen a saved file with its passphrase to check this copy without restoring or replacing any key shares."),
          local.map((b) => compactBackupRow(b, true))),
        el("details", { class: "setup-recovery-details" },
          el("summary", {}, "Recovery progress and limits"),
          recoveryExplanation(), recoveryProgress(f),
          el("div", { class: "guided-backup-list" },
            f.backups.filter((b) => !b.local).map(guidedBackupRow)),
          reportIssueCard(f))),
      completionActions(f, local)));
}

function reportIssueCard(f) {
  return f.reportIssue ? el("div", { class: "callout warn", role: "status" },
    el("span", {}, f.reportIssue),
    el("button", { class: "btn", type: "button", onclick: act(retryGuidedReports) }, "Retry progress report")) : null;
}

export function setupView() {
  const known = deviceRosterKnown();
  const open = known ? seatIds().filter((i) => !state.seats[i]) : [];
  const top = !known ? deviceRosterReadNotice() ?? el("p", { class: "callout", role: "status" }, ROSTER_WAITING)
    : !localSeats().length && open.length ? joinCard(open[0])
    : open.length ? inviteCard(open.length) : null;
  const split = keysDiffer() ? el("div", { class: "callout bad", role: "alert" },
    "The devices made different wallet keys, so this wallet is not safe to use. "
    + "Do not send funds to it. Create a new wallet.") : null;
  const stopped = abortedText();
  return el("div", { class: "page", style: "gap:16px" }, stageBar(known), split,
    // The key of the Stop setup button: after a stop, the focus stays here.
    stopped ? el("div", { class: "callout bad", role: "alert", tabindex: "-1",
      "data-key": "stop-setup" }, stopped, newWalletButton()) : null,
    saveFailedCard(), top,
    !top && !safetyOpen() ? securityExplanation("prepare") : null,
    el("details", { class: "card card-pad setup-education" }, el("summary", {}, "Why these setup steps matter"),
      walletDiagram("shares"),
      el("p", { class: "small muted" }, "First the devices join, then you compare their safety number. They create the wallet key together and each checks the shared address. Save a separate encrypted backup for every device when setup finishes."),
      bothParts() ? el("p", { class: "small muted" }, "Solana follows the Zcash address check automatically for this wallet. It uses a separate key share, included in the same device backup when ready, plus public fee addresses. Funding and network details are available in the Solana section.") : null),
    safetyCard(),
    el("div", { class: "setup" }, progressCard(), seatsCard(open, known)),
    localSeats().length ? el("div", { class: "row-actions" },
      el("button", { class: "btn", type: "button", onclick: () => { ui.tab = "messages"; render(); } },
        "Open wallet conversation in Chats")) : null);
}

// The stage of the setup, from the counts of the progress card. A stop shows its own text: the
// stepper never shows a stopped setup as a stage on track. The files come on the wallet page.
function stageBar(known) {
  const c = setupCounts();
  const { index, blocked } = setupStage({ seated: known ? c.seated : 0, n: c.n, verify: c.v2,
    confirmed: c.conf, blocked: blockText(c) });
  const { at, name } = railStage(index);
  return el("nav", { class: "stage-bar", "aria-label": "Setup stages" },
    el("ol", {}, RAIL_ORDER.map((id, i) => el("li", {
      class: i < at ? "done" : i === at && blocked ? "stopped" : null,
      "aria-current": i === at ? "step" : null }, SETUP_RAIL[id][0]))),
    el("p", { class: "small " + (blocked ? "bad" : "muted"), role: "status" }, blocked
      ? "Setup stopped at " + name + ". " + blocked
      : "Step " + (at + 1) + " of 5: " + name + ". " + STAGE_NOTE[index]));
}
const STAGE_NOTE = ["", "Every device joins with the invite link.",
  "Compare the safety number on every device, then confirm it.",
  "The devices create the key together and check the address. Keep Zigs open."];
// A wallet document with no birthday comes from an older version of Zigs: a stop too.
function blockText(c) {
  const key = keyBlock(c);
  if (key && key[0] === "bad") return key[1];
  return c.rejected.length || (c.w && !c.w.birthday) ? addrStep(c)[1] : null;
}

// Version 2 wallets: the signers compare one number before the key ceremony starts. It stays
// visible until every seat holds its key share.
// A seat that checked the address ended its setup: hidden documents bring no stop back.
const checkedHere = () => mySeatSecrets(state.gid).some(([, s]) => s.checkedWallet);
const safetyOpen = () => usesV2(groupVersion()) && allSeated() && !allDone() && !holdsAllSeats()
  && !checkedHere();

// The person fixes the cause, then tries again. The reactor does not retry a failed save.
function saveFailedCard() {
  if (![...saveFailed].some((k) => k.startsWith(state.gid + ":"))) return null;
  const again = () => { saveFailed.clear(); render(); react(); };
  return el("div", { class: "callout bad", role: "alert" },
    el("span", { style: "flex:1 1 16rem" }, SAVE_FAILED),
    el("button", { class: "btn sm", type: "button", onclick: again }, "Try again"));
}

function safetyCard(compact = false) {
  if (!safetyOpen() || abortedText() || remoteAborts().length) return null;
  const no = safetyNo(), n = state.g.n;
  if (!no) {
    return el("div", { class: "callout bad", role: "alert" },
      "A device holds a key that this app cannot read. Do not use this wallet. Create a new "
      + "wallet.");
  }
  const yes = confirmedBy(no).length, clash = numberClash(no, state.confirm, seatIds());
  const seated = mySeatSecrets(state.gid).length > 0;
  const mismatch = seated ? mismatchPart() : null;
  const confirmation = seated && !clash.length && ui.mismatchAsk !== state.gid ? safetyConfirmation(no) : null;
  const clashNotice = clash.length ? el("div", { class: "callout bad", role: "alert" }, "Device " + clash.join(", ")
    + " confirmed another number. Someone else may have joined. Do not continue. Create a new wallet.") : null;
  return el("section", { class: "card card-pad hero-card setup-verification-document" },
    el("div", { class: "card-head" }, el("h2", {}, "Check that every device shows the same code"),
      el("span", { class: "badge " + (yes === n ? "ok" : "plain") }, yes + " of " + n + " confirmed")),
    compact ? null : securityExplanation("verify"),
    el("div", { class: "setup-safety-instruction" },
      compact ? onboardingCue(el, "safety-number", "laptop", "phone", "swap") : null,
      el("p", { class: "small" }, "Compare all 30 digits on every participating device. "
        + "Read one group of five digits at a time, from left to right, starting at the top. "
        + "If someone else holds a device, compare with the person you meant to invite in person or on a call you trust. "
        + "If any digits differ, choose “Codes don’t match” and stop setup.")),
    compact ? null : walletDiagram("verify", { number: no, devices: seatIds().map(seatLabel) }),
    el("div", { class: "setup-safety-number" },
      compact ? el("p", { class: "small muted", "aria-hidden": "true" }, "30-digit safety number") : null,
      el("div", { class: "safety", role: "group", "aria-label": "30-digit verification code" },
        no.split(" ").map((digits, i) => el("span", { class: "safety-group",
          role: "group", "aria-label": "Group " + (i + 1) + " of 6" }, digits + (i < 5 ? " " : ""))))),
    compact ? [clashNotice, mismatch] : null,
    ...(compact ? [el("details", { class: "safety-details" },
      el("summary", {}, "About the safety number"), ...safetyHelp(null, seated))] : safetyHelp(no, seated)),
    compact ? null : clashNotice,
    confirmation || (!compact && mismatch) ? el("div", { class: compact ? "verification-actions" : "" },
      confirmation, compact ? null : mismatch) : null);
}
// The quick code is an aid only. A browser without a seat is not told to tap a button.
function safetyHelp(no, seated) {
  const quick = quickCode(no);
  return [quick ? el("p", { class: "small muted safety-quick" }, "The first digits, " + quick + ", help you "
    + "find the number. They are not enough: compare all 30 digits.") : null,
  el("p", { class: "small muted" }, "If one device shows a different number, someone else may "
    + "have joined." + (seated ? " Then tap \"Codes don’t match\"." : "")
    + (bothParts() ? " " + BOTH_OPEN : ""))];
}
function safetyConfirmation(no) {
  const todo = confirmSeatsOf().filter((i) => sec(state.gid, i).confirmed !== no);
  return todo.length ? confirmPart(todo, no) : doneHere(no);
}
const doneHere = (no) => {
  const mine = mySeatSecrets(state.gid);
  const done = mine.length > 0 && mine.every(([, s]) => s.confirmed === no);
  // The key of the It matches button: after the confirm, the focus stays here.
  return done ? el("p", { class: "small muted", tabindex: "-1", "data-key": "confirm-number" },
    "Confirmed on this device. Waiting for the other devices.") : null;
};

// The person confirms only after a tick for this number of this wallet: a new number or another
// wallet needs a new tick. The click checks the tick again.
const fullKey = (no) => state.gid + ":" + no;
const FULL_FIRST = "Compare all 30 digits on every device, then tick the box.";
function confirmPart(todo, no) {
  const ticked = ui.safetyFull === fullKey(no), off = offOf({}, "why-match");
  const wait = !off.note && !ticked;
  // A tick of this wallet for another number: the number changed since the tick.
  const moved = typeof ui.safetyFull === "string" && ui.safetyFull.startsWith(state.gid + ":")
    && !ticked;
  const attrs = wait ? { disabled: true, "aria-describedby": "why-match-full" } : off.attrs;
  const confirm = () => {
    if (ui.safetyFull !== fullKey(no)) throw new Error(FULL_FIRST);
    return confirmSeats(todo, no);
  };
  return [el("label", { class: "ack" },
    el("input", { type: "checkbox", id: "safety-full", checked: ticked,
      onchange: (ev) => { ui.safetyFull = ev.target.checked ? fullKey(no) : null; render(); } }),
    el("span", {}, "I compared all 30 digits on every device.")),
  moved ? el("p", { class: "small bad", role: "status" }, "The safety number changed. Compare "
    + "all 30 digits again.") : null,
  el("div", { class: "row-actions" }, el("button", {
    class: "btn primary", type: "button", ...attrs, "data-key": "confirm-number",
    onclick: act(confirm),
  }, "Codes match"), off.note,
  wait ? el("span", { class: "off-why", id: "why-match-full" }, FULL_FIRST) : null)];
}

// "They don't match" asks once more, then stops the setup of every seat of this browser through
// the path of every other stop. The question takes the focus on Keep checking, so a second Enter
// stops nothing.
function mismatchPart() {
  const gid = state.gid;
  const ask = (on) => () => {
    ui.mismatchAsk = on ? gid : null;
    if (on && ui.safetyFull === fullKey(safetyNo())) ui.safetyFull = null;
    focusAfter(on ? "keep-checking" : "they-differ", true, { revealOpener: true });
    render();
  };
  if (ui.mismatchAsk !== gid) {
    return el("div", { class: "row-actions" }, el("button", { class: "btn", type: "button",
      "data-key": "they-differ", onclick: ask(true) }, "Codes don’t match"));
  }
  return el("div", { class: "callout bad", role: "alert" },
    el("p", {}, "Stop setup on this device? Choose “Codes don’t match” on your other devices "
      + "too, then create a new wallet. If someone else holds a device, ask them to do the same."),
    el("div", { class: "row-actions" },
      el("button", { class: "btn", type: "button", "data-key": "keep-checking",
        onclick: ask(false) }, "Keep checking"),
      el("button", { class: "btn danger", type: "button", "data-key": "stop-setup",
        onclick: () => once("stop:" + gid, stopSetup) }, "Stop setup")));
}

const NOT_ZIP2005 = "This wallet is not built to ZIP 2005. Funds cannot be recovered if quantum "
  + "computers break today's keys. Do you want to join with this device?";

// A chat app browser or a private window can lose the key share, so the card says where to open
// the link before the seat is taken.
const OPEN_HERE = "Is this page in the browser of a chat app or in a private window? Then open the "
  + "link in Safari or Chrome first. A chat app browser or a private window can delete your key "
  + "share.";
// A wallet with a Solana part has two key ceremonies, one after the other.
const BOTH_OPEN = "Every device keeps this wallet open until the Zcash and the Solana parts are "
  + "ready.";
const bothParts = () => solPlanned() && !solError;
export const joinText = () => privatePlanned()
  ? "Join this shared Zcash and private Solana mainnet wallet. Each device creates its own shares and verifies the same wallet. " + BOTH_OPEN
  : solPlanned()
  ? "Zigs is a shared wallet for Zcash testnet and Solana Devnet. The Zcash part is shielded. Any "
    + state.g.t
    + " of the " + state.g.n + " devices approve each payment. Join to add this device to it. "
    + "This device creates its own key shares, one for Zcash and one for Solana. They never leave "
    + "this browser unless you save a backup. " + BOTH_OPEN
  : "Zigs is a shared wallet for shielded Zcash. Any " + state.g.t + " of the " + state.g.n
    + " devices approve each payment. Join to add this device to it. This device creates its own "
    + "key share. It never leaves this browser unless you save a backup. Keep this page open until "
    + "the wallet is ready.";

// Keep the network explicit when joining a mainnet wallet.
const mainnetConsent = () => netName(state.g) !== "mainnet" ? []
  : [netBadge(state.g)];

// A device that joins a private Solana wallet (the hint of seat 1, design 2.4 Join) reads the
// disclosure and ticks the accept. The join then pins the private mode in this browser, before it
// takes the seat. A failed pin takes no seat.
const PRIVATE_FIRST = "Tick that this device accepts the private Solana wallet before you join.";
function privateConsent() {
  if (!privatePlanned()) return [];
  const texts = privateDisclosure();
  if (!texts) return [el("p", { class: "small muted" }, "Loading the private Solana text…")];
  const pick = (ev) => { ui.join.private = ev.target.checked; };
  return [el("h3", {}, "Private Solana on mainnet"),
    ...texts.map((line) => el("p", { class: "small" }, line)),
    el("label", { class: "ack" },
      el("input", { type: "checkbox", id: "j-private", checked: ui.join.private === true,
        onchange: pick }),
      el("span", { class: "small" }, "This device accepts the private Solana wallet on mainnet."))];
}
function acceptJoin() {
  if (!privatePlanned()) return;
  if (ui.join.private !== true) throw new Error(PRIVATE_FIRST);
  acceptPrivate(state.gid);
}

function joinCard(seat, compact = false, reviewed = null) {
  const off = offOf({ pending: state.pending, newSigner: true }, "why-take");
  const take = el("button", {
    class: "btn primary lg", type: "button", "data-key": "join-device-" + seat, ...off.attrs,
    onclick: act(() => {
      requireSetupProtection();
      if (!(usesV2(groupVersion()) || confirm(NOT_ZIP2005))) return;
      acceptJoin();
      try { beginGuided(state.gid); } catch (e) { showBanner("bad", e.message); }
      return takeSeat(seat);
    }),
  }, "Join as device " + seat);
  const context = reviewed ? enrollmentFacts(reviewed) : null;
  return el("section", { class: "card card-pad hero-card setup-join-document" },
    el("div", { style: "display:grid;gap:4px" },
      el("h2", { tabindex: reviewed ? "-1" : null, "data-key": reviewed ? "setup-join-title" : null },
        reviewed ? "Set up this device" : "Join " + state.g.name),
      compact ? null : securityExplanation("connect"),
      context ? el("div", { class: "setup-join-context", role: "group", "aria-label": "Wallet being joined" },
        el("strong", {}, state.g.name), el("p", { class: "small muted" }, context.network),
        el("p", { class: "small muted" }, context.approval)) : null,
      compact ? el("p", { class: "small muted" }, "Give this device a label the other participants will recognize. After it joins, keep Zigs open through verification and preparation.")
        : el("p", { class: "small muted" }, joinText()),
      el("p", { class: "small muted" }, compact ? "Use a regular browser. Chat-app browsers and private windows may delete your signing share." : OPEN_HERE),
      solPlanned() ? el("p", { class: "small muted" }, SOL_DISCLOSURE) : null),
    ...mainnetConsent(),
    ...privateConsent(),
    nameField("seat-name"),
    el("div", { class: "setup-join-protection" },
      compact ? el("h3", {}, "Browser protection") : null,
      compact ? el("p", { class: "small muted" }, "A passkey protects the signing access stored in this browser. Keep this device’s backup file and passphrase for recovery.") : null,
      deviceProtection("join:" + state.gid,
        () => { focusAfter("join-device-" + seat, true); render(); }),
      compact ? null : el("p", { class: "small muted" }, "A passkey unlocks the encrypted wallet data in this browser. It is not another device and cannot restore a missing share. Recovery uses this device’s backup file and passphrase.")),
    el("div", { style: "display:grid;gap:6px;justify-items:start" }, take, off.note,
      reviewed ? el("button", { class: "btn ghost", type: "button", onclick: () => {
        delete ui.join.preview; focusAfter("setup-invitation-title", true); render();
      } }, "Back to invitation") : null));
}

// The message carries the link, so it is as secret as the link.
export const inviteMessage = (link) => "I made a shared wallet \"" + state.g.name + "\" on Zigs, a "
  + (privatePlanned() ? "shared wallet for shielded Zcash and private Solana on mainnet"
    : solPlanned() ? "shared wallet for Zcash testnet and Solana Devnet"
    : "private shared wallet for shielded Zcash")
  + ". It has " + state.g.n + " devices. Any " + state.g.t + " of them must approve each "
  + "payment. Your device will be one of them."
  + (globalThis.zigsFileSetup ? "\nOpen this invitation, then import the encrypted setup file from device 1." : mainnetSetup() ? "\nChoose Connect this device to verify your own Tor route."
    : netName(state.g) === "mainnet" ? "\nThis is a mainnet wallet, so every device must use the "
    + "web app for now." : "")
  + "\n\n1. Open this link on your phone or computer: " + link + "\n" + BROWSER_NOTE
  + "\n2. Protect this browser with a passkey (recommended), or choose Skip for now and confirm "
  + "the warning. Then tap \"Join as device\".\n3. Keep the page open until the "
  + (solPlanned() || privatePlanned() ? "Zcash and the Solana parts are" : "wallet is") + " ready.\n\nThis link is a "
  + "secret. Do not post it in a public place. About Zigs: https://zigs.app";

function inviteCard(openCount, guided = false, personalSeat = null) {
  const gid = state.gid, link = inviteLink(gid), message = inviteMessage(link);
  const shared = guided && guidedState().ownership === "shared";
  const scope = { gid, tab: ui.tab, link };
  const copy = (text, label, cls, kind) => copyBtn(text, label, cls, null, icon,
    guided ? (button) => prepareSetupCopy({ ...scope, copy: kind, text }, button) : null);
  const share = !guided && navigator.share ? el("button", {
    class: "btn sm", type: "button",
    onclick: () => navigator.share({ title: "Join " + state.g.name + " on Zigs", text: message })
      .catch(() => {}),
  }, "Share") : null;
  const canShowPhone = personalSeat != null && !mainnetSetup() && !globalThis.zigsFileSetup;
  const qr = guided ? el("button", { "data-glass": "button", class: "btn",
    type: "button", "data-key": "setup-show-qr",
    onclick: () => openSetupQr(canShowPhone ? { ...scope, seat: personalSeat } : scope) },
    canShowPhone ? null : icon("phone"), "Show QR code")
    : secretQr(link, "wallet", true);
  return el("section", { class: "card card-pad hero-card" + (guided ? " guided-invitation" : "") },
    el("div", { class: "card-head" },
      el("h2", {}, guided ? "Send this link to your other device" : openCount === 1 ? "Add the other device" : "Add the other devices"),
      el("span", { class: "badge plain" },
        openCount + (shared ? openCount === 1 ? " participant to join" : " participants to join"
          : openCount === 1 ? " device to join" : " devices to join"))),
    guided ? null : securityExplanation("connect"),
    guided ? el("p", { class: "small muted" }, "Anyone with this invitation can read wallet information, stop setup, or join an open slot. "
      + (shared ? "Send it only to your intended participants, each using their own device."
        : "Share it privately.")) : null,
    !guided ? invitationGuidance() : null,
    guided ? null : qr,
    canShowPhone ? el("div", { class: "setup-handoff-methods" },
      setupHandoffMethod("phone", "Connect a phone", "Scan with the phone you’re adding.", qr),
      setupHandoffMethod("laptop", "Connect a computer", "Open the private link on the computer you’re adding.",
        copy(link, "Copy link", "btn primary", "link"))) : el("div", { class: "row-actions setup-invite-actions" },
          copy(link, "Copy link", "btn primary", "link"),
          copy(message, "Copy invite message", "btn", "message"), guided ? qr : null),
    guided ? invitationGuidance() : null,
    share ? el("div", { class: "row-actions" }, share) : null,
    guided ? null : el("p", { class: "small muted" }, "Share only with your intended independent devices."));

  function invitationGuidance() {
    return el(guided ? "details" : "div", { class: "setup-invitation-guidance" },
      guided ? el("summary", {}, "Invitation privacy and browser guidance") : null,
      el("p", { class: "small muted" }, "Send this invite link through a private channel. Open it "
      + "on each device that joins. It holds the wallet secret. Anyone who has it can read the "
      + "wallet, write documents that can stop it, and join as one of the open devices. A backup "
      + "file of a device does not add a new device: it holds the same key share. "
      + senderNote("each person who joins")));
  }
}

function setupHandoffMethod(device, title, detail, action) {
  return el("section", { class: "setup-handoff-method" },
    el("span", { class: "setup-handoff-mark", "aria-hidden": "true" }, icon(device)),
    el("div", { class: "setup-handoff-copy" },
      el("h3", {}, title), el("p", { class: "small muted" }, detail)),
    action);
}

// Counts for the three setup steps.
function setupCounts() {
  const n = state.g.n, no = usesV2(groupVersion()) ? safetyNo() : null;
  return {
    n, w: state.wallet, pairs: n * (n - 1),
    r1: Object.keys(state.dkg1).length, r2: Object.keys(state.dkg2).length,
    d: Object.keys(state.done).length, ver: verifiedCount(),
    seated: seatIds().filter((i) => state.seats[i]).length,
    mismatch: keysDiffer(), rejected: rejectedSeats(),
    v2: usesV2(groupVersion()), no, clash: no ? numberClash(no, state.confirm, seatIds()) : [],
    conf: no ? confirmedBy(no).length : 0, stopped: abortedText(),
    aborts: remoteAborts(),
    old: oldSeats(),
  };
}

// Seats whose round-1 document has no commitment: an old app made it.
const HEX64 = /^[0-9a-f]{64}$/;
const oldSeats = () => seatIds().filter((i) => state.dkg1[i] && !HEX64.test(state.dkg1[i].commit));

function stopReports() {
  const ids = remoteAborts();
  if (!ids.length) return null;
  return el("details", { class: "setup-stop-reports" },
    el("summary", {}, "View " + ids.length + (ids.length === 1 ? " device report" : " device reports")),
    el("p", { class: "small muted" }, "These messages come from wallet devices. "
      + "Check the cause directly with each participant. Never share a recovery file or passphrase."),
    ids.map(id => el("div", {}, el("strong", {}, "Device " + id),
      el("p", { class: "small", dir: "auto" }, state.abort[id].reason))));
}

// The states that stop the key step. The first check that holds decides.
const KEY_BLOCKS = [
  (c) => c.stopped && ["bad", c.stopped],
  (c) => c.aborts.length && ["bad", "Device " + c.aborts[0] + " stopped setup. "
    + "Review the device reports before starting over."],
  (c) => c.mismatch && ["bad", "The devices made different wallet keys. Do not use this wallet. "
    + "Create a new wallet."],
  (c) => c.v2 && c.old.length && ["bad", "Device " + c.old.join(", ") + " uses an old version of "
    + "Zigs and cannot join this wallet. Update it, or create a new wallet."],
  (c) => c.v2 && allSeated() && !c.no && ["bad", "A device holds a key that this app cannot read. "
    + "Do not use this wallet. Create a new wallet."],
  (c) => c.clash.length && c.d < c.n && ["bad", "Device " + c.clash.join(", ") + " confirmed "
    + "another safety number. Do not continue. Create a new wallet."],
  (c) => c.v2 && allSeated() && c.r1 < c.n && c.conf < c.n && ["", "Starts when every device "
    + "confirmed the safety number (" + c.conf + " of " + c.n + ")."],
];
const keyBlock = (c) => KEY_BLOCKS.map((check) => check(c)).find(Boolean) || null;

function keyStep(c) {
  const blocked = keyBlock(c);
  if (blocked) return blocked;
  if (c.d === c.n) return ["done", "Each device holds one piece. The full key never existed."];
  if (!allSeated()) return ["", "Starts when every device has joined."];
  if (c.r2 === c.pairs) return ["now", "Each device is computing its piece of the key…"];
  if (c.r1 === c.n) {
    return ["now", "Devices are sharing encrypted parts of the key (" + c.r2 + " of " + c.pairs + ")…"];
  }
  return ["now", "Each device is preparing its part of the key (" + c.r1 + " of " + c.n + ")…"];
}

// A stop before the wallet existed leaves no address to build.
const noAddress = (c) => !c.w && (!!c.stopped || c.aborts.length > 0);
function addrStage(c) {
  if (c.rejected.length || noAddress(c)) return "bad";
  if (c.mismatch) return "";
  if (c.w && c.ver === c.n) return "done";
  return c.d === c.n ? "now" : "";
}

// Only the device of seat 1 builds the wallet document. The other seats wait for it (S11).
const buildingText = () => localSeats().includes(1) ? "Building the shared address…"
  : "Device 1 builds the shared address. If this takes more than a minute, open this wallet on "
    + "device 1, or ask the person who has it.";

function addrStep(c) {
  const stage = addrStage(c);
  if (c.rejected.length) {
    const seats = c.rejected.join(", ");
    return [stage, "Device " + seats + " rejected the address. Do not use this wallet."];
  }
  if (!c.w) return [stage, noAddress(c) ? "Stopped: no address. "
    + (c.stopped ? "This browser stopped setup." : "Device " + c.aborts[0] + " stopped setup.")
    + " Create a new wallet and check its address on every device before receiving funds."
    : c.d === c.n ? buildingText() : "Comes after the key."];
  if (!c.w.birthday) return [stage, "An older version of Zigs made this wallet. Create a new wallet."];
  const checked = c.ver + " of " + c.n;
  const wait = c.ver < c.n ? " Send funds only after all " + c.n + " checked." : "";
  return [stage, checked + " devices checked the address against their own key share." + wait];
}

function setupStep(cls, no, title, text, showStatus = false) {
  const status = { done: "Complete", now: "In progress", bad: "Action needed" }[cls] || "Waiting";
  return el("div", { class: "step " + cls },
    el("span", { class: "tick", "aria-hidden": showStatus ? "true" : null }, cls === "done" ? "✓" : cls === "bad" ? "!" : no),
    el("div", { style: "display:grid;gap:2px" }, el("h3", {}, title),
      showStatus ? el("span", { class: "setup-check-status" }, status) : null, el("p", {}, text)));
}

// The Solana steps of a wallet with the Solana hint, from setupSummary (web/sol/view.js). null
// while the module is not open here: the key ceremony starts after the Zcash address check.
const SOL_KEY = {
  "not started": () => ["", startText()],
  running: (s) => ["now", s.keys + " of " + s.n + " devices hold their Solana key share…"],
  ready: () => ["done", "Each device holds one piece of the Solana key."],
  stopped: () => ["bad", "The Solana setup stopped. The Zcash part still works."],
  differs: () => ["bad", "The devices made different Solana keys. Do not use the Solana part."],
  unavailable: () => ["bad", "This wallet cannot get a Solana part."],
};
// Only seat 1 with the choice in its own secret starts by itself (planSolana). Seat 1 without it
// (a restore, or a hint that someone else wrote) starts with Add Solana.
function startText() {
  if (!localSeats().includes(1)) return "Device 1 starts it after the Zcash address check.";
  if (sec(state.gid, 1)?.solAuto === true && !state.g.movedTo) {
    return "Starts when the Zcash address is checked.";
  }
  return "Tap Add Solana in the Solana section to start it.";
}
// The texts of app-sol.js that start with "Solana" say what failed already.
const loadText = (e) => e.startsWith("Solana") ? e : "Solana did not load: " + e;
const solKeyStep = (s) => s ? SOL_KEY[s.status](s)
  : solError ? ["bad", loadText(solError)]
  : ["", "Starts after the Zcash part."];

/** Solana formation only. Fee funding belongs to the first paid operation, not onboarding. */
export function solSteps(first) {
  const s = solSetup(), [keyStage, keyText] = solKeyStep(s);
  return [setupStep(keyStage, first, "Create the Solana key", keyText)];
}

// The Solana section exists here: a seat of this browser, and a module that loaded.
const solCardHere = () => solPlanned() && solOn() && localSeats().length > 0 && !solError;

/** True while the requested Solana ceremony is incomplete or stopped. */
export function solUnfinished() {
  if (!solCardHere()) return false;
  const s = solSetup();
  if (!s) return false;   // the module still loads: no Solana state to show yet
  return s.status !== "ready";
}

const newWalletButton = () => el("button", { class: "btn sm", type: "button",
  onclick: newWallet }, "Create a new wallet");

/** The Overview card of a wallet whose Solana part is still setting up, or stopped. */
export function solSetupCard() {
  const stopped = solSetup()?.status === "stopped";
  const toTab = el("button", { class: "btn sm", type: "button",
    onclick: () => { ui.tab = "solana"; render(); } }, "Open Solana");
  return el("section", { class: "card card-pad" },
    el("div", { class: "card-head" },
      el("h3", {}, stopped ? "The Solana part stopped" : "Solana is still setting up")),
    el("div", { class: "steps" }, ...solSteps(1)),
    el("p", { class: "small muted" }, stopped ? SOL_STOP_NEXT
      : BOTH_OPEN),
    el("div", { class: "row-actions" }, toTab, stopped ? newWalletButton() : null));
}
const SOL_STOP_NEXT = "The Zcash part of this wallet still works. To use Solana, create a new "
  + "wallet.";

// The state of the link to the group server (web/shim.js, app-engine.js shows it under the engine
// line). Setup shows it while the link is not open. Redraw when this wallet's connection changes
// even if another wallet still keeps the shared link in its retry state.
let linkNow = null;
export function onLink(s) {
  const before = linkNow?.groups?.[state.gid], next = s.groups?.[state.gid];
  const same = linkNow?.state === s.state && linkNow?.code === s.code
    && before?.open === next?.open && before?.loaded === next?.loaded
    && !!before?.retryAt === !!next?.retryAt;
  linkNow = s;
  if (!same) render();
}
export function watchSetupLink() {
  if (typeof zigs !== "undefined") zigs.use("link").then((link) => link?.watch(onLink));
}
function linkLine() {
  const v = linkNow ? linkView(linkNow, Date.now()) : { show: false };
  return v.show ? el("p", { class: "small " + (v.dot === "bad" ? "bad" : "muted"), role: "status" },
    v.text) : null;
}

function guidedConnectionNotice() {
  const walletLink = linkNow?.groups?.[state.gid];
  if (!walletLink) return linkLine();
  if (walletLink.open) return null;
  return el("p", { class: "small muted setup-connection-status", role: "status" }, walletLink.retryAt
    ? "Reconnecting to this wallet. Keep Zigs open and check your internet connection. "
      + (walletLink.loaded ? "Device progress shows the last update." : "Device progress will appear after the connection returns.")
    : "Connecting to this wallet…");
}

function progressCard(showReports = true) {
  const c = setupCounts(), known = deviceRosterKnown();
  const [keyStage, keyText] = keyStep(c), [addrStage, addrText] = addrStep(c);
  return el("section", { class: "card card-pad" },
    el("div", { class: "card-head" }, el("h2", {}, "Setting up your wallet"),
      el("span", { class: "badge plain" }, "Zcash · " + c.n + " devices")),
    linkLine(),
    el("div", { class: "steps", style: "margin-top:6px" },
      setupStep(known && allSeated() ? "done" : "now", 1, "Devices join",
        known ? c.seated + " of " + c.n + " devices joined." : rosterStatus()),
      known ? [setupStep(keyStage, 2, "Create the key together", keyText),
        setupStep(addrStage, 3, "Check the address", addrText),
        ...(solPlanned() ? solSteps(4) : [])] : null),
    known && showReports ? stopReports() : null,
    addrStage === "done" || noAddress(c) ? null : el("p", { class: "small muted" }, bothParts() ? BOTH_OPEN
      : "Every device must keep Zigs open until setup finishes."),
    activityLog());
}

function demoDevices(open, known = true) {
  if (known ? !localSeats().length || !open.length : !mySeatSecrets(state.gid).length) return null;
  const g = state.g, mainnet = netName(g) === "mainnet";
  const off = offOf({ pending: state.pending, newSigner: true }, "why-play");
  const needsConsent = () => mainnet && !mainnetLocalDevicesAllowed(g);
  const play = (i) => {
    if (state.gid !== g.id || needsConsent() || !deviceRosterKnown() || state.seats[i]) return;
    requireSetupProtection();
    return takeSeat(i);
  };
  return el("details", { class: "testing", "data-disclosure-key": "local-devices:" + g.id },
    el("summary", {}, "Trying Zigs alone? Play the other devices in this browser"),
    el("p", { class: "small muted" }, mainnet
      ? "With enough shares, this browser can approve real mainnet payments by itself."
      : "For testing only. Multiple shares here remove separate-device protection."),
    !known ? el("p", { role: "status" }, "Play options appear after the device list is checked.") : [
      setupProtectionReady() ? null : deviceProtection("demo:" + g.id),
      mainnet ? mainnetLocalDevicesChoice(g, !!off.attrs.disabled, open[0]) : null,
      el("div", { class: "row-actions" }, open.map((i) => el("button", {
        class: "btn sm", type: "button", ...off.attrs,
        "data-key": "play-device-" + i, disabled: !!off.attrs.disabled || needsConsent(),
        onclick: act(() => play(i)),
      }, "Play device " + i))),
      off.note,
    ]);
}

function seatsCard(open, known = true) {
  const testing = demoDevices(open, known);
  const retained = !known && !!state.seatReadIssue && state.seatsLoaded;
  const shown = known ? seatIds() : retained ? seatIds().filter((i) => state.seats[i]) : [];
  return el("section", { class: "card card-pad" },
    el("div", { class: "card-head" }, el("h2", {}, "Devices"), el("span", { class: "small muted" }, "Any " + state.g.t + " of " + state.g.n + " devices")),
    !known ? el("p", { class: "small muted" }, retained ? "Previously read devices" : rosterStatus()) : null,
    shown.length ? el("div", { class: "seat-grid" }, shown.map((i) => guard(seatTile, i, retained))) : null,
    testing);
}

// Is seat i held by this browser, or by the same person in another browser?
function seatOwner(i) {
  const taken = !!state.seats[i] && seatMine(i), here = !!sec(state.gid, i);
  return { mine: taken && here, elsewhere: taken && !here && !signedMode(state.gid) };
}

function seatTile(i, retained = false) {
  const s = state.seats[i], { mine, elsewhere } = seatOwner(i);
  const st = seatStage(i);
  return el("div", { class: "seat" + (mine ? " mine" : "") + (s ? "" : " open") },
    el("div", { style: "display:flex;align-items:center;gap:10px;min-width:0" }, avatar(i),
      el("div", { style: "display:grid;min-width:0" },
        el("span", { class: "ri-title nowrap" }, seatLabel(i)),
        // A device with no name reads "Device N" in its title already.
        seatLabel(i) === "Device " + i ? null : el("span", { class: "ri-sub" }, "Device " + i))),
    el("span", { class: "badge " + (retained ? "plain" : st === 5 ? "ok" : s ? "info" : "plain") },
      retained ? "Last read" : STAGE_LABEL[st]),
    elsewhere ? el("span", { class: "small faint" }, "Yours, in another browser") : null);
}
