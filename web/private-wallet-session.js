import { connectionJourney } from "./connection-journey.js";
import { validGateway } from "./tor-transport.js";
import { installWalletFetch } from "./tor-wallet-rpc.js";
import { mailboxOrigin, mailboxOrigins } from "./wallet-mailbox.js";

export async function connectPrivateWallet(gid) {
  const dlg = document.createElement("dialog");
  dlg.className = "dialog connection-picker";
  dlg.setAttribute("aria-labelledby","private-session-title");
  const element = (tag,text) => Object.assign(document.createElement(tag),{textContent:text});
  const title = element("h2","Private via Tor"); title.id = "private-session-title";
  const note = element("p","The site and gateway see your IP. Wallet services see the Tor exit. Public transactions stay visible on-chain.");
  const input = (name,type) => {
    const label = element("label",name), field = document.createElement("input");
    field.type = type; field.className = "input"; field.autocomplete = "off"; field.spellcheck = false; field.autocapitalize = "none";
    label.append(field); return {label,field};
  };
  note.id = "private-session-scope"; dlg.setAttribute("aria-describedby", note.id);
  const pin = input("Verified Tor gateway pin","text"), key = input("Solana provider key (optional)","password");
  const mailbox = input("Approval mailbox address (optional)","url");
  const backupMailbox = input("Backup approval mailbox address (optional)","url");
  const mailboxSetting = "zf-approval-mailbox-v1:" + gid;
  if (gid) {
    try {
      const setting = localStorage.getItem(mailboxSetting);
      const old = mailboxOrigin(setting);
      const saved = old ? [old] : JSON.parse(setting || "[]");
      if (mailboxOrigins(saved)) {
        mailbox.field.value = saved[0] || "";
        backupMailbox.field.value = saved[1] || "";
      }
    }
    catch { /* The current connection can still use a manually entered mailbox. */ }
  }
  const delivery = element("details","");
  delivery.append(element("summary","Independent approval delivery"), mailbox.label, backupMailbox.label,
    element("p","Choose operators you trust for delivery. They store encrypted updates and can see their size and timing."));
  if (gid) note.textContent += " Solana requests can be linked to the provider key.";
  const journey = connectionJourney(); journey.show(0);
  const status = element("p",""), button = element("button","Connect through Tor");
  status.id = "private-session-status";
  status.setAttribute("role","status"); button.className = "btn primary";
  const exit = element("button","Return to offline wallet"); exit.className = "btn";
  exit.onclick = () => gid ? location.replace(location.pathname + "#" + gid) : location.assign("/");
  if (!gid) exit.textContent = "Return to standard wallet";
  dlg.oncancel = e => e.preventDefault();
  const actions = element("div",""); actions.className = "dialog-actions";
  actions.append(button,exit);
  dlg.append(title,journey.element,note,pin.label,...(gid ? [key.label,delivery] : []),status,actions);
  const connectForm = editing => {
    pin.label.hidden = !editing; key.label.hidden = !editing;
    delivery.hidden = !editing;
    button.hidden = !editing;
  };
  let suppliedPin = "";
  try {
    const raw = sessionStorage.getItem("zigs-entry-gateway");
    sessionStorage.removeItem("zigs-entry-gateway");
    const [at,preset] = JSON.parse(raw || "[]");
    if (Number.isFinite(at) && Date.now() >= at && Date.now()-at < 180000 && validGateway(preset))
      suppliedPin = pin.field.value = preset;
  } catch {}
  document.body.append(dlg); dlg.showModal();
  let iframe, port, timer, online = false, next = 0, started, solana = false, payments = false;
  let mailboxRoutes = Object.freeze([]);
  const ready = new Promise(ok => {started = ok;});
  const waiting = new Map();
  function stop(reason) {
    online = false; payments = false; clearTimeout(timer);
    button.onclick = open; button.textContent = "Connect through Tor";
    port?.close(); iframe?.remove(); port = iframe = null;
    for (const request of [...waiting.values()]) request.finish();
    title.textContent = "Private connection paused";
    journey.show(-1); connectForm(true);
    status.textContent = reason; button.disabled = false;
    if (!dlg.isConnected) document.body.append(dlg);
    if (!dlg.open) dlg.showModal();
  }
  function call(msg,signal) {
    return new Promise((ok,bad) => {
      if (!online || signal.aborted || waiting.size >= 32) return bad(new Error("Reconnect this device through Tor."));
      const id = ++next, cancel = () => {port?.postMessage({cancel:id}); finish();};
      const timeout = setTimeout(cancel,185000);
      function finish(reply) {
        clearTimeout(timeout); waiting.delete(id); signal.removeEventListener("abort",cancel);
        if (reply?.body instanceof Uint8Array) ok(reply);
        else bad(new Error("Tor request interrupted. Check the existing payment before retrying."));
      }
      waiting.set(id,{finish}); signal.addEventListener("abort",cancel,{once:true});
      port.postMessage({id,msg});
    });
  }
  const cachedAsset = globalThis.fetch.bind(globalThis);
  const blocked = () => { throw new Error("Pair this wallet before syncing or signing."); };
  installWalletFetch(gid ? call : blocked,gid ? "private-mainnet" : "mainnet");
  const open = async () => {
    if (iframe) return;
    const gateway = pin.field.value.trim(), secret = key.field.value.trim();
    const mailboxFields = [mailbox.field, backupMailbox.field];
    const selected = gid ? mailboxFields.filter(field => field.value.trim()) : [];
    const selectedMailboxes = selected.map(field => mailboxOrigin(field.value.trim()));
    for (const field of [pin.field, key.field, ...mailboxFields]) {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    }
    let invalid, problem;
    if (!validGateway(gateway)) {
      invalid = pin.field; problem = "Enter the full gateway pin supplied by its operator.";
    } else if (!/^[\w-]{0,160}$/.test(secret)) {
      invalid = key.field; problem = "Check the Solana provider key for spaces or extra characters.";
    } else if (selectedMailboxes.includes(null)) {
      invalid = selected[selectedMailboxes.indexOf(null)];
      problem = "Enter the mailbox HTTPS origin without a path or credentials.";
    } else if (!mailboxOrigins(selectedMailboxes)) {
      invalid = backupMailbox.field; problem = "Choose a different backup mailbox.";
    }
    if (invalid) {
      status.textContent = problem;
      invalid.setAttribute("aria-invalid", "true");
      invalid.setAttribute("aria-describedby", status.id);
      invalid.focus();
      return;
    }
    if (started === null && solana !== Boolean(secret)) {
      status.textContent = solana ? "Enter your Solana provider key again to resume this wallet."
        : "Leave the Solana provider key empty to resume this Zcash session.";
      key.field.focus(); return;
    }
    connectForm(false); button.disabled = true; title.textContent = "Connecting through Tor";
    journey.show(0); status.textContent = "Starting the isolated Tor client on this device…";
    iframe = document.createElement("iframe");
    const frame = iframe, channel = new MessageChannel();
    frame.hidden = true; frame.setAttribute("sandbox","allow-scripts"); frame.referrerPolicy = "no-referrer";
    port = channel.port1;
    port.onmessage = ({data}) => {
      if (iframe !== frame) return;
      if (!online && ["exit","zcash","solana"].includes(data?.checking)) {
        const exitCheck = data.checking === "exit";
        journey.show(exitCheck ? 1 : 2);
        status.textContent = exitCheck ? "Building the circuit and checking its exit with Tor." :
          data.checking === "zcash" ? "Tor exit verified. Checking the Zcash mainnet service." :
          "Zcash verified. Checking Solana mainnet and the shielded pool.";
        return;
      }
      if (data?.ready && !online) {
        clearTimeout(timer); online = true; solana = Boolean(secret); payments = solana && data.payments === true; key.field.value = "";
        mailboxRoutes = Object.freeze(selectedMailboxes);
        if (gid) {
          try {
            if (mailboxRoutes.length) localStorage.setItem(mailboxSetting, JSON.stringify(mailboxRoutes));
            else localStorage.removeItem(mailboxSetting);
          } catch { /* Keep the current connection usable if preferences cannot be saved. */ }
        }
        journey.show(3);
        const enter = () => { dlg.close(); dlg.remove(); started?.(); started = null; };
        if (!gid && started) {
          title.textContent = "Your private route is ready";
          status.textContent = "Tor exit and Zcash mainnet verified. Open a paired wallet or set up your devices.";
          button.hidden = false; button.disabled = false; button.textContent = "Continue to wallet";
          button.onclick = () => { button.onclick = open; button.textContent = "Connect through Tor"; enter(); };
        } else enter();
        return;
      }
      if (data?.failed) { stop("The private connection stopped. Reconnect to resume."); return; }
      if (online) waiting.get(data?.id)?.finish(data.reply);
    };
    frame.onload = () => {
      if (iframe === frame) frame.contentWindow.postMessage({gateway,key:secret,mailboxes:selectedMailboxes},"*",[channel.port2]);
    };
    try {
      if (navigator.serviceWorker.controller?.scriptURL !== location.origin + "/openglass-dist/file-setup-sw.js")
        throw new Error();
      const asset = await cachedAsset("/openglass-dist/file-setup-network.html",{cache:"only-if-cached",mode:"same-origin"});
      if (!asset.ok) throw new Error();
      const html = await asset.text();
      if (iframe !== frame) return;
      frame.srcdoc = html; document.body.append(frame);
    } catch { stop("The saved Tor client is unavailable. Reopen the offline wallet."); return; }
    timer = setTimeout(() => stop("The Tor connection timed out. Reconnect to try again."),110000);
  };
  button.onclick = open;
  if (suppliedPin && !gid) void open();
  window.addEventListener("offline",() => stop("Offline. Reconnect through Tor to resume."));
  window.addEventListener("pagehide",() => stop("Reconnect through Tor to resume."));
  await ready;
  // External navigations open an ordinary browser tab outside our Tor transport.
  const strip = anchor => {
    const href = anchor.getAttribute("href");
    if (href && new URL(href,location.href).origin !== location.origin) {
      anchor.removeAttribute("href");
      anchor.setAttribute("aria-disabled","true");
      anchor.title = "External links are unavailable in this private session.";
    }
  };
  const stripLinks = node => {
    if (!(node instanceof Element)) return;
    if (node.matches("a[href]")) strip(node);
    node.querySelectorAll("a[href]").forEach(strip);
  };
  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      if (change.type === "attributes") strip(change.target);
      else change.addedNodes.forEach(stripLinks);
    }
  });
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["href"]});
  stripLinks(document.body);
  if (!gid) return Object.freeze({call:(msg,signal) => {
    if (msg.kind !== "peer") return blocked();
    return call(msg,signal);
  }});
  const {solanaSubmissions} = await import("./private-solana-submit.js");
  const {withSolanaSubmission} = await import("./private-wallet-store.js");
  const submissions = solanaSubmissions(call,job => withSolanaSubmission(gid,job));
  const walletCall = (msg,signal) => payments && msg.kind === "provider" && msg.path === "/"
    ? submissions.submit(msg,signal) : call(msg,signal);
  return Object.freeze({gid,solana,get payments() { return payments; },call:walletCall,
    get mailboxes() { return mailboxRoutes; },
    reviewSolana:retry => submissions.review(AbortSignal.timeout(60000),retry),
    online:() => online,disconnect:() => stop("Wallet disconnected.")});
}
