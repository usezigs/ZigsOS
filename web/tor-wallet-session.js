import { connectionJourney } from "./connection-journey.js";
import { validGateway } from "./tor-transport.js";
import { claimTorBroadcast } from "./tor-broadcast.js";
import { installWalletFetch } from "./tor-wallet-rpc.js";
import { TorGroupSocket } from "./tor-group-socket.js";

export async function startTorWallet(gateway) {
  const network = document.documentElement.dataset.torNetwork === "mainnet" ? "mainnet" : "testnet";
  const mainnet = network === "mainnet";
  const ticket = document.documentElement.dataset.torRelayTicket;
  delete document.documentElement.dataset.torRelayTicket;
  const make = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  const dialog = make("dialog", "");
  dialog.className = "dialog connection-picker";
  const title = make("h2", ""), note = make("p", "");
  title.id = "tor-wallet-heading"; dialog.setAttribute("aria-labelledby", title.id);
  note.setAttribute("role", "status");
  const actions = make("div", ""); actions.className = "dialog-actions";
  const connect = make("button", "Connect this device"); connect.className = "btn primary";
  const leave = make("button", "Exit Tor wallet"); leave.className = "btn";
  leave.onclick = () => location.assign(mainnet ? "about:blank" : "/");
  const heading = make("header", ""); heading.className = "tor-reader-heading";
  const journey = connectionJourney(); journey.show(-1);
  heading.append(title);
  actions.append(leave, connect); dialog.append(heading, journey.element, note, actions); document.body.append(dialog);
  const pending = new Map(), sockets = new Set();
  const checks = { relay: "the setup relay", zcash: "Zcash mainnet", solana: "Solana mainnet" };
  let checking;
  let frame, port, timer, sequence = 0, online = false, started;
  const ready = new Promise((resolve) => { started = resolve; });

  function disconnect(reason) {
    journey.show(-1); online = false;
    clearTimeout(timer);
    port?.close(); port = null; frame?.remove(); frame = null;
    for (const waiter of [...pending.values()]) waiter.finish();
    for (const socket of [...sockets]) socket.close();
    title.textContent = mainnet ? "Set up a mainnet wallet over Tor" : "Zcash testnet over Tor"; note.textContent = reason;
    connect.disabled = !validGateway(gateway) || !isSecureContext;
    if (!dialog.isConnected) document.body.append(dialog);
    if (!dialog.open) dialog.showModal();
  }
  const call = (msg, signal) => new Promise((resolve, reject) => {
    if (!online || signal.aborted || pending.size >= 32) return reject(new Error("Tor route unavailable"));
    const id = ++sequence;
    const abort = () => { port?.postMessage({ cancel: id }); finish(); };
    const timeout = setTimeout(abort, 60000);
    function finish(reply) {
      clearTimeout(timeout); signal.removeEventListener("abort", abort); pending.delete(id);
      if (reply?.body instanceof Uint8Array) resolve(reply);
      else reject(new Error("Tor request interrupted. Check the existing operation before retrying."));
    }
    pending.set(id, { finish }); signal.addEventListener("abort", abort, { once: true });
    port.postMessage({ id, msg });
  });

  // Install the guarded adapters before importing any wallet code. The document CSP
  // also blocks native wallet HTTP, provider workers and direct WebSockets.
  installWalletFetch(call, network);
  window.zigsTorWallet = Object.freeze({
    network,
    ...(mainnet ? {} : { claimBroadcast: (gid, secret, txid) => claimTorBroadcast(call, gid, secret, txid) }),
    openGroup(gid) {
      const socket = new TorGroupSocket(gid, call);
      const close = socket.close.bind(socket);
      socket.close = () => { sockets.delete(socket); close(); };
      sockets.add(socket);
      return socket;
    },
  });
  function open() {
    if (frame || !validGateway(gateway) || !isSecureContext) return;
    journey.show(1); connect.disabled = true; checking = "the Tor exit";
    note.textContent = "Connecting this device and verifying its Tor exit…";
    const current = document.createElement("iframe"), channel = new MessageChannel();
    current.hidden = true; current.setAttribute("sandbox", "allow-scripts");
    current.referrerPolicy = "no-referrer";
    frame = current; port = channel.port1;
    timer = setTimeout(() => disconnect("The route timed out. Reconnect this device to continue."), 120000);
    port.onmessage = ({ data }) => {
      if (frame !== current) return;
      if (!online && data?.state === "checking" && Object.hasOwn(checks, data.step)) {
        journey.show(2); checking = checks[data.step]; note.textContent = "Verifying " + checking + " over Tor…"; return;
      }
      if (data?.state === "ready" && !online) {
        clearTimeout(timer); checking = null; online = true; dialog.close(); dialog.remove(); started(); return;
      }
      if (online && data?.id && pending.has(data.id)) {
        pending.get(data.id).finish(data.reply); return;
      }
      if (data?.state === "failed") disconnect(checking && mainnet ? "Could not verify " + checking + " over Tor. Reconnect to try again. If the relay session expired, reload the page." : "The Tor route stopped. Reconnect to resume. If the relay session expired, reload this page.");
    };
    current.onload = () => {
      if (current === frame) current.contentWindow.postMessage({ gateway, mode: "wallet", network, ticket }, "*", [channel.port2]);
    };
    current.src = "/tor-check.html"; document.body.append(current);
  }
  connect.onclick = open;
  dialog.oncancel = (event) => event.preventDefault();
  window.addEventListener("offline", () => disconnect("This device is offline. Reconnect through Tor when the network returns."));
  window.addEventListener("pagehide", () => disconnect("Reconnect this device to resume through Tor."));
  disconnect(mainnet ? "Each device connects separately to set up shielded Zcash and private Solana on mainnet. Setup uses no funds. This site and its gateway can see your network address." : "Your device builds its own circuit for Zcash testnet wallet sync, approvals and payments. The website and gateway can see your network address.");
  if (new URLSearchParams(location.search).get("connect") === "1") open();
  return ready;
}
