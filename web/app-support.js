// Pro-locked Contact Support card (under How this wallet works) and two-way email chatbox.
import { el } from "./app-dom.js";
import { icon } from "./app-icons.js";
import { state } from "./app-state.js";
import { effectiveWalletPlan, plansFeatureEnabled, warmWalletPro } from "./app-plan-state.js";
import { planTier } from "./plan-tier-model.js";
import { openPlans } from "./app-plans-view.js";

const STORAGE_PREFIX = "zf-support-thread:";
const POLL_MS = 10_000;
const HEX = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

let activeDialog = null;
let pollTimer = null;

export function hasSupportAccess(wallet = state.g) {
  return planTier(effectiveWalletPlan(wallet)) !== "individual";
}

function randomHex(byteCount) {
  const buf = new Uint8Array(byteCount);
  globalThis.crypto.getRandomValues(buf);
  return HEX(buf);
}

function threadCredentials(gid) {
  const key = STORAGE_PREFIX + (gid || "default");
  try {
    const saved = JSON.parse(globalThis.localStorage.getItem(key) || "null");
    if (saved?.threadId && saved?.token) return saved;
  } catch { /* ignore corrupt storage */ }
  const fresh = { threadId: randomHex(16), token: randomHex(24) };
  try { globalThis.localStorage.setItem(key, JSON.stringify(fresh)); } catch { /* private mode */ }
  return fresh;
}

function formatTime(ms) {
  if (!ms) return "";
  try {
    return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch { return ""; }
}

function stopPolling() {
  if (pollTimer) {
    globalThis.clearInterval(pollTimer);
    pollTimer = null;
  }
}

function closeDialog() {
  stopPolling();
  if (!activeDialog) return;
  const dlg = activeDialog;
  activeDialog = null;
  if (dlg.open) dlg.close();
  dlg.remove();
}

function mountDialog(dlg) {
  closeDialog();
  activeDialog = dlg;
  dlg.addEventListener("close", () => {
    stopPolling();
    if (activeDialog === dlg) activeDialog = null;
    dlg.remove();
  });
  document.body.append(dlg);
  if (typeof dlg.showModal === "function") dlg.showModal();
  else dlg.setAttribute("open", "");
}

function openProLockedDialog() {
  const canOpenPlans = plansFeatureEnabled();
  const dlg = el("dialog", {
    class: "support-chat-dialog support-locked-dialog",
    "aria-labelledby": "support-locked-title",
  },
  el("div", { class: "support-chat-head" },
    el("div", { class: "support-chat-heading" },
      el("span", { class: "support-pro-pill" }, "Pro"),
      el("h2", { id: "support-locked-title" }, "Direct support is a Pro feature")),
    el("button", {
      class: "icon-btn", type: "button", "aria-label": "Close support dialog",
      onclick: closeDialog,
    }, icon("close"))),
  el("p", { class: "support-locked-copy" },
    "Upgrade this wallet to Zigs Pro to message our team directly from the app. "
    + "Your messages go straight to our support inbox and replies appear right inside this chat."),
  el("div", { class: "support-locked-actions" },
    canOpenPlans ? el("button", {
      class: "btn primary", type: "button", "data-key": "support-upgrade-pro",
      onclick: () => { closeDialog(); openPlans(); },
    }, "View Pro plan") : null,
    el("button", {
      class: "btn", type: "button", onclick: closeDialog,
    }, "Not now")));
  mountDialog(dlg);
}

function messageBubble(msg) {
  const mine = msg.from === "user";
  const meta = mine
    ? (msg.delivered === false ? "Saved · not emailed" : "Sent")
    : "Zigs Support";
  return el("div", { class: "support-msg " + (mine ? "is-user" : "is-support") },
    el("p", { class: "support-msg-text" }, msg.text),
    el("span", { class: "support-msg-meta" },
      meta + (msg.at ? " · " + formatTime(msg.at) : "")));
}

function renderMessages(log, messages) {
  if (!messages.length) {
    log.replaceChildren(el("p", { class: "support-chat-empty" },
      "Write a message below. Our team receives it by email and replies right back here."));
    return;
  }
  log.replaceChildren(...messages.map(messageBubble));
  log.scrollTop = log.scrollHeight;
}

async function fetchThread(creds) {
  const res = await globalThis.fetch(
    "/api/support/thread?thread=" + encodeURIComponent(creds.threadId),
    { headers: { "x-zigs-support-token": creds.token }, cache: "no-store" },
  );
  if (!res.ok) throw new Error("Could not load support messages.");
  return res.json();
}

async function postMessage(creds, text) {
  const res = await globalThis.fetch("/api/support/message", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-zigs-support-token": creds.token,
    },
    body: JSON.stringify({
      threadId: creds.threadId,
      text,
    }),
  });
  if (!res.ok) throw new Error("Could not send message. Please try again.");
  return res.json();
}

export function openSupportChat() {
  if (!hasSupportAccess()) { openProLockedDialog(); return; }
  const creds = threadCredentials(state.gid);
  const log = el("div", {
    class: "support-chat-log", role: "log", "aria-live": "polite",
    "aria-label": "Support conversation",
  }, el("p", { class: "support-chat-empty" }, "Loading conversation…"));
  const status = el("p", { class: "support-chat-status", role: "status" }, "");
  const input = el("textarea", {
    class: "support-chat-input", rows: "3", maxlength: "4000",
    placeholder: "How can we help?", "aria-label": "Support message",
  });
  const sendBtn = el("button", { class: "btn primary", type: "submit" }, "Send");

  const sync = async (quiet = false) => {
    try {
      const data = await fetchThread(creds);
      renderMessages(log, data.messages || []);
      if (!quiet) status.textContent = data.configured ? "" : "Email bridge awaiting server key.";
    } catch (err) {
      if (!quiet) status.textContent = err.message;
    }
  };

  const submit = async (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text || sendBtn.disabled) return;
    sendBtn.disabled = true;
    status.textContent = "Sending…";
    try {
      const data = await postMessage(creds, text);
      input.value = "";
      renderMessages(log, data.messages || []);
      status.textContent = data.delivered
        ? "Sent to our support inbox."
        : "Saved in this thread. Email delivery is not configured on this server yet.";
    } catch (err) {
      status.textContent = err.message;
    } finally {
      sendBtn.disabled = false;
      input.focus();
    }
  };

  input.addEventListener("keydown", (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") submit(ev);
  });

  const dlg = el("dialog", {
    class: "support-chat-dialog", "aria-labelledby": "support-chat-title",
  },
  el("div", { class: "support-chat-head" },
    el("div", { class: "support-chat-heading" },
      el("span", { class: "support-pro-pill" }, "Pro"),
      el("h2", { id: "support-chat-title" }, "Contact support")),
    el("div", { class: "support-chat-head-actions" },
      el("button", {
        class: "btn ghost sm", type: "button", onclick: () => sync(false),
      }, "Refresh"),
      el("button", {
        class: "icon-btn", type: "button", "aria-label": "Close support chat",
        onclick: closeDialog,
      }, icon("close")))),
  el("p", { class: "support-chat-sub" },
    "Messages go to our team by email. Replies appear right here."),
  log,
  el("form", { class: "support-chat-form", onsubmit: submit },
    input,
    el("div", { class: "support-chat-foot" }, status, sendBtn)));

  mountDialog(dlg);
  sync(false);
  pollTimer = globalThis.setInterval(() => sync(true), POLL_MS);
}

export function contactSupportCard() {
  if (globalThis.zigsPrivateSession) return null;
  warmWalletPro(state.gid);
  const unlocked = hasSupportAccess();
  return el("section", {
    class: "overview-rail-section overview-support-card" + (unlocked ? "" : " is-locked"),
    "aria-labelledby": "wallet-support-title",
  },
  el("div", { class: "section-heading" },
    el("div", { class: "support-card-title-row" },
      el("h2", { id: "wallet-support-title" }, "Contact support"),
      el("span", { class: "support-pro-pill" }, unlocked ? "Pro" : "Pro · Locked")),
    el("button", {
      class: "btn ghost sm", type: "button", "data-key": "overview-contact-support",
      onclick: openSupportChat,
    }, unlocked ? "Open chat" : "Unlock", icon("chevronRight"))),
  el("div", {
    class: "dashboard-rail-body transaction-empty support-rail-card",
    onclick: openSupportChat,
  },
  el("span", { class: "transaction-empty-mark transaction-empty-plate", "aria-hidden": "true" }, icon("chat")),
  el("div", {},
    el("p", { class: "transaction-empty-label" }, unlocked
      ? "Direct support chat"
      : "Priority support on Pro"),
    el("p", { class: "transaction-empty-detail" }, unlocked
      ? "Message our team directly — replies land right back in this chat."
      : "Direct email-backed support chat is available on Zigs Pro."))));
}
