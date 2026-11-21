import { ui } from "./app-state.js";
import { exclusive } from "./app-kit.js";
import { passkeyProtected, vault } from "./app-keystore.js";
import { render } from "./app-loop.js";
import { ensureBusinessProfile, loadKnownBusinesses, planState } from "./app-plan-state.js";
import { BUSINESS_ACCESS_BACKUP_KIND, restoreBusinessProfile } from "./business-store.js";
import { sealAndSave } from "./app-backups.js";
export function openBusinessAccessBackup() {
  ui.backup = { personal: true, made: false, busy: false, words: {
    title: "Back up Business access", pass: "Keep this passphrase separately from the file. The encrypted file restores this browser's Business identity.",
    file: "Anyone with this file and passphrase can act with your Business duties. It contains no wallet signing share. Back up wallet shares separately.",
    save: async (pass) => {
      const profile = await ensureBusinessProfile(false);
      return sealAndSave(pass, JSON.stringify({ kind: BUSINESS_ACCESS_BACKUP_KIND, version: 1, profile }), "business-access.zigsbackup");
    },
  } }; render();
}
export async function restoreBusinessAccess(backup, encrypted) {
  if (!encrypted || backup.version !== 1 || !passkeyProtected()) throw new Error("Protect and unlock this browser first, then restore the encrypted Business access file.");
  planState.profile = await restoreBusinessProfile(vault, backup.profile,
    { isCurrent: passkeyProtected, lock: (fn) => exclusive("business-profile", fn) });
  planState.profileChecked = false; await loadKnownBusinesses();
}
