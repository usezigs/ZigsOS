// A receive address alone cannot prove a confidential payment. Verification is server-side.
import { PlanError, termsFingerprint } from "../../web/wallet-plan-model.js";

export function privateBillingReady(env) {
  return env.BUSINESS_FEATURES_READY === "1"
    && /^solana-mainnet:[a-f0-9]{198}$/.test(env.ZOLANA_BILLING_RECEIVER || "")
    && !!env.ZOLANA_BILLING_VERIFIER?.fetch;
}
export async function requirePrivateReceiver(env) {
  if (!privateBillingReady(env)) {
    throw new PlanError("billing_unavailable", "Private mainnet billing is not configured. No payment was requested.", 503);
  }
  const response = await env.ZOLANA_BILLING_VERIFIER.fetch(new Request("https://billing.internal/receiver-status", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ receiver: env.ZOLANA_BILLING_RECEIVER, network: "mainnet" }),
  }));
  const value = response.ok ? await response.json() : null;
  if (value?.ready !== true || value.private !== true || value.network !== "mainnet"
    || value.receiverHash !== await termsFingerprint(env.ZOLANA_BILLING_RECEIVER)) {
    throw new PlanError("billing_unavailable", "The private receiving configuration has not been verified. No payment was requested.", 503);
  }
}
export async function verifyPrivateInvoice(env, invoice, receiptHint) {
  if (!privateBillingReady(env)) {
    throw new PlanError("billing_unavailable", "Private mainnet billing is not configured. No payment was requested.", 503);
  }
  if (!receiptHint || typeof receiptHint !== "string" || receiptHint.length > 2048) {
    throw new PlanError("invalid_receipt", "Provide the private payment's receipt reference.");
  }
  const bindingHash = await termsFingerprint(invoice.binding);
  const response = await env.ZOLANA_BILLING_VERIFIER.fetch(new Request("https://billing.internal/verify-private-receipt", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ invoiceId: invoice.id, bindingHash, network: "mainnet", private: true,
      receiver: invoice.receiver, amountLamports: invoice.amountLamports,
      receiptHint, notBefore: invoice.createdAt, payBefore: invoice.expiresAt }),
  }));
  if (!response.ok) throw new PlanError("verification_unavailable", "Private payment verification is unavailable. Keep this invoice and retry status, not payment.", 503);
  const body = await response.json();
  if (body.status === "pending") return { status: "pending" };
  const receiverHash = await termsFingerprint(invoice.receiver);
  if (body.verified !== true || body.private !== true || body.network !== "mainnet"
    || body.commitment !== "finalized" || body.invoiceId !== invoice.id
    || body.bindingHash !== bindingHash || body.receiverHash !== receiverHash
    || body.amountLamports !== invoice.amountLamports || !/^[a-f0-9]{64,128}$/.test(body.paymentId || "")
    || !Number.isSafeInteger(body.paidAt) || body.paidAt < invoice.createdAt || body.paidAt > invoice.expiresAt) {
    throw new PlanError("payment_not_verified", "The receipt does not establish this invoice's exact private payment.", 409);
  }
  return { status: "verified", paymentId: body.paymentId, paidAt: body.paidAt };
}
