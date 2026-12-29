import { siteOrigin, siteRequest } from "../connected-sites-model.js";

// This broker never holds keys, signs, fetches chain data, or persists financial metadata.
export function installBroker(api) {
  const peers = new Set(), requests = new Map(), accounts = new Map();
  let wallet = null;
  const send = (peer, value) => { try { peer.port.postMessage(value); } catch { /* closed port */ } };
  function fail(id, message) {
    const request = requests.get(id);
    if (!request) return;
    send(request.peer, { type: "reply", id: request.clientId, error: { code: 4001, message } });
    requests.delete(id);
  }
  function reset(message) {
    for (const id of requests.keys()) fail(id, message);
    accounts.clear();
    for (const peer of peers) if (peer !== wallet) send(peer, { type: "accounts", accounts: [] });
  }
  function dispatch() {
    if (!wallet) return;
    const next = [...requests].find(([, request]) => !request.dispatched);
    if (!next || [...requests.values()].some(request => request.dispatched)) return;
    next[1].dispatched = true;
    send(wallet, { type: "request", id: next[0], origin: next[1].peer.origin,
      method: next[1].method, params: next[1].params, expiresAt: next[1].at + 15 * 60_000 });
  }
  api.runtime.onConnect.addListener(async port => {
    if (port.name !== "zigs-connector-v1" || port.sender?.frameId !== 0 || !port.sender?.tab?.id) { port.disconnect(); return; }
    let closed = false;
    port.onDisconnect.addListener(() => { closed = true; });
    let config, origin;
    try {
      origin = siteOrigin(port.sender.url);
      config = await api.storage.local.get("walletOrigin");
    } catch { port.disconnect(); return; }
    if (closed) return;
    const peer = { port, origin, tabId: port.sender.tab.id, documentId: port.sender.documentId };
    const isWallet = config.walletOrigin && origin === config.walletOrigin;
    peers.add(peer);
    send(peer, { type: "role", role: isWallet ? "wallet" : "website" });
    port.onDisconnect.addListener(() => {
      peers.delete(peer);
      for (const [id, request] of requests) if (request.peer === peer) {
        requests.delete(id);
        if (request.dispatched) send(wallet, { type: "cancel", id });
      }
      if (wallet === peer) { reset("Zigs closed or locked. Check pending payments in the wallet before retrying."); wallet = null; }
      dispatch();
    });
    port.onMessage.addListener(async message => {
      if (closed || !message || typeof message !== "object") return;
      if (isWallet) {
        if (message.type === "ready") {
          if (wallet && wallet !== peer) { send(peer, { type: "unavailable" }); return; }
          wallet = peer; dispatch(); return;
        }
        if (wallet !== peer) return;
        if (message.type === "locked") { reset("The wallet locked. Unlock and connect again."); return; }
        if (message.type === "revoke") {
          accounts.delete(message.origin);
          for (const [id, request] of requests) if (request.peer.origin === message.origin) fail(id, "Website access was disconnected.");
          for (const other of peers) if (other.origin === message.origin) send(other, { type: "accounts", accounts: [] });
          dispatch(); return;
        }
        if (message.type !== "response") return;
        const request = requests.get(message.id);
        if (!request?.dispatched) return;
        if (request.method === "connect" && !message.error && Array.isArray(message.result?.accounts)) {
          accounts.set(request.peer.origin, message.result.accounts);
          for (const other of peers) if (other.origin === request.peer.origin) send(other, { type: "accounts", accounts: message.result.accounts });
        }
        send(request.peer, { type: "reply", id: request.clientId, result: message.result, error: message.error });
        requests.delete(message.id); dispatch(); return;
      }
      if (message.type === "ping") return;
      const clientId = message.id;
      if (typeof clientId !== "string" || !/^[\w-]{1,80}$/.test(clientId)) return;
      let acceptedId;
      try {
        const request = siteRequest(message.method, message.params);
        if (request.method === "connect" && request.params.silent) {
          send(peer, { type: "reply", id: clientId, result: { accounts: accounts.get(origin) ?? [] } }); return;
        }
        if (!config.walletOrigin) throw new Error("Configure the Zigs wallet origin in the connector’s options first.");
        if (requests.size >= 8 || [...requests.values()].some(r => r.peer === peer)) throw new Error("A website request is already waiting. Finish it in Zigs first.");
        if (request.method !== "connect" && !accounts.get(origin)?.length) throw new Error("Connect this website first.");
        const id = crypto.randomUUID();
        acceptedId = id;
        requests.set(id, { peer, clientId, ...request, at: Date.now(), dispatched: false });
        if (!wallet) await api.windows.create({ url: config.walletOrigin + "/#connected-sites", type: "popup", width: 980, height: 820 });
        dispatch();
      } catch (error) {
        if (acceptedId) requests.delete(acceptedId);
        send(peer, { type: "reply", id: clientId, error: { code: 4001, message: error.message } });
      }
    });
  });
  api.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.walletOrigin) {
      reset("The configured wallet changed. Reconnect to the new wallet.");
      for (const peer of peers) peer.port.disconnect();
      peers.clear(); wallet = null;
    }
  });
  api.action.onClicked.addListener(() => api.runtime.openOptionsPage());
  // Website pings wake the worker. Expired requests lose permission to begin a proposal.
  const expire = () => { for (const [id, request] of requests) if (Date.now() - request.at > 15 * 60_000) {
    if (request.dispatched) send(wallet, { type: "cancel", id });
    fail(id, "The request timed out. Check wallet Activity before making another payment.");
  } };
  return { expire };
}
if (globalThis.chrome?.runtime?.onConnect) {
  const broker = installBroker(chrome);
  setInterval(broker.expire, 20_000);
}
