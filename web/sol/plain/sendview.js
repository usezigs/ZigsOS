// The send form, the list of sends and the review of a proposal in the Solana tab of a plain wallet
// (ZOLANA.md 3.8, 3.9). A row shows its title, its proposer and a status chip, and no amount and
// no recipient: those come from the checker in the review, which a person opens with Review and
// closes with Approve or Close. The review heading describes the pending read when it takes focus.
// Other status changes reach screen readers through host.announce (sends.js).
import { BUSY } from "./direct.js";
import { refusalPart, rowList, txLink } from "./rowsview.js";
import { SESSIONS, sameProposal } from "./sessions.js";
import { proposalReadState } from "../../approvals-model.js";
import { paymentImpactView } from "../../payment-impact.js";
import { PROPOSAL_UNCERTAIN } from "../../payment-model.js";
import {
  LOOK_TITLE, NOTHING_PROPOSED, PROPOSALS_KEY, formError, offered, reviewKey, rowsOf,
} from "./sends.js";

const GRID = "display:grid;gap:8px";
const NAMES = { sol: "SOL", usdc: "USDC" };
const TO_KEY = "sol-plain-to";
const AMOUNT_KEY = "sol-plain-amount";
const SEND_KEY = "sol-send";
const LOOK_CONTEXT = "sol-look-context";
const LOOK_STATUS = "sol-look-status";
const UNSURE = "Not confirmed yet. Zigs looks again.";
const approves = (seat) => `Device ${seat} approves.`;

// The note under a field that has an error, and the attributes that tie the field to it.
const flagged = (c, field, id) => (c.form.error?.field === field
  ? { "aria-describedby": id, "aria-invalid": "true" } : {});
const fieldError = (c, field, id) => {
  const error = c.form.error;
  return error?.field === field
    ? c.host.el("p", { class: "small bad", id, "data-sol": "error-" + field }, error.text) : null;
};

// What a proposal that Zigs stopped says: the refusal of the checker with its rules, else the text.
function failure(c) {
  const { el } = c.host;
  const error = c.form.error;
  if (!error || error.field) return null;
  return el("div", { style: GRID, "data-sol": "send-failed" },
    error.review?.kind === "refused" ? refusalPart(c, error.review, "send")
      : el("p", { class: "callout bad", "data-sol": "send-error" }, error.text),
    el("p", { class: "small" }, NOTHING_PROPOSED));
}

function assetChoice(c, actions, asset) {
  const { el } = c.host;
  const assets = [...new Set([...offered(c), asset])];
  if (assets.length < 2) return null;
  const button = (id) => el("button", { class: "btn sm" + (id === asset ? " primary" : ""),
    type: "button", "aria-pressed": String(id === asset), "data-sol": "asset-" + id,
    onclick: () => actions.pick(id) }, NAMES[id]);
  return el("div", { class: "row-actions", role: "group", "aria-label": "Asset" },
    ...assets.map(button));
}

// Only a key of the person clears the error: restoreFormState sends an input event of its own to
// every field after each redraw, and that must not remove the text of a refusal.
function input(c, key, attrs) {
  return c.host.el("input", { class: "input mono", id: key, "data-key": key, autocomplete: "off",
    spellcheck: "false", value: "", ...attrs,
    oninput: (ev) => {
      if (!ev.isTrusted) return;
      c.form.error = null;
      c.form.resumedDraft = null;
    } });
}

function uncertainProposal(c, draft, focusKey) {
  const { el } = c.host;
  const current = (ev) => ev.currentTarget.isConnected && c.form.uncertainDraft === draft && c
    .gid ===
    c.host.state.gid;
  const check = (tab) => (ev) => {
    if (current(ev)) c.host.checkPublicSendOutcome?.(c, tab);
  };
  const resume = (ev) => {
    if (!current(ev)) return;
    c.form.resumedDraft = draft;
    c.form.uncertainDraft = null;
    c.host.focusAfter(TO_KEY, true, { scroll: true });
    c.host.render();
  };
  return el("div", { class: "callout warn", "data-sol": "send-outcome-unknown" },
    el("h5", { tabindex: "-1", "data-key": focusKey, "aria-describedby": "sol-send-outcome-info" },
      "Proposal outcome unknown"),
    el("p", { id: "sol-send-outcome-info" }, PROPOSAL_UNCERTAIN),
    rowList(c, [
      { name: "amount", label: "Draft amount", value: `${draft.amount} ${NAMES[draft.asset]}` },
      { name: "recipient", label: "Draft recipient", value: draft.recipient },
    ], "send-outcome-draft"),
    el("div", { class: "row-actions" },
      el("button", { class: "btn primary", type: "button", "data-key": "sol-outcome-approvals",
        onclick: check("approvals") },
        "Open Approvals"),
      el("button", { class: "btn", type: "button", "data-key": "sol-outcome-activity",
        onclick: check("activity") },
        "Open Activity"),
      el("button", { class: "btn ghost", type: "button", "data-key": "sol-outcome-resume",
        onclick: resume },
        "Return to draft")));
}

function sameSendContext(c, opened, gid) {
  return c.opened === opened && c.gid === gid && c.host.state.gid === gid
    && !c.form.error && !c.form.uncertainDraft;
}

/** The form of a send: the asset, the Solana address of the recipient, the amount and Propose. */
export function sendForm(c, act, actions) {
  const { el } = c.host;
  const asset = c.form.asset;
  const { opened, gid } = c;
  const focusKey = `sol-send-propose:${gid}:${opened}`;
  const section = (...children) => el("div", { class: "payment-inline-form", style: GRID,
    role: "group",
    "aria-labelledby": "sol-send-title", "aria-describedby": "sol-send-public",
    "data-sol": "send-form", "data-key": SEND_KEY, tabindex: "-1" },
  el("h4", { id: "sol-send-title" }, "Send"),
  el("p", { class: "small muted", id: "sol-send-public" },
    `Solana ${c.wallet?.cluster === "devnet" ? "Devnet" : "Mainnet"}. `
    + "The recipient address and amount are public on chain."), ...children);
  if (c.form.uncertainDraft) return section(uncertainProposal(c, c.form.uncertainDraft, focusKey));
  const to = input(c, TO_KEY, { value: c.form.resumedDraft?.recipient ?? "",
    ...flagged(c, "recipient", "sol-plain-to-error") });
  // The focus goes to the amount for an error of the asset too, so the amount names that note.
  const amount = input(c, AMOUNT_KEY, { inputmode: "decimal",
    value: c.form.resumedDraft?.amount ?? "",
    ...flagged(c, "asset", "sol-plain-asset-error"),
    ...flagged(c, "amount", "sol-plain-amount-error") });
  const propose = async () => {
    if (c.form.uncertainDraft) return;
    const typed = { asset, recipient: to.value, amount: amount.value };
    const bad = formError(c, typed);
    c.form.error = bad;
    if (bad) {
      (bad.field === "recipient" ? to : amount).focus?.();
      return;
    }
    await actions.propose(typed);
    if (!sameSendContext(c, opened, gid)) return;
    // A redraw during the wait replaced these nodes, so the fields are found again by id.
    for (const id of [TO_KEY, AMOUNT_KEY]) {
      const field = document.getElementById(id);
      if (field) field.value = "";
    }
  };
  return section(assetChoice(c, actions, asset),
  el("label", { class: "field" }, el("span", {}, "To (Solana address)"), to),
  fieldError(c, "recipient", "sol-plain-to-error"),
  c.host.recipientSelect?.({ asset: NAMES[asset], network: "mainnet", type: "public",
    id: "sol-plain-saved", onSelect: (address) => {
      to.value = address;
      c.form.error = null;
      c.form.resumedDraft = null;
      to.focus?.();
    } }),
  el("label", { class: "field" }, el("span", {}, `Amount (${NAMES[asset]})`), amount),
  fieldError(c, "amount", "sol-plain-amount-error"),
  fieldError(c, "asset", "sol-plain-asset-error"),
  failure(c),
  el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "button",
    "data-key": focusKey, "data-sol": "propose", onclick: act(propose) }, "Propose send")));
}

const MOVE_KEY = "sol-move-amount";
const MOVE_NOTE = "This move is public. The chain shows the amount leaving the public address "
  + "of this wallet. After that, the SOL is private.";
/**
 * "Make private": the amount of public SOL that goes to the private balance of this wallet, and
 * Propose. It has no recipient field: each device derives the private side from its own keys.
 */
export function moveForm(c, act, actions) {
  const { el } = c.host;
  const amount = input(c, MOVE_KEY, { inputmode: "decimal",
    ...flagged(c, "asset", "sol-move-asset-error"),
    ...flagged(c, "amount", "sol-move-amount-error") });
  const propose = async () => {
    const typed = { asset: "sol", move: "private", amount: amount.value };
    c.form.error = formError(c, typed);
    if (c.form.error) return void amount.focus?.();
    await actions.propose(typed);
    const field = c.form.error ? null : document.getElementById(MOVE_KEY);
    if (field) field.value = "";
  };
  return el("div", { class: "payment-inline-form", style: GRID, role: "group",
    "aria-label": "Make SOL private", "data-sol": "move-form" },
  el("p", { class: "small muted" }, MOVE_NOTE),
  el("label", { class: "field" }, el("span", {}, "Amount (SOL)"), amount),
  fieldError(c, "amount", "sol-move-amount-error"),
  fieldError(c, "asset", "sol-move-asset-error"),
  failure(c),
  el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "button",
    "data-sol": "propose-move", onclick: act(propose) }, "Propose make private")));
}

// ── The review of one proposal ──

// The review that is open for this row and one of its seats, or null. A review of a proposal that
// the page does not hold any more is not shown: the person reviews again.
const lookFor = (c, row) => (c.look?.id === row.id && row.seats.includes(c.look.seat)
  && c.look.ss && sameProposal(c.sessions, c.look.ss) ? c.look : null);

// The sentences of the swap check of a swap deposit (approve.js): a block apart from the rows of
// the checker, which stay as the checker wrote them.
function swapPart(c, lines) {
  const { el } = c.host;
  if (!lines?.length) return null;
  return el("div", { class: "callout", "data-sol": "look-swap" }, el("strong", {}, "Swap deposit"),
    ...lines.map((line) => el("p", { class: "small" }, line)));
}

function shownReview(c, actions, look, contextId, close) {
  const { el } = c.host;
  const checked = Object.fromEntries(look.result.rows.map(r => [r.name, r.value]));
  const asset = checked.symbol === "SOL" ? "sol" : "usdc";
  return [paymentImpactView(el, { amount: checked.units, fee: checked.fee, rent: checked.rent,
    symbol: checked.symbol, decimals: asset === "sol" ? 9 : 6, feeDecimals: 9, feeSymbol: "SOL",
    feeFromWallet: false, balance: c.balances[asset],
    observedAt: c.balances.error ? null : c.balances.at,
    swapDeposit: !!look.result.swap?.length }),
    swapPart(c, look.result.swap), rowList(c, look.result.rows, "look-rows"),
    el("p", { class: "small", "data-sol": "look-signs" }, approves(look.seat)),
    look.note ? el("p", { class: "callout bad", "data-sol": "look-note" }, look.note) : null,
    el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "button",
      "data-sol": "approve", "aria-label": `Approve as device ${look.seat}`,
      "aria-describedby": contextId,
      onclick: () => actions.approve(look.id, look.seat) }, "Approve"), close)];
}

function lookBody(c, actions, look, contextId) {
  const { el } = c.host;
  const close = el("button", { class: "btn", type: "button", "data-sol": "look-close",
    "data-key": `sol-look-close-${look.id}-${look.seat}`, onclick: () => actions.close() },
      "Close");
  if (look.step === "reading") return [el("div", { class: "row-actions",
    style: "align-items:center" },
    el("p", { class: "small", "data-sol": "look-busy", id: LOOK_STATUS, role: "status" },
      BUSY.reading), close)];
  if (look.step === "shown") return shownReview(c, actions, look, contextId, close);
  const refused = look.review?.kind === "refused";
  return [...(refused ? refusalPart(c, look.review, "look")
    : [el("p", { class: "callout bad", "data-sol": "look-error" }, look.text)]),
  el("div", { class: "row-actions" }, close)];
}

function reviewContext(c) {
  const { state } = c.host;
  const publicMainnet = c.wallet?.mode === "plain" && c.wallet.label === "mainnet-plain";
  const walletName = state?.gid === c.gid ? state.g?.name : null;
  return { contextId: publicMainnet ? LOOK_CONTEXT : null, walletName };
}

function lookScreen(c, actions, look) {
  const { el } = c.host;
  const { contextId, walletName } = reviewContext(c);
  return el("div", { class: "payment-inline-form", style: GRID, role: "group",
    "aria-labelledby": "sol-look-title",
    "data-sol": "look-" + look.step, onkeydown: (ev) => ev.key === "Escape" && actions.close() },
  el("h4", { id: "sol-look-title", tabindex: "-1", "data-key": LOOK_TITLE,
    "aria-describedby": look.step === "reading" ? LOOK_STATUS : null }, "Review"),
  contextId ? el("p", { class: "small muted", id: contextId },
    el("strong", {}, walletName || "Selected wallet"),
      " · Solana Mainnet. If sent, the recipient and amount are public on Solana.") : null,
  ...lookBody(c, actions, look, contextId));
}

// ── The rows ──

function reviewButtons(c, actions, row) {
  const { el } = c.host;
  return row.seats.map((seat) => {
    const label = row.seats.length > 1 ? `Review as device ${seat}` : "Review";
    return el("button", { class: "btn sm", type: "button", "data-sol": "review-" + row.id,
      "data-key": reviewKey(row.id, seat), "aria-label": `${label}: ${row.title}`,
      onclick: () => {
        const review = actions.review(row.id, seat);
        if (c.look?.step === "reading" && c.look.id === row.id && c.look.seat === seat) {
          c.host.focusAfter?.(LOOK_TITLE, true);
        }
        return review;
      } }, label);
  });
}

function rowStateDetails(c, row) {
  const { el } = c.host;
  return [
    row.approvalCount !== null && row.approvalCount !== undefined
      ? el("p", { class: "small", "data-sol": "approvals-" + row.id },
        `${Math.min(row.approvalCount,
          c.host.state.g.t)} of ${c.host.state.g.t} approvals received.`) : null,
    row.state === "signing" ? el("p", { class: "small muted" },
      "Keep the signing devices open while they finish signing.") : null,
    row.state === "signed" ? el("p", { class: "small muted" },
      "Signing is complete. Waiting for submission to Solana.") : null,
    row.error ? el("p", { class: "small", "data-sol": "error-" + row.id }, row.error) : null,
    row.state === "unconfirmed" ? el("p", { class: "small", "data-sol": "unsure-" + row.id },
      UNSURE) : null,
  ];
}

function rowView(c, actions, row) {
  const { el } = c.host;
  const look = lookFor(c, row);
  const link = row.txId && ["sent", "chain", "unconfirmed"].includes(row.state)
    ? txLink(c, row.txId, "tx-" + row.id, `solana-explorer:${c.gid}:${row.id}:${row.txId}`) : null;
  return el("li", { class: "solana-ledger-entry", "data-sol": "proposal-" + row.id },
    el("div", { class: "solana-ledger-entry-heading" },
      el("strong", { "data-key": "solana-proposal-" + row.id, tabindex: "-1" }, row.title),
      el("span", { class: "badge " + row.tone, "data-sol": "state-" + row.id }, row.word)),
    el("p", { class: "small muted" }, "Solana Mainnet · Proposed by device " + row.by),
    ...rowStateDetails(c, row),
    link || !look && row.seats.length ? el("div", { class: "row-actions" },
      ...(look ? [] : reviewButtons(c, actions, row)), link) : null,
    look ? lookScreen(c, actions, look) : null);
}

function sendReadNotes(rows) {
  const incomplete = rows.length ? " The list may be incomplete." : "";
  return {
    reading: "Reading public Solana sends…" + incomplete,
    checking: "Checking public Solana sends…" + incomplete,
    failed: "Public Solana sends could not be read. "
      + (rows.length ? "Showing previously checked sends. The list may be incomplete. " : "")
      + "Check again after reconnecting before proposing another payment.",
    ready: rows.length ? null : "No checked public Solana sends.",
  };
}

/** The sends: the open ones first, the ended ones in a closed details element. */
export function sendList(c, actions) {
  const { el } = c.host;
  const rows = rowsOf(c);
  const read = proposalReadState({ failed: c.sessionsFailed, loaded: c.loaded?.[SESSIONS],
    checking: c.sessWait > 0 });
  const notes = sendReadNotes(rows);
  const open = rows.filter((row) => !row.ended);
  const ended = rows.filter((row) => row.ended);
  const finishedKey = "solana-finished:" + c.gid;
  const list = (some) => el("ul", { class: "list" },
    ...some.map((row) => rowView(c, actions, row)));
  return el("div", { style: GRID, "data-sol": "proposals" },
    el("h4", { id: PROPOSALS_KEY, tabindex: "-1", "data-key": PROPOSALS_KEY }, "Sends"),
    notes[read] ? el("p", { class: "small " + (read === "failed" ? "callout warn" : "muted"),
      role: "status", "data-sol": "send-list-read" }, notes[read]) : null,
    open.some(row => ["mine", "collecting"].includes(row.state)) ? el("p", { class: "small muted" },
      c.host.state.g.t === 1 ? "Review the request in Approvals on any one signing device."
        : "On another signing device, open this wallet and choose Approvals to review the " +
          "request.") : null,
    open.length ? list(open) : null,
    ended.length ? el("details", { "data-disclosure-key": finishedKey },
      el("summary", { "data-key": finishedKey }, `Finished (${ended.length})`),
      list(ended)) : null);
}
