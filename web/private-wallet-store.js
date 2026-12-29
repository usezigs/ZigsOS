// Signed incremental exchange between the two already-paired seats. Each document has one
// writer. Store the encrypted document, journal entry and cursor in the same IndexedDB commit.
import { signMsg, verifyMsg } from "./chat.js";
import { progress, peerSigningKey } from "./file-setup-store.js";

const fail = text => { throw new Error(text); };
const check = id => typeof id === "string" && /^[a-f0-9]{20}$/.test(id);
const domain = (gid, role) => "zigs/wallet-exchange/v1/mainnet/" + gid + "/" + role;
const maxBytes = 6_000_000;
export const maxWalletPacket = 24_000_000;
const noHash = "";
const localLock = (gid,fn) => {
  if (!check(gid)) fail("Invalid wallet");
  return navigator.locks.request("zigs-private-wallet:" + gid,fn);
};
const value = req => new Promise((resolve,reject) => {
  req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
});
let opening;
function db() {
  if (!opening) {
    const request = indexedDB.open("zigs-private-wallet-v1",1);
    request.onupgradeneeded = () => {
      for (const name of ["docs","entries","meta","leases","claims"]) request.result.createObjectStore(name);
    };
    opening = value(request).catch(e => { opening = null; throw e; });
  }
  return opening;
}
async function write(stores, fn) {
  const tx = (await db()).transaction(stores,"readwrite");
  const done = new Promise((ok,bad) => {
    tx.oncomplete = ok; tx.onabort = tx.onerror = () => bad(tx.error || new Error("Save failed"));
  });
  fn(tx); await done;
}
const get = async (store, key) => value((await db()).transaction(store).objectStore(store).get(key));
const cursor = async (gid,role) => await get("meta",[gid,role]) || {seq:0,hash:noHash,ack:0};
const range = gid => IDBKeyRange.bound([gid],[gid,[]]);
export function operationalOwner(gid,path) {
  if (!check(gid) || typeof path !== "string" || !path.startsWith("groups/" + gid + "/")) return 0;
  const rel = path.slice(gid.length + 8);
  const seat = /^(?:p2sh|sweep|solprove)\/([12])$/.exec(rel) ||
    /^(?:sessions\/[a-f0-9]{20}|solsessions\/[a-f0-9]{32})\/(?:commits|shares)\/([12])$/.exec(rel);
  if (seat) return Number(seat[1]);
  return /^(?:(?:sessions\/[a-f0-9]{20}|solsessions\/[a-f0-9]{32})|sweep\/(?:proposal|sent))$/.test(rel) ? 1 : 0;
}
const docValid = doc => doc && Object.getPrototypeOf(doc) === Object.prototype &&
  Object.entries(doc).length > 0 && Object.entries(doc).every(([k,v]) =>
    /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(k) && !["constructor","prototype"].includes(k) && typeof v === "string");
async function digest(hash,row) {
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([hash,row])));
  return Array.from(new Uint8Array(bytes),v => v.toString(16).padStart(2,"0")).join("");
}
export async function operationDocs(gid) {
  return value((await db()).transaction("docs").objectStore("docs").getAll(range(gid)));
}
export function solanaBarrier(gid,cmd) {
  return check(gid) && cmd.op === "acquire" &&
    cmd.path === "groups/" + gid + "/solgate/" + progress(gid).role;
}
export function operationRequest(gid,cmd) {
  return localLock(gid,async () => {
    const {role} = progress(gid);
    if (!solanaBarrier(gid,cmd) && operationalOwner(gid,cmd.path) !== role) return {ok:false,code:"permission_denied"};
    const k = [gid,cmd.path];
    if (cmd.op === "acquire") {
      const lease = await get("leases",k), now = Date.now();
      const acquired = !lease || lease.until <= now || lease.holder === cmd.holder;
      if (acquired) await write(["leases"],tx => tx.objectStore("leases").put({
        holder:cmd.holder,until:now + Math.min(60_000,cmd.ttlMs)},k));
      return {ok:true,result:{acquired}};
    }
    if (!["set","update"].includes(cmd.op) || !docValid(cmd.data)) return {ok:false};
    const prior = await get("docs",k);
    if (cmd.op === "update" && !prior) return {ok:false};
    const doc = {path:cmd.path,data:cmd.op === "set" ? cmd.data : {...prior.data,...cmd.data}};
    const row = [cmd.path,cmd.op,cmd.data];
    if (JSON.stringify(row).length > maxBytes) return {ok:false,code:"resource_exhausted"};
    const meta = await cursor(gid,role), hash = await digest(meta.hash,row);
    const seq = meta.seq + 1;
    await write(["docs","entries","meta"],tx => {
      tx.objectStore("docs").put(doc,k);
      tx.objectStore("entries").put({row,hash},[gid,role,seq]);
      tx.objectStore("meta").put({...meta,seq,hash},[gid,role]);
    });
    return {ok:true,doc};
  });
}

export function prepareWalletDelivery(gid, auth, previous) {
  return localLock(gid,async () => {
    const {role} = progress(gid), own = await cursor(gid,role), peer = await cursor(gid,3-role);
    const stamp = JSON.stringify([own.seq, own.hash, own.ack, peer.seq, peer.hash]);
    if (stamp === previous) return null;
    const start = own.ack;
    const anchor = start ? (await get("entries",[gid,role,start])).hash : noHash;
    const rows = [];
    let size = 0;
    for (let i=start+1; i<=own.seq && rows.length<128; i++) {
      const {row} = await get("entries",[gid,role,i]), len = JSON.stringify(row).length;
      if (size + len > maxBytes) break;
      rows.push(row); size += len;
    }
    const ctx = domain(gid,role), payload = JSON.stringify([start,anchor,rows,peer.seq,peer.hash]);
    const sig = await signMsg(auth.secret(role).signSk,ctx + "\n" + payload);
    if (!auth.active()) fail("Unlock the wallet to exchange approvals.");
    return { stamp, packet: auth.Z.secretSeal(auth.key,ctx,JSON.stringify([payload,sig])) };
  });
}
export async function exportWalletPacket(gid, auth) {
  return (await prepareWalletDelivery(gid, auth)).packet;
}
export function importWalletPacket(gid,packet,auth) {
  return localLock(gid,async () => {
    const {role} = progress(gid), other = 3-role, ctx = domain(gid,other);
    const own = await cursor(gid,role), peer = await cursor(gid,other);
    let rows, start, ack;
    try {
      if (typeof packet !== "string" || packet.length > maxWalletPacket) throw new Error();
      const [payload,sig] = JSON.parse(auth.Z.secretOpen(auth.key,ctx,packet));
      if (!await verifyMsg(peerSigningKey(gid),sig,ctx + "\n" + payload)) throw new Error();
      let anchor, ackHash;
      [start,anchor,rows,ack,ackHash] = JSON.parse(payload);
      if (![start,ack].every(Number.isSafeInteger) || start < 0 || start > peer.seq ||
        ack < 0 || ack > own.seq || !Array.isArray(rows) || rows.length > 128 ||
        JSON.stringify(rows).length > maxBytes+256 || rows.some(r => !Array.isArray(r) ||
          r.length !== 3 || operationalOwner(gid,r[0]) !== other || !["set","update"].includes(r[1]) ||
          !docValid(r[2]))) throw new Error();
      const at = async (seat,i) => i ? (await get("entries",[gid,seat,i]))?.hash : noHash;
      if (anchor !== await at(other,start) || ackHash !== await at(role,ack)) throw new Error();
    } catch { fail("This wallet update could not be authenticated. Exchange the latest files from both devices."); }
    let seq = start, hash = start ? (await get("entries",[gid,other,start])).hash : noHash;
    const changes = [], docs = new Map();
    for (const row of rows) {
      hash = await digest(hash,row); seq++;
      if (seq <= peer.seq) {
        if ((await get("entries",[gid,other,seq])).hash !== hash) fail("The devices have conflicting histories.");
        continue;
      }
      const [path,op,fields] = row, old = docs.get(path) || await get("docs",[gid,path]);
      if (op === "update" && !old) fail("A previous wallet update is missing.");
      docs.set(path,{path,data:op === "set" ? fields : {...old.data,...fields}});
      changes.push([seq,{row,hash}]);
    }
    if (!auth.active()) fail("Unlock this wallet before importing its update.");
    await write(["docs","entries","meta"],tx => {
      for (const [path,doc] of docs) tx.objectStore("docs").put(doc,[gid,path]);
      for (const [i,e] of changes) tx.objectStore("entries").put(e,[gid,other,i]);
      if (changes.length) tx.objectStore("meta").put({...peer,seq,hash},[gid,other]);
      tx.objectStore("meta").put({...own,ack:Math.max(own.ack,ack)},[gid,role]);
    });
    return changes.length;
  });
}
export function claimSubmission(gid,secret,txid) {
  return localLock(gid,async () => {
    if (progress(gid).role !== 1 || !/^[a-f0-9]{64}$/.test(txid)) fail("Device 1 submits the approved payment.");
    if (typeof secret !== "string" || secret.length < 32) fail("Unlock the wallet to submit.");
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw",enc.encode(secret),
      {name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const token = await crypto.subtle.sign("HMAC",key,enc.encode(domain(gid,1) + "/broadcast/" + txid));
    const k = [gid,token];
    if (await get("claims",k)) return false;
    await write(["claims"],tx => tx.objectStore("claims").add(true,k));
    return true;
  });
}

// Keep an uncertain Solana submission across reloads. The wallet key seals its signed bytes
// and signature. A separate lock lets the other device continue exchanging approval records.
export async function withSolanaSubmission(gid, job) {
  if (!check(gid) || progress(gid).role !== 1) fail("Device 1 submits Solana transactions.");
  const [{Z},vault,{state}] = await Promise.all([
    import("./app-engine.js"),import("./app-keystore.js"),import("./app-state.js"),
  ]);
  return navigator.locks.request("zigs-solana-submit:" + gid,async () => {
    const secret = vault.gkeys[gid], tag = domain(gid,1) + "/solana/submission";
    const k = [gid,"solana-submission"];
    const unlocked = () => {
      if (!Z || !secret || vault.lockedVault || secret !== vault.gkeys[gid] || state.gid !== gid)
        fail("Unlock the original wallet on device 1 to review its submission.");
    };
    unlocked();
    const record = await get("claims",k);
    const prior = record ? JSON.parse(Z.secretOpen(secret,tag,record)) : null;
    const save = async item => {
      unlocked();
      const sealed = item && Z.secretSeal(secret,tag,JSON.stringify(item));
      await write(["claims"],tx => {
        const store = tx.objectStore("claims");
        if (sealed) store.put(sealed,k); else store.delete(k);
      });
    };
    return job(prior,save,unlocked);
  });
}
