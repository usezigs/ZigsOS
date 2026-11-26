const CHECK_PROPOSAL = "Check Approvals and this swap before making another payment.";

// An attempt can reserve the next action without proving that a proposal was created.
// These messages describe the evidence available to the view, independently of retry gates.
export function swapProposalNotice(proposal) {
  if (!proposal) return null;
  if (proposal.recovering) return { kind: "uncertain", message: "A payment proposal may exist. " + CHECK_PROPOSAL };
  if (proposal.busy) return { kind: "pending", message: "Checking the payment proposal…" };
  if (proposal.id && !proposal.error) return null;
  if (proposal.outcome === "not-started") return {
    kind: "stopped", message: "Payment proposal wasn’t started. " + proposal.error,
  };
  return { kind: "uncertain", message: "Payment proposal outcome unknown. " + CHECK_PROPOSAL };
}
