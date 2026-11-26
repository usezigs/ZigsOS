// Display a previously observed network rent value. The proposal controller owns all fee checks.
import { formatAtomic } from "./business-operations-model.js";

export function solProposalCosts(el, { chain, baseFee, executionFee }) {
  const sol = amount => formatAtomic(amount, "SOL") + " SOL";
  const line = (label, value) => el("div", {}, el("span", { class: "muted" }, label), el("strong", {}, value));
  const observed = Number.isSafeInteger(chain?.at) && chain.at > 0
    && typeof chain.proposalRent === "string" && /^(0|[1-9][0-9]{0,19})$/.test(chain.proposalRent);
  return el("section", { class: "sol-proposal-costs", "aria-label": "Solana proposal costs" },
    line("Creation base fee", sol(baseFee)),
    line("Refundable rent", observed ? sol(chain.proposalRent) : "Estimate unavailable"),
    el("p", { class: "small muted" }, "The proposing device pays from its public SOL fee balance."
      + (observed ? " Rent estimate from the last network read." : "")),
    line("Execution base fee", sol(executionFee)),
    el("p", { class: "small muted" }, "The executing device also pays the pool tree fee. Actual fees are recorded on chain."));
}
