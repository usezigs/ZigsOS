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
import { solProposalCosts } from "../sol-proposal-costs.js";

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

function checkHeldBalance(sync, amount, usdc) {
  const unit = usdc ? "USDC" : "SOL";
  const held = usdc ? sync.usdcUnits : sync.lamports;
  if (held === undefined || held === null) {
    throw new Error(`Wait for the ${unit} balance to sync before reviewing.`);
  }
  if (amount > BigInt(held)) {
    throw new Error(`The amount exceeds this wallet’s shielded ${unit} balance.`);
  }
}

function checkShortfall(c, form, usdc) {
  if (!usdc && composeShortfall(c, form.amount)?.missing > 0n) {
    throw new Error("Fund the shortfall or change the amount before reviewing.");
  }
}

function readPayment(c, form) {
  const usdc = form.asset === "usdc";
  const args = { recipient: form.recipient.trim(), amount: form.amount.trim(), asset: form.asset };
  const checked = checkSendPayment(c, args);
  const own = agreement(c).done?.pdaAddress;
  if (checked.kind === "pay" && checked.payee === own)
    throw new Error("That is this wallet’s own address. Enter the recipient’s address.");
  checkHeldBalance(c.sync, checked.amount, usdc);
  checkShortfall(c, form, usdc);
  return { kind: checked.kind, args, amount: checked.amount, asset: usdc ? "usdc" : "sol" };
}

function recipientHintText(checked, own, usdc) {
  if (own) return "This is your wallet’s own address.";
  if (usdc) return "Shielded Solana address · USDC amount hidden, payee public";
  return checked.kind === "pay"
    ? "Shielded SOL address · amount hidden, payee public"
    : "Public SOL address · recipient and amount visible on chain";
}

function shieldedBalanceText(sync, usdc) {
  if (!usdc) return sync.balance ?? "Not synced yet";
  return sync.usdcUnits != null ? exactAmount(BigInt(sync.usdcUnits), 6, "USDC") : "Not synced yet";
}

function composeForm(c, asset, fixedRecipient) {
  const form = c.compose ||= {
    asset, recipient: "", amount: "", review: null, error: "", busy: false,
  };
  if (form.asset !== asset) {
    Object.assign(form, { asset, review: null, error: "", funding: null });
  }
  if (fixedRecipient) form.recipient = fixedRecipient;
  return form;
}

function recipientInput(el, form, usdc, fixedRecipient, checkRecipient) {
  return el("input", { class: "input", id: "sol-compose-recipient", type: "text",
    required: true, readOnly: Boolean(fixedRecipient),
    autocomplete: "off", spellcheck: "false", value: form.recipient,
    "aria-describedby": "sol-compose-recipient-hint",
    placeholder: usdc
      ? "Paste the recipient’s shielded Solana address"
      : "Paste the recipient’s address",
    oninput: ev => {
      if (fixedRecipient) { ev.target.value = fixedRecipient; return; }
      form.recipient = ev.target.value; form.error = ""; checkRecipient();
    } });
}

function submitCompose(c, form, fixedRecipient) {
  return ev => {
    ev.preventDefault();
    try {
      if (fixedRecipient) form.recipient = fixedRecipient;
      const currentBlock = blocker(c);
      if (currentBlock) throw new Error(currentBlock);
      form.review = readPayment(c, form); form.error = "";
      c.host.focusAfter("sol-compose-review", true);
    } catch (error) { form.error = errorText(error); }
    c.host.render();
  };
}

const pickerOf = (c, form, to, checkRecipient, fixed) =>
  (fixed ? null : savedRecipient(c, form, to, checkRecipient));

/** A snapshot remains bound to its controller lifetime while a proposal is being prepared. */
export function sendComposer(c, actions, asset = "sol", { fixedRecipient = null } = {}) {
  const { el } = c.host;
  const usdc = asset === "usdc";
  const form = composeForm(c, asset, fixedRecipient);
  const why = blocker(c);
  const message = notice(c, form);
  const funding = el("div", { "data-funding-assist": "" });
  const drawFunding = () => funding.replaceChildren(...(usdc ? [] : [fundingAssist(c, actions,
    form)].filter(Boolean)));
  if (form.review) return review(c, actions, form, why, message);
  const hint = el("span", { class: "hint", id: "sol-compose-recipient-hint" });
  const checkRecipient = () => {
    if (!form.recipient.trim()) { hint.textContent = ""; hint.className = "hint"; return; }
    try {
      const sample = {
        recipient: form.recipient,
        amount: usdc ? "0.000001" : "0.000000001",
        ...(usdc ? { asset: "usdc" } : {}),
      };
      const checked = checkSendPayment(c, sample);
      const own = checked.kind === "pay" && checked.payee === agreement(c).done?.pdaAddress;
      hint.textContent = recipientHintText(checked, own, usdc);
      hint.className = "hint" + (own ? " bad" : "");
      to.setAttribute("aria-invalid", String(own));
    } catch (error) {
      hint.textContent = errorText(error); hint.className = "hint bad";
      to.setAttribute("aria-invalid", "true");
    }
  };
  const to = recipientInput(el, form, usdc, fixedRecipient, checkRecipient);
  const amount = el("input", { class: "input", id: "sol-compose-amount", type: "text",
    required: true,
    inputmode: "decimal", autocomplete: "off", value: form.amount, placeholder: "0.00",
    oninput: ev => { form.amount = ev.target.value; form.error = "";
      if (!["sending", "waiting", "unresolved"].includes(form.funding?.phase)) form.funding = null;
      drawFunding(); } });
  drawFunding();
  checkRecipient();
  return el("form", { class: "send-inline sol-send-composer",
    onsubmit: submitCompose(c, form, fixedRecipient) }, message,
    el("label", { class: "field" }, el("span", {}, "Recipient"), to), hint,
    pickerOf(c, form, to, checkRecipient, fixedRecipient),
    el("label", { class: "field" }, el("span", {}, usdc ? "Amount · USDC" : "Amount · SOL"),
      amount),
    funding,
    el("div", { class: "summary" },
      el("div", {}, el("span", { class: "muted" }, "Shielded balance"), el("span", {},
        shieldedBalanceText(c.sync, usdc))),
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

const freshSync = (sync) =>
  !sync.busy && !sync.text?.startsWith("failed")
    && Date.now() >= sync.at && Date.now() - sync.at <= 60_000;

function estimatedBalance(sync, amount, usdc = false) {
  const held = usdc ? sync.usdcUnits : sync.lamports;
  if (held == null || BigInt(held) < amount || !freshSync(sync)) {
    return "Refresh balance to estimate";
  }
  return exactAmount(BigInt(held) - amount, usdc ? 6 : 9, usdc ? "USDC" : "SOL");
}

function paymentAmountText(amount, usdc) {
  return usdc ? exactAmount(amount, 6, "USDC") : solText(amount);
}

const paymentKindLabel = (publicSend, usdc) =>
  publicSend ? "Public withdrawal" : usdc ? "Shielded USDC payment" : "Shielded payment";

function paymentPrivacyExplanation(publicSend) {
  return publicSend ? "The recipient and amount will be public on chain."
    : "The amount is hidden on chain. The payee owner key remains public.";
}

function review(c, actions, form, why, message) {
  const { el } = c.host, payment = form.review, opened = c.opened;
  const usdc = payment.asset === "usdc";
  const publicSend = payment.kind === "withdraw";
  const shown = paymentAmountText(payment.amount, usdc);
  const kindLabel = paymentKindLabel(publicSend, usdc);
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
      ...fact("Amount", shown),
      ...fact("Recipient", el("code", { class: "receive-full-address" }, payment.args.recipient)),
      ...fact("Network", c.wallet?.cluster === "mainnet" ? "Solana Mainnet" : "Solana Devnet"),
      ...fact("Payment", kindLabel),
      ...fact("Approvals needed", c.host.state.g.t + " of " + c.host.state.g.n)),
    el("dl", { class: "send-review-facts", "aria-label": "Expected balance changes" },
      ...fact("Leaves shielded balance", shown),
      ...fact("Recipient receives", shown),
      ...fact("Estimated balance after", estimatedBalance(c.sync, payment.amount, usdc))),
    el("p", { class: "small muted" },
      "Estimated before other pending payments. Tree and network fees are checked during " +
        "proposal preparation and approval."),
    el("p", { class: "small muted" }, paymentPrivacyExplanation(publicSend)),
    why ? el("p", { class: "small muted", role: "status" }, why) : null,
    solProposalCosts(el, { chain: c.gid === c.host.state.gid ? c.chain : null,
      baseFee: BASE_FEE, executionFee: EXECUTE_FEE }),
    el("p", { class: "small muted", id: "sol-compose-consequence" },
      "Requesting approvals creates a proposal on Solana. The payment requires your wallet’s " +
        "approvals."),
    el("div", { class: "dialog-actions" },
      el("button", { class: "btn", type: "button", disabled: form.busy,
        onclick: () => { form.review = null; form.error = ""; c.host.render(); } }, "Back to edit"),
      el("button", { class: "btn primary", type: "button", disabled: form.busy || !!why,
        "aria-describedby": "sol-compose-consequence", onclick: propose },
      form.busy ? "Preparing proposal…" : "Request approvals"),
      recoveryButton(c, actions, form)));
}
