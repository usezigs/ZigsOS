import { sculptedIcon } from "./app-icons.js";
import { state, ui } from "./app-state.js";
import { act, el } from "./app-dom.js";
import { render } from "./app-loop.js";
import { gkeys, setupProtectionReady } from "./app-keystore.js";
import { openGroup } from "./app-groups.js";
import { openBusinessTab } from "./app-plan-navigation.js";
import { deviceProtection } from "./app-shell.js";
import { acceptBusinessInvite } from "./app-business-workspace.js";
import { planState } from "./app-plan-state.js";
let pending = null;
export function routeBusinessInvite() {
  const match = /^#business-invite\/([a-f0-9]{32})\/([a-f0-9]{32})\/([a-f0-9]{64})$/.exec(location.hash);
  if (!match) return false;
  pending = { businessId: match[1], inviteId: match[2], token: match[3], error: "", accepted: false };
  history.replaceState(null, "", "#"); ui.tab = "business-invitation"; render(); return true;
}
export function businessInvitationView() {
  if (!pending) return el("section", { class: "page" }, el("h1", {}, "Invitation unavailable"));
  return el("section", { class: "page business-workspace" }, el("header", { class: "business-page-title" }, sculptedIcon("devices"), el("h1", {}, pending.accepted ? "Business invitation accepted" : "Join a business")),
    el("p", {}, "Accepting grants only the wallet duties chosen by the admin. It does not give this browser a signing share or change any wallet's approval rule."),
    pending.accepted ? null : deviceProtection("business-invite"),
    pending.error ? el("p", { class: "callout bad", role: "alert" }, pending.error) : null,
    pending.accepted ? el("p", { role: "status" }, "Your current wallet assignments are ready. Signing still requires a separately authorized device.")
      : el("button", { class: "btn primary", type: "button", disabled: !setupProtectionReady(), onclick: act(async () => {
        try {
          await acceptBusinessInvite(pending.businessId, pending.inviteId, pending.token);
          pending.accepted = true; pending.token = null;
          const snapshot = planState.snapshots[pending.businessId]; planState.businessWalletId = snapshot.wallets[0]?.id || ""; render();
        } catch (error) { pending.error = error.message; render(); }
      }) }, "Accept invitation for this protected browser"),
    pending.accepted ? el("button", { class: "btn", type: "button", onclick: () => {
      const id = planState.businessWalletId;
      if (state.gid !== id) openGroup(id && gkeys[id] ? id : null);
      planState.selectedBusiness = pending.businessId; openBusinessTab("treasury");
    } }, "Open assigned treasury") : null);
}
