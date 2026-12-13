// Route-specific disclosure. Unsupported routes never acquire a shielded label by default.
import { PlanError, termsFingerprint } from "./wallet-plan-model.js";

const ROUTES = Object.freeze({
  "zec-shielded": {
    label: "Private Zcash", outside: ["Transaction timing, fees, action count, and expiry"],
    recipient: ["Their received amount and any memo"], provider: ["Connection metadata and requested chain data"],
  },
  "zec-transparent": {
    label: "Transparent Zcash output", outside: ["Transparent destination and its amount", "Transaction timing and fees"],
    recipient: ["Their received amount and public destination"], provider: ["Connection metadata and requested chain data"],
  },
  "zec-mixed": {
    label: "Public and private Zcash outputs",
    outside: ["Public destinations and their amounts", "Transaction timing and fees"],
    recipient: ["Public recipients receive ZEC at a visible address",
      "Private recipients can read their own received amounts and memos"],
    provider: ["Connection metadata and requested chain data"],
  },
  "sol-public": {
    label: "Public Solana account", outside: ["Source and destination addresses", "Amounts, assets, balances, and transaction history"],
    recipient: ["Source address and received amount"], provider: ["RPC requests, addresses, submissions, and connection metadata"],
  },
  "sol-private": {
    label: "Zolana private pool", outside: ["Pool activity, group/program identifiers, and fee payers", "Public deposit and withdrawal legs"],
    recipient: ["Their received private note and amount"],
    provider: ["RPC requests, public metadata, and connection information", "Hosted proving can expose the witness; local proving has a different boundary"],
  },
  "near-standard": {
    label: "Standard cross-chain route", outside: ["Public source deposit and destination legs", "Timing, assets, and any public amounts"],
    recipient: ["Destination payment and any public source context"], provider: ["Route, deposit, destination, refund, and quoted amounts"],
  },
  "near-confidential": {
    label: "Confidential cross-chain route", outside: ["Public deposit, withdrawal, and refund legs where applicable", "Timing and linkable group or fee-payer metadata"],
    recipient: ["Their destination payment and its route-specific fields"], provider: ["The route, deposit, destination, refund, and amounts"],
  },
});
const AUDIENCES = new Set(["recipient", "wallet-members", "outside", "provider"]);
export function visibilityPreview({ route, audience = "outside", action = "payment", fields = [] }) {
  const policy = ROUTES[route];
  if (!policy || !AUDIENCES.has(audience)) throw new PlanError("unsupported_visibility", "Choose a supported route and audience before continuing.");
  const visible = audience === "wallet-members"
    ? ["Payment proposals, recipients, amounts, and approval activity available to wallet members"]
    : policy[audience];
  return { route, audience, action, label: policy.label, visible: [...visible], sharedFields: [...fields],
    notice: action === "request" ? "Opening a request never authorizes a transfer."
      : action === "export" ? "An exported record can be copied by its recipient. Review the exact included fields."
        : "Visibility depends on every leg of the selected route; a private source does not hide a public destination." };
}
export async function visibilityFingerprint({ route, audience, action, fields = [], paymentTerms }) {
  visibilityPreview({ route, audience, action, fields });
  return termsFingerprint({ route, audience, action, fields: [...fields].sort(), paymentTerms });
}
