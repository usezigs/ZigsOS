// Public ZEC send from the wallet's ZIP-48 group P2SH address (wasm/src/p2sh.rs).
// Separate coordination collection groups/<gid>/p2sh_send/: proposal {v, pczt}, <seat> {v, digest,
// key, signatures}, sent {v, txid}, each signed by its seat. Every displayed recipient, amount,
// change, and fee comes strictly from this device's local Z.p2shSendCheck, never from the relay.
import { act, el } from "./app-dom.js";
import { engineOffThread, Z } from "./app-engine.js";
import { curChain, curNet, netName } from "./app-chain.js";
import { seatCheck } from "./app-dkg.js";
import { canWriteAs, checkIn, NO_SEAT_KEY, signedDoc, writer } from "./app-filter.js";
import { counted, fmtZec, isStr, J, S, said, short, track } from "./app-kit.js";
import { sec } from "./app-keystore.js";
import { render } from "./app-loop.js";
import { broadcastAnywhere, broadcastVerifiedFinal, freshTip } from "./app-payments.js";
import { localSeats } from "./app-seats.js";
import { log, showBanner, state } from "./app-state.js";
import { docFields } from "./signed.js";
import { toZat } from "./payees.js";

let watched = null, docs = {}, store = null, checks = new Map(), sending = false;
let form = { gid: null, to: "", amt: "", memo: "", error: "", busy: false };

const KEY = /^0[23][0-9a-f]{64}$/;
const CHANGED = "The proposed public ZEC payment changed or expired. Check it again.";

/** Watches public ZEC send documents of `gid` in `db`. Returns the stop function. */
export function watchP2shSend(gid, db) {
  watched = gid; docs = {}; store = db; checks = new Map();
  if (form.gid !== gid) form = { gid, to: "", amt: "", memo: "", error: "", busy: false };
  if (!gid) return () => {};
  let live = true, stop = () => {};
  const received = (snap) => {
    if (!live || watched !== gid) return;
    docs = Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
    render();
  };
  const failed = (e) => log("public ZEC send documents: " + said(e));
  try { stop = db.collection("groups/" + gid + "/p2sh_send").onSnapshot(received, failed); }
  catch (e) { failed(e); }
  return () => { live = false; stop(); };
}

function signed(gid, name, need) {
  const d = docs[name];
  if (!d || d.v !== 1) return null;
  try {
    return checkIn(gid)("p2sh_send/" + name, d.by, d.sig, docFields(d), need) === "yes" ? d : null;
  } catch { return null; }
}

const groupOf = (gid, seat, keys) =>
  S({ t: state.g.t, keys, key_package: S(sec(gid, seat).keyPackage) });

function checkOf(gid, pczt, keys) {
  const fvk = state.wallet?.orchard_fvk;
  if (!isStr(pczt) || !isStr(fvk)) return { error: "The proposed payment cannot be read." };
  let ck = checks.get(pczt);
  if (!ck) {
    try {
      ck = J(Z.p2shSendCheck(pczt, groupOf(gid, localSeats()[0], keys), fvk, netName(state.g)));
    } catch (e) { ck = { error: said(e) }; }
    checks.set(pczt, ck);
  }
  return ck;
}

function approvals(gid, digest) {
  return Array.from({ length: state.g.n }, (_, i) => i + 1).filter((i) => {
    const d = signed(gid, String(i), i);
    return d?.digest === digest && isStr(d.key) && KEY.test(d.key) && Array.isArray(d.signatures);
  });
}

/** The open public ZEC send of `gid`: {pczt, ck, approved, count, sent, expired}, or null. */
export function openP2shSend(keys) {
  const gid = state.gid;
  if (!gid || !keys?.length) return null;
  const p = signed(gid, "proposal", docs.proposal?.by);
  if (!p) return null;
  const ck = checkOf(gid, p.pczt, keys);
  if (ck.error) return { ck };
  const tip = curChain()?.bal?.tip, approved = approvals(gid, ck.digest);
  const count = new Set(approved.map((i) => docs[i].key)).size;
  return {
    pczt: p.pczt, ck, approved, count,
    sent: count >= state.g.t && signed(gid, "sent", docs.sent?.by)?.txid === ck.txid,
    expired: Number.isInteger(tip) && tip >= ck.expiry_height,
  };
}

const isOpen = (m) => !!m && !m.ck.error && !m.expired && !m.sent;

function checkedSeat(seat) {
  if (seat == null || !canWriteAs(seat)) throw new Error(NO_SEAT_KEY);
  if (seatCheck(seat) !== true) {
    throw new Error("Device " + seat + " has not checked this wallet against its key share yet.");
  }
}

async function writeDoc(db, gid, name, seat, fields) {
  const doc = await signedDoc(gid, "p2sh_send/" + name, seat, { v: 1, ...fields });
  await db.doc("groups/" + gid + "/p2sh_send/" + name).set(doc);
}

/** Proposes a public ZEC send from the wallet's group P2SH address. */
export async function proposeP2shSend(keys, reread, { to, amountZat, memo = "" }) {
  const gid = state.gid, c = curChain(), seat = writer(), db = store;
  if (!c?.bal) throw new Error("Wait for the first sync of this wallet, then send public ZEC.");
  checkedSeat(seat);
  const group = groupOf(gid, seat, keys), b = await reread();
  if (!(b?.utxos?.length > 0)) throw new Error(b?.error ?? "No public ZEC available to send.");
  const out = J(await track(c.cw, c.cw.createP2shSend(S(b.utxos), group, to, amountZat, memo)));
  await writeDoc(db, gid, "proposal", seat, { pczt: out.pczt });
  return out;
}

/** Seat `seat` verifies `digest` locally and signs every P2SH input. */
export async function approveP2shSend(seat, keys, digest) {
  const gid = state.gid, m = openP2shSend(keys), db = store, net = netName(state.g);
  const fvk = state.wallet?.orchard_fvk;
  if (!isOpen(m) || m.ck.digest !== digest || !isStr(fvk)) throw new Error(CHANGED);
  checkedSeat(seat);
  const tip = await freshTip();
  const out = J(Z.p2shSendSign(m.pczt, groupOf(gid, seat, keys), fvk, net, tip));
  await writeDoc(db, gid, String(seat), seat, {
    digest: out.digest, key: out.key, signatures: out.signatures,
  });
}

/** Finalizes with `t` verified seat signatures, broadcasts, and records `sent`. */
export async function sendP2shSend(keys, digest) {
  const gid = state.gid, t = state.g.t, m = openP2shSend(keys), seat = writer(), db = store;
  if (!isOpen(m) || m.ck.digest !== digest) throw new Error(CHANGED);
  if (m.count < t) throw new Error("The payment needs " + counted(t, "approval") + " first.");
  checkedSeat(seat);
  const where = { net: curNet(), ufvk: state.wallet.ufvk, birthday: state.wallet.birthday };
  const sets = m.approved.map((i) => ({ key: docs[i].key, signatures: docs[i].signatures }));
  sending = true;
  render();
  try {
    const out = await engineOffThread("p2shSendFinish", m.pczt, S(sets), t);
    if (globalThis.zigsTorWallet) {
      if (out.txid !== m.ck.txid) throw new Error("Finished payment differs from approved one.");
      await broadcastVerifiedFinal(out.tx_hex, m.ck.txid, where, gid);
    } else await broadcastAnywhere(out.tx_hex, where);
    await writeDoc(db, gid, "sent", seat, { txid: out.txid });
  } finally {
    sending = false;
    render();
  }
  showBanner("ok", "Public ZEC payment submitted. Wait for block confirmation.");
}

const button = (text, fn, cls = "btn") => el("button", {
  class: cls, type: "button", onclick: act(fn),
}, text);

function statusText(m) {
  const { amount, to, change, fee, inputs } = m.ck;
  const base = "Send " + fmtZec(amount) + " from public ZEC to " + short(to) + " (" + inputs
    + (inputs === 1 ? " coin" : " coins") + ", fee " + fmtZec(fee)
    + (change > 0 ? ", " + fmtZec(change) + " change back to public ZEC" : "") + ").";
  if (m.sent) return base + " Sent (" + short(m.ck.txid) + ").";
  return base + " " + m.count + " of " + state.g.t + " devices approved.";
}

function statusLine(m) {
  if (m.ck.error) return "Proposed public ZEC payment failed verification: " + m.ck.error;
  return m.expired && !m.sent ? "The proposed public ZEC payment expired. Propose it again."
    : statusText(m);
}

function statusButtons(m, keys) {
  const digest = m.ck.digest;
  const mine = localSeats().filter((i) => !m.approved.includes(i) && canWriteAs(i));
  const out = mine.map((i) => button("Approve as device " + i, () => approveP2shSend(i, keys, digest)));
  if (sending) out.push(el("p", { class: "small" }, "Finishing and sending payment…"));
  else if (m.count >= state.g.t) {
    out.push(button("Send payment", () => sendP2shSend(keys, digest), "btn primary"));
  }
  return out;
}

/** Status card for the active/sent/expired public ZEC send proposal, or null. */
export function p2shSendStatusPart(keys) {
  const m = openP2shSend(keys);
  if (!m) return null;
  const buttons = isOpen(m) ? statusButtons(m, keys) : [];
  return el("div", { class: "card", "data-p2sh-send": "status", style: "display:grid;gap:8px" },
    el("strong", {}, "Public ZEC payment"),
    el("p", { class: "small", "data-p2sh-send": "state" }, statusLine(m)),
    !m.ck.error ? el("code", {
      class: "mono break", "data-p2sh-send": "recipient",
      style: "overflow-wrap:anywhere;word-break:break-all",
    }, m.ck.to) : null,
    buttons.length ? el("div", { class: "dialog-actions" }, ...buttons) : null);
}

/** Pending public ZEC send card for Approvals when an open proposal awaits action, else null. */
export function pendingP2shSendCard(keys) {
  const m = openP2shSend(keys);
  return isOpen(m) ? p2shSendStatusPart(keys) : null;
}

async function submitPublicZec(keys, reread) {
  const to = form.to.trim(), amountZat = toZat(form.amt.trim()), memo = form.memo.trim();
  if (!to) { form.error = "Enter a recipient ZEC address."; render(); return; }
  if (!(amountZat > 0)) { form.error = "Enter an amount greater than 0 ZEC."; render(); return; }
  form.error = ""; form.busy = true; render();
  try {
    await proposeP2shSend(keys, reread, { to, amountZat, memo });
    form.to = ""; form.amt = ""; form.memo = "";
    showBanner("ok", "Public ZEC payment proposed. Collect approvals to send.");
  } catch (e) {
    form.error = said(e);
  } finally {
    form.busy = false; render();
  }
}

/** Inline composer for sending directly from the wallet's public ZEC balance. */
export function publicZecComposer(keys, balance, reread) {
  if (form.gid !== state.gid) form = { gid: state.gid, to: "", amt: "", memo: "", error: "", busy: false };
  const m = openP2shSend(keys), blocked = isOpen(m);
  const avail = balance?.zat != null ? fmtZec(balance.zat) : "Unavailable";
  return el("div", { class: "send-entry-card", "data-p2sh-send": "composer" },
    el("p", { class: "small muted" }, "Sending from public ZEC is visible on chain. Any leftover "
      + "change returns to this wallet’s public ZEC address. Available: ",
      el("span", { "data-balance": balance?.zat != null ? "" : null }, avail), "."),
    p2shSendStatusPart(keys),
    form.error ? el("p", { class: "callout bad", role: "alert" }, form.error) : null,
    blocked ? el("p", { class: "small muted" },
      "Finish or wait for the active public ZEC payment above before proposing another.")
      : el("form", {
        style: "display:grid;gap:12px",
        onsubmit: (ev) => { ev.preventDefault(); void submitPublicZec(keys, reread); },
      },
      el("label", { class: "field" }, el("span", {}, "Recipient address (public or private ZEC)"),
        el("input", {
          class: "input mono", type: "text", name: "p2sh-to", required: true, autocomplete: "off",
          placeholder: "t1… / t3… or u1…", value: form.to,
          oninput: (ev) => { form.to = ev.target.value; },
        })),
      el("label", { class: "field" }, el("span", {}, "Amount (ZEC)"),
        el("input", {
          class: "input mono", type: "text", name: "p2sh-amt", required: true, inputmode: "decimal",
          placeholder: "0.00", value: form.amt,
          oninput: (ev) => { form.amt = ev.target.value; },
        })),
      el("label", { class: "field" }, el("span", {}, "Memo (shielded recipients only, optional)"),
        el("input", {
          class: "input", type: "text", name: "p2sh-memo", autocomplete: "off", value: form.memo,
          placeholder: "Leave blank for a public address",
          oninput: (ev) => { form.memo = ev.target.value; },
        })),
      el("div", { class: "dialog-actions" },
        el("button", {
          class: "btn primary", type: "submit", disabled: form.busy || !(balance?.zat > 0),
        }, form.busy ? "Building payment…" : "Request approvals"),
        !(balance?.zat > 0) ? el("button", {
          class: "btn ghost", type: "button", disabled: form.busy,
          onclick: () => { void reread(); },
        }, "Refresh balance") : null)));
}
