// Browser coordination only; entitlement and membership authority stays in the service.
import { state, ui, showBanner } from "./app-state.js";
import { canSkipPasskeyProtection, gkeys, lockedVault, passkeyProtected, setupProtectionReady, vault, putKey } from "./app-keystore.js";
import { newRoom } from "./chat.js";
import { relayWriteKey, relayNamespace } from "./relay-write-auth.js";
import { exclusive } from "./app-kit.js";
import { render, focusAfter } from "./app-loop.js";
import { announce } from "./app-dom.js";
import { newBusinessIdentity } from "./business-auth.js";
import { BusinessClient } from "./business-client.js";
import { beginCreationDraft, browserBusinessVault, creationIdentity, hasBrowserBusinessProfile, loadBusinessProfile, readCreationDraft,
  updateBusinessProfile, writeCreationDraft } from "./business-store.js";
import { PLAN_REVISION, PlanError, planPrice as commercialPrice, promotionStatus, walletPlan as normalizedPlan } from "./wallet-plan-model.js";
import { clearBusinessWorkspace } from "./app-business-workspace.js";
import { approvalBeforeBrowserProtection } from "./onboarding-intent.js";

export const planState = { campaign: null, campaignError: "", campaignLoading: false, campaignAt: 0,
  profile: null, profileLoading: false, profileChecked: false, snapshots: {}, walletPlans: {}, selectedBusiness: "",
  businessWalletId: "", upgrade: null, error: "", invoice: null, working: false, resume: null, proBilling: null, proError: "",
  proAfterSetup: "" };
export const plansFeatureEnabled = () => document.documentElement?.dataset?.walletPlans === "1";
export const planRandomId = (bytes = 16) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)),
  (n) => n.toString(16).padStart(2, "0")).join("");
export const effectiveWalletPlan = (wallet) => normalizedPlan({ plan: planState.walletPlans[wallet?.id] });
export const currentPlanWalletId = () => state.g?.id || planState.businessWalletId || "";
export function currentBusinessSnapshot() {
  const walletId = currentPlanWalletId(), plan = planState.walletPlans[walletId];
  if (state.g && plan?.kind !== "business") return null;
  return planState.snapshots[plan?.businessId || planState.selectedBusiness] || null;
}
function clearBusinessAccess() {
  clearBusinessWorkspace();
  planState.snapshots = {}; planState.error = "Business access needs to be checked again.";
  render();
}
// Pro on a wallet this browser already holds does not ask for the protection choice again:
// passkeys are optional, and the choice made at setup is only remembered in its own tab.
export const proServiceClient = () => planServiceClient({ existingWallet: true });
export function planServiceClient({ existingWallet = false } = {}) {
  return new BusinessClient({ origin: location.origin, onDenied: clearBusinessAccess,
    identity: async (scope) => {
      if (lockedVault) throw new PlanError("identity_locked", "Unlock this browser before continuing.", 401);
      if (scope === "campaign") {
        if (!existingWallet && !setupProtectionReady()) throw new PlanError("protection_required", "Choose browser protection or Skip for now before reserving a wallet.", 401);
        return creationIdentity();
      }
      return (await ensureBusinessProfile(false)).identity;
    } });
}
export async function refreshPlanCampaign(announceResult = false) {
  if (!plansFeatureEnabled() || planState.campaignLoading) return;
  planState.campaignLoading = true; planState.campaignError = "";
  try {
    planState.campaign = await planServiceClient().campaign(); planState.campaignAt = Date.now();
    if (announceResult) announce(promotionStatus(planState.campaign).text);
  } catch (e) { planState.campaign = null; planState.campaignError = e.message; }
  finally { planState.campaignLoading = false; render(); }
}
export function warmPlanCampaign() {
  if (plansFeatureEnabled() && !planState.campaignLoading && !planState.campaignAt
    && !planState.campaignError) void refreshPlanCampaign();
}
const businessProfileAvailable = () => !lockedVault && (passkeyProtected() || canSkipPasskeyProtection());

export async function businessProfileStorage() {
  const protectedHere = passkeyProtected();
  if (!businessProfileAvailable()) throw new PlanError("business_protection_required",
    "Unlock the browser or recover its saved data before managing a business.", 401);
  const target = protectedHere ? vault : await browserBusinessVault();
  return { target, options: {
    isCurrent: protectedHere ? () => passkeyProtected() && vault === target : canSkipPasskeyProtection,
    readBrowserVault: protectedHere ? browserBusinessVault : undefined,
    lock: (fn) => exclusive("business-profile", fn),
  } };
}

export async function ensureBusinessProfile(create = false) {
  if (create && !setupProtectionReady()) throw new PlanError("protection_required", "Choose browser protection or Skip for now before continuing.", 401);
  const { target, options } = await businessProfileStorage();
  let profile = await loadBusinessProfile(target, options);
  if (profile && options.readBrowserVault && hasBrowserBusinessProfile()) {
    profile = await updateBusinessProfile(target, (current) => current, options);
  }
  if (!profile && create) profile = await updateBusinessProfile(target, async (previous) => previous
    || { version: 1, identity: await newBusinessIdentity(), businesses: [] }, options);
  if (!profile) throw new PlanError("business_identity_required", "Set up this browser’s Business profile first.", 401);
  planState.profile = profile; return profile;
}

export async function changeBusinessProfile(change) {
  const { target, options } = await businessProfileStorage();
  planState.profile = await updateBusinessProfile(target, change, options);
  return planState.profile;
}

export async function rememberBusiness(id) {
  await changeBusinessProfile((profile) => ({ ...profile,
    businesses: profile.businesses.some((b) => b.id === id) ? profile.businesses : [...profile.businesses, { id }] }));
  planState.selectedBusiness = id;
}
export async function refreshBusiness(id) {
  const snapshot = await planServiceClient().command(id, { type: "business.snapshot" });
  if (!businessProfileAvailable()) return null;
  planState.snapshots[id] = snapshot;
  for (const wallet of snapshot.wallets) planState.walletPlans[wallet.id] = wallet.plan;
  planState.selectedBusiness ||= id; planState.error = ""; render(); return snapshot;
}
export async function createBusinessProfile(label) {
  await ensureBusinessProfile(true);
  const id = planRandomId();
  await planServiceClient().command(id, { type: "business.create", label });
  await rememberBusiness(id); return refreshBusiness(id);
}
export async function loadKnownBusinesses() {
  if (planState.profileLoading || !businessProfileAvailable()) return;
  if (!passkeyProtected() && !hasBrowserBusinessProfile()) return;
  planState.profileLoading = true;
  planState.profileChecked = true;
  try {
    const profile = await ensureBusinessProfile(false);
    for (const ref of profile.businesses) {
      try { await refreshBusiness(ref.id); } catch { delete planState.snapshots[ref.id]; }
    }
  } catch (e) { if (e.code !== "business_identity_required") planState.error = e.message; }
  finally { planState.profileLoading = false; render(); }
}
export function warmBusinessProfile() {
  if (plansFeatureEnabled() && businessProfileAvailable() && !planState.profileChecked && !planState.profileLoading) void loadKnownBusinesses();
}
// Pro status comes from the plan service. Until it answers, the wallet is treated as Individual.
const PRO_STATUS_TTL_MS = 60_000, proChecked = {};
export async function refreshWalletPro(walletId) {
  const result = await proServiceClient().command("campaign", { type: "pro.status", walletId });
  const current = planState.walletPlans[walletId];
  if (current?.kind === "business") return result;
  const plan = { ...(current || { kind: "individual", revision: PLAN_REVISION }) };
  if (result.pro) plan.pro = { status: result.pro.status, periodEnd: result.pro.periodEnd, revision: result.pro.revision };
  else delete plan.pro;
  planState.walletPlans[walletId] = plan; planState.proBilling = { ready: result.billingReady === true,
    priceLamports: result.priceLamports };
  render(); return result;
}
export function warmWalletPro(walletId) {
  if (!plansFeatureEnabled() || !walletId || lockedVault || Date.now() - (proChecked[walletId] || 0) < PRO_STATUS_TTL_MS) return;
  proChecked[walletId] = Date.now();
  void refreshWalletPro(walletId).catch(() => {});
}
export function savedIndividualPrice(draft) {
  const claim = draft?.claim;
  if (claim?.status === "reserved" && Number.isSafeInteger(claim.expiresAt) && claim.expiresAt <= Date.now()) return null;
  return claim?.priceLamports ?? null;
}

export async function preparePlanCreation(input) {
  if (!plansFeatureEnabled()) return null;
  const kind = ui.walletPlanKind || "individual";
  const room = newRoom(), walletId = await relayNamespace(await relayWriteKey(room.key));
  const candidate = { version: 1, walletId, creationId: planRandomId(), kind,
    status: "draft", createdAt: Date.now(), setup: { ...input, network: ui.net },
    businessId: kind === "business" ? planState.selectedBusiness : null,
    addPro: kind === "individual" && ui.addPro === true };
  const draft = await beginCreationDraft(candidate);
  if (draft.walletId === walletId && !await putKey(walletId, room.key)) {
    throw new PlanError("creation_key_unsaved", "The wallet key could not be saved. No reservation was made.", 409);
  }
  if (!gkeys[draft.walletId]) throw new PlanError("creation_key_missing", "Restore the saved wallet key before reserving or paying for this setup.", 409);
  if (draft.status !== "created" && await relayNamespace(await relayWriteKey(gkeys[draft.walletId])) !== draft.walletId) {
    throw new PlanError("creation_migration_required", "This older reservation needs operator review before setup can continue. Do not pay for it again.", 409);
  }
  if (draft.kind !== kind || draft.setup.network !== ui.net) throw new PlanError("creation_in_progress",
    "Another wallet setup is unfinished. Resume it before starting a different wallet.", 409);
  if (draft.setup.n !== input.n || draft.setup.t !== input.t || draft.setup.name !== input.name) throw new PlanError("creation_in_progress",
    "An unfinished setup uses another wallet name or approval rule. Resume its saved details before continuing.", 409);
  if (draft.status === "created" && !gkeys[draft.walletId]) throw new PlanError("creation_key_missing",
    "This wallet was already created. Restore its saved share or use its existing devices; do not pay or create it again.", 409);
  // The unfinished setup is this one. Only now does the Add Pro choice on screen replace
  // the saved one; a setup refused above leaves the saved draft untouched.
  if (kind === "individual" && (draft.addPro === true) !== candidate.addPro) {
    draft.addPro = candidate.addPro; await writeCreationDraft(draft);
  }
  if (kind === "individual") {
    const price = commercialPrice(kind, planState.campaign), savedPrice = savedIndividualPrice(draft);
    if (!price.confirmed && savedPrice == null) throw new PlanError("campaign_unavailable", "Refresh the free-wallet counter before confirming this wallet's price.", 503);
    let result;
    try {
      result = await planServiceClient().command("campaign", { type: "creation.reserve", walletId: draft.walletId,
        creationId: draft.creationId, expectedPriceLamports: savedPrice ?? price.lamports });
    } catch (error) {
      if (error.code === "price_changed" && draft.claim?.status === "reserved" && draft.claim.priceLamports === "0") {
        delete draft.claim;
        await writeCreationDraft(draft);
        planState.resume = draft;
      }
      throw error;
    }
    draft.claim = result.claim; draft.invoice = result.invoice;
    await writeCreationDraft(draft);
    planState.resume = draft;
    const previous = planState.invoice;
    planState.invoice = result.invoice ? { ...result.invoice, scope: "campaign", walletId: draft.walletId,
      receiptHint: previous?.id === result.invoice.id ? previous.receiptHint : "" } : null;
    if (!["reserved", "payment-confirmed", "confirmed"].includes(result.claim.status)) {
      throw new PlanError("payment_pending", "Private payment confirmation is pending. Keep this setup and check its invoice before continuing.", 409);
    }
  } else {
    const snapshot = planState.snapshots[draft.businessId];
    if (!snapshot || snapshot.member.role !== "admin") throw new PlanError("billing_authority_required", "Ask a business billing admin to create this wallet.", 403);
    const result = await planServiceClient().command(draft.businessId, { type: "wallet.reserve", mode: "new",
      walletId: draft.walletId, operationId: draft.creationId });
    draft.reservation = result.reservation; await writeCreationDraft(draft);
  }
  return draft;
}
export async function finalizePlanCreation(walletId, context) {
  if (!context) return;
  context.status = "created"; await writeCreationDraft(context);
  try {
    const result = context.kind === "individual"
      ? await planServiceClient().command("campaign", { type: "creation.confirm", walletId, creationId: context.creationId })
      : await planServiceClient().command(context.businessId, { type: "wallet.attach", walletId,
        operationId: context.creationId, label: context.setup.name });
    planState.walletPlans[walletId] = result.claim?.plan || result.wallet?.plan;
    context.status = "complete"; await writeCreationDraft(context); planState.resume = null;
    if (context.kind === "business") await refreshBusiness(context.businessId);
    else await refreshPlanCampaign();
    // Chosen at setup: the Pro invoice is opened for this wallet once it exists.
    if (context.addPro === true) planState.proAfterSetup = walletId;
  } catch (e) {
    planState.resume = context;
    showBanner("bad", "Your wallet was created. Plan confirmation is pending; resume this setup instead of paying or creating again. " + e.message);
  }
}
export async function resumePlanCreation() {
  const draft = await readCreationDraft();
  if (!draft || draft.status === "complete") return;
  planState.resume = draft; ui.walletPlanKind = draft.kind; ui.addPro = draft.addPro === true; planState.selectedBusiness = draft.businessId || "";
  ui.createDraft = { ...draft.setup }; ui.net = draft.setup.network; ui.create = true;
  ui.intentEntry = null; ui.peopleChosen = draft.setup.ownership === "shared"; ui.marginAck = false;
  ui.createStep = approvalBeforeBrowserProtection(ui.createDraft) ? 1 : 0;
  ui.planTypeChosen = true; ui.planCheckout = false; planState.invoice = null;
  focusAfter("create-step-" + ui.createStep, true); render();
}
