import { copyBtn, el, qrBox } from "./app-dom.js";
import { Z } from "./app-engine.js";
import { db } from "./app-groups.js";
import { requirePasskeyProtection } from "./app-keystore.js";
import { focusAfter, render } from "./app-loop.js";
import { resetCreate, ui } from "./app-state.js";
import { icon } from "./app-icons.js";
import { makeHardwareDkgBoxKey } from "./hardware/dkg-box.js";
import { makeHardwareIdentity } from "./hardware/dkg-records.js";
import { beginHardwareDesktopEnrollment, joinHardwarePhoneEnrollment } from "./hardware/enrollment.js";
import {
  beginLedgerTestPairing, beginLedgerTestRoster, ledgerTestPairingEvidence, readLedgerAppInfo,
} from "./hardware/ledger-app.js";
import { connectLedgerHid, ledgerHidAvailable } from "./hardware/ledger-hid.js";

const testId = "42".repeat(10);
let active;

export function hardwareSetupPreviewAvailable() {
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  return local && new URL(location.href).searchParams.get("hardware") === "1"
    && !globalThis.zigsFileSetup && !globalThis.zigsPrivateSession;
}

export function startHardwareSetupPreview(fragment = null) {
  closeHardwareSetupPreview();
  resetCreate();
  ui.create = true;
  ui.intentEntry = "hardware";
  active = { role: fragment ? "phone" : "desktop", fragment, stage: "start" };
  render();
}

export function closeHardwareSetupPreview() {
  if (!active) return;
  const setup = active;
  active = undefined;
  setup.fragment = null;
  setup.invite = null;
  setup.flow?.close();
  setup.transport?.close().catch(() => {});
}

export function isHardwareSetupPreviewOpen() {
  return ui.intentEntry === "hardware" && !!active;
}

const errors = new Map([
  ["device-not-selected", "Choose your Ledger Flex to continue."],
  ["device-unavailable", "Close any app using this Ledger and reconnect it."],
  ["permission-denied", "Allow Zigs to connect to the Ledger and try again."],
  ["device-locked", "Unlock the Ledger and try again."],
  ["wrong-app", "Open Zigs Test on the Ledger before connecting."],
  ["unsupported-app-version", "This preview requires the dual-chain Zigs Test app 0.9.0."],
  ["device-rejected", "The Ledger declined this step. Close setup and start again."],
]);

function checkActive(setup) {
  if (active !== setup) throw new Error("Hardware setup closed.");
}

function updateStage(setup, stage) {
  checkActive(setup);
  setup.stage = stage;
  focusAfter("hardware-step-title", true);
}

function run(setup, action) {
  return async () => {
    if (active !== setup || setup.busy) return;
    setup.busy = true;
    setup.error = "";
    try {
      const job = action(setup);
      render();
      await job;
    } catch (error) {
      if (active !== setup) return;
      setup.error = errors.get(error?.code) || "This step could not be verified. Close setup and try again.";
    } finally {
      if (active === setup) {
        setup.busy = false;
        render();
      }
    }
  };
}

async function setupCredentials() {
  requirePasskeyProtection();
  const [identity, zcash, solana] = await Promise.all([
    makeHardwareIdentity(), makeHardwareDkgBoxKey(), makeHardwareDkgBoxKey(),
  ]);
  return { identity, boxes: { zcash, solana }, db, engine: Z };
}

async function start(setup) {
  const credentials = await setupCredentials();
  checkActive(setup);
  const flow = setup.role === "desktop"
    ? await beginHardwareDesktopEnrollment({ walletId: testId, ...credentials })
    : await joinHardwarePhoneEnrollment({ fragment: setup.fragment, ...credentials });
  if (active !== setup) {
    flow.close();
    return;
  }
  setup.flow = flow;
  setup.fragment = null;
  if (setup.role === "desktop") setup.invite = location.origin + location.pathname
    + location.search + flow.fragment;
  updateStage(setup, setup.role === "desktop" ? "invite" : "waiting-roster");
}

async function checkPhone(setup) {
  const challenge = await setup.flow.readPhone();
  if (!challenge) return;
  setup.challenge = challenge;
  setup.invite = null;
  updateStage(setup, "connect");
}

async function connectLedger(setup) {
  const transport = await connectLedgerHid();
  if (active !== setup) { await transport.close(); return; }
  setup.transport = transport;
  try {
    const info = await readLedgerAppInfo(transport);
    checkActive(setup);
    if (info.appVersion !== "0.9.0" || info.protocolMinor !== 8 || info.capabilities !== 0) {
      throw Object.assign(new Error("Unsupported Ledger test app."), {
        code: "unsupported-app-version",
      });
    }
    setup.pair = await beginLedgerTestPairing(transport, testId, 3,
      { challenge: setup.challenge });
    updateStage(setup, "pair");
  } catch (error) {
    await transport.close();
    if (active === setup) setup.transport = undefined;
    throw error;
  }
}

async function reviewPair(setup) {
  const confirmed = await setup.pair.confirm();
  checkActive(setup);
  const proposed = await setup.flow.propose(confirmed, ledgerTestPairingEvidence(confirmed));
  checkActive(setup);
  setup.roster = await beginLedgerTestRoster(setup.transport, proposed.roster, confirmed);
  setup.code = proposed.code;
  updateStage(setup, "roster");
}

async function readRoster(setup) {
  const verified = await setup.flow.readRoster();
  if (!verified) return;
  setup.code = verified.code;
  updateStage(setup, "roster");
}

async function confirmRoster(setup) {
  if (setup.role === "desktop") setup.ledgerConsent = await setup.roster.review();
  checkActive(setup);
  await setup.flow.confirm(setup.code);
  updateStage(setup, "waiting-consent");
}

async function finishRoster(setup) {
  if (setup.role === "phone") {
    if (!await setup.flow.finish()) return;
  } else {
    const signatures = await setup.flow.collectConsents(setup.ledgerConsent);
    if (!signatures) return;
    checkActive(setup);
    setup.ledgerEnrollment ??= await setup.roster.verify(signatures);
    await setup.flow.finish(setup.ledgerEnrollment.rosterHash);
  }
  checkActive(setup);
  setup.flow.close();
  await setup.transport?.close();
  updateStage(setup, "verified");
}

const stages = {
  start: ["Set up a hardware wallet", "Start setup", start],
  invite: ["Invite your phone", "Check for phone", checkPhone],
  connect: ["Connect your Ledger", "Connect Ledger", connectLedger],
  pair: ["Match the pairing code", "Show code on Ledger", reviewPair],
  "waiting-roster": ["Waiting for your desktop", "Check for roster", readRoster],
  roster: ["Match the roster code", "Confirm signing devices", confirmRoster],
  "waiting-consent": ["Confirm all three devices", "Check confirmations", finishRoster],
  verified: ["Signing roster verified", null, null],
};

function deviceList(role) {
  const desktop = role === "desktop";
  const roles = [["laptop", desktop ? "This desktop" : "Desktop"],
    ["phone", desktop ? "Your phone" : "This phone"], ["key", "Ledger Flex"]];
  return el("div", { class: "hardware-seat-list", "aria-label": "Signing devices" },
    ...roles.map(([symbol, name]) => el("div", {}, icon(symbol), el("span", {}, name))));
}

function inviteControls(invite) {
  return el("div", { class: "hardware-invite" },
    copyBtn(invite, "Copy phone invite", "btn"),
    el("details", { class: "qr-toggle", "data-key": "hardware-invite-qr" },
      el("summary", {}, "Show QR code and link"), qrBox(invite, "Phone setup invitation", 232),
      el("input", { "aria-label": "Phone setup link", readonly: true, value: invite })));
}

function codeToCompare(value, label) {
  return el("output", { class: "hardware-compare-code", "aria-label": label }, value);
}

function stageContent(setup) {
  switch (setup.stage) {
    case "start":
      return [el("p", { class: "muted" },
        "Any two devices will approve payments. This test verifies the signing roster."),
      deviceList(setup.role), el("p", { class: "small muted" }, "Zcash Testnet and Solana Devnet")];
    case "invite":
      return [el("p", { class: "muted" }, "Open this private invitation on the second software device."),
        inviteControls(setup.invite)];
    case "connect":
      return el("p", { class: "muted" }, ledgerHidAvailable()
        ? "Unlock the Flex, connect it by USB, and open Zigs Test."
        : "Connect from a desktop browser that supports WebHID, such as Chrome.");
    case "pair":
      return [el("p", { class: "muted" }, "Compare this code with the Ledger screen before confirming."),
        codeToCompare(setup.pair.code, "Ledger pairing code")];
    case "waiting-roster":
      return el("p", { class: "muted" }, "Your phone joined. Pair the Ledger on your desktop next.");
    case "roster":
      return [el("p", { class: "muted" }, "Confirm only if all three screens show this code."),
        codeToCompare(setup.code, "Signing roster code"), deviceList(setup.role)];
    case "waiting-consent":
      return el("p", { class: "muted" }, setup.role === "desktop"
        ? "Confirm the same roster on your phone to continue."
        : "Your phone has confirmed. Wait for the desktop and Ledger.");
    case "verified":
      return el("p", { class: "muted" },
        "The desktop, phone, and Ledger agreed on the signing roster. Payment signing is unavailable in this preview.");
    default:
      return null;
  }
}

export function hardwareSetupPreviewBody(protection, protectedBrowser) {
  const setup = active;
  if (!setup) return null;
  const [title, label, action] = stages[setup.stage];
  const canAct = protectedBrowser && (setup.stage !== "connect" || ledgerHidAvailable());
  return el("div", { class: "hardware-setup-body", "data-hardware-stage": setup.stage,
    "aria-busy": setup.busy ? "true" : null },
  el("h3", { tabindex: "-1", "data-key": "hardware-step-title", "data-first-focus": "" }, title),
  stageContent(setup), setup.stage === "start" ? protection : null,
  setup.error ? el("p", { class: "callout bad", role: "alert" }, setup.error) : null,
  label ? el("div", { class: "row-actions" }, el("button", { class: "btn primary", type: "button",
    "data-key": "hardware-continue", disabled: !canAct || setup.busy, onclick: run(setup, action) },
  setup.busy ? "Working…" : label)) : null);
}
