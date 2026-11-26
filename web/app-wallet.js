import { Z } from "./app-engine.js";
import { mainnetSetup } from "./tor-setup-policy.js";
import { fileRecoveryPaused, progress as fileSetupProgress } from "./file-setup-store.js";
// The wallet page: its sections (overview, activity, messages, signers, settings, Solana).
import { fmtInt, seatBackedUp, usesV2 } from "./util.js";
import { IGNORED_NOTE } from "./signed.js";
import { inbox, log, ready, showBanner, showError, state, ui } from "./app-state.js";
import { fmtZec, short, when } from "./app-kit.js";
import { groupLedgerDates } from "./activity-dates.js";
import { gkeys, lockedVault, mySeatSecrets, passkeyProtected, sec } from "./app-keystore.js";
import { keysDiffer, localSeats, seatIds, seatMine, seatStage, STAGE_LABEL } from "./app-seats.js";
import { inviteLink, senderNote } from "./app-links.js";
import {
  addrHidden, balanceNow, balOf, chain, curChain, curNet, explorerText,
  inFlight,
  mempoolNow, mempoolTotal, netName, netOf, readsMemos, runSync, setMemoReading, spanMs, validNet,
} from "./app-chain.js";
import { canWriteAs, netConfirmed, signedMode } from "./app-filter.js";
import {
  approvalsDone, needsMyApproval, openGroup, openSession, toApprove,
} from "./app-groups.js";
import {
  act, addrGroups, avatar, copyBtn, countBadge, el, groupName, guard, leavesOf, memoTexts, money,
  named, netBadge, payTitle, proposer, ruleText, seatLabel, seatTitle, secretQr, statusChip, unreadable,
} from "./app-dom.js";
import { signing, unreadIn } from "./app-messages.js";
import { groupVersion, myVerified, rejectedSeats, seatCheck, verifiedCount } from "./app-dkg.js";
import {
  cancelMove, chainReady, ended, expired, heldApprovals, isOpen, landed, payeesOf, proposeMove, sendBlocker,
  signingSeen,
} from "./app-payments.js";
import { activityPaymentStage, checkedApprovalTerms, finishStep, refusedSend } from "./app-drawer.js";
import { BUCKETS, bucketOf, emptyState, solLine } from "./approvals-model.js";
import { teamConversation } from "./app-thread.js";
import { messagingWorkspace } from "./app-messaging-workspace.js";
import { openBackup, openBackupCheck, restore, restoreProgressNote, staleRestoreNote } from "./app-backups.js";
import { browserSettings, loadingView, protectThisDevice } from "./app-shell.js";
import { focusAfter, react, render } from "./app-loop.js";
import { firstReceiveDestination, openFirstReceive, openSendPage, sendPracticeOffer, sendWorkspace } from "./app-send.js";
import { deviceRosterKnown, deviceRosterReadNotice, guidedSetupView, setupView, solSetupCard, solUnfinished } from "./app-setup.js";
import { generalSettings, settingsDisclosure, settingsGroup, settingsLabel, settingsRow } from "./app-settings-ui.js";
import { labsSettings, networkPrivacySettings } from "./app-network-privacy.js";
import { helpView } from "./app-help.js";
import {
  sol, solActivity, solBackup, solBalance, solError, solFile, solLoad, solLoading, solMode,
  solActivityWaits, solActivityFailed, solLoadingCount, solOlderCount, solOn, solPending, solPendingRows,
  solSetup, solDepositObservation, syncPrivateReceiveBalance,
  solNotAdded, solObserveOverview, solPartError, solPartSetup, solSync, solTab, solTabOn, solUsdcUnits,
  plainAdded, plainLoading, plainNotAdded, plainOn, plainProposalRead, plainRead, plainSetup, plainShown, plainSol,
  plainTab, solDetails,
} from "./app-sol.js";
import {
  pendingShortcut, plainRow, solRow, zecInProgress,
  zecTotal,
} from "./overview-model.js";
import { icon, sculptedIcon } from "./app-icons.js";
import { heliusSwapCredit } from "./app-swap-branding.js";
import { localDevicesWarning } from "./app-local-devices.js";
import { beginGuided, dismissFirstDeposit, guidedEnabled, guidedRecord, guidedState, resumeGuided } from "./app-guided-setup.js";
import { descriptionOf, setWalletDescription } from "./wallet-description.js";
import { securityExplanation } from "./app-tutorial.js";
import {
  DEVICE_CHANGE_PRIVACY, PLAIN_EXPOSURE, privacyBadge, SOL_EXPOSURE,
} from "./privacy-language.js";
import { securityDashboard } from "./app-security-dashboard.js";
import { SharedControlVisual } from "./approval-visualization.js";
import { walletMark } from "./app-wallet-art.js";
import { requestWalletOpening } from "./app-wallet-opening.js";
import { walletSwitcher } from "./app-wallet-switcher.js";
import { walletHeadingMarble } from "./app-wallet-marble.js";
import { portfolioOverview } from "./app-portfolio.js";
import { formatUsdcUnits } from "./shielded-assets.js";
import { firstDepositState } from "./first-deposit-model.js";
import { formatAtomic } from "./business-operations-model.js";
import { balancePrivacyTrigger } from "./app-balance-privacy.js";

export function groupView({ showHeader = true } = {}) {
  const g = state.g;
  const back = (entryTarget = false) => el("button", {
    "data-key": entryTarget ? "wallet-entry-title" : null,
    class: "btn ghost sm", type: "button", onclick: () => openGroup(null),
  }, icon("back"), "Wallets");
  if (globalThis.zigsFileSetup && fileRecoveryPaused(state.gid)) return recoveredFileWallet(back(true));
  const files = globalThis.zigsFileSetup?.panel(state.gid, el, () => {
    if (lockedVault || !gkeys[state.gid] || !Z) throw new Error("Unlock the wallet to exchange files.");
    const gid = state.gid, key = gkeys[gid];
    return { Z, key, verified:walletReady() && myVerified(), secret: role => sec(gid, role),
      active: () => !lockedVault && state.gid === gid && gkeys[gid] === key };
  });
  if (!g) return el("div", { class: "page" }, back(!!files), restoreProgressNote(), files || loadingView({ walletEntry: true }));
  if (g.unreadable) {
    return el("div", { class: "page" }, back(true), el("div", { class: "card" }, unreadable()));
  }
  if (!groupVersion()) {
    return el("div", { class: "page" }, back(true), el("div", { class: "callout bad", role: "alert" },
      "A newer version of Zigs made this wallet. This version cannot set it up. Reload the page "
      + "to get the newest version."));
  }
  if (signedMode(state.gid) && signing === false) {
    return el("div", { class: "page" }, back(true), el("div", { class: "callout bad", role: "alert" },
      NO_SIGNING_WALLET));
  }
  if (mainnetSetup()) {
    return guidedSetupView([files, restoreProgressNote(), staleRestoreNote(), signedNotes(), networkNote()]);
  }
  const ready = walletReady();
  if (globalThis.zigsPrivateSession && ready && myVerified()) {
    const why = sendBlocker();
    return walletView([files,signedNotes(),networkNote()],why);
  }
  if (ui.tab === "messages") return messagingWorkspace(teamConversation([
    restoreProgressNote(), staleRestoreNote(), signedNotes(), networkNote(),
    !ready ? el("button", { class: "btn ghost sm", type: "button",
      onclick: () => { ui.tab = "overview"; render(); } }, "Return to wallet setup") : null,
  ]));
  const destination = ui.tab === "approvals" || ui.tab === "recovery";
  if (!destination && ui.tab !== "settings" && ui.tab !== "messages" && (guidedEnabled()
    || !ready && !state.g.movedFrom && groupVersion() >= 2)) {
    return guidedSetupView([restoreProgressNote(), staleRestoreNote(), signedNotes(), networkNote()]);
  }
  const why = ready ? sendBlocker() : null;
  const head = [showHeader ? groupHead(g, ready, why) : null,
    restoreProgressNote(), staleRestoreNote(), signedNotes(), networkNote()];
  if (!ready && destination) return unfinishedDestination(head, ui.tab);
  return ready ? walletView(head, why) : el("div", { class: "page" }, head, setupView());
}

function recoveredFileWallet(back) {
  const verified = !!state.wallet?.address && myVerified();
  const seat = fileSetupProgress(state.gid)?.role;
  const secret = sec(state.gid, seat);
  const solanaVerified = !!secret?.sol?.keyPackage && !!sol?.ctl?.docs?.soldone?.[seat]?.pda
    && sol.ctl.gid === state.gid;
  const rejected = seatCheck(seat) === false;
  return el("div", { class: "page wallet-page" }, back, restoreProgressNote(),
    el("section", { class: "card card-pad", "aria-labelledby": "file-recovery-wallet",
      "data-file-recovery": verified ? "verified" : "checking" },
    el("h1", { id: "file-recovery-wallet", tabindex: "-1" }, verified ? state.g.name || "Recovered wallet" : "Verify your wallet"),
    el("p", { class: "callout " + (rejected ? "bad" : "warn"), role: "status" },
      verified ? "Wallet verified · Spending paused"
        : rejected ? "This device could not be verified. Reopen the original recovery file."
          : "Checking the original wallet and device."),
    verified ? el("dl", { class: "kv restore-review-details" },
      el("dt", {}, "Wallet reference"), el("dd", {}, state.gid.slice(-10).toUpperCase()),
      el("dt", {}, "Recovered device"), el("dd", {}, "Device " + seat),
      el("dt", {}, "Approval rule"), el("dd", {}, state.g.t + " of " + state.g.n + " approvals"),
      el("dt", {}, "Verified access"), el("dd", {}, "Zcash Mainnet" + (solanaVerified ? " and Solana Mainnet" : ""))) : null,
    verified ? el("p", { class: "small muted" },
      "Current balances, approvals and payment outcomes are unavailable in this offline view. Check payment status on an enrolled device before taking any further action.") : null,
    verified && !passkeyProtected() ? el("div", { class: "row-actions" },
      el("button", { type: "button", class: "btn", onclick: act(protectThisDevice) }, "Protect this browser with a passkey")) : null));
}

const openWalletSection = (id) => () => {
  ui.tab = id; focusAfter("panel-" + id, true); render();
};

function unfinishedDestination(head, id) {
  const recovery = id === "recovery", label = recovery ? "Security" : "Approvals";
  return el("div", { class: "page wallet-page" }, head,
    el("section", { class: "panel page", id: "panel-" + id, "data-key": "panel-" + id,
      tabindex: "-1", "aria-label": label }, pageHeading(id, label),
    el("section", { class: "card card-pad" }, el("h3", {}, "Wallet setup is unfinished"),
      el("p", { class: "small muted" }, recovery
        ? "Review the devices and recovery information below, or return to the existing setup checks. Recovery files and file checks are optional."
        : "Payment approvals become available after this wallet’s existing setup checks finish. This is not an empty approval queue."),
      el("button", { class: "btn", type: "button", onclick: () => {
        ui.tab = "overview";
        focusAfter("wallet-entry-title", true, { scroll: true, fallback: "panel-overview" });
        render();
      } }, "Resume wallet setup")),
    recovery ? securityRecoveryTab(false) : null));
}

/** True when groupView shows the formed wallet: its sections then appear in the side menu. */
export const walletShown = () => !!state.g && !state.g.unreadable && !!groupVersion()
  && !(signedMode(state.gid) && signing === false) && walletReady();

function networkNote() {
  if (!state.g.networkMoved) return null;
  const network = state.g.network;
  const name = validNet(network) ? "Zcash " + curNet().label : null;
  const scope = !name ? "This browser could not identify its recorded network."
    : netConfirmed(state.gid) === network ? "Zigs is using " + name + ", the network confirmed by this wallet’s devices."
      : "Zigs is using " + name + ", the first network this browser recorded. This browser has no network confirmation for this wallet yet.";
  return el("div", { class: "callout bad", role: "alert" },
    "The wallet record does not match the network recorded in this browser. " + scope
    + " Confirm the network with the other people who use this wallet.");
}

const NO_SIGNING_WALLET = "This wallet needs signatures, and this browser cannot check them. "
  + "Use a current Chrome, Edge, Firefox or Safari.";

// Notes for a version 3 wallet: a seat of this browser that cannot sign, and ignored data.
function signedNotes() {
  if (!signedMode(state.gid)) return null;
  const mute = localSeats().filter((i) => !canWriteAs(i));
  const lost = mute.length ? el("div", { class: "callout bad", role: "alert" },
    "This browser has no signing key for device " + mute.join(", ") + ", so it cannot write to "
    + "this wallet. Restore the backup file of that device.") : null;
  const moved = state.g.shapeMoved ? el("div", { class: "callout bad", role: "alert" },
    "The store shows another number of devices or approval rule than the first this browser "
    + "saw. Zigs keeps the first. Ask the other people who use this wallet.") : null;
  const ignored = state.ignored ? el("p", { class: "small faint" }, IGNORED_NOTE) : null;
  return lost || moved || ignored
    ? el("div", { style: "display:grid;gap:8px" }, lost, moved, ignored) : null;
}

// A person's stop keeps the setup page, also when a wallet document came. Another abort (an
// unsigned group document can trigger one) must not take the wallet from a device with a share.
// An aborted seat with no key share is not in the wallet that formed: it keeps its reason.
export const walletReady = () => !!(state.wallet && state.wallet.birthday)
  && rejectedSeats().length === 0 && !keysDiffer()
  && !mySeatSecrets(state.gid).some(([, s]) => s.stopped || (s.aborted && !s.keyPackage));

/**
 * The sections of the open wallet: [id, label, count] each. currentSection picks the shown one
 * from them; the side menu does not list them. The Solana section exists only while the Solana
 * part is on, or while its tab says why it is not.
 */
export function walletSections() {
  const sections = [
    ["overview", "Overview"],
    ["send", "Send"],
    ["approvals", "Approvals",
      countBadge(toApprove(state.gid).length + solPending(), "to approve", "attn")],
    ["activity", "Activity"],
    ["messages", "Messages", countBadge(unreadIn(state.gid), "unread", "note")],
    ["members", "Devices"], ["recovery", "Security"], ["settings", "Settings"],
  ];
  if (solTabOn() || plainShown()) {
    sections.push(["solana", "Solana", countBadge(solPending(), "to approve", "attn")]);
  }
  if (globalThis.zigsPrivateSession) return sections.filter(([id]) =>
    ["overview","send","approvals","activity","recovery"].includes(id) ||
      id === "solana" && globalThis.zigsPrivateSession.solana);
  return sections;
}

/** The section that the page shows: ui.tab when the wallet has it, else Overview. */
export function currentSection(sections) {
  if (!sections.some(([id]) => id === ui.tab)) ui.tab = "overview";
  return sections.find(([id]) => id === ui.tab);
}

const BODIES = {
  overview: () => overviewTab(), approvals: () => approvalsTab(), activity: () => activityTab(),
  send: () => sendWorkspace(),
  messages: () => teamConversation(),
  members: () => membersTab(), recovery: () => securityRecoveryTab(), settings: () => settingsTab(),
  solana: () => el("div", { class: "sol-wallet-presentation" },
    el("div", { class: "wallet-sol-identity" }, walletMark(state.g, 96),
      el("span", { class: "small muted" }, "Shared wallet · " + solNetwork())),
    plainShown() ? plainTab() : solTab()),
};

// The small line above the title of a section; the others read "This wallet".
const LEAD = { settings: "Wallet and app preferences", solana: "Solana Devnet" };
// The Solana network of the open wallet: mainnet for a served plain wallet and for a mainnet wallet
// that is not plain (private, "accept" or "unserved"). A plain wallet on a server that does not
// serve it keeps the Devnet texts, as before the plain wallet.
const SOLANA_MAINNET = "Solana Mainnet";
const poolMainnet = () => ![null, "plain"].includes(solMode());
const solNetwork = () => (plainShown() || poolMainnet() ? SOLANA_MAINNET : LEAD.solana);
const leadOf = (id) => (id === "solana" ? solNetwork() : LEAD[id] ?? "This wallet");
const EXPLANATION = { members: "device", messages: "chats", solana: "overview" };
const pageHeading = (id, label) => id === "settings"
  ? el("header", { class: "preferences-heading" }, el("h2", {}, label),
    el("p", { class: "muted" }, "Manage your wallet and preferences."))
  : id === "send" ? el("header", { class: "page-heading send-page-heading" },
    el("h2", { "data-key": "send-compose-heading", tabindex: "-1" }, "Send"),
    sendPracticeOffer() || el("p", { class: "muted" }, "Choose an asset, enter the payment, and check the recipient."))
  : id === "approvals"
  ? el("div", { class: "page-heading approvals-heading" },
    el("div", {}, el("h2", {}, label),
      el("p", { class: "small muted" }, "Review payments and collect the approvals your wallet requires")))
  : id === "activity"
  ? el("div", { class: "page-heading activity-heading" }, el("h2", {}, label),
    el("p", { class: "muted" }, "Your wallet’s transactions and payment proposals."))
  : id === "recovery" ? el("div", { class: "page-heading security-page-heading" },
    el("h2", {}, label),
    el("p", { class: "muted" }, "Manage how your wallet is secured, approved and recovered."))
  : el("div", { class: "page-heading" },
  el("span", { class: "label" }, leadOf(id)), el("h2", {}, label),
  securityExplanation(EXPLANATION[id] ?? id));

export function walletView(head, why) {
  const [id, label] = currentSection(walletSections());
  return el("div", { class: "page wallet-page" }, head,
    el("section", { id: "panel-" + id, "data-key": "panel-" + id, tabindex: "-1",
      "aria-label": label, class: "panel" }, id === "overview" ? null : pageHeading(id, label), BODIES[id]()));
}

export const walletHeader = (g = state.g) => groupHead(g, true, null, true);

function groupHead(g, ready, why, persistent = false) {
  const old = state.groups.find((x) => x.id === g.movedFrom);
  const approvals = ui.tab === "approvals", overview = ready && ui.tab === "overview" && state.gid === g.id;
  const recovery = ui.tab === "recovery", compact = persistent || approvals || overview || recovery;
  const rosterKnown = !compact && deviceRosterKnown();
  const seated = rosterKnown ? seatIds().filter((i) => state.seats[i]).length : null;
  const rosterStatus = state.seatReadIssue?.status;
  const destinations = state.groups.filter((wallet) => !wallet.unreadable);
  if (!destinations.some((wallet) => wallet.id === g.id)) destinations.unshift(g);
  const select = (gid, event) => {
    if (lockedVault || (state.gid && g.id !== state.gid)
      || !state.groups.some((wallet) => wallet.id === gid && !wallet.unreadable)) return;
    if (guidedEnabled(gid)) {
      try { resumeGuided(gid); } catch (error) { showBanner("bad", error.message); }
    } else if (event?.currentTarget) requestWalletOpening(event, gid);
    ui.tab = "overview";
    focusAfter("wallet-entry-title", true);
    openGroup(gid);
  };
  const firstDeposit = overview && !!firstDepositRecord();
  const solana = overview && solWallet() && solPartSetup()?.status === "ready"
    && (!globalThis.zigsPrivateSession || globalThis.zigsPrivateSession.solana) ? solNetwork() : null;
  const network = netOf(g).label;
  const networkLabel = !solana ? (firstDeposit ? network + " wallet" : "Zcash " + network)
    : network === "Mainnet" && solana === SOLANA_MAINNET ? "Zcash & Solana Mainnet"
    : "Zcash " + network + " · " + solana;
  return el("header", { class: "page-head wallet-topbar"
    + (overview ? " dashboard-wallet-header" : "")
    + (persistent ? " wallet-context-header" : approvals ? " approvals-topbar" : overview ? " overview-topbar"
      : recovery ? " security-topbar" : ""),
    ...(persistent ? { "data-wallet-context": g.id, "aria-label": "Selected wallet",
      "data-wallet-options": JSON.stringify(destinations.map((wallet) => wallet.id)) } : {}) },
    el("div", { class: "ph-left wallet-identity" },
      walletHeadingMarble(g),
      el("div", { class: "wallet-name-block" },
        el("div", { class: "wallet-name-line" }, (persistent || overview) && destinations.length > 1
          ? walletSwitcher(destinations, g, select, { compact: true })
          : el("h1", { "data-key": "wallet-entry-title", tabindex: "-1" }, g.name),
          persistent || overview ? localDevicesWarning(g, { compact: true }) : null,
          overview ? el("span", { class: "badge plain dashboard-network" }, networkLabel) : null),
        descriptionOf(g.id).text
          ? el("p", { class: "small wallet-description" }, descriptionOf(g.id).text) : null)),
      !overview || g.movedFrom ? el("div", { class: "ph-meta wallet-meta" },
        overview ? null : netBadge(g, true),
        !compact ? el("span", { class: "badge plain", title: ruleText(g.t, g.n) },
          "Any " + g.t + " of " + g.n + " devices") : null,
        rosterKnown ? el("span", { class: "stack" }, seatIds().map((i) => avatar(i))) : null,
        !compact ? el("span", {}, rosterKnown
          ? seated + " of " + g.n + " devices joined"
          : rosterStatus === "failed" ? "Device records unavailable"
            : rosterStatus === "retrying" ? "Retrying device records…" : "Reading device records…") : null,
        g.movedFrom
          ? el("span", {}, "Replaces " + ((old || {}).name || "an older wallet")) : null) : null,
      el("button", { class: "btn ghost wallet-home", type: "button", "data-key": "wallet-home",
        "aria-label": "Return home",
        onclick: () => { ui.tab = "overview"; focusAfter("home-page", true); openGroup(null); } },
        icon("home"), "Return home"));
}

const isMainnet = () => netName(state.g) === "mainnet";

function overviewTab() {
  solObserveOverview();
  const solAvailable = solWallet();
  const c = curChain(), rows = inboxRows(), sol = solAvailable ? solInbox() : null;
  const reviews = rows.review.length + (sol?.kind === "review" ? solPending() : 0);
  const readIncomplete = state.pending || !state.sessionsLoaded || state.sessionsFailed
    || sol?.readNotice || (solAvailable && solLoadingCount() > 0);
  const approvals = overviewApprovals(rows, sol);
  return el("div", { class: "page overview-page" },
    state.g.movedTo ? moveCard(c) : null,
    reviews ? approvalSpotlight(reviews, readIncomplete) : pendingCard(solAvailable),
    solUnfinished() ? el("details", { class: "overview-setup-note" },
      el("summary", {}, solSetup()?.status === "stopped" ? "Solana setup stopped" : "Finish Solana setup"),
      solSetupCard()) : null,
    el("div", { class: "overview-layout premium-overview-grid", "data-overview-priority": reviews ? "approvals" : null },
      firstDepositOverview(c) ?? balanceOverview(c),
      reviews ? approvals : null,
      overviewAssets(c),
      el("aside", { class: "overview-rail", "aria-label": "Wallet configuration and activity" },
        dashboardConfiguration(), reviews ? null : approvals, overviewTransactions(solAvailable))));
}

function approvalSpotlight(count, readIncomplete) {
  return el("section", { class: "dashboard-review-notice", "aria-labelledby": "dashboard-review-title" },
    el("span", { class: "dashboard-review-mark", "aria-hidden": "true" }, icon("security")),
    el("div", {}, el("h2", { id: "dashboard-review-title" },
      readIncomplete ? "Previously listed approvals" :
        count === 1 ? "A payment needs your approval" : count + " payments need your approval"),
    el("p", {}, readIncomplete ? "The latest approval list is still being checked or unavailable."
      : "Review the payment details before approving.")),
    el("button", { class: "btn", type: "button", "data-key": "overview-review",
      onclick: openWalletSection("approvals") }, "Review approvals", icon("chevronRight")));
}

function overviewAssets(c) {
  const showSol = !(globalThis.zigsPrivateSession && !globalThis.zigsPrivateSession.solana);
  const isPublic = plainShown(), mode = isPublic ? "public" : "confidential";
  const choices = [["all", "All balances"], ["shielded", "Shielded Zcash"]];
  if (showSol) choices.push([mode, isPublic ? "Public Solana" : "Confidential assets"]);
  const selected = choices.some(([id]) => id === ui.balanceScope) ? ui.balanceScope : "all";
  return el("section", { class: "asset-section", "aria-labelledby": "assets-title" },
    el("div", { class: "section-heading wallet-assets-heading" },
      el("h2", { id: "assets-title" }, "Your assets"),
      el("div", { class: "wallet-balance-filters", role: "group", "aria-label": "Filter asset list",
        "aria-describedby": "balance-filter-scope" },
      choices.map(([id, label]) => el("button", { class: "btn sm", type: "button", "data-key": "assets-" + id,
        "aria-pressed": String(selected === id), "aria-controls": "wallet-asset-rows",
        onclick: () => { ui.balanceScope = id; render(); } }, label)))),
    el("p", { class: "sr-only", id: "balance-filter-scope" }, "Filters change only the rows in this list."),
    el("div", { id: "wallet-asset-rows", class: "assets-grid asset-rows" },
      selected === "all" || selected === "shielded" ? zecAsset(c) : null,
      showSol && selected !== "shielded" ? (isPublic
        ? [plainAsset("sol"), plainAsset("usdc")]
        : [confidentialAsset("sol"), confidentialAsset("usdc")]) : null));
}

function dashboardConfiguration() {
  const g = state.g, seats = localSeats();
  return el("section", { class: "dashboard-configuration", "aria-labelledby": "wallet-configuration-title" },
    el("div", { class: "section-heading" },
      sculptedIcon("security"),
      el("h2", { id: "wallet-configuration-title" }, "Wallet configuration"),
      el("button", { class: "btn ghost sm", type: "button", "data-key": "overview-signers",
        onclick: openWalletSection(globalThis.zigsPrivateSession ? "recovery" : "members") },
      "Devices", icon("chevronRight"))),
    el("dl", { class: "dashboard-configuration-list" },
      el("div", {}, el("dt", {}, icon("approvals"), "Approval threshold"),
        el("dd", { class: "dashboard-configuration-threshold" },
          el("strong", {}, g.t + " of " + g.n), el("span", {}, "devices required"))),
      el("div", {}, el("dt", {}, icon("key"), "Your signing access"),
        el("dd", {}, seats.length ? [
          el("span", { class: "dashboard-configuration-scope" }, "In this browser"),
          el("ul", {}, seats.map(i => {
            const device = "Device " + i, label = state.seats[i]?.name;
            return el("li", {}, el("strong", {}, device),
              label && label !== device ? [" · ", el("bdi", {}, label)] : null);
          })),
        ] : el("span", { class: "dashboard-configuration-empty" }, "None in this browser")))));
}

function firstDepositRecord() {
  if (plainOn() || state.g.movedTo || state.g.networkMoved || mainnetSetup()
    || globalThis.zigsPrivateSession?.payments === false || globalThis.zigsFileSetup
    || !myVerified() || addrHidden() || !deviceRosterKnown()) return null;
  const record = guidedRecord();
  return record?.completed && record.firstDeposit ? record : null;
}

function firstDepositOverview(c) {
  const record = firstDepositRecord();
  if (!record) return null;
  const { gid, g } = state;
  const f = guidedState(), balance = zecBal(c), zecStatus = zecBalanceStatus(c);
  const mempool = mempoolNow(c);
  const zec = { available: balance?.spendable || 0, pending: c?.bal?.pending || 0,
    mempool: mempool.reduce((total, receipt) => total + receipt.value, 0), stale: !!zecStatus };
  const solDestination = firstReceiveDestination("sol");
  const privateAddress = solDestination.address ? solDestination : null;
  const zecDestination = firstReceiveDestination("zec");
  const sol = solDepositObservation();
  const showSol = f.solWanted || !!privateAddress || !!sol;
  const status = firstDepositState({ sol: privateAddress ? sol : null, zec, checking: c?.syncing || sol?.busy });
  const local = f.backups.filter((b) => b.local);
  const files = local.filter((b) => b.zecChecked && (!b.solRequired || b.solChecked)).length;
  const saved = local.some((b) => b.zecSaved || b.solSaved);
  const ready = !!privateAddress || !!zecDestination.address;
  const canRefreshSol = !!privateAddress && sol?.refreshable;
  const canRefreshZec = !!c;
  const stillHere = () => state.gid === gid && !lockedVault && ui.tab === "overview";
  const receive = () => { if (stillHere()) openFirstReceive(); };
  const refresh = act(async () => {
    if (!stillHere()) return;
    const reads = [];
    if (canRefreshSol && !sol?.busy) reads.push(syncPrivateReceiveBalance(gid));
    if (canRefreshZec && !c.syncing) reads.push(runSync(c));
    await Promise.all(reads);
  });
  const finish = () => {
    if (!stillHere()) return;
    try { dismissFirstDeposit(gid); }
    catch (error) { showError(error); }
    focusAfter("overview-receive", true); render();
  };
  const assets = {
    sol: { id: "sol", label: "Private SOL", network: privateAddress?.network || solNetwork(), amount: sol?.balance },
    zec: { id: "zec", label: "Shielded ZEC", network: zecDestination.network, amount: fmtZec(zec.available) },
  };
  const observed = status.phase === "balance"
    ? status.balanceAssets.map(id => assets[id]).filter(asset => asset.amount) : [];
  const chooseAsset = status.phase === "start" && privateAddress && zecDestination.address;
  const primaryAsset = observed[0] ?? (status.phase === "incoming"
    ? status.waitingForSol ? assets.sol : assets.zec
    : status.phase === "action" || privateAddress ? assets.sol : assets.zec);
  const heading = status.phase === "incoming" ? "Deposit in progress"
    : observed.length === 1 ? observed[0].amount + (observed[0].id === "zec" ? " available" : " in your wallet")
      : status.phase === "balance" ? "Funds in your wallet"
        : status.phase === "action" ? "Check your deposit"
          : status.phase === "checking" ? "Check your latest balance" : "Add money to your wallet";
  const description = status.phase === "incoming"
    ? "Track the deposit’s progress and see the latest wallet balances."
    : status.phase === "balance" ? "Wallet balances from the last sync."
      : status.phase === "action" ? "The last Add SOL attempt failed on Solana. Review Activity before trying again."
        : status.phase === "checking" ? "Refresh to see the latest wallet balance."
        : chooseAsset ? "Choose an asset to see how to make your first deposit."
          : privateAddress ? "Choose where your SOL is today to get the right receiving instructions."
          : !ready ? "Receiving opens after this browser checks a wallet address."
            : showSol ? "Receive shielded Zcash now. Private SOL needs its own verified address."
              : "Share your verified shielded Zcash receiving address to get started.";
  const announcement = status.phase === "start" ? "" : status.phase !== "incoming" ? heading
    : status.waitingForSol ? "Add SOL. " + status.solAttempt + "."
      : zec.mempool > 0 ? "Zcash deposit seen before a block." : "Pending Zcash balance. Waiting for confirmations.";
  return el("section", { class: "overview-hero first-deposit-home", "data-first-deposit-state": status.phase,
    "data-onboarding-status": announcement,
    "aria-labelledby": "first-deposit-title" },
    el("div", { class: "first-deposit-intro" },
      el("div", { class: "first-deposit-summary" },
        el("h2", { id: "first-deposit-title" }, heading),
        observed.length > 1 ? el("ul", { class: "first-deposit-confirmed", id: "first-deposit-action-context", "data-first-deposit-observed": "" },
          observed.map(asset => el("li", {}, firstDepositContext(asset, netName(g) === "testnet"),
            el("strong", {}, asset.amount))))
          : chooseAsset ? el("div", { class: "first-deposit-receive-context", id: "first-deposit-action-context" },
            firstDepositContext(assets.sol, netName(g) === "testnet"),
            firstDepositContext(assets.zec, netName(g) === "testnet"))
          : firstDepositContext(primaryAsset, netName(g) === "testnet", "first-deposit-action-context"),
        el("p", { class: "muted" }, description)),
      el("div", { class: "row-actions first-deposit-actions" },
        status.phase === "start" ? el("button", { class: "btn primary", type: "button", disabled: !ready,
          "aria-describedby": "first-deposit-action-context", "data-key": "overview-receive",
          onclick: receive }, icon("receive"), "Receive your first deposit")
          : (status.phase === "incoming" || status.phase === "checking") && (canRefreshSol || canRefreshZec)
            ? el("button", { class: "btn primary", type: "button", disabled: status.refreshing,
              "data-key": "first-deposit-refresh", onclick: refresh },
              status.refreshing ? "Checking balances…" : "Check balances")
            : el("button", { class: "btn primary", type: "button", onclick: openWalletSection("activity") }, "View activity"),
        status.phase === "start" && (canRefreshSol || canRefreshZec)
          ? el("button", { class: "btn ghost", type: "button", disabled: status.refreshing,
            "data-key": "first-deposit-refresh", onclick: refresh },
            status.refreshing ? "Checking balances…" : "Check balances")
          : status.phase !== "start" && status.phase !== "checking" && ready ? el("button", { class: "btn ghost", type: "button",
            "data-key": "overview-receive", onclick: receive }, "Receive") : null),
      el("div", { class: "first-deposit-rule" },
        el("strong", {}, g.t === g.n ? (g.n === 2 ? "Both devices" : "All " + g.n + " devices") + " must approve payments"
          : "Any " + g.t + " of " + g.n + " devices can approve"),
        el("p", { class: "small muted" }, !local.length ? "Recovery files are managed on the signing devices."
          : files === local.length ? "Recovery files for this browser checked."
            : files ? files + " of " + local.length + " local recovery files checked."
              : saved ? "Recovery files for this browser still need a check."
                : "Set up recovery files for this browser."),
        f.localSeats.length >= g.t ? el("p", { class: "small" },
          "This browser holds enough signing shares to approve by itself.") : null,
        el("div", { class: "row-actions" },
          el("button", { class: "btn ghost sm", type: "button", onclick: openWalletSection("recovery") }, "Security & access"),
          record.ownership === "shared" ? el("button", { class: "btn ghost sm", type: "button",
            onclick: openWalletSection("approvals") }, "Review approvals") : null))),
    el("div", { class: "first-deposit-balances" },
      el("h3", {}, "Wallet balances"),
      showSol ? firstDepositBalance("sol", "Private SOL", privateAddress?.network || solNetwork(),
        privateAddress && sol?.balance ? sol.balance : "—", !privateAddress ? "Private SOL address not ready"
          : sol?.stale || !sol?.observed ? sol?.balance ? "Last known balance" : "Waiting for a wallet sync"
            : "Balance at last sync",
        status.solAttempt ? solDepositDetails(gid, sol, status, privateAddress.network) : null) : null,
      firstDepositBalance("zec", "Shielded ZEC", zecDestination.network,
        balance ? fmtZec(zec.available) : "—", zecStatus || "Available balance",
        zec.pending > 0 ? el("p", { class: "small muted" },
          zecStatus ? "Last known pending balance · " : "Pending balance · ", fmtZec(zec.pending)) : null,
        mempool.length > 1 ? el("p", { class: "small muted" }, "Seen before a block · ", fmtZec(zec.mempool)) : null,
        zecDepositDetails(gid, c, mempool, zecDestination.network, zecStatus)),
      el("button", { class: "btn ghost sm first-deposit-dismiss", type: "button",
        "data-key": "first-deposit-dismiss", onclick: finish },
        status.phase === "balance" ? "Done" : "Hide first deposit steps")),
    fundCard(c));
}

function solDepositDetails(gid, sol, status, network) {
  const { amount, txId, slot, at } = sol.attemptDetail ?? {};
  const waiting = status.waitingForSol && ["confirmed", "finalized"].includes(sol.attempt);
  const signature = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(txId ?? "") ? txId : null;
  return firstDepositDetails({ gid, network, reference: signature, attribute: "data-first-deposit-attempt",
    summary: "Last Add SOL · " + status.solAttempt + (waiting ? " · Waiting for wallet balance" : ""),
    fields: [
      ["Amount", /^[1-9]\d{0,19}$/.test(amount ?? "") ? formatAtomic(amount, "SOL") + " SOL" : null],
      ["Recorded", when(at)],
      ["Slot", /^[1-9]\d{0,19}$/.test(slot ?? "") ? BigInt(slot).toLocaleString() : null],
    ] });
}

function zecDepositDetails(gid, chain, mempool, network, balanceStatus) {
  if (mempool.length > 1) return null;
  const seen = mempool[0];
  const receipt = seen ?? (chain?.received ?? []).reduce((latest, entry) =>
    entry.value > 0 && Number.isSafeInteger(entry.height) && (!latest || entry.height > latest.height) ? entry : latest, null);
  if (!receipt) return null;
  const reference = /^[0-9a-f]{64}$/i.test(receipt.txid ?? "") ? receipt.txid : null;
  const status = seen ? "Seen before a block" : receipt.confirmed ? "Confirmed on Zcash" : "Waiting for confirmations";
  return firstDepositDetails({ gid, network, reference, attribute: "data-first-deposit-zec-receipt",
    summary: (seen || !balanceStatus ? status : status + " at last sync") + " · " + fmtZec(receipt.value),
    fields: [["Block", seen ? null : receipt.height.toLocaleString()]] });
}

function firstDepositDetails({ gid, network, reference, summary, fields, attribute }) {
  return el("details", { class: "first-deposit-details", [attribute]: "",
    "data-disclosure-key": [attribute, gid, network, reference].join(":") },
    el("summary", { class: "small" }, summary),
    el("dl", { class: "small" },
      [["Network", network], ...fields, ["Transaction ID", reference]].filter(([, value]) => value).flatMap(([label, value]) =>
        [el("dt", { class: "muted" }, label), el("dd", {}, label === "Transaction ID"
          ? el("code", { class: "first-deposit-reference" }, value) : value)])));
}

function firstDepositContext(asset, testnet, id = null) {
  return el("p", { class: "first-deposit-context small muted", id, "data-first-deposit-context": "" },
    icon(asset.id), el("span", {}, asset.label + " · " + asset.network + (testnet ? " · Test assets" : "")));
}

function firstDepositBalance(asset, name, network, value, status, ...notes) {
  return el("div", { class: "first-deposit-balance", "data-first-deposit-asset": asset },
    el("div", { class: "first-deposit-asset" }, icon(asset),
      el("div", {}, el("strong", {}, name), el("p", { class: "small muted" }, network))),
    el("div", { class: "first-deposit-value" }, el("strong", {}, value), el("p", { class: "small muted" }, status)),
    notes);
}

function balanceOverview(c = curChain()) {
  const portfolio = isMainnet() && !globalThis.zigsPrivateSession;
  const b = zecBal(c);
  // This changes emphasis only. The composer still owns the chain-specific send checks.
  const funded = !zecBalanceStatus(c) && b?.spendable > 0;
  const receive = el("button", { class: funded ? "btn" : "btn primary", type: "button",
    "data-key": "overview-receive", "data-button-featured": !funded,
    onclick: () => { ui.receiveQr = null; ui.receive = true; render(); } },
    icon("receive"), el("span", {}, "Receive"));
  const send = el("button", { class: funded ? "btn primary" : "btn", type: "button",
    "data-key": "overview-send", "data-button-featured": funded, onclick: () => { openSendPage(); render(); } }, icon("send"), "Send");
  return el("section", { class: "overview-hero" + (portfolio ? " overview-portfolio" : ""),
    "aria-label": "Wallet balance and actions" },
    portfolio ? portfolioOverview() : el("div", { class: "overview-vault-face" },
      el("div", { class: "portfolio-summary" },
        el("div", { class: "balance-heading" },
          el("h2", { id: "total-balance-title", class: "label" }, "ZEC balance")),
        testnetTotal()),
      el("div", { class: "overview-vault-engraving", "aria-hidden": "true" })),
    el("div", { class: "overview-actions" },
      funded ? [send, receive] : [receive, send],
      globalThis.zigsPrivateSession ? null : el("button", { "data-glass": "button", class: "btn", type: "button", "data-key": "overview-swap",
        title: "Open Swap", onclick: openWalletSection("swap") }, icon("swap"), "Swap")),
    fundCard(c));
}

// Testnet uses its actual native balance; test assets have no USD valuation.
function testnetTotal() {
  const c = curChain(), balance = zecBal(c), total = zecTotal(balance);
  const status = zecBalanceStatus(c);
  const split = balance?.pending
    ? `${fmtZec(balance.spendable)} available · ${fmtZec(balance.pending)} incoming` : null;
  const note = ["Shielded ZEC · Zcash " + curNet().label, status, split].filter(Boolean).join(" · ");
  if (globalThis.zigsGlass) return globalThis.zigsGlass.stat({
    "data-valuation-state": total === null ? "unknown" : "known",
  }, { label: "ZEC balance on " + curNet().label, value: total === null ? "—" : fmtZec(total), change: note });
  return [el("p", { class: "portfolio-value", "data-valuation-state": total === null ? "unknown" : "known" },
    total === null ? "—" : fmtZec(total)),
  el("p", { class: "portfolio-network-note" }, note)];
}

function overviewApprovals(rows, sol) {
  return el("section", { class: "overview-approvals", id: "overview-approvals",
    "data-key": "overview-approvals", tabindex: "-1", "aria-labelledby": "approvals-title" },
    el("div", { class: "section-heading approval-heading" },
      el("h2", { id: "approvals-title" }, "Approvals"),
      el("button", { class: "btn ghost sm overview-all-approvals", type: "button",
        "aria-label": "View all approvals", onclick: openWalletSection("approvals") },
      "View all", icon("external"))),
    overviewApprovalSummary(rows, sol));
}

function overviewTransactions(solAvailable) {
  return el("section", { class: "overview-transactions", "aria-labelledby": "transactions-title" },
    el("div", { class: "section-heading transaction-heading" },
      el("h2", { id: "transactions-title" }, "Transactions"),
      el("button", { class: "btn ghost sm overview-all-activity", type: "button",
        "aria-label": "View all activity", onclick: openWalletSection("activity") },
      "View all", icon("external"))),
    recentTransactions(solAvailable));
}

function overviewApprovalSummary(rows, sol) {
  const shown = BUCKETS.filter(([id]) => rows[id].length);
  const incomplete = inboxReadState();
  if (!shown.length && !rows.lost.length && emptyApprovalsRead(sol))
    return transactionEmpty("No approvals waiting", "Payments that need approval will appear here.", null);
  if (!shown.length && !rows.lost.length && sol?.kind !== "review") {
    const sync = INBOX_SYNC[incomplete];
    return transactionEmpty(sync?.[0] || "Checking approvals", sync?.[1]
      || sol?.readNotice || sol?.text || INBOX_EMPTY[incomplete], "security");
  }
  return el("div", { class: "dashboard-rail-body overview-inbox-summary" },
    inboxNote(true),
    solApprovalReadNote(sol),
    rows.review.length ? el("div", { class: "list stacked approval-preview" }, guard(approvalRow, rows.review[0])) : null,
    shown.length ? el("dl", { class: "approval-summary-list" }, shown.map(([id, label]) => [
      el("dt", {}, "Zcash · " + label), el("dd", {}, String(rows[id].length)),
    ]).flat()) : null,
    rows.lost.length ? lostNote(rows.lost) : null,
    sol?.kind === "review" ? el("p", { class: "small muted" },
      (plainShown() ? "Public Solana" : "Confidential")
        + " payments awaiting your approval: " + solPending()) : null);
}

function recentTransactions(solAvailable) {
  const pick = solAvailable ? "all" : "zec";
  const list = activity(solAvailable).slice(0, 1);
  const { proposals, receipts } = zcashHistoryLimits(pick);
  if (!list.length) {
    const busy = proposals || receipts || solModuleUnread(pick) || solReading(pick)
      || (solAvailable && solActivityFailed());
    const [title, detail] = busy ? emptyText(pick) : ["No recent transactions",
      "Your wallet’s transactions will appear here."];
    return el("div", { class: "recent-transactions" }, transactionEmpty(title, detail, busy ? "activity" : null));
  }
  const record = list[0];
  return el("section", { class: "dashboard-rail-body recent-transactions", "aria-label": "Latest transaction" },
    historyNote(proposals),
    record.sol?.confidentialPayment ? el("div", { class: "dashboard-confidential-record" },
      el("strong", {}, record.sol.title),
      el("p", { class: "small muted" }, record.sol.word)) : activityRows(list, pick),
    receivedNote(list), historyNote(receipts), activityNote(pick));
}

function transactionEmpty(title, detail, symbol = "security") {
  return el("section", { class: "dashboard-rail-body transaction-empty", role: "status" },
    el("span", { class: "transaction-empty-mark" + (symbol ? "" : " transaction-empty-plate"),
      "aria-hidden": "true" }, symbol ? sculptedIcon(symbol) : icon("activity")),
    el("div", {}, el("p", { class: "transaction-empty-label" }, title),
      detail ? el("p", { class: "transaction-empty-detail" }, detail) : null));
}

function emptyApprovalsRead(sol) {
  const why = inboxReadState();
  return ["empty", "zec"].includes(why) && (!sol || sol.kind === "info"
    && solPartSetup()?.status === "ready" && !solLoadingCount() && !solOlderCount());
}

// The row of a received payment opens the explorer: the note says what that site sees.
const receivedNote = (list) => list.some((a) => a.r || a.m) ? el("p", { class: "small muted card-pad" },
  explorerText(curNet(), "A received payment in this list")) : null;

// A move sends the Zcash funds only (proposeMove). solOn() says only that the wallet can have a
// Solana part, so the text holds with or without one. The Solana key shares stay with the seats.
export const SOL_STAYS = "If this wallet has a Solana part, it does not move this way: check it "
  + "in its Solana section. A device that is left out keeps its key share of that part, so it can "
  + "still read the Solana history and approve Solana payments.";
/**
 * SOL_STAYS after a space, for a wallet that can have a Solana part (solOn) unless its start
 * documents say that it has none (solNotAdded). Before they arrive the sentence shows: it holds
 * with or without a Solana part.
 */
export const solStays = () => (solOn() && !solNotAdded() ? " " + SOL_STAYS : plainStays());
export const PLAIN_STAYS = "SOL and USDC stay at this wallet’s Solana address. A device left out "
  + "keeps its key share.";
export const plainStays = () => (plainAdded() ? " " + PLAIN_STAYS : "");
const movePayment = () => state.sessions.find((x) => x.move === state.g.movedTo && !x.error
  && !ended(x));

/**
 * The word of a wallet that a new wallet replaces, for the wallet list and the side list: "ZEC
 * moved" once the move is done as of the last sync, else "Moving". The open wallet reads its move
 * payment (moveState). Another wallet with a seat here reads its checked payments (inbox) and the
 * balance that this browser saved at its last sync (movedHere). Without the payments of the
 * wallet, the word is "Replaced".
 */
export function moveWord(g) {
  if (g.id === state.gid && state.g) return moveState(curChain()).done ? "ZEC moved" : "Moving";
  const list = inbox[g.id];
  if (!list) return "Replaced";
  return movedHere(g, list) ? "ZEC moved" : "Moving";
}

// A move of a listed wallet is done: a move payment to its current new wallet was sent, and the
// balance saved after that send holds no Zcash that can move. A wallet that was empty before its
// move has no move payment, and a balance saved before the send says nothing of the move.
function movedHere(g, list) {
  const sent = list.find((ss) => ss.move === g.movedTo && !!ss.broadcastTxid && !ss.error);
  const bal = balOf(g.id);
  return !!sent && !!bal && (bal.total === 0 || bal.movable === 0) && bal.at > sent.broadcastAt;
}

// The steps of a move, read from the old wallet: new wallet ready, payment proposed, funds gone.
export function moveState(c) {
  const m = moveStep(c, state.g.movedTo);
  return { ...m, text: m.text + solStays() };
}

function moveStep(c, to) {
  if (!gkeys[to]) {
    return { text: "Someone started moving this wallet to a new one. If one of your devices is "
      + "in the new wallet, ask its creator for its invite link." };
  }
  if (!ready[to]) {
    return { text: groupName(to) + " is still setting up. When its address is ready, move the "
      + "Zcash funds here.", open: to };
  }
  const ss = movePayment();
  return ss ? paymentStep(c, ss, to) : proposeStep(to);
}

// The move payment exists. An empty balance counts as of the last sync only, and before a sync
// the page knows only that a device sent the payment.
function paymentStep(c, ss, to) {
  if (!ss.broadcastTxid) {
    return { text: "Moving the Zcash funds to " + groupName(to) + " is in progress. Open the "
      + "payment to approve it or take the next step.", session: ss };
  }
  if (inFlight().includes(ss)) {
    return { text: "The Zcash transfer to " + groupName(to) + " was submitted. Wait for block "
      + "confirmation before treating the funds as received.", open: to };
  }
  const b = c && c.bal ? balanceNow(c.bal) : null;
  if (!b) return sentStep(to);
  return canMove(b, c.bal) ? proposeStep(to) : movedStep(to, b.spendable);
}

// Funds that a next move payment can take. A rest that no payment can move (max_send 0) stays,
// and the move is done without it.
const canMove = (b, bal) => b.pending > 0 || (b.spendable > 0 && bal.max_send > 0);

const movedStep = (to, rest) => ({ text: "The Zcash funds moved to " + groupName(to) + ", as of "
  + "the last sync." + (rest ? " " + fmtZec(rest) + " stays here: it cannot pay the network fee."
  : ""), open: to, done: true });

const sentStep = (to) => ({ text: "A device sent the Zcash funds to " + groupName(to) + ". This "
  + "browser has not synced yet, so it cannot show if they arrived.", open: to });
const proposeStep = (to) => ({ text: groupName(to) + " is ready. Move the Zcash funds to it. "
  + "Like any payment, this needs " + state.g.t + " approvals.", propose: true });

function moveCard(c) {
  const m = moveState(c), why = m.propose ? sendBlocker() : null;
  return el("section", { class: "card card-pad " + (m.done ? "" : "attention") },
    el("div", { class: "card-head" },
      el("h3", {}, m.done ? "The Zcash funds moved" : "Changing devices")),
    el("p", { class: "small muted" }, m.text),
    migrationScope(),
    el("div", { style: "display:flex;gap:8px;flex-wrap:wrap" }, moveButtons(m, c, why)),
    why ? el("p", { class: "small faint" }, why) : null);
}

// Cancel stays until the move payment exists.
function moveButtons(m, c, why) {
  const amount = c && c.bal ? c.bal.max_send : 0;
  const openNew = () => { ui.tab = "overview"; openGroup(m.open); };
  return [
    m.propose ? el("button", { class: "btn primary", type: "button", disabled: !!why, title: why,
      onclick: act(() => proposeMove()) }, "Move " + fmtZec(amount)) : null,
    m.session ? el("button", { class: "btn primary", type: "button",
      onclick: () => openSession(m.session.id) }, "Open the payment") : null,
    m.open ? el("button", { class: "btn", type: "button", onclick: openNew },
      "Open " + groupName(m.open)) : null,
    movePayment() ? null : el("button", { class: "btn ghost", type: "button",
      onclick: act(cancelMove) }, "Cancel move"),
  ];
}

function approvalsCard(list) {
  return el("section", { class: "card attention" },
    el("div", { class: "card-head card-pad", style: "padding-bottom:12px" },
      el("h3", {}, list.length === 1 ? "A payment needs your approval" : list.length + " payments need your approval")),
    el("div", { class: "list stacked" }, list.map((ss) => guard(approvalRow, ss))));
}

function approvalRow(ss) {
  const total = leavesOf(ss);
  const hasFee = Number.isSafeInteger(ss.fee) && ss.fee >= 0
    && Number.isSafeInteger(total) && total >= ss.fee;
  return el("button", {
    class: "row-item", type: "button", "data-key": "pay-approve-" + ss.id,
    onclick: () => openSession(ss.id),
  },
  el("span", { class: "tx-ico out", "aria-hidden": "true" }, icon("send")),
  el("span", { class: "ri-main" }, el("span", { class: "ri-title" }, payTitle(ss)),
    el("span", { class: "ri-sub" }, "Zcash " + curNet().label + " · Proposed by " + proposer(ss)
      + " · " + when(ss.createdAt))),
  el("span", { class: "ri-end" }, money(hasFee ? total : ss.amount, "md", "out"),
    el("span", { class: "overview-approval-total-label" }, hasFee ? "Proposed total with fee" : "Proposed amount")),
  el("span", { class: "btn sm primary", "aria-hidden": "true" }, "Review"));
}

// The shortcut to the payments in progress. It counts each ZEC payment once: open, waiting for
// its block, or held by an approval here (S7). For Solana it counts the proposals that a seat of
// this browser can approve.
function pendingCard(solAvailable) {
  const zec = zecInProgress(state.sessions.filter(isOpen).map((ss) => ss.id),
    inFlight().map((ss) => ss.id), heldApprovals());
  const p = pendingShortcut({ zec, sol: solAvailable ? solPending() : 0 });
  if (!p) return null;
  return el("section", { class: "callout pending-shortcut", role: "status" }, icon("activity"),
    el("span", {}, p.text),
    el("button", { class: "btn sm", type: "button",
      onclick: openWalletSection("approvals") }, "Review"));
}

const assetHead = (id, symbol, network) => el("div", { class: "asset-title" },
  el("span", { class: "coin-mark" }, icon(id)),
  el("div", {}, el("h3", { id: "asset-" + id }, symbol), el("p", {
    class: network.toLowerCase().endsWith(netName(state.g)) ? "asset-network" : "asset-network-other",
  }, network)));

const zecBal = (c) => c && c.bal ? balanceNow(c.bal) : null;

function zecBalanceStatus(c) {
  if (c?.error) return c.bal ? "Sync failed · last known balance" : "Sync failed";
  if (c?.syncing) return c.bal ? "Syncing · last known balance" : "Syncing…";
  if (c?.bal?.height < c?.bal?.tip) return "Behind chain tip · last known balance";
  return c?.bal ? null : "Not synced yet";
}

function zecAsset(c) {
  const b = zecBal(c);
  const amount = (zat, size = "md") => {
    if (b) return money(zat, size);
    if (c?.syncing && !c.error) return el("span", { class: "skel", role: "img", "aria-label": "Loading balance" });
    return el("span", { class: "asset-balance unknown" }, "Unavailable");
  };
  const status = zecBalanceStatus(c) || "At last sync";
  return el("section", { class: "card card-pad asset-card asset-row", "aria-labelledby": "asset-zec" },
    el("div", { class: "asset-row-main" },
    el("div", { class: "asset-position" },
      assetHead("zec", "Shielded ZEC", "Zcash " + netName(state.g)),
      el("div", { class: "balance-privacy-line" },
        el("span", { class: "privacy-badge privacy-shielded ironwood-credit" },
          icon("ironwood"), el("span", {}, "Shielded in Ironwood")), balancePrivacyTrigger("ironwood"))),
    el("div", { class: "asset-balance-block" }, el("span", { class: "label" }, "Available"),
      amount(b?.spendable, "xl"),
      el("p", { class: "asset-row-status small muted", role: "status" }, status),
      b?.pending ? el("p", { class: "asset-incoming small muted" }, "Incoming ", amount(b.pending)) : null,
      notInBlockLine(c))),
    b?.sending ? sendingLine(b.sending) : null,
    assetNote("zec", "Balance details", [
      emptyNote(b, c), syncLine(c), shieldingBreakdown("zec"),
      el("p", { class: "asset-total" }, "Total shielded balance ", amount(zecTotal(b))),
      el("p", {}, "Includes available and incoming ZEC."),
      el("p", { id: "zec-shielding-note" }, "Percentages unavailable: this wallet tracks shielded ZEC only. Unshielded ZEC balances and shield/unshield transfers are not supported."),
    ]));
}

// The payments that the mempool of the server shows and that no block holds. They are no part of
// Available, Incoming or the total.
export function notInBlockLine(c) {
  const zat = mempoolTotal(c);
  return zat > 0
    ? el("p", { class: "asset-incoming small muted" }, "Not in a block yet: ", money(zat)) : null;
}

// Main has no complete, same-scope shielded/unshielded balance pair for these assets. Unknown
// percentages stay unknown, including empty wallets; fee-account SOL is not wallet holdings.
function shieldingBreakdown(id) {
  return el("p", { class: "asset-shielding small muted", "aria-describedby": id + "-shielding-note" },
    el("span", { class: "privacy-unknown-mark", "aria-hidden": "true" }, "?"), "Privacy breakdown unavailable");
}

const assetNote = (id, title, content) => el("details", { class: "asset-note", id: id + "-asset-details",
  "data-disclosure-key": "overview:" + state.gid + ":" + id },
  el("summary", { "aria-label": id.toUpperCase() + " · " + title },
    el("span", { class: "asset-details-label" }, title)),
  el("div", { class: "asset-note-body small muted" }, content));

const sendingLine = (zat) => el("div", { class: "sending" }, el("span", { class: "dot busy" }),
  "Sending ", money(zat, "md", "out"), el("span", { class: "faint" }, " · waiting for a block"));

// The faucet is a site that is not Zigs (PRIVACY.md). It can pay nobody while its status says
// ready (docs/hackathon-release.md M2).
export const FAUCET_TEXT = "That site is not Zigs: it sees the address that you paste and your "
  + "IP address. Its public status lists each payout with a short form of the address, the "
  + "transaction id, the amount and the time. The faucet can stop paying while its page says "
  + "Online. Then Paid · 24h shows 0, and a claim ends with \"Not paid\". Try again later, or ask "
  + "the Zigs team for test coins.";
const noCoins = (b) => !!b && b.spendable + b.pending + b.sending === 0 && !state.g.movedTo;
// "No coins" and "empty" are untrue while a payment waits for its block (the line "Not in a block
// yet"), so the lead sentence of these texts says that the payment is on its way.
const lead = (c, text) => mempoolTotal(c) > 0
  ? "A payment to this wallet is on its way: no block holds it yet." : text;
const addressReady = () => !!state.wallet?.address && !addrHidden();
const fundShown = (b) => noCoins(b) && !!curNet().faucet && addressReady();

// The card sits at the top of Overview while an empty wallet can use the faucet. It holds the
// faucet text that emptyNote would repeat.
function fundCard(c) {
  if (zecBalanceStatus(c) || !fundShown(zecBal(c))) return null;
  const showAddress = () => { ui.receive = true; render(); };
  return el("details", { class: "attention overview-funding", "aria-labelledby": "fund-title" },
    el("summary", { id: "fund-title" }, "Fund this wallet"),
    el("div", { class: "overview-funding-body" },
    el("p", { class: "small muted" }, lead(c, "This wallet has no coins.") + " Copy its address, "
      + "then paste it at the faucet to get free testnet ZEC."),
    el("div", { class: "row-actions" },
      copyBtn(state.wallet.address, "Copy address", "btn primary", showAddress),
      el("a", { class: "btn", href: curNet().faucet, target: "_blank", rel: "noopener" },
        "Open the faucet", el("span", { class: "sr-only" }, " (opens in a new tab)"),
        icon("external"))),
    el("p", { class: "small muted" }, "Coins show as Incoming, then as Available after 3 "
      + "confirmations (about 75 seconds)."),
    el("details", {}, el("summary", {}, "About the faucet"),
      el("p", { class: "small muted" }, FAUCET_TEXT))));
}

function emptyNote(b, c) {
  if (zecBalanceStatus(c) || !noCoins(b) || fundShown(b)) return null;
  const first = lead(c, "No shielded ZEC at the last sync.");
  return el("div", { class: "callout" }, curNet().faucet
    ? el("span", {}, first + " Share its address to receive ZEC, or get free "
      + "testnet ZEC from a ", el("a", { href: curNet().faucet, target: "_blank",
      rel: "noopener" }, "faucet", icon("external")), ". " + FAUCET_TEXT)
    : el("span", {}, first + " Share its address to receive ZEC."));
}
const SOL_NOTE = {
  synced: "This is the confidential balance at the last sync.",
  saved: "This is an earlier saved balance.",
  stale: "The last sync failed. This balance comes from an earlier sync.",
  syncing: "The confidential balance is syncing.",
  resync: "The wallet still shows the last balance while it syncs.",
  unsynced: "The balance updates after the wallet’s required checks finish.",
  setup: "The confidential account is still setting up.",
  stopped: "The confidential account stopped.",
  loading: "The confidential account is loading.",
  idle: "The confidential account has not loaded yet.",
  none: "This wallet does not have a confidential account set up.",
  unavailable: "The confidential account is unavailable.",
  differs: "The devices do not agree on the account key.",
};
// SOL_EXPOSURE (privacy-language.js) names Devnet. A mainnet wallet that is not plain says what its
// pool shows on mainnet, and names the small pool as MAINNET_DISCLOSURE of web/sol/net.js does.
const MAINNET_EXPOSURE = "Solana Mainnet hides the amount of a private payment on chain, but the "
  + "owner key of the payee and the fee addresses that pay are public. Add SOL and withdrawals "
  + "show amounts and addresses. Do not expect anonymity. The mainnet pool is small. Prover and "
  + "service disclosures apply in Solana details.";
const solExposure = () => (poolMainnet() ? MAINNET_EXPOSURE : SOL_EXPOSURE);

const PLAIN_STATUS = { ready: "At last read", stale: "Update failed · last known balance" };
function plainAsset(id) {
  const row = plainRow(id, { notAdded: plainNotAdded(), loading: !!(plainSol || plainLoading),
    setup: plainSetup(), read: plainRead() });
  const bad = row.state === "bad";
  const status = bad ? row.text : PLAIN_STATUS[row.state];
  const value = row.amount ? unitAmount(row.amount, row.unit)
    : el("p", { class: "asset-balance unknown" }, bad ? "Unavailable" : row.text);
  return el("section", { class: "card card-pad asset-card asset-row asset-state-" + row.state,
    "aria-labelledby": "asset-" + id },
  el("div", { class: "asset-row-main" },
    el("div", { class: "asset-position" }, assetHead(id, id.toUpperCase(), SOLANA_MAINNET),
      privacyBadge(el, "public")),
    el("div", { class: "asset-balance-block" }, el("span", { class: "label" }, "Wallet balance"),
      value, status ? el("p", { class: "asset-row-status small" + (bad ? " asset-row-warning" : " muted"),
        role: "status" }, status) : null)),
  assetNote(id, "Solana details", [el("p", {}, PLAIN_EXPOSURE),
    id === "sol" ? el("div", { class: "row-actions" }, el("button", { class: "btn", type: "button",
      onclick: openSolana }, row.state === "none" ? "Add Solana" : "Open Solana")) : null,
    plainRead()?.error ? el("p", {}, plainRead().error) : null]));
}

function confidentialAsset(id) {
  const isSol = id === "sol", supported = solOn();
  const units = supported && !isSol ? formatUsdcUnits(solUsdcUnits()) : null;
  const balance = !supported ? null : isSol ? solBalance() : units == null ? null : units + " USDC";
  const row = solRow({ on: supported, error: solError, loading: !!(sol || solLoading),
    setup: solSetup(), balance, sync: solSync() });
  const exact = balance != null && row?.text === balance;
  const status = { synced: "At last sync", saved: "Saved balance", stale: "Sync failed · saved balance",
    resync: "Syncing · saved balance" }[row?.state];
  const network = isMainnet() ? SOLANA_MAINNET : "Solana Devnet";
  const why = !supported ? "This wallet has no available confidential account for this asset."
    : row?.state === "failed" ? "The confidential balance could not be read." : SOL_NOTE[row?.state];
  return el("section", { class: "card card-pad asset-card asset-row", "aria-labelledby": "asset-" + id },
    el("div", { class: "asset-row-main" },
      el("div", { class: "asset-position" },
        assetHead(id, isSol ? "Private SOL" : "Private USDC", network),
        el("div", { class: "balance-privacy-line" },
          supported ? el("span", { class: "asset-privacy-caption" }, "Amount hidden · payee public") : null,
          el("span", { class: "asset-helius-credit" }, heliusSwapCredit("Helius Rings")),
          isSol ? balancePrivacyTrigger("rings") : null)),
      el("div", { class: "asset-balance-block" },
        exact ? isSol ? solAmount(row.text) : unitAmount(units, "USDC")
          : el("p", { class: "asset-balance unknown" }, row?.text || "Unavailable"),
        status ? el("p", { class: "asset-row-status small muted" }, status) : null,
        !supported && isSol ? el("p", { class: "asset-row-status small asset-row-warning", role: "status" },
          "Do not send SOL to the Zcash address.") : null,
        supported && !isSol ? el("p", { class: "asset-row-status small muted" },
          "View only · transfers unavailable") : null)),
    assetNote(id, isSol ? "Private SOL details" : "Private USDC details", [
      supported && isSol && globalThis.zigsPrivateSession?.payments !== false
        ? el("div", { class: "row-actions shielding-actions" },
          el("button", { class: "btn", type: "button", "aria-describedby": "sol-shielding-note",
            onclick: () => openSolanaControl("sol-add-amount") }, icon("security"), "Shield"),
          el("button", { class: "btn", type: "button", "aria-describedby": "sol-shielding-note",
            onclick: () => openSolanaControl("sol-withdraw-to") }, icon("unshield"), "Unshield")) : null,
      supported && isSol ? el("button", { class: "btn", type: "button", onclick: openSolana },
        "Open Solana") : null,
      why ? el("p", {}, why) : null,
      supported ? el("p", {}, solExposure()) : null,
      supported && isSol ? el("p", { id: "sol-shielding-note" },
        "Shield uses public fee funds. Unshield is a public withdrawal that requires wallet approval.") : null,
      supported && !isSol ? el("p", {}, "USDC sending and withdrawals are unavailable from this confidential account.") : null,
    ]));
}

// An exact amount in the size of the ZEC amount, with its unit.
const unitAmount = (amount, unit) => el("span", { class: "money xl", role: "img",
  "aria-label": amount + " " + unit }, amount, el("span", { class: "cur" }, unit));

// An exact SOL text ("0.0025 SOL") in the size of the ZEC amount, with the unit and the sign as
// money() shows them.
const SIGNS = { out: "−", in: "+" };
function solAmount(text, size = "xl", sign = "") {
  const shown = (SIGNS[sign] ?? "") + text.slice(0, -4);
  return el("span", { class: "money " + size + (sign ? " " + sign : ""), role: "img",
    "aria-label": shown + " SOL" }, shown, el("span", { class: "cur" }, "SOL"));
}

export const receiveWhat = () => isMainnet() ? "ZEC" : "testnet ZEC";

/** The note of a wallet that a new wallet replaces: its senders must use the new address. */
export const movedNote = () => el("div", { class: "callout" }, "Change devices replaces this "
  + "wallet with " + groupName(state.g.movedTo) + ". Ask senders to use the new wallet's address.");

function receiveCard() {
  const w = state.wallet;
  return el("section", { class: "card card-pad" },
    el("div", { class: "card-head" }, el("h3", {}, "Receive"),
      privacyBadge(el, addrHidden() ? "unknown" : "shielded")),
    state.g.movedTo ? movedNote()
      : el("p", { class: "small muted" }, "Share this address to receive " + receiveWhat()
        + ". Payments to it are shielded."),
    addrHidden() ? null : el("div", { class: "addr-box" }, el("span", { class: "hex" }, short(w.address, 18)), copyBtn(w.address)),
    el("p", { class: "small faint" }, verifiedCount() + " of " + state.g.n + " devices checked "
      + "this address against their own key."));
}

export function syncLine(c) {
  if (!c) return el("div", { class: "sync" }, el("span", {}, el("span", { class: "dot" }), "Sync starts after this device checks the address."));
  const p = c.prog || c.bal;
  const span = p ? p.tip - c.birthday : 0;
  const pct = span > 0 ? Math.max(0, Math.min(100, ((p.height - c.birthday) / span) * 100)) : 0;
  const text = c.error ? "Sync failed" : c.syncing ? (c.prog ? "Syncing · " + Math.floor(pct) + "%" : "Connecting to the network…") : p ? "Up to date · block " + p.height.toLocaleString() : "Not synced";
  return el("div", { style: "display:grid;gap:8px" },
    c.syncing && c.prog ? el("div", { class: "progress" }, el("i", { style: "width:" + pct.toFixed(1) + "%" })) : null,
    el("div", { class: "sync" },
      el("span", {}, el("span", { class: "dot " + (c.error ? "bad" : c.syncing ? "busy" : "ok") }), text),
      el("button", { class: "btn ghost sm", type: "button", disabled: c.syncing, onclick: act(() => runSync(c)) }, c.syncing ? "Syncing…" : "Refresh")),
    c.error ? el("div", { class: "callout bad" }, c.error) : null);
}

// Zcash and Solana rows in one list, newest first. Received ZEC carries only a block height;
// estimate a time so it sorts among proposals.
function activity(includeSolana = true) {
  const c = curChain(), tip = c && c.bal ? c.bal.height : 0;
  const sent = state.sessions.map((ss) => ({ t: ss.createdAt || 0, ss }));
  const net = netName(state.g);
  const got = (c && c.received || [])
    .map((r) => ({ t: Date.now() - spanMs(net, r.height, tip), r }));
  const onSol = (includeSolana && solPart() ? solActivity() ?? [] : []).map((r) => ({ t: r.t, sol: r }));
  const waiting = mempoolNow(c).map((m) => ({ t: Date.now(), m }));
  return [...sent, ...got, ...onSol, ...waiting].sort((a, b) => b.t - a.t);
}

// The empty text of each choice: "none" is a wallet with no Solana part.
const DEVICES = "payments that the devices of this wallet propose";
const EMPTY = {
  none: "Money you receive and " + DEVICES + " show up here.",
  all: "ZEC you receive and " + DEVICES + " show up here.",
  zec: "ZEC you receive and Zcash " + DEVICES + " show up here.",
  sol: "Solana " + DEVICES + " show up here.",
};

// Zcash receipts can remain from the previous sync while a refresh is still running.
function historyState() {
  const c = curChain();
  if (!c) return "waiting";
  if (c.error) return "failed";
  if (!chainReady(c)) return "syncing";
  return c.syncing ? "refreshing" : "ready";
}
const HISTORY = {
  waiting: ["Not synced yet", "Sync starts after this device checks the address."],
  syncing: ["Reading the chain", "Payments you received show after the first sync."],
  refreshing: ["Refreshing Zcash activity", "Zcash receipts may change when this refresh finishes."],
  failed: ["The sync failed", "This list can be incomplete. Use Refresh in the ZEC card on the "
    + "Overview."],
};
const PROPOSAL_HISTORY = {
  loading: ["Reading Zcash payment proposals", "Proposals appear as their records load."],
  checking: ["Checking Zcash payment proposals", "Some records are still being verified."],
  failed: ["Zcash payment proposals could not be read", "Previously read records can still appear. Reload the page to try again."],
};
// Received ZEC syncs from the chain, while proposals arrive through the wallet's record read.
function zcashHistoryLimits(pick) {
  if (pick === "sol") return {};
  const proposals = state.sessionsFailed ? PROPOSAL_HISTORY.failed
    : !state.sessionsLoaded ? PROPOSAL_HISTORY.loading : state.pending ? PROPOSAL_HISTORY.checking : null;
  return { proposals, receipts: HISTORY[historyState()] };
}
const historyNote = (limit) => limit ? noteRow(limit.join(". ")) : null;
const SOL_READING = ["Reading Solana activity",
  "Solana proposals appear after their records have been checked."];
const SOL_READ_FAILED = ["Solana history could not be read",
  "This list may be incomplete. Reload the wallet to try again."];
// The Solana rows of a wallet with a Solana part are not read yet, or not all checked yet.
const solReading = (pick) => pick !== "zec" && solPart()
  && (solActivity() === null || solActivityWaits());
// The heading and the text of an empty list. Only a finished read can say that nothing is there.
function emptyText(pick) {
  const { proposals, receipts } = zcashHistoryLimits(pick);
  if (proposals || receipts) return proposals || receipts;
  if (solModuleUnread(pick)) return [solPartError() ? "Solana history unavailable" : "Loading Solana activity", solModuleNote()];
  if (pick !== "zec" && solActivityFailed()) return SOL_READ_FAILED;
  if (solReading(pick)) return SOL_READING;
  return ["No activity yet", EMPTY[pick === "all" && !solPart() ? "none" : pick]];
}
// `line` is the rule above the rows: the card of the Activity section has no head to separate.
function activityRows(list, pick = "all", line = "border-top:1px solid var(--line)", flying = null) {
  if (!list.length) {
    const [head, text] = emptyText(pick);
    return el("div", { class: "empty workflow-empty", style: line },
      el("span", { class: "empty-illustration", "aria-hidden": "true" }, sculptedIcon("activity")), el("h3", {}, head),
      el("p", { class: "small" }, text));
  }
  // One list of sent payments for the whole draw: a row does not walk all sessions again.
  const active = flying || new Set(inFlight());
  return el("div", { class: "list stacked", style: line }, list.map((a) => rowOf(a, active)));
}

function rowOf(a, flying) {
  if (a.ss) return guard(sentRow, a.ss, flying);
  if (a.m) return guard(mempoolRow, a.m);
  return a.sol ? guard(solActivityRow, a.sol) : guard(receivedRow, a.r);
}

// The Solana part is there while it sets up or is ready. A stopped part, or one with keys that
// differ, shows no rows and no select (activityNote says why).
const solPart = () => ["running", "ready"].includes(solPartSetup()?.status);
const CHAIN_FILTERS = [["all", "All"], ["zec", "Zcash"], ["sol", "Solana"]];
const KEEP = { all: () => true, zec: (a) => !a.sol, sol: (a) => !!a.sol };
// A wallet with no Solana part shows its Zcash rows, whatever ui.chainFilter says.
const chainPick = () => (solPart() && KEEP[ui.chainFilter] ? ui.chainFilter : "all");

const chooseChain = (value) => { ui.chainFilter = value; render(); };
const chainSelect = (pick) => el("div", { class: "activity-filters", role: "group", "aria-label": "Filter activity by network" },
    CHAIN_FILTERS.map(([value, label]) =>
      el("button", { type: "button", class: "activity-filter-chip", "data-key": "activity-filter-" + value,
        "aria-pressed": String(pick === value), onclick: () => chooseChain(value) },
      value === "all" ? "All activity" : label)));

// The page knows two causes for keys that differ: the devices published other keys, or the key
// share or PDA identity of this device does not fit the published ones.
const SOL_LOST = {
  stopped: "The Solana part stopped, so its payments do not show here.",
  differs: "The Solana keys of this wallet differ, or do not fit this browser, so its payments "
    + "do not show here. Open Solana to see why.",
  running: "The Solana part is not ready yet, so its payments do not show here.",
};
const noteRow = (text) => el("p", { class: "row-note" }, text);
// What the list cannot show: Solana that did not load, stopped or is not read yet, and Solana that
// this page never knows (a deposit by another person).
function solNoteText() {
  if (solWallet() && solPartError()) return "Solana did not load, so its transactions are not shown here.";
  if (solActivityFailed()) return SOL_READ_FAILED.join(". ");
  const status = solPartSetup()?.status;
  if (!solPart() || status === "running") return SOL_LOST[status];
  if (solActivity() === null) return "Reading the Solana transactions…";
  return ((plainShown() ? "Public Solana activity includes wallet send proposals. Incoming transfers are outside this history." : "")
    + solLacks()).trim();
}
// The Solana rows that the list lacks: older proposals, and proposals that wait for their check.
const solLacks = () => (solOlderCount() > 0 ? " Older Solana proposals are available in Solana’s proposal history." : "")
  + (solActivityWaits() ? " Zigs still reads some Solana proposals, so more rows can show." : "");
function activityNote(pick) {
  const text = pick === "zec" ? null : solNoteText() || (solModuleUnread(pick) ? solModuleNote() : null);
  return text ? noteRow(text) : null;
}

const ACTIVITY_OUTCOMES = {
  landed: ["In a block", "ok"],
  sent: ["Submitted", "info"],
  sentUnsynced: ["Submitted", "info"],
  ended: ["Expired", ""],
  endedSigned: ["Expired · check outcome", "warn"],
  stopped: ["Stopped", "bad"],
  sendFailed: ["Check submission", "warn"],
  sentStopped: ["Check outcome", "warn"],
  check: ["Check outcome", "warn"],
  error: ["Check outcome", "warn"],
  held: ["Check outcome", "warn"],
  signingLost: ["Check outcome", "warn"],
  late: ["Check outcome", "warn"],
  refused: ["Needs attention", "warn"],
  approvalLost: ["Needs attention", "warn"],
  approvalChanged: ["Needs attention", "warn"],
};

function sentRow(ss, flying) {
  const inActivity = ui.tab === "activity";
  const stage = inActivity ? activityPaymentStage(ss) : null;
  const terms = stage === "landed" ? checkedApprovalTerms(ss) : null;
  const proposedDebit = inActivity && !terms;
  const handoff = inActivity && ui.activityReceipt?.gid === state.gid && ui.activityReceipt.id === ss.id;
  const outcome = stage === "stopped" && ss.status === "failed" ? ["Failed", "bad"]
    : stage === "stopped" && ss.status === "cancelled" ? ["Cancelled", ""]
      : ACTIVITY_OUTCOMES[stage] || (inActivity && !ss.broadcastTxid && ss.status === "broadcast"
        && stage !== "checking" ? ["Check submission", "warn"] : null);
  const chip = outcome ? el("span", { class: "badge " + outcome[1] }, outcome[0])
    : needsMyApproval(state.gid, ss) ? el("span", { class: "badge warn" }, "Your approval")
      : !inActivity && flying.has(ss) ? el("span", { class: "badge info" }, "Confirming")
      : statusChip(ss, approvalsDone(ss) === true);
  const recipients = inActivity && ss.note ? payeesOf(ss) : [];
  return el("button", {
    class: "row-item" + (inActivity ? " activity-payment-row" : ""), type: "button",
    "data-key": "pay-" + ss.id, "data-activity-handoff": handoff || null,
    "aria-current": ss.id === state.sid ? "true" : "false", onclick: () => openSession(ss.id),
  },
  el("span", { class: "tx-ico out", "aria-hidden": "true" }, icon("send")),
  el("span", { class: "ri-main" }, el("span", { class: "ri-title" }, payTitle(ss)),
    recipients.length ? el("span", { class: "ri-recipient" }, recipients.length === 1
      ? ["To ", el("span", { class: "ri-address-short" }, short(recipients[0].to, 6))]
      : recipients.length + " recipients") : null,
    el("span", { class: "ri-sub" }, "Zcash " + curNet().label + " · Proposed by " + proposer(ss)
      + " · " + when(ss.createdAt))),
  el("span", { class: "ri-end" }, money(terms?.total ?? leavesOf(ss), "md", proposedDebit ? "" : "out"),
    proposedDebit ? el("span", { class: "ri-amount-context small muted" }, "Proposed debit") : null, chip),
  el("span", { class: "chev" }, icon("chevronRight")));
}

const SOL_ICONS = { out: "send", in: "receive", "": "swap" };
// A Solana row opens the Solana section, which holds its proposal, as solInboxRow does. An Add
// SOL row reads like a received ZEC row: the chain and the slot, then who added it.
function solActivityRow(r) {
  const time = r.t ? " · " + when(r.t) : "", who = proposer({ by: r.by });
  const slot = r.slot ? " · slot\u00a0" + Number(r.slot).toLocaleString() : "";
  const subs = r.added ? [solNetwork() + slot, r.added + " by " + who + time]
    : [solNetwork() + " · Proposed by " + who + time];
  return el("button", {
    class: "row-item", type: "button", "data-key": "sol-act-" + r.id,
    onclick: r.added ? openSolana : openSolanaProposal(r.id),
  },
  el("span", { class: "tx-ico " + (r.sign || "out"), "aria-hidden": "true" },
    SOL_ICONS[r.sign] ? icon(SOL_ICONS[r.sign]) : null),
  el("span", { class: "ri-main" }, el("span", { class: "ri-title" }, r.title),
    subs.map((text) => el("span", { class: "ri-sub" }, text)),
    privacyBadge(el, r.added || r.publicSend ? "public" : "unknown",
      r.added || r.publicSend ? "Public transfer" : "Privacy in details")),
  el("span", { class: "ri-end" }, r.amount && r.unverified
    ? el("span", { class: "ri-sub" }, "Proposed · " + r.amount)
    : r.amount ? solAmount(r.amount, "md", r.sign) : null,
    el("span", { class: "badge " + r.tone }, r.word)),
  el("span", { class: "chev" }, icon("chevronRight")));
}

// The memos of a received payment, for display. A memo that is not text says so.
export const ON_CHAIN = "On chain · shared with all devices";

// Keep the same incoming transaction focused as Activity moves it from mempool to a block.
const incomingZecKey = (txid) => "zec-received:" + state.gid + ":" + netName(state.g) + ":" + txid;

function receivedRow(r) {
  const memos = memoTexts(r);
  return el("a", { class: "row-item", "data-key": incomingZecKey(r.txid), href: curNet().explorer + r.txid,
    target: "_blank", rel: "noopener", title: "View in Zcash explorer" },
    el("span", { class: "tx-ico in", "aria-hidden": "true" }, icon("receive")),
    el("span", { class: "ri-main" },
      el("span", { class: "ri-title" }, "Received ZEC",
        el("span", { class: "activity-explorer-mark", "aria-hidden": "true" }, icon("external"))),
      el("span", { class: "ri-sub" }, "Zcash " + curNet().label + " · block\u00a0"
        + r.height.toLocaleString()),
      privacyBadge(el, "shielded"),
      memos.map((m) => el("span", { class: "ri-memo" + (m === null ? " faint" : "") },
        m === null ? "Memo is not text" : m)),
      memos.length ? el("span", { class: "ri-sub" }, ON_CHAIN) : null,
      r.memo_pending && readsMemos(state.gid)
        ? el("span", { class: "ri-sub" }, "Memo not read yet") : null),
    el("span", { class: "ri-end" }, money(r.value, "md", "in"), el("span", { class: "badge " + (r.confirmed ? "ok" : "info") }, r.confirmed ? "Confirmed" : "Confirming")),
    el("span", { class: "chev", "aria-hidden": "true" }, icon("external")),
    el("span", { class: "sr-only" }, "Opens Zcash explorer in a new tab"));
}

// A payment that the server shows in its mempool and that no block holds yet. It has no block, no
// memo and no confirmation count. When a block holds it, the received row replaces this one.
function mempoolRow(m) {
  return el("a", { class: "row-item", "data-key": incomingZecKey(m.txid), href: curNet().explorer + m.txid,
    target: "_blank", rel: "noopener", title: "View in Zcash explorer" },
    el("span", { class: "tx-ico in", "aria-hidden": "true" }, icon("receive")),
    el("span", { class: "ri-main" },
      el("span", { class: "ri-title" }, "Receiving · not in a block yet",
        el("span", { class: "activity-explorer-mark", "aria-hidden": "true" }, icon("external"))),
      el("span", { class: "ri-sub" }, "Zcash " + curNet().label),
      privacyBadge(el, "shielded")),
    el("span", { class: "ri-end" }, money(m.value, "md", "in")),
    el("span", { class: "chev", "aria-hidden": "true" }, icon("external")),
    el("span", { class: "sr-only" }, "Opens Zcash explorer in a new tab"));
}

// The Approvals inbox: the payments that wait for this browser, for the other signers or for the
// network, and those that need attention, then one line for the Solana part. A row opens its
// payment; the drawer keeps every action. Empty buckets do not show.
function approvalsTab() {
  const c = curChain(), rows = inboxRows(), sol = solInbox(), flying = new Set(inFlight());
  const handoff = ui.approvalHandoff?.gid === state.gid ? ui.approvalHandoff : null;
  const session = handoff && state.sessions.find((ss) => ss.id === handoff.id);
  const bucket = session && BUCKETS.find(([id]) => rows[id].includes(session))?.[0];
  const sections = BUCKETS.map(([id, label]) => {
    const list = bucket === id ? rows[id].filter((ss) => ss !== session) : rows[id];
    const extra = solExtra(sol, id);
    const lost = id === "attention" ? lostNote(rows.lost) : null;
    if (!list.length && !extra && !lost) return null;
    const count = list.length + (Array.isArray(extra) ? extra.length : extra ? 1 : 0)
      + (lost ? rows.lost.length : 0);
    return el("section", { class: "approval-section approval-section--" + id, "aria-label": label },
      el("div", { class: "approval-section-head" }, el("h3", {}, label),
        el("span", { class: "approval-section-count" }, String(count))),
      el("div", { class: "approval-requests" }, list.map((ss) => guard(approvalRequest, ss, id, flying)), extra,
        lost));
  }).filter(Boolean);
  const other = sol?.text && !["review", "attention"].includes(sol.kind)
    ? el("p", { class: "small muted row-actions" }, sol.text, " ", openSolanaButton()) : null;
  return el("div", { class: "approvals-layout" },
    el("div", { class: "approvals-queue" }, inboxNote(sections.length > 0 || !!handoff, !!c),
      handoff ? approvalHandoffCard(handoff, session, bucket, flying) : null,
      solApprovalReadNote(sol, sol?.kind === "unavailable"), approvalSyncControls(c), ...sections, other),
    sections.length || bucket ? el("aside", { class: "approvals-support", "aria-label": "Wallet shared control" },
      SharedControlVisual({ required: state.g.t, total: state.g.n, loaded: state.seatsLoaded,
        participants: seatIds().map((i) => ({ id: i, name: state.seats[i] ? named(i) : "Device " + i,
          joined: !!state.seats[i] })) })) : null,
    el("div", { class: "approval-history-link" },
      el("div", {}, el("h3", {}, "Previous payments"),
        el("p", { class: "small muted" }, "Review recorded payments and their outcomes in Activity.")),
      el("button", { class: "btn ghost sm", type: "button", onclick: openWalletSection("activity") }, "View activity", icon("activity"))));
}

function approvalHandoffCard(handoff, session, bucket, flying) {
  const checking = state.pending || !state.sessionsLoaded || !!session?.checking;
  const detail = state.sessionsFailed ? "The wallet record could not be read. Check the payment list again."
    : !session || checking ? "Waiting for the wallet to read the recorded proposal."
    : "This payment is outside the current approval queue. You can check it in Activity.";
  const dismiss = () => {
    if (lockedVault || ui.approvalHandoff !== handoff || state.gid !== handoff.gid || ui.tab !== "approvals") return;
    ui.approvalHandoff = null;
    focusAfter(bucket ? "pay-" + handoff.id : "panel-approvals", true, { scroll: true, fallback: "panel-approvals" });
    render();
  };
  return el("section", { class: "approval-handoff", "aria-labelledby": "approval-handoff-title",
    "data-focus-scroll-anchor": "" },
    el("header", { class: "approval-handoff-head" },
      el("div", { class: "approval-handoff-title" }, icon("send"),
        el("h3", { id: "approval-handoff-title", "data-key": "approval-handoff", tabindex: "-1" }, "Payment from review")),
      el("button", { type: "button", class: "icon-btn", "aria-label": "Dismiss payment highlight",
        onclick: dismiss }, icon("close"))),
    bucket ? approvalRequest(session, bucket, flying, true) : [
      el("p", { class: "small muted", role: "status" }, detail),
      !session ? handoffAmount(handoff.review, "Reviewed total", true) : null,
      session && !checking && !state.sessionsFailed ? el("button", { type: "button", class: "btn sm",
        onclick: openWalletSection("activity") }, "Open Activity") : null,
    ]);
}

function handoffAmount(terms, title, withSource = false) {
  return el("span", { class: "approval-handoff-amount" },
    withSource ? el("span", { class: "small muted" }, groupName(state.gid) + " · Zcash " + curNet().label) : null,
    el("span", { class: "small muted" }, title),
    money(terms.total, "lg"),
    el("span", { class: "approval-handoff-fee" },
      el("span", { class: "small muted" }, "Network fee"), money(terms.fee)),
    terms.recipients.length === 1
      ? el("span", { class: "approval-handoff-recipient" },
        el("span", { class: "approval-handoff-recipient-head" },
          el("span", { class: "small muted" }, "Recipient"), money(terms.recipients[0].amount)),
        el("span", { class: "mono" }, addrGroups(terms.recipients[0].to)))
      : el("span", { class: "small muted" }, terms.recipients.length + " recipients"));
}

function approvalSyncControls(c) {
  if (!c) return null;
  const current = () => !lockedVault && ui.tab === "approvals" && curChain() === c;
  const lastSync = when(c.balAt);
  return el("div", { class: "sync" },
    el("button", { class: "btn sm", type: "button", "data-key": "approvals-refresh-zcash:" + c.gid,
      "aria-disabled": c.syncing ? "true" : null, onclick: async () => {
        if (!current() || c.syncing) return;
        try { await runSync(c); }
        catch (error) { if (current() && !error?.shown) showError(error); }
        finally { if (current()) react(); }
      } }, c.syncing ? "Refreshing Zcash…" : "Refresh Zcash"),
    lastSync ? el("p", { class: "small muted", role: "status" }, "Last successful Zcash sync: ",
      el("time", { datetime: new Date(c.balAt).toISOString() }, lastSync)) : null);
}

// Proposal amounts and recipients are labelled as such. No per-payment approval count is
// available in the inbox; the existing drawer reads and verifies those records when opened.
function approvalRequest(ss, bucket, flying, handoff = false) {
  const terms = handoff ? checkedApprovalTerms(ss) : null;
  return el("button", { class: "approval-request approval-request--" + bucket, type: "button",
    "data-key": "pay-" + ss.id, "aria-current": ss.id === state.sid ? "true" : "false",
    onclick: () => openSession(ss.id) },
    el("span", { class: "approval-request-top" },
      el("span", { class: "approval-request-type" }, icon("send"), "Outgoing payment"),
      el("span", { class: "small muted" }, when(ss.createdAt))),
    terms ? handoffAmount(terms, "Leaves the wallet")
      : el("span", { class: "approval-request-amount" }, money(ss.amount, "lg")),
    terms ? null : el("span", { class: "approval-request-recipient" }, payTitle(ss)),
    el("span", { class: "approval-request-meta" }, (handoff ? groupName(state.gid) + " · " : "") + "Zcash " + curNet().label
      + " · Proposed by " + proposer(ss)),
    el("span", { class: "approval-request-bottom" },
      el("span", { class: "approval-request-status" }, flying.has(ss) ? "Waiting for a block"
        : bucket === "review" ? "Awaiting your approval" : [bucket === "waiting" ? "Waiting · " : "",
          statusChip(ss, approvalsDone(ss) === true)]),
      el("span", { class: "approval-request-action" }, bucket === "review" ? "Review payment"
        : bucket === "attention" ? "View details" : "View progress",
        el("span", { "aria-hidden": "true" }, icon("chevronRight")))),
    el("span", { class: "approval-request-disclosure" }, terms ? "Open to check the payment and its approval status"
      : bucket === "review" ? "Proposed amount · verify recipient and total cost in review" : "Proposed amount"));
}

// Approvals that hold Send although the list has no record of their payment: the Overview counts
// them, so the inbox names them.
const lostNote = (ids) => ids.length ? el("p", { class: "row-note" }, ids.length === 1
  ? "A payment that you approved has no record here any more. Send stays held until it can no "
    + "longer go on chain."
  : ids.length + " payments that you approved have no record here any more. Send stays held "
    + "until they can no longer go on chain.") : null;

const openSolana = () => {
  ui.tab = "solana";
  ui.solanaAction = { gid: state.gid, action: "send" };
  focusAfter("panel-solana", true);
  render();
};
function openSolanaProposal(id) {
  const gid = state.gid, plain = plainShown();
  return () => {
    if (lockedVault || !gid || state.gid !== gid || plainShown() !== plain) return;
    ui.solanaProposal = { gid, plain, id };
    openSolana();
  };
}
// Form controls already present in the loaded Solana view use the render loop’s normal keys.
// Loading and setup screens keep their own focus when no payment form exists yet.
export const openSolanaControl = (id) => {
  ui.tab = "solana";
  ui.solanaAction = { gid: state.gid, action: "send" };
  if (sol) focusAfter("INPUT:" + id + ":0", true);
  render();
};
const openSolanaButton = () => el("button", { class: "btn sm", type: "button",
  onclick: openSolana }, "Open Solana");

// The Solana part of a bucket: in review, one row for each proposal that waits for this browser
// (the rule of the count); else, or while the list is empty, the one line of solLine. A row opens
// the Solana section, which holds the Approve buttons, as a Zcash row opens its drawer.
function solExtra(line, id) {
  if (!line || line.kind !== id) return null;
  const list = id === "review" ? solPendingRows() : [];
  return list.length ? list.map(solApprovalRequest)
    : el("p", { class: "row-note" }, line.text, " ", openSolanaButton());
}
// The existing Solana adapter supplies a title and proposer, not structured amounts or counts.
// Keep that summary intact and open the existing Solana review; do not infer missing facts.
function solApprovalRequest(r) {
  return el("button", { class: "approval-request approval-request--review", type: "button",
    "data-key": "sol-" + r.id, onclick: openSolanaProposal(r.id) },
    el("span", { class: "approval-request-type" }, icon("send"), "Solana proposal"),
    el("span", { class: "approval-request-recipient" }, r.title),
    el("span", { class: "approval-request-meta" },
      solNetwork() + " · Proposed by " + proposer({ by: r.by })),
    el("span", { class: "approval-request-bottom" },
      el("span", { class: "approval-request-status" }, "Awaiting your approval"),
      el("span", { class: "approval-request-action" }, "Review in Solana", el("span", { "aria-hidden": "true" }, icon("external")))),
    el("span", { class: "approval-request-disclosure" }, "Open Solana to inspect the complete proposal before approving."));
}
const solInboxRow = (r) => el("button", {
  class: "row-item", type: "button", "data-key": "sol-" + r.id, onclick: openSolanaProposal(r.id),
},
el("span", { class: "tx-ico out", "aria-hidden": "true" }, icon("send")),
el("span", { class: "ri-main" }, el("span", { class: "ri-title" }, r.title),
  el("span", { class: "ri-sub" }, solNetwork() + " · Proposed by " + proposer({ by: r.by }))),
el("span", { class: "ri-end" }, el("span", { class: "badge warn" }, "Your approval")),
el("span", { class: "chev" }, icon("chevronRight")));

// The payments of the open wallet by bucket. A payment whose facts cannot be read lands in
// "attention", never out of the list. `lost`: the ids of approvals here that still hold Send
// while the list has no record of their payment (dropped or rewritten). Only a list that arrived
// and passed its checks can lack a record.
export function inboxRows() {
  const held = new Set(heldApprovals());
  const rows = Object.fromEntries(BUCKETS.map(([id]) => [id, []]));
  for (const ss of state.sessions) {
    const b = inboxBucket(ss, held);
    if (b) rows[b].push(ss);
  }
  const listed = new Set(state.sessions.map((ss) => ss.id));
  const known = state.sessionsLoaded && !state.sessionsFailed && !state.pending;
  return { ...rows, lost: known ? [...held].filter((id) => !listed.has(id)) : [] };
}

function inboxBucket(ss, held) {
  try {
    const end = ended(ss), step = finishStep(ss);
    return bucketOf({
      // In the Check state the drawer offers no step (nextAction): no row either.
      sendRefused: !end && !ss.error && !expired(ss) && refusedSend(ss, step),
      landed: landed(ss), held: held.has(ss.id),
      check: !end && signingSeen(ss) && expired(ss),
      review: needsMyApproval(state.gid, ss), step, ended: end,
      error: !!ss.error, status: ss.status,
    });
  } catch (e) {
    log("inbox: payment " + ss.id + " not sorted: " + (e && e.message ? e.message : e));
    return "attention";
  }
}

const PUBLIC_APPROVAL_READ = {
  reading: "Reading public Solana proposals…",
  checking: "Checking public Solana proposals…",
  failed: "Public Solana proposals could not be read. The approval list may be incomplete. Reload the wallet to try again.",
};

function solInbox() {
  const setup = solPartSetup();
  const line = solLine({ on: solWallet(), error: solPartError(),
    loading: plainShown() ? !!(plainSol || plainLoading) : !!(sol || solLoading),
    setup, toApprove: solPending(), reading: solLoadingCount(), older: solOlderCount() });
  const readNotice = setup?.status === "ready" && PUBLIC_APPROVAL_READ[plainProposalRead()];
  if (!readNotice || line?.kind === "attention") return line;
  return line?.kind === "review" ? { ...line, readNotice } : { kind: "unavailable", readNotice };
}

function solApprovalReadNote(line, open = false) {
  if (!line?.readNotice) return null;
  const note = el("p", { class: "small muted", role: "status" }, line.readNotice);
  return open ? el("div", { class: "row-actions" }, note, openSolanaButton()) : note;
}

// The wallet can have a Solana part: the pool (testnet) or the plain part of a mainnet wallet.
const solWallet = () => solOn() || plainShown();

const INBOX_EMPTY = {
  failed: "The payments of this wallet could not be read. Reload the page.",
  loading: "Checking the payments of this wallet…",
  ignored: "No payment shows here. " + IGNORED_NOTE,
  zec: "No Zcash payment waits for this browser, the other devices or the network.",
  empty: "No payment waits for this browser, the other devices or the network.",
};
const INBOX_SYNC = {
  syncWaiting: ["Waiting for Zcash sync", "The Zcash approval list may be incomplete until the first sync finishes."],
  syncing: ["Syncing Zcash", "The Zcash approval list may be incomplete while syncing."],
  syncFailed: ["Zcash sync failed", "The Zcash approval list may be incomplete."],
};

function inboxReadState() {
  const c = curChain();
  return emptyState({ loaded: state.sessionsLoaded, failed: state.sessionsFailed,
    checking: state.pending, synced: chainReady(c), syncing: c?.syncing, syncFailed: !!c?.error,
    ignored: state.ignored, sol: solWallet() });
}

// Read and sync notices also appear next to retained proposals when the list may be incomplete.
function inboxNote(rows, canRefresh = false) {
  const why = inboxReadState(), sync = INBOX_SYNC[why];
  const detail = why === "syncFailed" && !canRefresh
    ? sync[1] + " On Overview, open Balance details (+) in Shielded ZEC, then choose Refresh." : sync?.[1] || INBOX_EMPTY[why];
  if (why === "failed") return el("div", { class: "callout bad", role: "alert" }, INBOX_EMPTY[why]);
  if (rows && !sync && why !== "loading") return null;
  if (rows) return el("p", { class: "small muted", role: "status" },
    sync ? [el("strong", {}, sync[0]), ". ", detail] : detail);
  const empty = why === "empty" || why === "zec";
  return el("section", { class: "approval-empty", role: "status" },
    el("span", { class: "approval-empty-mark", "aria-hidden": "true" }, sculptedIcon("approvals")),
    el("div", {}, el("h3", {}, empty ? (why === "zec" ? "No Zcash approvals waiting" : "No approvals waiting")
      : sync?.[0] || (why === "loading" ? "Checking payments" : "Some records could not be verified")),
    el("p", {}, empty ? "Payment requests and transactions in progress will appear here." : detail),
    empty ? el("p", { class: "approval-empty-detail" }, INBOX_EMPTY[why]) : null));
}

function activityTab() {
  const pick = chainPick(), all = activity(), list = all.filter(KEEP[pick]);
  const { proposals, receipts } = zcashHistoryLimits(pick);
  const incomplete = proposals || receipts || solModuleUnread(pick) || solReading(pick)
    || (pick !== "zec" && solActivityFailed());
  const count = list.length + (list.length === 1 ? " record" : " records");
  const summary = incomplete ? list.length ? count + " shown · history incomplete" : "History not fully read" : count;
  return el("section", { class: "activity-workspace", "aria-label": "Recorded wallet activity" },
    el("div", { class: "activity-toolbar" },
      solPart() ? chainSelect(pick) : el("span", { class: "activity-network small muted" }, "Zcash activity"),
      el("span", { class: "activity-record-count small muted", role: "status" },
        summary + (pick === "all" ? "" : " · " + (pick === "sol" ? "Solana" : "Zcash")))),
    activityLimit(pick),
    el("div", { class: "activity-ledger" },
      list.length ? historyNote(proposals) : null,
      list.length || proposals ? historyNote(receipts) : null,
      list.length ? datedActivityRows(list, pick) : activityEmpty(pick, all.length > 0)),
    el("div", { class: "row-actions activity-resume", "aria-label": "Continue wallet operations" },
      el("button", { class: "btn sm", type: "button", onclick: openWalletSection("approvals") }, "Continue payment approvals"),
      plainAdded() ? el("button", { class: "btn sm", type: "button", onclick: openSolana }, "View public Solana sends") : null,
      isMainnet() && !globalThis.zigsPrivateSession ? el("button", { class: "btn sm", type: "button", onclick: openWalletSection("swap") }, "Resume saved swaps") : null),
    list.some((row) => row.r) ? el("p", { class: "activity-date-note small muted" },
      "Dates for received Zcash are estimated from block heights.") : null,
    receivedNote(list),
    el("details", { class: "activity-history-help" },
      el("summary", {}, "About this history"),
      securityExplanation("activity")));
}

function datedActivityRows(list, pick) {
  const flying = new Set(inFlight());
  return groupLedgerDates(list).map((group) => el("section", { class: "activity-day",
    "aria-labelledby": "activity-day-" + group.key },
    el("header", { class: "activity-day-heading" }, el("h3", { id: "activity-day-" + group.key }, group.label),
      el("span", {}, group.rows.length + (group.rows.length === 1 ? " record" : " records"))),
    activityRows(group.rows, pick, "", flying)));
}

function activityEmpty(pick, filtered) {
  const [head, text] = emptyText(pick);
  const complete = head === "No activity yet";
  return el("div", { class: "activity-empty" + (complete ? "" : " activity-unavailable"), role: "status" },
    el("span", { class: "activity-empty-art", "aria-hidden": "true" }, sculptedIcon("activity")),
    el("h3", {}, complete ? filtered ? "No matching activity" : "Your activity starts here" : head),
    el("p", { class: "small muted" }, complete && filtered
      ? "No recorded activity matches this network. Choose All activity to see the other records." : text),
    complete && filtered ? el("button", { class: "btn ghost sm", type: "button",
      "data-key": "activity-reset", onclick: () => {
        focusAfter("activity-filter-all", true); chooseChain("all");
      } }, "Show all activity") : null);
}

function activityLimit(pick) {
  const text = pick === "zec" ? null : solNoteText() || (solModuleUnread(pick) ? solModuleNote() : null);
  if (!text) return null;
  const status = solPartSetup()?.status;
  const title = solPartError() || solActivityFailed() ? "Solana history unavailable"
    : solModuleUnread(pick) ? "Loading Solana activity"
    : status === "stopped" ? "Solana is stopped"
      : status === "differs" ? "Solana keys differ"
        : status === "running" ? "Solana setup in progress"
          : solActivity() === null ? "Reading Solana activity"
            : solActivityWaits() ? "Checking more Solana proposals"
              : plainShown() ? "About public Solana activity" : "Solana activity may be incomplete";
  return el("details", { class: "activity-limitation" },
    el("summary", {}, el("span", { class: "activity-info-mark", "aria-hidden": "true" }, "i"),
      el("span", {}, title)),
    el("div", { class: "activity-limitation-body small muted" }, el("p", {}, text)));
}

// Read existing module availability flags without starting or retrying a network operation.
const solModuleUnread = (pick) => pick !== "zec" && (plainShown()
  ? plainAdded() && (!plainSol || solPartSetup() === null)
  : solOn() && !sol && !!(solLoading || solError));
const solModuleNote = () => solPartError()
  ? "Solana did not load, so its transactions are not shown here. Open Solana for details."
  : "Solana is still loading. Its activity is not available yet.";

function deviceRoster() {
  const known = deviceRosterKnown();
  const devices = known ? seatIds() : seatIds().filter((i) => state.seats[i]);
  return el("section", { class: "card" },
    el("div", { class: "card-pad", style: "padding-bottom:14px" },
      el("div", { class: "card-head" },
        el("span", { class: "small muted" }, ruleText(state.g.t, state.g.n))),
      !known ? deviceRosterReadNotice("panel-members")
        ?? el("p", { class: "small muted", role: "status" }, "Reading device records…") : null,
      !known && devices.length ? el("p", { class: "small muted" }, "Previously read devices") : null),
    devices.length ? el("div", { style: "border-top:1px solid var(--line)" },
      devices.map((i) => guard(memberRow, i, !known))) : null);
}

function membersTab() {
  return el("div", { class: "page", style: "gap:16px" }, deviceRoster(),
    changeSignersCard(),
    el("section", { class: "card card-pad" },
      el("h3", { style: "font-size:15px" }, "Invite link"),
      el("p", { class: "small muted" }, "To use a device of this wallet in another browser, open "
        + "this invite link there and restore the backup file of its key share. The link holds "
        + "the wallet secret, so share it only with the people who use this wallet. "
        + senderNote("each person who opens it")),
      el("div", { class: "row-actions" }, copyBtn(inviteLink(state.gid), "Copy link")),
      secretQr(inviteLink(state.gid), "wallet", true)));
}

// FROST fixes the signers when the key is made, so a change means a new wallet and one payment.
function changeSignersCard() {
  const moving = !!state.g.movedTo;
  return el("section", { class: "card card-pad" },
    el("h3", { style: "font-size:15px" }, "Add or remove devices"),
    el("p", { class: "small muted" }, "The devices and the approval rule are part of the wallet "
      + "key, so they cannot change in place. To change them, create a new wallet with the devices "
      + "you want, then move the Zcash funds to it." + solStays()),
    el("p", { class: "small muted" }, "Removed devices retain their old key share and viewing access."),
    migrationScope(),
    el("details", { class: "workflow-details" }, el("summary", {}, "What removed devices can still access"),
      el("p", { class: "small muted" }, DEVICE_CHANGE_PRIVACY)),
    el("div", {}, moving
      ? el("button", { class: "btn", type: "button", onclick: () => { ui.tab = "overview"; render(); } }, "See the move")
      : el("button", { class: "btn", type: "button", disabled: !localSeats().length, onclick: () => { ui.move = true; render(); } }, "Change devices")));
}

function migrationScope() {
  return el("details", { class: "workflow-details", "data-migration-scope": "" },
    el("summary", {}, "What changes for each asset"),
    el("ul", { class: "small" },
      el("li", {}, "Zcash: create and check the replacement wallet, then approve each transfer under the old rule. More than one payment may be needed."),
      el("li", {}, "SOL and USDC: stay under the old Solana arrangement. Review and move them separately; this operation does not replace their devices or approval rule."),
      el("li", {}, "Future Zcash receipts: share the replacement wallet’s checked address. Payments to the old address still belong to the old wallet.")),
    el("p", { class: "small muted" }, "An empty balance after the last sync is not a promise that no later payment will arrive. Keep the old wallet accessible until every asset is accounted for."));
}

function seatBadge(i) {
  const v = seatCheck(i);
  if (v === null) return el("span", { class: "badge" }, STAGE_LABEL[seatStage(i)]);
  const text = v ? "Address checked" : "Rejected address";
  return el("span", { class: "badge " + (v ? "ok" : "bad") }, text);
}

const keyBackupButton = (i) => el("button", {
  class: "btn sm", type: "button", onclick: () => openBackup(i),
}, "Back up key share");

// The line under a device: its number, unless its title is "Device N" already, and when it joined.
function memberSub(i, s) {
  const joined = s ? "joined " + when(s.at) : "";
  if (seatTitle(i, s) !== "Device " + i) return "Device " + i + (joined && " · " + joined);
  return joined && "J" + joined.slice(1);
}

function memberRow(i, retained) {
  const s = state.seats[i], mine = s && seatMine(i) && sec(state.gid, i);
  const title = el("span", { class: "ri-title" }, seatTitle(i, s),
    mine ? el("span", { class: "you" }, "You") : null);
  const sub = el("span", { class: "ri-sub" }, memberSub(i, s));
  const backup = mine && sec(state.gid, i).keyPackage ? keyBackupButton(i) : null;
  return el("div", { class: "member" }, avatar(i, "lg"), el("div", { class: "ri-main" }, title, sub),
    el("div", { class: "m-actions" }, retained ? el("span", { class: "badge" }, "Last read") : seatBadge(i), backup));
}

// The Solana files that the page lists: the plain part of a served mainnet wallet, else the pool.
const SCOPE_OF = { ready: "ready", stopped: "stopped" };
// A plain part with keys that differ is out of use, as the Solana tab says.
const scopeOfStatus = (status) =>
  (plainShown() && status === "differs" ? "stopped" : SCOPE_OF[status]);
function solScope(f) {
  const known = scopeOfStatus(solPartSetup()?.status);
  if (known) return known;
  if (solPartError()) return "unavailable";
  const none = plainShown() ? !plainAdded() : !f.solWanted && (!solOn() || solNotAdded());
  return none ? "none" : "pending";
}

// Read existing wallet and progress facts for the display-only security dashboard.
// None of these presentation values authorize setup, signing, export, restore or spending.
function securityRecoveryTab(formed = true) {
  const f = guidedState(), mine = localSeats(), scope = solScope(f);
  const rosterKnown = deviceRosterKnown();
  const signers = seatIds().map((id) => {
    const s = state.seats[id], local = mine.includes(id), held = local ? sec(state.gid, id) : null;
    const progress = f.backups.find((b) => b.seat === id), part = local ? solFile(id) : null;
    const hasSol = !!part && !part.unknown && !part.missing;
    const checked = seatCheck(id);
    return { id, label: s?.name || "Device", local, joined: !!s, rosterUnknown: !rosterKnown,
      joinedAt: s?.at ? when(s.at) : "",
      address: checked === true ? "Address checked" : checked === false ? "Rejected address"
        : STAGE_LABEL[seatStage(id)],
      zec: { has: !!held?.keyPackage, saved: local ? seatBackedUp(held || {}) || progress?.zecChecked : progress?.zecSaved,
        checked: progress?.zecChecked, reported: progress?.reported, restored: !!held?.restored,
        checkable: local && !!held?.keyPackage && checked === true },
      sol: scope === "none" ? null : { has: hasSol, ...part,
        unknown: local && !part ? true : part?.unknown,
        failed: scope === "unavailable" || part?.failed,
        checked: progress?.solChecked, reported: progress?.reported,
        saved: local ? hasSol && (part.saved || progress?.solChecked) : progress?.solSaved,
        checkable: local && hasSol && checked === true && scope === "ready" },
    };
  });
  // Preserve the existing lazy read. Opening this page never initiates a ceremony.
  if (signers.some((s) => s.sol?.unknown && !s.sol.failed) && solOn()
    && scope !== "stopped") solLoad();
  const restoreInput = el("input", { id: "security-restore-input", type: "file",
    accept: ".zigsbackup,.json,application/json", hidden: true,
    onchange: (ev) => {
      const file = ev.target.files[0]; ev.target.value = "";
      if (file) restore(file);
    } });
  const muted = signedMode(state.gid) && mine.find((i) => !canWriteAs(i));
  const facts = { walletId: state.gid, n: state.g.n, t: state.g.t, formed, signers, solScope: scope, rosterKnown,
    rosterIssue: state.seatReadIssue?.status, rosterNotice: deviceRosterReadNotice("panel-recovery"),
    blocked: f.blocked || (muted ? "This browser has no signing key for device " + muted
      + ". Restore that device’s recovery file." : ""),
    storageIssue: f.storageIssue, reportIssue: f.reportIssue,
    openSolana: solTabOn() || plainShown() ? openWalletSection("solana") : null };
  return securityDashboard(facts, {
    backup: (id, chain, ev) => chain === "sol" ? act(() => solBackup(id))(ev) : openBackup(id),
    check: (id, chain) => openBackupCheck(id, chain),
    setup: openWalletSection("overview"),
    guide: act(() => { beginGuided(state.gid); ui.tab = "overview"; render(); }),
    restoreInput, restore: () => restoreInput.click(), settings: openWalletSection("settings"),
    approvals: openWalletSection("approvals"),
  }, {
    invite: el("details", { class: "security-explainer" }, el("summary", {}, "Private wallet invite link"),
      el("section", {}, el("p", {}, "To open this wallet in another browser, use its private invite link there and restore the existing device’s recovery file. "
        + "The link contains the wallet secret. Share it only with people who use this wallet. It does not create an independent device. "
        + senderNote("each person who opens it")),
      el("div", { class: "row-actions" }, copyBtn(inviteLink(state.gid), "Copy private invite link")),
      secretQr(inviteLink(state.gid), "wallet", true))),
    management: formed ? changeSignersCard() : el("p", {}, "Finish the existing wallet setup before changing devices."),
    solana: solSecurityDetails(),
    lost: lostText(state.g.t, !!solStays()),
  });
}

const lostText = (t, sol) => "Keep the devices that still work, and do not delete their data. "
  + "While " + t + " distinct shares remain usable, they can move the Zcash funds to a new wallet using Advanced wallet management"
  + (sol ? "; a Solana part does not move this way" : "") + ". With fewer, "
  + "first restore devices from their files. Zigs cannot go around the approval rule. A lost "
  + "device can still hold its key share, so move the funds when you can.";

function settingsTab() {
  const host = chain?.url ? new URL(chain.url).host : new URL(curNet().servers[0]).host;
  return el("div", { class: "page settings-page preferences-page" },
    generalSettings(),
    networkPrivacySettings(memoSwitch(host),
      settingsDisclosure("Data providers and privacy", "What services and wallet members can see.", privacyText(host))),
    settingsGroup("Current wallet", descriptionEditor(),
      settingsDisclosure("Wallet details", "Address, network and wallet configuration.", walletFacts()), solAccountSettings()),
    browserSettings(),
    helpView(settingsRow("Replay setup guide", "Review wallet setup and optional recovery-file checks.",
      el("button", { class: "btn sm", type: "button", onclick: act(() => {
        beginGuided(state.gid, { replay: true }); ui.tab = "overview"; render();
      }) }, "Open guide"))),
    settingsGroup("Advanced", technicalDetails()), labsSettings());
}

function takeSolDetailsTarget(surface) {
  const target = ui.solDetailsTarget;
  if (target?.gid !== state.gid || target.surface !== surface) return false;
  ui.solDetailsTarget = null;
  return true;
}

function solAccountSettings() {
  if (!solWallet()) return null;
  const body = solDetails("settings");
  const details = settingsDisclosure("Solana account", "Fee accounts, sending setup and account details.", body);
  details.setAttribute("data-key", "sol-settings");
  details.setAttribute("tabindex", "-1");
  // The receive-page link opens this destination; ordinary Settings visits keep it collapsed.
  if (takeSolDetailsTarget("settings")) details.open = true;
  return details;
}

function solSecurityDetails() {
  if (!solWallet()) return null;
  return el("details", { class: "security-explainer sol-security-details", "data-key": "sol-security",
    tabindex: "-1", open: takeSolDetailsTarget("security") },
    el("summary", {}, "Solana privacy & custody"), solDetails("security"));
}

function descriptionEditor() {
  const gid = state.gid, saved = descriptionOf(gid), id = "wallet-description-" + gid;
  const input = el("textarea", { id, class: "input", rows: "3",
    maxlength: "280", "aria-label": "Edit wallet description", "aria-describedby": id + "-help" }, saved.text);
  const error = el("p", { class: "preference-error", role: "alert", id: id + "-error" });
  const cancel = () => { input.value = saved.text; error.textContent = "";
    details.open = false; details.querySelector("summary").focus(); };
  const form = el("form", { class: "wallet-description-editor", onsubmit: (ev) => {
    ev.preventDefault();
    try {
      setWalletDescription(gid, input.value);
      details.open = false; showBanner("ok", "Description saved.");
      focusAfter("description-summary-" + gid, true); render();
    } catch {
      error.textContent = "Couldn’t save your description. Your draft is kept. Check browser storage and try again.";
      showBanner("bad", error.textContent);
    }
  } }, el("label", { class: "field", for: id },
  el("span", {}, "Edit wallet description"), input),
  el("p", { class: "small muted", id: id + "-help" },
    "Saved only in this browser’s local notes, outside the encrypted vault. Not included in wallet recovery files or shared with other members. Avoid sensitive information."),
  saved.error ? el("p", { class: "callout warn", role: "alert" }, saved.error) : null,
  error,
  el("div", { class: "row-actions" }, el("button", { class: "btn sm", type: "button", onclick: cancel }, "Cancel"),
    el("button", { class: "btn primary sm", type: "submit", disabled: !!saved.error }, "Save description")));
  const details = el("details", { class: "preference-disclosure description-disclosure", "data-link": "description-" + gid },
    el("summary", { class: "preference-row", "data-key": "description-summary-" + gid },
      settingsLabel("Wallet description", saved.text || "Add a private note to recognize this wallet."),
      el("span", { class: "preference-action", "aria-hidden": "true" }, saved.text ? "Edit" : "Add")),
    el("div", { class: "preference-detail" }, form));
  return details;
}

function checkedBadge() {
  const rejected = rejectedSeats(), ver = verifiedCount(), n = state.g.n;
  if (rejected.length) {
    const text = "Device " + rejected.join(", ") + " rejected this wallet";
    return el("span", { class: "badge bad" }, text);
  }
  return el("span", { class: "badge " + (ver === n ? "ok" : "") }, ver + " of " + n + " devices");
}

// The facts that a person reads. The ones that only support reads are in technicalFacts.
function walletFacts() {
  const w = state.wallet, net = curNet();
  const address = addrHidden()
    ? settingsRow("Wallet address", "Shown after this device checks it against its key share.", el("span", { class: "preference-state" }, "Hidden"))
    : el("div", { class: "preference-address" }, settingsRow("Wallet address", short(w.address, 12), copyBtn(w.address, "Copy address")),
      settingsDisclosure("View full address", null, el("div", { class: "addr-full" }, addrGroups(w.address))));
  return [address,
    settingsRow("Network", isMainnet() ? "Send and receive ZEC on the Zcash network." : "Test coins have no monetary value.",
      el("span", { class: "preference-value" }, "Zcash " + net.label)),
    settingsRow("Required approvals", state.g.t === state.g.n ? "Every device must approve a payment." : "Any " + state.g.t + " devices must approve each payment.",
      el("span", { class: "preference-value" }, state.g.t + " of " + state.g.n + " devices")),
    settingsRow("Devices joined", "Enrolled in this wallet. This does not indicate who is online.",
      el("span", { class: "preference-value" }, seatIds().filter((i) => state.seats[i]).length + " of " + state.g.n)),
    settingsRow("Address checks", "Devices that checked the wallet address, separate from enrollment.", checkedBadge()),
  groupVersion() === 1 ? el("p", { class: "small muted" },
    "This wallet was made before quantum recoverability (ZIP 2005). To get it, move the funds "
    + "to a new wallet with Change devices.") : null];
}

function technicalFacts() {
  const w = state.wallet;
  return el("dl", { class: "kv" },
    el("dt", {}, "Created at block"), el("dd", { class: "mono" }, fmtInt(w.birthday)),
    el("dt", {}, "Wallet key"), el("dd", { class: "hex" }, w.group_verifying_key),
    usesV2(groupVersion()) ? [el("dt", {}, "Key setup"),
      el("dd", {}, "Built to ZIP 2005 (Proposed) so that funds can be recovered if quantum "
        + "computers break today's keys.")] : null,
    signedMode(state.gid) ? [el("dt", {}, "Signed writes"), el("dd", {}, "Each device signs the "
      + "documents that matter, such as approvals and results, and Zigs ignores such a document "
      + "without a valid signature. The wallet document has no signature, so anyone who has the "
      + "invite link can change it. This device keeps the first number of devices, approval rule, "
      + "version, network and message room that it saw. Other fields can change, such as the "
      + "name, the move to a new wallet and the Solana hint. Funds move only through a payment "
      + "that the devices approve. Payment status and processing progress marks are unsigned. "
      + "Optional recovery progress reports are signed by the reporting device; they are reports, "
      + "not proof that its recovery files remain safe.")] : null);
}

// The box builds its content only while it is open: `ui.technical` holds the wallet that has it
// open, so a redraw keeps it open. A toggle that the flag already says changes nothing.
function technicalDetails() {
  const open = ui.technical === state.gid;
  const toggle = (ev) => {
    if (ev.currentTarget.open === (ui.technical === state.gid)) return;
    ui.technical = ev.currentTarget.open ? state.gid : null;
    render();
  };
  return el("details", { class: "preference-disclosure", open: open || null, ontoggle: toggle },
    el("summary", { class: "preference-row" }, settingsLabel("Technical wallet details", "Keys, wallet structure and verification information."),
      el("span", { class: "preference-chevron", "aria-hidden": "true" }, icon("chevronRight"))),
    open ? el("div", { class: "preference-detail" }, technicalBody()) : null);
}

function technicalBody() {
  const w = state.wallet;
  return el("div", { class: "technical" },
    el("p", { class: "small muted" }, "These facts are for people who check the wallet. Never "
      + "share a backup file or an invite link."),
    technicalFacts(),
    el("details", {}, el("summary", {}, "Viewing key"),
      el("div", { class: "addr-full", style: "margin-top:10px" }, w.ufvk),
      el("div", { style: "margin-top:8px" }, copyBtn(w.ufvk, "Copy viewing key"))),
    el("p", { class: "small faint" }, "The viewing key shows every payment of this wallet. "
      + "Share it only with people who may see your balance."),
    activityLog());
}

function privacyText(host) {
  return [el("p", { class: "small muted" }, "Your signing share is created and used in this browser. "
    + "A recovery file exports that device’s share. Clearing site data or closing a private window may remove browser data. "
    + "The group server stores encrypted wallet content, but can see connection IP addresses and timing. "
    + "Other wallet members can read the shared wallet’s balances and payments."),
  el("p", { class: "small muted" }, "The current blockchain data service is " + host + ". "
    + "Sync downloads blocks and resumes from the saved browser state. Direct data providers see your IP address. "
    + "On testnet, requests normally pass through the Zigs Worker: the upstream node sees the Worker IP, "
    + "while the Worker sees your browser IP. A direct fallback provider sees your IP. "
    + "A mainnet wallet asks ChainSafe’s public server directly, and that server sees your IP. "
    + "These requests do not send your signing key."),
  el("p", { class: "small muted" }, "Incoming memo retrieval additionally identifies transactions that pay this wallet. "
    + "Its consent and caching details are under Privacy & Network. Wallet descriptions are local notes outside the encrypted vault, "
    + "not shared wallet metadata or recovery-file contents. Full network disclosures, including Solana services, are in Help & Support.")];
}

// The setting that lets this browser read memos. It names the leak: the light-wallet server learns
// which transactions pay this wallet.
function memoSwitch(host) {
  const gid = state.gid, on = readsMemos(gid);
  const details = settingsDisclosure("Incoming payment memos", "Privacy & Data · this wallet on this browser.",
    el("p", { class: "small" }, "To read incoming memos, Zigs requests each paying transaction from a blockchain data provider. "
      + "The service learns which transactions pay this wallet. Direct providers also see your IP address; "
      + "the Zigs Worker sees it when requests are proxied. Memos already downloaded stay after you turn retrieval off."),
    el("p", { class: "small muted" }, "Current service: " + host + ". Testnet normally uses the Zigs Worker proxy, "
      + "with a direct provider as fallback. The upstream node sees the Worker IP on the proxy path. "
      + "This is off by default, and applies only to this wallet in this browser."),
    el("div", { class: "row-actions" }, el("button", { class: "btn sm", type: "button", onclick: () => {
      details.open = false; details.querySelector("summary").focus();
    } }, "Cancel"),
    el("button", { class: "btn sm" + (on ? "" : " primary"), type: "button",
      onclick: act(() => { setMemoReading(gid, !on); details.open = false; }),
    }, on ? "Turn off memo retrieval" : "Enable incoming memos")));
  details.classList.add("memo-switch");
  details.dataset.link = "memo-" + gid;
  details.querySelector("summary").insertBefore(el("span", { class: "preference-state" }, on ? "On" : "Off"),
    details.querySelector(".preference-chevron"));
  return details;
}

export function activityLog() {
  if (!state.log.length) return null;
  return el("details", {}, el("summary", {}, "Activity in this browser"),
    el("div", { class: "log" }, state.log.join("\n")));
}
