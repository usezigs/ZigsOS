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
    return new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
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

export function scopeSupport(locked) {
  if (activeDialog && (locked || activeDialog.wallet !== state.gid)) closeDialog();
}

function mountDialog(dlg) {
  closeDialog();
  activeDialog = dlg;
  dlg.wallet = state.gid;
  dlg.addEventListener("close", () => {
    if (activeDialog === dlg) {
      stopPolling();
      activeDialog = null;
    }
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
    + "You can read replies in this chat."),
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

function deliveryLabel(msg) {
  if (msg.delivered === true) return "Sent by email";
  if (msg.status === "pending") return "Saved · sending email";
  if (msg.status === "unconfigured") return "Saved · email unavailable";
  return "Saved · email unconfirmed";
}

function messageBubble(msg) {
  const mine = msg.from === "user";
  const meta = mine
    ? deliveryLabel(msg)
    : "Zigs Support";
  return el("div", { class: "support-msg " + (mine ? "is-user" : "is-support") },
    el("p", { class: "support-msg-text" }, msg.text),
    el("span", { class: "support-msg-meta" },
      meta + (msg.at ? " · " + formatTime(msg.at) : "")));
}

function renderMessages(log, messages) {
  if (!messages.length) {
    log.replaceChildren(el("p", { class: "support-chat-empty" },
      "Your support conversation will appear here."));
    return;
  }
  const top = log.scrollTop;
  const atEnd = log.scrollHeight - top <= log.clientHeight + 12;
  log.replaceChildren(...messages.map(messageBubble));
  log.scrollTop = atEnd ? log.scrollHeight : top;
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
    class: "support-chat-log", tabindex: "0", role: "log", "aria-live": "polite",
    "aria-label": "Support conversation",
  }, el("p", { class: "support-chat-empty" }, "Loading conversation…"));
  const status = el("p", { class: "support-chat-status", role: "status" }, "");
  const input = el("textarea", {
    class: "support-chat-input", rows: "3", maxlength: "4000",
    placeholder: "How can we help?", "aria-label": "Support message",
  });
  const delivery = el("p", { class: "support-chat-sub", role: "status" }, "Checking email delivery…");
  const sendBtn = el("button", { class: "btn primary", type: "submit", disabled: true,
    "aria-keyshortcuts": "Control+Enter Meta+Enter", title: "Send with Ctrl or ⌘ + Enter" }, "Send");
  let revision = 0;
  let draft = 0;
  let sending = false;
  let reading = false;
  let previous;
  const limit = el("span", { id: "support-chat-limit", class: "support-chat-sub", hidden: true });
  input.setAttribute("aria-describedby", limit.id);
  const updateButton = () => {
    sendBtn.disabled = sending || !input.value.trim();
    const remaining = input.maxLength - input.value.length;
    limit.hidden = remaining > 200;
    limit.textContent = limit.hidden ? "" : remaining + " characters left";
  };
  input.addEventListener("input", () => { draft++; updateButton(); });
  const show = data => {
    if (!Array.isArray(data.messages)) throw new Error("Missing messages");
    const snapshot = JSON.stringify(data.messages);
    if (snapshot !== previous) renderMessages(log, data.messages);
    previous = snapshot;
    const notice = data.configured ? "Support receives messages by email. Replies appear here."
      : "Email is unavailable. Messages can only be saved in this thread.";
    if (delivery.textContent !== notice) delivery.textContent = notice;
  };

  const sync = async (quiet = false) => {
    if (sending || (quiet && reading)) return;
    const read = ++revision;
    reading = true;
    try {
      const data = await fetchThread(creds);
      if (read === revision && log.isConnected) show(data);
    } catch {
      if (read !== revision || !log.isConnected) return;
      if (!previous) log.replaceChildren();
      delivery.textContent = "Conversation may be out of date. Refresh to check for replies.";
    } finally {
      if (read === revision) reading = false;
    }
  };

  const submit = async (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text || sending) return;
    const sentDraft = draft;
    revision++;
    reading = false;
    sending = true;
    updateButton();
    status.textContent = "Sending…";
    try {
      const data = await postMessage(creds, text);
      if (!log.isConnected) return;
      show(data);
      if (sentDraft === draft) input.value = "";
      status.textContent = data.delivered === true ? "Sent by email."
        : "Saved in this thread. Email delivery is unconfirmed.";
    } catch {
      status.textContent = "Couldn’t confirm your message. Refresh before sending again.";
    } finally {
      sending = false;
      updateButton();
    }
  };

  input.addEventListener("keydown", (ev) => {
    if (!ev.isComposing && !ev.repeat && (ev.metaKey || ev.ctrlKey) && ev.key === "Enter") submit(ev);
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
  delivery,
  el("p", { class: "support-chat-sub" }, "Keep passphrases, recovery files and wallet invites private."),
  log,
  el("form", { class: "support-chat-form", onsubmit: submit },
    input, limit,
    el("div", { class: "support-chat-foot" }, status, sendBtn)));

  mountDialog(dlg);
  sync(false);
  pollTimer = globalThis.setInterval(() => sync(true), POLL_MS);
}

export function contactSupportCard() {
  if (globalThis.zigsPrivateSession) return null;
  warmWalletPro(state.gid);
  const unlocked = hasSupportAccess();
  return el("button", {
    class: "overview-support-row", type: "button", "data-key": "overview-contact-support",
    "aria-haspopup": "dialog", onclick: openSupportChat,
  },
  el("span", {}, "Contact support"),
  el("span", { class: "support-row-action" }, unlocked ? "Open chat" : "Unlock Pro"));
}
