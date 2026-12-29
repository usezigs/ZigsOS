// Receive and send dialogs.
import { icon } from "./app-icons.js";
import { UserFacingError } from "./error-feedback.js";
import { localDevicesWarning } from "./app-local-devices.js";
import {
  MEMO_BYTES, memoBytes, memoError, parsePayeeList, toZat, zatText,
} from "./payees.js";
import { payeeRows, requestProblem } from "./requests.js";
import { linkEarnProposal } from "./earn-model.js";
import { banner, hideBanner, showBanner, state, ui } from "./app-state.js";
import { counted, fmtZec, short } from "./app-kit.js";
import { Z } from "./app-engine.js";
import { gkeys, lockedVault } from "./app-keystore.js";
import { authorizeBusinessNativePayment } from "./app-business-signing.js";
import { effectiveWalletPlan } from "./app-plan-state.js";
import { routeVisibilityPanel } from "./app-shared-wallet-tools.js";
import { requestProposalId } from "./payment-request-model.js";
import { DRAFT_MS, PROPOSAL_UNCERTAIN, draftLive, draftOf, emptyForm, reviewFresh } from "./payment-model.js";
import { addrHidden, curChain, curNet, netName, runSync, validNet } from "./app-chain.js";
import {
  act, addrGroups, copyBtn, dialogForm, el, groupName, memoRow, money, normalized, noteFor, onNetwork,
  payeeOnNetwork, qrBox, receiveAddress, setNote, transparentOnNetwork,
} from "./app-dom.js";
import {
  feeEstimate, FIRST_ZCASH_SYNC_FAILED, inspectOf, isLastKnownZcashBalance, prepareSpend,
  PRIORITY_FACTOR, proposeMoveNow, proposePrepared,
  recipientCheck, sendBlocker,
} from "./app-payments.js";
import { requestOf } from "./app-payreq.js";
import { nameOf, recentNote, registry, resolveRecipient, zecName } from "./zns.js";
import { focusAfter, render } from "./app-loop.js";
import { guidedRecord } from "./app-guided-setup.js";
import {
  canOpenSolanaTools, movedNote, openSolanaControl, plainStays, receiveWhat,
  SOL_STAYS,
} from "./app-wallet.js";
import {
  canOpenPrivateAddSol, openPublicSolana, plainOn, plainSetup, plainShown, privateAddSolFundingInfo, privatePlanned, solMode, solOn, solPlanned,
  sharedReceiveInfo, sol, solReceiveInfo, solSendComposer, solSetup,
} from "./app-sol.js";
import { recipientSelect } from "./app-recipients.js";
import { securityExplanation } from "./app-tutorial.js";
import {
  DEVICE_CHANGE_PRIVACY, privacyBadge, privacyNotice, recipientPrivacy, recipientVisibility, ZEC_EXPOSURE,
} from "./privacy-language.js";
import { walletAvatarFor } from "./app-wallet-identity.js";
import { paymentJourney } from "./payment-experience.js";
import { paymentImpactView } from "./payment-impact.js";
import { onboardingCue } from "./onboarding-visuals.js";
import { swapDeadline } from "./app-swap-zec.js";
import { contextLessonDismissed, contextualLesson, dismissContextLesson } from "./app-context-education.js";
import { createPracticePayment } from "./practice-payment.js";
import { closeSession } from "./app-groups.js";
import { proToolAllowed } from "./app-plans-view.js";
import { publicZecComposer } from "./app-p2sh-send.js";
import { groupTaddress, readTaddressBalance, taddressBalance } from "./app-taddress.js";

const MAX_PAYEES = 8;
const TOO_MANY = "A payment can have at most " + MAX_PAYEES + " recipients.";
let receiveGeneration = 0;
const receiveLayers = new WeakMap();
let receiveQrTarget = null;
let setupReturn = null;
let firstReceiveWallet = null;
let acknowledgedPayment = null;

// An acknowledged write can reach this browser before its wallet session snapshot does.
// Hold the brief presentation in memory and only for the wallet and exact opened session.
export function pendingZecApprovalHandoff() {
  const payment = acknowledgedPayment;
  if (!payment) return null;
  if (lockedVault || !state.wallet || state.gid !== payment.gid || state.sid !== payment.id
    || netName(state.g) !== payment.network || state.sessions.some(session => session.id === payment.id)) {
    acknowledgedPayment = null;
    return null;
  }
  const openApprovals = () => {
    if (acknowledgedPayment !== payment || state.gid !== payment.gid || state.sid !== payment.id) return;
    closeSession();
    ui.tab = "approvals";
    focusAfter("panel-approvals", true);
    render();
  };
  const shareBtn = typeof navigator.share === "function" ? el("button", {
    class: "btn sm", type: "button",
    onclick: () => navigator.share({ text: "Payment proposal " + payment.id }).catch(() => {}),
  }, "Share") : null;
  return el("section", { class: "drawer approval-review zec-handoff receipt-card", role: "dialog",
    "aria-modal": "true", "aria-label": "Payment details" },
    el("div", { class: "drawer-head" }, el("div", { class: "review-heading receipt-head" },
      el("span", { class: "receipt-check-badge", "aria-hidden": "true" }, icon("check")),
      el("h2", { tabindex: "-1", "data-first-focus": "", "data-key": "zec-payment-heading" }, "Approval request created")),
      el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: () => { closeSession(); render(); } }, icon("close"))),
    el("div", { class: "drawer-body" },
      el("div", { class: "review-context" }, el("strong", {}, groupName(payment.gid)), "Zcash " + curNet().label),
      el("dl", { class: "kv" }, el("dt", {}, "Proposed amount"), el("dd", {}, money(payment.amount)),
        payment.recipient ? [el("dt", {}, "Recipient"), el("dd", { class: "mono" }, payment.recipient)] : null,
        el("dt", {}, "Proposal ID"), el("dd", { class: "mono receipt-id-row" },
          el("span", {}, short(payment.id)), copyBtn(payment.id, "Copy ID", "btn ghost sm")),
        el("dt", {}, "Approvals needed"), el("dd", {}, `${payment.required} of ${payment.devices} devices`)),
      el("p", {}, "On another device, open this wallet and choose Approvals to review this payment."),
      el("p", { class: "small muted", role: "status" }, "Waiting for the payment record to load on this device.")),
    el("div", { class: "drawer-foot" },
      shareBtn,
      el("button", { class: "btn ghost", type: "button", onclick: openApprovals }, "Open Approvals")));
}
let firstReceiveAsset = null;
let firstSolSource = null;
const receiveScope = () => receiveGeneration + ":" + state.gid;

// The title of a dialog, with the network of the open wallet under it. The name comes from the
// wallet, so a mainnet wallet still reads Mainnet (D3).
const dialogTitle = (id, text, net = "Zcash " + curNet().label) =>
  el("div", { class: "payment-dialog-context" },
    el("h2", { id, tabindex: id === "review-title" ? "-1" : null,
      "data-key": id === "review-title" ? id : null,
      "data-first-focus": id === "review-title" ? "" : null }, text),
    el("span", { class: "wallet-context-label small muted" }, walletAvatarFor(state.g),
      el("span", {}, groupName(state.gid))),
    el("span", { class: "badge plain" }, net));

export function closeReceive() {
  setupReturn = null;
  receiveGeneration++;
  receiveQrTarget = null;
  firstReceiveWallet = null;
  firstReceiveAsset = null;
  firstSolSource = null;
  ui.receive = false;
  ui.receiveTab = "zec";
  ui.receiveQr = null;
  publicReceiveChoice = null;
  clearTimeout(publicReceiveTimer);
  ui.receiveZecSide = "private";
  ui.receiveReqAmt = {};
}

const firstReceiveScopeValid = () => !!state.gid && !state.g?.unreadable && validNet(state.g?.network)
  && !state.g.movedTo && !state.g.networkMoved;

/** Begin the private receiving experience for the currently open wallet. */
export function openFirstReceive() {
  if (lockedVault || !firstReceiveScopeValid()) return;
  closeReceive();
  firstReceiveWallet = state.gid;
  ui.receive = true;
  render();
}

// Receive uses the same dialog element for both the scrolling content and its sticky heading.
// Save its position before the redraw detaches the old sheet and restore it after layout.
export function preserveReceiveScroll(app, layer) {
  const scope = receiveLayers.get(layer);
  if (!scope) return;
  const previous = app.querySelector(":scope > .receive-unified");
  const scrollTop = receiveLayers.get(previous) === scope ? previous.scrollTop : 0;
  const asset = receiveQrTarget?.scope === scope ? receiveQrTarget.asset : null;
  receiveQrTarget = null;
  return () => {
    if (scrollTop) layer.scrollTop = scrollTop;
    if (asset) revealReceiveQr(layer, asset);
  };
}

function revealReceiveQr(layer, asset) {
  const toggle = layer.querySelector('[data-key="receive-qr-' + asset + '"]');
  if (!toggle || toggle.disabled) return;
  const button = toggle.getBoundingClientRect();
  const code = layer.querySelector("#receive-code-" + asset + ":not([hidden])")
    ?.getBoundingClientRect();
  const bounds = layer.getBoundingClientRect();
  const header = Math.max(bounds.top, layer.querySelector(".card-head").getBoundingClientRect().bottom);
  const edge = bounds.bottom;
  // On short screens spend only the space left after the QR and toggle on margins.
  const start = Math.min(button.top, code?.top ?? button.top);
  const end = Math.max(button.bottom, code?.bottom ?? button.bottom);
  const room = edge - header - (end - start);
  const fits = room >= 0;
  const inset = fits ? Math.min(8, room / 2) : 8;
  const top = header + inset, bottom = edge - inset;
  if ((fits ? start : button.top) < top) layer.scrollTop += (fits ? start : button.top) - top;
  else if ((fits ? end : button.bottom) > bottom) layer.scrollTop += (fits ? end : button.bottom) - bottom;
}

const publicReceiveOn = () => !globalThis.zigsPrivateSession && !globalThis.zigsTorWallet && plainOn();

function shieldedReceiveDestination(asset, first = false) {
  const available = firstReceiveScopeValid();
  if (asset === "zec") {
    const network = netName(state.g), destination = curNet();
    const address = state.wallet?.address;
    const matches = (!state.wallet?.network || state.wallet.network === network)
      && typeof address === "string" && address.startsWith(destination.prefix);
    return { network: "Zcash " + destination.label,
      address: available && matches && !addrHidden() ? address : null };
  }
  const info = (first ? plainOn() : publicReceiveOn()) ? null : solReceiveInfo();
  const mainnet = netName(state.g) === "mainnet";
  const expectedCluster = mainnet ? "mainnet" : "devnet";
  const expectedNetwork = mainnet ? "Solana Mainnet" : "Solana Devnet";
  const matches = info?.network === expectedNetwork && (!info.cluster || info.cluster === expectedCluster);
  return { network: expectedNetwork, address: available && matches ? info.address : null };
}

/** Verified destination for first receipt, scoped to the current wallet and network. */
export const firstReceiveDestination = asset => shieldedReceiveDestination(asset, true);

// Acknowledgement belongs to one open panel and the exact destination reviewed.
let publicReceiveChoice = null;
let publicReceiveTimer;

// A cached QR must disappear even if the next RPC refresh stalls.
function expirePublicReceive(choice, validUntil) {
  clearTimeout(publicReceiveTimer);
  publicReceiveTimer = setTimeout(() => {
    if (ui.receive && publicReceiveChoice === choice && choice.scope === receiveScope()) render();
  }, Math.max(0, validUntil - Date.now()) + 1);
}

function sharedReceiveDestination(asset) {
  const available = !lockedVault && !publicReceiveOn() && firstReceiveScopeValid();
  const info = available ? sharedReceiveInfo(asset) : null;
  const mainnet = netName(state.g) === "mainnet";
  const expectedCluster = mainnet ? "mainnet" : "devnet";
  const expectedNetwork = mainnet ? "Solana Mainnet" : "Solana Devnet";
  return info?.network === expectedNetwork && info.cluster === expectedCluster ? info : null;
}

function receiveSideSwitch(asset, shared, pub) {
  const side = pub ? "public" : "private", scope = receiveScope();
  const confirmKey = "receive-confirm-" + asset + "-public";
  const choose = (toPublic, confirmed = false) => {
    if (lockedVault || !ui.receive || ui.receiveTab !== asset || receiveScope() !== scope) return;
    if (toPublic) {
      const current = sharedReceiveDestination(asset);
      if (!current?.address || current.address !== shared?.address || current.network !== shared.network) return;
    }
    receiveGeneration++;
    receiveQrTarget = null;
    ui.receiveQr = null;
    publicReceiveChoice = toPublic ? {
      scope: receiveScope(), asset, network: shared.network, address: shared.address, confirmed,
    } : null;
    focusAfter(toPublic && !confirmed ? confirmKey : "receive-side-" + asset + "-" + (toPublic ? "public" : "private"), true);
    render();
  };
  const pick = (id, text) => el("button", {
    class: "receive-side-btn" + (side === id ? " is-active" : ""),
    type: "button", "aria-pressed": String(side === id),
    "data-key": "receive-side-" + asset + "-" + id,
    disabled: id === "public" && !shared?.address,
    onclick: () => { if (side !== id) choose(id === "public"); },
  }, text);
  return el("div", {},
    el("div", { class: "receive-side-switch", role: "group",
      "aria-label": asset.toUpperCase() + " balance side" },
      pick("private", "Private"), pick("public", "Public")),
    shared?.reason ? el("p", { class: "small muted", role: "status" }, shared.reason) : null,
    pub && shared?.address && !publicReceiveChoice?.confirmed ? el("div", {},
      el("p", { id: "receive-public-warning" },
        "This public address uses your private wallet’s group key. Deposits, payments and moves between balances "
        + "can link this wallet to public activity. Anyone can see addresses and amounts on Solana."
        + (shared.cluster === "devnet" ? " Use Devnet test tokens only. Check the sending wallet’s network before sending." : "")),
      el("button", { class: "btn primary", type: "button", "data-key": confirmKey,
        "aria-describedby": "receive-public-warning", onclick: () => choose(true, true) },
      "I understand, show public " + asset.toUpperCase() + " address")) : null);
}

function solanaReceivePanel(asset, moved, publicSol) {
  if (publicSol) return publicReceiveAsset(moved);
  const ticker = asset.toUpperCase();
  const shared = sharedReceiveDestination(asset);
  const choice = publicReceiveChoice;
  const pub = choice?.scope === receiveScope() && choice.asset === asset;
  if (pub && (!shared?.address || shared.address !== choice.address || shared.network !== choice.network)) {
    // Never silently substitute the private destination when a public QR expires.
    if (!choice.expired) {
      receiveGeneration++;
      publicReceiveChoice = { asset, scope: receiveScope(), expired: true };
    }
    const scope = receiveScope();
    return el("section", { class: "receive-asset" },
      el("p", { role: "status" }, shared?.reason || "Public receiving changed. Review the destination again."),
      el("button", { class: "btn", type: "button", "data-key": "receive-return-private",
        onclick: () => {
          if (!ui.receive || lockedVault || receiveScope() !== scope || ui.receiveTab !== asset) return;
          receiveGeneration++;
          publicReceiveChoice = null;
          ui.receiveQr = null;
          render();
        } }, "Return to Private"));
  }
  if (pub) expirePublicReceive(choice, shared.validUntil);
  const sideSwitch = shared ? receiveSideSwitch(asset, shared, pub) : null;
  if (pub && !choice.confirmed) {
    return el("section", { class: "receive-asset" },
      receiveAssetHeading(asset, "Public " + ticker + " privacy", shared.network), sideSwitch);
  }
  const dest = pub ? shared : shieldedReceiveDestination("sol");
  const label = (pub ? "Public " : "Private ") + ticker + " address";
  const unavailable = moved
    ? "Solana does not move with Zcash. Check this wallet’s Solana status."
    : openSolanaSetup;
  const opts = sideSwitch ? { pub, sideSwitch } : null;
  return receiveAsset(asset, label, dest, unavailable, opts);
}

function publicZecReceiveDestination() {
  if (globalThis.zigsPrivateSession || addrHidden() || !firstReceiveScopeValid()) return null;
  const address = groupTaddress().address;
  return typeof address === "string" && address ? { network: "Zcash " + curNet().label, address } : null;
}

function receiveZecPanel(moved) {
  const pub = moved ? null : publicZecReceiveDestination();
  const side = pub && ui.receiveZecSide === "public" ? "public" : "private";
  const pick = (next) => () => {
    if (side === next) return;
    receiveGeneration++;
    receiveQrTarget = null;
    ui.receiveQr = null;
    ui.receiveZecSide = next;
    ui.receiveReqAmt = {};
    render();
  };
  const toggle = pub ? el("div", {
    class: "receive-tabs side-switch receive-side-toggle", role: "group",
    "data-motion-selection": "receive-side",
    "aria-label": "ZEC receive balance", "data-key": "receive-zec-side",
  },
  el("span", { hidden: true, "data-motion-marker": "", "aria-hidden": "true" }),
  el("button", {
    class: "receive-tab" + (side === "private" ? " is-active" : ""), type: "button",
    "aria-pressed": String(side === "private"), "data-key": "receive-zec-private",
    onclick: pick("private"),
  }, "Private"),
  el("button", {
    class: "receive-tab" + (side === "public" ? " is-active" : ""), type: "button",
    "aria-pressed": String(side === "public"), "data-key": "receive-zec-public",
    onclick: pick("public"),
  }, "Public")) : null;
  const sideNote = pub ? el("p", { class: "small muted receive-side-caption" },
    side === "public" ? "Visible on the Zcash blockchain" : "Hidden on-chain") : null;
  const body = side === "public" ? receivePublicZecAsset(pub) : receiveAsset(
    "zec", "Private ZEC address", shieldedReceiveDestination("zec"),
    moved ? "Use the replacement wallet’s Zcash address."
      : "Your Zcash address is available after this device verifies the wallet.");
  return toggle ? el("div", { class: "receive-zec-wrap" }, toggle, sideNote, body) : body;
}

function qrLabel(shown, asset) {
  return [shown ? "Hide " : "Show ", el("span", { class: "sr-only" }, asset + " "),
    "QR", el("span", { class: "sr-only" }, " code")];
}

function receivePublicZecAsset({ network, address }) {
  const wide = typeof window !== "undefined" && window.innerWidth >= 900;
  const shown = ui.receiveQr === "zec-public" || (ui.receiveQr == null && wide);
  const gid = state.gid, generation = receiveGeneration, scope = receiveScope();
  const active = () => !lockedVault && ui.receive && state.gid === gid
    && receiveGeneration === generation && ui.receiveZecSide === "public"
    && publicZecReceiveDestination()?.address === address;
  const toggle = () => {
    if (!active()) return;
    ui.receiveQr = shown ? "none" : "zec-public";
    receiveQrTarget = { scope, asset: "zec-public" };
    focusAfter("receive-qr-zec-public", true); render();
  };
  const { copy, manual } = receiveCopyControls("zec-public", network, address,
    { copyLabel: "Copy public ZEC address" }, active);
  const qrPanel = el("div", { id: "receive-code-zec-public", class: "receive-asset-code",
    hidden: !shown },
  shown ? qrBox(address, network + " public receive address QR code", 168) : null,
  shown ? el("span", { class: "receive-qr-caption" }, network + " · Public") : null);
  const details = el("div", { class: "receive-asset-details" },
    receiveAssetHeading("zec", "Public ZEC address", network),
    el("code", { class: "receive-full-address", "data-receive-address": "zec-public" }, address),
    manual,
    el("div", { class: "receive-asset-actions", "data-receive-copy-actions": "zec-public" },
      copy,
      el("button", { class: "btn receive-qr-toggle", type: "button",
        "data-key": "receive-qr-zec-public", "aria-expanded": String(shown),
        "aria-controls": "receive-code-zec-public", onclick: toggle },
      qrLabel(shown, "public ZEC"))));
  const foot = el("div", { class: "receive-asset-foot" },
    el("p", { class: "receive-only" }, "Only send ZEC on " + network + " to this address."),
    receiveRequestAmount("zec", address, "public", active));
  return el("section", { class: "receive-asset" + (shown ? " has-qr" : ""),
    "aria-labelledby": "receive-zec-title" },
  el("div", { class: "receive-asset-stage" }, qrPanel, details), foot);
}

function receiveTabs(selected) {
  const assets = ["zec", "sol", "usdc"];
  const choose = id => {
    if (selected === id) return;
    receiveGeneration++;
    receiveQrTarget = null;
    Object.assign(ui, { receiveTab: id, receiveQr: null, receiveZecSide: "private" });
    focusAfter("receive-tab-" + id, true);
    render();
  };
  const navigate = event => {
    const index = assets.indexOf(selected);
    const target = { Home: 0, End: assets.length - 1, ArrowLeft: index - 1, ArrowRight: index + 1 };
    if (!Object.hasOwn(target, event.key)) return;
    event.preventDefault();
    choose(assets[(target[event.key] + assets.length) % assets.length]);
  };
  return el("div", { class: "receive-tabs", role: "tablist", "aria-label": "Receive asset",
    "data-motion-selection": "receive-asset" },
    el("span", { hidden: true, "data-motion-marker": "", "aria-hidden": "true" }),
    assets.map(id => el("button", {
      class: "receive-tab" + (selected === id ? " is-active" : ""),
      type: "button", role: "tab", "aria-selected": String(selected === id),
      tabindex: selected === id ? "0" : "-1", "aria-controls": "receive-panel",
      id: "receive-tab-" + id, "data-key": "receive-tab-" + id,
      onclick: () => choose(id), onkeydown: navigate,
    }, icon(id), id.toUpperCase())));
}

export function receiveDialog() {
  const hidden = addrHidden(), moved = !!state.g.movedTo;
  const publicSol = publicReceiveOn();
  const first = !!firstReceiveWallet && firstReceiveWallet === state.gid;
  const close = el("button", {
    class: "icon-btn receive-close-btn", type: "button", "aria-label": "Close",
    "data-first-focus": "",
    onclick: () => { closeReceive(); render(); },
  }, icon("close"));
  const title = el("div", { class: "receive-heading" },
    el("div", { class: "receive-title-line" },
      el("h2", { id: "recv-title", "data-key": "recv-title", tabindex: "-1" },
        first ? "Receive your first deposit" : "Receive"),
      el("span", { class: "receive-network-label", id: "recv-wallet" },
        state.g.name || groupName(state.gid))));
  const activeTab = ui.receiveTab || "zec";
  if (publicReceiveChoice && (publicSol || first || publicReceiveChoice.asset !== activeTab
    || publicReceiveChoice.scope !== receiveScope())) {
    publicReceiveChoice = null;
    receiveGeneration++;
  }
  const tabBar = first ? null : receiveTabs(activeTab);
  const activePanel = activeTab === "zec"
    ? receiveZecPanel(moved)
    : solanaReceivePanel(activeTab, moved, publicSol);
  const layer = el("div", {
    class: "dialog receive-dialog receive-unified" + (first ? " first-receive" : ""), role: "dialog", "aria-modal": "true",
    "aria-labelledby": "recv-title", "aria-describedby": "recv-wallet",
  }, el("div", { class: "card-head" }, title, close),
  hidden || moved ? receiveLead(hidden, moved) : null,
  tabBar,
  first ? firstReceiveAssets(moved) : el("div", {
    id: "receive-panel", role: "tabpanel", "aria-labelledby": "receive-tab-" + activeTab,
  }, activePanel));
  receiveLayers.set(layer, receiveScope());
  return layer;
}

function firstReceiveAssets(moved) {
  if (!firstReceiveScopeValid()) return moved ? null
    : el("p", { class: "small muted", role: "status" }, "The addresses are unavailable while this wallet’s network cannot be verified.");
  const zcash = shieldedReceiveDestination("zec", true);
  const solana = shieldedReceiveDestination("sol", true);
  const mode = solMode(), status = solSetup()?.status;
  const expectsSolana = !plainOn() && (privatePlanned() || solPlanned() || guidedRecord()?.solExpected
    || ["private", "accept", "unserved"].includes(mode));
  const solNote = mode === "unserved" ? ui.privateServed === null ? "Checking Private Solana availability…"
    : "Private Solana is unavailable on this connection. Open Solana to check again."
    : status === "stopped" || status === "differs" ? "Solana setup stopped for this wallet. Do not send SOL or USDC here."
    : status === "unavailable" ? "This wallet cannot receive private SOL here."
    : "A private SOL address appears when Solana setup is complete and verified.";
  const scope = receiveScope();
  const change = (asset, focus) => () => {
    if (!currentFirstReceive(scope)) return;
    if (asset && !firstReceiveDestination(asset).address) return;
    receiveGeneration++;
    receiveQrTarget = null;
    ui.receiveQr = null;
    firstReceiveAsset = asset;
    firstSolSource = null;
    focusAfter(focus, true);
    render();
  };
  const back = (asset) => el("button", { class: "btn ghost sm first-receive-back", type: "button",
    onclick: change(null, solana.address && zcash.address ? "first-receive-asset-" + asset : "recv-title") },
    icon("back"), "Back to asset choices");
  const zec = (selected = false) => receiveAsset("zec", "Private ZEC", zcash,
    "Your Zcash address is available after this device verifies the wallet and its network.", {
      primary: true, titleKey: selected ? "first-zec-title" : null,
      before: selected ? back("zec") : null,
      cue: ["shielded-zec-receive", "wallet", "security"],
      guidance: "Send on this Zcash network from an Orchard-compatible wallet. "
        + "A shielded-to-shielded payment generally hides the recipient and amount on chain. "
        + "A transfer from a transparent Zcash address exposes the sending address and the amount entering the shielded pool on chain.",
    });
  const sol = (selected = false) => solana.address ? firstSolReceive(solana, selected ? back("sol") : null)
    : receiveAsset("sol", "Private SOL", solana, solNote, {
      primary: false, before: selected ? back("sol") : null,
    });

  if (firstReceiveAsset === "sol") return sol(true);
  if (firstReceiveAsset === "zec") return zec(true);
  if (solana.address && zcash.address) {
    return el("section", { class: "receive-asset first-receive-asset-choice", "aria-labelledby": "first-receive-asset-title" },
      el("h3", { id: "first-receive-asset-title" }, "Choose an asset"),
      el("div", { class: "first-receive-sources" },
        firstReceiveOption("first-receive-asset-sol", "Receive private SOL", solana.network,
          "sol", change("sol", SOL_SOURCE_TITLE)),
        firstReceiveOption("first-receive-asset-zec", "Receive private ZEC", zcash.network,
          "zec", change("zec", "first-zec-title"))),
      confidentialOnramp());
  }
  if (solana.address) return sol();
  const pendingSol = expectsSolana ? sol() : null;
  return zcash.address ? [zec(), pendingSol] : [pendingSol, zec()];
}

const SOL_SOURCE_TITLE = "first-sol-source-title";

function currentFirstReceive(scope) {
  return !lockedVault && ui.receive && firstReceiveWallet === state.gid
    && firstReceiveScopeValid() && receiveScope() === scope;
}

function sameFirstSolAddress(scope, { address, network }) {
  if (!currentFirstReceive(scope)) return false;
  const current = firstReceiveDestination("sol");
  return current.address === address && current.network === network;
}

function firstReceiveOption(key, label, detail, mark, choose) {
  return el("button", { class: "first-receive-source", type: "button", "data-key": key,
    "aria-labelledby": key + "-label", "aria-describedby": key + "-detail", onclick: choose },
    el("span", { class: "first-receive-source-mark", "aria-hidden": "true" }, icon(mark)),
    el("span", {}, el("strong", { id: key + "-label" }, label),
      el("span", { id: key + "-detail", class: "small muted" }, detail)),
    icon("chevronRight"));
}

function confidentialOnramp() {
  return el("div", { class: "first-receive-onramp" },
    el("div", {}, el("strong", {}, "Confidential onramp"), el("p", { class: "small muted" }, "Powered by Crossmint")),
    el("span", { class: "small first-receive-upcoming" }, "Coming soon"));
}

function firstSolReceive(destination, assetBack) {
  const scope = receiveScope();
  const choose = (source, focus = SOL_SOURCE_TITLE) => () => {
    if (!sameFirstSolAddress(scope, destination)) return;
    receiveGeneration++;
    receiveQrTarget = null;
    ui.receiveQr = null;
    firstSolSource = source;
    focusAfter(focus, true);
    render();
  };
  const back = (from) => el("button", { class: "btn ghost sm first-receive-back", type: "button",
    onclick: choose(null, "first-sol-source-" + from) }, icon("back"), "Back to funding options");

  if (firstSolSource === "private") return receiveAsset("sol", "Private SOL address", destination, null, {
    primary: true, titleKey: SOL_SOURCE_TITLE, copyLabel: "Copy private SOL address",
    before: back("private"),
    cue: ["private-sol-receive", "lock", "wallet"],
    guidance: "Send from a wallet that supports private SOL on this network. This is not a standard Solana account address. The amount of a private payment stays hidden on chain. The recipient’s owner key is public.",
  });
  if (firstSolSource === "regular") {
    const available = canOpenPrivateAddSol();
    return el("section", { class: "receive-asset", "aria-labelledby": "receive-sol-title" },
      receiveAssetHeading("sol", "Add SOL from a regular wallet", destination.network, SOL_SOURCE_TITLE,
        ["regular-sol-receive", "wallet", "lock"]),
      back("regular"),
      el("p", { class: "small muted first-receive-guidance" },
        "Add SOL moves SOL from this device’s fee address into your shielded balance. If your SOL is in another wallet, find your fee address under Solana settings → Transaction fee accounts and fund the device shown in Add SOL. The source address and deposit amount are visible on Solana, and the deposit links the fee account to the private wallet."),
      available ? el("div", { class: "receive-asset-actions" }, el("button", { class: "btn primary",
        type: "button", "data-key": "first-receive-add-sol", onclick: () => {
          if (!sameFirstSolAddress(scope, destination) || !canOpenPrivateAddSol()) return;
          closeReceive();
          openSolanaControl("sol-add-amount");
        } }, "Open Add SOL"))
        : el("p", { class: "callout first-receive-unavailable", role: "status" },
          "Add SOL is unavailable here. It needs a verified fee address on a signing device that can make Solana deposits."));
  }

  return el("section", { class: "receive-asset", "aria-labelledby": "receive-sol-title" },
    receiveAssetHeading("sol", "Private SOL", destination.network, SOL_SOURCE_TITLE),
    assetBack,
    el("p", { class: "first-receive-source-question" }, "Where is your SOL now?"),
    el("div", { class: "first-receive-sources" },
      firstReceiveOption("first-sol-source-private", "From a private wallet",
        "Receive from a wallet that supports private SOL.", "lock", choose("private")),
      firstReceiveOption("first-sol-source-regular", "From a public Solana wallet",
        "Add SOL moves it into your private balance. The source and deposit amount are public.", "wallet", choose("regular"))),
    confidentialOnramp());
}

function receiveAssetHeading(asset, label, network, titleKey = null, cue = null) {
  return el("div", { class: "receive-asset-heading" }, el("span", { class: "coin-mark" }, icon(asset)),
    el("div", {}, el("h3", { id: "receive-" + asset + "-title", "data-key": titleKey,
      tabindex: titleKey ? "-1" : null }, label),
      el("p", { class: "small muted" }, network)),
    cue ? onboardingCue(el, ...cue) : null);
}

const destinationOf = (asset, first, pub) =>
  (pub ? sharedReceiveDestination(asset) : shieldedReceiveDestination(asset, !!first));

function receiveAsset(asset, label, { network, address }, unavailable, opts = null) {
  const pub = Boolean(opts?.pub), sideSwitch = opts?.sideSwitch ?? null;
  const first = opts && !sideSwitch ? opts : null;
  const wide = typeof window !== "undefined" && window.innerWidth >= 900;
  const shown = !!address && (ui.receiveQr === asset || (ui.receiveQr == null && wide));
  const toggleKey = "receive-qr-" + asset, scope = receiveScope();
  const active = () => {
    if (lockedVault || !ui.receive || receiveScope() !== scope) return false;
    const current = destinationOf(asset, first, pub);
    return current?.address === address && current.network === network;
  };
  const toggle = () => {
    if (!active()) return;
    ui.receiveQr = shown ? "none" : asset;
    receiveQrTarget = { scope, asset };
    focusAfter(toggleKey, true); render();
  };
  const controls = address ? receiveCopyControls(asset, network, address, first, active) : null;
  const shortPreview = address && !first && (wide || shown) ? el("div", { class: "receive-short-row" },
    el("code", { class: "receive-short-addr", title: address }, short(address)),
    el("details", { class: "receive-full-toggle" },
      el("summary", {}, "Show full address"),
      el("code", { class: "receive-full-address", "data-receive-address": asset }, address))) : null;
  const qrAlt = network + (pub ? " public" : " private") + " receive address QR code";
  const qrPanel = address ? el("div", { id: "receive-code-" + asset, class: "receive-asset-code",
    hidden: !shown },
    shown ? qrBox(address, qrAlt, 168) : null,
    shown ? el("span", { class: "receive-qr-caption" }, network) : null) : null;
  const detailsCol = el("div", { class: "receive-asset-details" },
    receiveAssetHeading(asset, label, network, first?.titleKey, address ? first?.cue : null),
    sideSwitch,
    first?.before,
    !pub && asset === "usdc" ? el("p", { class: "small receive-only" },
      "Private USDC cannot be moved to a public account in Zigs. Send it only to another private Solana address.") : null,
    first && address ? el("p", { class: "small muted first-receive-guidance" }, first.guidance) : null,
    address && !first ? receiveLearnMore(asset, scope, pub) : null,
    address ? first ? receiveAddress(address, { class: "receive-full-address", "data-receive-address": asset })
      : shortPreview || el("code", { class: "receive-full-address", "data-receive-address": asset }, address)
      : receiveUnavailable(unavailable, scope),
    controls?.manual,
    controls ? el("div", { class: "receive-asset-actions", "data-receive-copy-actions": asset },
      controls.copy,
      el("button", { class: "btn receive-qr-toggle", type: "button",
        "data-key": toggleKey, "aria-expanded": String(shown),
        "aria-controls": "receive-code-" + asset, onclick: toggle },
      qrLabel(shown, asset.toUpperCase()))) : null);
  const foot = address && !first ? el("div", { class: "receive-asset-foot" },
    receiveRequestAmount(asset, address, pub ? "public" : "private", active, network)) : null;
  return el("section", { class: "receive-asset" + (shown ? " has-qr" : ""),
    "aria-labelledby": "receive-" + asset + "-title" },
    el("div", { class: "receive-asset-stage" }, qrPanel, detailsCol),
    first && address && asset === "zec" ? contextualLesson("deposit", {
      placement: "first-receive-zec", scope, label: "See what’s public",
    }) : null, foot);
}

function receiveRequestAmount(asset, address, side, active, network) {
  if (asset === "sol" && side === "public" && network === "Solana Devnet") {
    return el("p", { class: "small muted", role: "status" },
      "Devnet test SOL only. Addresses and QR codes do not select a network. "
      + "Set the sending wallet to Devnet before sending. SOL payment links are disabled here.");
  }
  const ticker = asset.toUpperCase();
  const reqKey = [state.gid, asset, side, address].join(":");
  const scope = receiveScope();
  const draft = ui.receiveReqAmt?.[reqKey];
  const resume = draft && draft.scope !== scope;
  const saved = resume ? "" : draft?.value || "";
  const uriOf = (v) => asset === "zec" ? zecReceiveRequestUri(address, v)
    : side === "public" ? sol?.paymentRequests?.publicSolanaRequestUri(asset, address, v, network) ?? ""
    : sol?.paymentRequests?.privateSolanaRequestUri(asset, address, v) ?? "";
  let currentUri = uriOf(saved);
  const inputId = "receive-req-" + asset + "-" + side + "-" + receiveGeneration;
  const feedback = el("p", { id: inputId + "-hint", role: "status", class: "small muted" });
  const updateHint = (value) => {
    const invalid = Boolean(value && !currentUri);
    amtInput.setAttribute("aria-invalid", String(invalid));
    const places = { zec: 8, sol: 9, usdc: 6 }[asset];
    feedback.textContent = invalid
      ? "Enter a supported amount above zero with up to " + places + " decimal places."
      : currentUri ? "The link requests " + value.replace(",", ".") + " " + ticker
        + ". The QR code and Copy address share only the address." : "";
    feedback.hidden = !value;
  };
  const linkOut = el("code", { class: "receive-request-link", hidden: !currentUri }, currentUri);
  const copyLink = copyBtn(() => currentUri, "Copy link", "btn sm", null, icon, button => {
    if (!button.isConnected || !active() || !currentUri) return null;
    const requested = currentUri;
    return () => active() && requested === currentUri;
  });
  copyLink.hidden = !currentUri;
  const setAmount = value => {
    amtInput.value = value;
    amtInput.dispatchEvent(new Event("input", { bubbles: true }));
    amtInput.focus();
  };
  const reuse = el("button", { type: "button", class: "btn sm", hidden: !resume,
    onclick: () => setAmount(draft.value) }, resume && uriOf(draft.value)
    ? "Reuse previous amount · " + draft.value + " " + ticker : "Edit previous amount");
  const clear = el("button", { type: "button", class: "btn ghost sm", hidden: !draft?.value,
    onclick: () => setAmount("") }, "Clear amount");
  const amtInput = el("input", {
    class: "input mono", id: inputId, type: "text", "aria-describedby": feedback.id,
    inputmode: "decimal", placeholder: "0.00 " + ticker,
    "aria-label": "Request amount in " + ticker, value: saved,
    oninput: (ev) => {
      const v = ev.target.value.trim();
      reuse.hidden = true;
      clear.hidden = !v;
      ui.receiveReqAmt = { ...ui.receiveReqAmt, [reqKey]: v ? { scope, value: v } : null };
      currentUri = uriOf(v);
      updateHint(v);
      linkOut.textContent = currentUri;
      linkOut.hidden = !currentUri;
      copyLink.hidden = !currentUri;
    },
  });
  updateHint(saved);
  return el("details", { class: "receive-request-amount", open: !!draft?.value,
    "data-disclosure-key": inputId },
    el("summary", {}, "Request an amount"),
    el("div", { class: "receive-request-body" }, amtInput, reuse, clear, feedback, linkOut, copyLink));
}

function zecReceiveRequestUri(address, amount) {
  return toZat(amount) ? "zcash:" + address + "?amount=" + amount.replace(",", ".") : "";
}

function receiveLearnMore(asset, scope, pub = false) {
  const zec = asset === "zec", ticker = asset.toUpperCase();
  const key = "receive-learn-" + asset + (pub ? "-public" : "");
  const note = pub
    ? "Any Solana wallet or exchange can send to this address. The address, sender, and amount "
      + "are public on chain. Spending needs " + state.g.t + " of " + state.g.n + " devices."
    : zec
      ? "Use an Orchard-compatible wallet. Shielded transfers hide the recipient and amount on "
        + "chain; transparent senders expose their address and amount."
      : "Use a wallet that supports shielded Solana. The amount is hidden on chain; the "
        + "recipient’s owner key and paying fee addresses are public.";
  return el("div", { class: "receive-compatibility" },
    el("p", { class: "receive-only" }, "Only send " + ticker + " to this address."),
    el("p", { class: "small muted receive-compatibility-note" }, pub ? "The address, sender and amount are public on Solana." : zec
      ? "Requires Orchard support. A transparent sender reveals their address and amount."
      : "Requires shielded Solana support. Owner keys and fee addresses are public."),
    el("details", { class: "receive-wallets receive-privacy",
      "data-disclosure-key": key + ":" + scope },
    el("summary", { "data-key": key }, "Who can see my address and amount?"),
    el("p", { class: "small muted" }, note)));
}

// A missing address names its next step: a string is a status, a function opens the setup route.
function receiveUnavailable(unavailable, scope) {
  if (typeof unavailable !== "function") {
    return el("p", { class: "small muted receive-missing", role: "status" }, unavailable);
  }
  if (!canOpenSolanaTools()) return el("p", { class: "small muted receive-missing", role: "status" },
    "Solana setup is unavailable here. Open this wallet on a device with Solana enabled.");
  return el("div", { class: "receive-asset-actions receive-setup" },
    el("button", { class: "btn", type: "button", "data-key": "receive-setup-solana",
      onclick: () => { if (ui.receive && receiveScope() === scope) unavailable(); } },
    icon("sol"), "Set up Solana"));
}

function openSolanaSetup() {
  if (!canOpenSolanaTools()) return;
  const asset = ui.receiveTab;
  closeReceive();
  setupReturn = { asset, gid: state.gid, network: netName(state.g) };
  ui.tab = "solana";
  focusAfter("panel-solana", true);
  render();
}

function currentSetupReturn(target) {
  return target && target === setupReturn && !lockedVault && !ui.receive && ui.tab === "solana"
    && state.gid === target.gid && firstReceiveScopeValid() && netName(state.g) === target.network
    && !plainOn();
}

export function receiveAfterSetup() {
  const target = setupReturn;
  if (!currentSetupReturn(target)) return null;
  const { asset } = target;
  const address = shieldedReceiveDestination(asset).address;
  if (!address) return el("p", { class: "small muted", role: "status" },
    "Finish Solana setup to receive private " + asset.toUpperCase() + " in this wallet.");
  return el("button", { class: "btn sm", type: "button", "data-key": "resume-receive",
    onclick: () => {
      if (!currentSetupReturn(target) || shieldedReceiveDestination(asset).address !== address) return;
      setupReturn = null;
      ui.receiveTab = asset;
      ui.receive = true;
      render();
    } }, "Return to Receive · " + asset.toUpperCase());
}

export function focusReceiveCopy(layer, asset) {
  const copy = layer.querySelector(`[data-receive-copy-actions="${asset}"] button`);
  (copy || layer.querySelector("[data-first-focus]"))?.focus();
}

function receiveCopyControls(asset, network, address, first, active) {
  const key = ["receive-copy", asset, receiveScope(), network, address].join(":");
  const ticker = asset === "zec-public" ? "public ZEC" : asset.toUpperCase();
  const copy = copyBtn(address, first?.copyLabel || "Copy " + ticker + " address", "btn primary", () => {
    if (!active()) return;
    const current = document.querySelector(`.receive-unified [data-receive-copy="${asset}"]`);
    const field = current?.querySelector("textarea");
    // A failed clipboard write can finish after a redraw. Select only the same address.
    if (current?.dataset.disclosureKey !== key || field?.value !== address) return;
    current.open = true;
    field.focus();
    field.select();
  // A refusal still labels the pressed control; the scoped fallback above rechecks the address.
  }, icon, button => button.isConnected && active() ? copied => !copied || active() : null);
  const label = "Full " + ticker + " address";
  const manual = el("details", { class: "receive-manual-copy", "data-receive-copy": asset,
    "data-disclosure-key": key },
    el("summary", { onclick: event => {
      event.preventDefault();
      manual.open = false;
      focusReceiveCopy(manual.closest(".receive-unified"), asset);
    } }, "Close manual copy"),
    el("p", { class: "small muted" }, label + " · " + network),
    el("textarea", { class: "input", readonly: true, rows: "7", "data-key": key,
      "aria-label": label, spellcheck: "false" }, address));
  return { copy, manual };
}

// What the dialog says above the address: the move, why the address is not shown yet,
// or what the address does.
function receiveLead(hidden, moved) {
  if (moved) return movedNote();
  if (hidden) {
    return el("p", { class: "small muted" }, "The address shows here after your device checks it "
      + "against its own key.");
  }
  return el("p", { class: "small muted" }, "Use this private address to receive "
    + receiveWhat() + ". Shielded payments hide recipient addresses and amounts on chain. "
    + "The devices of this wallet and anyone who has the invite link can see its balance and "
    + "history. A device that Change devices leaves out later can still see them.");
}


// The address of the open wallet: Send refuses it, as it refuses an address of another network.
const OWN_ADDRESS = "This is the address of this wallet. Enter the address of someone else.";
const ownAddress = (to) => {
  const address = normalized(to);
  return !!address && address === normalized(state.wallet?.address);
};

// The note under a typed address, which reads valid only for an address that Send takes.
function publicReceiveAsset(moved) {
  const gid = state.gid, tab = ui.tab;
  const available = plainShown(), ready = plainSetup()?.status === "ready";
  const note = moved ? "Solana does not move with Zcash. Check this wallet’s Solana status."
    : !available ? (ui.plainServed === false ? "Public Solana receiving is unavailable on this server. "
      + "You also cannot send public SOL or USDC here."
      : "Checking availability for public Solana receiving…")
    : ready ? "Receive only SOL and USDC on Solana Mainnet. The receiving address and amount are public on chain."
      : "Open Solana to check whether this wallet is ready to receive.";
  return el("section", { class: "receive-asset", "aria-labelledby": "receive-sol-title" },
    receiveAssetHeading("sol", "Public SOL and USDC", "Solana Mainnet"),
    el("p", { class: "small muted receive-missing", role: ready && !moved ? null : "status" }, note),
    !moved && available ? el("div", { class: "receive-asset-actions" },
      el("button", { class: "btn", type: "button", "data-key": "public-solana-receive", onclick: () => {
        if (lockedVault || state.gid !== gid || ui.tab !== tab || !ui.receive || !state.wallet
          || state.g?.movedTo || !plainShown()) return;
        closeReceive();
        openPublicSolana("receive");
      } }, ready ? "Open public Solana Receive" : "Open Solana")) : null);
}

function addressNote(v) {
  const net = curNet(), name = net.label.toLowerCase();
  if (!payeeOnNetwork(v)) {
    return ["Not a Zcash " + name + " address. A shielded address starts with " + net.prefix
      + ".", "bad"];
  }
  if (transparentOnNetwork(v)) return [TRANSPARENT_NOTE(name), "ok"];
  return ownAddress(v) ? [OWN_ADDRESS, "bad"] : ["Valid " + name + " address", "ok"];
}
// A payment to a transparent address takes no memo, and the chain shows its address and amount.
const TRANSPARENT_NOTE = (name) => "Valid transparent " + name + " address. The chain shows "
  + "this address and the amount to everyone, and it takes no memo.";
const TRANSPARENT_MEMO = "A transparent address cannot receive a memo. Remove the memo.";

function addressHint(hint, to) {
  const v = to.trim(), [text, cls] = v ? addressNote(v) : ["", ""];
  setNote(hint, text, "hint " + cls);
}

// A recipient field holds an address or, in a testnet wallet, a ZNS name. Text that is an address
// on this network is never a name. A mainnet wallet looks no name up.
const znsOn = () => netName(state.g) === "testnet";
const nameIn = (to) => (znsOn() && !payeeOnNetwork(to.trim()) ? nameOf(to) : null);
const toLabel = () => (znsOn() ? "Recipient address or ZNS name" : "Recipient address");
const toPlaceholder = () => curNet().prefix + (znsOn() ? "… or alice.zec" : "…");

const showHint = (hint, text, cls = "") => setNote(hint, text, "hint " + cls);

// What the form shows for a name: its address, with the note of a recent change. The row keeps it
// as `r.shown`, so that a submit pays only what the form showed. `seen` is false until a hint
// draws it: an address that no hint drew yet is not shown to the person.
function shownOf(typed, hit, tip) {
  const note = recentNote(hit.record, tip);
  return { typed, name: hit.name, address: hit.address, seen: false,
    text: zecName(hit.name) + " gives this address: " + hit.address + (note ? " " + note : "") };
}

// The answer for a typed name from the registry of this moment: `{ shown }` or `{ error }`.
async function nameAnswer(typed) {
  try {
    const reg = await registry.get(), tip = curChain()?.bal?.height;
    return { shown: shownOf(typed, resolveRecipient(typed, "test", reg, tip), tip) };
  } catch (e) { return { error: e.message }; }
}

// Draws the address of a name in a hint: from now on the person has seen it.
function showShown(hint, shown) {
  shown.seen = true;
  const why = addressRefusal(shown.address, shown);
  if (why) showHint(hint, why, "bad");
  else showHint(hint, shown.text, "ok");
}

// An address that "Propose again" kept with the name of the first proposal (a testnet wallet),
// when Send still takes the address.
const keptName = (r, typed) => znsOn() && r.name && !addressRefusal(typed.trim());
const keptHint = (hint, name) => showHint(hint, "Kept from the first proposal: " + zecName(name)
  + ". Each approver in the web app checks the name again.", "ok");

// The hint of a recipient field. The answer for a name comes later, and only the newest text of
// the field may show it. A row keeps the address that its hint showed (`r.shown`), and a redraw
// shows it again without a new lookup.
function recipientHint(hint, r) {
  const typed = r.to, name = nameIn(typed);
  if (name === null) {
    r.shown = null;
    return keptName(r, typed) ? keptHint(hint, r.name) : addressHint(hint, typed);
  }
  if (r.shown?.typed === typed) return showShown(hint, r.shown);
  r.shown = null;
  showHint(hint, "Looking up " + zecName(name) + "…");
  return nameAnswer(typed).then(({ shown, error }) => {
    if (r.to !== typed) return;
    r.shown = shown ?? null;
    if (shown) showShown(hint, shown);
    else showHint(hint, error, "bad");
  });
}

// One caption over a field. The note of the field stays outside the label.
const labelled = (caption, input, extra = "") =>
  el("label", { class: ("field " + extra).trim() }, el("span", {}, caption), input);

const AMOUNT_LABEL = "Amount · ZEC";
const AMOUNT_BAD = "Enter an amount greater than zero, with at most 8 decimals.";

// The amount can still become valid while the person types: "0." and ".5" are no error. Only text
// that no continuation can fix reads red. `done`: the person left the field, or the form came
// back, so zero and a dangling point count too.
const AMOUNT_PARTIAL = /^\d{0,8}(?:[.,]\d{0,8})?$/;
function amountHint(hint, text, done = false) {
  const bad = text !== "" && (!AMOUNT_PARTIAL.test(text) || (done && !toZat(text)));
  setNote(hint, bad ? AMOUNT_BAD : "", "hint" + (bad ? " bad" : ""));
}

// The most that one payment to `to` can send, or a number of 0 or less when the fee takes it all.
// max_send leaves only max_fee, the standard fee of spending its notes. A priority fee is
// PRIORITY_FACTOR times that fee, so Max leaves the extra as well. A transparent output is one
// more ZIP 317 action (MARGINAL_FEE), also multiplied for a priority fee.
const MARGINAL_FEE = 5000;
function maxSend(bal, priority, to) {
  if (!bal || !(bal.max_send > 0)) return 0;
  const factor = priority ? PRIORITY_FACTOR : 1;
  const output = transparentOnNetwork(to) ? factor * MARGINAL_FEE : 0;
  return bal.max_send - (factor - 1) * bal.max_fee - output;
}
const noRoom = () => (isLastKnownZcashBalance(curChain()) ? "The last known balance" : "The balance")
  + " does not cover the " + (ui.priority ? "priority" : "network") + " fee.";

// What sets and judges the amount of a row, for Max and the priority box.
const amountFields = new WeakMap();

// An amount that is the maximum stays the maximum when the priority box changes. Any other amount
// stays, and its note is judged again.
function followMax(rows) {
  const [r] = rows, bal = curChain()?.bal, was = maxSend(bal, !ui.priority, r.to);
  clearNotice();
  const field = amountFields.get(r);
  const max = maxSend(bal, ui.priority, r.to);
  if (rows.length === 1 && was > 0 && toZat(r.amt) === was && !isLastKnownZcashBalance(curChain())) field?.put(max);
  else field?.show();
}

// The amount of one recipient and its note: [field, note].
function amountField(r, n, rows, sumUp) {
  const hintId = "s-amt-hint-" + r.k, hint = el("span", { class: "hint", id: hintId });
  const amt = el("input", {
    class: "input", id: "s-amt-" + r.k, type: "text", inputmode: "decimal", placeholder: "0.00",
    required: true, autocomplete: "off", enterkeyhint: "next", "aria-label": AMOUNT_LABEL + n,
    "aria-describedby": hintId, value: r.amt,
    oninput: (ev) => { r.amt = ev.target.value.trim(); amountHint(hint, r.amt); sumUp(); },
    onchange: (ev) => amountHint(hint, ev.target.value.trim(), true),
  });
  // A Max of nothing leaves the amount as it is and says why: that is no amount to write.
  const put = (zat) => {
    if (!(zat > 0)) return setNote(hint, noRoom(), "hint bad");
    const target = zatText(zat);
    r.amt = target;
    amt.value = target;
    amountHint(hint, r.amt, true);
  };
  amountFields.set(r, { put, show: () => amountHint(hint, r.amt, true) });
  const chain = curChain(), bal = chain?.bal;
  const stale = isLastKnownZcashBalance(chain);
  const max = rows.length === 1 ? el("button", {
    class: "btn sm", type: "button", disabled: !bal || stale,
    "aria-describedby": stale ? "max-balance-note" : null,
    onclick: () => {
      if (!chain?.bal || chain !== curChain() || isLastKnownZcashBalance(chain)) return;
      clearNotice(); put(maxSend(chain.bal, ui.priority, r.to)); sumUp();
    },
  }, "Max") : null;
  const availNote = bal ? el("span", { class: "small muted pay-avail-inline" },
    stale ? "Last known available: " : "Available: ",
    fmtZec(bal.spendable)) : null;
  noteFor(hint, amt);
  amountHint(hint, r.amt, true);
  return [labelled(AMOUNT_LABEL,
    el("div", { class: "input-wrap pay-amount-wrap" }, amt, availNote, max), "pay-amt"), hint,
    max && stale ? el("span", { id: "max-balance-note", class: "small muted", role: "status" },
      chain.syncing ? "Updating balance… Max needs a current balance." : "Refresh the balance to use Max.") : null];
}

function addressChipText(value) {
  const s = (value || "").trim();
  if (s && onNetwork(s)) return "Private ZEC";
  if (s && transparentOnNetwork(s)) return "Public ZEC";
  return "";
}

function recipientInlineTools(to, r, number, chip) {
  let revision = 0;
  const guidance = el("span", { class: "hint", role: "status", hidden: true });
  to.addEventListener("input", () => {
    revision++;
    guidance.hidden = true;
  });
  const paste = async () => {
    const attempt = ++revision, wallet = state.gid, before = to.value;
    guidance.textContent = "Reading the clipboard…";
    guidance.hidden = false;
    const current = () => attempt === revision && to.isConnected && state.gid === wallet
      && before === to.value && !to.readOnly && !to.disabled;
    let text;
    try { text = (await navigator.clipboard.readText()).trim(); }
    catch { text = ""; }
    if (!current()) return;
    if (!text) {
      guidance.textContent = "No address pasted. Paste it directly into the recipient field.";
      guidance.hidden = false;
      to.focus();
      return;
    }
    to.value = text;
    to.dispatchEvent(new Event("input", { bubbles: true }));
    to.focus();
  };
  const syncChip = () => {
    const label = addressChipText(r.to);
    chip.textContent = label;
    chip.hidden = !label;
  };
  const pasteBtn = el("button", {
    class: "btn ghost sm pay-inline-tool", type: "button",
    title: "Paste address", "aria-label": "Paste address" + number, onclick: paste,
  }, "Paste");
  // Dialogs use the saved-recipient picker. Only the Send page can survive a tab change.
  const bookBtn = currentZecBatch(state.gid, sendRun) ? el("button", {
    class: "btn ghost sm pay-inline-tool", type: "button",
    title: "Open address book", "aria-label": "Open address book" + number,
    onclick: () => {
      if (!to.isConnected || !currentZecBatch(state.gid, sendRun)) return;
      recipientReturn = { gid: state.gid, run: sendRun, key: r.k };
      ui.tab = "recipients";
      focusAfter("panel-recipients", true, { scroll: true });
      render();
    },
  }, icon("people")) : null;
  return { syncChip, guidance, tools: el("span", { class: "pay-to-tools" }, pasteBtn, bookBtn) };
}

function payRow(r, i, rows, sumUp, simple = false) {
  const n = rows.length > 1 ? " " + (i + 1) : "", hintId = "s-hint-" + r.k;
  const hint = el("span", { class: "hint", id: hintId, role: "status",
    style: "overflow-wrap:anywhere" });
  // Input updates own this text. A React badge would lose its mounted child on every edit.
  const chip = el("span", { class: "pay-net-chip", hidden: true });
  const locked = !!r.locked;
  const to = el("input", {
    class: "input mono", id: "s-to-" + r.k, type: "text", placeholder: simple ? "Address" : toPlaceholder(),
    required: true, readonly: locked, autocomplete: "off", spellcheck: "false", autocapitalize: "off",
    autocorrect: "off", enterkeyhint: "next",
    "aria-label": (locked ? "This wallet’s public ZEC address" : simple ? "Recipient" : toLabel()) + n,
    "aria-describedby": hintId, value: r.to,
    oninput: (ev) => {
      if (locked) { ev.target.value = r.to; return; }
      r.to = ev.target.value;
      r.name = null;   // text that the person typed has no name from an earlier proposal
      if (!fillFromRequest(r, rows, hint)) recipientHint(hint, r);
      syncChip();
    },
  });
  const { syncChip, guidance, tools } = recipientInlineTools(to, r, n, chip);
  syncChip();
  noteFor(hint, to);
  recipientHint(hint, r);
  const remove = !locked && rows.length > 1 ? el("button", {
    class: "icon-btn", type: "button", "aria-label": "Remove recipient" + n,
    onclick: () => {
      rows.splice(i, 1);
      clearNotice();
      focusAfter("INPUT:s-to-" + rows[Math.min(i, rows.length - 1)].k + ":0", true);
      render();
    },
  }, icon("close")) : null;
  const amount = amountField(r, n, rows, sumUp);
  const saved = locked ? null : recipientSelect({ asset: "ZEC", network: netName(state.g), type: "shielded",
    id: "s-saved-" + r.k, onSelect: (address) => {
      // Start a fresh review run before changing the existing field. Its own input listener
      // clears any prior ZNS association; amounts, memos and all other payees stay intact.
      dropReview();
      to.value = address;
      to.dispatchEvent(new Event("input", { bubbles: true }));
      keepDraft();
      to.focus();
    } });
  const recipient = el("div", { class: "pay-recipient-field" },
    labelled((locked ? "This wallet’s public ZEC address" : simple ? "Recipient" : toLabel()) + n,
      el("div", { class: "input-wrap pay-to-wrap" }, to, locked ? null : tools)),
    chip, hint, guidance, saved);
  const value = el("div", { class: "pay-amount-field" }, ...amount);
  return el("div", { class: "pay-row" }, recipient, value, remove,
    simple ? null : memoBox(r, n));
}

// Shows the bytes of a memo once it comes near the limit, and says why a memo cannot be sent.
const MEMO_NEAR = 400;
function memoHint(hint, memo) {
  const bad = memoError(memo), bytes = memoBytes(memo);
  setNote(hint, bad || (bytes >= MEMO_NEAR ? bytes + " of " + MEMO_BYTES + " bytes" : ""),
    "hint" + (bad ? " bad" : ""));
}

// The optional memo of one recipient.
const MEMO_LABEL = "Recipient memo (optional)";
function memoBox(r, n) {
  const hintId = "s-memo-hint-" + r.k, hint = el("span", { class: "hint", id: hintId });
  const memo = el("input", {
    class: "input", id: "s-memo-" + r.k, type: "text", autocomplete: "off", enterkeyhint: "done",
    "aria-label": MEMO_LABEL + n, "aria-describedby": hintId, value: r.memo,
    oninput: (ev) => { r.memo = ev.target.value; memoHint(hint, r.memo); },
  });
  noteFor(hint, memo);
  memoHint(hint, r.memo);
  return el("details", { class: "workflow-details memo-options", open: !!r.memo,
    "data-disclosure-key": "memo:" + state.gid + ":" + r.k },
    el("summary", {}, "Recipient memo"), labelled(MEMO_LABEL, memo), hint,
    el("p", { class: "small muted" }, "Included on chain. The recipient and wallet viewers can read it."));
}

// A whole request pasted in a recipient field replaces that row with the rows of its payees. It
// returns true when the field holds a request. The rows get new keys, so the redraw does not read
// the pasted text again.
export function fillFromRequest(r, rows, hint) {
  const req = requestOf(r.to, false);
  if (!req) return false;
  const fresh = req.payees ? payeeRows(req.payees, () => ++ui.payKey) : [];
  const tooMany = rows.length - 1 + fresh.length > MAX_PAYEES;
  const error = req.error ? requestProblem(req.error) : req.blocker || (tooMany ? TOO_MANY : "");
  if (error) { setNote(hint, error, "hint bad"); return true; }
  rows.splice(rows.indexOf(r), 1, ...fresh);
  clearNotice();
  render();
  return true;
}

// The rows and the errors of the "Paste a list" box: a whole request, or lines of address, amount
// and memo.
function pastedList(text) {
  const req = requestOf(text, false);
  if (!req) return parsePayeeList(text);
  if (req.error) return { rows: [], errors: [requestProblem(req.error)] };
  if (req.blocker) return { rows: [], errors: [req.blocker] };
  return { rows: req.payees, errors: [] };
}

function listProblem(rows, errors) {
  if (errors[0]) return errors[0];
  if (!rows.length) return "Paste at least one line.";
  return rows.length > MAX_PAYEES ? TOO_MANY : "";
}

// The text that the error of the pasted list is about. A redraw puts the same text back into the
// box, and that is no edit.
let listFor = "";
function useList() {
  const box = document.getElementById("s-list"), { rows, errors } = pastedList(box.value);
  ui.listError = listProblem(rows, errors);
  listFor = box.value;
  if (!ui.listError) {
    ui.pay = payeeRows(rows, () => ++ui.payKey);
    box.value = ""; box.closest("details").open = false;
    clearNotice();
  }
  render();
}

const whoOf = (rows, i) => (rows.length > 1 ? "Recipient " + (i + 1) + ": " : "");

// The fresh answer of the registry for a name row. The row pays it only when it is the address
// that the form showed. A name that moved since is kept as not seen yet: the next hint draws it,
// and until then no submit pays it. The person proposes again after that.
function freshHit(r, reg, tip) {
  const hit = resolveRecipient(r.to, "test", reg, tip), name = zecName(hit.name);
  if (r.shown?.typed !== r.to || !r.shown.seen) {
    throw new UserFacingError(`Wait until the form shows the address of ${name}.`);
  }
  if (r.shown.address === hit.address) return hit;
  r.shown = shownOf(r.to, hit, tip);
  render();
  throw new UserFacingError(`The name ${name} now gives another address. Check it, then propose again.`);
}

// The name rows, looked up in the registry as of now: a Map of row to `{name, address, record}`.
// Rows with an address take no lookup. Every name row is checked, so that each moved name shows.
async function resolveNames(rows) {
  const found = new Map();
  if (!rows.some((r) => nameIn(r.to) !== null)) return found;
  const bal = curChain()?.bal;
  if (!bal) throw new UserFacingError("The wallet has not finished its first sync.");
  const reg = await registry.get();
  let first = null;
  rows.forEach((r, i) => {
    if (nameIn(r.to) === null) return;
    try { found.set(r, freshHit(r, reg, bal.height)); }
    catch (e) { first ??= new UserFacingError(whoOf(rows, i) + e.message, { cause: e }); }
  });
  if (first) throw first;
  return found;
}

const addressError = (net, hit) => (hit
  ? `The name ${zecName(hit.name)} gives an address that Zigs cannot pay.`
  : "Enter a Zcash " + net.label.toLowerCase() + " address. A shielded address starts with "
    + net.prefix + ".");

// Why Send refuses the address of a row, or "". A name `hit` shows by its name, and a name pays a
// shielded address only. The hint of a name asks the same, so that it reads valid only for an
// address that Send takes.
function addressRefusal(to, hit) {
  if (!(hit ? onNetwork(to) : payeeOnNetwork(to))) return addressError(curNet(), hit);
  return ownAddress(to) ? OWN_ADDRESS : "";
}

// A payee has a memo only when it has text, and a name only when it is paid by name: the name of
// a name row, or the name that "Propose again" kept with an address (a testnet wallet only).
function payeeOf(to, amount, memo, name) {
  const p = { to, amount };
  if (memo) p.memo = memo;
  if (name) p.name = name;
  return p;
}
const nameOfRow = (r, hit) => (hit ? hit.name : znsOn() && r.name);

// Checks each row and returns the payees in zatoshis, or throws with the row number. `found` has
// the registry answer of each name row: that row pays the address of the registry.
function readPayees(rows, found) {
  return rows.map((r, i) => {
    const hit = found.get(r), to = hit ? hit.address : r.to.trim(), amount = toZat(r.amt);
    const who = whoOf(rows, i), memo = String(r.memo || "").trim();
    const refusal = addressRefusal(to, hit);
    if (refusal) throw new UserFacingError(who + refusal);
    if (!amount) throw new UserFacingError(who + AMOUNT_BAD);
    if (memoError(memo)) throw new UserFacingError(who + memoError(memo));
    if (memo && transparentOnNetwork(to)) throw new UserFacingError(who + TRANSPARENT_MEMO);
    return payeeOf(to, amount, memo, nameOfRow(r, hit));
  });
}

function listSummary(value) {
  if (!value.trim()) return "";
  const { rows, errors } = pastedList(value);
  const issue = listProblem(rows, errors);
  if (issue) return issue;
  const memos = rows.filter(row => row.memo).length;
  return counted(rows.length, "recipient") + " · " + counted(memos, "memo")
    + ". Each memo goes with its own payment. This list replaces the current recipients.";
}

function pasteList(net) {
  const note = el("span", { class: "hint bad", id: "s-list-error" });
  const preview = el("span", { class: "hint", role: "status" });
  const box = el("textarea", {
    class: "input mono", id: "s-list", rows: "5", spellcheck: "false",
    "aria-label": "Payment list", "aria-describedby": "s-list-error",
    placeholder: net.prefix + "…, 0.5, October rent\n" + net.prefix + "…, 1.25",
    oninput: (ev) => {
      preview.textContent = listSummary(ev.target.value);
      if (ev.target.value === listFor) return;
      ui.listError = "";
      setNote(note, "", "hint bad");
    },
  });
  noteFor(note, box);
  setNote(note, ui.listError, "hint bad");
  return el("details", { class: "paste" }, el("summary", { class: "btn sm" }, "Paste a list"),
    box,
    el("span", { class: "hint" },
      "One " + (znsOn() ? "address or ZNS name" : "address") + " and amount per line, then an "
      + "optional memo. A spreadsheet copy works. A payment request (zcash:) works too."),
    el("code", { class: "hint" }, net.prefix + "…, 0.5, October rent"),
    preview, note,
    el("button", { class: "btn sm", type: "button", onclick: useList }, "Use this list"));
}

// A payment proposed again after an expired one that was signed (TICKETS.md ZEC-13).
const afterNotes = () => (ui.after ? [el("p", { class: "small" },
  "This replacement uses the same funds as the expired payment. Only one can go through."),
...privacyNotes()] : []);

// ── Drafts: the typed Send form, sealed with the wallet key on this device for 24 hours ──
// `at` stays plain next to the sealed box, so an expired draft goes without a key, also while
// the vault is locked. A draft that has not expired stays while its key is locked.
const DRAFTS = "zf-drafts";
const draftAad = (gid) => "draft\n" + gid;
function draftBook() {
  try { return JSON.parse(localStorage.getItem(DRAFTS) || "{}") || {}; } catch { return {}; }
}
// A time from the future (a clock that was ahead) counts as expired too.
const expiredAt = (at, now) => !Number.isSafeInteger(at) || now - at > DRAFT_MS
  || at > now + 300000;

/** Deletes the expired drafts of every wallet. */
export function sweepDrafts(now = Date.now()) {
  try {
    const book = draftBook(), old = Object.keys(book).filter((g) => expiredAt(book[g]?.at, now));
    for (const g of old) delete book[g];
    if (old.length) localStorage.setItem(DRAFTS, JSON.stringify(book));
  } catch { /* no storage: nothing to delete */ }
}
export function dropDraft(gid) {
  try {
    const book = draftBook();
    if (!book[gid]) return;
    delete book[gid];
    localStorage.setItem(DRAFTS, JSON.stringify(book));
  } catch { /* no storage: nothing to delete */ }
}
// The draft of wallet `gid`, or null: none, expired (then deleted), locked or unreadable.
function readDraft(gid) {
  sweepDrafts();
  const entry = draftBook()[gid], key = gkeys[gid];
  if (!entry || !key || !Z) return null;
  try {
    const d = JSON.parse(Z.secretOpen(key, draftAad(gid), entry.box));
    return draftLive(d, Date.now()) ? d : null;
  } catch { return null; }
}
// Saves the form as it is now. A request or "Propose again" fills the form: that is no draft of
// the person, so it saves nothing. The draft line follows at once when a save starts to fail.
export function keepDraft() {
  const gid = state.gid, key = gkeys[gid], was = ui.draftFailed;
  const hadDraft = !!draftBook()[gid];
  // The form of another wallet (a link changed the wallet) is no draft of this one.
  if (ui.after || ui.sendFor || ui.zecMakePublic || ui.draftGid !== gid || !key || !Z) return;
  ui.draftFailed = !saveDraft(gid, key);
  const saved = draftBook()[gid];
  const hasDraft = !!saved;
  const deadline = document.getElementById("send-draft-deadline");
  if (deadline && saved && !ui.draftFailed) deadline.textContent = draftDeadline(saved.at);
  if (ui.draftFailed !== was || hasDraft !== hadDraft) render();
}
// False when the form does not fit (a memo too long): the last draft then stays. A form with
// nothing typed deletes the draft.
function saveDraft(gid, key) {
  const form = { rows: ui.pay, note: ui.note, priority: ui.priority };
  const d = draftOf(form, Date.now());
  if (!d) {
    if (emptyForm(form)) dropDraft(gid);
    return emptyForm(form);
  }
  // A click with no change keeps the time of the draft: only typing gives it 24 hours more.
  if (lastDraft === draftText(gid, d) && draftBook()[gid]) return true;
  try {
    const book = draftBook();
    book[gid] = { at: d.at, box: Z.secretSeal(key, draftAad(gid), JSON.stringify(d)) };
    localStorage.setItem(DRAFTS, JSON.stringify(book));
    lastDraft = draftText(gid, d);
    return true;
  } catch { return false; }
}
// The draft that this tab saved or restored last, without its time.
let lastDraft = null;
const draftText = (gid, d) => gid + "\n" + JSON.stringify({ ...d, at: 0 });
// A new form: the draft of this wallet when one lives, never for "Propose again".
function freshForm() {
  const d = ui.after ? null : readDraft(state.gid);
  ui.pay = d ? d.rows.map((r) => ({ k: ++ui.payKey, ...r }))
    : [{ k: ++ui.payKey, to: "", amt: "", memo: "" }];
  if (d) Object.assign(ui, { note: d.note, priority: d.priority });
  if (d) lastDraft = draftText(state.gid, d);
  Object.assign(ui, { listError: "", draftFailed: false, draftGid: state.gid });
}
function draftDeadline(at) {
  const expiry = new Date(at + DRAFT_MS);
  return "Expires " + expiry.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    + " local time.";
}
function draftLine() {
  if (ui.after || ui.sendFor || ui.zecMakePublic) return null;
  if (ui.draftFailed) return el("p", { class: "small faint" }, "This draft could not be saved in "
    + "this browser. Keep this page open to retain what you typed.");
  const draft = readDraft(state.gid);
  if (!draft) return null;
  return el("p", { class: "small faint send-draft-status", role: "status" },
    el("span", { class: "send-draft-dot", "aria-hidden": "true" }),
    "Draft saved in this browser for 24 hours. ",
    el("span", { id: "send-draft-deadline" }, draftDeadline(draft.at)),
    el("button", { class: "btn ghost sm", type: "button",
      onclick: (ev) => discardDraft(ev.currentTarget.form) }, "Discard draft"));
}
// Discard empties the typed fields too: a redraw keeps typed values (saveFormState), so they
// would come back and the form would save them as a new draft. The focus goes to the first
// recipient field.
function discardDraft(form) {
  dropDraft(state.gid);
  for (const n of form.querySelectorAll("input[id]:not([type=checkbox]), textarea[id]")) {
    n.value = "";
  }
  Object.assign(ui, { pay: null, note: "", priority: false });
  freshForm();
  focusAfter("INPUT:s-to-" + ui.pay[0].k + ":0", true);
  render();
}
// Each close of Send and each change of wallet starts a new run: a build that ends after it
// opens no review.
let sendRun = 0;
let batchDiscard = null;
let recipientReturn = null;
function returningRow() {
  const target = recipientReturn;
  if (!target || lockedVault || ui.tab !== "recipients" || state.gid !== target.gid
    || !ui.sendPage || ui.sendPageGid !== target.gid || target.run !== sendRun) return -1;
  return ui.pay?.findIndex(row => row.k === target.key) ?? -1;
}
export function returnToRecipient() {
  const index = returningRow();
  if (index < 0) return null;
  const target = recipientReturn;
  return el("button", { type: "button", class: "btn sm", onclick: event => {
    if (!event.currentTarget.isConnected || target !== recipientReturn || returningRow() !== index) return;
    ui.tab = "send";
    focusAfter("INPUT:s-to-" + target.key + ":0", true, { scroll: true });
    render();
  } }, "Return to Send · Recipient " + (index + 1));
}
const currentZecBatch = (gid, run) => !lockedVault && ui.tab === "send" && ui.sendPage
  && state.gid === gid && ui.sendPageGid === gid && sendRun === run && (ui.sendAsset || "zec") === "zec";
const currentBatchDiscard = (pending) => currentZecBatch(pending.gid, pending.run)
  && pending.rows.length === ui.pay?.length && pending.rows.every((row, index) => row === ui.pay[index]);

export function scopePaymentActions() {
  if (!currentSetupReturn(setupReturn)) setupReturn = null;
  if (returningRow() < 0) recipientReturn = null;
  if (batchDiscard && !currentBatchDiscard(batchDiscard)) batchDiscard = null;
}
/** Drops the review and any build in flight: their Send closed, or their wallet closed. */
export function dropReview() {
  sendRun += 1;
  batchDiscard = null;
  // A move has no form behind it: its dialog closes with its wallet, not into an empty Send form.
  if (ui.sendMove) ui.send = false;
  Object.assign(ui, { sendReview: null, sendMove: null, sendError: "", sendNoticed: "" });
}
/** Closes Send and drops its review: a review never comes back after its dialog closed. */
export function endSend() {
  dropReview();
  Object.assign(ui, {
    send: false, sendPage: false, after: null, draftFailed: false, manualBatch: false,
    businessPayment: null, requestPayment: null, earnContext: null, requestReturn: null,
    zecMakePublic: null, zecMakePublicGid: null,
    sendZecSide: "private",
  });
}
/** Opens Send with `fields`: a new run, so no review of an earlier Send comes back. */
export function openSend(fields) {
  if (fields?.manualBatch && !proToolAllowed("batch.create")) return;
  dropReview();
  Object.assign(ui, {
    sendPage: false, after: null, manualBatch: false, businessPayment: null, requestPayment: null,
    earnContext: null, requestReturn: null,
    zecMakePublic: null, zecMakePublicGid: null, sendZecSide: "private", ...fields, send: true,
  });
}

/** Opens Send ZEC with the recipient locked to this wallet's own public P2SH address. */
export function openMakePublicZec(address) {
  openSend({
    pay: [{ k: ++ui.payKey, to: address, amt: "", memo: "", locked: true }],
    note: "Make public ZEC", priority: false, sendFor: null, after: null,
    zecMakePublic: address, zecMakePublicGid: state.gid, sendZecSide: "private",
  });
}

/** Overview and the sidebar share one composer; existing request and recovery dialogs stay scoped. */
export function openSendPage(asset) {
  if (!ui.sendPage || ui.sendPageGid !== state.gid) {
    openSend({ pay: null, note: "", priority: false, sendFor: null, after: null });
    Object.assign(ui, { sendPage: true, sendPageGid: state.gid, sendAsset: "zec", sendBatch: false });
  }
  if (checkingProposal()) ui.sendAsset = "zec";
  else if (asset === "sol" || asset === "usdc") ui.sendAsset = asset;
  ui.tab = "send";
  focusSendPage();
}

export function checkingProposal() {
  return ui.sendPageGid === state.gid
    && (ui.sendReview?.requesting || ui.sendReview?.outcomeUncertain);
}

export function focusSendPage() {
  if (checkingProposal())
    focusAfter(REQUEST_APPROVALS_KEY, true, { fallback: "panel-send", scroll: true });
  else focusAfter("panel-send", true);
}

function batchRemovalSummary(rows) {
  const amounts = rows.map(row => toZat(row.amt));
  const total = amounts.reduce((sum, value) => sum + value, 0);
  const value = amounts.includes(null) || !Number.isSafeInteger(total)
    ? "Total unavailable. Check the amounts before removing these rows."
    : fmtZec(total) + " before fees";
  return el("div", { class: "send-removal-summary" },
    el("strong", {}, counted(rows.length, "row") + " to remove · " + value),
    rows.map((row, index) => el("p", { class: "small muted" },
      "Recipient " + (index + 2) + " · ", el("bdi", {}, row.to || "No address"),
      " · " + (amounts[index] ? fmtZec(amounts[index]) : "Check amount"),
      row.memo ? " · Includes a memo" : "")));
}

function sendChoices() {
  const gid = state.gid, run = sendRun, asset = ui.sendAsset || "zec";
  const inBatch = () => ui.sendBatch || ui.pay?.length > 1;
  const batch = asset === "zec" && inBatch(), pending = batchDiscard;
  const publicSol = plainOn();
  const selectAsset = (next) => {
    if (next === (ui.sendAsset || "zec") || ui.sendingSol) return;
    dropReview(); keepDraft(); ui.sendAsset = next; render();
  };
  const carryBatchFocus = (ev, key) => {
    const button = ev.currentTarget;
    if (button === document.activeElement) focusAfter(key, true, { from: button.dataset.key, tab: "send" });
  };
  const selectBatch = (next) => (ev) => {
    if (!ev.currentTarget.isConnected || ui.menu || !currentZecBatch(gid, run) || next === inBatch()) return;
    if (next && !proToolAllowed("batch.create")) return;
    if (!next && ui.pay?.slice(1).some(r => r.to || r.amt || r.memo)) {
      batchDiscard = { gid, run, rows: [...ui.pay] };
      carryBatchFocus(ev, "send-batch-keep"); render(); return;
    }
    batchDiscard = null; ui.sendBatch = next;
    if (!next && ui.pay?.length > 1) ui.pay = ui.pay.slice(0, 1);
    keepDraft(); render();
  };
  const decideBatch = (keep) => (ev) => {
    if (!ev.currentTarget.isConnected || ui.menu || batchDiscard !== pending || !currentBatchDiscard(pending)) return;
    batchDiscard = null;
    if (!keep) { ui.pay = ui.pay.slice(0, 1); ui.sendBatch = false; keepDraft(); }
    carryBatchFocus(ev, keep ? "send-batch-yes" : "send-batch-no"); render();
  };
  const choice = (text, selected, onclick, attrs = {}) => el("button", {
    class: "btn send-choice" + (selected ? " primary selected" : ""), type: "button",
    "aria-pressed": String(selected), onclick, ...attrs,
  }, text);
  const isSolana = asset === "sol" || asset === "usdc";
  const publicZecReady = asset === "zec" && !ui.zecMakePublic && !globalThis.zigsPrivateSession
    && !!groupTaddress().address;
  const zecSide = publicZecReady && ui.sendZecSide === "public" ? "public" : "private";
  const selectZecSide = (side) => {
    if (side === zecSide) return;
    dropReview();
    ui.sendZecSide = side;
    if (side === "public") {
      const t = groupTaddress();
      if (t.address) void readTaddressBalance(t.address);
    }
    render();
  };
  return el("div", { class: "send-choices" },
    el("fieldset", { class: "send-choice-field" }, el("legend", {}, "Asset"),
      el("div", { class: "send-choice-buttons" },
        choice([icon("zec"), "ZEC"], asset === "zec", () => selectAsset("zec"), { disabled: !!ui.sendingSol }),
        choice([icon("sol"), publicSol ? "SOL or USDC" : "SOL"], asset === "sol", () => selectAsset("sol"),
          { disabled: !!ui.sendingSol }),
        publicSol ? null : choice([icon("usdc"), "USDC"], asset === "usdc", () => selectAsset("usdc"),
          { disabled: !!ui.sendingSol })),
      ui.sendingSol ? el("p", { class: "small muted", role: "status" },
        "A Solana payment is in progress. Wait for its result before changing assets.") : null),
    publicZecReady ? el("fieldset", { class: "send-choice-field" },
      el("legend", {}, "Pay from"),
      el("div", { class: "send-choice-buttons" },
        choice("Private", zecSide === "private", () => selectZecSide("private"),
          { "data-key": "send-zec-side-private" }),
        choice("Public", zecSide === "public", () => selectZecSide("public"),
          { "data-key": "send-zec-side-public" }))) : null,
    publicSol && asset === "sol" || zecSide === "public" ? null : el("fieldset", { class: "send-choice-field" },
      el("legend", {}, "Recipients"),
      el("div", { class: "send-choice-buttons" },
        choice("One", !batch, selectBatch(false), { "data-key": "send-batch-no" }),
        choice("Multiple", batch, selectBatch(true), {
          disabled: isSolana || !batch && !proToolAllowed("batch.create"), "data-key": "send-batch-yes",
          "aria-describedby": isSolana || !proToolAllowed("batch.create") ? "sol-batch-limit" : null })),
      isSolana ? el("p", { class: "small muted", id: "sol-batch-limit" },
        "SOL and USDC support one recipient per payment.")
        : proToolAllowed("batch.create") ? null : el("p", { class: "small muted", id: "sol-batch-limit" },
          "Paying several recipients at once is part of Pro.")),
    pending && currentBatchDiscard(pending) ? el("div", { class: "send-discard-batch", role: "alert" },
      el("p", {}, "Keep only the first recipient? The other payments will be removed."),
      batchRemovalSummary(pending.rows.slice(1)),
      el("div", { class: "row-actions" },
        choice("Keep batch", false, decideBatch(true), { "data-key": "send-batch-keep" }),
        choice("Use one recipient", false, decideBatch(false), { "data-key": "send-batch-discard" }))) : null);
}

export function sendWorkspace() {
  if (!state.gid || !state.wallet) return el("section", { class: "page", id: "panel-send", "data-key": "panel-send", tabindex: "-1" },
    el("h2", {}, "Send"), el("p", { class: "muted" }, "Open a wallet to choose an asset and prepare a payment."));
  if (ui.send && !ui.sendPage) return el("p", { class: "muted" }, "Review your open payment.");
  if (!ui.sendPage || ui.sendPageGid !== state.gid) openSendPage();
  if (ui.sendAsset === "zec" && !ui.pay) freshForm();
  const isSolana = ui.sendAsset === "sol" || ui.sendAsset === "usdc";
  const t = !isSolana && !ui.zecMakePublic && !globalThis.zigsPrivateSession ? groupTaddress() : null;
  const publicZec = !isSolana && ui.sendZecSide === "public" && !!t?.address && !ui.sendReview;
  return el("div", { class: "send-workspace" },
    !isSolana && !publicZec && !ui.zecMakePublic ? sendPracticeOffer() : null,
    isSolana ? [ui.sendReview ? null : sendChoices(), solSendComposer(ui.sendAsset)]
      : publicZec ? [sendChoices(), publicZecComposer(t.keys, taddressBalance(),
        () => readTaddressBalance(t.address))]
        : sendDialog({ inline: true }));
}

const PRACTICE_PAYMENT = "send-zec-practice";

export function sendPracticeOffer() {
  const gid = state.gid;
  const eligible = () => gid && state.gid === gid && state.wallet && !lockedVault && ui.tab === "send"
    && !(ui.sendPageGid === gid && (ui.sendAsset === "sol" || ui.sendAsset === "usdc")) && (!ui.send || ui.sendPage) && !state.sid
    && !ui.sendReview && !ui.sendMove && !ui.sendFor && !ui.after && !ui.requestPayment && !ui.businessPayment;
  if (!eligible() || contextLessonDismissed(PRACTICE_PAYMENT)) return null;
  return contextualLesson("practice-payment", {
    placement: PRACTICE_PAYMENT, scope: gid, label: "Try a practice payment",
    create: () => createPracticePayment(el, icon, { onFinish: () => {
      if (!eligible()) return;
      dismissContextLesson(PRACTICE_PAYMENT);
      focusAfter("send-compose-heading", true, { scroll: true });
      render();
    } }),
  });
}
/**
 * Builds the transaction of the form and opens its review, unless Send closed or opened again
 * since `run` (read when the person clicked, before the names were looked up). `own`: the form
 * is the person's own, so a proposal deletes its draft; a request filled it otherwise.
 */
export async function openReview(payees, note, run = sendRun) {
  const own = !ui.sendFor, retry = !!ui.after;
  const prep = await prepareSpend(payees, ui.priority, ui.after);
  if (run === sendRun) {
    ui.sendReview = { prep, note, own, retry,
    earnContext: ui.earnContext,
    planRevision: JSON.stringify(effectiveWalletPlan(state.g)),
    requestContext: ui.requestPayment ? { ...ui.requestPayment } : null,
    businessContext: ui.businessPayment ? { ...ui.businessPayment } : null };
    if (ui.sendPage && ui.tab === "send") focusAfter("review-title", true, { scroll: true });
  }
}
// Closing a visible dialog cannot retract a request. Keep its progress accessible
// from this wallet's Send page. Forced exits and wallet changes still drop reviews.
export function dismissSendDialog() {
  const review = ui.sendReview;
  if (!lockedVault && review?.prep?.gid === state.gid
    && (review?.requesting || review?.outcomeUncertain)) {
    Object.assign(ui, { sendPage: true, sendPageGid: state.gid, sendAsset: "zec" });
    return;
  }
  const resume = !lockedVault && ui.sendFor === state.gid && ui.requestReturn;
  endSend();
  if (resume) resume();
}
const closeSend = () => { dismissSendDialog(); render(); };
const closeX = () => el("button", {
  class: "icon-btn", type: "button", "aria-label": "Close", onclick: closeSend,
}, icon("close"));
sweepDrafts();

// The error of Send, its review or the move shows in the dialog, where the person reads it.
// role alert reads the text when the node comes in, and a redraw builds the node again: only the
// first build of an error has the role, and a new dialog takes the focus by its first-focus mark.
const sendNotice = () => {
  if (!ui.sendError) return null;
  const fresh = ui.sendNoticed !== ui.sendError;
  ui.sendNoticed = ui.sendError;
  const error = ui.sendError;
  const split = /^Not enough funds: ([0-9.,]+ ZEC)( available, .+)$/.exec(error);
  const review = ui.sendReview && !ui.sendReview.outcomeUncertain;
  return el("div", { class: "callout bad", id: "send-error-notice" },
    el("p", { role: fresh ? "alert" : null, id: "send-error",
      "aria-describedby": review ? "send-error-help" : null,
      tabindex: "-1", "data-key": "send-error", "data-first-focus": fresh },
    split ? ["Not enough funds: ", el("span", { "data-balance": "" }, split[1]), split[2]] : error),
    review ? el("p", { id: "send-error-help" }, "Check the payment details and your access to this wallet. "
      + "You can go back to edit the draft.") : null);
};

// An old failure goes, and the node goes at once: no redraw per key.
function clearNotice() {
  if (!ui.sendError) return;
  Object.assign(ui, { sendError: "", sendNoticed: "" });
  (document.getElementById("send-error-notice") || document.getElementById("send-error"))?.remove();
}

// An edit of the person makes the notice obsolete. The redraw sends events of its own, and they
// are not trusted: they change nothing.
function typed(ev) {
  if (ev.isTrusted) {
    clearNotice();
    if (batchDiscard) { batchDiscard = null; render(); }
  }
  keepDraft();
}

const dialogKind = () => (ui.sendMove ? "move" : ui.sendReview ? "review" : "form");
const focusKey = () => document.activeElement?.dataset?.key ?? "";

// The engine says "not enough funds: N zat spendable, M zat needed". The dialog says it as the
// check of the form does, in ZEC. The limit of notes in one payment also says its amount in ZEC.
const fundsText = (have, need) => "Not enough funds: " + fmtZec(have) + " available, "
  + fmtZec(need) + " needed (amounts + fee).";
const ENGINE_FUNDS = /not enough funds: (\d+) zat spendable, (\d+) zat needed/;
const ENGINE_CAP = /(can send at most )(\d+) zat/;
function dialogText(e) {
  const text = e?.message || String(e), m = ENGINE_FUNDS.exec(text);
  if (m) return fundsText(Number(m[1]), Number(m[2]));
  return text.replace(ENGINE_CAP, (_, head, zat) => head + fmtZec(Number(zat)));
}

// The error of an action goes into the dialog. It goes to the banner when the dialog closed, or
// closed and opened again, since the action began (`at` is the run of its start).
function failed(e, at) {
  if (!ui.send || at !== sendRun) throw e;
  ui.sendError = dialogText(e);
}

// act clears a bad banner after a success, and a handled failure is no success: the banner of
// another cause (a lost connection, a key share that was not saved) comes back.
function keepBanner(shown) {
  if (shown?.kind === "bad" && banner === null) showBanner("bad", shown.text);
}

// The run in which an action is in flight: a second click or Enter in that run does nothing.
let actingRun = null;

// An action of the Send dialogs. A failure shows in the notice and the form keeps its values. A
// stale review goes back to the form: that is a new dialog, and it focuses the notice itself. The
// focus goes to the notice only where the action began: a person who types elsewhere keeps it.
function inDialog(fn, requestedFocusKey = "review-title") {
  const run = act(async (ev) => {
    const at = sendRun;
    clearNotice();
    try { await fn(ev); clearNotice(); } catch (e) { failed(e, at); }
  }, { requestedFocusKey });
  return async (ev) => {
    if (actingRun === sendRun) { ev.preventDefault(); return; }
    const mine = sendRun, kind = dialogKind(), shown = banner, started = focusKey();
    actingRun = mine;
    try { await run(ev); } finally { if (actingRun === mine) actingRun = null; }
    if (ui.sendReview?.outcomeUncertain) {
      keepBanner(shown);
      if (mine === sendRun && started === REQUEST_APPROVALS_KEY) {
        const stayed = focusKey() === started;
        if (stayed || document.activeElement === document.body) {
          focusAfter(started, stayed, { from: stayed ? started : undefined, tab: ui.tab,
            scroll: true, revealField: true });
        }
      }
      return;
    }
    if (!ui.sendError) return;
    keepBanner(shown);
    if (dialogKind() === kind) focusAfter("send-error", focusKey() === started);
  };
}

// A retry builds with the expired payment’s notes, then follows the same review as a new send.
async function submitSend(rows, spendable, why, ev) {
  if (why) throw new UserFacingError(why);
  const run = sendRun, names = await resolveNames(rows);
  if (run !== sendRun) return;
  const payees = readPayees(rows, names);
  if (ui.zecMakePublic) {
    if (ui.zecMakePublicGid !== state.gid || groupTaddress().address !== ui.zecMakePublic) {
      throw new UserFacingError("Active wallet changed. Reopen Make public ZEC for this wallet.");
    }
    if (payees.length !== 1 || payees[0].to !== ui.zecMakePublic) {
      throw new UserFacingError("Make public ZEC can only send to this wallet’s public ZEC address.");
    }
  }
  const open = payees.filter((p) => transparentOnNetwork(p.to)).length;
  const need = payees.reduce((n, p) => n + p.amount, 0)
    + feeEstimate(payees.length, ui.priority, open);
  if (need > spendable) throw new UserFacingError(fundsText(spendable, need));
  const note = String(new FormData(ev.target).get("note") || "").trim();
  return openReview(payees, note, run);
}

function sendStageHeading(id, title, review = false) {
  return el("header", { class: "send-stage-heading", "data-focus-scroll-anchor": "",
    "data-motion-watch": "send-review:zec",
    "data-motion-value": review ? "on" : "off" },
    review ? el("div", { class: "payment-review-scope send-stage-source", role: "group",
      "aria-label": "Payment wallet and network" },
    el("span", { class: "wallet-context-label" }, walletAvatarFor(state.g),
      el("span", {}, groupName(state.gid))),
    el("span", { class: "badge plain" }, "Zcash " + curNet().label)) : null,
    el("h3", { id, "data-key": id, tabindex: "-1" }, title),
    el("span", { class: "send-stage-rule", "aria-hidden": "true",
      "data-stage": review ? "review" : "compose", "data-motion-mark": "" }));
}

const approvalRule = () => state.g.t + " of " + state.g.n;
const decodedFeeLabel = (ins) => ins.fee > ins.standard_fee ? "Network fee (priority)" : "Network fee";

function sendLedger(total, feeLabel, fee, available = null, balance = null) {
  const estimate = available !== null;
  const line = (label, value) => el("div", {}, el("dt", {}, label), el("dd", {}, value));
  return el("section", { class: "send-ledger",
    "aria-label": estimate ? "Estimated payment summary" : "Exact payment summary" },
    el("div", { class: "send-ledger-title" },
      el("span", {}, estimate ? "Leaves the wallet (estimate)" : "Leaves the wallet")),
    el("p", { class: "send-ledger-value" }, total),
    el("dl", {},
      line(feeLabel, fee), line("Approvals needed", approvalRule()),
      estimate ? el("div", { "data-send-balance-status": "", "data-key": balance?.key, tabindex: "-1" },
        el("dt", {}, balance?.lastKnown ? "Last known available" : "Available"), el("dd", {}, available)) : null));
}

export function sendDialog({ inline = false } = {}) {
  if (ui.zecMakePublic && ui.zecMakePublicGid !== state.gid) endSend();
  if (ui.sendMove) return moveDialog();
  if (ui.sendReview) return reviewDialog(inline);
  const c = curChain(), bal = c && c.bal, spendable = bal ? bal.spendable : 0, net = curNet();
  if (!ui.pay) freshForm();
  const rows = ui.pay;
  const fee = el("span", {}), total = el("span", { id: "s-total" });
  const sumUp = () => {
    const open = rows.filter((r) => transparentOnNetwork(r.to)).length;
    const f = feeEstimate(rows.length, ui.priority, open);
    const entered = rows.reduce((n, r) => n + (toZat(r.amt) || 0), 0);
    fee.replaceChildren(money(f));
    total.replaceChildren(entered > 0 ? money(entered + f) : el("span", { class: "muted" }, "—"));
  };
  const why = sendBlocker();
  const balanceScope = state.gid + (inline ? ":inline" : ":dialog");
  const balanceKey = "send-balance-status:" + balanceScope;
  const lastKnown = isLastKnownZcashBalance(c);
  const available = bal ? money(spendable) : el("span", { class: "muted" },
    c?.syncing && !c.error ? "Checking balance…" : "Unavailable");
  const retry = Z && (why === FIRST_ZCASH_SYNC_FAILED || lastKnown) && !c.syncing ? el("button", {
    class: "btn ghost", type: "button", "data-key": "send-retry-sync:" + balanceScope,
    "aria-describedby": why ? "why-send" : rows.length === 1 ? "max-balance-note" : null,
    onclick: (ev) => {
      const button = ev.currentTarget;
      if (!button.isConnected || !Z || lockedVault || curChain() !== c || c.syncing
        || (!isLastKnownZcashBalance(c) && sendBlocker() !== FIRST_ZCASH_SYNC_FAILED)) return;
      if (button === document.activeElement) focusAfter(balanceKey, true, {
        from: button.dataset.key, tab: ui.tab, scroll: inline, revealField: !inline,
      });
      void runSync(c);
    },
  }, lastKnown ? "Refresh balance" : "Retry sync") : null;
  const editor = [
    el("div", { class: "field" },
      rows.length > 1 ? el("span", {}, rows.length + " recipients, one transaction") : null,
      rows.map((r, i) => payRow(r, i, rows, sumUp, inline))),
    inline && (ui.sendBatch || rows.length > 1) ? el("div", { class: "row-actions send-batch-actions" },
      el("button", { class: "btn sm", type: "button", disabled: rows.length >= MAX_PAYEES,
        onclick: () => { rows.push({ k: ++ui.payKey, to: "", amt: "", memo: "" }); clearNotice(); keepDraft(); render(); } },
      icon("plus"), "Add recipient"), pasteList(net)) : null,
    el("details", { class: "workflow-details send-options", open: !!ui.note || !!ui.priority
      || inline && rows.some(r => !!r.memo) || !inline && (ui.manualBatch || rows.length > 1),
      "data-disclosure-key": "send-options:" + state.gid },
      el("summary", {}, inline ? "Memo, wallet note and fee options" : "More options"),
      inline ? rows.map((r, i) => memoBox(r, rows.length > 1 ? " " + (i + 1) : "")) : null,
      el("div", { class: "row-actions" },
        inline || ui.zecMakePublic ? null : el("button", {
          class: "btn sm", type: "button", disabled: rows.length >= MAX_PAYEES,
          onclick: () => {
            rows.push({ k: ++ui.payKey, to: "", amt: "", memo: "" });
            clearNotice();
            render();
          },
        }, "Add recipient"),
        inline || ui.zecMakePublic ? null : pasteList(net)),
    el("label", { class: "field" }, el("span", {}, "Wallet note (optional)"),
      el("input", {
        class: "input", id: "s-note", name: "note", type: "text", maxlength: "80",
        placeholder: "Add a note for your wallet",
        autocomplete: "off", value: ui.note, oninput: (ev) => { ui.note = ev.target.value; },
      }),
      el("span", { class: "hint" }, "Encrypted and separate from the recipient memo. "
        + "This wallet’s devices and anyone with its invite link can read it.")),
    el("p", { class: "small faint" }, "A memo goes on chain with the payment. Its recipient, "
      + "the devices of this wallet, and anyone else who has the invite link can read it. A "
      + "device that Change devices leaves out later can still read it."),
    priorityBox(rows, sumUp))
  ];
  const f = dialogForm({ class: (inline ? "send-inline" : "dialog") + " payment-flow payment-composer payment-surface", "data-payment-view": "send",
    role: inline ? null : "dialog", "aria-modal": inline ? null : "true",
    "aria-labelledby": inline ? null : "send-title", oninput: typed, onchange: typed, onclick: keepDraft,
    onsubmit: inDialog((ev) => submitSend(rows, spendable, why, ev)) },
    inline ? null
      : el("div", { class: "card-head" },
        dialogTitle("send-title", ui.zecMakePublic ? "Make public ZEC" : "Send ZEC"), closeX()),
    inline ? null : paymentJourney(el, "send"),
    sendNotice(),
    inline ? null : el("p", { class: "small muted" }, ui.requestReturn
      ? "Pay from " + groupName(state.gid) + " · " + net.label + ". Cancel to return to the request."
      : "Enter a recipient and amount. Review the payment before requesting approvals."),
    inline ? el("div", { class: "send-composer-grid" },
      el("div", { class: "send-entry-card" },
        why ? el("p", { class: "callout send-blocker-notice", id: "why-send", role: "status" }, why) : null,
        sendChoices(), editor),
      el("div", { class: "send-composer-summary" },
        sendLedger(total, "Network fee (estimate)", fee, available, { key: balanceKey, lastKnown }),
        sendFoot(why, true, retry)))
      : [...editor,
        el("div", { class: "summary" },
          el("div", { "data-send-balance-status": "", "data-key": balanceKey, tabindex: "-1" },
            el("span", { class: "muted" }, lastKnown ? "Last known available" : "Available"), available),
          el("div", {}, el("span", { class: "muted" }, "Network fee (estimate)"), fee),
          el("div", { class: "total" }, el("span", {}, "Total leaving the wallet (estimate)"), total),
          el("div", {}, el("span", { class: "muted" }, "Approvals needed"), el("span", {}, approvalRule()))),
        el("p", { class: "small faint" }, EXPIRY_NOTE), ...sendFoot(why, false, retry)]);
  sumUp();
  return f;
}

// The foot of the Send form: the notes of "Propose again", the draft, the buttons, why Send is off.
function sendFoot(why, inline, retry) {
  return [...afterNotes(), draftLine(),
    el("div", { class: "dialog-actions" },
      inline ? null : el("button", { class: "btn", type: "button", onclick: closeSend }, "Cancel"),
      retry,
      el("button", {
        class: "btn primary", type: "submit", disabled: !Z || !!why,
        "data-button-featured": inline, "aria-describedby": why ? "why-send" : null,
      }, "Review payment"),
      !inline && why ? el("span", { class: "off-why", id: "why-send" }, why) : null)];
}

// ── The review: what the engine decoded from the transaction that this browser built. The
// proposal is that transaction, as it is: the form is not read again. ──
const REVIEW_OK = "This browser decoded the transaction that it built: it pays exactly these "
  + "recipients, amounts and memos.";
const REVIEW_BAD = "The transaction that this browser built does not match the form. Go back and "
  + "check the payment.";
const REQUEST_APPROVALS_KEY = "zec-request-approvals";

// The engine decoded the transaction of `prep`, and it pays exactly its payees: null when not.
function reviewedOutputs(prep) {
  const ins = inspectOf({ pczt: prep.t.pczt });
  const check = recipientCheck({ payees: prep.payees, amount: prep.t.amount }, ins);
  return check.match === true ? { ins, rows: check.rows } : null;
}

function reviewOutcome(review) {
  const current = () => !lockedVault && !ui.menu && ui.send && (!ui.sendPage || ui.tab === "send")
    && ui.sendReview === review && state.gid === review.prep.gid;
  const open = tab => () => {
    if (!current()) return;
    // Keep the review available from Send after closing a modal to visit wallet history.
    Object.assign(ui, { tab, sendPage: true, sendPageGid: state.gid, sendAsset: "zec" });
    if (tab === "activity" && ui.chainFilter === "sol") ui.chainFilter = "zec";
    focusAfter("panel-" + tab, true); render();
  };
  const button = (label, onclick, className = "btn") =>
    el("button", { class: className, type: "button", onclick }, label);
  return el("section", { class: "callout warn", "aria-labelledby": "zec-outcome-title" },
    el("h4", { id: "zec-outcome-title", tabindex: "-1", "data-key": REQUEST_APPROVALS_KEY,
      "aria-describedby": "zec-outcome-message" }, "Proposal outcome unknown"),
    el("p", { id: "zec-outcome-message" }, PROPOSAL_UNCERTAIN),
    el("div", { class: "row-actions" },
      button("Open Approvals", open("approvals"), "btn primary"), button("Open Activity", open("activity")),
      button("Return to draft", () => {
        if (!current()) return;
        ui.sendReview = null; clearNotice(); focusAfter("panel-send", true); render();
      }, "btn ghost")));
}

const sendLessonReviews = new WeakMap();
let sendLessonSequence = 0;
function zcashReviewLesson(review, inline, ok, swapDeposit, details) {
  const { prep } = review;
  if (!ok || !review.own || review.outcomeUncertain || review.businessContext || review.requestContext || swapDeposit
    || lockedVault || ui.proposing || ui.sendMove || !ui.send || !validNet(state.g?.network)
    || state.g.movedTo || state.g.networkMoved || !reviewFresh(prep.at, Date.now())
    || (inline ? !currentZecBatch(prep.gid, sendRun) : ui.sendPage)
    || (review.planRevision && review.planRevision !== JSON.stringify(effectiveWalletPlan(state.g)))) return null;
  const routes = prep.payees.map(({ to }) => transparentOnNetwork(to) ? "transparent" : onNetwork(to) ? "shielded" : null);
  if (!routes.length || routes.some(route => route === null)) return null;
  if (!sendLessonReviews.has(review)) sendLessonReviews.set(review, ++sendLessonSequence);
  return contextualLesson("privacy", {
    placement: "send-review-zec",
    scope: [sendLessonReviews.get(review), netName(state.g), ...routes].join(":"),
    label: "See what’s public", extra: () => el("div", {}, details()),
  });
}

// Keep the pending state on this review only, including the time before the
// controller starts its write. A wallet change still discards the entire review.
async function requestFromReview(review) {
  if (review.requesting || review !== ui.sendReview) return;
  review.requesting = true;
  focusAfter(REQUEST_APPROVALS_KEY, true, { scroll: true, revealField: true });
  render();
  try { await proposeReviewed(review); }
  finally { delete review.requesting; }
}

function reviewDialog(inline = false) {
  const review = ui.sendReview, { prep, note, outcomeUncertain } = review, t = prep.t;
  if (prep.gid !== state.gid) { ui.sendReview = null; return sendDialog({ inline }); }
  const outputs = reviewedOutputs(prep), ins = outputs?.ins, ok = !!ins;
  const privacy = recipientPrivacy(outputs?.rows ?? []);
  const publicPayee = outputs?.rows.some(row => row.decodedPool === "Transparent")
    || (privacy === "unknown" && prep.payees.some(p => transparentOnNetwork(p.to)));
  const swapDeposit = publicPayee && prep.payees.length === 1 && swapDeadline(note) !== null;
  const extraTerms = inline && ok
    ? note && el("dl", { class: "kv" }, el("dt", {}, "Wallet note"), el("dd", {}, note))
    : reviewFacts(ins, note);
  const visibilityRoute = { public: "zec-transparent", shielded: "zec-shielded", mixed: "zec-mixed" }[privacy];
  const visibility = () => visibilityRoute ? routeVisibilityPanel(visibilityRoute) : null;
  const routeNotice = () => privacy === "shielded"
    ? privacyNotice(el, "shielded", "Shielded · Zcash " + curNet().label, ZEC_EXPOSURE) : null;
  const privacyDetails = () => [securityExplanation("payment-review"), el("p", { class: "small muted" }, privacy !== "shielded"
    ? "Wallet devices and anyone with the private invite link can read the payment and wallet note." : REVIEW_NOW)];
  const lesson = zcashReviewLesson(review, inline, ok, swapDeposit, () => [
    inline ? visibility() : null, routeNotice(), ...privacyDetails(),
  ]);
  return el("section", { class: (inline ? "send-inline" : "dialog") + " payment-flow payment-review payment-surface", "data-payment-view": "review",
    role: inline ? null : "dialog", "aria-modal": inline ? null : "true",
    "aria-labelledby": "review-title" },
  inline ? sendStageHeading("review-title", "Check the payment", true)
    : el("div", { class: "card-head" }, dialogTitle("review-title", "Review the payment"), closeX()),
  inline ? null : paymentJourney(el, "review"),
  localDevicesWarning(),
  sendNotice(),
  review.retry ? el("p", { class: "callout" },
    "This replaces an expired payment. Only one of the two payments can go through.") : null,
  outcomeUncertain ? reviewOutcome(review) : null,
  !ok ? privacyNotice(el, "unknown", "Privacy not verified",
    "Privacy cannot be verified because the transaction check did not pass.")
    : privacy === "unknown" ? privacyNotice(el, "unknown", "Privacy not verified",
      "This device could not identify every recipient’s privacy. Check each address before continuing.") : null,
  ok && publicPayee ? el("p", { class: "callout warn", role: "note" },
      "Public recipient: its address and amount are visible on chain. Transparent recipients cannot receive memos.") : null,
  ok ? inline ? null : el("p", { class: "callout ok" }, REVIEW_OK)
    : el("p", { class: "callout bad", role: "alert" }, REVIEW_BAD),
  el("div", { class: "payment-review-document" + (inline ? " send-review-grid" : "") },
  inline && ok ? sendLedger(money(t.amount + ins.fee, "lg"), decodedFeeLabel(ins), money(ins.fee)) : null,
  el("section", { class: "payment-review-terms", "aria-label": ok ? "Exact payment terms" : "Proposed payment terms" },
    ok && !inline ? el("div", { class: "review-hero" }, el("span", { class: "label" }, "Leaves the wallet"),
      money(t.amount + ins.fee, "lg"), el("span", { class: "small muted" },
        "Includes recipient amounts and the network fee")) : null,
    prep.payees.map((p, i) => reviewRow(p, i, prep.payees.length, inline, outputs?.rows[i]?.decodedPool)),
    extraTerms),
  el("section", { class: "payment-review-effects", "aria-label": "Payment effects and next steps" },
  ok ? paymentImpactView(el, { amount: t.amount, fee: ins.fee, balance: curChain()?.bal?.spendable,
    observedAt: isLastKnownZcashBalance(curChain()) ? null : curChain()?.balAt,
    decimals: 8, symbol: "ZEC", swapDeposit, summarizeBalance: inline }) : null,
  inline ? null : visibility(),
  !lesson ? el("details", { class: "workflow-details" }, el("summary", {}, "Payment privacy details"),
    inline ? visibility() : null, routeNotice(), privacyDetails()) : null,
  lesson,
  el("p", { class: "small faint" }, EXPIRY_NOTE),
  ok && !outcomeUncertain ? el("section", { class: "payment-next-step", "aria-labelledby": "payment-next-title" },
    el("h4", { id: "payment-next-title" }, "Next step"),
    el("p", { id: "proposal-help" }, "Request approvals to share this proposal with the wallet’s devices. "
      + "Follow the proposal in Approvals. Requesting approvals does not sign or send the payment.")) : null)),
  !outcomeUncertain ? el("div", { class: "dialog-actions review-confirm-bar" },
    ok ? el("div", { class: "review-confirm-recap" },
      el("span", { class: "small muted" }, "Total including network fee"),
      el("strong", { class: "review-confirm-amount" }, money(t.amount + ins.fee, "md")),
      el("span", { class: "small muted review-confirm-destination" }, prep.payees.length === 1
        ? "Recipient · " + short(prep.payees[0].to) : prep.payees.length + " recipients")) : null,
    review.requesting ? el("p", { class: "small", role: "status", id: "proposal-progress",
      tabindex: "-1", "data-key": REQUEST_APPROVALS_KEY },
      "Requesting approvals… Leaving this page does not cancel the request. Check Approvals before trying again.") : null,
    el("div", { class: "row-actions" },
      el("button", { class: "btn", type: "button", disabled: !!review.requesting,
        onclick: () => {
          if (review.requesting || ui.sendReview !== review) return;
          ui.sendReview = null;
          clearNotice();
          if (inline) focusAfter("send-compose-heading", true, { scroll: true });
          render();
        } }, "Back to edit"),
      ok ? el("button", { class: "btn primary", type: "button", disabled: !!ui.proposing || !!review.requesting,
        "data-key": review.requesting ? null : REQUEST_APPROVALS_KEY,
        "aria-describedby": "proposal-help",
        onclick: inDialog(() => requestFromReview(review), "approval-handoff") },
      review.requesting ? "Requesting approvals…" : "Request approvals") : null)) : null);
}

const moveAmount = () => curChain()?.bal?.max_send ?? 0;
function moveRemainder(bal) {
  if (!bal || !(bal.spendable > bal.max_send + bal.max_fee)) return "";
  const rest = bal.spendable - bal.max_send - bal.max_fee;
  return " After this move and its " + fmtZec(bal.max_fee) + " network fee, " + fmtZec(rest)
    + " stays in this wallet. You can move the rest when it covers the fee for another payment.";
}

// The move: max_send goes to the wallet that replaces this one. The dialog shows who
// can read the payment, as the review does, and proposes it with the button. The button proposes
// what the dialog shows: when the amount or the wallet changed, it says so and the dialog draws
// again.
function moveDialog() {
  const { gid, after } = ui.sendMove, to = state.g.movedTo, why = sendBlocker();
  if (gid !== state.gid || !to) { ui.sendMove = null; return sendDialog(); }
  const shown = { to, amount: moveAmount() };
  return el("section", { class: "dialog", role: "dialog", "aria-modal": "true",
    "aria-labelledby": "move-title" },
  el("div", { class: "card-head" }, dialogTitle("move-title", "Move the Zcash funds"), closeX()),
  sendNotice(),
  el("div", { class: "review-hero" }, el("span", { class: "label" }, "Moves"),
    money(shown.amount, "lg"), el("span", { class: "small muted" },
      "to " + groupName(to) + ", the wallet that replaces this one")),
  el("p", { class: "small muted" }, "This requests " + counted(state.g.t, "approval")
    + "; it does not move funds yet."
    + (after ? " This retry must reuse funds from the expired move. Check the fee in the replacement proposal before approving."
      : moveRemainder(curChain()?.bal))
    + (solOn() ? " " + SOL_STAYS : plainStays())),
  securityExplanation("payment-review"),
  ...privacyNotes(true),
  el("p", { class: "small faint" }, EXPIRY_NOTE),
  el("div", { class: "dialog-actions" },
    el("button", { class: "btn", type: "button", onclick: closeSend }, "Cancel"),
    el("button", { class: "btn primary", type: "button", disabled: !!why,
      "aria-describedby": why ? "why-move" : null,
      onclick: inDialog(async () => { await proposeMoveNow(after, shown); endSend(); }) },
    "Request move approvals"),
    why ? el("span", { class: "off-why", id: "why-move" }, why) : null));
}

// Who can read the payment now, and what a device that a later Change devices leaves out keeps
// (PRIVACY.md, On chain, Group server, Signers and invite links; PROTOCOL.md 3 and 8). The memo
// sentence is the one of the Send form.
const REVIEW_NOW = "The chain does not show the recipients, the amounts or the memos. The expiry "
  + "height is public and can show that Zigs made this payment. So can a priority fee. Every "
  + "device of this wallet can read the recipients, the amounts, the memos and the note, in the "
  + "shared history of the wallet. So can anyone who has its invite link. A memo goes on chain "
  + "with the payment, and its recipient can read it too.";
// A move has no memo and no priority fee, and its Change devices has begun: its notes say so.
const MOVE_NOW = "The chain does not show the recipient or the amount. The expiry height is "
  + "public and can show that Zigs made this payment. Every device of this wallet can read the "
  + "recipient, the amount and the note, in the shared history of the wallet. So can anyone who "
  + "has its invite link.";
const MOVE_LATER = "If this Change devices leaves out a device, that device keeps the viewing key "
  + "and the messages of this wallet. It can read this move payment: the address, the amount and "
  + "the note, and the id of the new wallet. With the id, the device can get the sealed documents "
  + "of the new wallet and each later write from the group server. The server also accepts "
  + "writes from it, so the device can stop the new wallet with false documents.";
const privacyNotes = (move = false) => (move ? [MOVE_NOW, MOVE_LATER]
  : [REVIEW_NOW, DEVICE_CHANGE_PRIVACY]).map((text) => el("p", { class: "small muted" }, text));

// The fee as the engine decoded it (none when the decode does not match), the approvals, the note.
function reviewFacts(ins, note) {
  const fee = ins ? [el("dt", {}, decodedFeeLabel(ins)), el("dd", {}, money(ins.fee))] : null;
  return el("dl", { class: "kv" }, fee, el("dt", {}, "Approvals needed"),
    el("dd", {}, approvalRule()),
    note ? [el("dt", {}, "Wallet note"), el("dd", {}, note)] : null);
}

function reviewRow(p, i, n, inline, pool) {
  const label = el("span", { class: "label" }, n > 1 ? "Recipient " + (i + 1) : "Recipient");
  const amount = money(p.amount);
  return el("section", { class: "review-row" },
    inline ? el("div", { class: "send-recipient-heading" }, label, amount) : label,
    p.name ? el("p", { class: "small" }, zecName(p.name) + " gives this address:") : null,
    el("div", { class: "addr-full" }, addrGroups(p.to)), inline ? null : amount,
    recipientVisibility(el, pool, true),
    memoRow("Memo", p.memo));
}

// Proposes the reviewed transaction after the guards of a new one: Send is not held, the decode
// still matches, and the review is fresh (a stale one is built again).
export async function proposeReviewed(r) {
  if (r.outcomeUncertain) return;
  const gid = state.gid, why = sendBlocker();
  if (why) throw new Error(why);
  const network = netName(state.g), required = state.g.t, devices = state.g.n;
  const decoded = reviewedOutputs(r.prep)?.ins;
  if (!decoded) throw new Error(REVIEW_BAD);
  if (r.planRevision && r.planRevision !== JSON.stringify(effectiveWalletPlan(state.g))) {
    ui.sendReview = null; throw new Error("The wallet plan changed. Review the current payment terms again.");
  }
  if (!reviewFresh(r.prep.at, Date.now())) {
    ui.sendReview = null;
    throw new Error("This review is out of date. Review the payment again.");
  }
  const originTab = ui.tab, currentReview = ui.sendReview === r;
  const businessProposalId = await authorizeBusinessNativePayment(r.businessContext, r.prep);
  let requestId = null;
  if (r.requestContext) {
    const { request, walletId } = r.requestContext, payee = r.prep.payees[0];
    if (walletId !== state.gid || r.prep.payees.length !== 1 || payee.to !== request.address
      || String(payee.amount) !== request.amountAtomic || payee.memo !== request.memo) throw new Error("The request details changed. Reopen the original request for a fresh review.");
    requestId = await requestProposalId(request, walletId);
  }
  let unacknowledged = false, id;
  try {
    id = await proposePrepared(r.prep, r.note, businessProposalId || requestId, () => { unacknowledged = true; });
  } catch (error) {
    if (!unacknowledged) throw error;
    if (state.gid === gid && ui.sendReview === r) r.outcomeUncertain = true;
    return;
  }
  if (r.earnContext && id && !linkEarnProposal(r.earnContext, r.prep, id, decoded.txid)) {
    showBanner("info", "Payment proposed. Check Activity for this transfer. The Earn note is unlinked.");
  }
  if (r.own !== false && !r.retry) dropDraft(gid);
  if (lockedVault || state.gid !== gid || netName(state.g) !== network || currentReview && ui.sendReview !== r) return;
  if (id && id === state.sid && !businessProposalId && !requestId && r.own !== false && swapDeadline(r.note) === null) {
    const recipient = r.prep.payees.length === 1 ? short(r.prep.payees[0].to, 9) : null;
    acknowledgedPayment = { gid, id, network, amount: r.prep.t.amount, recipient, required, devices };
  }
  const follow = currentReview && ui.tab === originTab && !ui.menu && !!id;
  Object.assign(ui, { send: false, sendPage: false, sendReview: null, after: null,
    pay: null, note: "", priority: false, earnContext: null });
  if (!follow) return;
  if (banner?.kind === "ok" && banner.text.startsWith("Payment proposed.")) hideBanner(banner);
  // The acknowledgement identifies the payment. These terms come from this browser’s review
  // until the wallet record arrives and can be decoded independently.
  ui.approvalHandoff = { gid, id, review: { total: r.prep.t.amount + decoded.fee,
    fee: decoded.fee, recipients: r.prep.payees.map(({ to, amount }) => ({ to, amount })) } };
  ui.tab = "approvals";
  focusAfter("approval-handoff", true, { fallback: "panel-approvals", scroll: true });
}

// The expiry window of the engine (wasm/src/expiry.rs), in words.
const EXPIRY_NOTE = "Payments usually expire in about 24 hours. Leave time for the devices to approve "
  + "and sign, and for the network to include the payment before it expires. Check the deadline in the payment details.";

// The priority fee: 10 times the standard fee, for a faster block when the network is busy. It
// is public on chain, so it marks the payment. Older builds of the apps refuse it.
function priorityBox(rows, sumUp) {
  return el("label", { class: "ack" },
    el("input", {
      type: "checkbox", id: "s-priority", checked: ui.priority,
      onchange: (ev) => { ui.priority = ev.target.checked; followMax(rows); sumUp(); },
    }),
    el("span", { class: "small" }, "Pay a priority fee: " + PRIORITY_FACTOR + " times the "
      + "standard fee, to request faster inclusion when the network is busy. The fee is public. Few wallets "
      + "pay a priority fee, so it can show that Zigs made this payment, as the expiry height "
      + "can."));
}
