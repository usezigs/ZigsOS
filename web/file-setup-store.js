// A two-seat ceremony has one writer per path. The creating phone owns group metadata.
// A cumulative log permits skipped deliveries and catches divergent histories on resume.
import { signMsg, verifyMsg } from "./chat.js";
import { setupPath } from "./tor-setup-policy.js";
import { docFields } from "./signed.js";
import { fitsPublished } from "./util.js";

const prefix = "zf-file-setup-v1:";
const maxLog = 900_000, maxEntries = 512;
export const maxPacket = 2_000_000;
const fail = text => { throw new Error(text); };
const validId = id => typeof id === "string" && /^[a-f0-9]{20}$/.test(id);
const validKey = key => typeof key === "string" && /^[0-9a-f]{64}$/.test(key);
const read = gid => JSON.parse(localStorage.getItem(prefix + gid));
const save = (gid, state) => localStorage.setItem(prefix + gid, JSON.stringify(state));
const lock = (gid, fn) => {
  if (!validId(gid) || !navigator.locks) throw new Error("File setup requires secure browser storage.");
  return navigator.locks.request(prefix + gid, fn);
};
export const knownFileWallet = gid => validId(gid) && localStorage.getItem(prefix + gid) !== null;
export const peerSigningKey = gid => read(gid)?.peerKey || "";
export function fileRecoveryPaused(gid) {
  if (!knownFileWallet(gid)) return false;
  try { return read(gid)?.recoveryPaused === true; }
  catch { return true; }
}
// These public document paths are a navigation hint. The wallet still verifies the signed records.
export function readyFileWallet(gid) {
  if (!validId(gid)) return false;
  const stored = read(gid);
  if (!stored?.peerKey || stored.recoveryPaused) return false;
  const docs = snapshot(stored);
  return [1, 2].every(seat => ["verify", "done", "soldone"].every(name =>
    docs.has("groups/" + gid + "/" + name + "/" + seat)));
}
function completedSetup(gid, docs, solana) {
  const required = solana ? ["confirm", "verify", "done", "soldone"] : ["confirm", "verify", "done"];
  if (!docs.has("groups/" + gid + "/meta/wallet")) return false;
  return [1,2].every(seat => required.every(name =>
    docs.has("groups/" + gid + "/" + name + "/" + seat)));
}
export function solePairedWallet() {
  const ids = Object.keys(localStorage).filter(key => key.startsWith(prefix))
    .map(key => key.slice(prefix.length)).filter(id => readyFileWallet(id));
  return ids.length === 1 ? ids[0] : "";
}
export const creatorPin = gid => read(gid)?.expectedCreator || "";
export function enroll(gid, role, expectedCreator = "") {
  return lock(gid, () => {
    const stored = read(gid);
    if (stored && stored.role !== role) fail("This browser already holds the other device.");
    if (role === 2 && (!validKey(expectedCreator) ||
      (stored && expectedCreator !== stored.expectedCreator))) fail("The invitation differs from this wallet.");
    if (!stored) save(gid, { role, expectedCreator, own: [], peer: [], peerKey: "", leases: {}, ack: 0 });
  });
}

function owner(gid, path) {
  if (!setupPath(gid, path)) return 0;
  if (path === "groups/" + gid) return 1;
  const [, , collection, id] = path.split("/");
  if (collection === "meta" || collection === "solstart") return 1;
  if (/^[12]$/.test(id)) return Number(id);
  if (id === "1-2" || id === "2-1") return Number(id[0]);
  return 0;
}

function validEntry(gid, role, row) {
  if (!Array.isArray(row) || row.length !== 2 || owner(gid, row[0]) !== role) return false;
  const data = row[1];
  return data && Object.getPrototypeOf(data) === Object.prototype &&
    Object.entries(data).every(([k,v]) => /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k)
      && !["constructor","prototype"].includes(k) && typeof v === "string");
}
function snapshot(state) {
  return new Map([...state.own, ...state.peer]);
}
export function groupRequest(gid, command) {
  return lock(gid, () => {
    const state = read(gid);
    if (!state) fail("Open the private file-setup invitation first.");
    const map = snapshot(state);
    if (!command) return { docs: [...map].map(([path,data]) => ({ path, data })) };
    if (state.recoveryPaused) return { ok: false, code: "permission_denied" };
    const { op, path } = command;
    if (owner(gid, path) !== state.role) return { ok: false, code: "permission_denied" };
    if (op === "acquire") {
      const previous = state.leases[path], now = Date.now();
      const acquired = !previous || previous.until <= now || previous.holder === command.holder;
      if (acquired) {
        state.leases[path] = { holder: command.holder, until: now + Math.min(60000, command.ttlMs) };
        save(gid, state);
      }
      return { ok: true, result: { acquired } };
    }
    if (!["set","update"].includes(op) || (op === "update" && !map.has(path))) return { ok: false };
    const data = op === "update" ? { ...map.get(path), ...command.data } : command.data;
    const entry = [path, data];
    if (!validEntry(gid, state.role, entry)) return { ok: false, code: "invalid_argument" };
    state.own.push(entry);
    if (state.own.length > maxEntries || JSON.stringify(state.own).length > maxLog) {
      return { ok: false, code: "resource_exhausted" };
    }
    save(gid, state);
    return { ok: true, doc: { path, data } };
  });
}
const context = (gid, role) => "zigs/file-setup/v1/mainnet/2-of-2/" + gid + "/" + role;
export function progress(gid) {
  const s = read(gid);
  return s && { role: s.role, local: s.own.length, received: s.peer.length, acknowledged: s.ack };
}
export async function exportPacket(gid, { Z, key, secret, active }) {
  const s = read(gid), seat = s && secret(s.role);
  if (s?.recoveryPaused || !key || !seat?.signSk || !validKey(seat.signPk)) {
    fail("Open the original enrolled device to send its setup file.");
  }
  const domain = context(gid, s.role);
  const payload = JSON.stringify([seat.signPk, s.own, s.peer.length]);
  const signature = await signMsg(seat.signSk, domain + "\n" + payload);
  if (!active()) fail("Reopen the unlocked wallet to send its file.");
  return Z.secretSeal(key, domain, JSON.stringify([payload, signature]));
}
function validateRules(rows, gid, Z, key) {
  const path = "groups/" + gid;
  const roots = rows.filter(([p]) => p === path);
  const expected = { network: "mainnet", n: 2, t: 2, version: 3 };
  return roots.length > 0 && roots.every(([,doc]) => Object.entries(expected).every(([field,value]) =>
    JSON.parse(Z.secretOpen(key, path + "\n" + field, doc[field])) === value));
}
const statement = (pk, rows, ack) => JSON.stringify([pk, rows, ack]);
const field = (Z, key, path, doc, name) => JSON.parse(Z.secretOpen(key, path + "\n" + name, doc[name]));

async function authenticate(gid, role, [payload, signature], { Z, key }) {
  if (typeof payload !== "string" || payload.length > maxPacket ||
    typeof signature !== "string" || signature.length > 128) throw new Error();
  const [pk, rows, ack] = JSON.parse(payload);
  if (!validKey(pk) || !Array.isArray(rows) || !rows.length || rows.length > maxEntries ||
    JSON.stringify(rows).length > maxLog || !rows.every(r => validEntry(gid, role, r)) ||
    !Number.isSafeInteger(ack) || ack < 0 || !await verifyMsg(pk, signature, context(gid, role) + "\n" + payload)) {
    throw new Error();
  }
  if (role === 1 && !validateRules(rows, gid, Z, key)) throw new Error();
  const path = "groups/" + gid + "/seats/" + role;
  const seats = rows.filter(([p]) => p === path);
  if (!seats.length || !seats.every(([, doc]) => field(Z, key, path, doc, "signPk") === pk)) throw new Error();
  return { rows, pk, ack, signature, canonical: payload === statement(pk, rows, ack) };
}

export async function importPacket(gid, packet, { Z, key, active }) {
  if (!key || typeof packet !== "string" || packet.length > maxPacket) fail("Invalid setup file.");
  return lock(gid, async () => {
    const s = read(gid);
    if (!s || s.recoveryPaused) fail("Open the original enrolled device before importing a setup file.");
    const role = 3 - s.role, domain = context(gid, role);
    let proof;
    try {
      proof = await authenticate(gid, role, JSON.parse(Z.secretOpen(key, domain, packet)), { Z, key });
      if (proof.ack > s.own.length) throw new Error();
    } catch { fail("This file could not be authenticated for the other device in this wallet."); }
    const { rows, pk, ack, signature, canonical } = proof;
    if ((s.expectedCreator && s.expectedCreator !== pk) || (s.peerKey && s.peerKey !== pk)) fail("This file came from a different device. Check the private invitation.");
    const common = Math.min(rows.length, s.peer.length);
    if (JSON.stringify(rows.slice(0,common)) !== JSON.stringify(s.peer.slice(0,common))) {
      fail("The setup histories disagree. Compare the devices before continuing.");
    }
    const added = rows.length - common;
    if (added) { s.peer = rows; delete s.peerProof; }
    if (canonical && rows.length === s.peer.length) s.peerProof = { ack, signature };
    s.peerKey = pk;
    s.ack = Math.max(s.ack, ack);
    if (!active()) fail("Reopen the unlocked wallet to import its file.");
    save(gid,s);
    return added;
  });
}

/** Copies authenticated formation history only. Lease and operational journals stay local. */
export async function exportFilePairing(gid, role, { key, secret, active, solana }) {
  return lock(gid, async () => {
    const s = read(gid);
    if (s?.role !== role || !s.peerProof || !completedSetup(gid, snapshot(s), solana)) return;
    const seat = secret(role);
    if (!key || !seat?.signSk || !validKey(seat.signPk)) return;
    const local = statement(seat.signPk, s.own, s.peer.length);
    const signature = await signMsg(seat.signSk, context(gid, role) + "\n" + local);
    if (!active()) fail("Reopen the unlocked wallet to save its recovery file.");
    return {
      local: [local, signature],
      peer: [statement(s.peerKey, s.peer, s.peerProof.ack), s.peerProof.signature],
    };
  });
}

/** Recheck both signatures against the file's seat and the original wallet facts before saving. */
export async function checkFilePairing(pairing, zcash, solana, Z) {
  const { group: gid, seat: role, key, secret } = zcash;
  try {
    if (!validId(gid) || !key || ![1, 2].includes(role) || zcash.threshold !== 2 || zcash.of !== 2 ||
      zcash.wallet?.network !== "mainnet" || (solana && solana.cluster !== "mainnet-private")) throw new Error();
    const [own, peer] = await Promise.all([
      authenticate(gid, role, pairing.local, { Z, key }),
      authenticate(gid, 3 - role, pairing.peer, { Z, key }),
    ]);
    if (own.pk !== secret.signPk || own.pk === peer.pk || own.ack !== peer.rows.length ||
      peer.ack > own.rows.length || !peer.canonical) throw new Error();
    const s = { role, expectedCreator: role === 2 ? peer.pk : "", own: own.rows, peer: peer.rows,
      peerKey: peer.pk, peerProof: { ack: peer.ack, signature: peer.signature },
      leases: {}, ack: peer.ack, recoveryPaused: true };
    const docs = snapshot(s), base = "groups/" + gid + "/";
    if (!completedSetup(gid, docs, !!solana)) throw new Error();
    async function openRecord(rel, writer, pk) {
      const path = base + rel, doc = docs.get(path);
      const opened = Object.fromEntries(Object.keys(doc).map(name => [name, field(Z, key, path, doc, name)]));
      const fields = docFields(opened);
      if (opened.by !== writer || !await verifyMsg(pk, opened.sig,
        Z.docPayload(gid, rel, writer, JSON.stringify(fields)))) throw new Error();
      return fields;
    }
    const creator = role === 1 ? own.pk : peer.pk;
    const other = 3 - role;
    const [wallet, ownDone, peerDone, confirmation, peerConfirmation, ownCheck, peerCheck] = await Promise.all([
      openRecord("meta/wallet", 1, creator), openRecord("done/" + role, role, own.pk),
      openRecord("done/" + other, other, peer.pk), openRecord("confirm/" + role, role, own.pk),
      openRecord("confirm/" + other, other, peer.pk), openRecord("verify/" + role, role, own.pk),
      openRecord("verify/" + other, other, peer.pk),
    ]);
    const boxes = Object.fromEntries([1, 2].map(seat => {
      const path = base + "seats/" + seat;
      return [seat, field(Z, key, path, docs.get(path), "boxPk")];
    }));
    if (!wallet.address || wallet.address !== zcash.wallet.address || wallet.network !== "mainnet" ||
      ownCheck.ok !== true || peerCheck.ok !== true || confirmation.number !== peerConfirmation.number ||
      confirmation.number !== Z.safetyNumber(gid, 2, 2, "mainnet", JSON.stringify(boxes)) ||
      !fitsPublished(role, secret, ownDone) || !fitsPublished(role, secret, peerDone) ||
      secret.keyPackage.min_signers !== 2) throw new Error();
    Z.walletVerifyV2(JSON.stringify(wallet), ownDone.publicKeyPackage, secret.vaultSk);
    return s;
  } catch {
    fail("The signed pairing history could not be verified for this wallet and device. Use a checked recovery file.");
  }
}

export async function restoreFilePairing(gid, checked, { active, holdsSeat, stage }) {
  return lock(gid, async () => {
    const current = read(gid);
    const agrees = (a, b) => JSON.stringify(a.slice(0, b.length)) === JSON.stringify(b);
    const previousFits = current && agrees(current.own, checked.own) && agrees(current.peer, checked.peer);
    const extendsPaused = current?.recoveryPaused &&
      agrees(checked.own, current.own) && agrees(checked.peer, current.peer);
    if (current && (current.role !== checked.role || current.expectedCreator !== checked.expectedCreator ||
      current.peerKey !== checked.peerKey || (!previousFits && !extendsPaused))) {
      fail("This browser has different pairing history for this wallet. Open its recovery file in a separate browser profile.");
    }
    if (!active()) fail("Reopen the unlocked wallet to restore its file.");
    if (current && !current.recoveryPaused && !holdsSeat) {
      fail("This browser already has an enrolled session for this wallet. Restore into a separate browser profile.");
    }
    // An interrupted save may leave the verified journal. A retry can use it, but it stays paused.
    if (!current || !previousFits && extendsPaused) save(gid, checked);
    return stage();
  });
}
