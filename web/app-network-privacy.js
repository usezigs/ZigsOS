// Presentation only: never selects a transport, stores a preference or gates a wallet.
import { icon } from "./app-icons.js";
import { el } from "./app-dom.js";
import { render } from "./app-loop.js";
import { settingsDisclosure, settingsGroup, settingsRow } from "./app-settings-ui.js";
import { hasPrivacyPopup, openPrivacyPopup } from "./network-privacy-popup.js";

export const DEMO_ROW = "Demo only: your connection is unchanged. No Tor connection is made.";
let panelOpen = false;
export const hasNetworkPrivacy = () => panelOpen;
export const closeNetworkPrivacy = () => { panelOpen = false; };
const walletTor = () => !!globalThis.zigsTorWallet;
const mainnet = () => globalThis.zigsTorWallet?.network === "mainnet";
const openPanel = () => { panelOpen = true; render(); };
const openDemo = () => { closeNetworkPrivacy(); render(); openPrivacyPopup(); };

export function networkPrivacySettings(...extra) {
  return settingsGroup("Privacy & Network",
    settingsRow("Connection",
      globalThis.zigsPrivateSession ? "Wallet requests use this device’s verified Tor connection." : globalThis.zigsFileSetup ? "Setup files carry progress between your devices." : mainnet() ? "Zcash and Solana mainnet setup uses this device’s Tor connection." : walletTor() ? "Zcash testnet wallet requests use this device’s embedded Tor connection." : "This wallet uses your browser’s connection. A separate read-only session can check test networks through Tor.",
      el("button", { type: "button", class: "btn ghost sm", "data-key": "network-privacy-settings",
        "aria-haspopup": "dialog", onclick: openPanel }, "Privacy & Network")),
    ...extra);
}

export function networkPrivacyPanel() {
  if (walletTor()) return el("section", { id: "network-privacy-panel", class: "dialog network-privacy-panel",
    role: "dialog", "aria-modal": "true", "aria-label": "Privacy & Network" },
    el("h2", {}, globalThis.zigsPrivateSession ? "Private wallet session" : globalThis.zigsFileSetup ? "Encrypted setup files" : mainnet() ? "Mainnet setup over Tor" : "Zcash testnet over Tor"),
    el("p", {}, globalThis.zigsPrivateSession ? "Each device verifies its own Tor connection. Chain providers see its requests and Tor exit. Approvals stay encrypted between your devices." : globalThis.zigsFileSetup ? "Each phone keeps its key share locally. Import and export setup files offline, or explicitly choose a Tor carrier for a transfer." : mainnet() ? "Each device checks both mainnets and exchanges encrypted setup records over its own Tor connection." : "Each device connects independently. Group records and testnet chain requests use Tor. Keys stay on this device."),
    el("button", { type: "button", class: "btn", onclick: () => location.reload() }, "Reconnect this device"),
    el("button", { type: "button", class: "btn", onclick: () => { closeNetworkPrivacy(); render(); } }, "Close"));
  return el("section", { id: "network-privacy-panel", class: "dialog network-privacy-panel",
    role: "dialog", "aria-modal": "true", "aria-labelledby": "network-privacy-title",
    "aria-describedby": "network-privacy-summary", tabindex: "-1" },
  el("header", { class: "card-head" },
    el("div", {}, el("p", { class: "label" }, "Your browser connection"),
      el("h2", { id: "network-privacy-title" }, "Privacy & Network")),
    el("button", { class: "icon-btn", type: "button", "data-first-focus": "",
      "aria-label": "Close Privacy & Network", onclick: () => { closeNetworkPrivacy(); render(); } }, icon("close"))),
  el("p", { id: "network-privacy-summary", class: "small muted" },
    "This wallet uses your browser’s network. Reopen the connection picker to stop this session and choose a route."),
  el("div", { class: "network-privacy-modes" },
    el("section", { class: "network-privacy-mode", "aria-labelledby": "network-standard-title" },
      el("div", { class: "network-privacy-mode-heading" },
        el("h3", { id: "network-standard-title" }, "Standard connection"),
        el("span", { class: "badge plain" }, "Current app networking")),
      el("p", { class: "small muted" },
        "Connect directly for wallet synchronization. Wallet services may see your IP address. "
        + "Tor Browser can route this browser connection through Tor.")),
    el("section", { class: "network-privacy-mode", "aria-labelledby": "network-private-title" },
      el("div", { class: "network-privacy-mode-heading" },
        el("h3", { id: "network-private-title" }, "Private connection · Tor"),
        el("span", { class: "badge plain" }, "Independent device route")),
      el("p", { class: "small muted" }, "Connect a two-phone wallet through Tor. The gateway sees your IP and supported chain services see the Tor exit. Reopening the picker closes unfinished forms."),
      el("button", { type: "button", class: "btn", onclick: () => location.reload() }, "Reopen connection picker"))),
  el("details", { class: "network-privacy-limits", "data-key": "network-privacy-limits" },
    el("summary", { tabindex: "0" }, "What network privacy protects"),
    el("div", {},
      el("p", { class: "small muted" }, "Network privacy concerns your connection and IP address. Transaction privacy concerns what your blockchain activity reveals. Shielded transactions do not hide your IP from the services you contact."),
      el("p", { class: "small muted" }, "With the embedded Tor reader, the initial website host and the gateway can see your IP address. Tor does not prevent browser fingerprinting, account identification, compromised devices or every form of timing correlation."))),
);
}

export function labsSettings() {
  const deployment = document.documentElement?.dataset || {};
  return settingsGroup("Labs",
    settingsDisclosure("Connection diagnostics", "Check public test networks through an isolated reader.",
      el("a", {class:"btn", href:"/#tor-check", target:"_blank", rel:"noopener noreferrer"}, "Check Tor route"),
      ...(deployment.torWallet === "available" ? [el("a",{class:"btn",href:"/tor-wallet"}, "Open Zcash testnet wallet")] : []),
      ...(deployment.torSetupOrigin ? [el("a",{class:"btn",href:deployment.torSetupOrigin + "/tor-wallet",rel:"noreferrer"}, "Open mainnet relay setup")] : [])),
    hasPrivacyPopup() ? settingsDisclosure("Interface demos", "Optional previews. No funds move and no connection changes.",
      el("p", { class: "small muted" }, DEMO_ROW),
      el("button", { type: "button", class: "btn ghost sm", onclick: openDemo }, "Open the Tor demo")) : null);
}
