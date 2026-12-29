import { decodeSiteBase58, decodeSiteBase64, isSiteAddress } from "./site-codec.js";
import { siteRequest } from "./connected-sites-model.js";

const PROTOCOL = "zigs-android-site-v1";
const LIFE_MS = 15 * 60_000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const envelope = (type, ticket, challenge) => ({ protocol: PROTOCOL, type, ticket, challenge });

function ticket() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const encoded = btoa(String.fromCharCode(...bytes));
  return encoded.replaceAll("+", "-").replaceAll("/", "_").replace(/=$/, "");
}

function wire(raw) {
  if (typeof raw !== "string" || raw.length > 6200) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function matches(message, type, id, challenge) {
  return message?.protocol === PROTOCOL && message.type === type && message.ticket === id
    && typeof message.challenge === "string" && TOKEN.test(message.challenge)
    && (challenge === undefined || message.challenge === challenge);
}

function sameOriginPage(bridge) {
  if (!globalThis.isSecureContext || window !== window.top || location.protocol !== "https:")
    throw new Error("Open this connection on the website’s HTTPS page.");
  const url = new URL(bridge, location.origin);
  if (url.origin !== location.origin || url.username || url.password || url.search || url.hash
    || url.href.length > 1200 || url.hostname.endsWith("."))
    throw new Error("Use a connection page on this same website.");
  return url;
}

/** Start from the website's Connect button. The outcome belongs to this document. */
export function openAndroidSiteConnection(bridge, launchWallet = url => location.assign(url)) {
  const request = { method: "connect", params: { silent: false } };
  return openAndroidSiteRequest(bridge, request, launchWallet);
}

/** Revoke this website's permission for the public account returned by Connect. */
export function disconnectAndroidSiteConnection(
  bridge, account, launchWallet = url => location.assign(url),
) {
  if (!isSiteAddress(account))
    return Promise.reject(new Error("Choose the connected wallet account."));
  const request = { method: "disconnect", params: { account } };
  return openAndroidSiteRequest(bridge, request, launchWallet);
}

export async function prepareAndroidSiteTransfer(bridge, input, launchWallet = url => location.assign(url)) {
  return openAndroidSiteRequest(bridge, siteRequest("prepareTransfer", input), launchWallet);
}

export async function signAndSendAndroidSiteTransaction(
  bridge, { account, chain, transaction }, launchWallet = url => location.assign(url),
) {
  if (!(transaction instanceof Uint8Array) || !isUnsignedTransfer(transaction))
    throw new Error("Prepare a Zigs transfer before requesting approvals.");
  const encoded = btoa(String.fromCharCode(...transaction));
  const request = siteRequest("signAndSendTransaction", { account, chain, transaction: encoded });
  return openAndroidSiteRequest(bridge, request, launchWallet);
}

function isUnsignedTransfer(bytes) {
  return bytes?.length >= 131 && bytes.length <= 4096 && bytes[0] === 0x81 && bytes[1] === 2
    && bytes.subarray(-128).every(value => value === 0);
}

function openAndroidSiteRequest(bridge, request, launchWallet) {
  const url = sameOriginPage(bridge);
  const id = ticket();
  const link = "zigs://site/connect?" + new URLSearchParams({ ticket: id, url: url.href });
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel(PROTOCOL + ":" + id);
    let active;
    const close = () => {
      clearTimeout(timer);
      removeEventListener("pagehide", cancel);
      channel.close();
    };
    const cancel = () => {
      if (active) channel.postMessage(envelope("cancel", id, active));
      close();
      reject(new Error("The website connection ended."));
    };
    const timer = setTimeout(cancel, LIFE_MS);
    addEventListener("pagehide", cancel, { once: true });
    channel.onmessage = ({ data }) => {
      if (!active && matches(data, "ready", id)) {
        active = data.challenge;
        channel.postMessage({ ...envelope("request", id, active), ...request });
        return;
      }
      if (active && matches(data, "closed", id, active)) {
        close();
        reject(new Error("The browser connection tab closed."));
        return;
      }
      if (!active || !matches(data, "response", id, active)) return;
      close();
      const result = resultFor(request.method, data);
      if (result !== null) resolve(result);
      else reject(new Error(responseError(data)));
    };
    try { launchWallet(link); } catch (error) { close(); reject(error); }
  });
}

function responseError(data) {
  const message = data.error?.message;
  return typeof message === "string" && message.length > 0 && message.length <= 240
    ? message : "The wallet declined or could not verify the website request.";
}

function resultFor(method, response) {
  if (response.error || !response.result || typeof response.result !== "object"
    || Array.isArray(response.result)) return null;
  const result = response.result;
  if (method === "disconnect") return Object.keys(result).length === 0 ? {} : null;
  if (method === "prepareTransfer") {
    const transaction = decodeSiteBase64(result.transaction);
    if (isUnsignedTransfer(transaction) && Number.isSafeInteger(result.expiresAt)
      && result.expiresAt > 0) return { transaction, expiresAt: result.expiresAt };
    return null;
  }
  if (method === "signAndSendTransaction") {
    const signature = decodeSiteBase58(result.signature);
    return signature?.length === 64 ? [{ signature }] : null;
  }
  const accounts = result.accounts;
  if (Array.isArray(accounts) && accounts.length === 1 && isSiteAddress(accounts[0]?.address))
    return { accounts: [{ address: accounts[0].address }] };
  return null;
}

function connectionParameters(data) {
  if (data.method === "connect" && data.params?.silent === false) return { silent: false };
  if (data.method === "disconnect" && isSiteAddress(data.params?.account))
    return { account: data.params.account };
  if (!["prepareTransfer", "signAndSendTransaction"].includes(data.method)) return null;
  try { return siteRequest(data.method, data.params).params; } catch { return null; }
}

/** Install once on the same-origin page that the Android Custom Tab opens. */
export function acceptAndroidSiteConnection(walletOrigin) {
  sameOriginPage(location.pathname);
  const source = new URL(walletOrigin);
  if (source.protocol !== "https:" || source.origin !== walletOrigin)
    throw new Error("Use the configured HTTPS wallet origin.");
  const fragment = /^#zigs-site=([A-Za-z0-9_-]{43})$/.exec(location.hash);
  if (location.search || !fragment) throw new Error("Open this page from the wallet connection.");
  const id = fragment[1];
  history.replaceState(null, "", location.pathname);
  const channel = new BroadcastChannel(PROTOCOL + ":" + id);
  let port, active, delivered = false;
  const timer = setTimeout(close, LIFE_MS);
  addEventListener("pagehide", close, { once: true });
  addEventListener("message", adoptWalletPort);
  channel.onmessage = forwardRequest;

  function close() {
    clearTimeout(timer);
    removeEventListener("pagehide", close);
    removeEventListener("message", adoptWalletPort);
    if (active) {
      port?.postMessage(JSON.stringify(envelope("cancel", id, active)));
      channel.postMessage(envelope("closed", id, active));
      active = undefined;
    }
    port?.close();
    channel.close();
  }

  function adoptWalletPort(event) {
    if (port || !event.isTrusted || event.origin !== walletOrigin || event.ports.length !== 1)
      return;
    port = event.ports[0];
    port.onmessage = ({ data }) => fromWallet(wire(data));
    fromWallet(wire(event.data));
  }

  function fromWallet(data) {
    if (!active && matches(data, "hello", id)) {
      active = data.challenge;
      channel.postMessage(envelope("ready", id, active));
      return;
    }
    if (!delivered || !active || !matches(data, "response", id, active)) return;
    channel.postMessage(data);
    active = undefined;
    close();
  }

  function forwardRequest({ data }) {
    if (!active || !port) return;
    if (matches(data, "cancel", id, active)) { close(); return; }
    if (delivered || !matches(data, "request", id, active)) return;
    const params = connectionParameters(data);
    if (!params) return;
    delivered = true;
    port.postMessage(JSON.stringify({ ...envelope("request", id, active),
      method: data.method, params }));
  }
  return close;
}
