import { PlanError, termsFingerprint } from "../../web/wallet-plan-model.js";
import { verifyBusinessRequest } from "../../web/business-auth.js";
import { verifyMsg } from "../../web/chat.js";
import { checkPrivateExecutions } from "./sol-settlement.js";
import { billingNetwork, plansNamespace } from "./private-billing.js";
import { PlansLedger } from "./plans-ledger.js";

const BUSINESS = /^\/api\/business\/([a-f0-9]{32})(?:\/(commands|access-count))?$/;
const json = (value, status = 200) => Response.json(value, { status, headers: {
  "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
} });
export async function plansRoute(req, env, { clientKey } = {}) {
  const path = new URL(req.url).pathname, business = BUSINESS.exec(path);
  const campaign = ["/api/plans/campaign", "/api/plans/commands"].includes(path);
  if (business?.[2] === "access-count") {
    if (env.WALLET_PLANS || !env.DEVNET_WALLET_PLANS || env.PLANS_TEST_NETWORK !== "devnet") return json({ error: "disabled" }, 404);
    if (req.method !== "GET") return json({ error: "read_only" }, 405);
  }
  if (!campaign && !business) return json({ error: { code: "not_found", message: "This destination is unavailable." } }, 404);
  if (env.PLANS_ENABLED !== "1" || !plansNamespace(env)) {
    return json({ error: { code: "plans_unavailable", message: "Wallet plans are not enabled on this server. Existing wallet access is unchanged." } }, 503);
  }
  if (env.PLANS_PER_IP && !(await env.PLANS_PER_IP.limit({ key: clientKey || "local" })).success) {
    return json({ error: { code: "rate_limited", message: "Too many requests. Wait a minute and retry the same operation." } }, 429);
  }
  const scope = business?.[1] || "campaign", headers = new Headers(req.headers);
  headers.set("x-zigs-plans-scope", scope);
  const namespace = plansNamespace(env);
  return namespace.get(namespace.idFromName(scope)).fetch(new Request(req, { headers }));
}

async function boundedText(req) {
  if (!req.body) return "";
  const reader = req.body.getReader(), chunks = []; let size = 0;
  for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    size += value.length;
    if (size > 131_072) { await reader.cancel(); throw new PlanError("body_too_large", "The request is too large. Split the import into smaller batches.", 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
const registry = (env) => plansNamespace(env).get(plansNamespace(env).idFromName("campaign"));
// Deployment-managed enrollment, independently established from the wallet's
// original ceremony. There is deliberately no browser enrollment endpoint.
async function verifyEnrolledConversion(config, binding, proof) {
  if (!config || !Array.isArray(proof?.approvals) || proof.approvals.length > 7) return false;
  let enrollment;
  try { enrollment = JSON.parse(config)[binding.walletId]; } catch { return false; }
  const keys = enrollment?.seatKeys, threshold = enrollment?.threshold;
  if (!Array.isArray(keys) || keys.length > 7 || !Number.isInteger(threshold) ||
      threshold < 2 || threshold > keys.length || new Set(keys).size !== keys.length ||
      !keys.every((key) => typeof key === "string" && /^[a-f0-9]{64}$/.test(key))) return false;
  const bindingHash = await termsFingerprint(binding), approved = new Set(), now = Date.now();
  for (const approval of proof.approvals) {
    const doc = approval?.document, seat = doc?.by;
    if (!Number.isInteger(seat) || seat < 1 || seat > keys.length || approved.has(seat) ||
        approval.path !== binding.operationId + "-" + seat || doc.bindingHash !== bindingHash ||
        doc.purpose !== "business-conversion" || !Number.isSafeInteger(doc.at) ||
        doc.at > now + 5000 || doc.at < now - 30 * 60_000) continue;
    // Fixed field order matches the recursively sorted v3 native docPayload.
    const fields = { at: doc.at, bindingHash, purpose: "business-conversion" };
    const payload = JSON.stringify(["zigs-doc-v1", binding.walletId, "plan-approvals/" + approval.path, seat, fields]);
    if (await verifyMsg(keys[seat - 1], doc.sig, payload)) approved.add(seat);
  }
  return approved.size >= threshold;
}

export function plansLedgerOptions(env, scope) {
  return {
    scope,
    walletExists: async (walletId) => {
      if (!env.STORE) return null;
      try { return await env.STORE.get(env.STORE.idFromName("g:" + walletId)).walletExists(walletId); }
      catch { return null; }
    },
    claimPayment: (input) => {
      const ns = plansNamespace(env);
      if (!ns) throw new PlanError("verification_unavailable", "Receipt reconciliation is unavailable.", 503);
      return ns.get(ns.idFromName("billing-receipt:" + input.network + ":" + input.paymentId)).claimPrivateReceipt(input.bindingHash);
    },
    bindWallet: (input) => registry(env).bindWalletAssignment(input),
    readBalances: async (walletId) => {
      if (!env.BUSINESS_CHAIN_READER?.fetch) return { ZEC: { status: "unavailable" }, SOL: { status: "unavailable" } };
      const response = await env.BUSINESS_CHAIN_READER.fetch(new Request("https://chain.internal/balances", {
        method: "POST", body: JSON.stringify({ walletId }), headers: { "content-type": "application/json" },
      }));
      if (!response.ok) throw new Error("unavailable");
      const data = await response.json(), balances = {};
      for (const asset of ["ZEC", "SOL"]) {
        const value = data.balances?.[asset];
        balances[asset] = value?.status === "current" && Number.isSafeInteger(value.asOf)
          && value.asOf <= Date.now() && value.asOf > Date.now() - 60_000 && /^(0|[1-9][0-9]{0,38})$/.test(value.amountAtomic)
          ? { status: "current", asOf: value.asOf, amountAtomic: value.amountAtomic }
          : { status: value?.amountAtomic ? "stale" : "unavailable" };
      }
      return balances;
    },
    readSettlement: async (input) => {
      if (!env.BUSINESS_CHAIN_READER?.fetch) return null;
      const bindingHash = await termsFingerprint(input);
      const response = await env.BUSINESS_CHAIN_READER.fetch(new Request("https://chain.internal/settlements", {
        method: "POST", body: JSON.stringify({ ...input, bindingHash }), headers: { "content-type": "application/json" },
      }));
      if (!response.ok) return null;
      const result = await response.json();
      return result.verified === true && result.bindingHash === bindingHash && Number.isSafeInteger(result.expiresAt) && result.expiresAt > Date.now()
        ? checkPrivateExecutions(env, input, result.items, billingNetwork(env)) : null;
    },
    verifyQuorum: async (input) => {
      const binding = { walletId: input.walletId, businessId: input.businessId,
        operationId: input.operationId, billingAdmin: input.billingAdmin };
      if (!env.WALLET_QUORUM_VERIFIER?.fetch) return verifyEnrolledConversion(env.WALLET_SIGNER_ENROLLMENTS, binding, input.proof);
      const response = await env.WALLET_QUORUM_VERIFIER.fetch(new Request("https://quorum.internal/verify-wallet-conversion", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...binding, proof: input.proof }),
      }));
      if (!response.ok) return false;
      const result = await response.json();
      return result.verified === true && result.bindingHash === await termsFingerprint(binding)
        && result.thresholdMet === true && Number.isSafeInteger(result.expiresAt) && result.expiresAt > Date.now();
    },
  };
}

// Organization onboarding is sales-only. Personal Pro uses pro.invoice on the campaign.
const salesOnly = new Set(["business.create", "billing.invoice", "wallet.reserve", "wallet.attach"]);

export class PlansService {
  constructor(storage, env = {}, options = {}) {
    this.storage = storage; this.env = env; this.options = options;
  }
  async alarm() {
    const scope = await this.storage.get("scope");
    if (!scope) return;
    const ledger = new PlansLedger(this.storage, this.env, { ...plansLedgerOptions(this.env, scope), ...this.options, scope });
    const cursor = await this.storage.get("schedule-alarm-cursor");
    const entries = await this.storage.list({ prefix: "schedule:", limit: 100, ...(cursor ? { startAfter: cursor } : {}) });
    const now = this.options.now?.() ?? Date.now();
    let next = cursor ? await this.storage.get("schedule-alarm-next") ?? Infinity : Infinity;
    for (const schedule of entries.values()) {
      if (schedule.status !== "active") continue;
      if (schedule.nextAt <= now) {
        try {
          const result = await ledger.run({ type: "schedule.runDue", walletId: schedule.walletId, id: schedule.id }, schedule.createdBy);
          next = Math.min(next, Math.max(now + 60_000, result.schedule.nextAt));
        } catch {
          // Recheck an active but blocked schedule later; no payment or signature is made.
          next = Math.min(next, now + 3_600_000);
        }
      }
      else next = Math.min(next, schedule.nextAt);
    }
    if (entries.size === 100) {
      await this.storage.put("schedule-alarm-cursor", [...entries.keys()].at(-1));
      await this.storage.put("schedule-alarm-next", next);
      next = Math.min(next, now + 60_000);
    } else {
      await this.storage.delete("schedule-alarm-cursor"); await this.storage.delete("schedule-alarm-next");
    }
    const newlyScheduled = await this.storage.getAlarm();
    if (newlyScheduled != null) next = Math.min(next, newlyScheduled);
    if (Number.isFinite(next)) await this.storage.setAlarm(Math.max(now + 1000, next));
    else await this.storage.deleteAlarm();
  }
  async fetch(req) {
    try {
      const scope = req.headers.get("x-zigs-plans-scope") || "campaign";
      const ledger = new PlansLedger(this.storage, this.env, { ...plansLedgerOptions(this.env, scope), ...this.options, scope });
      if (req.method === "GET" && new URL(req.url).pathname === "/api/plans/campaign" && scope === "campaign") {
        return json(await ledger.campaign());
      }
      if (!["GET", "POST"].includes(req.method)) return json({ error: { code: "method_not_allowed", message: "Use GET or POST." } }, 405);
      const text = await boundedText(req), now = this.options.now?.() ?? Date.now();
      const auth = await verifyBusinessRequest(req, text, now);
      await this.storage.transaction(async (tx) => {
        const key = "nonce:" + auth.actor + ":" + auth.nonce;
        if (await tx.get(key)) throw new PlanError("request_replayed", "This signed request has already been used. Retry with the same operation reference and a fresh request signature.", 409);
        await tx.put(key, auth.expiresAt);
        await tx.put("nonce-expiry:" + String(auth.expiresAt).padStart(16, "0") + ":" + auth.actor + ":" + auth.nonce, key);
        const stale = await tx.list({ prefix: "nonce-expiry:", limit: 64 });
        for (const [name, nonceKey] of stale) {
          if (Number(name.split(":")[1]) >= now) break;
          await tx.delete(nonceKey); await tx.delete(name);
        }
      });
      let command;
      try { command = req.method === "GET" ? { type: "business.snapshot" } : JSON.parse(text); }
      catch { throw new PlanError("invalid_json", "The request body is invalid."); }
      if (salesOnly.has(command?.type)) {
        throw new PlanError("contact_sales", "Contact sales to set up Business access.", 403);
      }
      const result = await ledger.run(command, auth.actor);
      if (new URL(req.url).pathname.endsWith("/access-count")) {
        return json({ assignedWalletCount: result.wallets.length });
      }
      return json(result);
    } catch (error) {
      const known = error instanceof PlanError;
      return json({ error: { code: known ? error.code : "service_unavailable",
        message: known ? error.message : "This operation is unavailable. Keep its reference and retry status before submitting again." } }, known ? error.status : 503);
    }
  }
}

export async function bindWalletAssignment(storage, input) {
  if (!/^[a-f0-9]{20}$/.test(input?.walletId || "") || !/^[a-f0-9]{32}$/.test(input?.businessId || "")
    || !/^[a-f0-9]{32}$/.test(input?.operationId || "")) throw new PlanError("invalid_assignment", "The wallet assignment is invalid.");
  return storage.transaction(async (tx) => {
    const key = "assignment:" + input.walletId, previous = await tx.get(key);
    if (previous && previous.businessId !== input.businessId) {
      throw new PlanError("wallet_already_assigned", "This wallet already belongs to a business.", 409);
    }
    if (previous) return previous;
    const value = { walletId: input.walletId, businessId: input.businessId, operationId: input.operationId };
    await tx.put(key, value); return value;
  });
}
