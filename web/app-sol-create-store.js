// Keep one interrupted creation in the same wallet encryption boundary as other local drafts.
import { Z } from "./app-engine.js";
import { exclusive } from "./app-kit.js";
import { gkeys, lockedElsewhere, lockedVault } from "./app-keystore.js";

const keyOf = ({ gid, cluster }) => "zf-sol-create:" + gid + ":" + cluster;
function walletKey({ gid }) {
  if (lockedVault || lockedElsewhere() || !gkeys[gid]) {
    throw new Error("Unlock the wallet before saving or checking a proposal.");
  }
  return gkeys[gid];
}

export const solCreateStore = {
  run(scope, step) {
    if (!globalThis.navigator?.locks?.request) {
      throw new Error("This browser cannot safely coordinate proposal recovery across tabs.");
    }
    return exclusive(keyOf(scope), step);
  },
  load(scope) {
    const wallet = walletKey(scope), key = keyOf(scope);
    const box = localStorage.getItem(key);
    return box === null ? null : JSON.parse(Z.secretOpen(wallet, key, box));
  },
  reserve(scope, record) {
    const wallet = walletKey(scope), key = keyOf(scope);
    if (localStorage.getItem(key) !== null) {
      throw new Error("Check the interrupted proposal before creating another.");
    }
    localStorage.setItem(key, Z.secretSeal(wallet, key, JSON.stringify(record)));
  },
  save(scope, record) {
    const wallet = walletKey(scope), key = keyOf(scope);
    localStorage.setItem(key, Z.secretSeal(wallet, key, JSON.stringify(record)));
  },
  clear(scope) {
    walletKey(scope);
    localStorage.removeItem(keyOf(scope));
  },
};
