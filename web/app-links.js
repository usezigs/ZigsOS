// Invite links and hash routing.
import { LINK_CHAT_ID, linkRefusal } from "./util.js";
import { pageKey, parseHash, pastedInvite, validRoom } from "./chat.js";
import { showBanner, state, ui } from "./app-state.js";
import { chats, gkeys, lockedVault, putKey, sec } from "./app-keystore.js";
import { openGroup, roomKeys } from "./app-groups.js";
import { joinLinks } from "./app-messages.js";
import { render } from "./app-loop.js";
import { followBusinessRoute } from "./app-plan-navigation.js";
import { routePaymentRequest } from "./app-shared-wallet-tools.js";
import { routeBusinessInvite } from "./app-business-invite.js";
import { hardwarePreview, hardwareSetupPreviewAvailable } from "./app-hardware-preview.js";

const MISSING_SECRET = "This link is missing the wallet secret. Ask for the full invite link. "
  + "Have the sender copy the entire link, including everything after #, and send it privately. "
  + "Never share the link or its secret with support.";
export const setHash = (h) => { try { history.replaceState(null, "", h); } catch {} };
export async function prepareFileInvite() {
  if (lockedVault || !globalThis.zigsFileSetup || !location.hash.includes(".")) return;
  const { id } = parseHash(location.hash);
  try {
    if (!location.hash.includes("!file1.")) throw new Error("Open a complete two-phone setup invitation.");
    await globalThis.zigsFileSetup.acceptInvite({ gid: id, key: gkeys[id],
      creator: sec(id, 1)?.signPk, inUse: !!gkeys[id] || isChatId(id) });
    if (!globalThis.zigsFileSetup.has(id)) throw new Error("Open a complete two-phone setup invitation.");
  } catch (err) {
    setHash("#");
    showBanner("bad", err.message);
  }
}
export function adoptInviteKey() {
  if (lockedVault) return;
  if (location.hash.startsWith("#request/") || location.hash.startsWith("#business")
    || location.hash.startsWith("#hardware/")) return;
  const { chat, id, key } = parseHash(location.hash);
  if (chat) adoptChatLink(id, key); else adoptWalletLink(id, key);
}

// Keeps the wallet secret of an invite link, or returns why the link is ignored.
function takeWalletKey(gid, key) {
  const refusal = linkRefusal(gkeys[gid], key, isChatId(gid));
  if (!refusal && validRoom({ id: gid, key })) putKey(gid, key);
  return refusal;
}

function adoptWalletLink(gid, key) {
  if (!key || (globalThis.zigsFileSetup && !globalThis.zigsFileSetup.has(gid))) return;
  const refusal = takeWalletKey(gid, key);
  if (refusal) showBanner("bad", refusal);
  // The id of a chat opens no wallet: clear it, or the missing-secret banner hides the reason.
  setHash(refusal === LINK_CHAT_ID ? "#" : "#" + gid);
}

// The form of the wallet list: a pasted invite link opens its wallet as a link in the address bar
// does. It returns the reason when the text opens nothing. The secret goes nowhere else: not to
// the address bar, a log or a banner.
export function joinWalletLink(text) {
  if (globalThis.zigsFileSetup) {
    const pins = [...String(text).matchAll(/!file1\.([a-f0-9]{64})(?![a-f0-9])/g)];
    if (pins.length !== 1) return "Paste one complete two-phone setup invitation.";
    const link = pastedInvite(String(text).replace(pins[0][0], ""), pageKey(new URL(location.href)));
    if (link.error) return link.error;
    if (!String(text).includes("#" + link.id + "." + link.key + pins[0][0])) {
      return "Paste the complete two-phone setup invitation.";
    }
    setHash("#" + link.id + "." + link.key + pins[0][0]);
    location.reload();
    return null;
  }
  const link = pastedInvite(text, pageKey(new URL(location.href)));
  const refusal = link.error ?? takeWalletKey(link.id, link.key);
  if (refusal) return refusal;
  ui.tab = "overview";
  openGroup(link.id);
  return null;
}

// A chat and a wallet never share an id: a wallet key must not be stored under a chat id.
export const isChatId = (id) => !!chats.list[id] || !!roomKeys[id];
export const badChatLink = (cid, key) => !validRoom({ id: cid, key }) || !!gkeys[cid] || !!roomKeys[cid];
// The secret leaves the fragment at once. A new chat waits in joinLinks until the person clicks
// "Join chat": a page that only loads the link, such as a link scanner, must not take the place.
function adoptChatLink(cid, key) {
  if (!key) return;
  const known = chats.list[cid], bad = badChatLink(cid, key);
  if (bad) showBanner("bad", BAD_CONTACT_LINK);
  else if (known && known.key !== key) {
    showBanner("bad", "This contact link has a different secret for a chat you already have, so "
      + "it was ignored.");
  }
  else if (!known) joinLinks.set(cid, key);
  setHash(bad ? "#" : "#c." + cid);
}
export function inviteLink(gid) {
  const base = location.origin + location.pathname + "#" + gid + "." + gkeys[gid];
  if (!globalThis.zigsFileSetup) return base;
  const creator = sec(gid, 1)?.signPk || globalThis.zigsFileSetup.creatorPin(gid);
  return creator ? base + "!file1." + creator : "";
}
export const BAD_CONTACT_LINK = "This contact link is not valid. Ask for a new one.";
const MISSING_CHAT_SECRET = "This link is missing the chat secret. Ask your contact for the full "
  + "contact link.";

export function openChat(cid) {
  if (cid) openGroup(null);
  state.cid = cid; state.contact = null; ui.leave = false;
  setHash(cid ? "#c." + cid : "#");
  render();
}

function routeHardwarePreview() {
  const fragment = location.hash;
  if (!fragment.startsWith("#hardware/")) return false;
  setHash("#");
  if (hardwarePreview && hardwareSetupPreviewAvailable()) {
    openGroup(null);
    hardwarePreview.startHardwareSetupPreview(fragment);
  } else showBanner("bad", "The hardware wallet preview is unavailable in this browser. "
    + "Start in the local hardware test preview on a desktop browser that supports WebHID. "
    + "Use the new private invitation on your phone.");
  return true;
}

export function followHash() {
  if (routeHardwarePreview()) return;
  if (routeBusinessInvite()) return;
  if (routePaymentRequest()) return;
  if (location.hash.startsWith("#business/")) { void followBusinessRoute(); return; }
  const { chat: isChat, id } = parseHash(location.hash);
  if (isChat) { followChat(id); return; }
  const gid = id || null;
  if (gid === state.gid && !state.cid) return;
  if (gid && !gkeys[gid]) { showBanner("bad", MISSING_SECRET); return; }
  ui.tab = "overview";
  openGroup(gid);
}

// `cid` comes from parseHash: "" or 20 hex characters, so it cannot name a property of Object.
function followChat(cid) {
  if (state.cid === cid) return;
  if (joinLinks.has(cid)) openGroup(null);   // the lobby shows the join card
  else if (chats.list[cid]) openChat(cid);
  else showBanner("bad", MISSING_CHAT_SECRET);
}
export const chatLink = (cid) => location.origin + location.pathname + "#c." + cid + "."
  + chats.list[cid].key;
// A chat app browser or a private window can delete the browser data, with the key share in it.
export const BROWSER_NOTE = "Open the link in Safari or Chrome. Do not open it in a chat app "
  + "browser or a private window: they can delete your key.";
export const chatMessage = (link) => "I started a private chat with you on Zigs. Open this link: "
  + link + ". " + BROWSER_NOTE + " This link is a secret. Do not post it in a public place. "
  + "About Zigs: https://zigs.app";
// What the card of an invite link tells its sender about `who`: the note of the invite message,
// in the voice of the sender.
export const senderNote = (who) => "Tell " + who + " to open the link in Safari or Chrome. The "
  + "browser of a chat app or a private window can delete the key.";

// Back, forward and pasted invite links change only the fragment; follow them.
window.addEventListener("hashchange", () => {
  adoptInviteKey();
  if (!lockedVault) followHash();
});
