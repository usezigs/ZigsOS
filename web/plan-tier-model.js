// Plan tiers and what each one adds. Pure rules: no DOM, storage or network.
// A plan decides which optional tools are offered. It never grants signing authority,
// and it never removes custody, approvals, recovery, history or safety checks.
import { BUSINESS_TOOLS, ENTERPRISE_TOOLS } from "./wallet-plan-model.js";

export const PRO_PRICE_LAMPORTS = "1000000000";
export const PRO_PRICE_DISPLAY = "1 SOL";
export const PRO_WALLET_LIMIT = 10;
export const PRO_INTERVAL = "month";
export const PRO_RENEWAL_NOTICE_MS = 7 * 24 * 60 * 60 * 1000;
export const PLAN_TIERS = Object.freeze(["individual", "pro", "enterprise"]);

const feature = (key, label, description, status) => Object.freeze({ key, label, description, status });
// status "available" means the tool exists in this wallet today; "planned" means it does not;
// "sales" means it is arranged with the sales team and not from a wallet.
export const PRO_FEATURES = Object.freeze([
  feature("messages.onchain", "On-chain messages",
    "Send text in shielded Zcash memos from a separate messaging account.", "available"),
  feature("batch.create", "Batch payments",
    "Pay up to eight shielded Zcash recipients in one approved payment.", "available"),
  feature("connection.tor", "Tor connection",
    "Open a separate wallet session through Tor on this device.", "available"),
  feature("activity.filters", "Advanced activity filters",
    "Filter history by asset, direction, counterparty and date.", "planned"),
  feature("activity.exports", "Advanced exports",
    "Export filtered history for your own records.", "planned"),
  feature("portfolio.views", "Advanced portfolio views",
    "Compare assets and time ranges on Home.", "planned"),
  feature("cards.personal", "Personal cards",
    "A card funded from this wallet.", "planned"),
]);
export const ENTERPRISE_FEATURES = Object.freeze([
  ...BUSINESS_TOOLS.map(([key, label]) => feature("org." + key, label, "", "sales")),
  ...ENTERPRISE_TOOLS.map(([label, description]) => feature(
    "org." + label.toLowerCase().replaceAll(" ", "-"), label, description + ".", "sales")),
]);
// Never part of any paid plan. Losing Pro cannot affect these.
export const ESSENTIALS = Object.freeze([
  "Your funds and addresses", "Approval rule and devices", "Backup and recovery",
  "Send, receive and swap", "Activity and transaction status", "Address and network checks",
  "Chat with your devices and contacts",
]);
// What changes when Pro ends. In-flight work is finished, never stranded.
export const PRO_LAPSE = Object.freeze({
  kept: Object.freeze([
    "Everything in Individual, unchanged.",
    "Your messaging account, its funds and its message history.",
    "Receiving on-chain messages and moving funds out of the messaging account.",
    "Batch payments already waiting for approval can still be approved and sent.",
    "A Tor wallet session that is already set up, and the wallet in it.",
  ]),
  paused: Object.freeze([
    "Sending new on-chain messages.",
    "Preparing new batch payments.",
    "Opening the Tor wallet from Settings.",
  ]),
});
const gated = new Set(PRO_FEATURES.filter((item) => item.status === "available").map((item) => item.key));

// Pro is recorded on an Individual wallet's plan by the plan service:
// { kind: "individual", pro: { status: "active" | "cancelled", periodEnd: <ms> } }.
// "cancelled" means it will not renew; access continues until periodEnd.
export function proAccess(plan, now = Date.now()) {
  const pro = plan?.kind === "individual" ? plan.pro : null;
  if (!pro) return { state: "none", periodEnd: null, renews: false };
  const valid = ["active", "cancelled"].includes(pro.status) && Number.isSafeInteger(pro.periodEnd);
  if (!valid) return { state: "unverified", periodEnd: null, renews: false };
  const renews = pro.status === "active";
  if (pro.periodEnd <= now) return { state: "expired", periodEnd: pro.periodEnd, renews: false };
  const ending = !renews || pro.periodEnd - now <= PRO_RENEWAL_NOTICE_MS;
  return { state: ending ? "ending" : "active", periodEnd: pro.periodEnd, renews };
}
export const proActive = (plan, now = Date.now()) => ["active", "ending"].includes(proAccess(plan, now).state);

export function planTier(plan, now = Date.now()) {
  if (plan?.kind === "business") return "enterprise";
  return proActive(plan, now) ? "pro" : "individual";
}
export const tierLabel = (tier) => ({ individual: "Personal", pro: "Pro", enterprise: "Business" })[tier];

// Whether a Pro tool may start new work. `plansEnabled` false means this deployment has
// no plans at all, so nothing is held back. Organization wallets keep the tools they have.
export function planAllows(plan, key, { plansEnabled = true, now = Date.now() } = {}) {
  if (!gated.has(key)) return !PRO_FEATURES.some((item) => item.key === key);
  if (!plansEnabled) return true;
  return planTier(plan, now) !== "individual";
}

const day = (ms) => new Date(ms).toLocaleDateString("en-US",
  { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
export function proStatusText(plan, now = Date.now()) {
  const access = proAccess(plan, now);
  if (access.state === "active") return "Pro is active. Paid period ends " + day(access.periodEnd) + " UTC. No automatic charges.";
  if (access.state === "ending") {
    return access.renews ? "Pro ends " + day(access.periodEnd) + " UTC. Pay again to extend access."
      : "Pro ends " + day(access.periodEnd) + " UTC. It will not renew.";
  }
  if (access.state === "expired") return "Pro ended " + day(access.periodEnd) + ".";
  if (access.state === "unverified") return "Pro status could not be verified.";
  return "";
}
