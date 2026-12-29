// Mainnet setup uses only the existing shared-wallet formation documents.
export function setupPath(gid, path) {
  const base = "groups/" + gid;
  if (path === base) return true;
  if (typeof path !== "string" || !path.startsWith(base + "/")) return false;
  const rel = path.slice(base.length + 1);
  return rel === "meta/wallet" || rel === "solstart/1"
    || /^(?:seats|confirm|verify|done|abort|setupstatus|dkg1|soldkg1|soldone|solabort|solfee)\/[1-7]$/.test(rel)
    || /^(?:dkg2|soldkg2)\/[1-7]-[1-7]$/.test(rel);
}

export const mainnetSetup = () => !globalThis.zigsPrivateSession && globalThis.zigsTorWallet?.network === "mainnet";
