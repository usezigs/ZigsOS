import { sculptedIcon } from "./app-icons.js";
import { state, ui } from "./app-state.js";
import { act, copyBtn, el, normalized, qrBox } from "./app-dom.js";
import { render } from "./app-loop.js";
import { Z } from "./app-engine.js";
import { curChain, netName, readsMemos } from "./app-chain.js";
import { sdb } from "./app-groups.js";
import { openSend } from "./app-send.js";
import { reopenIntentProposal } from "./app-payments.js";
import { myVerified } from "./app-dkg.js";
import { displayToAtomic, formatAtomic } from "./business-operations-model.js";
import { decodePaymentRequest, encodePaymentRequest, paymentRequestStatus, requestProposalId } from "./payment-request-model.js";
import { visibilityPreview } from "./visibility-model.js";
import { planRandomId } from "./app-plan-state.js";

const requests = new Map(), forms = new Map();
let incomingRequest = null, requestError = "";
let requestGeneration = 0;
export function clearSharedWalletTools() {
  requestGeneration++; requests.clear(); forms.clear(); incomingRequest = null; requestError = "";
}
export const isSharedWalletTab = (tab) => ["manual-batch", "requests"].includes(tab);
export function routePaymentRequest() {
  if (!location.hash.startsWith("#request/")) return false;
  try { incomingRequest = decodePaymentRequest(location.hash.slice(9)); requestError = ""; }
  catch (error) { incomingRequest = null; requestError = error.message; }
  ui.tab = "requests"; history.replaceState(null, "", "#"); render(); return true;
}
export function routeVisibilityPanel(route, action = "payment") {
  const holder = el("section", { class: "business-section visibility-preview" });
  const draw = (audience) => {
    const preview = visibilityPreview({ route, audience, action });
    holder.replaceChildren(el("h3", {}, "Visibility preview"), el("label", { class: "field" }, el("span", {}, "Audience"),
      el("select", { class: "input", "aria-label": "Audience", onchange: (event) => draw(event.target.value) },
        [["outside", "Outside observers"], ["recipient", "Recipient"], ["wallet-members", "Wallet members"], ["provider", "Service providers"]].map(([key, label]) =>
          el("option", { value: key, selected: key === audience }, label)))),
    el("p", { class: "small" }, preview.label), el("ul", {}, preview.visible.map((copy) => el("li", {}, copy))),
    el("p", { class: "small muted" }, preview.notice));
  }; draw("outside"); return holder;
}
async function readRequests(walletId) {
  const generation = requestGeneration;
  const snap = await new Promise((resolve, reject) => {
    let stop, done = false;
    stop = sdb.collection(`groups/${walletId}/payment-requests`).onSnapshot((snapshot) => {
      done = true; resolve(snapshot); queueMicrotask(() => stop?.());
    }, reject);
    if (done) stop?.();
  });
  if (generation !== requestGeneration) return;
  requests.set(walletId, snap.docs.map((doc) => doc.data())); render();
}
export function sharedWalletToolsView() {
  const title = ui.tab === "manual-batch" ? "Manual batch payments" : "Payment requests";
  const root = el("section", { class: "page business-workspace", id: "panel-" + ui.tab, tabindex: "-1" }, el("header", { class: "business-page-title" }, sculptedIcon(ui.tab === "manual-batch" ? "approvals" : "wallet"), el("h1", {}, title)));
  if (ui.tab === "manual-batch") {
    root.append(el("div", { class: "business-content" }, el("p", {}, "Add up to eight shielded Zcash recipients. Review the amounts and network fee, then request wallet approvals."),
      el("button", { class: "btn primary", type: "button", disabled: !state.wallet,
        onclick: () => { ui.pay = null; ui.note = ""; openSend({ manualBatch: true, sendFor: null }); render(); } }, "Prepare manual batch"), routeVisibilityPanel("zec-shielded")));
    return root;
  }
  if (requestError) root.append(el("p", { class: "callout bad", role: "alert" }, requestError));
  if (incomingRequest) root.append(incomingRequestView(incomingRequest));
  if (!state.wallet) { root.append(el("p", {}, "Select a wallet to create and track its requests. Opening a request never authorizes a transfer.")); return root; }
  const id = state.gid;
  if (!forms.has(id)) forms.set(id, { amount: "", audienceConfirmed: false, loading: false });
  const form = forms.get(id), list = requests.get(id) || [];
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
    requests.set(id, [request, ...list.filter((old) => old.id !== request.id)]); form.requestId = null; render();
  });
  root.append(el("div", { class: "business-content" },
    el("h2", {}, "Create a shielded Zcash request"),
    el("label", { class: "field" }, el("span", {}, "Amount in ZEC"), el("input", { class: "input", inputmode: "decimal", value: form.amount,
      oninput: (event) => { form.amount = event.target.value; if (form.audienceConfirmed) { form.audienceConfirmed = false; render(); } } })),
    routeVisibilityPanel("zec-shielded", "request"),
    el("p", { class: "small muted" }, "Anyone with the link or QR can read its ZEC amount, shielded receiving address, network, and request reference. Wallet members can read its record. Never include a secret or wallet invite link."),
    el("label", { class: "ack" }, el("input", { type: "checkbox", checked: form.audienceConfirmed,
      onchange: (event) => { form.audienceConfirmed = event.target.checked; render(); } }), "I reviewed the fields visible before sharing"),
    el("button", { class: "btn primary", type: "button", disabled: !form.audienceConfirmed, onclick: create }, "Create request link and QR"),
    el("button", { class: "btn", type: "button", onclick: act(() => readRequests(id)) }, "Load saved requests"),
    !readsMemos(id) ? el("p", { class: "small muted" }, "Paid matching needs confirmed chain data and its memo. Enable memo retrieval in Settings to check requests.") : null,
    ...list.map((request) => savedRequestView(request))));
  return root;
}
function savedRequestView(request) {
  const chain = curChain(), value = paymentRequestStatus(request, chain?.received || [], { current: !!chain?.bal && !chain?.error && Date.now() - (chain?.balAt || 0) < 60000 && readsMemos(state.gid) });
  const link = location.origin + location.pathname + "#request/" + encodePaymentRequest(request);
  let qr;
  try { qr = qrBox(link, "Payment request QR", 260); }
  catch { qr = el("p", { class: "small muted" }, "This request exceeds QR capacity. Copy its full link."); }
  return el("section", { class: "business-section" }, el("h3", {}, formatAtomic(request.amountAtomic, "ZEC") + " ZEC request"),
    el("p", { role: "status" }, value.status === "paid" ? "Already fulfilled · " + value.message : value.message),
    value.settlementId ? el("p", { class: "hex" }, value.settlementId) : null,
    qr, copyBtn(link, "Copy request link"), el("p", { class: "small muted" }, "The QR and copied link contain the same request. Opening either sends no payment."));
}
function incomingRequestView(request) {
  return el("section", { class: "business-section" }, el("h2", {}, "Received payment request"),
    el("p", {}, formatAtomic(request.amountAtomic, "ZEC") + " ZEC · Shielded Zcash · " + request.network),
    el("p", { class: "hex" }, request.address), el("p", { class: "small muted" }, "Check the sender independently. Opening this request has not authorized a transfer. An existing proposal for this request will be reopened."),
    routeVisibilityPanel(request.route, "request"),
    !state.wallet || netName(state.g) !== request.network ? el("p", { class: "small muted" },
      "Open a " + request.network + " wallet to review this request in Send.") : null,
    el("button", { class: "btn primary", type: "button", disabled: !state.wallet || netName(state.g) !== request.network,
      onclick: act(async () => {
        if (!normalized(request.address)) throw new Error("This shielded destination is invalid for the selected network.");
        const proposalId = await requestProposalId(request, state.gid);
        if (await reopenIntentProposal(state.gid, proposalId, [{ to: request.address, amount: Number(request.amountAtomic), memo: request.memo }])) return;
        ui.pay = [{ k: ++ui.payKey, to: request.address, amt: formatAtomic(request.amountAtomic, "ZEC"), memo: request.memo }];
        ui.note = "Payment request " + request.id;
        openSend({ requestPayment: { request, walletId: state.gid, proposalId } }); render();
      }) }, "Review request in Send"));
}
