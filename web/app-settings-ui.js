// Shared Settings presentation. Preferences still use their existing owners and persistence.
import { icon } from "./app-icons.js";
import { el } from "./app-dom.js";
import { state, ui } from "./app-state.js";
import { toggleNotify } from "./app-messages.js";
import { render } from "./app-loop.js";
import { themeChoice, themeMark } from "./app-theme.js";
import { connectedSitesSetting } from "./app-connected-sites.js";
import { walletShown } from "./app-wallet.js";
import { effectiveWalletPlan, plansFeatureEnabled } from "./app-plan-state.js";
import { openPlanUpgrade } from "./app-plan-upgrade.js";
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
export function messageNotificationControl(key) {
  const supported = "Notification" in window;
  const permission = supported ? Notification.permission : "unsupported";
  const blocked = permission === "denied";
  const enabled = ui.notify && permission === "granted";
  const status = notificationPending
    ? ui.notify ? "Updating notification preference…" : "Waiting for browser permission…"
    : !supported ? "Unavailable in this browser" : blocked ? "Blocked by browser"
      : enabled ? "Enabled" : permission === "granted"
        ? "Disabled in Zigs · browser permission granted" : "Browser permission needed";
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
  const permissionHelp = blocked ? "Allow notifications in your browser’s site settings."
    : permission === "default" && ui.notify && !notificationPending
      ? "Turn off notifications in Zigs, then enable again to request browser permission." : "";
  const help = permissionHelp || (!enabled && supported ? notificationError : "");
  return el("div", { class: "preference-notifications" },
    el("span", { class: "preference-state", role: "status", id: key + "-status" }, status),
    supported ? el("button", { "data-glass": "button", class: "btn sm", type: "button", onclick: toggle,
      "data-key": key, "aria-disabled": disabled ? "true" : null,
      "aria-label": ui.notify ? "Turn off notifications in Zigs" : "Enable notifications",
      "aria-describedby": key + "-status" + (help ? " " + key + "-help" : ""),
    }, ui.notify ? "Turn off" : "Enable") : null,
    help ? el("p", { class: permissionHelp ? "preference-notification-help" : "preference-error",
      id: key + "-help", role: permissionHelp ? null : "alert" }, help) : null);
}

export function generalSettings() {
  return settingsGroup("Appearance",
    settingsRow("Theme", "Choose how Zigs looks on this browser.", themeChoice(), themeMark()));
}

export function browserPreferenceRows() {
  const sites = connectedSitesSetting("settings-website-access");
  return [
    settingsRow("Notifications", "Receive relay chat alerts while Zigs is open in this browser.",
      messageNotificationControl("settings-notifications"), "bell"),
    sites ? settingsRow("Website access",
      "Review connected websites, public accounts and payment-request permissions.", sites) : null,
  ];
}

export function planSettings() {
  if (!state.g || !plansFeatureEnabled()) return null;
  const current = effectiveWalletPlan(state.g).kind;
  const column = (value, kind) => el("th", { scope: "col" }, value,
    current === kind ? el("span", { class: "badge" }, "Current") : null);
  return settingsGroup("Plan", el("table", { class: "preferences-plan" },
    el("thead", {}, el("tr", {}, el("td"), column("Individual", "individual"),
      column("Business", "business"))),
    el("tbody", {},
      el("tr", {}, el("th", { scope: "row" }, "Price"),
        el("td", {}, planPrice("individual").afterOffer),
        el("td", {}, planPrice("business").display + " monthly")),
      el("tr", {}, el("th", { scope: "row" }, "Wallets"), el("td", {}, "1"),
        el("td", {}, "Up to " + planPrice("business").walletLimit)),
      el("tr", {}, el("th", { scope: "row" }, "Terms"),
        el("td", {}, "The first 10,000 Individual wallets are free."),
        el("td", {}, "Unlimited members")))),
    current === "individual" ? settingsRow("Business tools", null,
      el("button", { class: "btn", type: "button", "data-key": "settings-plan-upgrade",
        onclick: () => openPlanUpgrade("settings-plan-upgrade") }, "Upgrade to Business wallet")) : null);
}
