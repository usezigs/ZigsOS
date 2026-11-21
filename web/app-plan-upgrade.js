import { state, ui } from "./app-state.js";
import { act, dialogForm, el } from "./app-dom.js";
import { focusAfter, render } from "./app-loop.js";
import { gkeys, mySeatSecrets, passkeyProtected, vault } from "./app-keystore.js";
import { sdb } from "./app-groups.js";
import { signedDoc } from "./app-filter.js";
import { Z } from "./app-engine.js";
import { verifyMsg } from "./chat.js";
import { docFields } from "./signed.js";
import { exclusive } from "./app-kit.js";
import { updateBusinessProfile } from "./business-store.js";
import { BUSINESS_WALLET_LIMIT, subscriptionActive, termsFingerprint } from "./wallet-plan-model.js";
import { businessSetupSelector } from "./app-plans-setup.js";
import { ensureBusinessProfile, loadKnownBusinesses, planRandomId, planServiceClient, planState,
  refreshBusiness } from "./app-plan-state.js";

export function openPlanUpgrade(trigger = "wallet-plan-upgrade") {
  if (!state.g) return;
  planState.upgrade = { trigger, walletId: state.g.id, name: state.g.name, n: state.g.n, t: state.g.t,
    operationId: planRandomId(), status: "review", proof: null };
  ui.walletPlanKind = "business"; focusAfter("plan-upgrade-title", true); render();
  if (passkeyProtected()) void (async () => {
    await loadKnownBusinesses();
    const saved = planState.profile?.conversions?.[planState.upgrade?.walletId];
    if (saved && planState.upgrade?.walletId === saved.walletId) {
      Object.assign(planState.upgrade, saved); planState.selectedBusiness = saved.businessId; render();
    }
  })();
}
export const hasPlanUpgrade = () => !!planState.upgrade;
export function closePlanUpgrade() {
  const trigger = planState.upgrade?.trigger;
  planState.upgrade = null; ui.walletPlanKind = "individual";
  if (trigger) focusAfter(trigger, true); render();
}
async function conversionProof(context, businessId) {
  if (state.g?.id !== context.walletId || !gkeys[context.walletId]) throw new Error("Reopen the original wallet to authorize its conversion.");
  const binding = { walletId: context.walletId, businessId, operationId: context.operationId,
    billingAdmin: planState.snapshots[businessId].member.id };
  const profile = await ensureBusinessProfile(false);
  await updateBusinessProfile(vault, (current) => ({ ...current, conversions: { ...(current.conversions || {}),
    [context.walletId]: { walletId: context.walletId, operationId: context.operationId, businessId } } }),
  { isCurrent: passkeyProtected, lock: (fn) => exclusive("business-profile", fn) });
  const seat = mySeatSecrets(context.walletId).find(([, secret]) => secret.keyPackage && secret.signSk)?.[0];
  if (!seat) throw new Error("An authorized signing device must request this conversion. Billing access alone cannot approve it.");
  const rel = "plan-conversions/" + context.operationId;
  await sdb.doc(`groups/${context.walletId}/${rel}`).set(await signedDoc(context.walletId, rel, seat,
    { binding, purpose: "business-conversion", at: Date.now() }));
  const bindingHash = await termsFingerprint(binding), root = `groups/${context.walletId}/plan-approvals`;
  await signConversionBinding(binding);
  const snapshot = await conversionCollection(root);
  const approvals = snapshot.docs.filter((doc) => doc.id.startsWith(context.operationId + "-")
    && doc.data().bindingHash === bindingHash).map((doc) => ({ path: doc.id, document: doc.data() }));
  return { binding, approvals };
}
async function signConversionBinding(binding) {
  const bindingHash = await termsFingerprint(binding), context = { walletId: binding.walletId, operationId: binding.operationId };
  if (state.gid !== binding.walletId) throw new Error("Open the wallet named in this conversion request.");
  for (const [seat, secret] of mySeatSecrets(context.walletId)) {
    if (!secret.keyPackage || !secret.signSk) continue;
    const rel = `plan-approvals/${context.operationId}-${seat}`;
    const doc = await signedDoc(context.walletId, rel, seat, { bindingHash, purpose: "business-conversion", at: Date.now() });
    await sdb.doc(`groups/${context.walletId}/${rel}`).set(doc);
  }
}
async function conversionCollection(root) {
  return new Promise((resolve, reject) => {
    let stop, done = false;
    const finish = (value) => { done = true; resolve(value); queueMicrotask(() => stop?.()); };
    stop = sdb.collection(root).onSnapshot(finish, reject);
    if (done) stop?.();
  });
}
function pendingConversionApprovals(context) {
  return el("section", { class: "business-section" }, el("h3", {}, "Approvals from existing wallet devices"),
    el("p", { class: "small muted" }, "Other signing devices can open this wallet's upgrade review and load its pending request. A signature authorizes Business conversion only; it does not authorize a payment or change the approval rule."),
    el("button", { class: "btn", type: "button", onclick: act(async () => {
      const snapshot = await conversionCollection(`groups/${context.walletId}/plan-conversions`), requests = [];
      for (const item of snapshot.docs) {
        const doc = item.data(), pk = state.seats[doc.by]?.signPk;
        if (doc.binding?.walletId !== context.walletId || doc.binding.operationId !== item.id || !pk || !Z) continue;
        if (await verifyMsg(pk, doc.sig, Z.docPayload(context.walletId, "plan-conversions/" + item.id, doc.by, JSON.stringify(docFields(doc))))) requests.push(doc);
      }
      context.requests = requests; render();
    }) }, "Load pending conversion requests"),
    ...(context.requests || []).map((request) => el("div", { class: "business-record business-record-detail" },
      el("p", { class: "hex" }, "Target business: " + request.binding.businessId),
      el("p", { class: "small" }, "1 SOL per business per month. Existing collaborators retain their wallet access; the converting billing admin receives Business duties for this wallet."),
      el("button", { class: "btn", type: "button", onclick: act(async () => {
        await signConversionBinding(request.binding); context.error = "This device's conversion approval was saved. The billing admin can recheck the existing quorum."; render();
      }) }, "Approve this conversion with this device"))));
}
export function planUpgradeDialog() {
  const context = planState.upgrade, selected = planState.snapshots[planState.selectedBusiness];
  if (!context) return null;
  const admin = selected?.member.role === "admin", active = subscriptionActive(selected?.business.subscription);
  return dialogForm({ class: "dialog wallet-plan-dialog", "aria-modal": "true", "aria-labelledby": "plan-upgrade-title" },
    el("div", { class: "card-head" }, el("h2", { id: "plan-upgrade-title", "data-key": "plan-upgrade-title", tabindex: "-1" }, "Upgrade " + context.name),
      el("button", { class: "btn ghost sm", type: "button", onclick: closePlanUpgrade }, "Close")),
    el("p", {}, "Business wallet · Pro plan. 1 SOL per business per month, including ten wallets and unlimited members."),
    el("dl", { class: "kv" }, el("dt", {}, "Wallet and approval rule"), el("dd", {}, context.name + ` · ${context.t} of ${context.n}`),
      el("dt", {}, "Fee changes"), el("dd", {}, "Swaps: 0.50% to 0.10%. New DeFi deposits and staking: 0.20% to 0%."),
      el("dt", {}, "Wallet continuity"), el("dd", {}, "Same wallet ID, addresses, funds, history, devices, recovery, and pending approvals."),
      el("dt", {}, "Who gains access"), el("dd", {}, "Existing collaborators keep their wallet access. The converting billing admin receives Business duties for this wallet. Other Business wallets require explicit grants.")),
    el("p", { class: "small muted" }, "Business records you choose to submit are stored by the Zigs service and visible to authorized Business roles. Wallet signing shares remain on your devices."),
    businessSetupSelector(),
    pendingConversionApprovals(context),
    el("p", { class: "small muted" }, "The existing signer quorum and a billing admin must approve. The Individual purchase receives no subscription credit. Cancellation preserves custody and ordinary wallet access; Business automation pauses after the paid period."),
    context.error ? el("p", { class: "callout bad", role: "alert" }, context.error) : null,
    el("div", { class: "dialog-actions" }, el("button", { class: "btn", type: "button", onclick: closePlanUpgrade }, "Back to wallet"),
      el("button", { class: "btn primary", type: "button", disabled: !admin || !active || selected.business.walletCount >= BUSINESS_WALLET_LIMIT || context.working,
        onclick: act(async () => {
          context.working = true; context.error = "";
          try {
            const businessId = selected.business.id, client = planServiceClient();
            await client.command(businessId, { type: "wallet.reserve", walletId: context.walletId, operationId: context.operationId });
            context.proof = await conversionProof(context, businessId);
            const result = await client.command(businessId, { type: "wallet.attach", walletId: context.walletId,
              operationId: context.operationId, label: context.name, proof: context.proof });
            planState.walletPlans[context.walletId] = result.wallet.plan; await refreshBusiness(businessId); closePlanUpgrade();
          } catch (error) { context.error = error.message; }
          finally { context.working = false; render(); }
        }) }, !admin ? "Ask an admin to upgrade" : "Authorize conversion with this device")));
}
