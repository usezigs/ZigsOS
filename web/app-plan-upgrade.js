import { state, ui } from "./app-state.js";
import { sculptedIcon } from "./app-icons.js";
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
import { isBusinessTab, openBusinessTab } from "./app-plan-navigation.js";
import { businessSetupSelector } from "./app-plans-setup.js";
import { ensureBusinessProfile, loadKnownBusinesses, planRandomId, planServiceClient, planState,
  refreshBusiness } from "./app-plan-state.js";

export function openPlanUpgrade(trigger = "wallet-plan-upgrade") {
  if (!state.g) return;
  planState.upgrade = { trigger, walletId: state.g.id, name: state.g.name, n: state.g.n, t: state.g.t,
    operationId: planRandomId(), status: "review", page: "terms", proof: null };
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
    el("p", { class: "small muted" }, "Load a request to check its target business. Your signature approves only this conversion."),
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
  const page = context.page || "terms";
  const go = (next) => {
    if (next === "approvals") context.approvalOrigin = page;
    context.page = next; context.error = ""; focusAfter("plan-upgrade-title", true); render();
  };
  const next = (label, target, primary = false) => el("button", { class: primary ? "btn primary" : "btn",
    type: "button", onclick: () => go(target) }, label);
  const title = { terms: "Upgrade " + context.name, business: "Choose a business", approvals: "Approve the upgrade" }[page];
  const atLimit = selected?.business.walletCount >= BUSINESS_WALLET_LIMIT;
  const row = (label, value) => [el("dt", {}, label), el("dd", {}, value)];
  return dialogForm({ class: "dialog wallet-plan-dialog plan-window", role: "dialog", "aria-modal": "true",
    "aria-labelledby": "plan-upgrade-title", onsubmit: (event) => event.preventDefault() },
    el("div", { class: "card-head" }, el("div", { class: "plan-window-title" }, sculptedIcon(page === "approvals" ? "approvals" : "wallet"),
      el("h2", { id: "plan-upgrade-title", "data-key": "plan-upgrade-title", "data-first-focus": true, tabindex: "-1" }, title)),
      el("button", { class: "btn ghost sm", type: "button", onclick: closePlanUpgrade }, "Close")),
    el("div", { class: "plan-window-body", "data-key": "upgrade-" + page },
      page === "terms" ? [
        el("p", { class: "plan-rate" }, "1 SOL", el("span", {}, " per business / month")),
        el("p", {}, "Pro includes up to 10 wallets and unlimited members."),
        el("dl", { class: "plan-terms" }, row("Approval rule", `${context.t} of ${context.n} devices`),
          row("Swap fee", "0.50% → 0.10%"), row("New DeFi deposits and staking", "0.20% → 0%")),
        el("details", { class: "plan-disclosure" }, el("summary", {}, "Access, cancellation and wallet continuity"),
          el("p", {}, "Your addresses, funds, history, devices, recovery and pending approvals carry over. Existing collaborators keep their access."),
          el("p", {}, "The billing admin gains Business duties for this wallet. Access to other wallets requires a grant. Authorized members can see submitted Business records. Signing shares stay on your devices."),
          el("p", {}, "The Individual purchase gives no subscription credit. Cancellation pauses automation after the paid period. Custody and ordinary transfers stay available.")),
        el("button", { type: "button", class: "btn ghost sm", onclick: () => go("approvals") }, "Review a pending device request")
      ] : page === "business" ? passkeyProtected() ? businessSetupSelector() : [
        el("p", {}, "Protect this browser with a passkey in Settings to create or choose a business."),
        el("button", { type: "button", class: "btn primary", onclick: () => {
          closePlanUpgrade(); ui.tab = "settings"; focusAfter("panel-settings", true); render();
        } }, "Open browser settings")
      ] : [
        el("p", {}, context.name + ` needs its billing admin and ${context.t} of ${context.n} signing devices to approve.`),
        selected ? el("p", { class: "small muted" }, selected.business.label + " · 1 SOL per month") : null,
        pendingConversionApprovals(context),
        !selected || !active || !admin || atLimit ? el("p", { class: "small muted" }, !selected
          ? "Choose a business to start a conversion." : !admin ? "Ask a billing admin to start the conversion."
          : atLimit ? "All 10 wallet places are in use." : "Activate Pro before starting the conversion.") : null
      ],
      context.error ? el("p", { class: "callout bad", role: "alert" }, context.error) : null),
    el("div", { class: "dialog-actions" },
      page === "terms" ? el("button", { class: "btn", type: "button", onclick: closePlanUpgrade }, "Back to wallet")
        : next("Back", page === "business" ? "terms" : context.approvalOrigin || "business"),
      page === "terms" ? next("Choose business", "business", true)
        : page === "business" ? selected && passkeyProtected() ? next("Review approvals", "approvals", true) : null
        : !selected ? null : el("button", { class: "btn primary", type: "button", disabled: !admin || !active || atLimit || context.working,
        onclick: act(async () => {
          context.working = true; context.error = "";
          try {
            const businessId = selected.business.id, client = planServiceClient();
            await client.command(businessId, { type: "wallet.reserve", walletId: context.walletId, operationId: context.operationId });
            context.proof = await conversionProof(context, businessId);
            const result = await client.command(businessId, { type: "wallet.attach", walletId: context.walletId,
              operationId: context.operationId, label: context.name, proof: context.proof });
            planState.walletPlans[context.walletId] = result.wallet.plan;
            await refreshBusiness(businessId); closePlanUpgrade();
            const feature = ui.tab.replace(/^feature-/, "");
            if (state.gid === context.walletId && isBusinessTab(feature)) openBusinessTab(feature);
          } catch (error) { context.error = error.message; }
          finally { context.working = false; render(); }
        }) }, !admin ? "Ask an admin to upgrade" : "Authorize conversion with this device")));
}
