import { PlanError, termsFingerprint } from "../../web/wallet-plan-model.js";
import { verifyBusinessRequest } from "../../web/business-auth.js";
import { PlansLedger } from "./plans-ledger.js";

const BUSINESS = /^\/api\/business\/([a-f0-9]{32})(?:\/commands)?$/;
const json = (value, status = 200) => Response.json(value, { status, headers: {
  "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
} });
export async function plansRoute(req, env, { clientKey } = {}) {
  const path = new URL(req.url).pathname, business = BUSINESS.exec(path);
  const campaign = ["/api/plans/campaign", "/api/plans/commands"].includes(path);
  if (!campaign && !business) return json({ error: { code: "not_found", message: "This destination is unavailable." } }, 404);
  if (env.PLANS_ENABLED !== "1" || !env.WALLET_PLANS) {
    return json({ error: { code: "plans_unavailable", message: "Wallet plans are not enabled on this server. Existing wallet access is unchanged." } }, 503);
  }
  if (env.PLANS_PER_IP && !(await env.PLANS_PER_IP.limit({ key: clientKey || "local" })).success) {
    return json({ error: { code: "rate_limited", message: "Too many requests. Wait a minute and retry the same operation." } }, 429);
  }
  const scope = business?.[1] || "campaign", headers = new Headers(req.headers);
  headers.set("x-zigs-plans-scope", scope);
  return env.WALLET_PLANS.get(env.WALLET_PLANS.idFromName(scope)).fetch(new Request(req, { headers }));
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
const registry = (env) => env.WALLET_PLANS.get(env.WALLET_PLANS.idFromName("campaign"));
export function plansLedgerOptions(env, scope) {
  return {
    scope,
    walletExists: async (walletId) => {
      if (!env.STORE) return null;
      try { return await env.STORE.get(env.STORE.idFromName("g:" + walletId)).walletExists(walletId); }
      catch { return null; }
    },
    bindWallet: (input) => registry(env).bindWalletAssignment(input),
    verifyQuorum: async (input) => {
      if (!env.WALLET_QUORUM_VERIFIER?.fetch) return false;
      const binding = { walletId: input.walletId, businessId: input.businessId,
        operationId: input.operationId, billingAdmin: input.billingAdmin };
      const response = await env.WALLET_QUORUM_VERIFIER.fetch(new Request("https://quorum.internal/verify-wallet-conversion", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...binding, proof: input.proof }),
      }));
      if (!response.ok) return false;
      const result = await response.json();
      return result.verified === true && result.bindingHash === await termsFingerprint(binding)
        && result.thresholdMet === true && result.expiresAt > Date.now();
    },
  };
}

export class PlansService {
  constructor(storage, env = {}, options = {}) {
    this.storage = storage; this.env = env; this.options = options;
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
      return json(await ledger.run(command, auth.actor));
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
