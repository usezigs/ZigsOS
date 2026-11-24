// Submission markers are encrypted with the wallet's existing key and stored
// separately from seat records. Cooperating tabs serialize each approval.
import { Z } from "./app-engine.js";
import { exclusive } from "./app-kit.js";
import { gkeys, lockedElsewhere, lockedVault } from "./app-keystore.js";

const keyOf = ({ gid, cluster }) => ["zf-sol-execute-v1", gid, cluster].join(":");
function walletKey({ gid }) {
  if (lockedVault || lockedElsewhere() || !gkeys[gid]) {
    throw new Error("Unlock this wallet to check or submit an approved payment.");
  }
  return gkeys[gid];
}

function entriesFor(scope) {
  const wallet = walletKey(scope), key = keyOf(scope);
  const box = localStorage.getItem(key);
  if (box === null) return {};
  const entries = JSON.parse(Z.secretOpen(wallet, key, box));
  if (entries === null || typeof entries !== "object" || Array.isArray(entries)) {
    throw new Error("The saved payment submissions could not be read.");
  }
  return entries;
}

function saveEntries(scope, entries) {
  const wallet = walletKey(scope), key = keyOf(scope);
  localStorage.setItem(key, Z.secretSeal(wallet, key, JSON.stringify(entries)));
}

export const solExecutionStore = {
  run(scope, step) {
    if (!globalThis.navigator?.locks?.request) {
      throw new Error("This browser cannot safely coordinate payment submissions across tabs.");
    }
    return exclusive(keyOf(scope), step);
  },
  load(scope) {
    const entries = entriesFor(scope);
    return Object.hasOwn(entries, scope.digest) ? entries[scope.digest] : null;
  },
  save(scope, submission) {
    saveEntries(scope, { ...entriesFor(scope), [scope.digest]: submission });
  },
  clear(scope) {
    const entries = entriesFor(scope);
    delete entries[scope.digest];
    if (Object.keys(entries).length) saveEntries(scope, entries);
    else localStorage.removeItem(keyOf(scope));
  },
};
