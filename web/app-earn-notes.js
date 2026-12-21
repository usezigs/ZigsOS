import { el } from "./app-dom.js";
import { checkedApprovalTerms, activityPaymentStage } from "./app-drawer.js";
import { focusAfter, render } from "./app-loop.js";
import { inspectOf } from "./app-payments.js";
import { openSend } from "./app-send.js";
import { showBanner, state, ui } from "./app-state.js";
import {
  EARN_STATUS_LABELS, loadEarnPositions, matchesEarnTerms, removeEarnPosition,
  restoreEarnNote, saveEarnPosition, updateEarnPositionStatus,
} from "./earn-model.js";

export function reviewEarnDeposit(position, note) {
  const { id, depositAddress: address, amountZec, createdAt } = position;
  const gid = state.gid;
  const saved = saveEarnPosition(gid, position);
  if (!saved) {
    showBanner("bad", "Couldn’t save the local Earn note. You can still review the transfer.");
  }
  openSend({
    pay: [{ k: ++ui.payKey, to: address, amt: String(amountZec), memo: "" }],
    earnContext: saved ? { gid, id, address, amountZec, createdAt } : null,
    note, priority: false, sendFor: null, after: null, sendZecSide: "private",
  });
}

// A payment in a block establishes a transfer, never a yield or a withdrawal.
function paymentEvidence(note, session) {
  if (!note.proposalId) return null;
  if (!session || !state.sessionsLoaded || session.error
    || !matchesEarnTerms(note, checkedApprovalTerms(session), inspectOf(session)?.txid)) {
    return "Transfer unverified · Check Activity";
  }
  const stage = activityPaymentStage(session);
  if (stage === "landed") return "ZEC transfer in a block · Earnings unverified";
  if (stage === "sent" || stage === "sentUnsynced") return "ZEC transfer submitted";
  if (stage === "ended") return "Payment expired";
  if (stage === "stopped") return "Payment stopped";
  if (stage === "waiting" && session.status === "collecting") {
    return "Proposal recorded · Check Approvals";
  }
  return "Check payment status in Activity";
}

let view;

function changeNote(saved, key) {
  if (!saved) {
    showBanner("bad", "Couldn’t change the note. Check browser storage and try again.");
    return;
  }
  focusAfter(key, true, { scroll: true, fallback: "earn-notes" });
  render();
}

function noteRow(note, index, session) {
  const key = "earn-note-" + index;
  const draft = note.status === "draft" || note.status === "pending_approval";
  const unit = note.asset === "sol" ? " SOL" : note.asset === "usdc" ? " USDC" : " ZEC";
  const evidence = paymentEvidence(note, session);
  const status = note.proposalId && draft ? "Local note" : EARN_STATUS_LABELS[note.status];
  const move = () => {
    const next = draft ? "deposited" : "settled";
    const saved = updateEarnPositionStatus(state.gid, note.id, next);
    if (saved && next === "settled") view.history = true;
    changeNote(saved, key);
  };
  const remove = () => {
    const saved = removeEarnPosition(state.gid, note.id);
    if (saved) view.removed = { note, index };
    changeNote(saved, "earn-undo");
  };
  return el("div", { class: "earn-pos-row", tabindex: "-1", "data-key": key },
    el("div", {},
      el("strong", {}, note.amountZec + unit + " · " + (note.title || "Shielded ZEC Yield")),
      el("p", { class: "small muted" },
        (status || "Unverified note") + " · ", el("bdi", { dir: "ltr" }, note.depositAddress)),
      evidence ? el("p", { class: "small" }, evidence) : null),
    el("div", { class: "earn-pos-actions" },
      !view.history ? el("button", { class: "btn sm", type: "button", onclick: move },
        draft ? "Note as earning" : "Note as withdrawn") : null,
      el("button", { class: "btn sm", type: "button", onclick: remove }, "Remove note")));
}

function undoRemoval() {
  const { note, index } = view.removed;
  const saved = restoreEarnNote(state.gid, note, index);
  if (saved) {
    view.history = note.status === "settled";
    view.removed = null;
  }
  changeNote(saved, "earn-note-" + index);
}

export function positionsSection() {
  if (!state.gid || !state.g) return null;
  if (view?.gid !== state.gid) view = { gid: state.gid, history: false };
  const notes = loadEarnPositions(state.gid);
  if (!notes) {
    return el("p", { class: "earn-error small", role: "status" },
      "Couldn’t read the Earn notes on this device. Check browser storage and refresh.");
  }
  if (!notes.length && !view.removed) return null;
  const sessions = new Map(state.sessions.map(session => [session.id, session]));
  const rows = notes.flatMap((note, index) => (note.status === "settled") === view.history
    ? [noteRow(note, index, sessions.get(note.proposalId))] : []);
  const title = view.history ? "History" : "Open notes";
  return el("section", { class: "card pa-card earn-positions", "aria-label": "Local Earn notes",
    tabindex: "-1", "data-key": "earn-notes" },
    el("div", { class: "pa-card-head" },
      el("h2", {}, "Earn notes"),
      el("span", { class: "small muted", role: "status" }, title + " · " + rows.length)),
    el("p", { class: "small muted" },
      "Your notes on this device. Editing or removing a note leaves funds and Activity intact."),
    el("div", { class: "earn-pos-actions" },
      el("button", { class: "btn sm", type: "button", "data-key": "earn-note-filter",
        onclick: () => { view.history = !view.history; render(); } },
      view.history ? "Show open notes" : "Show history"),
      view.removed ? el("button", { class: "btn sm", type: "button", "data-key": "earn-undo",
        onclick: undoRemoval }, "Undo note removal") : null),
    el("div", { class: "earn-pos-list" }, rows));
}
