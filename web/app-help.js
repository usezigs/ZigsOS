// The Help part of Settings: answers that work offline, and diagnostics that the person copies.
// Nothing here asks for the network or sends anything.
import { seatBackedUp } from "./util.js";
import { state } from "./app-state.js";
import { Z } from "./app-engine.js";
import { sec } from "./app-keystore.js";
import { localSeats, seatIds } from "./app-seats.js";
import { curChain, netName, readsMemos } from "./app-chain.js";
import { toApprove } from "./app-groups.js";
import { groupVersion, verifiedCount } from "./app-dkg.js";
import {
  plainNotAdded, plainSetup, plainShown, plainSol, sol, solFile, solNotAdded, solOn, solPartError,
  solPending, solSetup, solUnsaved,
} from "./app-sol.js";
import { copyBtn, el } from "./app-dom.js";
import { HELP, diagnosticsText } from "./help-model.js";
import { securityExplanation } from "./app-tutorial.js";
import { settingsDisclosure, settingsGroup, settingsRow } from "./app-settings-ui.js";
import { openZigsLesson } from "./app-how-zigs-works.js";

const DIAGNOSTICS_NOTE = "Review before sharing. Support can see your browser settings, network, sync status, "
  + "device counts and pending approvals. The report excludes keys, invites, addresses, names, amounts and messages.";

const syncWord = (c) => !c ? "not started" : c.error ? "failed" : c.syncing ? "syncing"
  : c.bal ? "synced to block " + c.bal.height : "waiting";

function browserFacts() {
  return [["Time (UTC)", new Date().toISOString()], ["Browser", navigator.userAgent],
    ["Online", navigator.onLine !== false], ["WebAssembly engine", Z ? "ready" : "not ready"],
    ["Web Locks", !!navigator.locks?.request]];
}

// Zigs counts nothing of the Solana part until it has read it: a count then would say 0. Recovery
// tells a read that is still going from one that failed, and so do these lines.
const unknownSeat = () => localSeats().some((i) => solFile(i)?.unknown);
const solUnread = () => (plainShown() ? !plainSol || unknownSeat()
  : solOn() && (!sol || unknownSeat()));
const solUnreadWord = () => (solPartError() ? "could not read" : "not read yet");
const solCount = (count) => (solUnread() ? solUnreadWord() : count());
// The state of the Solana part. A wallet that cannot get one is "unavailable"; a part that is not
// read yet has no state.
const SOL_PART = { "not started": "not added", running: "setting up", ready: "ready",
  stopped: "stopped", differs: "keys differ", unavailable: "unavailable" };
function solStatus() {
  if (plainShown()) return plainNotAdded() ? "not started" : plainSetup()?.status;
  if (!solOn()) return "unavailable";
  return solNotAdded() ? "not started" : solSetup()?.status;
}
// The Solana counts show for a part that exists, and for one that is not read yet.
const solFacts = (facts) => (["not started", "unavailable"].includes(solStatus()) ? [] : facts);

function unsavedZcash() {
  return localSeats().filter(i => {
    const seat = sec(state.gid, i);
    return seat?.keyPackage && !seatBackedUp(seat);
  });
}
function deviceFacts() {
  const here = localSeats();
  return [["Approval rule", state.g.t + " of " + state.g.n + " devices"],
    ["Devices joined", seatIds().filter((i) => state.seats[i]).length],
    ["Devices in this browser", here.length],
    ["Devices that checked the address", verifiedCount()],
    ["Zcash backup files not saved", unsavedZcash().length],
    ...solFacts([["Solana backup files not saved", solCount(() => solUnsaved().length)]])];
}

function stateFacts() {
  return [["Network", netName(state.g)], ["Wallet version", groupVersion()],
    ["Zcash sync", syncWord(curChain())],
    ["Solana part", SOL_PART[solStatus()] ?? solUnreadWord()],
    ["Zcash payments to approve", toApprove(state.gid).length],
    ...solFacts([["Solana payments to approve", solCount(solPending)]]),
    ["Memo reading", readsMemos(state.gid) ? "on" : "off"]];
}

/** The diagnostics text of the open wallet and this browser. */
export const diagnostics = () =>
  diagnosticsText([...browserFacts(), ...stateFacts(), ...deviceFacts()]);

function faqAnswer(question, answer) {
  const disclosure = settingsDisclosure(question, null,
    ...answer.split("\n").map(paragraph => el("p", { class: "small" }, paragraph)));
  disclosure.setAttribute("data-faq-answer", "");
  return disclosure;
}

// Device-specific shortcuts stay outside the shareable diagnostics text.
function backupLinks(review) {
  if (!review) return null;
  const zec = unsavedZcash();
  const solana = solUnread() ? [] : solUnsaved();
  const devices = [...new Set([...zec, ...solana])];
  const gid = state.gid;
  return el("div", { class: "security-chain-progress" },
    el("p", { class: "small muted" }, "This browser may hold shares for only some joined "
      + "devices. If fewer devices checked the address than joined, review each device "
      + "before sharing the address."),
    el("button", { class: "btn sm", type: "button", "data-key": "help-address-checks",
      onclick: () => { if (gid === state.gid) review(); } }, "Review address checks"),
    devices.map(id => {
      const chain = zec.includes(id) ? solana.includes(id) ? "Zcash and Solana" : "Zcash" : "Solana";
      return el("button", { class: "btn sm", type: "button", "data-key": "help-backup-" + id,
        onclick: () => { if (gid === state.gid) review(id); } },
      "Review Device " + id + " · " + chain + " backup");
    }));
}

export function helpView(setupRow = null, reviewBackup = null) {
  return settingsGroup("About", setupRow,
    settingsRow("Zcash payment privacy", "Compare what others can see with a shielded or transparent recipient.",
      el("button", { class: "btn sm", type: "button", "aria-haspopup": "dialog", "data-key": "help-zcash-lesson",
        onclick: () => openZigsLesson("privacy") }, "Try the privacy example")),
    settingsDisclosure("Guides & frequently asked questions", "Payments, backups, privacy and troubleshooting. Available offline.",
      securityExplanation("help"),
      el("div", { class: "preferences-faq" }, HELP.map(([question, answer]) => faqAnswer(question, answer)))),
    settingsDisclosure("Diagnostics", "Inspect and copy a fixed set of app facts. Nothing is uploaded.",
      state.g ? [
        el("p", { class: "small muted" }, DIAGNOSTICS_NOTE),
        el("div", { class: "log", tabindex: "0", role: "region", "aria-label": "Diagnostics text",
          "data-key": "diagnostics" }, diagnostics()),
        el("div", {}, copyBtn(diagnostics, "Copy diagnostics")), backupLinks(reviewBackup)]
        : el("p", { class: "small muted" }, "Open a wallet to view its diagnostics.")));
}
