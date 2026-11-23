import { fundingShortfall } from "../funding-shortfall.js";
import { exactAmount } from "../payment-impact.js";
import { lamportsOf } from "./intent.js";
import { heldLamports, spentLamports } from "./sessions.js";
import { readySeat } from "./gate.js";
import { feeOf } from "./fee.js";
import { base58 } from "./docs.js";

export function composeShortfall(c, text) {
  const reserved = heldLamports(c.sessions, c.sync.utxos ?? []) + spentLamports(c.sessions, c.sync.utxos ?? []);
  return fundingShortfall({ amount: lamportsOf(text), balance: c.sync.lamports, reserved,
    observedAt: c.sync.busy || c.sync.text?.startsWith("failed") ? null : c.sync.at });
}

// A separate, explicit deposit review. The payment draft stays in its controller.
export function fundingAssist(c, actions, form) {
  if (globalThis.zigsPrivateSession && (!globalThis.zigsPrivateSession.payments || !c.host.localSeats().includes(1))) return null;
  const { el } = c.host, short = composeShortfall(c, form.amount), funding = form.funding;
  if (["waiting", "unresolved"].includes(funding?.phase) && short?.missing === 0n && c.sync.at > funding.at) {
    form.funding = { phase: "ready" };
  }
  const state = form.funding;
  if (state?.phase === "ready") return el("p", { class: "small", role: "status" },
    "The refreshed balance can fund this draft. Review the payment to continue.");
  if (state?.phase === "sending" || state?.phase === "waiting" || state?.phase === "unresolved") {
    return el("section", { class: "wallet-funding-assist", "aria-label": "Funding status" },
      el("p", { role: "status" }, state.phase === "sending" ? "Submitting the funding deposit…"
        : state.phase === "waiting" ? "Deposit submitted. Waiting for the shielded balance to update."
          : "The deposit outcome needs checking. Keep this draft and check its status before funding again."),
      state.txId ? el("code", { class: "receive-full-address" }, state.txId) : null,
      state.phase !== "sending" ? el("button", { class: "btn", type: "button",
        onclick: async () => {
          try { await actions.refresh(); await actions.sync(); }
          catch { form.error = "Balance could not refresh. Check the connection and try the read again."; }
          c.host.render();
        } }, "Check funding balance") : null,
      state.phase === "unresolved" ? el("button", { class: "btn", type: "button",
        onclick: () => c.host.openFundingSettings?.() }, "Review funding in Settings") : null);
  }
  if (!short || short.missing === 0n) return null;
  const seat = readySeat(c), fee = seat === undefined ? null : feeOf(c, seat);
  const amount = exactAmount(short.missing, 9, "SOL"), opened = c.opened;
  const feeAge = Date.now() - c.chain?.at;
  const freshFees = Number.isSafeInteger(c.chain?.at) && feeAge >= 0 && feeAge < 60_000;
  const publicBalance = seat === undefined ? null : lamportsOf(String(c.chain?.fees?.[seat] ?? "").replace(/ SOL$/, ""));
  const canFund = !!fee && freshFees && publicBalance !== null && publicBalance >= short.missing + 5000n;
  const confirm = async () => {
    if (c.opened !== opened || form.funding?.phase !== "review") return;
    if (globalThis.zigsPrivateSession && (!globalThis.zigsPrivateSession.payments || !c.host.localSeats().includes(1))) return;
    const current = composeShortfall(c, form.amount);
    if (!current || current.missing !== state.missing || form.amount !== state.draft) {
      form.funding = null; form.error = "The amount or balance changed. Review the funding amount again.";
      c.host.render(); return;
    }
    const latestPublic = lamportsOf(String(c.chain?.fees?.[seat] ?? "").replace(/ SOL$/, ""));
    if (!Number.isSafeInteger(c.chain?.at) || Date.now() < c.chain.at || Date.now() - c.chain.at > 60_000 || latestPublic === null
      || latestPublic < current.missing + 5000n) {
      form.funding = null; form.error = "Fund or refresh this device’s public fee account before depositing.";
      c.host.render(); return;
    }
    form.funding = { phase: "sending" }; c.host.paymentBusy(true); c.host.render();
    try {
      const result = await actions.addSol({ amount: exactAmount(current.missing, 9, "SOL").slice(0, -4) });
      if (c.opened !== opened) return;
      form.funding = { phase: result?.status === "failed" ? "failed" : "waiting",
        txId: result?.txId, at: result?.at ?? Date.now() };
      if (result?.status === "failed") form.error = "Funding failed on chain. Review the balance and costs before trying again.";
    } catch {
      if (c.opened === opened) form.funding = { phase: "unresolved", at: Date.now() };
    } finally { c.host.paymentBusy(false); c.host.render(); }
  };
  return el("section", { class: "wallet-funding-assist", "aria-label": "Fund payment shortfall" },
    el("h3", {}, state?.phase === "review" ? "Review funding deposit" : "Fund the missing amount"),
    el("p", {}, "This payment needs " + amount + " more in its shielded balance."),
    el("p", { class: "small muted" }, "Deposit from this device’s public fee account. The sender and amount are public and link this device to the group. Network fees use additional public SOL. Funding does not approve or send the payment."),
    fee ? el("code", { class: "receive-full-address" }, base58(fee.key)) : null,
    freshFees && c.chain?.fees?.[seat] ? el("p", { class: "small" }, "Device fee-account balance: " + c.chain.fees[seat]) : null,
    freshFees && !canFund ? el("p", { class: "small muted" }, "This device needs enough public SOL for the deposit and network fee. Fund its fee account in Settings, then refresh here.") : null,
    state?.phase === "review" ? el("p", { class: "small" }, "Estimated network fee: 0.000005 SOL, paid separately by this device. The deposit is checked and simulated before submission.") : null,
    state?.phase === "review" ? el("div", { class: "row-actions" },
      el("button", { class: "btn", type: "button", onclick: () => { form.funding = null; c.host.render(); } }, "Back to payment"),
      el("button", { class: "btn primary", type: "button", disabled: !canFund,
        onclick: confirm }, "Deposit " + amount))
      : el("button", { class: "btn", type: "button", disabled: !canFund,
        onclick: () => { form.funding = { phase: "review", missing: short.missing, draft: form.amount }; c.host.render(); } }, "Review funding " + amount),
    !fee || !freshFees ? el("button", { class: "btn", type: "button", onclick: async () => {
      try { await actions.refresh(); } catch { form.error = "Device fee balance could not refresh."; } c.host.render();
    } }, "Refresh device fee balance") : null);
}
