import { planServiceClient } from "./app-plan-state.js";
export async function authorizeBusinessNativePayment(context, prepared) {
  if (!context) return null;
  if (prepared.gid !== context.walletId || prepared.payees.length !== 1) throw new Error("The Business payout must keep its original source and one intended recipient.");
  const payee = prepared.payees[0];
  if (payee.to !== context.address || !Number.isSafeInteger(payee.amount) || String(payee.amount) !== context.amountAtomic) throw new Error("This payout's address or amount changed. Return to Business payouts for a new review.");
  const result = await planServiceClient().command(context.businessId, { type: "batch.authorizeItem",
    walletId: context.walletId, id: context.batchId, itemId: context.itemId, intentId: context.intentId });
  if (result.row.address !== payee.to || result.row.amountAtomic !== String(payee.amount)
    || result.row.route !== context.route) throw new Error("Current Business terms differ. Review the payout again.");
  return result.proposalId;
}
