// A two-seat ceremony has one writer per path. The creating phone owns group metadata.
// A cumulative log permits skipped deliveries and catches divergent histories on resume.
import { signMsg, verifyMsg } from "./chat.js";
import { setupPath } from "./tor-setup-policy.js";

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
// These public document paths are a navigation hint. The wallet still verifies the signed records.
export function readyFileWallet(gid) {
  if (!validId(gid)) return false;
  const stored = read(gid);
  if (!stored?.peerKey) return false;
  const docs = snapshot(stored);
  return [1,2].every(seat => ["verify","done","soldone"].every(name =>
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
  if (!key || !seat?.signSk || !validKey(seat.signPk)) fail("Join this device before sending its setup file.");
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
export async function importPacket(gid, packet, { Z, key, active }) {
  if (!key || typeof packet !== "string" || packet.length > maxPacket) fail("Invalid setup file.");
  return lock(gid, async () => {
    const s = read(gid);
    if (!s) fail("Open the private invitation before importing a file.");
    const role = 3 - s.role, domain = context(gid, role);
    let rows, pk, ack;
    try {
      const [payload, signature] = JSON.parse(Z.secretOpen(key, domain, packet));
      [pk, rows, ack] = JSON.parse(payload);
      if (!validKey(pk) || !Array.isArray(rows) || !rows.length || rows.length > maxEntries ||
        JSON.stringify(rows).length > maxLog || !rows.every(r => validEntry(gid, role, r)) ||
        !Number.isSafeInteger(ack) || ack < 0 || ack > s.own.length ||
        !await verifyMsg(pk, signature, domain + "\n" + payload)) throw new Error();
      if (role === 1 && !validateRules(rows, gid, Z, key)) throw new Error();
      const path = "groups/" + gid + "/seats/" + role;
      const seats = rows.filter(([p]) => p === path);
      if (!seats.length || !seats.every(([, d]) =>
        JSON.parse(Z.secretOpen(key, path + "\nsignPk", d.signPk)) === pk)) throw new Error();
    } catch { fail("This file could not be authenticated for the other device in this wallet."); }
    if ((s.expectedCreator && s.expectedCreator !== pk) || (s.peerKey && s.peerKey !== pk)) fail("This file came from a different device. Check the private invitation.");
    const common = Math.min(rows.length, s.peer.length);
    if (JSON.stringify(rows.slice(0,common)) !== JSON.stringify(s.peer.slice(0,common))) {
      fail("The setup histories disagree. Compare the devices before continuing.");
    }
    const added = rows.length - common;
    if (added) s.peer = rows;
    s.peerKey = pk;
    s.ack = Math.max(s.ack, ack);
    if (!active()) fail("Reopen the unlocked wallet to import its file.");
    save(gid,s);
    return added;
  });
}
