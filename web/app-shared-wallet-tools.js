import { clearBadBanner, ready, showError, state, ui } from "./app-state.js";
import { act, announce, copyBtn, el, emptyPanel, errorPanel, normalized, qrBox, stateSkeleton } from "./app-dom.js";
import { focusAfter, render } from "./app-loop.js";
import { Z } from "./app-engine.js";
import { curChain, netName, netOf, readsMemos } from "./app-chain.js";
import { openGroup, openSession, sdb } from "./app-groups.js";
import { openSend } from "./app-send.js";
import { reopenIntentProposal } from "./app-payments.js";
import { lockedVault } from "./app-keystore.js";
import { myVerified } from "./app-dkg.js";
import { displayToAtomic, formatAtomic } from "./business-operations-model.js";
import {
  androidPaymentRequestIntent, decodePaymentRequest, encodePaymentRequest, paymentRequestStatus,
  requestProposalId,
} from "./payment-request-model.js";
import { visibilityPreview } from "./visibility-model.js";
import { planRandomId } from "./app-plan-state.js";
import { proNotice, proToolAllowed } from "./app-plans-view.js";

const requests = new Map(), forms = new Map(), requestReads = new Map();
const READ_FAILED = "Saved requests could not be loaded. Try again.";
let incomingRequest = null, requestError = "", pendingRequestFocus = false;
let requestGeneration = 0;
let requestReview = null;
export function clearSharedWalletTools() {
  for (const read of requestReads.values()) read.cancel?.();
  requestReads.clear();
  requestGeneration++; requests.clear(); forms.clear(); incomingRequest = null; requestError = "";
  pendingRequestFocus = false; requestReview = null;
}

function sameRequestReview({ request, gid, address }) {
  return !lockedVault && !ui.menu && ui.tab === "requests" && incomingRequest === request && state.gid === gid
    && !!state.wallet && state.wallet.address === address && netName(state.g) === request.network;
}

export function keepRequestReviewScoped() {
  if (requestReview && !sameRequestReview(requestReview)) requestReview = null;
}
export const isSharedWalletTab = (tab) => ["manual-batch", "requests"].includes(tab);
export function routePaymentRequest() {
  if (!location.hash.startsWith("#request/")) return false;
  try { incomingRequest = decodePaymentRequest(location.hash.slice(9)); requestError = ""; }
  catch (error) { incomingRequest = null; requestError = error.message; }
  ui.tab = "requests";
  pendingRequestFocus = true;
  history.replaceState(null, "", "#"); render(); return true;
}
export function routeVisibilityPanel(route, action = "payment", scope = "send-review") {
  const choices = [["outside", "Outside observers"], ["recipient", "Recipient"],
    ["wallet-members", "Wallet members"], ["provider", "Service providers"]];
  // Carry the choice only across a redraw of this panel, wallet, and route.
  const key = ["visibility-audience", state.gid || "none", netName(state.g), scope, route].join(":");
  const previous = document.getElementById(key)?.value;
  const audience = choices.find(([value]) => previous === value)?.[0] || "outside";
  const preview = visibilityPreview({ route, audience, action });
  const entries = (visible) => visible.map((copy) => el("li", {}, copy));
  const list = el("ul", {}, entries(preview.visible));
  const status = el("span", { class: "sr-only", role: "status" });
  const select = el("select", { id: key, class: "input", "data-key": key,
    onchange: (event) => {
      const { value, selectedOptions } = event.target;
      const { visible } = visibilityPreview({ route, audience: value, action });
      list.replaceChildren(...entries(visible));
      status.textContent = selectedOptions[0].textContent + ". " + visible[0]
        + (visible.length > 1 ? ". More details below." : ".");
    } },
  choices.map(([value, label]) => el("option", { value, selected: value === audience }, label)));
  return el("section", { class: "business-section visibility-preview" },
    el("h3", {}, "Visibility preview"), el("label", { class: "field" }, el("span", {}, "Audience"), select),
    el("p", { class: "small" }, preview.label), status, list, el("p", { class: "small muted" }, preview.notice));
}
function readRequests(walletId) {
  if (ui.tab !== "requests" || state.gid !== walletId || requestReads.get(walletId)?.loading) return;
  let stop;
  const read = { loading: true, cancel: () => queueMicrotask(() => stop?.()) };
  requestReads.set(walletId, read);
  render();
  // A cached snapshot can arrive before the store returns its unsubscribe handle.
  const finish = (snapshot) => {
    if (requestReads.get(walletId) !== read) return;
    const rows = snapshot?.docs.map((doc) => doc.data());
    read.cancel();
    requestReads.set(walletId, { failed: !snapshot });
    if (rows) requests.set(walletId, rows);
    if (ui.tab === "requests" && state.gid === walletId) {
      const message = !snapshot ? READ_FAILED : rows.length ? "Saved requests loaded." : "No saved requests for this wallet.";
      announce(message);
    }
    render();
  };
  try {
    stop = sdb.collection(`groups/${walletId}/payment-requests`).onSnapshot(finish, () => finish(null));
  } catch { finish(null); }
}
export function sharedWalletToolsView() {
  const title = ui.tab === "manual-batch" ? "Manual batch payments" : "Payment requests";
  const panel = "panel-" + ui.tab;
  const root = el("section", { class: "page business-workspace", id: panel, "data-key": panel, tabindex: "-1" },
    el("header", { class: "business-page-title" }, el("h1", {}, title)));
  if (ui.tab === "manual-batch") {
    root.append(el("div", { class: "business-content" }, el("p", {}, "Add up to eight shielded Zcash recipients. Review the amounts and network fee, then request wallet approvals."),
      proToolAllowed("batch.create") ? el("button", { class: "btn primary", type: "button", disabled: !state.wallet,
        onclick: () => { ui.pay = null; ui.note = ""; openSend({ manualBatch: true, sendFor: null }); render(); } }, "Prepare manual batch")
        : proNotice("batch.create", { kept: "Batches already waiting for approval can still be approved and sent." }),
      routeVisibilityPanel("zec-shielded", "payment", "manual-batch")));
    return root;
  }
  if (pendingRequestFocus) {
    pendingRequestFocus = false;
    focusAfter(incomingRequest ? "incoming-request-title" : "panel-requests", true, { scroll: true });
  }
  if (requestError) root.append(el("p", { class: "callout bad", role: "alert" },
    requestError + " Ask the sender for a new link and check the payment details before continuing."));
  if (incomingRequest) root.append(incomingRequestView(incomingRequest));
  if (!state.wallet) { root.append(el("p", {}, "Select a wallet to create and track its requests. Opening a request never authorizes a transfer.")); return root; }
  const id = state.gid;
  if (!forms.has(id)) forms.set(id, { amount: "", audienceConfirmed: false });
  const form = forms.get(id);
  const create = act(async () => {
    const generation = requestGeneration;
    if (!form.audienceConfirmed) throw new Error("Review the fields visible to anyone receiving the link before sharing.");
    if (!myVerified() || !Z || !normalized(state.wallet.address)) throw new Error("Finish checking this wallet's address before creating a request.");
    const request = { version: 1, id: form.requestId || planRandomId(), asset: "ZEC", route: "zec-shielded",
      network: netName(state.g), address: state.wallet.address, amountAtomic: displayToAtomic(form.amount, "ZEC") };
    request.memo = "Zigs request " + request.id;
    form.requestId = request.id;
    // Validate through the wallet engine too; the encoded request is never an authorization.
    Z.makeRequest(JSON.stringify([{ to: request.address, amount: Number(request.amountAtomic), memo: request.memo }]), request.network === "mainnet" ? "main" : "test");
    await sdb.doc(`groups/${id}/payment-requests/${request.id}`).set(request);
    if (generation !== requestGeneration) return;
    requests.set(id, [request, ...(requests.get(id) || []).filter((old) => old.id !== request.id)]);
    form.requestId = null; render();
  });
  root.append(el("div", { class: "live-business-grid request-workspace-grid" }, el("section", { class: "business-content", "aria-labelledby": "create-request-title" },
    el("h2", { id: "create-request-title" }, "Create a shielded Zcash request"),
    el("p", {}, "Receive in ", el("strong", {}, state.g.name), " · Zcash " + netOf(state.g).label),
    el("p", { class: "addr-full" }, state.wallet.address),
    el("label", { class: "field" }, el("span", {}, "Amount in ZEC"), el("input", { id: "request-amount", class: "input", inputmode: "decimal", value: form.amount,
      oninput: (event) => { form.amount = event.target.value; if (form.audienceConfirmed) { form.audienceConfirmed = false; render(); } } })),
    el("p", { class: "small muted" }, "Anyone with the link or QR can read its ZEC amount, shielded receiving address, network, and request reference. Wallet members can read its record. Never include a secret or wallet invite link."),
    routeVisibilityPanel("zec-shielded", "request", "request-composer"),
    el("label", { class: "ack" }, el("input", { type: "checkbox", checked: form.audienceConfirmed,
      onchange: (event) => { form.audienceConfirmed = event.target.checked; render(); } }), "I reviewed the fields visible before sharing"),
    el("button", { class: "btn primary", type: "button", disabled: !form.audienceConfirmed, onclick: create }, "Create request link and QR")),
    savedRequestsView(id)));
  return root;
}
function savedRequestsView(id) {
  const read = requestReads.get(id), rows = requests.get(id) || [];
  const memoReading = readsMemos(id);
  const label = read?.failed ? "Retry loading requests" : read || rows.length ? "Refresh saved requests" : "Load saved requests";
  const retry = el("button", { class: "btn", type: "button", "data-key": "saved-requests-" + id,
    "aria-disabled": read?.loading ? "true" : null, onclick: () => readRequests(id) }, label);
  const empty = read && !read.loading && !read.failed && !rows.length;
  return el("section", { class: "business-content", "aria-labelledby": "saved-requests-title" },
    el("h2", { id: "saved-requests-title" }, "Saved requests"),
    read?.failed ? errorPanel({ title: "Saved requests could not be loaded", action: retry }) : retry,
    read?.loading ? stateSkeleton("activity", "Loading saved requests…") : null,
    empty ? emptyPanel({ art: "wallet", title: "No payment requests",
      help: "Ask someone to pay you with a link or QR code.",
      action: el("button", { class: "btn", type: "button",
        onclick: () => document.getElementById("request-amount")?.focus() }, "Create request"),
    }) : null,
    rows.length && !memoReading ? el("p", { class: "small muted" }, "Request matching needs the payment memo. Enable memo retrieval in Settings to check requests.") : null,
    ...rows.map((request) => savedRequestView(request, memoReading)));
}
function savedRequestView(request, memoReading) {
  const chain = curChain();
  const current = memoReading && !!chain?.bal && !chain?.error && Date.now() - (chain?.balAt || 0) < 60000;
  const value = paymentRequestStatus(request, chain?.received || [], { current });
  const status = !memoReading ? "Payment status unavailable while memo retrieval is off."
    : value.status === "paid" ? "Already fulfilled · " + value.message : value.message;
  const link = location.origin + location.pathname + "#request/" + encodePaymentRequest(request);
  let qr;
  try { qr = qrBox(link, "Payment request QR", 260); }
  catch { qr = el("p", { class: "small muted" }, "This request exceeds QR capacity. Share the full link instead."); }
  const gid = state.gid, key = "request-link-" + gid + "-" + request.id;
  const field = el("textarea", { id: key, class: "input mono", readonly: true, rows: "3", "data-key": key }, link);
  const disclosure = el("details", { class: "qr-toggle request-link", "data-disclosure-key": key },
    el("summary", {}, "Show full link"), el("label", { class: "field" }, el("span", {}, "Full request link"), field));
  const showLink = () => {
    if (ui.tab !== "requests" || state.gid !== gid) return;
    const current = document.getElementById(key), details = current?.closest("details");
    if (!details) return;
    details.open = true; current.focus(); current.select();
  };
  return el("section", { class: "business-section" }, el("h3", {}, formatAtomic(request.amountAtomic, "ZEC") + " ZEC request"),
    el("p", { role: "status" }, status),
    value.settlementId ? el("p", { class: "hex" }, value.settlementId) : null,
    qr, copyBtn(link, "Copy request link", "btn sm", showLink), disclosure,
    el("p", { class: "small muted" }, "The QR and copied link contain the same request. Opening either sends no payment."));
}
function canChooseRequestWallet(wallet, network) {
  return wallet.id !== state.gid && netName(wallet) === network
    && !wallet.unreadable && !wallet.movedTo && ready[wallet.id] !== false;
}

function requestPayerView(request, canReview) {
  const payer = state.g || state.groups.find((wallet) => wallet.id === state.gid);
  const network = "Zcash " + netOf(request).label;
  const choices = state.groups.filter((wallet) => canChooseRequestWallet(wallet, request.network));
  let status = "";
  if (!canReview) {
    if (payer && netName(payer) === request.network) {
      status = payer.unreadable || payer.movedTo || ready[payer.id] === false
        ? "This wallet is unavailable for review."
        : "Waiting for wallet details before you can review this request.";
    } else {
      status = choices.length ? "Choose a " + network + " wallet to review this request."
        : "No available " + network + " wallet was found in this browser.";
    }
  }
  return el("section", { class: "business-section", "aria-labelledby": "request-payer-title" },
    el("h3", { id: "request-payer-title", "data-key": "request-payer-title", tabindex: "-1" }, "Payer wallet"),
    el("p", {}, payer ? payer.name + " · Zcash " + netOf(payer).label : "No wallet selected"),
    status ? el("p", { class: "small muted" }, status) : null,
    choices.map((wallet) => el("button", { class: "btn", type: "button", "data-key": "request-wallet-" + wallet.id,
      onclick: () => {
        const selected = state.groups.find((group) => group.id === wallet.id);
        if (ui.tab !== "requests" || incomingRequest !== request
          || !selected || !canChooseRequestWallet(selected, request.network)) return;
        focusAfter("request-payer-title", true, { scroll: true });
        openGroup(selected.id);
      } }, "Open " + wallet.name)));
}

const REQUEST_READING = "Looking for an existing proposal…";

async function reviewIncomingRequest(request) {
  const review = { request, gid: state.gid, address: state.wallet?.address };
  if (requestReview || !sameRequestReview(review)) return;
  requestReview = review;
  const current = () => requestReview === review && sameRequestReview(review);
  announce(REQUEST_READING);
  render();
  try {
    if (!normalized(request.address)) throw new Error("This shielded destination is invalid for the selected network.");
    const proposalId = await requestProposalId(request, review.gid);
    if (!current()) return;
    const payees = [{ to: request.address, amount: Number(request.amountAtomic), memo: request.memo }];
    // Only Requests supplies a scoped opener. Publishing retains its existing path.
    const opened = await reopenIntentProposal(review.gid, proposalId, payees, id => {
      if (current()) openSession(id);
    });
    if (!current()) return;
    if (!opened) {
      ui.pay = [{ k: ++ui.payKey, to: request.address, amt: formatAtomic(request.amountAtomic, "ZEC"), memo: request.memo }];
      ui.note = "Payment request " + request.id;
      openSend({ sendFor: review.gid, requestPayment: { request, walletId: review.gid, proposalId } });
    }
    clearBadBanner();
  } catch (error) {
    if (current() && !error.shown) showError(error);
  } finally {
    if (requestReview === review) { requestReview = null; render(); }
  }
}

function incomingRequestView(request) {
  const canReview = !!state.wallet && netName(state.g) === request.network;
  const reading = requestReview?.request === request;
  return el("section", { class: "business-content", "aria-labelledby": "incoming-request-title" },
    el("h2", { id: "incoming-request-title", "data-key": "incoming-request-title", tabindex: "-1" }, "Received payment request"),
    el("p", {}, formatAtomic(request.amountAtomic, "ZEC") + " ZEC · Private Zcash · " + netOf(request).label),
    el("p", { class: "hex" }, request.address),
    el("p", { class: "small muted" }, "Confirm the sender through a trusted channel. Reviewing opens Send or the existing proposal."),
    requestPayerView(request, canReview),
    el("button", { class: "btn primary", type: "button", disabled: !canReview,
      "data-key": "request-review-" + state.gid + "-" + request.id,
      "aria-disabled": reading ? "true" : null, onclick: () => reviewIncomingRequest(request) }, "Review request in Send"),
    androidRequestLink(request),
    reading ? el("p", { class: "small muted" }, REQUEST_READING) : null,
    routeVisibilityPanel(request.route, "request", "incoming-request-" + request.network + "-" + request.id));
}

function androidRequestLink(request) {
  if (!/\bAndroid\b/i.test(navigator.userAgent)) return null;
  return el("a", { class: "btn", "data-key": "request-open-android-" + request.id,
    href: androidPaymentRequestIntent(request, location.href) }, "Open in Zigs");
}
