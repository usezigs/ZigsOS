import { ui } from "./app-state.js";
import { requireSetupProtection } from "./app-keystore.js";
import { render } from "./app-loop.js";
import { businessProfileStorage, ensureBusinessProfile, loadKnownBusinesses, planState } from "./app-plan-state.js";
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
  if (!encrypted || backup.version !== 1) throw new Error("Choose an encrypted Business access file.");
  requireSetupProtection();
  const { target, options } = await businessProfileStorage();
  planState.profile = await restoreBusinessProfile(target, backup.profile, options);
  planState.profileChecked = false; await loadKnownBusinesses();
}
