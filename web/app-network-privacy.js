// Presentation only: never selects a transport or stores a preference. The Tor wallet link
// is offered with Pro; the Tor session itself and its wallet are never checked against a plan.
import { icon } from "./app-icons.js";
import { el } from "./app-dom.js";
import { render } from "./app-loop.js";
import { settingsDisclosure, settingsGroup, settingsRow } from "./app-settings-ui.js";
import { hasPrivacyPopup, openPrivacyPopup } from "./network-privacy-popup.js";
import { deviceProToolAllowed, proNotice } from "./app-plans-view.js";
import { state } from "./app-state.js";
import { plainShown, solOn } from "./app-sol.js";

export const DEMO_ROW = "Demo only: your connection is unchanged. No Tor connection is made.";
let panelOpen = false;
export const hasNetworkPrivacy = () => panelOpen;
export const closeNetworkPrivacy = () => { panelOpen = false; };
const walletTor = () => !!globalThis.zigsTorWallet;
const mainnet = () => globalThis.zigsTorWallet?.network === "mainnet";
const openPanel = () => { panelOpen = true; render(); };
const openDemo = event => {
  if (panelOpen) { closeNetworkPrivacy(); render(); }
  openPrivacyPopup(event);
};

function connectionSummary() {
  if (globalThis.zigsPrivateSession) return globalThis.zigsPrivateSession.online()
    ? "This device’s wallet requests use Tor." : "Tor disconnected. Reconnect to resume wallet requests.";
  if (globalThis.zigsFileSetup) return "Setup files carry progress between your devices.";
  if (mainnet()) return "Zcash and Solana mainnet setup uses this device’s Tor connection.";
  if (walletTor()) return "Zcash testnet wallet requests use this device’s embedded Tor connection.";
  return "Standard connection. Wallet services may see your IP address.";
}

function visibilitySummary() {
  const zec = "On Zcash, a transparent recipient’s address and amount are public.";
  const publicSol = state.g && plainShown();
  const privateSol = state.g && solOn();
  const solana = publicSol ? "Public Solana balances and payments are visible onchain."
    : privateSol ? "Private Solana hides payment amounts. Payee owner keys, deposits and withdrawals stay public."
      : "Check the payment type in review.";
  return el("div", { class: "network-privacy-modes" },
    el("p", { class: "small muted", id: "network-privacy-summary" },
      el("strong", {}, "Connection · "), connectionSummary()),
    el("p", { class: "small muted" }, el("strong", {}, "Payment visibility · "), zec, " ", solana));
}

export function networkPrivacyRows() {
  return [
    walletTor() ? null : settingsRow("Tor wallet",
      "Open a separate wallet session through Tor on this device.",
      deviceProToolAllowed("connection.tor")
        ? el("a", { class: "btn sm", href: "/?connection=tor" }, "Open Tor wallet")
        : proNotice("connection.tor",
          { kept: "The standard connection stays available on every plan." })),
    settingsRow("Connection",
      connectionSummary(),
      el("button", { type: "button", class: "btn ghost sm", "data-key": "network-privacy-settings",
        "aria-haspopup": "dialog", onclick: openPanel }, "Privacy & Network")),
  ];
}

export const networkPrivacySettings = (...extra) =>
  settingsGroup("Privacy & Network", ...networkPrivacyRows(), ...extra);

export function networkPrivacyPanel() {
  if (walletTor()) return el("section", { id: "network-privacy-panel", class: "dialog network-privacy-panel",
    role: "dialog", "aria-modal": "true", "aria-label": "Privacy & Network" },
    el("h2", {}, globalThis.zigsPrivateSession ? "Private wallet session" : globalThis.zigsFileSetup ? "Encrypted setup files" : mainnet() ? "Mainnet setup over Tor" : "Zcash testnet over Tor"),
    visibilitySummary(),
    globalThis.zigsFileSetup && !globalThis.zigsPrivateSession
      ? el("p", {}, "Import and export setup files offline, or choose a Tor carrier for a transfer. Each device keeps its own key share.")
      : torObservers(),
    el("button", { type: "button", class: "btn", onclick: () => location.reload() }, "Reconnect this device"),
    el("button", { type: "button", class: "btn", onclick: () => { closeNetworkPrivacy(); render(); } }, "Close"));
  return el("section", { id: "network-privacy-panel", class: "dialog network-privacy-panel",
    role: "dialog", "aria-modal": "true", "aria-labelledby": "network-privacy-title",
    "aria-describedby": "network-privacy-summary", tabindex: "-1" },
  el("header", { class: "card-head" },
    el("h2", { id: "network-privacy-title" }, "Privacy & Network"),
    el("button", { class: "icon-btn", type: "button", "data-first-focus": "",
      "aria-label": "Close Privacy & Network", onclick: () => { closeNetworkPrivacy(); render(); } }, icon("close"))),
  visibilitySummary(),
  torObservers(),
  el("details", { class: "network-privacy-limits", "data-key": "network-privacy-limits" },
    el("summary", { tabindex: "0" }, "What network privacy protects"),
    el("div", {},
      el("p", { class: "small muted" }, "Network privacy concerns your connection and IP address. Transaction privacy concerns what your blockchain activity reveals. Shielded transactions do not hide your IP from the services you contact."),
      el("p", { class: "small muted" }, "Each device connects independently. Tor does not prevent browser fingerprinting, account identification, compromised devices or every form of timing correlation."))),
);
}

function torObservers() {
  return el("section", { class: "network-privacy-mode", "aria-labelledby": "network-private-title" },
    el("h3", { id: "network-private-title" }, "Private connection · Tor"),
    el("p", { class: "small muted" }, el("strong", {}, "Website host · "), "Can see your IP address when you load Zigs before embedded Tor starts."),
    el("p", { class: "small muted" }, el("strong", {}, "Gateway · "), "Can see your IP address when this device connects to Tor."),
    el("p", { class: "small muted" }, el("strong", {}, "Wallet services · "), "See the Tor exit and the requests you send through it."));
}

export function labsSettings() {
  const deployment = document.documentElement?.dataset || {};
  const testWallet = deployment.torWallet === "available";
  const relay = deployment.torSetupOrigin;
  return settingsGroup("Labs",
    settingsDisclosure("Connection diagnostics", "Check Zcash testnet and Solana devnet in a new read-only tab. This wallet keeps its connection.",
      el("a", { class: "btn", href: "/#tor-check", target: "_blank", rel: "noopener noreferrer" }, "Check Tor route")),
    testWallet || relay ? settingsDisclosure("Separate wallet sessions", "Opening a session replaces this tab. Save any unfinished work first.",
      testWallet ? el("a", { class: "btn", href: "/tor-wallet" }, "Open Zcash testnet wallet") : null,
      relay ? el("a", { class: "btn", href: relay + "/tor-wallet", rel: "noreferrer" }, "Open mainnet relay setup") : null) : null,
    hasPrivacyPopup() ? settingsDisclosure("Interface demos", "Optional previews. No funds move and no connection changes.",
      el("p", { class: "small muted" }, DEMO_ROW),
      el("button", { type: "button", class: "btn ghost sm", "data-key": "tor-demo", onclick: openDemo }, "Open the Tor demo")) : null);
}
