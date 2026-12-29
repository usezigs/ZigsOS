import {
  BUSINESS_WALLET_LIMIT, FREE_INDIVIDUAL_LIMIT, INDIVIDUAL_PRICE_LAMPORTS, PLAN_REVISION,
  PRO_PRICE_LAMPORTS, PlanError, ROLE_PERMISSIONS, WALLET_PERMISSIONS, nextMonthlyBoundary,
  requireBusinessMember, requireWalletPermission, subscriptionActive, termsFingerprint,
} from "../../web/wallet-plan-model.js";
import { PRO_PRICE_LAMPORTS as WALLET_PRO_PRICE_LAMPORTS, PRO_WALLET_LIMIT } from "../../web/plan-tier-model.js";
import { billingNetwork, privateBillingReady, preparePrivateInvoice, verifyPrivateInvoice } from "./private-billing.js";
import { planSwapQuote } from "./near.js";
import { BusinessOperations } from "./business-operations.js";

const ID = /^[a-f0-9]{32}$/, WALLET = /^[a-f0-9]{20}$/, PUBLIC_KEY = /^[a-f0-9]{64}$/;
const RESERVATION_MS = 30 * 60_000;
const check = (ok, code, message, status = 400) => { if (!ok) throw new PlanError(code, message, status); };
const label = (v, fallback) => typeof v === "string"
  ? v.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 80) || fallback : fallback;
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
const publicInvoice = (invoice) => ({ id: invoice.id, kind: invoice.kind, status: invoice.status,
  amountLamports: invoice.amountLamports, network: invoice.binding.network, route: "zolana-private",
  createdAt: invoice.createdAt, expiresAt: invoice.expiresAt, binding: invoice.binding, receiver: invoice.receiver,
  ...(invoice.status === "paid" ? { paidAt: invoice.paidAt } : {}) });

export class PlansLedger {
  constructor(storage, env = {}, options = {}) {
    this.storage = storage; this.env = env; this.scope = options.scope || "campaign";
    this.now = options.now || (() => Date.now()); this.id = options.id || randomId;
    this.walletExists = options.walletExists || (async () => false);
    this.verifyPayment = options.verifyPayment || ((invoice, hint) => verifyPrivateInvoice(env, invoice, hint));
    this.claimPayment = options.claimPayment || (async () => {
      throw new PlanError("verification_unavailable", "Receipt reconciliation is unavailable. Retry this invoice.", 503);
    });
    this.verifyQuorum = options.verifyQuorum || (async () => false);
    this.bindWallet = options.bindWallet || (async () => { throw new PlanError("binding_unavailable", "Wallet assignment is unavailable.", 503); });
    this.readBalances = options.readBalances || (async () => ({ ZEC: { status: "unavailable" }, SOL: { status: "unavailable" } }));
    this.readSettlement = options.readSettlement || (async () => null);
  }
  async campaign() {
    return this.storage.transaction(async (tx) => {
      await this.pruneClaims(tx);
      const value = await tx.get("campaign") || { claimed: 0, reserved: 0 };
      return { available: true, limit: FREE_INDIVIDUAL_LIMIT, ...value,
        remaining: FREE_INDIVIDUAL_LIMIT - value.claimed - value.reserved, asOf: this.now(),
        billingReady: privateBillingReady(this.env) };
    });
  }
  async pruneClaims(tx) {
    const campaign = await tx.get("campaign") || { claimed: 0, reserved: 0 };
    const pending = await tx.list({ prefix: "reservation:", limit: 100 });
    for (const [reservationKey, walletId] of pending) {
      const key = "creation:" + walletId, claim = await tx.get(key);
      if (!claim || claim.status !== "reserved") { await tx.delete(reservationKey); continue; }
      if (claim.status !== "reserved" || claim.priceLamports !== "0" || claim.expiresAt > this.now()) continue;
      // Never release an uncertain slot: the browser may have created the wallet before disconnecting.
      const exists = await this.walletExists(claim.walletId);
      if (exists === null) continue;
      campaign.reserved--;
      if (exists) {
        campaign.claimed++; claim.status = "confirmed"; claim.confirmedAt = this.now();
        claim.plan = { kind: "individual", revision: PLAN_REVISION, purchase: "launch-offer" };
      }
      else claim.status = "expired";
      await tx.put(key, claim); await tx.delete(reservationKey);
    }
    await tx.put("campaign", campaign);
  }
  async run(command, actor) {
    check(command && typeof command === "object" && PUBLIC_KEY.test(actor), "invalid_request", "The request is invalid.");
    check(typeof command.type === "string", "invalid_request", "Choose a supported operation.");
    if (command.type === "swap.quote") return this.quoteSwap(command, actor);
    if (this.scope === "campaign") return this.runCampaign(command, actor);
    check(ID.test(this.scope), "invalid_business", "The business is unavailable.");
    return this.runBusiness(command, actor);
  }
  async quoteSwap(command, actor) {
    check(WALLET.test(command.walletId), "invalid_wallet", "Choose a wallet.");
    const id = command.walletId;
    if (this.scope === "campaign") {
      const claim = await this.storage.get("creation:" + id);
      check(!await this.storage.get("assignment:" + id), "plan_changed", "Refresh this wallet's plan.", 409);
      check(claim ? claim.status === "confirmed" && claim.actor === actor : await this.walletExists(id) === true,
        "access_denied", "The wallet is unavailable.", 403);
      check(command.revision === (claim?.plan?.revision ?? PLAN_REVISION), "plan_changed", "Refresh the wallet plan before quoting.", 409);
      return planSwapQuote(this.env, command, "individual");
    }
    const member = await this.storage.get("member:" + actor), business = await this.storage.get("business");
    requireWalletPermission({ member, businessId: this.scope, walletId: id, capability: "treasury.read",
      subscription: business?.subscription, now: this.now() });
    check(business?.wallets[id]?.status === "attached" && subscriptionActive(business.subscription, this.now()),
      "subscription_inactive", "An active Business subscription is required for this rate.", 409);
    check(command.revision === (business.wallets[id].plan?.revision ?? PLAN_REVISION), "plan_changed", "Refresh the wallet plan before quoting.", 409);
    return planSwapQuote(this.env, command, "business");
  }
  async runCampaign(command, actor) {
    if (command.type === "creation.status") {
      const claim = await this.storage.get("creation:" + command.walletId);
      check(claim?.actor === actor, "access_denied", "Wallet creation is unavailable.", 403);
      return { claim, invoice: claim.invoiceId ? publicInvoice(await this.storage.get("invoice:" + claim.invoiceId)) : null };
    }
    if (command.type === "creation.reserve") return this.reserveCreation(command, actor);
    if (command.type === "creation.confirm") return this.confirmCreation(command, actor);
    if (command.type === "billing.confirm") return this.confirmInvoice(command, actor);
    if (command.type === "pro.status") return this.proStatus(command, actor);
    if (command.type === "pro.invoice") return this.createWalletProInvoice(command, actor);
    if (command.type === "pro.attach") return this.attachWalletPro(command, actor);
    if (command.type === "pro.detach") return this.detachWalletPro(command, actor);
    if (command.type === "pro.cancel") return this.cancelWalletPro(command, actor);
    if (command.type === "creation.release") {
      return this.storage.transaction(async (tx) => {
        const key = "creation:" + command.walletId, claim = await tx.get(key);
        check(claim?.actor === actor, "access_denied", "Wallet creation is unavailable.", 403);
        if (claim.status === "confirmed" || claim.status === "cancelled") return { claim };
        check(!claim.invoiceId, "invoice_pending", "Resume the existing invoice to reconcile this purchase.", 409);
        const exists = await this.walletExists(claim.walletId);
        check(exists === false, "creation_uncertain", "Check the existing creation before releasing its place.", 409);
        if (claim.status === "reserved" && claim.priceLamports === "0") {
          const campaign = await tx.get("campaign"); campaign.reserved--; await tx.put("campaign", campaign);
          await tx.delete(claim.reservationKey);
        }
        claim.status = "cancelled"; await tx.put(key, claim); return { claim };
      });
    }
    throw new PlanError("unsupported_operation", "This plan operation is unavailable.", 404);
  }
  // Pro is a prepaid monthly record on an Individual wallet. It only says which optional
  // tools the wallet's devices offer; it is never consulted for signing or custody.
  // The wallet ID is the capability to read the record and to pay for a period.
  async proWallet(tx, walletId) {
    check(WALLET.test(walletId || ""), "invalid_wallet", "Choose a wallet.");
    check(!await tx.get("assignment:" + walletId), "plan_changed", "This wallet belongs to an organization.", 409);
    const claim = await tx.get("creation:" + walletId);
    check(claim ? claim.status === "confirmed" : await this.walletExists(walletId) === true,
      "access_denied", "The wallet is unavailable.", 403);
    const rec = await tx.get("pro:" + walletId) || null;
    if (!rec?.subscriptionActor) return rec;
    const sub = await tx.get("pro-sub:" + rec.subscriptionActor);
    if (!sub || !sub.wallets?.includes(walletId)) return rec;
    return { ...rec, status: sub.status, periodStart: sub.periodStart,
      periodEnd: sub.periodEnd, anchorDay: sub.anchorDay, actor: sub.actor };
  }
  publicPro(record, extra = {}) {
    const pro = record?.periodEnd ? { status: record.status, periodStart: record.periodStart,
      periodEnd: record.periodEnd, revision: record.revision } : null;
    return { pro, priceLamports: WALLET_PRO_PRICE_LAMPORTS, walletLimit: PRO_WALLET_LIMIT,
      serverTime: this.now(), billingReady: privateBillingReady(this.env),
      automaticDebits: false, ...extra };
  }
  async proFlags(tx, walletId, record, actor) {
    const sub = await tx.get("pro-sub:" + actor);
    const subActive = Boolean(sub?.periodEnd > this.now());
    const covered = subActive && Boolean(sub.wallets?.includes(walletId));
    const walletActive = Boolean(record?.periodEnd > this.now());
    const used = sub?.wallets?.length || 0;
    return {
      canAttach: subActive && !covered && !walletActive && used < PRO_WALLET_LIMIT,
      atWalletLimit: subActive && !covered && !walletActive && used >= PRO_WALLET_LIMIT,
      canDetach: covered && used > 1,
    };
  }
  async proStatus(c, actor) {
    const record = await this.proWallet(this.storage, c.walletId);
    return this.publicPro(record, await this.proFlags(this.storage, c.walletId, record, actor));
  }
  async attachWalletPro(c, actor) {
    return this.storage.transaction(async (tx) => {
      const old = await this.proWallet(tx, c.walletId) || { revision: 0 };
      const sub = await tx.get("pro-sub:" + actor);
      check(sub?.periodEnd > this.now(), "pro_inactive", "Start Pro first to include wallets.", 409);
      const wallets = sub.wallets || [];
      if (!wallets.includes(c.walletId)) {
        check(!(old.periodEnd > this.now()), "pro_active", "Pro is already active on this wallet.", 409);
        check(wallets.length < PRO_WALLET_LIMIT, "wallet_limit",
          `Pro covers up to ${PRO_WALLET_LIMIT} wallets. Detach one to add another.`, 409);
        sub.wallets = [...wallets, c.walletId];
        await tx.put("pro-sub:" + actor, sub);
      }
      const next = { status: sub.status, periodStart: sub.periodStart, periodEnd: sub.periodEnd,
        anchorDay: sub.anchorDay, invoiceId: sub.invoiceId, actor, subscriptionActor: actor,
        revision: old.revision + 1 };
      await tx.put("pro:" + c.walletId, next);
      return this.publicPro(next, await this.proFlags(tx, c.walletId, next, actor));
    });
  }
  async detachWalletPro(c, actor) {
    return this.storage.transaction(async (tx) => {
      const old = await this.proWallet(tx, c.walletId);
      const sub = await tx.get("pro-sub:" + actor);
      check(sub?.wallets?.includes(c.walletId), "not_attached", "This wallet is not attached to your Pro plan.", 409);
      check(sub.wallets.length > 1, "last_wallet", "Keep at least one wallet on your Pro plan.", 409);
      sub.wallets = sub.wallets.filter((id) => id !== c.walletId);
      await tx.put("pro-sub:" + actor, sub);
      const next = { revision: (old?.revision || 0) + 1 };
      await tx.put("pro:" + c.walletId, next);
      return this.publicPro(next, await this.proFlags(tx, c.walletId, next, actor));
    });
  }
  async createWalletProInvoice(c, actor) {
    check(privateBillingReady(this.env), "billing_unavailable", "Private billing is not configured. No payment was requested.", 503);
    check(c.expectedPriceLamports === WALLET_PRO_PRICE_LAMPORTS, "price_changed", "The Pro price changed. Review it again.", 409);
    return this.storage.transaction(async (tx) => {
      const record = await this.proWallet(tx, c.walletId) || { revision: 0 };
      check(c.expectedRevision === record.revision, "period_changed", "Pro changed for this wallet. Review it again.", 409);
      const open = record.pendingInvoiceId ? await tx.get("invoice:" + record.pendingInvoiceId) : null;
      // One open invoice per wallet, so two devices cannot both pay for the same period.
      const live = open?.status === "pending" && open.expiresAt > this.now();
      check(!live || open.actor === actor, "invoice_pending", "Another device is paying for Pro. Try again in 30 minutes.", 409);
      // An expired unpaid invoice is handed back to its payer once more, so a payment made
      // in time can still be confirmed with its receipt before a new invoice replaces it.
      if (live || (open?.status === "pending" && open.actor === actor && c.replaceExpired !== true)) {
        return { invoice: publicInvoice(open), ...this.publicPro(record) };
      }
      const invoice = await this.invoice("wallet-pro", actor, WALLET_PRO_PRICE_LAMPORTS, { walletId: c.walletId,
        purpose: "wallet-pro-month", proRevision: record.revision, periodStart: "on-confirmed-payment" });
      record.pendingInvoiceId = invoice.id;
      await tx.put("invoice:" + invoice.id, invoice); await tx.put("pro:" + c.walletId, record);
      return { invoice: publicInvoice(invoice), ...this.publicPro(record) };
    });
  }
  // Stops renewal reminders. The paid period is kept and nothing is refunded.
  async cancelWalletPro(c, actor) {
    return this.storage.transaction(async (tx) => {
      const record = await this.proWallet(tx, c.walletId);
      check(record?.periodEnd > this.now(), "pro_inactive", "Pro is not active for this wallet.", 409);
      check(record.actor === actor, "access_denied", "Only the device that paid for Pro can stop it.", 403);
      record.status = "cancelled"; await tx.put("pro:" + c.walletId, record);
      const sub = await tx.get("pro-sub:" + actor);
      if (sub?.wallets?.includes(c.walletId)) {
        sub.status = "cancelled"; await tx.put("pro-sub:" + actor, sub);
      }
      return { ...this.publicPro(record), custodyPreserved: true };
    });
  }
  async applyWalletProPayment(tx, invoice, paidAt) {
    const wid = invoice.binding.walletId, key = "pro:" + wid;
    const old = await this.proWallet(tx, wid) || { revision: 0 };
    const subKey = "pro-sub:" + invoice.actor, oldSub = await tx.get(subKey);
    // Every verified payment adds one period, even if another was confirmed first.
    const baseEnd = Math.max(old.periodEnd || 0, oldSub?.periodEnd || 0);
    const contiguous = baseEnd > paidAt, start = contiguous ? baseEnd : paidAt;
    const anchorDay = contiguous ? (old.anchorDay || oldSub?.anchorDay) : new Date(start).getUTCDate();
    const periodStart = contiguous ? (old.periodStart || oldSub?.periodStart || start) : start;
    const periodEnd = nextMonthlyBoundary(start, anchorDay);
    const prevWallets = contiguous && oldSub?.wallets ? oldSub.wallets : [];
    const wallets = prevWallets.includes(wid) ? prevWallets : [...prevWallets, wid].slice(0, PRO_WALLET_LIMIT);
    await tx.put(subKey, { status: "active", periodStart, periodEnd, anchorDay,
      invoiceId: invoice.id, actor: invoice.actor, wallets });
    await tx.put(key, { status: "active", periodStart, periodEnd, anchorDay, invoiceId: invoice.id,
      actor: invoice.actor, subscriptionActor: invoice.actor, revision: old.revision + 1 });
  }
  async reserveCreation(c, actor) {
    check(WALLET.test(c.walletId || "") && ID.test(c.creationId || ""), "invalid_creation", "The wallet creation reference is invalid.");
    return this.storage.transaction(async (tx) => {
      await this.pruneClaims(tx);
      const key = "creation:" + c.walletId, existing = await tx.get(key);
      if (existing && !["expired", "cancelled"].includes(existing.status)) {
        check(existing.actor === actor && existing.creationId === c.creationId, "creation_conflict", "A different creation already uses this reference.", 409);
        return { claim: existing, invoice: existing.invoiceId ? publicInvoice(await tx.get("invoice:" + existing.invoiceId)) : null };
      }
      if (existing) check(existing.actor === actor && existing.creationId === c.creationId,
        "creation_conflict", "The creation reference cannot be reassigned.", 409);
      const campaign = await tx.get("campaign") || { claimed: 0, reserved: 0 };
      const free = campaign.claimed + campaign.reserved < FREE_INDIVIDUAL_LIMIT;
      const priceLamports = free ? "0" : INDIVIDUAL_PRICE_LAMPORTS;
      check(c.expectedPriceLamports === priceLamports, "price_changed", "Availability changed. Review the current wallet price again.", 409);
      if (!free) check(privateBillingReady(this.env), "billing_unavailable", "Private mainnet billing is not configured. No payment was requested.", 503);
      const claim = { creationId: c.creationId, walletId: c.walletId, actor, priceLamports,
        status: free ? "reserved" : "payment-pending", createdAt: this.now(), expiresAt: this.now() + RESERVATION_MS };
      let invoice = null;
      if (free) {
        campaign.reserved++; await tx.put("campaign", campaign);
        claim.reservationKey = "reservation:" + String(claim.expiresAt).padStart(16, "0") + ":" + claim.walletId;
        await tx.put(claim.reservationKey, claim.walletId);
      }
      else {
        invoice = await this.invoice("individual", actor, INDIVIDUAL_PRICE_LAMPORTS,
          { walletId: c.walletId, creationId: c.creationId, purpose: "individual-wallet" });
        claim.invoiceId = invoice.id; await tx.put("invoice:" + invoice.id, invoice);
      }
      await tx.put(key, claim);
      return { claim, invoice: invoice ? publicInvoice(invoice) : null };
    });
  }
  async confirmCreation(c, actor) {
    return this.storage.transaction(async (tx) => {
      const key = "creation:" + c.walletId, claim = await tx.get(key);
      check(claim?.actor === actor && claim.creationId === c.creationId, "access_denied", "Wallet creation is unavailable.", 403);
      if (claim.status === "confirmed") return { claim };
      check(["reserved", "payment-confirmed"].includes(claim.status), "creation_not_authorized", "Confirm this wallet's free place or payment before continuing.", 409);
      check(await this.walletExists(claim.walletId) === true, "creation_pending", "Wallet creation is still pending. Resume this creation instead of starting another.", 409);
      if (claim.priceLamports === "0") {
        const campaign = await tx.get("campaign"); campaign.reserved--; campaign.claimed++;
        check(campaign.claimed <= FREE_INDIVIDUAL_LIMIT && campaign.reserved >= 0, "campaign_conflict", "Free place reconciliation is pending.", 409);
        await tx.put("campaign", campaign);
        await tx.delete(claim.reservationKey);
      }
      claim.status = "confirmed"; claim.confirmedAt = this.now();
      claim.plan = { kind: "individual", revision: PLAN_REVISION, purchase: claim.invoiceId || "launch-offer" };
      await tx.put(key, claim); return { claim };
    });
  }
  async invoice(kind, actor, amountLamports, context) {
    const id = this.id(), createdAt = this.now(), expiresAt = createdAt + RESERVATION_MS;
    const receiver = this.env.ZOLANA_BILLING_RECEIVER;
    const invoice = { id, kind, actor, amountLamports, status: "pending", createdAt, expiresAt, receiver,
      binding: { version: 1, invoiceId: id, kind, actor, amountLamports, network: billingNetwork(this.env),
        route: "zolana-private", receiverHash: await termsFingerprint(receiver), createdAt, expiresAt, ...context } };
    await preparePrivateInvoice(this.env, invoice);
    return invoice;
  }
  async confirmInvoice(c, actor) {
    const invoice = await this.storage.get("invoice:" + c.invoiceId);
    if (this.scope === "campaign") check(invoice?.actor === actor, "access_denied", "The invoice is unavailable.", 403);
    else {
      const member = await this.storage.get("member:" + actor);
      requireBusinessMember(member, this.scope, "billing.manage");
      check(invoice?.binding.businessId === this.scope, "access_denied", "The invoice is unavailable.", 403);
    }
    if (invoice.status === "paid") return { invoice: publicInvoice(invoice) };
    const verified = await this.verifyPayment(invoice, c.receiptHint);
    if (verified.status === "pending") return { invoice: publicInvoice(invoice), pending: true };
    check(verified.status === "verified" && typeof verified.paymentId === "string", "payment_not_verified", "Private payment has not been verified.", 409);
    const bindingHash = await termsFingerprint(invoice.binding);
    check(await this.claimPayment({ network: invoice.binding.network, paymentId: verified.paymentId, bindingHash }),
      "payment_reused", "This receipt belongs to another invoice.", 409);
    return this.storage.transaction(async (tx) => {
      if (this.scope !== "campaign") requireBusinessMember(await tx.get("member:" + actor), this.scope, "billing.manage");
      const current = await tx.get("invoice:" + invoice.id);
      if (current.status === "paid") return { invoice: publicInvoice(current) };
      const used = await tx.get("payment:" + verified.paymentId);
      check(!used || used === invoice.id, "payment_reused", "This receipt belongs to another invoice.", 409);
      current.status = "paid"; current.paidAt = verified.paidAt;
      await tx.put("payment:" + verified.paymentId, invoice.id);
      await tx.put("invoice:" + invoice.id, current);
      if (invoice.kind === "individual") {
        const claim = await tx.get("creation:" + invoice.binding.walletId);
        check(claim?.invoiceId === invoice.id, "creation_conflict", "The creation needs reconciliation.", 409);
        claim.status = "payment-confirmed"; await tx.put("creation:" + claim.walletId, claim);
      } else if (invoice.kind === "wallet-pro") {
        await this.applyWalletProPayment(tx, invoice, verified.paidAt);
      } else {
        const business = await tx.get("business");
        const old = business.subscription;
        const contiguous = old?.periodEnd > verified.paidAt;
        const start = contiguous ? old.periodEnd : verified.paidAt;
        const anchorDay = contiguous ? old.anchorDay : new Date(start).getUTCDate();
        check(invoice.binding.subscriptionRevision === (old?.revision || 0),
          "period_changed", "Subscription terms changed. Reconcile this payment before renewing again.", 409);
        business.subscription = { status: "active", periodStart: start,
          periodEnd: nextMonthlyBoundary(start, anchorDay), anchorDay, cancelAtPeriodEnd: false,
          invoiceId: invoice.id, revision: (old?.revision || 0) + 1 };
        business.revision++; await tx.put("business", business);
      }
      return { invoice: publicInvoice(current) };
    });
  }
  async runBusiness(c, actor) {
    if (c.type === "business.create") return this.createBusiness(c, actor);
    if (c.type === "member.accept") return this.acceptInvitation(c, actor);
    const member = await this.storage.get("member:" + actor);
    requireBusinessMember(member, this.scope);
    const business = await this.storage.get("business");
    check(!!business, "access_denied", "Permission required.", 403);
    if (c.type === "business.snapshot") return this.storage.transaction(async (tx) => {
      const current = await tx.get("member:" + actor);
      requireBusinessMember(current, this.scope);
      return this.snapshot(await tx.get("business"), current);
    });
    if (c.type === "billing.confirm") return this.confirmInvoice(c, actor);
    if (c.type === "billing.status") {
      requireBusinessMember(member, this.scope, "billing.manage");
      const invoice = await this.storage.get("invoice:" + c.invoiceId);
      check(invoice?.binding.businessId === this.scope, "access_denied", "The invoice is unavailable.", 403);
      return { invoice: publicInvoice(invoice) };
    }
    if (c.type === "billing.invoice") return this.createProInvoice(c, member);
    if (c.type === "billing.cancel") return this.cancelSubscription(member);
    if (c.type === "member.invite") return this.inviteMember(c, member);
    if (c.type === "member.revoke") return this.revokeMember(c, member);
    if (c.type === "member.update") return this.updateMember(c, member);
    if (c.type === "invitation.revoke") return this.storage.transaction(async (tx) => {
      requireBusinessMember(await tx.get("member:" + actor), this.scope, "team.manage");
      const invite = await tx.get("invite:" + c.inviteId);
      check(invite?.status === "pending", "invitation_unavailable", "This pending invitation is unavailable.", 409);
      invite.status = "revoked"; await tx.put("invite:" + invite.id, invite); return { revoked: true };
    });
    if (c.type === "member.list") {
      requireBusinessMember(member, this.scope, "team.manage");
      return this.storage.transaction(async (tx) => {
        requireBusinessMember(await tx.get("member:" + actor), this.scope, "team.manage");
        const entries = await tx.list({ prefix: "member:", limit: 100,
          ...(c.cursor ? { startAfter: c.cursor } : {}) });
        return { members: [...entries.values()], cursor: entries.size === 100 ? [...entries.keys()].at(-1) : null };
      });
    }
    if (c.type === "invitation.list") {
      requireBusinessMember(member, this.scope, "team.manage");
      return this.storage.transaction(async (tx) => {
        requireBusinessMember(await tx.get("member:" + actor), this.scope, "team.manage");
        const entries = await tx.list({ prefix: "invite:", limit: 100,
          ...(c.cursor ? { startAfter: c.cursor } : {}) });
        return { invitations: [...entries.values()].map(({ tokenHash, ...value }) => value),
          cursor: entries.size === 100 ? [...entries.keys()].at(-1) : null };
      });
    }
    if (c.type === "wallet.reserve") return this.reserveWallet(c, member);
    if (c.type === "wallet.attach") return this.attachWallet(c, member);
    if (c.type === "wallet.permission") {
      return this.storage.transaction(async (tx) => {
        const context = await new BusinessOperations(this).access(tx, actor, c.walletId, c.capability);
        return { allowed: true, memberRevision: context.member.revision, planRevision: context.business.revision };
      });
    }
    const operation = await new BusinessOperations(this).run(c, actor);
    if (operation) return operation;
    throw new PlanError("unsupported_operation", "This business operation is unavailable.", 404);
  }
  async createBusiness(c, actor) {
    return this.storage.transaction(async (tx) => {
      const exists = await tx.get("business");
      if (exists) {
        const member = await tx.get("member:" + actor);
        requireBusinessMember(member, this.scope, "billing.manage"); return this.snapshot(exists, member);
      }
      const business = { id: this.scope, label: label(c.label, "Business"), createdAt: this.now(),
        revision: 1, adminCount: 1, wallets: {}, subscription: null };
      await tx.put("business", business);
      await tx.put("scope", this.scope);
      await tx.put("member:" + actor, { id: actor, businessId: this.scope, label: "Admin", role: "admin",
        status: "accepted", wallets: {}, revision: 1, joinedAt: this.now() });
      return { business };
    });
  }
  snapshot(business, member) {
    const wallets = Object.values(business.wallets).filter((w) => w.status === "attached" && member.wallets?.[w.id]?.length);
    return { business: { id: business.id, label: business.label, revision: business.revision,
      subscription: business.subscription, walletCount: Object.values(business.wallets)
        .filter((w) => w.status === "attached" || w.expiresAt > this.now()).length,
      walletLimit: BUSINESS_WALLET_LIMIT }, member, wallets, billingReady: privateBillingReady(this.env) };
  }
  async createProInvoice(c, member) {
    requireBusinessMember(member, this.scope, "billing.manage");
    check(privateBillingReady(this.env), "billing_unavailable", "Private mainnet billing is not configured. No payment was requested.", 503);
    return this.storage.transaction(async (tx) => {
      requireBusinessMember(await tx.get("member:" + member.id), this.scope, "billing.manage");
      const business = await tx.get("business");
      const count = Object.values(business.wallets).filter((w) => w.status === "attached" || w.expiresAt > this.now()).length;
      check(!c.forWallet || count < BUSINESS_WALLET_LIMIT || business.wallets[c.forWallet], "wallet_limit", "This business already uses all ten wallet places.", 409);
      const revision = business.subscription?.revision || 0;
      const key = "invoice-period:" + revision, previous = await tx.get(key);
      if (previous) {
        const invoice = await tx.get("invoice:" + previous);
        if (invoice.status !== "cancelled" && (invoice.status === "paid" || invoice.expiresAt > this.now())) return { invoice: publicInvoice(invoice) };
      }
      const invoice = await this.invoice("pro", member.id, PRO_PRICE_LAMPORTS, { businessId: this.scope,
        purpose: "pro-month", subscriptionRevision: revision, periodStart: "on-confirmed-payment" });
      await tx.put("invoice:" + invoice.id, invoice); await tx.put(key, invoice.id);
      return { invoice: publicInvoice(invoice) };
    });
  }
  async cancelSubscription(member) {
    requireBusinessMember(member, this.scope, "billing.manage");
    return this.storage.transaction(async (tx) => {
      requireBusinessMember(await tx.get("member:" + member.id), this.scope, "billing.manage");
      const business = await tx.get("business");
      if (business.subscription) business.subscription.cancelAtPeriodEnd = true;
      business.revision++; await tx.put("business", business);
      return { subscription: business.subscription, custodyPreserved: true, automaticDebits: false };
    });
  }
  async inviteMember(c, member) {
    requireBusinessMember(member, this.scope, "team.manage");
    check(Object.hasOwn(ROLE_PERMISSIONS, c.role), "invalid_role", "Choose an existing business role.");
    check(c.wallets && typeof c.wallets === "object" && !Array.isArray(c.wallets), "invalid_grants", "Choose explicit wallet permissions.");
    return this.storage.transaction(async (tx) => {
    requireBusinessMember(await tx.get("member:" + member.id), this.scope, "team.manage");
    const business = await tx.get("business"), wallets = {};
    for (const [id, permissions] of Object.entries(c.wallets)) {
      check(business.wallets[id]?.status === "attached" && Array.isArray(permissions)
        && permissions.every((p) => WALLET_PERMISSIONS[c.role].includes(p)), "invalid_grants", "A selected wallet permission is unavailable.");
      wallets[id] = [...new Set(permissions)];
    }
    if (ID.test(c.operationId || "")) {
      const previous = await tx.get("invite-operation:" + member.id + ":" + c.operationId);
      if (previous) {
        const original = await tx.get("invite:" + previous.invitation.id);
        check(await termsFingerprint({ role: original.role, label: original.label, wallets: original.wallets })
          === await termsFingerprint({ role: c.role, label: label(c.label, "Member"), wallets }),
        "operation_changed", "This invitation reference already contains different duties. Review its current state before starting another invitation.", 409);
        return previous;
      }
    }
    const token = this.id() + this.id(), tokenHash = await termsFingerprint(token), id = this.id();
    const invite = { id, role: c.role, label: label(c.label, "Member"), wallets, status: "pending",
      tokenHash, createdAt: this.now(), expiresAt: this.now() + 7 * 24 * 60 * 60_000 };
    await tx.put("invite:" + id, invite);
    const result = { invitation: { id, role: invite.role, status: invite.status, expiresAt: invite.expiresAt }, token };
    if (ID.test(c.operationId || "")) await tx.put("invite-operation:" + member.id + ":" + c.operationId, result);
    return result;
    });
  }
  async acceptInvitation(c, actor) {
    return this.storage.transaction(async (tx) => {
      const key = "invite:" + c.inviteId, invite = await tx.get(key);
      check(invite && ["pending", "accepted"].includes(invite.status)
        && invite.tokenHash === await termsFingerprint(c.token), "invitation_unavailable", "This invitation is unavailable.", 403);
      if (invite.status === "accepted") {
        check(invite.acceptedBy === actor, "invitation_unavailable", "This invitation is unavailable.", 403);
        const existing = await tx.get("member:" + actor);
        check(existing?.status === "accepted", "access_denied", "This membership was revoked.", 403);
        return { member: existing };
      }
      check(invite.expiresAt > this.now(), "invitation_expired", "Ask an admin for a new invitation.", 409);
      const previous = await tx.get("member:" + actor);
      check(!previous, "membership_exists", "This identity already has a membership. An admin must review any change explicitly.", 409);
      const business = await tx.get("business");
      const member = { id: actor, businessId: this.scope, label: invite.label, role: invite.role,
        status: "accepted", wallets: invite.wallets, revision: (previous?.revision || 0) + 1, joinedAt: this.now() };
      if (invite.role === "admin" && previous?.role !== "admin") { business.adminCount++; await tx.put("business", business); }
      invite.status = "accepted"; invite.acceptedBy = actor;
      await tx.put(key, invite); await tx.put("member:" + actor, member); return { member };
    });
  }
  async revokeMember(c, member) {
    requireBusinessMember(member, this.scope, "team.manage");
    check(PUBLIC_KEY.test(c.memberId || ""), "invalid_member", "Choose a current member.");
    return this.storage.transaction(async (tx) => {
      requireBusinessMember(await tx.get("member:" + member.id), this.scope, "team.manage");
      const key = "member:" + c.memberId, target = await tx.get(key), business = await tx.get("business");
      check(target, "member_unavailable", "This member is unavailable.", 404);
      if (target.status === "revoked") return { revoked: true };
      check(target.role !== "admin" || business.adminCount > 1, "last_admin", "Keep another accepted billing admin before revoking this admin.", 409);
      if (target.role === "admin") business.adminCount--;
      target.status = "revoked"; target.revision++; target.wallets = {}; target.revokedAt = this.now();
      business.revision++; await tx.put(key, target); await tx.put("business", business);
      return { revoked: true, memberRevision: target.revision };
    });
  }
  async updateMember(c, member) {
    requireBusinessMember(member, this.scope, "team.manage");
    check(PUBLIC_KEY.test(c.memberId || "") && Object.hasOwn(ROLE_PERMISSIONS, c.role), "invalid_member", "Choose a member and an existing role.");
    return this.storage.transaction(async (tx) => {
      requireBusinessMember(await tx.get("member:" + member.id), this.scope, "team.manage");
      const target = await tx.get("member:" + c.memberId), business = await tx.get("business");
      check(target && target.revision === c.expectedRevision, "member_changed", "Review the latest membership before changing access.", 409);
      const wallets = {};
      for (const [walletId, grants] of Object.entries(c.wallets || {})) {
        check(business.wallets[walletId]?.status === "attached" && Array.isArray(grants)
          && grants.every((grant) => WALLET_PERMISSIONS[c.role].includes(grant)), "invalid_grants", "Choose explicit duties allowed by this role.");
        wallets[walletId] = [...new Set(grants)];
      }
      const wasAdmin = target.role === "admin" && target.status === "accepted", becomesAdmin = c.role === "admin";
      check(!wasAdmin || becomesAdmin || business.adminCount > 1, "last_admin", "Keep another accepted billing admin.", 409);
      business.adminCount += Number(becomesAdmin) - Number(wasAdmin); business.revision++;
      Object.assign(target, { role: c.role, wallets, status: "accepted", revision: target.revision + 1,
        label: label(c.label, target.label),
        updatedBy: member.id, updatedAt: this.now() });
      await tx.put("member:" + target.id, target); await tx.put("business", business);
      return { member: target, signingAuthorityGranted: false };
    });
  }
  async reserveWallet(c, member) {
    requireBusinessMember(member, this.scope, "billing.manage");
    check(WALLET.test(c.walletId || "") && ID.test(c.operationId || ""), "invalid_wallet", "The wallet reference is invalid.");
    check(["new", "conversion"].includes(c.mode || "conversion"), "invalid_wallet", "Choose creation or conversion.");
    if (c.mode === "new") check(await this.walletExists(c.walletId) === false,
      "wallet_already_exists", "Use the existing wallet's authorized conversion flow.", 409);
    return this.storage.transaction(async (tx) => {
      requireBusinessMember(await tx.get("member:" + member.id), this.scope, "billing.manage");
      const business = await tx.get("business");
      check(subscriptionActive(business.subscription, this.now()), "subscription_inactive", "Confirm an active Pro subscription before adding a wallet.", 403);
      const old = business.wallets[c.walletId];
      if (old && (old.status === "attached" || old.expiresAt > this.now())) return { reservation: old };
      const count = Object.values(business.wallets).filter((w) => w.status === "attached" || w.expiresAt > this.now()).length;
      check(count < BUSINESS_WALLET_LIMIT, "wallet_limit", "This business already uses all ten wallet places.", 409);
      const reservation = { id: c.walletId, operationId: c.operationId, status: "reserved", actor: member.id,
        mode: c.mode || "conversion", expiresAt: this.now() + RESERVATION_MS };
      business.wallets[c.walletId] = reservation; business.revision++;
      await tx.put("business", business); return { reservation };
    });
  }
  async attachWallet(c, member) {
    requireBusinessMember(member, this.scope, "billing.manage");
    const business = await this.storage.get("business"), reservation = business.wallets[c.walletId];
    check(reservation?.actor === member.id && reservation.operationId === c.operationId,
      "wallet_reservation_required", "Reserve a business wallet place before conversion.", 409);
    if (reservation.status === "attached") return { wallet: reservation };
    check(reservation.expiresAt > this.now(), "reservation_expired", "The wallet place expired. Review availability again.", 409);
    if (reservation.mode === "new") {
      check(await this.walletExists(c.walletId) === true, "creation_pending", "Create the reserved wallet before confirming its assignment.", 409);
    } else check(await this.verifyQuorum({ walletId: c.walletId, businessId: this.scope, operationId: c.operationId,
      billingAdmin: member.id, proof: c.proof }), "quorum_required", "The existing wallet's signer quorum must authorize this conversion.", 403);
    return this.storage.transaction(async (tx) => {
      const current = await tx.get("business"), latestMember = await tx.get("member:" + member.id);
      requireBusinessMember(latestMember, this.scope, "billing.manage");
      check(subscriptionActive(current.subscription, this.now()), "subscription_inactive", "The subscription changed. Review conversion again.", 409);
      const slot = current.wallets[c.walletId];
      check(slot?.operationId === c.operationId && (slot.status === "attached" || slot.expiresAt > this.now()),
        "reservation_expired", "The wallet place needs reconciliation.", 409);
      await this.bindWallet({ walletId: c.walletId, businessId: this.scope, operationId: c.operationId, actor: member.id });
      slot.status = "attached"; slot.attachedAt ??= this.now(); slot.label = label(c.label, "Wallet");
      slot.plan = { kind: "business", businessId: this.scope, revision: PLAN_REVISION };
      latestMember.wallets[c.walletId] = [...WALLET_PERMISSIONS.admin]; latestMember.revision++;
      current.revision++; await tx.put("business", current); await tx.put("member:" + member.id, latestMember);
      return { wallet: slot, walletDataChanged: false, signingAuthorityGranted: false };
    });
  }
}
