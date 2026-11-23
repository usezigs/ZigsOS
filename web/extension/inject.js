import { decodeSiteBase58 } from "../site-codec.js";
import { SITE_CHAIN, SITE_FEATURES } from "../connected-sites-model.js";
import icon from "../logo.png";

const pending = new Map(), listeners = new Set();
let accounts = [];
function update(rows) {
  if (rows.length === accounts.length && rows.every((row, index) => row.address === accounts[index].address)) return;
  accounts = rows.map(row => Object.freeze({ address: row.address, publicKey: decodeSiteBase58(row.address),
    chains: Object.freeze([SITE_CHAIN]), features: SITE_FEATURES }));
  for (const listener of listeners) { try { listener({ accounts: accounts.slice() }); } catch { /* app callback */ } }
}
function call(method, params) {
  if (pending.size) return Promise.reject(new Error("Finish the current Zigs request first."));
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("Zigs did not answer. Check Activity before retrying a payment.")); }, 15 * 60_000);
    pending.set(id, { resolve, reject, timer });
    window.postMessage({ target: "zigs-content-v1", type: "call", id, method, params }, location.origin);
  });
}
window.addEventListener("message", event => {
  if (event.source !== window || event.origin !== location.origin || event.data?.target !== "zigs-provider-v1") return;
  const message = event.data;
  if (message.type === "accounts") return update(message.accounts ?? []);
  if (message.type === "disconnected") {
    update([]);
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error("The Zigs connector closed.")); }
    pending.clear(); return;
  }
  if (message.type !== "reply") return;
  const entry = pending.get(message.id);
  if (!entry) return;
  pending.delete(message.id); clearTimeout(entry.timer);
  if (message.error) entry.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
  else entry.resolve(message.result);
});
function accountInput(account, chain) {
  if (!accounts.includes(account) || chain !== SITE_CHAIN) throw new Error("Choose the connected Solana Mainnet account.");
  return { account: account.address, chain };
}
export const wallet = Object.freeze({
  version: "1.0.0", name: "Zigs", chains: Object.freeze([SITE_CHAIN]),
  icon,
  get accounts() { return accounts.slice(); },
  features: Object.freeze({
    "standard:connect": { version: "1.0.0", connect: async (input = {}) => {
      const result = await call("connect", { silent: input.silent === true }); update(result.accounts); return { accounts: accounts.slice() };
    } },
    "standard:disconnect": { version: "1.0.0", disconnect: async () => { try { await call("disconnect", {}); } finally { update([]); } } },
    "standard:events": { version: "1.0.0", on: (name, listener) => {
      if (name !== "change") return () => {};
      listeners.add(listener); return () => listeners.delete(listener);
    } },
    "zigs:prepareTransfer": { version: "1.0.0", prepareTransfer: async ({ account, chain, asset, recipient, amount }) => {
      const result = await call("prepareTransfer", { ...accountInput(account, chain), asset, recipient, amount });
      return { transaction: Uint8Array.from(atob(result.transaction), c => c.charCodeAt(0)), expiresAt: result.expiresAt };
    } },
    "solana:signAndSendTransaction": { version: "1.0.0", supportedTransactionVersions: Object.freeze([1]),
      signAndSendTransaction: async (...inputs) => {
        if (inputs.length !== 1) throw new Error("Review one Zigs transfer at a time.");
        const { account, chain, transaction, options } = inputs[0];
        if (!(transaction instanceof Uint8Array) || transaction.length > 4096 || transaction[0] !== 0x81)
          throw new Error("Use zigs:prepareTransfer to prepare a supported v1 transfer first.");
        if (options && (options.skipPreflight || options.commitment && options.commitment !== "confirmed"
          || options.preflightCommitment && options.preflightCommitment !== "confirmed"
          || Object.keys(options).some(k => !["commitment", "skipPreflight", "preflightCommitment"].includes(k))))
          throw new Error("Zigs requires its checked preflight and submission policy.");
        const result = await call("signAndSendTransaction", { ...accountInput(account, chain), transaction: btoa(String.fromCharCode(...transaction)) });
        return [{ signature: decodeSiteBase58(result.signature) }];
      } },
  }),
});
const register = api => { try { api.register(wallet); } catch { /* app discovery */ } };
window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
window.addEventListener("wallet-standard:app-ready", event => register(event.detail));
