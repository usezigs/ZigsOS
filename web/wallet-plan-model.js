// Shared commercial and access rules. A browser cache is never entitlement authority.
export const FREE_INDIVIDUAL_LIMIT = 10_000;
export const INDIVIDUAL_PRICE_LAMPORTS = "100000000";
export const PRO_PRICE_LAMPORTS = "1000000000";
export const BUSINESS_WALLET_LIMIT = 10;
export const PLAN_REVISION = 1;
export const BUSINESS_TOOLS = Object.freeze([
  ["team", "Team", "team.manage"], ["treasury", "Treasury", "treasury.read"],
  ["business-recipients", "Recipients", "recipients.read"], ["payouts", "Payouts", "payouts.read"],
  ["payroll", "Payroll", "payroll.read"], ["expenses", "Expenses", "expenses.submit"],
  ["accounting", "Accounting", "exports.read"], ["support", "Support", "support.send"],
].map(Object.freeze));
export const ENTERPRISE_TOOLS = Object.freeze([
  ["Virtual accounts", "USD and EUR virtual accounts"], ["Bank payouts", "Employee and contractor bank payouts"],
  ["Company cards", "Virtual cards, limits, and freezing"], ["Payee portal", "Private payout details and tracking"],
  ["API and webhooks", "Payment status API and signed event webhooks"],
  ["Dedicated support", "Named account management and a dedicated channel"],
].map(Object.freeze));

export class PlanError extends Error {
  constructor(code, message, status = 400) {
    super(message); this.name = "PlanError"; this.code = code; this.status = status;
  }
}
const deny = (code, text, status = 403) => { throw new PlanError(code, text, status); };
export function atomicAmount(value, { positive = false } = {}) {
  if (typeof value === "bigint") value = value.toString();
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,38})$/.test(value)) {
    throw new PlanError("invalid_amount", "Use an exact amount in the asset's smallest unit.");
  }
  const n = BigInt(value);
  if (n > (1n << 128n) - 1n || positive && n === 0n) {
    throw new PlanError("invalid_amount", "The amount is outside the supported range.");
  }
  return n;
}

export function walletPlan(wallet) {
  const plan = wallet?.plan;
  if (!plan) return { kind: "individual", label: "Individual wallet", legacy: true, revision: 0 };
  if (!["individual", "business"].includes(plan.kind)) {
    throw new PlanError("invalid_plan", "This wallet's plan could not be verified.");
  }
  return { ...plan, label: plan.kind === "business" ? "Business wallet" : "Individual wallet",
    legacy: false, revision: plan.revision ?? PLAN_REVISION };
}

export function promotionStatus(value) {
  if (!value || value.available !== true) return { available: false, limit: FREE_INDIVIDUAL_LIMIT,
    claimed: null, remaining: null, text: "Checking free wallet availability…" };
  const { claimed, reserved = 0 } = value;
  if (![claimed, reserved].every((n) => Number.isSafeInteger(n) && n >= 0)
    || claimed + reserved > FREE_INDIVIDUAL_LIMIT) {
    throw new PlanError("invalid_campaign", "Free wallet availability could not be verified.");
  }
  return { available: true, limit: FREE_INDIVIDUAL_LIMIT, claimed, reserved,
    remaining: FREE_INDIVIDUAL_LIMIT - claimed - reserved,
    text: `${claimed.toLocaleString("en-US")} of 10,000 free Individual wallets claimed` };
}

export function planPrice(kind, campaign) {
  if (kind === "business") return { kind, label: "Business wallet · Pro plan",
    lamports: PRO_PRICE_LAMPORTS, display: "1 SOL", interval: "month", unit: "per business",
    walletLimit: BUSINESS_WALLET_LIMIT, members: "Unlimited", confirmed: true };
  if (kind !== "individual") throw new PlanError("invalid_plan", "Choose Individual or Business.");
  const promo = promotionStatus(campaign), free = promo.available && promo.remaining > 0;
  return { kind, label: "Individual wallet", lamports: free ? "0" : INDIVIDUAL_PRICE_LAMPORTS,
    display: free ? "Free" : "0.1 SOL", interval: "once", unit: "per wallet", walletLimit: 1,
    promotionEligible: free, confirmed: promo.available, afterOffer: "0.1 SOL once per wallet",
    monthly: "0 SOL per month" };
}

export const ROLE_PERMISSIONS = Object.freeze({
  admin: Object.freeze(["business.read", "team.manage", "billing.manage", "support.send"]),
  preparer: Object.freeze(["business.read", "support.send"]),
  approver: Object.freeze(["business.read", "support.send"]),
  bookkeeper: Object.freeze(["business.read", "support.send"]),
  member: Object.freeze(["business.read", "support.send"]),
});
export const WALLET_PERMISSIONS = Object.freeze({
  admin: Object.freeze(["treasury.read", "recipients.read", "recipients.propose", "recipients.approve",
    "payouts.read", "payouts.prepare", "payroll.read", "payroll.prepare", "proposals.review", "schedules.manage",
    "expenses.read", "expenses.submit", "expenses.review", "accounting.write", "exports.read"]),
  preparer: Object.freeze(["treasury.read", "recipients.read", "recipients.propose", "payouts.read",
    "payouts.prepare", "payroll.read", "payroll.prepare", "schedules.manage", "expenses.read", "expenses.submit"]),
  approver: Object.freeze(["treasury.read", "recipients.read", "recipients.approve", "payouts.read",
    "payroll.read", "proposals.review", "expenses.read", "expenses.submit", "expenses.review"]),
  bookkeeper: Object.freeze(["treasury.read", "payouts.read", "expenses.read", "expenses.submit",
    "accounting.write", "exports.read"]),
  member: Object.freeze(["treasury.read", "recipients.read", "expenses.read", "expenses.submit"]),
});
const walletCapabilities = new Set(Object.values(WALLET_PERMISSIONS).flat());
const pausedOnLapse = new Set(["recipients.propose", "recipients.approve", "payouts.prepare",
  "payroll.prepare", "schedules.manage", "expenses.submit", "expenses.review"]);

export function subscriptionActive(subscription, now = Date.now()) {
  return subscription?.status === "active" && Number.isSafeInteger(subscription.periodEnd)
    && subscription.periodEnd > now;
}
export function requireBusinessMember(member, businessId, capability) {
  if (!member || member.status !== "accepted" || member.businessId !== businessId) {
    deny("access_denied", "Permission required. Ask a business admin for access.");
  }
  if (!Object.hasOwn(ROLE_PERMISSIONS, member.role)) deny("access_denied", "Permission required.");
  if (capability && !ROLE_PERMISSIONS[member.role].includes(capability)) {
    deny("access_denied", "Permission required. Ask a business admin for access.");
  }
  return member;
}
export function requireWalletPermission({ member, businessId, walletId, capability,
  subscription, now = Date.now() }) {
  requireBusinessMember(member, businessId);
  if (!walletCapabilities.has(capability)) deny("access_denied", "This action is not a business permission.");
  const permissions = member.wallets?.[walletId];
  if (!Array.isArray(permissions) || !permissions.includes(capability)
    || !WALLET_PERMISSIONS[member.role].includes(capability)) {
    deny("access_denied", "Permission required. Ask a business admin for wallet access.");
  }
  if (pausedOnLapse.has(capability) && !subscriptionActive(subscription, now)) {
    deny("subscription_inactive", "Business automation is paused. Custody, recovery, history, and ordinary transfers remain available.");
  }
  return true;
}

export function feeBasisPoints(kind, action) {
  if (!["individual", "business"].includes(kind)) throw new PlanError("invalid_plan", "Plan terms are unavailable.");
  if (action === "swap") return kind === "business" ? 10 : 50;
  if (["defi-deposit", "staking"].includes(action)) return kind === "business" ? 0 : 20;
  if (["transfer", "request", "manual-batch", "reimbursement"].includes(action)) return 0;
  throw new PlanError("unsupported_action", "This action has no configured fee terms.");
}
export function feeBreakdown({ kind, action, amountAtomic, asset, decimals = 9,
  networkFeeAtomic = "0", providerFeeAtomic = "0" }) {
  const amount = atomicAmount(amountAtomic, { positive: true });
  if (!asset || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new PlanError("invalid_asset", "The fee review needs an asset and its precision.");
  }
  const bps = feeBasisPoints(kind, action), fee = amount * BigInt(bps) / 10_000n;
  return { asset, decimals, basis: "input", basisAtomic: amount.toString(), bps,
    rate: (bps / 100).toFixed(2) + "%", zigsFeeAtomic: fee.toString(),
    netAfterZigsFeeAtomic: (amount - fee).toString(),
    networkFeeAtomic: atomicAmount(networkFeeAtomic).toString(),
    providerFeeAtomic: atomicAmount(providerFeeAtomic).toString(), rounding: "down-to-atomic-unit" };
}
function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.keys(value).sort().map((k) => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
}
export async function termsFingerprint(terms) {
  const bytes = new TextEncoder().encode(canonical(terms));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
}
export async function assertFreshReview(review, currentTerms, now = Date.now()) {
  if (!review || !Number.isSafeInteger(review.expiresAt) || review.expiresAt <= now
    || review.fingerprint !== await termsFingerprint(currentTerms)) {
    throw new PlanError("review_expired", "Payment terms changed or expired. Review the current details again.", 409);
  }
  return true;
}

export function nextMonthlyBoundary(start, anchorDay = new Date(start).getUTCDate()) {
  if (!Number.isSafeInteger(start) || !Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) {
    throw new PlanError("invalid_period", "The subscription period is invalid.");
  }
  const date = new Date(start), year = date.getUTCFullYear(), month = date.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(anchorDay, lastDay), date.getUTCHours(),
    date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds());
}
