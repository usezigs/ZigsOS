// Payment requests: logic, card and form.
import { memoShown, zatText } from "./payees.js";
import { checkText } from "./chat.js";
import {
  cardState, payeeBlocker, payeeRows, quoted, readRequest, REQUEST_NET, requestNote, requestPayees,
  requestProblem, requestUri, WALLET_NET,
} from "./requests.js";
import { busy, ready, state, ui } from "./app-state.js";
import { S, short } from "./app-kit.js";
import { Z } from "./app-engine.js";
import { chats, mySeatSecrets } from "./app-keystore.js";
import {
  curNet, MAINNET_ON, netName, netOf, NETWORKS,
} from "./app-chain.js";
import { closeSession, openGroup, openSession } from "./app-groups.js";
import { openChat } from "./app-links.js";
import { openContact, personal } from "./app-account.js";
import {
  act, copyBtn, el, groupName, guard, memoRow, money, netBadge, normalized, payeeNormalized,
} from "./app-dom.js";
import { myVerified } from "./app-dkg.js";
import { moveAddress, sendBlocker } from "./app-payments.js";
import { seatPicker, TRUST } from "./app-thread.js";
import { focusAfter, messagingAccountScope, render } from "./app-loop.js";
import { openSend } from "./app-send.js";

// A message or a memo whose whole text is a ZIP 321 URI shows as a card (web/requests.js). The
// engine reads the URI. "Review in Send" fills the Send form and sends nothing.
const parsedRequests = new Map();   // "net\nuri" -> { out } or { err }; bounded

function parseCached(uri, net) {
  const key = net + "\n" + uri;
  let hit = parsedRequests.get(key);
  if (!hit) {
    if (parsedRequests.size >= 500) parsedRequests.clear();
    try { hit = { out: Z.parseRequest(uri, net) }; } catch (e) {
      hit = { err: e.message || String(e) };
    }
    parsedRequests.set(key, hit);
  }
  if (hit.err !== undefined) throw new Error(hit.err);
  return hit.out;
}

// A wallet reads a request for its own network, and so does the personal account (`network`). A
// chat has no wallet, so it tries both; while MAINNET_ON is false it tries testnet only (M1). A
// mainnet wallet or account made before still reads its own requests (owner decision D3).
const chatNets = () => (MAINNET_ON ? ["test", "main"] : ["test"]);
const requestNets = (dm, network) => network ? [REQUEST_NET[network]]
  : dm ? chatNets() : [REQUEST_NET[netName(state.g)]];
const requestEnv = (dm, network) => ({
  nets: requestNets(dm, network),
  parse: parseCached, blocker: (to) => payeeBlocker(to, payeeNormalized),
});

// The request in `text`, or null for plain text. Until the engine loads, a request shows as text.
// The page asks for every message on every draw, so plain text must cost no engine call.
export const requestOf = (text, dm, network) =>
  Z && requestUri(text) ? readRequest(text, requestEnv(dm, network)) : null;

// Wallets where this browser holds a key share. A wallet that moved or has no address is left out.
const seatWallets = () => state.groups.filter((g) => !g.unreadable && !g.movedTo && ready[g.id]
  && mySeatSecrets(g.id).some(([, s]) => s.keyPackage));
export const proposeWallets = (net) => seatWallets().filter((g) => netName(g) === WALLET_NET[net]);

function requestTotal(req) {
  if (req.total != null) return money(req.total);
  const all = req.open === req.payees.length;
  const words = all ? "The payer chooses the amount" : "The payer chooses some amounts";
  return el("span", { class: "small muted" }, words);
}

// Keep the card compact. The copy disclosure shows the full, unchecked sender text.
function requestClaims(p, format = quoted) {
  const rows = [["Name", format(p.label)], ["Message", format(p.message)]].filter((r) => r[1]);
  if (!rows.length) return null;
  return el("div", { class: "req-claims" },
    el("span", { class: "small faint" }, "From the request, not checked"),
    rows.map(([label, text]) => memoRow(label, text)));
}

function requestPayee(p) {
  return el("div", { class: "payee-item" },
    el("div", { class: "payee" }, el("span", { class: "hex" }, short(p.to, 12)),
      el("span", { class: "payee-end" }, p.amount == null
        ? el("span", { class: "small muted" }, "The payer chooses the amount") : money(p.amount))),
    requestClaims(p),
    p.memo ? memoRow("Memo", p.memo) : null);
}

function requestError(req) {
  return el("div", { class: "to-box req-card" },
    el("span", { class: "label" }, "Payment request"),
    el("div", { class: "callout bad" }, requestProblem(req.error)),
    el("p", { class: "msg-text small faint" }, memoShown(req.uri)));
}

const PAYS_OWN = "This request pays each wallet that you could propose it from. "
  + "A wallet cannot pay itself.";

// The checked addresses that the payees of a request name. A wallet cannot pay itself.
const paidBy = (req) => new Set(req.payees.map((p) => normalized(p.to)));

// The person picks the wallet to propose from: a wallet of the request's network where this
// browser holds a key share, and that the request does not pay. Returns { select, why }; `select`
// is null when there is none.
function walletPicker(req, id, paid) {
  const held = proposeWallets(req.net);
  if (!held.length) {
    return { select: null,
      why: "This browser holds no device of a " + WALLET_NET[req.net] + " wallet." };
  }
  const wallets = held.filter((g) => !paid.has(normalized(moveAddress(g.id))));
  if (!wallets.length) return { select: null, why: PAYS_OWN };
  const options = wallets.map((g) => el("option", { value: g.id },
    g.name + " (" + netOf(g).label + ")"));
  const select = el("select", {
    class: "input", id: "req-wallet-" + id, "aria-label": "Wallet for this payment",
  }, options);
  return { select, why: "" };
}

// Which wallet "Review in Send" selects. In a room it is the open wallet, unless it pays that
// wallet. In a chat, and for a request that pays the open wallet, the person picks a wallet.
function proposeSource(req, o) {
  const paid = paidBy(req);
  const paysOpen = !o.dm && !!state.wallet && paid.has(normalized(state.wallet.address));
  if (o.dm || paysOpen) return walletPicker(req, o.id, paid);
  return { select: null, why: sendBlocker() || "" };
}

function copyPreview(req, id) {
  const preview = el("details", { class: "req-preview", "data-disclosure-key": "copy-request-" + id },
    el("summary", {}, "What gets copied?"),
    el("p", { class: "small muted" }, "Anyone with the link can read the addresses, amounts, "
      + "memos and any names or messages in the request. Your local sender and signature "
      + "labels stay here."),
    req.payees.map((p, i) => el("div", { class: "payee-item" },
      memoRow("Recipient " + (i + 1), p.to),
      memoRow("Amount", p.amount == null ? "Payer chooses" : zatText(p.amount) + " ZEC"),
      requestClaims(p, memoShown),
      p.memo ? memoRow("Memo", p.memo) : null)));
  const fallback = () => {
    preview.open = true;
    const link = el("textarea", { class: "input", readonly: true, "aria-label": "Request link" });
    link.value = req.uri;
    preview.querySelector("textarea")?.remove();
    preview.append(link);
    link.focus();
    link.select();
  };
  return { preview, button: copyBtn(req.uri, "Copy request", "btn sm", fallback) };
}

function reviewReason(req, o, why) {
  if (!why) return null;
  const help = req.blocker ? " Ask the sender for a new request with a supported address."
    : o.verdict === "wait" ? " Review will be available after the check if the wallet can pay."
      : " Check the paying wallet’s network, address and available balance.";
  return el("p", { id: "req-why-" + o.id, class: "small muted", tabindex: "0" }, why + help);
}

function reviewFromWallet(req, o, select) {
  if (!select) return proposeRequest(req, o, state.gid);
  const paid = paidBy(req);
  const chosen = proposeWallets(req.net).find(g => g.id === select.value);
  if (!chosen || paid.has(normalized(moveAddress(chosen.id)))) {
    select.setCustomValidity("Choose an available wallet on the request’s network.");
    select.reportValidity();
    select.addEventListener("input", () => select.setCustomValidity(""), { once: true });
    return;
  }
  proposeRequest(req, o, chosen.id);
}

// `o`: id (of the message), name (of the sender), verdict (the sender check, or "memo"), dm, and
// mine (the message is from this browser).
export function requestCard(req, o) {
  if (req.error) return requestError(req);
  const { select, why: where } = proposeSource(req, o);
  const copy = copyPreview(req, o.id);
  const st = cardState(req, o.verdict, where), [cls, mark] = TRUST[o.verdict];
  return el("div", { class: "to-box req-card" },
    el("div", { class: "card-head" },
      el("span", { class: "req-title" }, el("span", { class: "label" }, "Payment request"),
        o.dm ? netBadge({ network: WALLET_NET[req.net] }) : null),
      requestTotal(req)),
    req.payees.map((p) => guard(requestPayee, p)),
    !req.blocker && req.payees.some((p) => !normalized(p.to))
      ? el("p", { class: "small muted" }, "Public Zcash recipients and their amounts are visible on chain.") : null,
    el("div", { class: "memo-line" }, el("span", { class: "label" }, "From"),
      el("span", { class: "memo-text" }, o.name, " · ",
        el("span", { class: "vmark " + cls }, mark))),
    st.warning ? el("div", { class: "callout bad" }, st.warning) : null,
    copy.preview,
    select ? el("p", { class: "small muted" }, "Review opens the selected wallet. "
      + "Cancel in Send to return here. Payment still requires approval.") : null,
    reviewReason(req, o, st.why),
    el("div", { class: "req-actions" }, select,
      el("button", {
        class: "btn primary sm", type: "button", disabled: !!st.why,
        "data-key": "req-review-" + o.id,
        "aria-describedby": st.why ? "req-why-" + o.id : null,
        onclick: () => reviewFromWallet(req, o, select),
      }, "Review in Send"),
      copy.button));
}

function requestReturn(id) {
  if (!id) return null;
  const { gid, sid, cid, contact } = state, tab = ui.tab;
  const account = contact != null && messagingAccountScope();
  return () => {
    if (cid && chats.list[cid]) openChat(cid);
    else if (account && messagingAccountScope() === account
      && personal?.contacts.some(c => c.index === contact)) openContact(contact);
    else if (gid && state.groups.some(g => g.id === gid)) {
      if (gid !== state.gid) openGroup(gid);
      if (sid) openSession(sid);
    } else return;
    ui.tab = tab;
    focusAfter("req-review-" + id, true, { fallback: "messages-thread-title", scroll: true });
  };
}

// Opens the Send form with the payees of a request. The normal checks and approvals apply. The
// note names the sender only when the sender is verified (see requestNote).
export function proposeRequest(req, o, gid) {
  ui.pay = payeeRows(req.payees, () => ++ui.payKey);
  const room = o.dm || gid === state.gid ? "" : groupName(state.gid);
  ui.note = requestNote(o.name, o.verdict, { mine: o.mine, room });
  ui.listError = ""; ui.priority = false; ui.after = null;
  openSend({ sendFor: gid, requestReturn: requestReturn(o.id) });
  if (gid === state.gid) { closeSession(); render(); return; }
  ui.tab = "overview";
  openGroup(gid);
}

// What the "Request a payment" form of a composer needs: the wallets that can receive, and why not.
function roomRequestWhy() {
  if (!state.wallet) return "The wallet address is not ready yet.";
  if (state.g.movedTo) {
    return "Change devices replaces this wallet with " + groupName(state.g.movedTo)
      + ". Ask for payments to the new wallet.";
  }
  return myVerified() ? "" : "Your device is still checking the wallet address.";
}

// In a wallet room, the request pays the open wallet. Only the wallet thread offers it.
export const roomRequest = () => ({
  why: roomRequestWhy,
  addressCheck: () => !state.g.movedTo && !myVerified(),
  choices: () => roomRequestWhy() ? []
    : [{ id: state.gid, name: state.g.name, address: state.wallet.address,
      net: netName(state.g) }],
  fine: "Every device of this wallet, and anyone else who has the invite link, can read the "
    + "request.",
});

// In a direct chat, the person picks one of their wallets. The address is the one that this
// browser's own device checked, never the store's copy.
export const chatRequest = () => ({
  why: () => dmChoices().length ? "" : "This browser holds no device of a wallet that can receive "
    + "a request. A wallet needs a checked address.",
  choices: dmChoices,
  fine: "Your contact, and anyone else who has the contact link, can read the address, the "
    + "amount and the memo of this request.",
});

export function dmChoices() {
  return seatWallets().flatMap((g) => {
    const address = moveAddress(g.id);
    return address ? [{ id: g.id, name: g.name, address, net: netName(g) }] : [];
  });
}

// The wallet that the request pays: a choice in a chat, the open wallet in a room. The form holds
// the id of the wallet, never a position in the list, because the list can change while the person
// types. A single wallet has a hidden field, so submitRequest checks it in the same way.
const MISSING_WALLET_MSG = "The selected wallet is no longer available with the same address "
  + "and network. Choose again and check the destination.";
let requestFormSeq = 0;
let selectedTarget = null;

export function openRequestForm(kind) {
  ui.request = kind || null;
  ui.requestInstance = kind ? ++requestFormSeq : 0;
  selectedTarget = null;
}

export function closeRequestForm() {
  ui.request = null;
  ui.requestInstance = 0;
  selectedTarget = null;
}

function requestTarget(choices, kind, selected, droppedPrevious, onPick) {
  const label = (c) => c.name + " (" + NETWORKS[c.net].label + ")";
  if (choices.length > 1 || (choices.length === 1 && droppedPrevious)) {
    const options = choices.map((c) => el("option", { value: c.id }, label(c)));
    const hint = el("span", { class: droppedPrevious ? "hint bad" : "hint" },
      droppedPrevious ? MISSING_WALLET_MSG : "");
    const select = el("select", {
      class: "input", "data-key": "req-to-" + kind, name: "to", oninput: onPick, onchange: onPick,
      ...(droppedPrevious ? { "aria-invalid": "true" } : {}),
    }, options);
    if (droppedPrevious) { select.selectedIndex = -1; select.value = ""; }
    else if (selected) select.value = selected.id;
    return {
      node: el("label", { class: "field" }, el("span", {}, "Pay to"), select, hint),
      select, hint,
    };
  }
  if (!choices.length) return { node: el("p", { class: "small muted" }), select: null, hint: null };
  return {
    node: [el("p", { class: "small muted" }, "Pays to " + label(choices[0])),
      el("input", { type: "hidden", name: "to", value: choices[0].id })],
    select: null, hint: null,
  };
}

function sameDestination(a, b) {
  return a.id === b.id && a.net === b.net && a.address === b.address;
}

function receivingWallet(kind, choices, submit, disabled) {
  const instance = ui.requestInstance || 0;
  // Keep the selection here, outside generic id-based form restoration. A changed
  // address under the same wallet id requires a fresh, deliberate choice.
  const previous = selectedTarget?.kind === kind && selectedTarget.instance === instance;
  const selected = previous
    ? choices.find(c => selectedTarget.choice && sameDestination(c, selectedTarget.choice))
    : choices[0];
  const dropped = previous && !selected;
  const destination = el("p", { class: "small req-destination", role: "status" });
  const show = choice => {
    if (choice || previous) {
      selectedTarget = { kind, instance, choice: choice && { ...choice } };
    }
    destination.textContent = choice ? NETWORKS[choice.net].label + " · " + choice.address : "";
    submit.disabled = disabled || !choice;
  };
  const sync = () => {
    const choice = choices.find(c => c.id === target.select.value);
    show(choice);
    target.hint.textContent = choice ? "" : MISSING_WALLET_MSG;
    target.hint.className = choice ? "hint" : "hint bad";
    target.select.setAttribute("aria-invalid", String(!choice));
  };
  const target = requestTarget(choices, kind, selected, dropped, sync);
  show(selected);
  return [target.node, destination].flat();
}

function requestAmount(kind, amount) {
  const mode = el("select", { id: "req-mode-" + kind, class: "input", name: "amountMode" },
    el("option", { value: "fixed" }, "I set the amount"),
    el("option", { value: "open" }, "The payer chooses the amount"));
  const sync = () => {
    amount.disabled = mode.value === "open";
    amount.required = !amount.disabled;
    if (amount.disabled) amount.value = "";
  };
  sync();
  mode.addEventListener("input", sync);
  mode.addEventListener("change", sync);
  return el("label", { class: "field" }, el("span", {}, "Who sets the amount?"), mode);
}

export function requestForm(o) {
  const choices = o.request.choices(), why = o.request.why(), sending = busy.has(o.key);
  const instance = ui.requestInstance || 0;
  const draft = o.kind + "-" + instance;
  const field = (label, input, hint) => el("label", { class: "field" }, el("span", {}, label),
    input, el("span", { class: "hint", id: input.id + "-hint" }, hint));
  const text = (id, extra) => el("input", {
    class: "input", id: id + draft, type: "text", autocomplete: "off",
    "aria-describedby": id + draft + "-hint", ...extra,
  });
  const baseDisabled = !Z || !!why || !choices.length || sending;
  const submitBtn = el("button", {
    class: "btn primary", type: "submit", disabled: baseDisabled,
  }, sending ? "Sending…" : "Send request");
  const amount = text("req-amt-", {
    name: "amt", inputmode: "decimal", placeholder: "0.00", "aria-label": "Amount in ZEC",
  });
  return el("form", {
    class: "composer req-form",
    "data-request-instance": String(instance),
    onsubmit: act((ev) => submitRequest(ev.target, o)),
  },
  el("h3", { "data-key": "request-title", tabindex: "-1" }, "Request a payment"),
  why ? el("p", { class: "hint bad" }, why) : null,
  why && o.request.addressCheck?.() ? el("button", { class: "btn sm", type: "button",
    onclick: () => {
      ui.settingsNavOpen = true;
      ui.tab = "recovery";
      focusAfter("security-signers", true, { fallback: "guided-setup", scroll: true });
      render();
    } }, "Review address checks") : null,
  ...receivingWallet(o.kind, choices, submitBtn, baseDisabled),
  el("p", { class: "small muted" }, "The payer reviews "
    + "the details before deciding to pay."),
  requestAmount(draft, amount),
  field("Amount in ZEC", amount, "Choose who sets the amount above."),
  field("Memo (optional)", text("req-memo-", { name: "memo", "aria-label": "Memo (optional)" }),
    "The payer can send this memo with the payment."),
  el("div", { class: "composer-row" }, seatPicker(o, "req-as-" + draft),
    el("button", {
      class: "btn", type: "button", onclick: () => {
        closeRequestForm();
        focusAfter("actions-" + o.kind, true, { scroll: true });
        render();
      },
    }, "Cancel"),
    submitBtn),
  el("p", { class: "small faint" }, o.request.fine));
}

// The wallet that the person chose, found by its id in the list as it is now.
function chosenWallet(form, o) {
  const id = form.elements.to ? form.elements.to.value : "";
  const choice = o.request.choices().find((c) => c.id === id);
  if (!choice) throw new Error(o.request.why() || "Choose a wallet again.");
  if (form.elements.amountMode && (!selectedTarget?.choice || selectedTarget.kind !== o.kind
    || selectedTarget.instance !== Number(form.dataset.requestInstance)
    || !sameDestination(choice, selectedTarget.choice))) throw new Error(MISSING_WALLET_MSG);
  return choice;
}

export async function submitRequest(form, o) {
  if (busy.has(o.key)) return;
  const originKind = o.kind ?? ui.request;
  const rawInst = form?.dataset?.requestInstance ?? form?.getAttribute?.("data-request-instance");
  const originInstance = rawInst !== undefined && rawInst !== null
    ? Number(rawInst) : (ui.requestInstance || 0);
  const choice = chosenWallet(form, o);
  const mode = form.elements.amountMode?.value;
  const amount = mode === "open" ? "" : form.elements.amt.value;
  if (mode === "fixed" && !amount.trim()) throw new Error("Enter the requested amount in ZEC.");
  const made = requestPayees(choice.address, amount, form.elements.memo.value);
  if (made.error) throw new Error(made.error);
  const r = checkText(Z.makeRequest(S(made.payees), REQUEST_NET[choice.net]));
  if (r.error) throw new Error(r.error);
  busy.add(o.key); render();
  try {
    await o.send(r.text, form.elements.as ? Number(form.elements.as.value) : o.seats[0]);
    if (ui.request === originKind && (ui.requestInstance || 0) === originInstance) {
      closeRequestForm();
    }
  } finally { busy.delete(o.key); }
}
