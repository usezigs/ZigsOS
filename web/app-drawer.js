// The payment drawer.
import { deviceWords, finite, fmtInt } from "./util.js";
import { busy, log, showBanner, state, ui } from "./app-state.js";
import { about, counted, elapsed, fmtZec, J, short, when, zecText } from "./app-kit.js";
import { lockedVault, sec } from "./app-keystore.js";
import { allSeated, localSeats, seatIds, signersOf } from "./app-seats.js";
import { curChain, curNet, explorerText, inFlight, netName, runSync } from "./app-chain.js";
import { Z } from "./app-engine.js";
import { canWriteAs, mayAct } from "./app-filter.js";
import {
  act, addrGroups, closeBtn, copyBtn, el, groupName, guard, isPayee, leavesOf, memoRow,
  money, named, payTitle, proposer, unreadable,
} from "./app-dom.js";
import { seatCheck } from "./app-dkg.js";
import { closeSession, dbReady } from "./app-groups.js";
import { deviceRosterKnown } from "./app-setup.js";
import { guidedEnabled } from "./app-guided-setup.js";
import { mainnetSetup } from "./tor-setup-policy.js";
import {
  approvalKept, approvalStop, approve, broadcastTx, cancelPayment, ended, expired, expiryAt, expiryOf, finalizeTx,
  heldApprovals, holdEnd, inspectOf, isLastKnownZcashBalance, landed, releaseHold,
  approvalChanged, noApproval, priorityTimes, proofStalled, proposeAgain, recipientCheck, resendTx,
  sendRefusal, signingLost, signingSeen, signingStarted, tooLate, firstApprovers, refusedFinal,
  approvedTxid, markOf, sinceOf, stoppedHere, syncedHere, verdict,
} from "./app-payments.js";
import { discussion } from "./app-thread.js";
import { nameOf, zecName } from "./zns.js";
import { focusAfter, render } from "./app-loop.js";
import { RESEND_MS, stageHeadline, stageStatus, paymentNextStep } from "./payment-model.js";
import { statusPill } from "./app-status-pill.js";
import { outcomePanel } from "./outcome-seal.js";
import { privacyNotice, recipientPrivacy, recipientVisibility } from "./privacy-language.js";
import { icon } from "./app-icons.js";
import { localDevicesWarning } from "./app-local-devices.js";
import { solStays, walletShown } from "./app-wallet.js";
import { swapDeadline, swapReview } from "./app-swap-zec.js";
import { zecApprovalMotionValue } from "./app-motion.js";
import { ApprovalVisualization, milestoneMark } from "./approval-visualization.js";
import { walletAvatarFor } from "./app-wallet-identity.js";
import { paymentJourney } from "./payment-experience.js";
import { paymentImpactView } from "./payment-impact.js";
import { contextualLesson } from "./app-context-education.js";

// The expiry of an open payment, or why an expired one ends here. The engine counts from the
// last sync, so the time since that sync comes off. A height from saved state gives no time.
export function expiryLine(ss) {
  if (ss.error || landed(ss)) return null;
  const v = verdict(ss), e = expiryOf(ss);
  if (v && v.state === "expired") return expiredSigned(ss);
  return e ? heightLine(ss, v, e) : lostLine(ss, v);
}

// A browser that approved but no longer has the approved transaction: once nothing that it
// approved can land, it asks the signers to check.
const lostLine = (ss, v) => v && v.bound && expired(ss) ? checkLine(null, v) : null;

// The expiry from the height of the last sync, for a payment that the engine does not call
// expired.
function heightLine(ss, v, e) {
  const c = curChain(), at = "block " + fmtInt(expiryAt(ss));
  if (expired(ss) && signingSeen(ss)) return checkLine(at, v);
  if (expired(ss)) {
    return el("div", { class: "callout bad" }, "This payment expired at " + at + ". No device "
      + "can approve, sign or send it now. Propose it again.");
  }
  if (e.expired) {
    return el("div", { class: "callout" }, "This payment can no longer go to the network: it "
      + "expires at " + at + ". If a device sent it, a block can still hold it.");
  }
  if (ss.broadcastTxid) return null;
  const must = "Approvals, proof and submission must finish by then.";
  const left = c?.balAt ? e.seconds_left - Math.max(0, (Date.now() - c.balAt) / 1000) : 0;
  if (left <= 0 || c?.error || c?.syncing) {
    const timing = c?.syncing ? "Updating the time estimate." : "Refresh Zcash in Approvals for an updated time estimate.";
    return el("p", { class: "small muted" }, "Expires at " + at + ". " + timing + " " + must);
  }
  return el("p", { class: "small muted" }, "Expires at " + at + ", in about "
    + about(Math.max(0, left)) + ". " + must);
}

// The signing started, so only the engine can say that the payment expired, and it does not.
// `at` is null when this browser approved but no longer has the approved transaction.
function checkLine(at, v) {
  const why = v ? el("p", { class: "small" }, "Why: " + deviceWords(v.why) + ".") : null;
  const when = at ? "This payment expired at " + at : "The payment that this browser approved "
    + "can no longer go on chain";
  return el("div", { class: "callout bad" }, when + ", and no synced block holds the "
    + "transaction that this page shows. This page cannot prove that the devices signed that "
    + "transaction. Check the wallet's activity and an explorer before anyone proposes it again.",
  why);
}

// The engine says that the transaction that this browser approved expired and that none of its
// notes is spent (TICKETS.md ZEC-13). A new proposal spends the same notes. The list of sent
// transactions comes from the engine, so the signers can check each in an explorer.
function expiredSigned(ss) {
  const since = sinceOf(ss);
  return el("div", { class: "callout bad" }, "The payment this browser approved expired, "
    + "and its reserved funds are still available. A new proposal uses those same funds, so at "
    + "most one of the two payments can go through. Check the wallet’s recent activity in an "
    + "explorer before proposing it again.", since ? sentSince(since) : null);
}

function sentSince({ from, txids }) {
  const head = (txids.length === 1 ? "1 transaction" : txids.length + " transactions")
    + " of this wallet went on chain from block " + fmtInt(from) + ".";
  const link = (id) => el("a", { href: curNet().explorer + id, target: "_blank", rel: "noopener" },
    short(id, 10));
  const rest = txids.slice(8);
  const shown = rest.length ? " Showing the first 8 of " + txids.length + "." : "";
  const more = rest.length ? el("details", { class: "small" },
    el("summary", {}, "Show " + rest.length + " more transaction "
      + (rest.length === 1 ? "ID" : "IDs")),
    el("p", { class: "small" }, ...rest.flatMap((id, i) => [i ? " " : "", link(id)]))) : null;
  return [el("p", { class: "small" }, head + shown,
    ...txids.slice(0, 8).flatMap((id) => [" ", link(id)])), more,
    txids.length ? el("p", { class: "small" }, explorerText(curNet(), "Each id")) : null];
}

function extraPayeeWarning(l) {
  const amount = fmtZec(l.value);
  return el("div", { class: "callout bad" },
    el("p", {}, "The transaction also pays ", el("strong", {}, amount),
      " to an unlisted address. Do not approve it."),
    el("div", { class: "addr-full" }, l.who),
    copyBtn(l.who, { label: "Copy unlisted address", context: amount }));
}

function memoMismatchWarning(r) {
  return el("div", { class: "callout bad" },
    el("p", {}, "The memo in the transaction does not match what the proposer listed for this "
      + "address. Do not approve it."),
    el("div", { class: "addr-full" }, r.to));
}

export function checkWarnings(rc) {
  const out = rc.extra.map(extraPayeeWarning);
  // Paid with another memo (`got` is set): the address and the amount are right.
  const memoOnly = rc.rows.filter((r) => !r.ok && r.got !== undefined);
  out.push(...memoOnly.map(memoMismatchWarning));
  if (!rc.rows.length) {
    out.push(el("div", { class: "callout bad" },
      "The proposal lists no recipients. Do not approve it."));
  } else if (!rc.match && !rc.extra.length && !memoOnly.length) {
    out.push(el("div", { class: "callout bad" },
      "The transaction does not pay what the proposer listed. Do not approve it."));
  }
  return out;
}

// The memo lines of one payee row. For a payee paid with another memo, the memo that the
// transaction carries is the decoded one, so it shows as well.
function memoLines(r) {
  const own = r.memo == null ? "" : typeof r.memo === "string" ? r.memo : null;
  if (!r.ok && r.got !== undefined) {
    return [memoRow("Proposed memo", own), memoRow("Memo in the transaction", r.got, true)];
  }
  return own === "" ? [] : [memoRow("Memo", own)];
}

function checkHead(rc, proposalOnly) {
  const subject = !rc.match ? "the decoded transaction" : proposalOnly ? "the proposed transaction" : "the transaction";
  const label = rc.match ? (rc.rows.length > 1 ? rc.rows.length + " recipients" : "To") : "Proposer’s recipient list";
  return el("div", { class: "card-head" }, el("span", { class: "label" }, label),
    el("span", { class: "badge " + (rc.match ? "ok" : "bad") },
      (rc.match ? "Matches " : "Does not match ") + subject));
}

// A payee that was paid by name: the name of the proposal, which is text from the proposer. The
// line shows only a name that is valid. An approving browser looks the name up again.
const nameLine = (r) => typeof r.name === "string" && nameOf(r.name) === r.name
  ? el("p", { class: "small muted" }, el("strong", {}, zecName(r.name)),
    " This browser checks the name again when it approves.") : null;

function recipientBox(ss, rc, proposalOnly, verifiedRecipients) {
  // Payments proposed before batch payments have no list; only one still open for approval needs
  // the check.
  if (rc.match === null || (!rc.rows.length && ss.package)) return null;
  return el("div", { class: "to-box" }, checkHead(rc, proposalOnly),
    rc.rows.map((r) => el("div", { class: "payee-item" },
      el("div", { class: "payee" }, el("span", { class: "hex" }, addrGroups(r.to)),
        el("span", { class: "payee-end" }, money(r.amount), r.ok ? null
          : el("span", { class: "badge bad" },
            r.got === undefined ? proposalOnly ? "Not in the proposed transaction" : "Not in the transaction" : "Memo differs"))),
      recipientVisibility(el, verifiedRecipients ? r.decodedPool : null, proposalOnly),
      copyBtn(r.to, "Copy recipient address"),
      nameLine(r), memoLines(r))),
    rc.rows.some((r) => r.memo) ? el("p", { class: "small faint" },
      "A memo goes on chain with the payment. Its recipient, every device of this wallet and "
      + "anyone else who has the invite link can read it. A device that Change devices leaves "
      + "out later can still read it.") : null,
    ss.move && rc.intoNew !== false ? moveNote(ss, rc) : null);
}

function moveNote(ss, rc) {
  if (rc.intoNew === false) return el("div", { class: "callout bad" }, "This is not the address of " + groupName(ss.move) + ". Do not approve it.");
  if (rc.intoNew) {
    return el("div", { class: "callout" }, "This moves the confirmed Zcash funds to "
      + groupName(ss.move) + ", the wallet that replaces this one. Your browser checked its "
      + "address." + solStays());
  }
  return el("div", { class: "callout" }, "This moves the confirmed Zcash funds to a new wallet "
    + "that replaces this one. Your browser has no checked copy of its address, so it cannot "
    + "check it." + solStays());
}

// The seats of this browser that can approve the payment now. None while the wallet's data is
// being checked: an approval written twice would replace its own nonces.
const approvers = (ss) => state.pending || noApproval(ss) || ss.package ? []
  : localSeats().filter((i) => canWriteAs(i)
  && sec(state.gid, i).keyPackage && seatCheck(i) === true && !state.commits[i]
  && !approvedHere(i, ss));
// A device here that approved, also before its part reaches the list: approve() refuses it.
const approvedHere = (i, ss) => approvalKept(sec(state.gid, i), ss.id)
  || !!sec(state.gid, i).marks?.[ss.id]?.approved;

const bigButton = (label, onclick, extra = {}, symbol = null) =>
  el("button", { class: "btn primary lg", type: "button", onclick, ...extra },
    symbol && icon(symbol), label);

function approveButtons(ss, myPending) {
  const several = localSeats().length > 1;
  return myPending.map((i) => bigButton(several ? "Approve as device " + i : "Approve payment",
    act(() => approve(ss, i)), { "data-key": `zec-payment-approve:${state.gid}:${ss.id}:${i}` }, "approvals"));
}

const needsProof = (ss) => ss.signed && !ss.final
  && (ss.status !== "proving" || proofStalled(ss));

// The step after the approvals that a signer here can take: "proof", "send", "resend" or null.
// The proof and the sent mark are signed writes, so they need a seat that can sign. The Approvals
// inbox reads the same step, so the two never disagree. A block holds it: no step.
export function finishStep(ss) {
  if (!mayAct() || landed(ss)) return null;
  if (needsProof(ss)) return "proof";
  if (unsendable(ss)) return null;
  if (!ss.broadcastTxid) return "send";
  return lateSend(ss) ? "resend" : null;
}

// No proof yet, or a node refuses it: it expires within EXPIRY_MARGIN blocks (see expiryLine).
const unsendable = (ss) => !ss.final || expiryOf(ss)?.expired;

// A send step that this browser refuses (sendRefusal): its button is off, and the inbox lists
// the payment under "Needs attention".
export const refusedSend = (ss, step = finishStep(ss)) => (step === "send" || step === "resend")
  && !!sendRefusal(ss);
// A refused send counts also for a browser that has no seat (the chip says Check then too).
const sendRefused = (ss) => refusedSend(ss) || refusedFinal(ss);

export function finishButtons(ss) {
  const step = finishStep(ss);
  if (step === "proof") return [bigButton("Build proof", act(() => finalizeTx(ss)))];
  if (step !== "send" && step !== "resend") return [];
  const why = sendRefusal(ss), note = why ? [el("p", { class: "send-why" }, why)] : [];
  const retry = globalThis.zigsTorWallet ? "Check submission" : "Resend transaction";
  if (step === "resend") {
    return [bigButton(retry, act(() => resendTx(ss)), { disabled: !!why }, "send"), ...note];
  }
  return [bigButton(ss.broadcastError ? retry : "Send to network",
    act(() => broadcastTx(ss)), { disabled: !curChain() || !!why }, "send"), ...note];
}

const lateSend = (ss) => Date.now() - finite(ss.broadcastAt) > RESEND_MS
  && inFlight().includes(ss);

export function nextAction(ss, ins, rc) {
  if (ended(ss)) {
    return mayAct() && localSeats().length
      ? [bigButton("Propose again", act(() => proposeAgain(ss)))] : [];
  }
  if (expired(ss)) return [];   // signing started, and the engine cannot say that it expired
  return canApprove(ss, rc) ? approveButtons(ss, approvers(ss)) : finishButtons(ss);
}
// A seat here can approve, and the transaction pays what the proposer listed: the Approve buttons
// and the headline "Your approval is needed" follow this one rule. The inbox cannot count the
// approvals of each payment, so a seat here can still approve after t approvals.
const canApprove = (ss, rc) => approvers(ss).length > 0 && rc.match === true
  && rc.intoNew !== false && !enoughApprovals();
const enoughApprovals = () => Object.keys(state.commits).length >= state.g.t;

const CANCEL_ASK = "Cancel this payment? Devices that already approved will be told. "
  + "Cancellation cannot revoke signed data already held elsewhere. Check Activity and any Send hold before proposing a replacement.";
// Until the signatures are combined, any signer can withdraw a payment, for example one that lost
// an approval. A signature share alone cannot move funds.
// A document that lost the signing parts that this browser saw gets no Cancel: one seat reset it.
const noCancel = (ss) => ss.signed || signingLost(ss) || approvalChanged(ss) || expired(ss)
  || landed(ss);
export const cancelAction = (ss) => noCancel(ss) || !localSeats().length || !mayAct() ? [] : [
  el("button", {
    class: "btn lg ghost payment-cancel", type: "button", "data-key": "payment-cancel",
    onclick: act(() => confirm(CANCEL_ASK) && cancelPayment(ss)),
  }, "Cancel payment"),
];

// The devices that sign: those that the package names, else the first t approvals by device
// number (buildPackage takes those). Null while fewer than t approvals are in.
function signingSeats(ss) {
  if (ss.package) return signersOf(ss);
  const first = firstApprovers(state.commits, state.g.t);
  return first.length >= state.g.t ? first : null;
}
// The devices of this browser that lost their approval of the payment, among those that sign or
// may still sign. An approval is a published commitment plus nonces kept here. Without the nonces
// the device cannot sign, and the payment waits forever: say so instead of stalling. A made share
// that did not go out yet still counts.
function lostSeats(ss) {
  if (ss.signed || ss.error) return [];
  const sign = signingSeats(ss), chosen = (i) => !sign || sign.includes(i);
  return localSeats().filter((i) => state.commits[i] && !state.shares[i] && chosen(i)
    && !approvalKept(sec(state.gid, i), ss.id) && !busy.has("share:" + ss.id + ":" + i));
}
const approvalLost = (ss) => lostSeats(ss).length > 0;
// It names the devices: another device of this browser can still have its approval. While fewer
// than t approvals are in, the page cannot tell which devices sign.
function lostApproval(ss) {
  const lost = lostSeats(ss), one = lost.length === 1;
  if (!lost.length) return null;
  const them = one ? "it" : "them", what = one ? "approval" : "approvals";
  const end = signingSeats(ss) ? "The payment cannot finish with " + them + ". Cancel the "
    + "payment, then propose it again." : "If the signing package names " + (one ? "that device"
    : "those devices") + ", the payment cannot finish. Then cancel it, and propose it again.";
  return el("div", { class: "callout bad" }, "This browser lost the " + what + " of "
    + lost.map((i) => "device " + i).join(", ") + " for this payment: the browser data "
    + "that held " + them + " was deleted. " + end);
}

// The document lost the signing parts that this browser saw (signingLost).
const resetNote = (ss) => signingLost(ss) ? el("div", { class: "callout bad" }, "This browser saw "
  + "the signing of this payment start, but the payment does not show it now: a device or the "
  + "server reset it. The devices may have signed it before the reset.") : null;

// One seat rewrote the proposal after a seat of this browser approved it.
const changedNote = (ss) => approvalChanged(ss) ? el("div", { class: "callout bad" },
  "The proposal changed after this browser approved it. The details below come from the changed "
  + "proposal, not from what you approved.") : null;

// After a cancel or a failure, the approval of this browser can still hold Send (ZEC-13). The
// person can release it by hand, after a check and a second click (S7, the owner's decision D2).
function holdCard(ss) {
  if (!ss.error || !heldApprovals().includes(ss.id)) return null;
  const sure = ui.release === ss.id, end = holdEnd(ss.id);
  const key = "hold-" + ss.id;
  const set = (v, target) => () => {
    ui.release = v;
    ui.releaseAt = Date.now();
    focusAfter(key + target, true, { revealField: true });
    render();
  };
  // A double click must not reach the second step: it counts only 400 ms after the first.
  const release = act(async () => {
    if (Date.now() - (ui.releaseAt || 0) < 400) return;
    await releaseHold(ss.id);
    ui.release = null;
    showBanner("ok", "This payment does not hold Send now.");
  });
  const button = (label, suffix, onclick, danger = false) => el("button", {
    class: danger ? "btn danger" : "btn", "data-key": key + suffix, type: "button", onclick,
  }, label);
  // "Keep the hold" takes the place of the first button, so a double click releases nothing.
  const actions = sure ? [
    button("Keep the hold", "-keep", set(null, "-check")),
    button("Release Send now", "-release", release, true),
  ] : [button("I checked, release", "-check", set(ss.id, "-keep"))];
  return el("div", { class: "callout", "data-key": key },
    el("p", {}, "This browser approved this payment, and the other devices can still sign and "
      + "send it. Send stays off until block " + fmtInt(end) + holdLeft(end) + ". Release Send "
      + "only if you are sure that nobody will send it. Releasing this hold does not cancel the transaction. A new proposal could pay again."),
    el("div", { class: "dialog-actions" }, actions));
}

// ", in about …" until block `end`, from the last sync, or "" without a sync time.
function holdLeft(end) {
  const c = curChain();
  if (!c || !c.bal || !c.balAt) return "";
  try {
    const e = J(Z.expiryState(netName(state.g), end, c.bal.height));
    const since = Math.max(0, (Date.now() - c.balAt) / 1000);
    return ", in about " + about(Math.max(0, e.seconds_left - since));
  } catch { return ""; }
}

function sessionDrawer(ss) {
  const ins = inspectOf(ss), refused = ins && ins.error, rc = recipientCheck(ss, ins);
  const read = refused ? null : ins;
  const unmatchedSubmission = !!ss.broadcastTxid && read?.txid !== ss.broadcastTxid;
  const record = ui.tab === "activity";
  const fromReview = ui.tab === "approvals" && ui.approvalHandoff?.gid === state.gid
    && ui.approvalHandoff.id === ss.id;
  const checkedReceipt = record && recordMatches(ss, read) && rc.match === true && rc.intoNew !== false;
  const verifiedRecipients = record ? checkedReceipt : rc.match === true && !unmatchedSubmission;
  const privacy = verifiedRecipients ? recipientPrivacy(rc.rows) : "unknown";
  const included = record && landed(ss);
  const proposalOnly = record && (!checkedReceipt || !included);
  const amountSource = rc.match === false ? "Decoded" : proposalOnly ? "Proposed" : "";
  const paymentView = record ? "record" : "approve";
  const approvals = approvalRecords(ss);
  const outcome = guard(headline, ss, refused, rc, approvals, record ? checkedReceipt : null);
  const syncNotice = receiptSyncNotice(ss, record);
  const context = el("div", { class: "review-context", "data-review": "context" },
    el("div", { class: "wallet-context-label" }, walletAvatarFor(state.g),
      el("strong", {}, groupName(state.gid))),
    el("span", { class: "badge plain" }, "Zcash " + curNet().label));
  return el("div", { class: "drawer approval-review payment-surface" + (fromReview ? " approval-from-review" : ""),
    "data-payment-view": paymentView,
    role: "dialog", "aria-modal": "true", "aria-label": "Payment details" },
    el("div", { class: "drawer-head" }, el("div", { class: "review-heading" },
    el("h2", { tabindex: "-1", "data-first-focus": "", "data-key": record ? "payment-record-title" : "payment-review-title" },
      record ? "Payment record" : "Review payment"),
    el("p", { class: "receipt-payment-name" }, payTitle(ss)),
    context),
      closeBtn()),
    el("div", { class: "drawer-body" },
      localDevicesWarning(),
      el("div", { class: "review-warnings", "data-review": "warnings" },
        ...notes(ss, refused, rc, record ? null : guard(expiryLine, ss))),
      record ? null : [outcome, syncNotice, ui.tab === "approvals" ? activityReceiptLink(ss) : null],
      el("section", { class: "transaction-receipt", "aria-label": "Transaction record" },
      record ? el("div", { class: "receipt-outcome" }, outcome, syncNotice,
        unmatchedSubmission ? el("p", { class: "callout warn small" },
          "Shown payment terms come from the proposal. This browser could not match them to the submitted transaction.")
          : included && !checkedReceipt ? el("p", { class: "callout warn small" },
            "A synced block holds the payment. This browser could not verify these terms for that transaction.") : null) : null,
      privacy === "unknown" ? paymentPrivacy(privacy) : null,
      leavesHead(ss, read, amountSource, record || fromReview && rc.match === true),
      guard(recipientBox, ss, rc, proposalOnly, verifiedRecipients),
      paymentStageBar(ss, approvals),
      record && (ss.final || ss.broadcastTxid) ? guard(txDetails, ss, true) : null,
      read && rc.match && !record ? paymentImpactView(el, {
        amount: ss.amount, fee: read.fee, decimals: 8, symbol: "ZEC",
        swapDeposit: swapDeadline(ss.note) !== null
          && ss.payees?.length === 1 && read.lines.some(l => isPayee(l) && l.pool === "Transparent"),
        balance: curChain()?.bal?.spendable,
        observedAt: isLastKnownZcashBalance(curChain()) ? null : curChain()?.balAt }) : null,
      read ? guard(breakdown, read, ss, amountSource) : null,
      privacy === "unknown" ? null : paymentPrivacy(privacy)),
      guard(approvalReminder, ss),
      !record && read && canApprove(ss, rc)
        ? contextualLesson("approval", { placement: "approve-zec", scope: `${state.gid}:${ss.id}:${read.txid}`,
          label: "What happens after I approve?" }) : null,
      record ? null : paymentJourney(el, paymentView),
      guard(timeline, ss, refused, rc, approvals, record),
      guard(discussion, ss),
      !record && ss.final ? guard(txDetails, ss) : null,
      ss.broadcastTxid ? chainSees(privacy) : null,
      read ? technical(read) : null),
    drawerFoot(ss, ins, rc));
}

function activityReceiptLink(ss) {
  const gid = state.gid, id = ss.id;
  return el("div", { class: "receipt-open-activity" },
    el("button", { class: "btn sm", type: "button", "data-key": "open-activity-record",
      onclick: () => {
        if (lockedVault || ui.menu || ui.tab !== "approvals" || state.gid !== gid
          || state.sid !== id || !state.sessions.some((payment) => payment.id === id)) return;
        ui.activityReceipt = { gid, id };
        ui.tab = "activity";
        if (ui.chainFilter === "sol") ui.chainFilter = "zec";
        focusAfter("payment-record-title", true);
        render();
      } }, icon("activity"), "Open Activity record", icon("chevronRight")));
}

function receiptSyncNotice(ss, record) {
  const chain = curChain();
  if (!chain?.syncing && !chain?.error && !isLastKnownZcashBalance(chain)) return null;
  const included = landed(ss);
  if (!ss.broadcastTxid && !included) return null;
  const phase = chain.syncing ? "refreshing" : chain.error ? "failed" : "behind";
  const status = { refreshing: "Refreshing Zcash block data…", failed: "The latest Zcash sync failed.",
    behind: "This wallet hasn’t reached the latest Zcash block." }[phase];
  const context = included || syncedHere() ? "Block status comes from the last available sync."
    : "Block status is unavailable until a sync finishes.";
  const last = when(chain.balAt);
  const retryKey = "receipt-refresh:" + state.gid + ":" + ss.id;
  return el("div", { class: "callout small", "data-receipt-sync": phase },
    el("p", { role: "status" }, status + " " + context,
      last ? [" Last sync ", el("time", { datetime: new Date(chain.balAt).toISOString() }, last)] : null),
    !Z || chain.syncing ? null : el("button", { type: "button", class: "btn sm", "data-key": retryKey,
      onclick: ({ currentTarget }) => {
        if (!currentTarget.isConnected || chain !== curChain() || lockedVault || chain.syncing) return;
        if (document.activeElement === currentTarget) {
          focusAfter(record ? "payment-record-title" : "payment-review-title", true, { from: retryKey });
        }
        void runSync(chain);
      },
    }, "Refresh block status"));
}

function approvalReminder(ss) {
  if (signingSeen(ss) || ss.broadcastTxid || landed(ss) || ended(ss) || expired(ss) || ss.error)
    return null;
  return el("section", { class: "approval-verify", "aria-label": "Verify before signing" },
    icon("approvals"), el("div", {}, el("h3", {}, "Verify before signing"),
      el("ol", {},
        el("li", {}, "Compare each full address with the intended recipient’s address."),
        el("li", {}, "Check the total leaving this wallet, including the fee."),
        el("li", {}, "Confirm the network is Zcash " + curNet().label + ".")),
      el("p", {}, "Only approve transactions you recognise.")));
}

const RECIPIENT_PRIVACY = {
  shielded: ["shielded", "Shielded", "Recipient addresses and amounts are shielded on chain.", "Hidden"],
  public: ["public", "Public recipients", "Recipient addresses and amounts are visible on chain.", "Visible"],
  mixed: ["partial", "Mixed recipient privacy", "Transparent recipient addresses and amounts are visible on chain. "
    + "Shielded recipient addresses and amounts stay hidden.", "Mixed"],
  unknown: ["unknown", "Privacy not verified", "Privacy is not verified until this device checks the transaction "
    + "and recipients.", "Not verified"],
};

function paymentPrivacy(privacy) {
  const [mode, label, detail] = RECIPIENT_PRIVACY[privacy];
  return el("div", { class: "review-privacy" },
    privacyNotice(el, mode, privacy === "unknown" ? label : label + " · Zcash " + curNet().label,
      privacy === "unknown" ? detail : detail + " Action counts, fees and expiry are public."),
    el("details", { class: "review-privacy-details", "data-key": "payment-privacy-details" },
      el("summary", {}, "What remains visible"),
      el("p", { class: "small muted" }, ON_CHAIN_PUBLIC),
      el("p", { class: "small muted" }, "Wallet devices and invite-link holders can read this wallet’s balance and history.")));
}

// Preserve every existing warning and condition, ahead of the financial decision.
const notes = (ss, refused, rc, expiry) => [
  refused ? el("div", { class: "callout bad" }, "Your browser refuses this payment: " + refused)
    : null,
  expiry,
  ...recipientWarnings(ss, rc),
  lostApproval(ss),
  holdCard(ss),
  resetNote(ss),
  changedNote(ss),
  stopReason(ss),
];

function recipientWarnings(ss, rc) {
  if (rc.match === null || (!rc.rows.length && ss.package)) return [];
  return [...checkWarnings(rc), ss.move && rc.intoNew === false ? moveNote(ss, rc) : null];
}
// The stop part of a payment that also has a signed part: the signature step shows the signed
// part then. A block that holds the payment says more, so the note goes then.
const stopReason = (ss) => ss.error && ss.signed && !landed(ss)
  ? el("div", { class: "callout bad" }, "The payment shows this stop: " + deviceWords(ss.error))
  : null;

const technical = (ins) => el("details", { class: "small faint" },
  el("summary", {}, "Technical details"),
  el("p", {}, "Signed message ", el("bdi", { class: "hex" }, ins.sighash), " · " + ins.tx_version));

function paymentStageBar(ss, approvals) {
  const confirmed = landed(ss);
  const submitted = confirmed || !!ss.broadcastTxid;
  const signed = submitted || !!ss.signed;
  const approved = signed || (approvals?.count ?? 0) >= (state.g?.t || 1);
  const stages = [
    ["Proposed", true], ["Approved", approved], ["Signed", signed],
    ["Submitted", submitted], ["Confirmed", confirmed],
  ];
  const last = stages.findLastIndex(([, done]) => done);
  return el("ol", { class: "payment-stage-bar", "aria-label": "Payment progress · Last recorded stage: " + stages[last][0] },
    stages.map(([label, done], index) => el("li", {
      class: "payment-stage-step" + (done ? " is-done" : ""),
    }, el("span", { class: "payment-stage-dot", "aria-hidden": "true" }),
    el("span", { class: "sr-only" }, done ? "Done: " : "Not recorded: "), label,
    index === last ? el("span", { class: "stage-position", "aria-hidden": "true" }, (last + 1) + " of " + stages.length) : null)));
}

// A cancelled or failed payment takes no more steps.
function drawerFoot(ss, ins, rc) {
  const actions = ss.error ? [] : [...nextAction(ss, ins, rc), ...cancelAction(ss)];
  if (!actions.length) return null;
  const recap = el("div", { class: "drawer-foot-recap" },
    el("strong", {}, el("span", { class: "small muted" }, "Recipient amount "), money(ss.amount, "sm")),
    el("span", { class: "small muted" }, "To " + payTitle(ss)));
  return el("div", { class: "drawer-foot" }, recap, el("div", { class: "drawer-foot-actions" }, ...actions));
}

// If the payment's document cannot be shown, the drawer still opens and closes.
export function sessionLayer(ss) {
  try { return sessionDrawer(ss); }
  catch (e) { log("unreadable payment: " + (e && e.message ? e.message : e)); }
  return el("div", {
    class: "drawer", role: "dialog", "aria-modal": "true", "aria-label": "Payment details",
  },
  el("div", { class: "drawer-head" }, el("h2", { style: "font-size:15px" }, "Payment"), closeBtn()),
  el("div", { class: "drawer-body" }, unreadable()));
}

// The decoded transaction is the truth. Spent notes minus change is what leaves the wallet: the
// payees and the fee.
function decodedTotals(ins) {
  const sum = (keep) => ins.lines.filter(keep).reduce((n, l) => n + finite(l.value), 0);
  const spent = sum((l) => l.kind === "spend"), paid = sum(isPayee);
  const back = sum((l) => l.kind !== "spend" && !isPayee(l));
  return { spent, paid, back, fee: spent - paid - back, leaves: spent - back };
}

function recordMatches(ss, ins) {
  if (!ins?.txid || ss.broadcastTxid && ins.txid !== ss.broadcastTxid) return false;
  const checked = verdict(ss);
  return !checked?.bound || checked.state !== "done" || ins.txid === checked.txid;
}

export function checkedApprovalTerms(ss) {
  if (state.pending || state.sessionsFailed || ss.checking) return null;
  const ins = inspectOf(ss), rc = recipientCheck(ss, ins);
  if (rc.match !== true || rc.intoNew === false || !recordMatches(ss, ins)) return null;
  const t = decodedTotals(ins);
  return { total: t.leaves, fee: t.fee, recipients: rc.rows };
}

function leavesHead(ss, ins, amountSource, fromReview) {
  const t = ins ? decodedTotals(ins) : { leaves: leavesOf(ss), fee: finite(ss.fee) };
  const label = amountSource === "Decoded" ? "Decoded debit"
    : ins && !amountSource ? "Leaves the wallet" : "Proposed to leave the wallet";
  return el("div", { class: "leaves" + (fromReview ? " approval-handoff-ledger" : ""), "data-review": "amount" },
    el("span", { class: "label" }, label),
    money(t.leaves, "lg"),
    el("span", { class: "small muted" }, (amountSource ? amountSource + " total includes " : "includes ") + zecText(t.fee)
      + (priorityTimes(ins) ? " ZEC priority fee" : " ZEC network fee")),
    el("span", { class: "small muted" },
      "Proposed by " + proposer(ss) + " · " + when(ss.createdAt)));
}

function feeLabel(ins) {
  const times = priorityTimes(ins);
  return times ? "Priority fee (" + times + " times the standard fee)" : "Network fee";
}

// A transparent output shows its address and amount on chain to everyone.
const payeeLabel = (l) => "To " + short(l.who, 10)
  + (l.pool === "Transparent" ? " (transparent, public)" : "");

// Whether this device checks a payment to a transparent address as a swap: only the note of the
// Swap page starts the check, and a note that only reads like it must not look checked.
export const SWAP_CHECKED = "A swap of the Swap page: before this device approves, it asks NEAR "
  + "Intents whether the swap pays the Solana address of this wallet.";
export const NOT_CHECKED = "Zigs does not check what this transparent address is for. Only a swap "
  + "of the Swap page gets a check with NEAR Intents before a device approves.";
function transparentNote(ins, ss) {
  if (!ins.lines.some((l) => isPayee(l) && l.pool === "Transparent")) return null;
  return el("p", { class: "small", "data-review": "transparent" },
    swapDeadline(ss.note) === null ? NOT_CHECKED : SWAP_CHECKED);
}
// What a swap payment is for: the deposit, the ZEC amount, and the SOL and the Solana address of
// the quote.
function swapBlock(ss) {
  const lines = swapReview(ss);
  return lines && el("div", { class: "small", "data-review": "swap" },
    ...lines.map((line) => el("p", {}, line)));
}

function breakdown(ins, ss, amountSource) {
  const t = decodedTotals(ins);
  const row = (label, zat, cls = "") => el("div", {}, el("span", { class: cls }, label),
    el("span", { class: "mono " + cls }, zecText(zat)));
  const own = (l) => l.kind !== "spend" && !isPayee(l);
  const spent = ins.lines.filter((l) => l.kind === "spend");
  return el("section", { class: "review-costs", "aria-label": "Payment amounts and costs",
    "data-review": "costs" },
    el("h3", {}, amountSource ? amountSource + " amounts and network cost" : "Amounts and network cost"),
    el("div", { class: "lines" },
      ins.lines.filter(isPayee).map((l) => row(payeeLabel(l), l.value)),
      row(feeLabel(ins), t.fee, "neg"),
      el("div", { class: "total" }, el("span", {}, amountSource ? amountSource + " debit" : "Leaves the wallet"),
        el("span", { class: "mono" }, zecText(t.leaves)))),
    el("details", { class: "review-funding-details" }, el("summary", {}, "Funds used and change"),
      el("div", { class: "lines" },
        spent.map((l) => row("Spent from this wallet", l.value, "neg")),
        ins.lines.filter(own).map((l) => row("Change back to this wallet", l.value, "neg")))),
    el("p", { class: "small faint" }, "Your browser decoded this from the transaction itself, "
      + "not from the proposer's description."),
    transparentNote(ins, ss), swapBlock(ss));
}

// Each seat with its name and seat number, and a check mark when it approved.
const approvalMotion = (ss, records, approved) => zecApprovalMotionValue({ pending: state.pending,
  snapshotKnown: records.count > 0, status: ss.status,
  packaged: !!ss.package, error: !!ss.error, checking: !!ss.checking }, approved);

// A failed subscription can leave checked records in memory. They establish a previous count,
// while a checked empty snapshot establishes a current count of zero.
function approvalRecords(ss) {
  const total = Object.keys(state.commits).length;
  const checking = state.pending || !!ss.checking;
  const checked = state.commitsLoaded && !checking;
  const retained = !state.commitsLoaded && !checking && total > 0 && total <= state.g.n;
  return {
    count: checked ? total : null,
    reached: checked && total >= state.g.t,
    previous: retained ? total : null,
  };
}

const approvalConstellation = (ss, refused, rc, approvals) => ApprovalVisualization({
  required: state.g.t, total: state.g.n, confirmed: approvals.count, previous: approvals.previous,
  stage: presentedStage(ss, refused, rc, approvals),
  error: approvalsStep(ss, refused, rc, approvals) === "bad" || !!ss.error || expired(ss)
    || tooLate(ss) || approvalsHeld(ss, rc) || sendRefused(ss),
  isBusy: state.pending || !!ss.checking,
  showStage: false,
  context: JSON.stringify([state.gid, ss.id]),
  participants: seatIds().map((i) => ({ id: i, name: named(i),
    confirmed: !!state.commits[i], motionValue: approvalMotion(ss, approvals, !!state.commits[i]) })),
});

// What the signature step waits for. Each device does its step while this wallet is open there,
// with the payment open or not.
const WHERE = " while this wallet is open there.";
// `wait`: what a waiting step of a payment that cannot go on says (waitTexts), or null.
function signatureText(ss, approvals, shared, wait) {
  const t = state.g.t, signers = signersOf(ss);
  if (ss.signed) return "All signatures combined and verified.";
  if (landed(ss)) return ON_CHAIN;
  if (ss.error) return ss.error;
  if (wait) return wait;
  if (!ss.package) {
    if (approvals === null) return "The current approval count is unavailable.";
    return approvals < t ? "Starts after " + counted(t, "approval") + "."
      : "Waiting for the proposer's device to build the signing package. It does this" + WHERE;
  }
  const waiting = signers.filter((i) => !state.shares[i]).map(named);
  const next = waiting.length ? "Waiting for " + waiting.join(", ") + ": each device signs"
    : "A device combines the shares";
  return "Signing · " + shared + " of " + signers.length + " shares. " + next + WHERE;
}

// The headline of the payment, from the facts that the notes and the steps below show.
// `rejected`: this browser refuses the transaction itself (its decode). No live region: the page
// draws it anew on each redraw.
function presentedStage(ss, rejected, rc, approvals) {
  const selected = stageHeadline({ ...endFacts(ss, rejected), ...stepFacts(ss, rc, approvals) });
  if (approvals.previous !== null && ["mine", "waiting"].includes(selected.stage)) {
    return { stage: "approval-count-unavailable", title: "Approval count unavailable",
      detail: "The approval list could not be read. View the last checked count in the payment steps." };
  }
  return selected;
}

function activityForPayment(ss) {
  const { gid, sid } = state, tab = ui.tab, network = netName(state.g);
  const current = () => !lockedVault && dbReady && ui.tab === tab && tab !== "activity"
    && tab !== "approvals" && gid && state.gid === gid && state.sid === sid && sid === ss.id
    && netName(state.g) === network && !state.cid && state.contact == null && !mainnetSetup()
    && walletShown() && !guidedEnabled() && state.sessions.some(record => record.id === sid);
  if (!current()) return null;
  return el("button", { class: "btn ghost sm approval-activity-link", type: "button",
    "data-key": "zec-payment-open-activity", onclick: () => {
      if (!current()) return;
      closeSession();
      ui.tab = "activity";
      if (ui.chainFilter === "sol") ui.chainFilter = "zec";
      focusAfter("pay-" + sid, true, { fallback: "panel-activity", scroll: true });
      render();
    } }, "View in Activity");
}

function headline(ss, rejected, rc, approvals, checkedReceipt = null) {
  const selected = presentedStage(ss, rejected, rc, approvals);
  const device = (id) => "device " + id + (state.seats[id]?.name ? " (" + state.seats[id].name + ")" : "");
  const remaining = approvals.count === null ? null : Math.max(0, state.g.t - approvals.count);
  const waitingSeats = selected.stage === "waiting" && rc.match === true && remaining === 1
    && ss.status === "collecting" && state.sid === ss.id && state.sessionsLoaded
    && !state.sessionsFailed && !state.pending && !ss.checking && state.g.t === state.g.n
    && deviceRosterKnown() && allSeated()
    ? seatIds().filter(id => !Object.hasOwn(state.commits, id)) : [];
  const waitingSeat = waitingSeats.length === 1 && state.seats[waitingSeats[0]]
    && seatCheck(waitingSeats[0]) === true ? waitingSeats[0] : null;
  const waitingHere = waitingSeat != null && localSeats().includes(waitingSeat);
  const guidance = paymentNextStep(selected.stage, {
    checking: state.pending || ss.checking,
    proposer: Number.isInteger(ss.by) ? device(ss.by) : "the proposing device",
    pendingSigners: signersOf(ss).filter((id) => seatIds().includes(id) && !state.shares[id]).map(device),
    remaining,
    waitingDevice: waitingSeat == null || waitingHere ? null : device(waitingSeat),
    localApproval: waitingHere ? approvedHere(waitingSeat, ss) ? "saved" : "unavailable" : null,
    received: approvals.count === null ? null : Math.min(approvals.count, state.g.t),
    required: state.g.t,
    deviceCount: state.g.n,
    finishAction: finishStep(ss),
  });
  const chain = curChain();
  const current = checkedReceipt && !ss.checking && !state.pending && !state.sessionsFailed
    && !chain?.error && syncedHere();
  const confirmation = checkedReceipt === null ? null : current ? selected.stage === "landed" ? "on" : "off" : "unknown";
  const detail = ss.error && selected.stage !== "landed"
    ? selected.detail + " " + approvalStop(ss) : selected.detail;
  const panel = outcomePanel({ ...selected, detail, next: guidance }, confirmation);
  panel.append(statusPill(stageStatus(selected.stage),
    { mine: selected.stage === "mine", word: selected.stage === "ended" ? "Expired" : undefined }));
  if (panel.dataset?.outcomeKind === "attention" || ["sent", "sentUnsynced", "ended", "landed"].includes(selected.stage)) {
    const activity = activityForPayment(ss);
    if (activity) panel.append(activity);
  }
  return panel;
}
// The facts that end, stop or block a payment. `stopped`: before a sync, or once signing started
// here, the page cannot tell that no device sent it.
const endFacts = (ss, rejected) => ({
  landed: landed(ss),
  ended: ended(ss) && !signingSeen(ss),
  endedSigned: ended(ss) && signingSeen(ss),
  check: signingSeen(ss) && expired(ss),
  held: !!ss.error && heldApprovals().includes(ss.id),
  sentStopped: !!ss.error && !!ss.broadcastTxid,
  stopped: stoppedHere(ss),
  error: !!ss.error,
  rejected: !!rejected,
  refused: sendRefused(ss),
  signingLost: signingLost(ss),
  approvalLost: approvalLost(ss),
  approvalChanged: approvalChanged(ss),
});
// The facts of the steps. `late`: a node refuses the finished transaction now (expiryLine).
// `sendHere`: this browser can send it.
const submissionFacts = (ss) => ({
  sentUnsynced: !!ss.broadcastTxid && !syncedHere(),
  sent: !!ss.broadcastTxid,
  late: tooLate(ss),
  sendFailed: !!ss.final && !!ss.broadcastError,
});

export function activityPaymentStage(ss) {
  if (ss.checking) return "checking";
  return stageHeadline({ ...endFacts(ss, false), ...submissionFacts(ss) }).stage;
}

const stepFacts = (ss, rc, approvals) => ({
  ...submissionFacts(ss),
  mismatch: !ss.package && rc.match === false,
  wrongMove: !ss.package && rc.intoNew === false,
  resend: finishStep(ss) === "resend",
  sendHere: finishStep(ss) === "send",
  proved: !!ss.final,
  proving: !!ss.signed && ss.status === "proving" && !proofStalled(ss),
  signed: !!ss.signed,
  signing: !!ss.package,
  approved: approvals.reached,
  mine: canApprove(ss, rc),
});
// What a screen reader hears before the title of a step that is done or stopped.
const STEP_STATE = { done: "Done: ", bad: "Stopped: " };
const mark = (cls, n) => (cls === "done" ? "✓" : cls === "bad" ? "!" : String(n));

// One numbered step. Its class is "done", "bad", "now" (the step that waits now) or "".
function stepItem(cls, n, title, body, attrs = {}, milestone = null, animate = true) {
  return el("li", { class: "step " + cls, "aria-current": cls === "now" ? "step" : null,
    ...attrs },
    el("span", { class: "tick", "aria-hidden": "true", "data-motion-mark": animate ? "" : null },
      cls === "done" && milestone ? milestoneMark(milestone) : mark(cls, n)),
    el("div", { style: "display:grid;gap:6px;min-width:0" },
      el("h3", {}, STEP_STATE[cls] ? el("span", { class: "sr-only" }, STEP_STATE[cls]) : null,
        title), body));
}

// The numbered steps of a payment, under its headline. The step that waits now is the one of the
// next action. A payment that expired, that is too late to send or that stopped has none; its
// done and stopped marks stay. A block marks each step done (the step functions below).
function timeline(ss, refused, rc, approvals, record = false) {
  const g = state.g;
  const signers = signersOf(ss), shared = signers.filter((i) => state.shares[i]).length;
  const { over, wait, block } = waitTexts(ss);
  let n = 0;
  const tl = (cls, title, body, attrs, milestone, animate) => {
    n += 1;
    return stepItem(over && cls === "now" ? "" : cls, n, title, body, attrs, milestone, animate);
  };
  const watch = (key, value) => ({ "data-motion-watch": key,
    "data-motion-value": key === "threshold:zec"
      ? approvalMotion(ss, approvals, value) : state.pending ? "unknown" : value ? "on" : "off" });
  return el("section", { class: "stage-panel", "aria-label": "Steps of the payment" },
    el("ol", { class: "steps" },
      tl("done", "Proposed", el("p", {}, when(ss.createdAt))),
      tl(approvalsStep(ss, refused, rc, approvals), "Approvals · " + (approvals.count === null
        ? "count unavailable" : Math.min(approvals.count, g.t) + " of " + g.t + " needed"),
      approvalConstellation(ss, refused, rc, approvals), watch("threshold:zec", approvals.reached), "approval"),
      tl(signatureStep(ss, approvals), "Combined signature",
        el("p", {}, signatureText(ss, approvals.count, shared, wait)),
        watch("signature:zec", !!ss.signed), "signature"),
      tl(proofStep(ss), "Proof", el("p", {}, proofText(ss, wait)),
        watch("proof:zec", !!ss.final), "proof"),
      tl(sendStep(ss), "Sent to the network", sendBody(ss, wait),
        watch("submitted:zec", !!ss.broadcastTxid), "submitted"),
      tl(blockStep(ss), "In a block", el("p", {}, blockText(ss, block)),
        watch("landed:zec", landed(ss)), "confirmed", !record)));
}

// What the waiting steps of a payment that cannot go on (`over`) say: "Not done." where the page
// knows that no device did them, else only that this page did not see them. The block step knows
// it also when the engine says that the approved transaction expired (ended).
function waitTexts(ss) {
  const over = expired(ss) || tooLate(ss) || !!ss.error;
  if (!over) return { over, wait: null, block: null };
  const known = knownUndone(ss);
  return { over, wait: known ? NOT_DONE : NOT_SEEN, block: blockWait(ss, known) };
}
// Step 6 before a sent mark. A device may have sent a payment that is too late to send now, so
// only the synced blocks speak.
function blockWait(ss, known) {
  if (tooLate(ss)) return syncedHere() ? NO_BLOCK : UNSYNCED;
  return known || ended(ss) ? NOT_DONE : NOT_SEEN;
}
// An unsigned payment that expired, or a stop after a sync of this page.
const knownUndone = (ss) => (expired(ss) && !signingSeen(ss)) || stoppedHere(ss);

// The approvals step is done from the count of approvals only. Once signing started, or while a
// reason of this browser (the headline) stops it, it waits no more.
function approvalsStep(ss, refused, rc, approvals) {
  if (approvals.reached || landed(ss)) return "done";
  if (refused) return "bad";
  return ss.error || signingStarted(ss) || approvalsHeld(ss, rc) ? "" : "now";
}
const approvalsHeld = (ss, rc) => signingLost(ss) || approvalLost(ss) || approvalChanged(ss)
  || rc.match === false || rc.intoNew === false;
// A block holds the payment: each step before it is done, also when its part is missing.
function signatureStep(ss, approvals) {
  if (ss.signed || landed(ss)) return "done";
  if (ss.error) return "bad";
  return approvals.reached || ss.package ? "now" : "";
}
const proofStep = (ss) => ss.final || landed(ss) ? "done"
  : ss.signed ? "now" : "";
function sendStep(ss) {
  if (ss.broadcastTxid || landed(ss)) return "done";
  if ((ss.final && ss.broadcastError) || sendRefused(ss)) return "bad";
  return ss.final ? "now" : "";
}
const ON_CHAIN = "A synced block holds the payment.";
const NOT_DONE = "Not done.";
const NOT_SEEN = "Not seen on this page.";
const NOT_IN_BLOCK = "No synced block holds it yet.";
const NO_BLOCK = "No synced block holds it.";

function proofText(ss, wait) {
  if (ss.final) return "Proof built and the whole transaction checked.";
  if (landed(ss)) return ON_CHAIN;
  if (wait) return wait;
  if (ss.signed && ss.status === "proving" && !proofStalled(ss)) {
    return "A device is building the proof · " + elapsed(ss.provingAt) + " elapsed.";
  }
  return ss.signed ? "Any device can build the zero-knowledge proof now."
    : "Any device can build the zero-knowledge proof once the payment is signed.";
}

function sendBody(ss, wait) {
  const box = (...kids) => el("div", { style: "display:grid;gap:8px" }, ...kids);
  if (ss.broadcastTxid) return box(...sentLine(ss));
  const failed = ss.final && ss.broadcastError && !landed(ss);
  return box(el("p", {}, sendText(ss, wait)),
    failed ? el("div", { class: "callout bad" }, ss.broadcastError) : null);
}
// What the send step says before a sent mark: a block, a refusal (its reason), the expiry or the
// next step.
function sendText(ss, wait) {
  if (landed(ss)) return ON_CHAIN;
  if (sendRefused(ss)) return sendRefusal(ss);
  if (tooLate(ss)) return "It can no longer go to the network.";
  if (wait) return wait;
  return ss.final ? "Any device can send the finished transaction." : "Available after the proof.";
}

// The time of the send and its explorer link, with what that site sees.
const sentLine = (ss) => [el("p", {}, when(ss.broadcastAt) + " · ", el("a", {
  href: curNet().explorer + ss.broadcastTxid, target: "_blank", rel: "noopener",
}, "View in explorer", icon("external"))),
el("p", { class: "small" }, explorerText(curNet(), "View in explorer"))];

// The last step, from this browser's synced blocks only: a sent mark does not say that a block
// holds the payment, and before a sync of this page (syncedHere) the page does not know.
const UNSYNCED = "This page has not synced the blocks since you opened this wallet.";
const blockStep = (ss) => landed(ss) ? "done" : ss.broadcastTxid ? "now" : "";
function blockText(ss, block) {
  if (landed(ss)) return ON_CHAIN;
  if (!ss.broadcastTxid) return block || "After the send.";
  if (!syncedHere()) return UNSYNCED;
  return expiryOf(ss)?.expired ? NO_BLOCK : NOT_IN_BLOCK;
}

export function txDetails(ss, record = false) {
  const { final, broadcastTxid } = ss;
  const size = Number.isFinite(final?.size) ? fmtInt(final.size) + " bytes" : "unknown";
  // The id that the send step checks (sendRefusal), so a false id never sits next to a Send.
  const id = approvedTxid(ss);
  const approved = !!markOf(state.gid, ss.id).approved;
  const source = approved ? "the approved proposal" : "the proposal";
  const falseId = final && id && id !== final.txid ? el("div", { class: "callout bad" }, "The finished "
    + "transaction names the id " + short(String(final.txid), 12) + ", but " + source
    + " gives the id " + short(id, 12) + ". One device wrote one of them alone. "
    + "Check the payment in an explorer.") : null;
  const shownId = id || final?.txid || broadcastTxid;
  const distinctSubmission = record && broadcastTxid && shownId !== broadcastTxid;
  const differsFromFinal = id && final?.txid && id !== final.txid;
  const label = differsFromFinal || id && !final && distinctSubmission
    ? approved ? "Approved transaction" : "Proposed transaction"
    : distinctSubmission || !broadcastTxid ? "Prepared transaction" : "Transaction";
  const idValue = (txid, copyLabel) => {
    const copy = txid ? copyBtn(txid, copyLabel) : null;
    if (record && copy) copy.dataset.key = "receipt-copy:" + txid;
    return el("dd", { class: "receipt-identifier" }, el("span", { class: "hex" }, txid), copy);
  };
  return el("section", { class: "receipt-execution", "aria-label": "Transaction identifier and execution details" },
    record ? el("h3", {}, "Transaction") : el("span", { class: "label" }, "Transaction"),
    falseId,
    el("dl", { class: "kv" },
      el("dt", {}, record ? label + " ID" : "ID"),
      idValue(shownId, record ? "Copy " + label.toLowerCase() + " ID" : "Copy transaction ID"),
      differsFromFinal && typeof final.txid === "string" && final.txid !== broadcastTxid ? [
        el("dt", {}, "Prepared transaction ID"), idValue(final.txid, "Copy prepared transaction ID")] : null,
      distinctSubmission ? [el("dt", {}, "Submitted transaction ID"), idValue(broadcastTxid, "Copy submitted transaction ID")] : null,
      final && !record ? [el("dt", {}, "Size"), el("dd", {}, size)] : null),
    record && broadcastTxid ? el("div", { class: "receipt-explorer" },
      el("a", { class: "btn", href: curNet().explorer + broadcastTxid, target: "_blank", rel: "noopener",
        "aria-describedby": "receipt-explorer-privacy", "data-key": "receipt-explorer:" + broadcastTxid },
        "View submitted transaction", icon("external")),
      el("p", { class: "small muted", id: "receipt-explorer-privacy" }, explorerText(curNet(), "View submitted transaction"))) : null,
    final ? el("details", {}, el("summary", {}, "Raw transaction"),
      record ? el("p", { class: "small muted" }, size) : null,
      el("div", { class: "log" }, final.tx_hex),
      el("div", { style: "margin-top:8px" }, copyBtn(final.tx_hex, "Copy hex"))) : null);
}

// What an observer of the chain learns from a sent payment.
function chainSees(privacy) {
  const [, , detail, visibility] = RECIPIENT_PRIVACY[privacy];
  const hidden = () => el("span", { class: "redact", role: "img", "aria-label": "Hidden" });
  const row = (name, value) => [el("dt", {}, name), el("dd", {}, value)];
  const recipient = () => privacy === "shielded" ? hidden() : visibility;
  return el("div", { style: "display:grid;gap:10px", "data-review": "chain-privacy" },
    el("span", { class: "label" }, "What the chain sees"),
    el("p", { class: "small" }, privacy === "unknown"
      ? "Recipient visibility could not be verified for this submitted transaction." : detail),
    el("dl", { class: "kv", style: "grid-template-columns:110px minmax(0,1fr)" },
      row("Recipients", recipient()), row("Amounts", recipient()),
      row("Devices", hidden()), row("Approval rule", hidden())),
    el("p", { class: "small faint" }, "The number of actions is public. So is the fee."));
}
// The expiry window of the engine (wasm/src/expiry.rs) against the 50 minutes of the standard
// wallet library (PRIVACY.md, On chain).
const EXPIRY_PUBLIC = "The expiry height is public too. Zigs sets it up to one day after the "
  + "proposal, and a standard wallet sets it about 50 minutes ahead. So the expiry height can "
  + "show that Zigs made this payment. Few wallets pay a priority fee, so a priority fee can mark "
  + "a payment too.";
// Before the send, so that a device sees it before it approves.
const ON_CHAIN_PUBLIC = "On chain, the number of actions and the fee are public. " + EXPIRY_PUBLIC;
