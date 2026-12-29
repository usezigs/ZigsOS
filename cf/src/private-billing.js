// A receive address alone cannot prove a confidential payment. Verification is server-side.
import { PlanError, termsFingerprint } from "../../web/wallet-plan-model.js";

// A devnet deployment has its own object namespace. A production binding always selects mainnet.
export const billingNetwork = (env) =>
  !env.WALLET_PLANS && env.DEVNET_WALLET_PLANS && env.PLANS_TEST_NETWORK === "devnet" ? "devnet" : "mainnet";
export const plansNamespace = (env) =>
  billingNetwork(env) === "devnet" ? env.DEVNET_WALLET_PLANS : env.WALLET_PLANS;

export function privateBillingReady(env) {
  return env.BUSINESS_FEATURES_READY === "1"
    && new RegExp("^solana-" + billingNetwork(env) + ":[a-f0-9]{198}$").test(env.ZOLANA_BILLING_RECEIVER || "")
    && !!env.ZOLANA_BILLING_VERIFIER?.fetch;
}
export async function preparePrivateInvoice(env, invoice) {
  if (!privateBillingReady(env)) {
    throw new PlanError("billing_unavailable", "Private billing is not configured. No payment was requested.", 503);
  }
  const bindingHash = await termsFingerprint(invoice.binding);
  const response = await env.ZOLANA_BILLING_VERIFIER.fetch(new Request("https://billing.internal/prepare-private-invoice", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ receiver: invoice.receiver, network: billingNetwork(env), invoiceId: invoice.id,
      bindingHash, amountLamports: invoice.amountLamports, notBefore: invoice.createdAt, payBefore: invoice.expiresAt }),
  }));
  const value = response.ok ? await response.json() : null;
  if (value?.invoiceId !== invoice.id || value.bindingHash !== bindingHash || value.ready !== true
    || value.private !== true || value.network !== billingNetwork(env)
    || value.receiverHash !== await termsFingerprint(env.ZOLANA_BILLING_RECEIVER)) {
    throw new PlanError("billing_unavailable", "The private receiving configuration has not been verified. No payment was requested.", 503);
  }
}
export async function verifyPrivateInvoice(env, invoice, receiptHint) {
  if (!privateBillingReady(env)) {
    throw new PlanError("billing_unavailable", "Private billing is not configured. No payment was requested.", 503);
  }
  if (invoice.binding.network !== billingNetwork(env)) throw new PlanError("payment_not_verified", "Invoice network mismatch.", 409);
  if (!receiptHint || typeof receiptHint !== "string" || receiptHint.length > 2048) {
    throw new PlanError("invalid_receipt", "Provide the private payment's receipt reference.");
  }
  const bindingHash = await termsFingerprint(invoice.binding);
  const response = await env.ZOLANA_BILLING_VERIFIER.fetch(new Request("https://billing.internal/verify-private-receipt", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ invoiceId: invoice.id, bindingHash, network: billingNetwork(env), private: true,
      receiver: invoice.receiver, amountLamports: invoice.amountLamports,
      receiptHint, notBefore: invoice.createdAt, payBefore: invoice.expiresAt }),
  }));
  if (!response.ok) throw new PlanError("verification_unavailable", "Private payment verification is unavailable. Keep this invoice and retry status, not payment.", 503);
  const body = await response.json();
  if (body.status === "pending") return { status: "pending" };
  const receiverHash = await termsFingerprint(invoice.receiver);
  if (body.verified !== true || body.private !== true || body.network !== billingNetwork(env)
    || body.commitment !== "finalized" || body.invoiceId !== invoice.id
    || body.bindingHash !== bindingHash || body.receiverHash !== receiverHash
    || body.amountLamports !== invoice.amountLamports || !/^[a-f0-9]{64,128}$/.test(body.paymentId || "")
    || !Number.isSafeInteger(body.paidAt) || body.paidAt < invoice.createdAt || body.paidAt > invoice.expiresAt) {
    throw new PlanError("payment_not_verified", "The receipt does not establish this invoice's exact private payment.", 409);
  }
  return { status: "verified", paymentId: body.paymentId, paidAt: body.paidAt };
}
