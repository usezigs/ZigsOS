import { TorGroupSocket } from "./tor-group-socket.js";
import { filePanel } from "./file-setup-panel.js";
import { creatorPin, fileRecoveryPaused, peerSigningKey, enroll, groupRequest, knownFileWallet } from "./file-setup-store.js";
import { installWalletFetch } from "./tor-wallet-rpc.js";

export async function startFileSetup() {
  if (!isSecureContext || !navigator.locks) throw new Error("File setup needs a secure browser with Web Locks.");
  const link = /^#([a-f0-9]{20})\.([A-Za-z0-9_-]{43})!file1\.([a-f0-9]{64})$/;
  async function acceptInvite({ gid, key, creator, inUse }) {
    const invitation = link.exec(location.hash);
    if (!invitation) return;
    const [, incoming, secret, pin] = invitation;
    if (incoming !== gid || (inUse && !knownFileWallet(gid)) ||
      (key && key !== secret) || (creator && creator !== pin)) {
      throw new Error("This invitation conflicts with a wallet already on this phone.");
    }
    if (!creator) await enroll(gid, 2, pin);
    history.replaceState(null, "", "#" + gid + "." + secret);
  }
  window.addEventListener("hashchange", event => {
    if (!link.test(location.hash)) return;
    event.stopImmediatePropagation();
    location.reload();
  }, true);
  const url = new URL(location.href);
  const gid = url.hash.slice(1);
  if (fileRecoveryPaused(gid)) {
    url.searchParams.delete("session");
    history.replaceState(null, "", url);
  }
  const mode = url.searchParams.get("session");
  const live = mode === "tor";
  let setupConnection;
  let operations;
  if (live) {
    if (!knownFileWallet(gid) || !peerSigningKey(gid)) throw new Error("Open the paired wallet first.");
    operations = await import("./private-wallet-store.js");
    const {connectPrivateWallet} = await import("./private-wallet-session.js");
    window.zigsPrivateSession = await connectPrivateWallet(gid);
  } else if (mode === "setup") {
    const {connectPrivateWallet} = await import("./private-wallet-session.js");
    setupConnection = await connectPrivateWallet("");
  } else {
    installWalletFetch(() => { throw new Error("File setup has no network wallet connection."); },"mainnet");
  }
  window.zigsFileSetup = Object.freeze({ setupConnection, enroll, acceptInvite, creatorPin, has: knownFileWallet, panel: filePanel });
  window.zigsTorWallet = Object.freeze({
    network: "mainnet",
    ...(live ? {claimBroadcast: (wallet,key,id) => {
      if (wallet !== gid || !window.zigsPrivateSession.online()) throw new Error("Reconnect this wallet first.");
      return operations.claimSubmission(wallet,key,id);
    }} : {}),
    openGroup(gid) {
      return new TorGroupSocket(gid, async ({ command }) => {
        let result;
        if (live && command && (operations.operationalOwner(gid,command.path) ||
          operations.solanaBarrier(gid,command))) {
          result = await operations.operationRequest(gid,command);
        } else {
          result = await groupRequest(gid,command);
          if (live && !command) result.docs.push(...await operations.operationDocs(gid));
        }
        return { body: new TextEncoder().encode(JSON.stringify(result)) };
      });
    },
  });
}
