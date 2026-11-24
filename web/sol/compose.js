// One send form and a read-only recipient check. The existing proposer owns proofs,
// transaction validation, fees and approvals; rendering this page never creates a proposal.
import { agreement } from "./ceremony.js";
import { signingBlock, privateApprover } from "./gate.js";
import { provesLocally } from "./localprove.js";
import { checkSendPayment } from "./propose.js";
import { CREATE_PENDING } from "./proposal-create.js";
import { solText } from "./session.js";
import { BASE_FEE, EXECUTE_FEE } from "./intent.js";
import { fundingAssist, composeShortfall } from "./funding-assist.js";
import { exactAmount } from "../payment-impact.js";

const errorText = error => String(error?.message || "The payment could not be prepared.");
const notice = (c, form) => form.error
  ? c.host.el("p", { class: "callout bad", role: "alert" }, form.error) : null;

function blocker(c) {
  if (globalThis.zigsPrivateSession && !globalThis.zigsPrivateSession.payments)
    return "Sending is unavailable in this read-only session.";
  if (privateApprover(c)) return "Device 1 starts payments. Both devices approve them.";
  if (c.createPending) return CREATE_PENDING;
  if (!provesLocally(c)) return "Enable local proving in Settings before sending SOL.";
  return signingBlock(c) || balanceBlock(c);
}

function balanceBlock(c) {
  if (c.sync.busy) return "Wait for the SOL balance to finish syncing.";
  if (String(c.sync.text).startsWith("failed"))
    return "Refresh the SOL balance in Settings before sending.";
  return "";
}

function readPayment(c, form) {
  const args = { recipient: form.recipient.trim(), amount: form.amount.trim() };
  const checked = checkSendPayment(c, args);
  const own = agreement(c).done?.pdaAddress;
  if (checked.kind === "pay" && checked.payee === own)
    throw new Error("That is this wallet’s own address. Enter the recipient’s address.");
  if (c.sync.lamports === undefined)
    throw new Error("Wait for the SOL balance to sync before reviewing.");
  if (checked.amount > BigInt(c.sync.lamports))
    throw new Error("The amount exceeds this wallet’s shielded SOL balance.");
  const short = composeShortfall(c, form.amount);
  if (short?.missing > 0n) throw new Error("Fund the shortfall or change the amount before reviewing.");
  return { kind: checked.kind, args, amount: checked.amount };
}

/** A snapshot remains bound to its controller lifetime while a proposal is being prepared. */
export function sendComposer(c, actions) {
  const { el } = c.host;
  const form = c.compose ||= { recipient: "", amount: "", review: null, error: "", busy: false };
  const why = blocker(c);
  const message = notice(c, form);
  const funding = el("div", { "data-funding-assist": "" });
  const drawFunding = () => funding.replaceChildren(...[fundingAssist(c, actions, form)].filter(Boolean));
  if (form.review) return review(c, actions, form, why, message);
  const hint = el("span", { class: "hint", id: "sol-compose-recipient-hint" });
  const checkRecipient = () => {
    if (!form.recipient.trim()) { hint.textContent = ""; hint.className = "hint"; return; }
    try {
      const checked = checkSendPayment(c, { recipient: form.recipient, amount: "0.000000001" });
      const own = checked.kind === "pay" && checked.payee === agreement(c).done?.pdaAddress;
      hint.textContent = own ? "This is your wallet’s own address." : checked.kind === "pay"
        ? "Shielded SOL address · amount hidden, payee public"
        : "Public SOL address · recipient and amount visible on chain";
      hint.className = "hint" + (own ? " bad" : "");
      to.setAttribute("aria-invalid", String(own));
    } catch (error) {
      hint.textContent = errorText(error); hint.className = "hint bad";
      to.setAttribute("aria-invalid", "true");
    }
  };
  const to = el("input", { class: "input", id: "sol-compose-recipient", type: "text",
    required: true,
    autocomplete: "off", spellcheck: "false", value: form.recipient,
    "aria-describedby": "sol-compose-recipient-hint",
    placeholder: "Paste the recipient’s address",
    oninput: ev => { form.recipient = ev.target.value; form.error = ""; checkRecipient(); } });
  const amount = el("input", { class: "input", id: "sol-compose-amount", type: "text",
    required: true,
    inputmode: "decimal", autocomplete: "off", value: form.amount, placeholder: "0.00",
    oninput: ev => { form.amount = ev.target.value; form.error = "";
      if (!["sending", "waiting", "unresolved"].includes(form.funding?.phase)) form.funding = null;
      drawFunding(); } });
  drawFunding();
  checkRecipient();
  const submit = ev => {
    ev.preventDefault();
    try {
      const currentBlock = blocker(c);
      if (currentBlock) throw new Error(currentBlock);
      form.review = readPayment(c, form); form.error = "";
      c.host.focusAfter("sol-compose-review", true);
    } catch (error) { form.error = errorText(error); }
    c.host.render();
  };
  return el("form", { class: "send-inline sol-send-composer", onsubmit: submit }, message,
    el("label", { class: "field" }, el("span", {}, "Amount · SOL"), amount),
    el("label", { class: "field" }, el("span", {}, "Recipient"), to), hint,
    savedRecipient(c, form, to, checkRecipient),
    funding,
    el("div", { class: "summary" },
      el("div", {}, el("span", { class: "muted" }, "Shielded balance"), el("span", {},
        c.sync.balance ?? "Not synced yet")),
      el("div", {}, el("span", { class: "muted" }, "Approvals needed"),
        el("span", {}, c.host.state.g.t + " of " + c.host.state.g.n))),
    why ? el("p", { class: "small muted", id: "sol-compose-blocker", role: "status" }, why) : null,
    el("div", { class: "dialog-actions" }, el("button", { class: "btn primary", type: "submit",
      disabled: !!why, "aria-describedby": why ? "sol-compose-blocker" : null },
        "Review payment"), recoveryButton(c, actions, form)));
}

function recoveryButton(c, actions, form) {
  if (!actions.checkCreate || privateApprover(c)) return null;
  if (globalThis.zigsPrivateSession && !globalThis.zigsPrivateSession.payments) return null;
  const { opened } = c;
  return c.host.el("button", { class: "btn ghost", type: "button", disabled: form.busy,
    onclick: async () => {
      if (form.busy || c.opened !== opened) return;
      form.busy = true;
      form.error = "";
      c.host.render();
      try { await actions.checkCreate(); }
      catch (error) { if (c.opened === opened) form.error = errorText(error); }
      finally {
        form.busy = false;
        if (c.opened === opened) c.host.render();
      }
    } }, "Check interrupted proposal");
}

function savedRecipient(c, form, to, checkRecipient) {
  return c.host.recipientSelect?.({ asset: "SOL", network: c.wallet?.cluster || "devnet",
    type: "shielded", id: "sol-compose-saved", onSelect: address => {
      form.recipient = address; to.value = address; checkRecipient(); to.focus();
    } });
}

function review(c, actions, form, why, message) {
  const { el } = c.host, payment = form.review, opened = c.opened;
  const publicSend = payment.kind === "withdraw";
  const fact = (label, value) => [el("dt", {}, label), el("dd", {}, value)];
  const propose = async () => {
    if (form.busy) return;
    form.busy = true; form.error = ""; c.host.paymentBusy(true); c.host.render();
    try {
      const currentBlock = blocker(c);
      if (currentBlock) throw new Error(currentBlock);
      if (c.opened !== opened) throw new Error("The wallet changed. Review the payment again.");
      const id = await actions.propose(payment.kind, { ...payment.args });
      if (c.opened === opened) { c.compose = null; c.host.paymentProposed(id); }
    } catch (error) { if (c.opened === opened) form.error = errorText(error); }
    finally { form.busy = false; c.host.paymentBusy(false); c.host.render(); }
  };
  return el("section", { class: "send-inline sol-send-review",
    "aria-labelledby": "sol-compose-review" },
    el("h3", { id: "sol-compose-review", tabindex: "-1", "data-key": "sol-compose-review" },
      "Check the recipient"), message,
    el("dl", { class: "send-review-facts" },
      ...fact("Amount", solText(payment.amount)),
      ...fact("Recipient", el("code", { class: "receive-full-address" }, payment.args.recipient)),
      ...fact("Network", c.wallet?.cluster === "mainnet" ? "Solana Mainnet" : "Solana Devnet"),
      ...fact("Payment", publicSend ? "Public withdrawal" : "Shielded payment"),
      ...fact("Approvals needed", c.host.state.g.t + " of " + c.host.state.g.n)),
    el("dl", { class: "send-review-facts", "aria-label": "Expected balance changes" },
      ...fact("Leaves shielded balance", solText(payment.amount)),
      ...fact("Recipient receives", solText(payment.amount)),
      ...fact("Estimated balance after", c.sync.lamports != null && BigInt(c.sync.lamports) >= payment.amount
        && !c.sync.busy && !c.sync.text?.startsWith("failed") && Date.now() >= c.sync.at && Date.now() - c.sync.at <= 60_000
        ? exactAmount(BigInt(c.sync.lamports) - payment.amount, 9, "SOL") : "Refresh balance to estimate")),
    el("p", { class: "small muted" }, "Estimated before other pending payments. Tree and network fees are checked during proposal preparation and approval."),
    el("p", { class: "small muted" },
      publicSend ? "The recipient and amount will be public on chain."
      : "The amount is hidden on chain. The payee owner key remains public."),
    proposalCosts(c),
    el("p", { class: "small muted", id: "sol-compose-consequence" },
      "Requesting approvals creates a proposal on Solana and uses device fee funds. "
        + "The payment requires your wallet’s approvals."),
    why ? el("p", { class: "small muted", role: "status" }, why) : null,
    el("div", { class: "dialog-actions" },
      el("button", { class: "btn", type: "button", disabled: form.busy,
        onclick: () => { form.review = null; form.error = ""; c.host.render(); } }, "Back to edit"),
      el("button", { class: "btn primary", type: "button", disabled: form.busy || !!why,
        "aria-describedby": "sol-compose-consequence", onclick: propose },
      form.busy ? "Preparing proposal…" : "Request approvals"), recoveryButton(c, actions, form)));
}

function proposalCosts(c) {
  const { el } = c.host;
  const rent = solText(BigInt(c.chain?.proposalRent ?? 1356360));
  return el("details", { class: "workflow-details" },
    el("summary", {}, "Fees and proposal account"),
    el("p", { class: "small muted" }, "This device pays " + solText(BASE_FEE)
      + " to create the proposal and reserves " + rent
      + " as refundable account rent. Execution costs " + solText(EXECUTE_FEE)
      + " plus the pool’s tree fee. Fees use device fee funds."));
}
