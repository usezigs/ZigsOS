// Presentation of checked amounts only. This model never authorizes a transaction.
export function atomic(value) {
  if (typeof value === "bigint") return value >= 0n ? value : null;
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  return typeof value === "string" && /^(0|[1-9][0-9]{0,19})$/.test(value) ? BigInt(value) : null;
}
export function exactAmount(value, decimals, symbol) {
  const units = atomic(value);
  if (units === null) return "Unavailable";
  const scale = 10n ** BigInt(decimals);
  const fraction = String(units % scale).padStart(decimals, "0").replace(/0+$/, "");
  return String(units / scale) + (fraction ? "." + fraction : "") + " " + symbol;
}
export function paymentImpact({ amount, fee, rent = 0n, balance, decimals, symbol,
  feeFromWallet = true, observedAt, now = Date.now() }) {
  const sent = atomic(amount), cost = atomic(fee), deposit = atomic(rent), before = atomic(balance);
  if (sent === null || cost === null || deposit === null) return null;
  const leaving = sent + (feeFromWallet ? cost + deposit : 0n);
  const current = Number.isSafeInteger(observedAt) && now >= observedAt && now - observedAt <= 60_000;
  return { sent, leaving, fee: cost, rent: deposit, feeFromWallet, decimals, symbol,
    remaining: current && before !== null && before >= leaving ? before - leaving : null };
}
export function paymentImpactView(el, input) {
  const value = paymentImpact(input);
  if (!value) return null;
  const fmt = n => exactAmount(n, value.decimals, value.symbol);
  const row = (label, text) => el("div", {}, el("dt", {}, label), el("dd", {}, text));
  return el("section", { class: "payment-impact", "aria-label": "Expected balance changes" },
    el("h3", {}, "Expected balance changes"),
    el("dl", {}, input.summarizeBalance ? null : row("Leaves this wallet", fmt(value.leaving)),
      !input.summarizeBalance || input.swapDeposit
        ? row(input.swapDeposit ? "Proposed swap deposit" : "Recipients receive", fmt(value.sent)) : null,
      input.summarizeBalance ? null : row(value.feeFromWallet ? "Network fee" : "Network fee · device funds",
        exactAmount(value.fee, input.feeDecimals ?? value.decimals, input.feeSymbol ?? value.symbol)),
      value.rent > 0n ? row("Account rent · device funds", exactAmount(value.rent, 9, "SOL")) : null,
      row("Estimated balance after", value.remaining === null ? "Refresh balance to estimate"
        : el("span", { "data-balance": "" }, fmt(value.remaining)))),
    el("p", { class: "small muted" }, "Estimate from this browser’s latest balance. Other pending payments can change it. Approval checks still apply."));
}
