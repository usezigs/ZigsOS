// Shared Settings presentation. Preferences still use their existing owners and persistence.
import { icon } from "./app-icons.js";
import { el } from "./app-dom.js";
import { state, ui } from "./app-state.js";
import { toggleNotify } from "./app-messages.js";
import { render } from "./app-loop.js";
import { connectedSitesSetting } from "./app-connected-sites.js";
import { walletShown } from "./app-wallet.js";
import { effectiveWalletPlan, plansFeatureEnabled } from "./app-plan-state.js";
import { planTier, tierLabel } from "./plan-tier-model.js";
import { openEnterpriseOverview, openPlans } from "./app-plans-view.js";
import { planPrice } from "./wallet-plan-model.js";

export const settingsGroup = (title, ...rows) => el("section", { class: "preferences-group",
  "aria-label": title }, el(walletShown() ? "h3" : "h2", {}, title), el("div", { class: "preferences-surface" }, ...rows));

export const settingsLabel = (title, description) => el("span", { class: "preference-label" },
  el("span", { class: "preference-title" }, title),
  description ? el("span", { class: "preference-description" }, description) : null);

export const settingsRow = (title, description, control, symbol = null) => el("div", { class: "preference-row" },
  symbol ? el("span", { class: "preference-symbol", "aria-hidden": "true" }, typeof symbol === "string" ? icon(symbol) : symbol) : null,
  settingsLabel(title, description), el("div", { class: "preference-control" }, control));

export const settingsDisclosure = (title, description, ...content) => el("details", {
  class: "preference-disclosure" }, el("summary", { class: "preference-row" },
  settingsLabel(title, description), el("span", { class: "preference-chevron", "aria-hidden": "true" }, icon("chevronRight"))),
el("div", { class: "preference-detail" }, ...content));

let notificationPending = false, notificationError = "";
export function messageNotificationControl(key, inThread = false) {
  const supported = "Notification" in window;
  const permission = supported ? Notification.permission : "unsupported";
  const blocked = permission === "denied";
  const enabled = ui.notify && permission === "granted";
  const status = notificationPending
    ? ui.notify ? "Updating…" : "Waiting for permission…"
    : !supported ? "Unavailable" : blocked ? "Blocked by browser · allow in site settings"
      : enabled ? "Enabled" : permission === "granted"
        ? "Off in Zigs" : "Permission needed";
  const disabled = notificationPending || blocked && !ui.notify;
  const toggle = async () => {
    if (notificationPending || disabled) return;
    notificationPending = true; notificationError = ""; render();
    try { await toggleNotify(); }
    catch {
      if (Notification.permission !== "denied") {
        notificationError = "Notifications were not enabled. Try again or check this site’s notification permission.";
      }
    }
    finally { notificationPending = false; render(); }
  };
  const permissionHelp = permission === "default" && ui.notify && !notificationPending
    ? "Turn off notifications in Zigs, then enable again to request browser permission." : "";
  const help = permissionHelp || (!enabled && supported ? notificationError : "");
  const scope = inThread ? " for all relay chats while Zigs is open" : "";
  return el("div", { class: "preference-notifications" },
    el("span", { class: "preference-state", role: "status", id: key + "-status" }, status),
    supported ? el("button", { "data-glass": "button", class: "btn sm", type: "button", onclick: toggle,
      "data-key": key, "aria-disabled": disabled ? "true" : null,
      "aria-label": (ui.notify ? "Turn off notifications in Zigs" : "Enable notifications") + scope,
      "aria-describedby": key + "-status" + (help ? " " + key + "-help" : ""),
    }, (ui.notify ? "Turn off" : "Enable") + scope) : null,
    help ? el("p", { class: permissionHelp ? "preference-notification-help" : "preference-error",
      id: key + "-help", role: permissionHelp ? null : "alert" }, help) : null);
}

export function generalSettings() {
  return null;
}

const SOUND_KEY = "zf-confirm-sound";

export function confirmSoundEnabled() {
  try { return localStorage.getItem(SOUND_KEY) === "1"; } catch { return false; }
}

/** Optional soft tick on payment confirmed (off by default, item 200). */
export function playConfirmTick() {
  if (!confirmSoundEnabled()) return;
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (typeof Ctx !== "function") return;
  try {
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.055);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.09);
  } catch { /* audio unavailable */ }
}

function confirmSoundControl() {
  const on = confirmSoundEnabled();
  const toggle = (next) => {
    try { localStorage.setItem(SOUND_KEY, next ? "1" : "0"); } catch {}
    if (next) playConfirmTick();
    render();
  };
  if (globalThis.zigsGlass?.switch) {
    return el("div", { class: "preference-switch-wrap" },
      el("span", { class: "preference-state" }, on ? "On" : "Off"),
      globalThis.zigsGlass.switch(
        { "data-key": "settings-confirm-sound", "aria-label": "Confirmation sound" },
        { checked: on, onChange: toggle },
      ));
  }
  return el("button", {
    class: "btn sm", type: "button", "data-key": "settings-confirm-sound",
    "aria-pressed": String(on),
    onclick: () => toggle(!confirmSoundEnabled()),
  }, on ? "On" : "Off");
}

export function browserPreferenceRows() {
  const sites = connectedSitesSetting("settings-website-access");
  return [
    settingsRow("Notifications", "Receive relay chat alerts while Zigs is open in this browser.",
      messageNotificationControl("settings-notifications")),
    settingsRow("Confirmation sound",
      "Play a soft tick when a payment confirms. Off by default; saved in this browser.",
      confirmSoundControl()),
    sites ? settingsRow("Website access",
      "Review connected websites, public accounts and payment-request permissions.", sites) : null,
  ];
}

export function planSettings() {
  if (!state.g || !plansFeatureEnabled()) return null;
  const plan = effectiveWalletPlan(state.g);
  const current = plan.kind;
  const column = (value, kind) => el("th", { scope: "col" }, value,
    current === kind ? el("span", { class: "badge" }, "Current") : null);
  return settingsGroup("Plan", el("table", { class: "preferences-plan" },
    el("thead", {}, el("tr", {}, el("td"), column("Individual", "individual"),
      column("Business", "business"))),
    el("tbody", {},
      el("tr", {}, el("th", { scope: "row" }, "Price"),
        el("td", {}, planPrice("individual").afterOffer),
        el("td", {}, "Contact sales")),
      el("tr", {}, el("th", { scope: "row" }, "Wallets"), el("td", {}, "1"),
        el("td", {}, "Up to " + planPrice("business").walletLimit)),
      el("tr", {}, el("th", { scope: "row" }, "Terms"),
        el("td", {}, "The first 10,000 Individual wallets are free."),
        el("td", {}, "Unlimited members")))),
    current === "individual" ? settingsRow(tierLabel(planTier(plan)), null,
      el("button", { class: "btn", type: "button", "data-key": "settings-see-plans",
        onclick: openPlans }, "See plans")) : null,
    current === "individual" ? settingsRow("Business tools", null,
      el("button", { class: "btn", type: "button", "data-key": "settings-plan-upgrade",
        "aria-haspopup": "dialog", onclick: openEnterpriseOverview }, "Contact sales")) : null);
}
