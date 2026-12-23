import { balanceSide, rowAmount, rowMove, rowSplit, rowTitle, sideHero, walletSplit }
  from "./app-balance-sides.js";
import { Z } from "./app-engine.js";
import { mainnetSetup } from "./tor-setup-policy.js";
import { fileRecoveryPaused, progress as fileSetupProgress } from "./file-setup-store.js";
import { giftInvoiceReference } from "./app-giftcards.js";
import { contactSupportCard } from "./app-support.js";
// The wallet page: its sections (overview, activity, messages, signers, settings, Solana).
import { fmtInt, seatBackedUp, usesV2 } from "./util.js";
import { IGNORED_NOTE } from "./signed.js";
import { inbox, log, ready, showBanner, showDescriptionSaved, showError, state, ui } from "./app-state.js";
import { counted, fmtZec, loadingWindow, short, when } from "./app-kit.js";
import { groupLedgerDates } from "./activity-dates.js";
import { gkeys, lockedVault, mySeatSecrets, passkeyProtected, sec, vault } from "./app-keystore.js";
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
  act, addrGroups, avatar, copyBtn, countBadge, el, emptyPanel, errorPanel, groupName, guard,
  leavesOf, memoTexts, money, skeleton, stateSkeleton,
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
import { browserSettings, loadingView, protectThisDevice, walletSecuritySetting } from "./app-shell.js";
import { focusAfter, react, render, renderReceive } from "./app-loop.js";
import { openCommandMenu } from "./app-command-menu.js";
import { checkingProposal, openSendPage, receiveAfterSetup, sendWorkspace } from "./app-send.js";
import { pendingP2shSendCard } from "./app-p2sh-send.js";
import { groupTaddress } from "./app-taddress.js";
import { deviceRosterKnown, deviceRosterReadNotice, guidedSetupView, setupView, solSetupCard, solUnfinished } from "./app-setup.js";
import { generalSettings, planSettings, settingsDisclosure, settingsGroup, settingsLabel, settingsRow } from "./app-settings-ui.js";
import { labsSettings } from "./app-network-privacy.js";
import { helpView } from "./app-help.js";
import {
  sol, solActivity, solBackup, solBalance, solError, solFile, solLoad, solLoading, solMode,
  solActivityWaits, solActivityFailed, solLoadingCount, solOlderCount, solOn, solPending, solPendingRows, showPublicSide,
  solSetup,
  canRetrySolLoad, solNotAdded, solObserveOverview, solPartError, solPartSetup, solRetry,
  solSync, solTab, solTabOn, solUsdcUnits,
  plainAdded, plainLoading, plainNotAdded, plainOn, plainProposalRead, plainRead, plainSetup, plainShown, plainSol,
  plainTab, solDetails,
} from "./app-sol.js";
import {
  pendingShortcut, plainRow, solRow, zecInProgress,
  zecTotal,
} from "./overview-model.js";
import { icon, sculptedIcon } from "./app-icons.js";
import { heliusSwapCredit } from "./app-swap-branding.js";
import { zi } from "./zigs-brand.js";
import { localDevicesWarning } from "./app-local-devices.js";
import { positionOverviewPopover } from "./overview-popover.js";
import { beginGuided, guidedEnabled, guidedState, resumeGuided } from "./app-guided-setup.js";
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
import { orderWallets } from "./wallet-order.js";
import { walletHeadingMarble } from "./app-wallet-marble.js";
import { portfolioOverview } from "./app-portfolio.js";
import { formatUsdcUnits } from "./shielded-assets.js";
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
        : rejected ? "This device could not be verified. Reopen the original recovery file. "
          + "Use the encrypted file you saved for device " + seat + " of this wallet. "
          + "Check its wallet and device details before restoring. Keep the file and passphrase private."
          : "Checking the original wallet and device."),
    verified ? el("dl", { class: "kv restore-review-details" },
      el("dt", {}, "Short wallet reference"), el("dd", {}, state.gid.slice(-10).toUpperCase(),
        el("span", { class: "small muted" }, " · Last 10 characters for support")),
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
    (state.g.networkOmitted ? "The wallet record is missing its network. "
      : "The wallet record does not match the network recorded in this browser. ") + scope
    + " Confirm the network with the other people who use this wallet before sharing an address or paying.");
}

const NO_SIGNING_WALLET = "This wallet needs signatures, and this browser cannot check them. "
  + "This check cannot tell whether your device still belongs to the wallet. "
  + "Keep this browser’s data. Check the device list on another enrolled device or update this browser.";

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
 * from them. Wallet actions open the Solana tools as a contextual route.
 */
export function walletSections() {
  const pendingSol = solPending();
  const sections = [
    ["overview", "Overview"],
    ["send", "Send"],
    ["approvals", "Approvals",
      countBadge(toApprove(state.gid).length + pendingSol, "to approve", "attn")],
    ["activity", "Activity"],
    ["messages", "Messages", countBadge(unreadIn(state.gid), "unread", "note")],
    ["members", "Devices"], ["recovery", "Security"], ["settings", "Settings"],
  ];
  if (globalThis.zigsPrivateSession) return sections.filter(([id]) =>
    ["overview","send","approvals","activity","recovery"].includes(id));
  if (hasSolanaSection()) sections.push(["solana", "Solana",
    countBadge(pendingSol, "to approve", "attn")]);
  return sections;
}

export const canOpenSolanaTools = () =>
  (!globalThis.zigsPrivateSession || !!globalThis.zigsPrivateSession.solana)
  && (solTabOn() || plainShown());

const hasSolanaSection = () => !globalThis.zigsPrivateSession && (solTabOn() || plainShown());
/** The section that the page shows: ui.tab when the wallet has it, else Overview. */
export function currentSection(sections) {
  if (ui.tab === "solana" && canOpenSolanaTools()) return ["solana", "Solana"];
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
    receiveAfterSetup(), plainShown() ? plainTab() : solTab()),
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
    globalThis.zigsPrivateSession || ui.sendReview || checkingProposal() ? null
      : el("button", { type: "button", class: "btn ghost sm", style: "justify-self:start",
        "data-key": "send-requests", onclick: openWalletSection("requests") }, "Payment requests"))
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

function activityToggleBar(id) {
  if (id !== "approvals" && id !== "activity") return null;
  const pending = toApprove(state.gid).length + solPending();
  const pill = (tab, text, badge) => {
    const active = id === tab;
    return el("button", {
      type: "button",
      "aria-pressed": String(active),
      onclick: () => { ui.tab = tab; focusAfter("panel-" + tab, true); render(); },
    }, text, badge || null);
  };
  return el("div", {
    class: "ds-choices", role: "group", "aria-label": "Activity view",
  },
  pill("approvals", "Approvals", countBadge(pending, "waiting", "attn")),
  pill("activity", "History"));
}

export function walletView(head, why) {
  const [id, label] = currentSection(walletSections());
  return el("div", { class: "page wallet-page" }, head,
    el("section", { id: "panel-" + id, "data-key": "panel-" + id, tabindex: "-1",
      "aria-label": label, class: "panel" },
    id === "overview" ? null : pageHeading(id, id === "approvals" || id === "activity" ? "Activity" : label),
    activityToggleBar(id),
    id === "send" ? giftInvoiceReference() : null,
    BODIES[id]()));
}

export const walletHeader = (g = state.g) => groupHead(g, true, null, true);

function walletNetworkBadge(g) {
  const labels = [];
  if (netName(g) !== "mainnet") labels.push("Zcash " + netOf(g).label);
  if (solWallet() && solPartSetup()?.status === "ready"
    && (!globalThis.zigsPrivateSession || globalThis.zigsPrivateSession.solana)
    && solNetwork() !== SOLANA_MAINNET) labels.push(solNetwork());
  return labels.length ? el("span", { class: "badge plain dashboard-network",
    "data-network-kind": netName(g) }, labels.join(" · ")) : null;
}

function groupHead(g, ready, why, persistent = false) {
  const old = state.groups.find((x) => x.id === g.movedFrom);
  const approvals = ui.tab === "approvals", overview = ready && ui.tab === "overview" && state.gid === g.id;
  const recovery = ui.tab === "recovery", compact = persistent || approvals || overview || recovery;
  const rosterKnown = !compact && deviceRosterKnown();
  const seated = rosterKnown ? seatIds().filter((i) => state.seats[i]).length : null;
  const rosterStatus = state.seatReadIssue?.status;
  const destinations = orderWallets(state.groups.filter((wallet) => !wallet.unreadable));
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
const CMDK_KEY = /Mac|iPhone|iPad|iPod/i.test(globalThis.navigator?.platform || "")
  ? "⌘K" : "Ctrl K";
const cmdkButton = () => el("button", {
  class: "btn ghost sm wallet-cmdk-trigger", type: "button",
  "aria-label": "Search sections and wallets (" + CMDK_KEY + ")",
  title: "Quick jump (" + CMDK_KEY + ")",
  onclick: () => openCommandMenu(),
}, icon("search"), el("span", { class: "wallet-cmdk-label" }, "Search"),
  el("kbd", { class: "kbd-hint", "aria-hidden": "true" }, CMDK_KEY));

  const warnings = persistent || overview
    ? [localDevicesWarning(g, { compact: true }), backupWarningControl(g), cmdkButton()]
      .filter(Boolean) : [];
  return el("header", { class: "page-head wallet-topbar"
    + (persistent || overview ? " dashboard-wallet-header" : "")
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
          persistent || overview ? walletNetworkBadge(g) : null,
          (persistent || overview) && browserAccess(g) === "view-only"
            ? el("span", { class: "wallet-access-note" }, "View only on this browser") : null),
        descriptionOf(g.id).text
          ? el("p", { class: "small wallet-description" }, descriptionOf(g.id).text) : null)),
      warnings.length ? el("div", { class: "wallet-header-warnings" }, warnings) : null,
      // Persistent headers have no metadata unless the wallet moved.
      // An empty row here would invalidate the header on every trip Home.
      (!persistent && !overview) || g.movedFrom ? el("div", { class: "ph-meta wallet-meta" },
        persistent || overview ? null : netBadge(g, true),
        !compact ? el("span", { class: "badge plain", title: ruleText(g.t, g.n) },
          "Any " + g.t + " of " + g.n + " devices") : null,
        rosterKnown ? el("span", { class: "stack" }, seatIds().map((i) => avatar(i))) : null,
        !compact ? el("span", {}, rosterKnown
          ? seated + " of " + g.n + " devices joined"
          : rosterStatus === "failed" ? "Device records unavailable"
            : rosterStatus === "retrying" ? "Retrying device records…" : "Reading device records…") : null,
        g.movedFrom
          ? el("span", {}, "Replaces " + ((old || {}).name || "an older wallet")) : null) : null);
}

const isMainnet = () => netName(state.g) === "mainnet";

function overviewRailItems(rows, sol, reviews, solAvailable) {
  return [reviews ? null : overviewApprovals(rows, sol),
    overviewTransactions(solAvailable), dashboardConfiguration(), contactSupportCard()];
}

function overviewTab() {
  solObserveOverview();
  const solAvailable = solWallet();
  const c = curChain(), rows = inboxRows(), sol = solAvailable ? solInbox() : null;
  const reviews = rows.review.length + (sol?.kind === "review" ? solPending() : 0);
  const readIncomplete = state.pending || !state.sessionsLoaded || state.sessionsFailed
    || sol?.readNotice || (solAvailable && solLoadingCount() > 0);
  const approvals = reviews ? overviewApprovals(rows, sol) : null;
  return el("div", { class: "page overview-page" },
    state.g.movedTo ? moveCard(c) : null,
    attentionStrip(reviews, readIncomplete),
    reviews ? null : pendingCard(solAvailable),
    solUnfinished() ? el("details", { class: "overview-setup-note" },
      el("summary", {}, solSetup()?.status === "stopped" ? "Solana setup stopped" : "Finish Solana setup"),
      solSetupCard()) : null,
    el("div", { class: "overview-layout premium-overview-grid", "data-overview-priority": reviews ? "approvals" : null },
      balanceOverview(c),
      approvals,
      overviewAssets(c),
      el("section", { class: "overview-rail", "aria-label": "Activity and how this wallet works" },
        ...overviewRailItems(rows, sol, reviews, solAvailable))));
}

function unsavedSeat() {
  return localSeats().find((i) => {
    const held = sec(state.gid, i);
    return held?.keyPackage && !seatBackedUp(held);
  });
}
function backupWarningControl(g = state.g) {
  if (!g || g.id !== state.gid) return null;
  const seat = unsavedSeat();
  if (seat == null) return null;
  const note = el("div", {
    class: "local-devices-warning overview-detail-popover wallet-device-warning-popover",
    id: "wallet-backup-warning-" + g.id, role: "note",
  },
  el("strong", {}, "This device isn’t backed up."),
  el("p", {}, "If you lose it, you may not be able to recover this wallet."),
  el("div", { class: "row-actions" },
    el("button", { class: "btn sm", type: "button", "data-key": "overview-backup",
      onclick: () => {
        note.hidePopover?.();
        const next = unsavedSeat();
        if (next != null) openBackup(next);
      } }, "Save recovery file")));
  const trigger = el("button", { class: "icon-btn wallet-device-warning wallet-backup-warning",
    type: "button", "aria-label": "Backup warning", popovertarget: note.id,
    "aria-description": "This device isn’t backed up", title: "Backup needed" },
  zi("warning", "security"));
  positionOverviewPopover(trigger, note);
  return el("div", { class: "wallet-warning-control", "data-backup-warning": "unsaved" },
    trigger, note);
}
function approvalAttention(count, readIncomplete) {
  const text = readIncomplete ? "Previously listed approvals are still being checked"
    : count === 1 ? "1 payment is waiting for your approval"
      : count + " payments are waiting for your approval";
  return el("div", { class: "attention-row", "data-attention": "approvals" },
    el("span", { class: "attention-mark", "aria-hidden": "true" }, zi("approve", "security")),
    el("p", { id: "dashboard-review-title" }, text),
    el("button", { class: "btn sm", type: "button", "data-key": "overview-review",
      "aria-describedby": "dashboard-review-title", onclick: openWalletSection("approvals") },
    "Review", icon("chevronRight")));
}
function attentionStrip(reviews, readIncomplete) {
  const rows = [reviews ? approvalAttention(reviews, readIncomplete) : null].filter(Boolean);
  return rows.length ? el("section", { class: "attention-strip", "aria-label": "Needs your attention" },
    rows) : null;
}
function overviewAssets(c) {
  const showSol = !(globalThis.zigsPrivateSession && !globalThis.zigsPrivateSession.solana);
  const isPublic = plainShown();
  return el("section", { class: "asset-section", "aria-labelledby": "assets-title" },
    el("div", { class: "section-heading wallet-assets-heading" },
      el("h2", { id: "assets-title" }, "Your assets")),
    el("div", { id: "wallet-asset-rows", class: "assets-grid asset-rows" },
      zecAsset(c),
      showSol ? (isPublic
        ? [plainAsset("sol"), plainAsset("usdc")]
        : [confidentialAsset("sol"), confidentialAsset("usdc")]) : null));
}

function browserAccess(g) {
  if (state.gid !== g.id || !state.wallet?.birthday || !deviceRosterKnown()) return null;
  // A local record without a confirmed match still needs checking.
  if (localSeats().length) return "local";
  return mySeatSecrets(g.id).length ? null : "view-only";
}

function paymentRule(g) {
  if (g.n === 1) return "One device approves each payment.";
  if (g.t === g.n) return g.n === 2 ? "Both devices must approve each payment."
    : "All " + g.n + " devices must approve each payment.";
  if (g.t === 1) return "Any one of the " + g.n + " devices can approve a payment.";
  return "Any " + g.t + " of " + g.n + " devices can approve a payment.";
}

function accessNote(g, seats) {
  if (seats.length) return "On this browser";
  if (browserAccess(g) === "view-only") return "View only on this browser";
  if (state.seatReadIssue?.status === "failed") return "Device records unavailable";
  return deviceRosterKnown() ? "Device access unverified" : "Checking device access…";
}

function dashboardConfiguration() {
  const g = state.g, seats = deviceRosterKnown() ? localSeats() : [];
  return el("section", { class: "overview-rail-section overview-wallet-works", "aria-labelledby": "wallet-configuration-title" },
    el("div", { class: "section-heading" },
      el("h2", { id: "wallet-configuration-title" }, "How this wallet works"),
      el("button", { class: "btn ghost sm", type: "button", "data-key": "overview-signers",
        onclick: openWalletSection(globalThis.zigsPrivateSession ? "recovery" : "members") },
      "Manage devices", icon("chevronRight"))),
    el("div", { class: "dashboard-rail-body transaction-empty wallet-works-card" },
      el("span", { class: "transaction-empty-mark transaction-empty-plate", "aria-hidden": "true" }, icon("security")),
      el("div", { class: "wallet-works-text" },
        el("p", { class: "transaction-empty-label wallet-works-rule" }, paymentRule(g)),
        el("p", { class: "transaction-empty-detail wallet-works-note" }, accessNote(g, seats)),
        seats.length ? el("ul", { class: "wallet-works-here", "aria-label": "In this browser" },
          seats.map(i => {
            const device = "Device " + i, label = state.seats[i]?.name;
            return el("li", {},
              el("span", { class: "wallet-works-dot", "aria-hidden": "true" }),
              el("strong", {}, device),
              label && label !== device
                ? el("span", { class: "wallet-works-label" }, el("bdi", {}, label)) : null);
          })) : null)));
}
function balanceOverview(c = curChain()) {
  const portfolio = isMainnet() && !globalThis.zigsPrivateSession, side = sideHero();
  // Send leads once there are funds to send; an empty wallet leads with Receive. This changes
  // emphasis only: the composer still owns the chain-specific send checks.
  const b = zecBal(c), funded = !c?.error && b?.spendable > 0 && c.bal.height >= c.bal.tip;
  const lead = (on) => ({ class: on ? "btn primary" : "btn", type: "button",
    "data-primary-action": on ? "" : null, "data-button-featured": on, "data-motion-press": "" });
  const receive = el("button", { ...lead(!funded), "data-key": "overview-receive",
    onclick: () => { ui.receiveQr = null; ui.receive = true; renderReceive(); } },
    icon("receive"), el("span", {}, "Receive"));
  const send = el("button", { ...lead(funded), "data-key": "overview-send", "aria-label": "Send",
    onclick: () => { openSendPage(); render(); } }, icon("send"),
  el("span", { class: "overview-action-label" }, "Send"));
  return el("section", { class: "overview-hero" + (portfolio ? " overview-portfolio" : ""),
    "aria-label": "Wallet balance and actions" },
    side ?? (portfolio ? portfolioOverview() : el("div", { class: "overview-vault-face" },
      el("div", { class: "portfolio-summary" },
        el("div", { class: "balance-heading" },
          el("h2", { id: "total-balance-title", class: "label" }, "Total balance")),
        testnetTotal(c)),
      el("div", { class: "overview-vault-engraving", "aria-hidden": "true" }))),
    walletSplit(),
    portfolio || side ? null : el("p", { class: "small muted" },
      isMainnet() ? "History is off in private sessions." : "Balance history is available on Mainnet only."),
    el("div", { class: "overview-actions" },
      funded ? [send, receive] : [receive, send],
      globalThis.zigsPrivateSession ? null : el("button", { "data-glass": "button", class: "btn",
        type: "button", "data-key": "overview-swap", "data-motion-press": "", title: "Open Swap",
        "aria-label": "Swap", onclick: openWalletSection("swap") },
      icon("swap"), el("span", { class: "overview-action-label" }, "Swap"))),
    fundCard(c));
}
const balanceRetry = (c) => el("button", { class: "btn sm", type: "button", "data-key": "balance-retry",
  onclick: act(() => runSync(c)) }, "Try again");
// A first sync is a wallet state, not a transient read: the summary shows it at once, in step
// with the asset row, and leaves it the moment the sync ends or fails.
function unknownTotal(c) {
  if (c?.syncing) return [skeleton("xl"),
    el("p", { class: "portfolio-network-note", role: "status" }, zecBalanceStatus(c))];
  if (c?.error) return [el("p", { class: "portfolio-value fig", "data-valuation-state": "unknown" },
    "Unavailable"), el("p", { class: "portfolio-network-note", role: "status" },
    "The balance could not be updated. ", balanceRetry(c))];
  return [el("p", { class: "portfolio-value fig", "data-valuation-state": "unknown" }, "—"),
    el("p", { class: "portfolio-network-note" }, "Private ZEC · Zcash " + curNet().label
      + " · Not synced yet")];
}
function testnetTotal(c = curChain()) {
  const balance = zecBal(c), total = zecTotal(balance);
  if (total === null) return unknownTotal(c);
  const status = zecBalanceStatus(c), at = when(c.balAt);
  const split = balance?.pending
    ? `${fmtZec(balance.spendable)} available · ${fmtZec(balance.pending)} incoming` : null;
  const note = ["Private ZEC · Zcash " + curNet().label, c.error && !c.syncing ? null : status, split]
    .filter(Boolean).join(" · ");
  const failed = c.error && !c.syncing ? el("p", { class: "portfolio-network-note balance-stale", role: "status" },
    at ? ["Last updated ", el("time", { datetime: new Date(c.balAt).toISOString() }, at), " "]
      : "Last known balance ", balanceRetry(c)) : null;
  // A long figure gets a smaller size, so that the number stays on one line (dashboard.css).
  const digits = fmtZec(total).length - 4;
  const length = digits >= 16 ? "longest" : digits >= 13 ? "long" : null;
  if (globalThis.zigsGlass) return [globalThis.zigsGlass.stat({ "data-valuation-state": "known",
    "data-figure-length": length, "data-includes-amount": split ? "" : null },
  { label: "ZEC balance on " + curNet().label, value: fmtZec(total), change: note }), failed];
  return [el("p", { class: "portfolio-value fig", "data-valuation-state": "known" }, fmtZec(total)),
    el("p", { class: "portfolio-network-note", "data-includes-amount": split ? "" : null }, note), failed];
}
function overviewApprovals(rows, sol) {
  return el("section", { class: "overview-approvals", id: "overview-approvals",
    "data-key": "overview-approvals", tabindex: "-1", "aria-labelledby": "approvals-title" },
    el("div", { class: "section-heading approval-heading" },
      el("h2", { id: "approvals-title" }, "Approvals"),
      el("button", { class: "btn ghost sm overview-all-approvals", type: "button",
        "aria-label": "View all approvals", onclick: openWalletSection("approvals") },
      "View all approvals", icon("chevronRight"))),
    overviewApprovalSummary(rows, sol));
}

function overviewTransactions(solAvailable) {
  return el("section", { class: "overview-transactions", "aria-labelledby": "transactions-title" },
    el("div", { class: "section-heading transaction-heading" },
      el("h2", { id: "transactions-title" }, "Recent activity"),
      el("button", { class: "btn ghost sm overview-all-activity", type: "button",
        "aria-label": "View all activity", onclick: openWalletSection("activity") },
      "View all activity", icon("chevronRight"))),
    recentTransactions(solAvailable));
}

function overviewApprovalSummary(rows, sol) {
  const shown = BUCKETS.filter(([id]) => rows[id].length);
  const incomplete = inboxReadState();
  if (!shown.length && !rows.lost.length && emptyApprovalsRead(sol))
    return transactionEmpty("No approvals waiting", "Payments that need approval will appear here. Check Activity for past payments.", null, "approvals");
  if (!shown.length && !rows.lost.length && sol?.kind !== "review") {
    const sync = INBOX_SYNC[incomplete];
    return transactionEmpty(sync?.[0] || "Checking approvals", sync?.[1]
      || sol?.readNotice || sol?.text || INBOX_EMPTY[incomplete], null, "approvals");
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
  const records = activity(solAvailable);
  const list = records.slice(0, 5);
  const { proposals, receipts } = zcashHistoryLimits(pick);
  if (!list.length) {
    const busy = proposals || receipts || solModuleUnread(pick) || solReading(pick)
      || (solAvailable && solActivityFailed());
    const [title, detail] = busy ? emptyText(pick) : ["No recent transactions",
      "Your wallet’s transactions will appear here."];
    return el("div", { class: "recent-transactions" }, transactionEmpty(title, detail, null, "activity"));
  }
  // A confidential payment stays a read-only line here, as it was when one row was shown.
  const sealed = (record) => el("div", { class: "dashboard-confidential-record" },
    el("strong", {}, record.sol.title), el("p", { class: "small muted" }, record.sol.word));
  const rows = list.some((r) => r.sol?.confidentialPayment)
    ? list.map((r) => (r.sol?.confidentialPayment ? sealed(r) : activityRows([r], pick)))
    : activityRows(list, pick);
  return el("section", { class: "dashboard-rail-body recent-transactions", "aria-label": "Latest activity" },
    historyNote(proposals), rows,
    records.length > list.length ? el("p", { class: "small muted" },
      "Showing the latest 5 of " + records.length + " loaded records for this wallet.") : null,
    receivedNote(list), historyNote(receipts), activityNote(pick));
}

function transactionEmpty(title, detail, symbol = "security", plateIcon = "activity") {
  return el("section", { class: "dashboard-rail-body transaction-empty", role: "status" },
    el("span", { class: "transaction-empty-mark" + (symbol ? "" : " transaction-empty-plate"),
      "aria-hidden": "true" }, symbol ? sculptedIcon(symbol) : icon(plateIcon)),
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
  + "Like any payment, this needs " + counted(state.g.t, "approval") + ".", propose: true });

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
  el("span", { class: "coin-mark", "data-asset": id }, icon(id)),
  el("div", {}, el("h3", { id: "asset-" + id }, symbol), network ? el("p", {
    class: network.toLowerCase().endsWith(netName(state.g)) ? "asset-network" : "asset-network-other",
  }, network) : null));

const zecBal = (c) => c && c.bal ? balanceNow(c.bal) : null;

function zecBalanceStatus(c) {
  if (c?.syncing) return c.bal ? "Updating · last known balance" : "Updating balance…";
  if (c?.error) return c.bal ? "Sync failed · last known balance" : "Sync failed";
  if (c?.bal?.height < c?.bal?.tip) return "Behind chain tip · last known balance";
  return c?.bal ? null : "Not synced yet";
}

// Distinguish a known zero from a pending or failed balance read.
function zecRowStatus(c) {
  const status = zecBalanceStatus(c);
  if (!status) return null;
  if (status !== "Not synced yet" || !c) return status;
  return el("button", { class: "btn sm", type: "button", "data-key": "asset-zec-update",
    "aria-label": "Update private ZEC balance", onclick: act(() => runSync(c)) }, "Update");
}

function zecAsset(c) {
  const b = zecBal(c);
  const amount = (zat, size = "md") => {
    if (b) return money(zat, size);
    if (c?.syncing && size === "xl") return skeleton();
    return el("span", { class: "asset-balance unknown" }, "Unavailable");
  };
  const status = zecRowStatus(c), moves = rowMove("zec");
  return el("section", { class: "card card-pad asset-card asset-row", "aria-labelledby": "asset-zec" },
    el("div", { class: "asset-row-main" },
    el("div", { class: "asset-position" },
      assetHead("zec", rowTitle("zec"), isMainnet() ? "" : "Zcash " + netName(state.g)),
      el("div", { class: "balance-privacy-line" },
        el("span", { class: "privacy-badge privacy-shielded ironwood-credit" },
          icon("ironwood"), el("span", {}, "Shielded by Ironwood")),
        balancePrivacyTrigger("ironwood")),
      rowSplit("zec")),
    el("div", { class: "asset-balance-block" },
      rowAmount("zec", amount(b?.spendable, "xl"), unitAmount),
      status ? el("div", { class: "asset-row-status small muted", role: "status" }, status) : null,
      b?.pending ? el("p", { class: "asset-incoming small muted" }, "Incoming ", amount(b.pending)) : null,
      notInBlockLine(c)),
    moves.actions),
    b?.sending ? sendingLine(b.sending) : null,
    assetNote("zec", "Balance details", [moves.notes,
      el("p", {}, "Private ZEC is shielded by Ironwood, the Zcash shielded pool this wallet uses."),
      emptyNote(b, c), syncLine(c), shieldingBreakdown("zec"),
      el("p", { class: "asset-total" }, "Total private balance ", amount(zecTotal(b))),
      el("p", {}, "Includes available and incoming ZEC."),
      el("p", { id: "zec-shielding-note" }, "Public ZEC sits at this wallet’s public address, where everyone can see it. Use Make private or Make public to move ZEC between sides."),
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
  el("div", { class: "asset-note-body small muted" }, ...content));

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
  const first = lead(c, "No private ZEC at the last sync.");
  return el("div", { class: "callout" }, curNet().faucet
    ? el("span", {}, first + " Share its address to receive ZEC, or get free "
      + "testnet ZEC from a ", el("a", { href: curNet().faucet, target: "_blank",
      rel: "noopener" }, "faucet", icon("external")), ". " + FAUCET_TEXT)
    : el("span", {}, first + " Share its address to receive ZEC."));
}
const SOL_NOTE = {
  synced: "This is the private balance at the last sync.",
  saved: "This is an earlier saved balance.",
  stale: "The last sync failed. This balance comes from an earlier sync.",
  syncing: "The private balance is syncing.",
  resync: "The wallet still shows the last balance while it syncs.",
  unsynced: "The balance updates after the wallet’s required checks finish.",
  setup: "The private account is still setting up.",
  stopped: "Private Solana setup stopped. Check setup before sending or receiving funds.",
  loading: "The private account is loading.",
  idle: "The private account has not loaded yet.",
  none: "This wallet does not have a private account set up.",
  unavailable: "Private Solana setup is unavailable for this wallet here.",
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
  const status = bad ? row.text : PLAIN_STATUS[row.state], moves = rowMove(id);
  const value = row.amount ? unitAmount(row.amount, row.unit)
    : el("p", { class: "asset-balance unknown" }, bad ? "Unavailable" : row.text);
  return el("section", { class: "card card-pad asset-card asset-row asset-state-" + row.state,
    "aria-labelledby": "asset-" + id },
  el("div", { class: "asset-row-main" },
    el("div", { class: "asset-position" }, assetHead(id, id.toUpperCase(), ""),
      privacyBadge(el, "public"), rowSplit(id)),
    el("div", { class: "asset-balance-block" }, el("span", { class: "label" }, "Wallet balance"),
      value, status ? el("p", { class: "asset-row-status small" + (bad ? " asset-row-warning" : " muted"),
        role: "status" }, status) : null),
    moves.actions),
  assetNote(id, "Solana details", [moves.notes, el("p", {}, PLAIN_EXPOSURE),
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
  const status = { saved: "Saved balance", stale: "Sync failed · saved balance",
    resync: "Syncing · saved balance" }[row?.state];
  const network = isMainnet() ? "" : "Solana Devnet";
  const why = !supported ? "This wallet has no available private account for this asset."
    : row?.state === "failed" ? "Solana did not load. Check your connection before retrying." : SOL_NOTE[row?.state];
  const moves = supported ? rowMove(id) : {};
  return el("section", { class: "card card-pad asset-card asset-row", "aria-labelledby": "asset-" + id },
    el("div", { class: "asset-row-main" },
      el("div", { class: "asset-position" },
        assetHead(id, rowTitle(id), network),
        el("div", { class: "balance-privacy-line" },
          supported ? el("span", { class: "asset-privacy-meta" },
            el("span", { class: "privacy-badge privacy-confidential helius-rings-credit" },
              el("img", {
                src: "/assets/helius.svg", alt: "", width: "14", height: "14", "aria-hidden": "true",
              }),
              el("span", {}, "Confidential by Helius Privacy Rings"))) : null,
          isSol ? balancePrivacyTrigger("rings")
            : supported ? balancePrivacyTrigger("rings", {
              suffix: "-usdc", label: "What’s private about private USDC?",
            }) : null),
        supported ? rowSplit(id) : null),
      el("div", { class: "asset-balance-block" },
        // The Public position shows the public amount, which needs no private balance.
        supported && balanceSide() === "public" ? rowAmount(id, null, unitAmount)
          : exact ? rowAmount(id, isSol ? solAmount(row.text) : unitAmount(units, "USDC"), unitAmount)
          : el("p", { class: "asset-balance unknown" }, row?.text || "Unavailable"),
        status ? el("p", { class: "asset-row-status small muted" }, status) : null,
        !supported && isSol ? el("p", { class: "asset-row-status small asset-row-warning", role: "status" },
          "Do not send SOL to the Zcash address.") : null),
      moves.actions),
    assetNote(id, isSol ? "Private SOL details" : "Private USDC details", [moves.notes,
      supported && checkingProposal() ? el("p", { class: "small" },
        "Check the outstanding ZEC request before starting another payment.") : null,
      supported && globalThis.zigsPrivateSession?.payments !== false
        ? el("div", { class: "row-actions" },
          el("button", { class: "btn", type: "button", onclick: () => {
            openSendPage(isSol ? "sol" : "usdc"); render();
          } }, icon("send"), checkingProposal() ? "Check ZEC request"
            : isSol ? "Send Private SOL" : "Send Private USDC")) : null,
      why ? el("p", {}, why) : null,
      row?.state === "failed" && canRetrySolLoad()
        ? el("button", { class: "btn sm", type: "button", onclick: solRetry }, "Retry Solana")
        : supported && (isSol || !exact) && hasSolanaSection() ? openSolanaButton() : null,
      el("p", { class: "asset-helius-credit" }, heliusSwapCredit("Helius Rings")),
      supported ? el("p", {}, solExposure()) : null,
      supported && !isSol ? el("p", {},
        "Private USDC can be sent to any private Solana address. Make public is not available for USDC yet.") : null,
    ]));
}

const padTwoDecimals = (s) => {
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return s;
  const [i, f = ""] = s.split(".");
  return f.length >= 2 ? s : i + "." + f.padEnd(2, "0");
};

// An exact amount in the size of the ZEC amount, with its unit.
const unitAmount = (amount, unit) => {
  const shown = padTwoDecimals(String(amount));
  return el("span", { class: "money xl", role: "img",
    "aria-label": shown + " " + unit }, shown, el("span", { class: "cur" }, unit));
};

// An exact Solana amount text ("0.0025 SOL" or "5 USDC") with its own unit and sign.
const SIGNS = { out: "−", in: "+" };
function solAmount(text, size = "xl", sign = "") {
  const [raw = "", unit = "SOL"] = String(text).trim().split(/\s+/);
  const shown = (SIGNS[sign] ?? "") + padTwoDecimals(raw);
  return el("span", { class: "money " + size + (sign ? " " + sign : ""), role: "img",
    "aria-label": shown + " " + unit }, shown, el("span", { class: "cur" }, unit));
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
  const p = c.bal;
  const status = zecBalanceStatus(c);
  const block = Number.isSafeInteger(p?.height) ? " · block " + p.height.toLocaleString() : "";
  const indicator = el("span", { class: "dot " + (!status ? "ok" : c.error && !c.syncing ? "bad" : "") });
  return el("div", { style: "display:grid;gap:8px" },
    el("div", { class: "sync" },
      el("span", { role: "status" }, indicator, (status || "Up to date") + block),
      el("button", { class: "btn ghost sm", type: "button", disabled: !!c.syncing,
        onclick: act(() => runSync(c)) }, c.syncing ? "Refreshing…" : "Refresh")),
    c.error && !c.syncing ? el("div", { class: "callout bad" }, c.error) : null);
}

// Zcash and Solana rows in one list, newest first. Received ZEC carries only a block height;
// estimate a time counted back from the last sync so redraws do not drift dates forward.
function activity(includeSolana = true) {
  const c = curChain(), tip = c && c.bal ? c.bal.height : 0;
  const anchor = (c && c.balAt) || Date.now();
  const sent = state.sessions.map((ss) => ({ t: ss.createdAt || 0, ss }));
  const net = netName(state.g);
  const got = (c && c.received || [])
    .map((r) => ({ t: anchor - spanMs(net, r.height, tip), r }));
  const onSol = (includeSolana && solPart() ? solActivity() ?? [] : []).map((r) => ({ t: r.t, sol: r }));
  const waiting = mempoolNow(c).map((m) => ({ t: Date.now(), m }));
  return [...sent, ...got, ...onSol, ...waiting].sort((a, b) => b.t - a.t);
}

// Zcash receipts can remain from the previous sync while a refresh is still running.
function historyState() {
  const c = curChain();
  if (c?.syncing) return c.bal ? "refreshing" : "syncing";
  if (c?.error) return "failed";
  return c?.bal ? "ready" : "waiting";
}
const HISTORY = {
  waiting: ["Not synced yet", "Sync starts after this device checks the address."],
  syncing: ["Reading the chain", "Payments you received show after the first sync."],
  refreshing: ["Refreshing Zcash activity", "Zcash receipts may change when this refresh finishes."],
  failed: ["Couldn’t update activity", "This list may be incomplete."],
};
// The same refresh as the ZEC card on the Overview; off while that sync runs.
const historyRetry = (limit) => limit !== HISTORY.failed ? null : el("button", {
  class: "btn sm activity-retry", type: "button", "data-key": "activity-retry",
  disabled: !!curChain()?.syncing, onclick: act(() => runSync(curChain())) }, "Try again");
const PROPOSAL_HISTORY = {
  loading: ["Reading Zcash payment proposals", "Proposals appear as their records load."],
  checking: ["Checking Zcash payment proposals", "Some records are still being verified."],
  failed: ["Zcash payment proposals could not be read", "Previously read records can still appear. Reload the page to try again."],
};
const activityLoading = loadingWindow(render);
const overviewHistoryLoading = loadingWindow(render);
const approvalsLoading = loadingWindow(render);
// Received ZEC syncs from the chain, while proposals arrive through the wallet's record read.
function zcashHistoryLimits(pick) {
  if (pick === "sol") return {};
  const proposals = state.sessionsFailed ? PROPOSAL_HISTORY.failed
    : !state.sessionsLoaded ? PROPOSAL_HISTORY.loading : state.pending ? PROPOSAL_HISTORY.checking : null;
  return { proposals, receipts: HISTORY[historyState()] };
}
const historyNote = (limit) => !limit ? null : limit !== HISTORY.failed ? noteRow(limit.join(". "))
  : el("div", { class: "row-note activity-failed", role: "status" },
    el("span", { class: "activity-failed-icon", "aria-hidden": "true" },
      globalThis.zigsGlass?.icon?.("warning", { size: 16 }) ?? null),
    el("p", {}, limit.join(". ")), historyRetry(limit));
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
  return null;
}
// `line` is the rule above the rows: the card of the Activity section has no head to separate.
function activityRows(list, pick = "all", line = "border-top:1px solid var(--line)", flying = null) {
  if (!list.length) {
    const status = activityEmpty(pick, false, overviewHistoryLoading);
    return el("div", { style: line }, status);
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
function chainSelect(pick, all) {
  const sol = all.reduce((n, row) => row.sol ? n + 1 : n, 0);
  const counts = { all: all.length, sol, zec: all.length - sol };
  return el("div", {
    class: "ds-choices activity-filters", role: "group", "aria-label": "Filter activity by network",
  }, CHAIN_FILTERS.map(([value, label]) => el("button", {
    type: "button", class: "activity-filter-chip", "data-key": "activity-filter-" + value,
    "aria-pressed": String(pick === value), "aria-description": counts[value] + " entries",
    onclick: () => chooseChain(value),
  }, label, el("span", { class: "activity-filter-badge", "aria-hidden": "true" }, String(counts[value])))));
}

// Keep the receipt’s confirmation state, asset and unit. A proposed debit is not a transfer.
function activityFields({ sol, ss, r, m }) {
  if (sol) {
    const direction = sol.sign === "in" ? "Incoming" : sol.sign === "out" ? "Outgoing" : "Exchange";
    return [solNetwork(), direction, sol.title, sol.amount,
      sol.unverified ? "Proposed · " + sol.word : sol.word];
  }
  const network = "Zcash " + curNet().label;
  if (ss) {
    const { terms, chip } = sentStatus(ss, true);
    return [network, terms ? "Outgoing" : "Proposed debit", payTitle(ss),
      fmtZec(terms?.total ?? leavesOf(ss)), chip.textContent];
  }
  return [network, "Incoming", m ? "Receiving ZEC" : "Received ZEC", fmtZec((m || r).value),
    m ? "Pending" : r.confirmed ? "Confirmed" : "Confirming"];
}

function exportActivityCsv(list) {
  // A note is user-supplied. Keep it literal when opened in a spreadsheet.
  const esc = value => {
    const text = String(value ?? "");
    const literal = /^\s*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + literal.replace(/"/g, '""') + '"';
  };
  const rows = [["Date", "Network", "Direction", "Title", "Amount", "Status"].map(esc).join(",")];
  for (const a of list) {
    const dt = Number.isFinite(a.t) && a.t > 0 ? new Date(a.t).toISOString() : "";
    rows.push([dt, ...activityFields(a)].map(esc).join(","));
  }
  const blob = new globalThis.Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = globalThis.URL.createObjectURL(blob);
  const link = el("a", { href: url, download: "zigs-activity.csv" });
  link.click();
  setTimeout(() => globalThis.URL.revokeObjectURL(url), 1000);
}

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

function sentStatus(ss, inActivity, flying) {
  const stage = inActivity ? activityPaymentStage(ss) : null;
  const terms = stage === "landed" ? checkedApprovalTerms(ss) : null;
  const outcome = stage === "stopped" && ss.status === "failed" ? ["Failed", "bad"]
    : stage === "stopped" && ss.status === "cancelled" ? ["Cancelled", ""]
      : ACTIVITY_OUTCOMES[stage] || (inActivity && !ss.broadcastTxid && ss.status === "broadcast"
        && stage !== "checking" ? ["Check submission", "warn"] : null);
  const chip = outcome ? el("span", { class: "badge " + outcome[1],
    "data-motion-static": ["warn", "bad"].includes(outcome[1]) }, outcome[0])
    : needsMyApproval(state.gid, ss) ? el("span", { class: "badge warn" }, "Your approval")
      : !inActivity && flying.has(ss) ? el("span", { class: "badge info" }, "Confirming")
      : statusChip(ss, approvalsDone(ss) === true);
  return { terms, chip };
}

function sentRow(ss, flying) {
  const inActivity = ui.tab === "activity";
  const { terms, chip } = sentStatus(ss, inActivity, flying);
  const proposedDebit = inActivity && !terms;
  const handoff = inActivity && ui.activityReceipt?.gid === state.gid && ui.activityReceipt.id === ss.id;
  const recipients = inActivity && ss.note ? payeesOf(ss) : [];
  return el("button", {
    class: "row-item" + (inActivity ? " activity-payment-row" : ""), type: "button",
    "data-key": "pay-" + ss.id, "data-activity-handoff": handoff || null,
    "aria-current": ss.id === state.sid ? "true" : "false", onclick: () => openSession(ss.id),
  },
  el("span", { class: "tx-ico out", "aria-hidden": "true" }, icon("send")),
  el("span", { class: "ri-main" }, el("span", { class: "ri-title" }, payTitle(ss)),
    recipients.length ? el("span", { class: "ri-recipient" }, recipients.length === 1
      ? ["To ", el("span", { class: "ri-address-short", "data-address-preview": recipients[0].to },
        short(recipients[0].to, 6))]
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
    el("span", { class: "badge " + r.tone,
      "data-motion-static": ui.tab === "activity" && (r.tone === "bad" || r.unverified) }, r.word)),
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
  const p2shCard = pendingP2shSendCard(groupTaddress().keys);
  return el("div", { class: "approvals-layout" },
    el("div", { class: "approvals-queue" }, inboxNote(sections.length > 0 || !!handoff || !!p2shCard, !!c),
      handoff ? approvalHandoffCard(handoff, session, bucket, flying) : null,
      p2shCard,
      solApprovalReadNote(sol, sol?.kind === "unavailable"), approvalSyncControls(c), ...sections, other),
    sections.length || bucket ? el("section", { class: "approvals-support", "aria-label": "Wallet shared control" },
      SharedControlVisual({ required: state.g.t, total: state.g.n, loaded: state.seatsLoaded,
        participants: seatIds().map((i) => ({ id: i, name: state.seats[i] ? named(i) : "Device " + i,
          joined: !!state.seats[i] })) })) : null,
    el("div", { class: "approval-history-link" },
      el("div", {}, el("h3", {}, "Previous payments"),
        el("p", { class: "small muted" }, "Review recorded payments and their outcomes in Activity.")),
      el("button", { class: "btn ghost sm", type: "button", onclick: openWalletSection("activity") }, "View activity", icon("chevronRight"))));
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
  const checked = lastSync ? [c.syncing ? " Last checked " : "Checked ",
    el("time", { datetime: new Date(c.balAt).toISOString() }, lastSync)] : null;
  const status = c.syncing ? "Checking Zcash…" : checked ? null : "Checks automatically";
  return el("div", { class: "sync approval-sync-bar" },
    el("p", { class: "small muted approval-checked-status", role: "status" },
      c.syncing ? "Checking Zcash…" : lastSync ? "Checked " : "Checks automatically",
      lastSync ? el("time", { hidden: c.syncing, datetime: new Date(c.balAt).toISOString() },
        lastSync) : null),
    el("button", { class: "btn ghost sm approval-sync-btn", type: "button",
      "data-key": "approvals-refresh-zcash:" + c.gid,
      "aria-disabled": c.syncing ? "true" : null, onclick: async () => {
        if (!current() || c.syncing) return;
        try { await runSync(c); }
        catch (error) { if (current() && !error?.shown) showError(error); }
        finally { if (current()) react(); }
      } }, c.syncing ? "Checking…" : "Refresh Zcash"));
}

function approvalThresholdBadge() {
  const req = state.g?.t || 1, seats = seatIds();
  return el("span", { class: "approval-ring-pill" },
    el("span", { class: "approval-ring-avatars", "aria-hidden": "true" },
      seats.slice(0, 4).map((i) => el("span", { class: "approval-ring-dot" },
        String(named(i) || i).trim().slice(0, 1).toUpperCase()))),
    seats.length > 4 ? el("span", { "aria-hidden": "true" }, "+" + (seats.length - 4)) : null,
    el("span", {}, req + " of " + seats.length + " required"),
    el("span", { class: "sr-only" }, "Devices: " + seats.map(named).join(", ")));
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
    approvalThresholdBadge(),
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
function openSolanaProposal(id, pub = false) {
  const gid = state.gid, plain = plainShown();
  return () => {
    if (lockedVault || !gid || state.gid !== gid || plainShown() !== plain) return;
    if (pub) {
      // A proposal of the public side of a private wallet is reviewed in its send list.
      if (!checkingProposal()) showPublicSide();
      openSendPage("sol"); render();
      return;
    }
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
  const checkFirst = r.pub && checkingProposal();
  return el("button", { class: "approval-request approval-request--review", type: "button",
    "data-key": "sol-" + r.id, onclick: openSolanaProposal(r.id, r.pub) },
    el("span", { class: "approval-request-type" }, icon("send"), "Solana proposal"),
    el("span", { class: "approval-request-recipient" }, r.title),
    el("span", { class: "approval-request-meta" },
      solNetwork() + " · Proposed by " + proposer({ by: r.by })),
    el("span", { class: "approval-request-bottom" },
      el("span", { class: "approval-request-status" }, "Awaiting your approval"),
      el("span", { class: "approval-request-action" }, checkFirst ? "Check ZEC request" : "Review in Solana",
        el("span", { "aria-hidden": "true" }, icon("external")))),
    el("span", { class: "approval-request-disclosure" }, checkFirst
      ? "Check your outstanding ZEC request first, then return to review this Solana proposal."
      : "Open Solana to inspect the complete proposal before approving."));
}
const solInboxRow = (r) => el("button", {
  class: "row-item", type: "button", "data-key": "sol-" + r.id, onclick: openSolanaProposal(r.id, r.pub),
},
el("span", { class: "tx-ico out", "aria-hidden": "true" }, icon("send")),
el("span", { class: "ri-main" }, el("span", { class: "ri-title" }, r.title),
  el("span", { class: "ri-sub" }, solNetwork() + " · Proposed by " + proposer({ by: r.by }))),
el("span", { class: "ri-end" }, el("span", { class: "badge warn" }, "Your approval"),
  r.pub && checkingProposal() ? el("span", { class: "small" }, "Check ZEC request first") : null),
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
    checking: state.pending, synced: !!c?.bal, syncing: !!c?.syncing,
    syncFailed: !!c?.error && !c.syncing,
    ignored: state.ignored, sol: solWallet() });
}

// Read and sync notices also appear next to retained proposals when the list may be incomplete.
function inboxNote(rows, canRefresh = false) {
  const why = inboxReadState(), sync = INBOX_SYNC[why];
  const detail = why === "syncFailed" && !canRefresh
    ? sync[1] + " On Overview, open Balance details (+) in Private ZEC, then choose Refresh." : sync?.[1] || INBOX_EMPTY[why];
  if (ui.tab === "approvals" && approvalsLoading(state.gid, why === "loading")) {
    return stateSkeleton("approval", PROPOSAL_HISTORY.loading[0]);
  }
  if (why === "failed") return errorPanel({ title: "Payments could not be read",
    help: "This list may be incomplete.", action: retryPage() });
  if (rows && !sync && why !== "loading") return null;
  if (rows || why === "loading") return el("p", { class: "small muted", role: "status" },
    sync ? [el("strong", {}, sync[0]), ". ", detail] : detail);
  if (why === "empty" || why === "zec") return emptyPanel({
    art: "approvals", title: "Nothing waiting for you",
    help: "Payments that need this device's approval will appear here.",
  });
  return el("div", { class: "callout", role: "status" }, sync?.[0] || "Some records could not be verified",
    el("p", {}, detail));
}

function activityResume(hasRecords) {
  const hasApprovals = hasRecords || state.sessions.some(isOpen) || solPending() > 0;
  const actions = [
    hasApprovals ? el("button", { class: "btn sm", type: "button",
      onclick: openWalletSection("approvals") }, "Continue payment approvals") : null,
    plainAdded() ? el("button", { class: "btn sm", type: "button",
      onclick: openSolana }, "View public Solana sends") : null,
    isMainnet() && !globalThis.zigsPrivateSession ? el("button", { class: "btn sm", type: "button",
      onclick: openWalletSection("swap") }, "Resume saved swaps") : null,
  ].filter(Boolean);
  return actions.length ? el("div", { class: "row-actions activity-resume",
    "aria-label": "Continue wallet operations" }, ...actions) : null;
}

function activityRowFields(a) {
  if (a.sol) {
    const s = a.sol;
    return ["solana sol", s.asset, s.dir, s.label, s.title, s.memo, s.amount, s.status];
  }
  if (a.r || a.m) {
    const rec = a.r || a.m;
    return ["zcash zec received incoming", a.m ? "pending" : "confirmed",
      rec.memo, rec.value != null ? String(rec.value / 1e8) : "", rec.txid];
  }
  const ss = a.ss || {};
  return ["zcash zec sent outgoing", payTitle(ss), ss.memo, ss.status,
    ss.amount != null ? String(ss.amount) : "", ss.txid];
}

function matchesActivityQuery(a, q) {
  if (!q) return true;
  return activityRowFields(a).filter(Boolean).join(" ").toLowerCase().includes(q);
}

function activitySearchBox() {
  return el("label", { class: "activity-search-pill", "aria-label": "Filter activity" },
    icon("search"),
    el("input", {
      class: "activity-search-input", type: "search", placeholder: "Filter activity…",
      value: ui.activityQuery || "", "data-key": "activity-search",
      oninput: (e) => { ui.activityQuery = e.target.value; render(); },
    }));
}

function activityTab() {
  const pick = chainPick(), all = activity(), q = (ui.activityQuery || "").trim().toLowerCase();
  const list = pick === "all" && !q ? all
    : all.filter(row => KEEP[pick](row) && matchesActivityQuery(row, q));
  const { proposals, receipts } = zcashHistoryLimits(pick);
  const incomplete = proposals || receipts || solModuleUnread(pick) || solReading(pick)
    || (pick !== "zec" && solActivityFailed());
  const count = list.length + (list.length === 1 ? " record" : " records");
  const summary = incomplete ? list.length ? count + " shown · history incomplete" : "History not fully read" : count;
  const loading = activityLoading(state.gid + ":" + pick, proposals === PROPOSAL_HISTORY.loading);
  return el("section", { class: "activity-workspace", "aria-label": "Recorded wallet activity" },
    el("div", { class: "activity-toolbar" },
      solPart() ? chainSelect(pick, all) : el("span", { class: "activity-network small muted" },
        "Zcash", el("span", { class: "activity-filter-badge", "aria-hidden": "true" }, String(list.length))),
      activitySearchBox(),
      el("div", { class: "activity-toolbar-end" },
        incomplete ? el("span", { class: "activity-record-count small muted", role: "status" },
          summary) : null,
        el("button", { class: "btn ghost sm activity-csv-btn", type: "button",
          disabled: !list.length, onclick: () => exportActivityCsv(list) }, "Export CSV"),
        el("details", { class: "activity-history-help activity-history-inline" },
          el("summary", { title: "About this history" }, icon("info"), "About"),
          securityExplanation("activity")))),
    activityLimit(pick),
    el("div", { class: "activity-ledger" },
      list.length ? loading ? stateSkeleton("activity", "Loading activity…") : historyNote(proposals) : null,
      list.length || proposals ? historyNote(receipts) : null,
      list.length ? datedActivityRows(list, pick) : activityEmpty(pick, all.length > 0, () => loading)),
    activityResume(all.length > 0),
    list.some((row) => row.r) ? el("p", { class: "activity-date-note small muted" },
      "Dates for received Zcash are estimated from block heights.") : null,
    receivedNote(list));
}

function datedActivityRows(list, pick) {
  const flying = new Set(inFlight());
  return groupLedgerDates(list).map((group) => el("section", { class: "activity-day",
    "aria-labelledby": "activity-day-" + group.key },
    el("header", { class: "activity-day-heading" }, el("h3", { id: "activity-day-" + group.key }, group.label),
      el("span", {}, group.rows.length + (group.rows.length === 1 ? " record" : " records"))),
    activityRows(group.rows, pick, "", flying)));
}

const retryPage = () => el("button", { class: "btn sm", type: "button",
  onclick: () => location.reload() }, "Try again");

function activityEmpty(pick, filtered, loading) {
  const limit = emptyText(pick);
  if (loading(state.gid, limit === PROPOSAL_HISTORY.loading)) {
    return stateSkeleton("activity", "Loading activity…");
  }
  if (limit) {
    const [title, help] = limit;
    if ([HISTORY.failed, PROPOSAL_HISTORY.failed, SOL_READ_FAILED].includes(limit)) {
      return errorPanel({ title, help, action: historyRetry(limit) || retryPage() });
    }
    return el("div", { class: "callout", role: "status" }, el("h3", {}, title), el("p", {}, help));
  }
  if (filtered) {
    const q = (ui.activityQuery || "").trim();
    const label = q || (pick === "sol" ? "Solana" : "Zcash");
    return emptyPanel({ art: "activity",
      title: 'No results for "' + label + '"',
      help: "Check the spelling or clear the filter.",
      action: el("button", { class: "btn sm", type: "button", "data-key": "activity-reset",
        onclick: () => {
          ui.activityQuery = "";
          focusAfter("activity-filter-all", true);
          chooseChain("all");
        } }, "Clear filter"),
    });
  }
  return emptyPanel({ art: "activity", title: "No payments yet",
    help: "Payments you send and receive will appear here.",
    action: el("button", { class: "btn sm", type: "button", "data-key": "activity-receive",
      onclick: () => { ui.receiveQr = null; ui.receive = true; render(); } }, "Receive"),
  });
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
      zec: { has: !!held?.keyPackage, missing: formed && rosterKnown && local && !held?.keyPackage,
        saved: local ? seatBackedUp(held || {}) || progress?.zecChecked : progress?.zecSaved,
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
    passkeyConfirmed: passkeyProtected(), passkeyRecord: !!vault?.rec,
    retrySolana: scope === "unavailable" && canRetrySolLoad() ? solRetry : null,
    zecReady: f.zecReady,
    rosterIssue: state.seatReadIssue?.status, rosterNotice: deviceRosterReadNotice("panel-recovery"),
    blocked: f.blocked || (muted ? "This browser has no signing key for device " + muted
      + ". Restore that device’s recovery file." : ""),
    storageIssue: f.storageIssue, reportIssue: f.reportIssue,
    openSolana: hasSolanaSection() ? openWalletSection("solana") : null };
  return securityDashboard(facts, {
    checkProtection: passkeyProtected,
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

const providerHost = () => new URL(chain?.url || curNet().servers[0]).host;

function settingsTab() {
  const host = providerHost();
  const openSub = (tab) => () => {
    ui.settingsNavOpen = true;
    ui.tab = tab;
    focusAfter("panel-" + tab, true);
    render();
  };
  return el("div", { class: "page settings-page preferences-page" },
    generalSettings(),
    settingsGroup("Security & Recovery",
      settingsRow("Security", "Devices, approval rules, and wallet protection.",
        el("button", { class: "btn sm", type: "button", onclick: openSub("recovery") },
          "Open Security"), el("span", { class: "setting-object setting-security" })),
      settingsRow("Recovery", "Save, verify, and restore encrypted device backup files.",
        el("button", { class: "btn sm", type: "button", onclick: openSub("recovery-files") },
          "Open Recovery"), el("span", { class: "setting-object setting-recovery" }))),
    browserSettings(memoSwitch(host),
      settingsDisclosure("Data providers and privacy", "What services and wallet members can see.", privacyText(host))),
    settingsGroup("Wallet", settingsRow("Name", null,
      el("span", { class: "preference-value", title: groupName(state.gid) }, groupName(state.gid))),
      descriptionEditor(),
      settingsDisclosure("Wallet details", "Address, network and wallet configuration.", walletFacts()),
      walletSecuritySetting(), solAccountSettings()),
    planSettings(),
    helpView(settingsRow("Replay setup guide", "Review wallet setup and optional recovery-file checks.",
      el("button", { class: "btn sm", type: "button", onclick: act(() => {
        beginGuided(state.gid, { replay: true }); ui.tab = "overview"; render();
      }) }, "Open guide")), id => {
        ui.settingsNavOpen = true;
        ui.tab = "recovery";
        const target = id ? "security-signer-" + id + "-summary" : "security-signers";
        focusAfter(deviceRosterKnown() ? target : "panel-recovery", true);
        render();
      }),
    settingsGroup("Advanced", technicalDetails()), labsSettings(),
    el("section", { class: "preferences-group preferences-group--danger", "aria-label": "Danger zone" },
      el("h3", {}, "Danger zone"),
      el("div", { class: "preferences-surface" },
        settingsRow("Clear local drafts & UI preferences",
          "Removes unsent payment drafts and local display preferences in this browser. Your wallet keys and funds are untouched.",
          el("button", { class: "btn danger sm", type: "button", onclick: () => {
            try {
              for (const k of Object.keys(localStorage)) {
                if (k.startsWith("zigs.draft.") || k.startsWith("zigs.earn.") || k.startsWith("zigs.recipients.")) {
                  localStorage.removeItem(k);
                }
              }
            } catch { /* ignore */ }
            render();
          } }, "Clear local data")))));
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
      details.open = false; showDescriptionSaved();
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
    settingsRow("Required approvals", state.g.t === state.g.n ? "Every device must approve a payment." : state.g.t === 1 ? "Any one device can approve a payment." : "Any " + state.g.t + " devices must approve each payment.",
      el("span", { class: "preference-value" }, state.g.t + " of " + state.g.n + " devices")),
    settingsRow("Devices joined", "Enrolled in this wallet. This does not indicate who is online.",
      el("span", { class: "preference-value" }, seatIds().filter((i) => state.seats[i]).length + " of " + state.g.n)),
    settingsRow("Address checks", "Devices that checked the wallet address, separate from enrollment.", checkedBadge()),
  groupVersion() === 1 ? el("p", { class: "small muted" },
    "This legacy wallet lacks the ZIP 2005 recovery key. Updating Zigs won’t change that. "
    + "Use Change devices to review moving your ZEC to a new wallet.") : null];
}

function technicalFacts() {
  const w = state.wallet;
  return el("dl", { class: "kv" },
    el("dt", {}, "Created at block"), el("dd", { class: "mono" }, fmtInt(w.birthday)),
    el("dt", {}, "Wallet key"), el("dd", { class: "hex" }, w.group_verifying_key),
    usesV2(groupVersion()) ? [el("dt", {}, "Key setup"),
      el("dd", {}, "This wallet version uses ZIP 2005 for Ironwood. Future recovery depends on "
        + "a network upgrade. Keep every device and backup safe. Today’s approval rule "
        + "may not protect a future recovery.")] : null,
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
export function memoSwitch(host = providerHost()) {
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
