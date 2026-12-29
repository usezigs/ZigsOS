import { exportPacket, fileRecoveryPaused, importPacket, knownFileWallet, maxPacket, progress } from "./file-setup-store.js";
import { pipePath, transferViaTor } from "./file-setup-pipe.js";
import { validGateway } from "./tor-transport.js";
import { sculptedIcon } from "./icon-objects.js";
import { walletMailbox } from "./wallet-mailbox.js";

let current;
export function filePanel(gid, el, unlocked) {
  if (!gid || !knownFileWallet(gid) || fileRecoveryPaused(gid)) return null;
  if (current?.gid !== gid) {
    current?.dispose();
    current = makePanel(gid, el, unlocked);
  }
  current.update();
  return current.node;
}
function makePanel(gid, el, unlocked) {
  const live = !!globalThis.zigsPrivateSession;
  const connection = globalThis.zigsPrivateSession || globalThis.zigsFileSetup?.setupConnection;
  let busy = false, abort, deliveryAbort, deliveryTimer, sync, mailboxes, disposed = false;
  const status = el("p", { class: "small muted", role: "status" });
  const deliveryStatus = el("p", { class: "small muted", role: "status", hidden: true });
  const info = el("p", { class: "small muted" });
  const button = (text, action) => el("button", { class: "btn sm", type: "button",
    onclick: action }, text);
  const key = () => {
    if (location.hash !== "#" + gid) throw new Error("Reopen this wallet before exchanging files.");
    return unlocked();
  };
  const run = async job => {
    if (busy) return;
    busy = true; status.textContent = ""; update();
    try { status.textContent = await job(); }
    catch (err) { status.textContent = err?.message || "The exchange did not finish."; }
    finally { busy = false; update(); }
  };
  async function receive(packet) {
    const added = live ? await (await import("./private-wallet-store.js")).importWalletPacket(gid,packet,key()) : await importPacket(gid, packet, key());
    if (live) return added ? "Imported wallet updates." : "Wallet acknowledgment received.";
    return added ? "Imported the other device’s progress. Keep this wallet open for its next step."
      : "This progress was already imported.";
  }
  const input = el("input", { type: "file", accept: live ? ".zigswallet,application/octet-stream" : ".zigssetup,application/octet-stream",
    hidden: true, onchange: () => {
      const file = input.files[0]; input.value = "";
      if (file) void run(async () => {
        if (file.size > (live ? (await import("./private-wallet-store.js")).maxWalletPacket : maxPacket)) throw new Error("This setup file is too large.");
        return receive(await file.text());
      });
    } });
  const load = button(live ? "Import wallet update" : "Import setup file", () => input.click());
  const exportCurrent = async auth => live
    ? (await import("./private-wallet-store.js")).exportWalletPacket(gid,auth) : exportPacket(gid,auth);
  const save = button(live ? "Export wallet update" : "Export setup file", () => run(async () => {
    const packet = await exportCurrent(key());
    const a = document.createElement("a"), url = URL.createObjectURL(new Blob([packet],
      { type: "application/octet-stream" }));
    a.href = url; a.download = "device-" + progress(gid).role + (live ? ".zigswallet" : ".zigssetup"); a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return live ? "Send this encrypted update to the other device." : "Send this encrypted file to the other phone to import.";
  }));
  const pin = el("input", { type: "text", class: "input", autocomplete: "off", spellcheck: "false",
    placeholder: "Verified gateway pin", "aria-label": "Verified Tor gateway pin" });
  const stop = () => { abort?.abort(); deliveryAbort?.abort(); };
  const leave = () => { if (document.hidden || !node.isConnected) stop(); };
  window.addEventListener("pagehide", stop);
  document.addEventListener("visibilitychange", leave);
  const via = action => run(async () => {
    const gateway = pin.value.trim();
    if (!connection && !validGateway(gateway)) throw new Error("Enter a valid Tor gateway pin from its operator.");
    const auth = key(), { role } = progress(gid), send = action === "send";
    const path = await pipePath(auth.key, (live ? "payments/" : "") + gid, send ? role : 3 - role);
    const packet = send ? await exportCurrent(auth) : undefined;
    abort = new AbortController();
    status.textContent = "Waiting over Tor. Choose " + (send ? "Receive" : "Send") + " on the other phone.";
    try {
      let received;
      if (connection) {
        const reply = await connection.call({kind:"peer",path,
          method:send ? "POST" : "GET",body:new TextEncoder().encode(packet || "")},abort.signal);
        if (reply.status !== 200) throw new Error("Carrier unavailable. Exchange a wallet file instead.");
        received = new TextDecoder("utf-8",{fatal:true}).decode(reply.body);
      } else received = await transferViaTor({action,path,gateway,packet},abort.signal);
      return send ? "Sent. The next file from the other device confirms its progress." : receive(received);
    } finally { abort = null; }
  });
  const send = button("Send over Tor", () => via("send"));
  const get = button("Receive over Tor", () => via("receive"));
  const node = el("section", { class: "card card-pad file-exchange", "aria-label": "Setup exchange" },
    el("h2", {}, sculptedIcon("phone"), live ? "Exchange wallet approvals" : "Exchange setup progress"), info,
    el("div", { class: "row-actions" }, save, load), input, status, live ? deliveryStatus : null,
    live && globalThis.zigsPrivateSession.solana && progress(gid).role === 1 ? el("details", {},
      el("summary", {}, "Review a Solana submission"),
      el("p", {class:"small muted"}, "Check the original signature after an interrupted payment."),
      button("Check confirmation", () => run(() => globalThis.zigsPrivateSession.reviewSolana(false))),
      button("Resubmit original transaction", () => run(() => globalThis.zigsPrivateSession.reviewSolana(true)))) : null,
    live ? button("Disconnect Tor", () => globalThis.zigsPrivateSession.disconnect()) :
      button("Open wallet through Tor", () => {
        if (!progress(gid)?.received || !unlocked().verified) {
          status.textContent = "Finish setup and verify the wallet on both devices first."; return;
        }
        location.assign(location.pathname + "?session=tor#" + gid);
      }),
    el("details", {}, el("summary", {}, "Use a public carrier over Tor"),
      el("p", { class: "small muted" }, "Both phones must be online. Each gateway sees its phone’s IP address. The carrier ppng.io can link repeated transfers and see their size and timing. Keep the private invitation separate."),
      connection ? null : pin, el("div", { class: "row-actions" }, send, get, button("Cancel transfer", () => abort?.abort()))));
  async function deliver() {
    if (disposed) return;
    let signal;
    try {
      const routes = connection.mailboxes;
      if (!connection.online() || document.hidden || !node.isConnected || !routes.length) {
        deliveryAbort?.abort();
        if (!routes.length) deliveryStatus.hidden = true;
        return;
      }
      if (!deliveryAbort || deliveryAbort.signal.aborted) deliveryAbort = new AbortController();
      signal = deliveryAbort.signal;
      const wallet = key();
      const { lockedElsewhere } = await import("./app-keystore.js");
      const auth = { ...wallet, active: () => !disposed && !document.hidden && node.isConnected &&
        connection.online() && connection.mailboxes === routes && wallet.active() && !lockedElsewhere() };
      if (!auth.verified || !auth.active()) {
        deliveryAbort.abort();
        return;
      }
      if (mailboxes !== routes) {
        const { prepareWalletDelivery, importWalletPacket } = await import("./private-wallet-store.js");
        mailboxes = routes;
        const call = (message, signal) => {
          if (connection.mailboxes !== routes || !connection.online()) throw new Error("Approval delivery changed.");
          return connection.call(message, signal);
        };
        sync = walletMailbox({ gid, role: progress(gid).role, origins: routes, call,
          prepare: prepareWalletDelivery, accept: importWalletPacket });
      }
      if (!await sync(auth, signal) || signal.aborted || !auth.active()) return;
      deliveryStatus.textContent = "";
      deliveryStatus.hidden = true;
    } catch {
      if (!signal?.aborted && connection.online()) {
        deliveryStatus.hidden = false;
        deliveryStatus.textContent = "Approval delivery is paused. Updates are saved on this device.";
      }
    } finally {
      if (!disposed) deliveryTimer = setTimeout(deliver, 3500);
    }
  }
  if (live) deliveryTimer = setTimeout(deliver, 3500);
  function update() {
    const p = progress(gid);
    info.textContent = live ? "Device 1 proposes and submits payments. Both devices exchange wallet updates to review and approve. Each device syncs through its own Tor connection." : p.local ? "Device " + p.role + " · " + p.local + " local updates, " +
      p.acknowledged + " confirmed by the other phone. Exchange the latest files until both phones show completion."
      : "Open the private invitation on device 2, then import device 1’s setup file.";
    load.disabled = get.disabled = busy;
    save.disabled = send.disabled = busy || !p.local;
  }
  function dispose() {
    disposed = true;
    clearTimeout(deliveryTimer);
    stop();
    window.removeEventListener("pagehide", stop);
    document.removeEventListener("visibilitychange", leave);
  }
  return { gid, node, dispose, update };
}
