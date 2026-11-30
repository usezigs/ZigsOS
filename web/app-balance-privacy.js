import { netName } from "./app-chain.js";
import { el } from "./app-dom.js";
import { icon } from "./app-icons.js";
import { lockedVault } from "./app-keystore.js";
import { focusAfter, render } from "./app-loop.js";
import { plainShown, solOn, solSetup } from "./app-sol.js";
import { state, ui } from "./app-state.js";
import { createBalancePrivacyExample } from "./balance-privacy-example.js";

const labels = {
  ironwood: "What’s private about shielded ZEC?",
  rings: "What’s private about private SOL?",
};

let openExample = null;
let returnExample = null;

function available(kind) {
  if (!state.gid || !state.wallet || lockedVault || ui.tab !== "overview" || state.sid) return false;
  const solVisible = !globalThis.zigsPrivateSession || globalThis.zigsPrivateSession.solana;
  const privatePool = solVisible && solOn() && !plainShown();
  if (kind === "rings") return privatePool && ui.balanceScope !== "shielded" && solSetup()?.status === "ready";
  return !(privatePool && ui.balanceScope === "amount-hidden")
    && !(solVisible && plainShown() && ui.balanceScope === "public");
}

const inWallet = (example) => state.gid === example.gid && netName(state.g) === example.network
  && available(example.kind);

export function balancePrivacyTrigger(kind, { suffix = "", label } = {}) {
  if (!available(kind)) return null;
  const gid = state.gid;
  const example = { kind, gid, network: netName(state.g),
    key: `balance-privacy-open-${kind}${suffix}:${gid}` };
  return el("button", { class: "icon-btn balance-privacy-trigger balance-privacy-info",
    type: "button", "data-key": example.key, "aria-label": label || labels[kind],
    title: label || labels[kind], "aria-haspopup": "dialog", onclick: (event) => {
      if (openExample || !event.currentTarget.isConnected || !inWallet(example)) return;
      example.scrollTop = document.scrollingElement?.scrollTop;
      openExample = example;
      render();
    } }, icon("info"));
}

export function hasBalancePrivacyExample() {
  if (!openExample) return false;
  if (inWallet(openExample)) return true;
  closeBalancePrivacyExample(false);
  return false;
}

export function closeBalancePrivacyExample(restore = true) {
  if (!openExample) return;
  const example = openExample;
  openExample = null;
  example.presenter?.destroy();
  if (restore && inWallet(example)) {
    returnExample = example;
    focusAfter(example.key, true, { revealOpener: true });
  }
}

export function balancePrivacyDialog() {
  openExample.presenter ??= createBalancePrivacyExample(el, icon, openExample.kind, { onClose: () => {
    closeBalancePrivacyExample();
    render();
  } });
  return openExample.presenter.element;
}

export function syncBalancePrivacyExample(layer) {
  if (!openExample) return;
  if (openExample.presenter && layer === openExample.presenter.element) openExample.presenter.setActive(true);
  else closeBalancePrivacyExample(false);
}

export function restoreBalancePrivacyPageScroll(layer) {
  // A native wallet redraw can re-anchor the overview while the fixed dialog is open.
  const example = layer ? openExample : returnExample;
  returnExample = null;
  if (!example || !inWallet(example) || !Number.isFinite(example.scrollTop)) return;
  document.scrollingElement.scrollTo({ top: example.scrollTop, behavior: "instant" });
}
