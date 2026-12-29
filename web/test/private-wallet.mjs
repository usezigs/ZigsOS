import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { privateTarget } from "../private-wallet-wire.js";
import { operationalOwner } from "../private-wallet-store.js";
import { mailboxOrigin, mailboxOrigins, walletMailbox } from "../wallet-mailbox.js";

const body = object => new TextEncoder().encode(JSON.stringify(object));
const rpc = method => ({jsonrpc:"2.0",id:1,method});
const read = {kind:"provider",method:"POST",path:"/",body:body(rpc("getBalance"))};
const target = privateTarget(read,"disposable");
assert.equal(new URL(target.url).origin,"https://mainnet.helius-rpc.com");
for (const wrong of [
  {...read,path:"/v1/spr/getMerkleProofs"}, {...read,path:"/v1/spr"},
  {...read,path:"//example.invalid"}, {...read,path:"/v1/spr/prove"}, {...read,method:"GET"},
  {...read,query:"api-key=other"}, {...read,body:body(rpc("sendTransaction"))},
  {...read,body:body([rpc("getSlot"),rpc("sendTransaction")])},
  {...read,body:body([])}, {...read,body:body({method:"getBalance"})},
  {kind:"chain",method:"../../example.invalid",body:new Uint8Array()},
  {kind:"peer",path:"../private",method:"GET",body:new Uint8Array()},
]) assert.throws(() => privateTarget(wrong,"disposable"));
assert.throws(() => privateTarget(read,""));
assert.ok(privateTarget({...read,path:"/v1/spr/getEncryptedUtxosByTags",body:body(rpc("getEncryptedUtxosByTags"))},"test"));
const id = "a".repeat(20), root = "groups/" + id + "/";
assert.equal(operationalOwner(id,root + "sweep/proposal"),1);
assert.equal(operationalOwner(id,root + "sweep/2"),2);
assert.equal(operationalOwner(id,root + "sweep/3"),0);
assert.equal(operationalOwner(id,"groups/" + "b".repeat(20) + "/sweep/sent"),0);
console.log("private wallet route constraints and journal ownership passed");

const mailbox = "https://outbox.example.invalid";
const backup = "https://backup.example.invalid";
const getPacket = { kind: "mailbox", mailbox: 0, method: "GET", slot: "a".repeat(64), body: new Uint8Array() };
const tag = '"' + "b".repeat(64) + '"';
const putPacket = { ...getPacket, method: "PUT", tag, body: body("synthetic ciphertext") };
assert.equal(mailboxOrigin(mailbox + "/"), mailbox);
for (const invalid of ["http://outbox.example.invalid", "https://user@outbox.example.invalid",
  mailbox + "/path", mailbox + "?secret=x", mailbox + "#x", mailbox + ":444"]) {
  assert.equal(mailboxOrigin(invalid), null);
  assert.throws(() => privateTarget(getPacket, "", false, [invalid]));
}
assert.equal(mailboxOrigins([mailbox, backup]), true);
assert.equal(mailboxOrigins([mailbox, mailbox]), false);
assert.equal(mailboxOrigins(Array(1)), false);
assert.throws(() => privateTarget(getPacket, ""));
assert.throws(() => privateTarget({ ...getPacket, mailbox: 2 }, "", false, [mailbox, backup]));
assert.throws(() => privateTarget({ ...getPacket, slot: "../../wallet" }, "", false, [mailbox]));
assert.throws(() => privateTarget({ ...putPacket, tag: undefined }, "", false, [mailbox]));
assert.throws(() => privateTarget({ ...putPacket, tag: '"other"' }, "", false, [mailbox]));
const destination = privateTarget({ ...getPacket, url: "https://another.example.invalid",
  tag }, "", false, [mailbox, backup]);
const secondDestination = privateTarget({ ...getPacket, mailbox: 1 }, "", false, [mailbox, backup]);
assert.equal(destination.url, mailbox + "/v1/packet");
assert.equal(secondDestination.url, backup + "/v1/packet");
assert.notEqual(destination.options.anonOptions.isolationKey, secondDestination.options.anonOptions.isolationKey);
assert.equal(destination.options.headers.authorization, "Bearer " + getPacket.slot);
assert.equal(destination.options.headers["if-none-match"], tag);
assert.equal(privateTarget(putPacket, "", false, [mailbox]).options.headers["if-match"], tag);
assert.equal(privateTarget({ ...putPacket, tag: "*" }, "", false, [mailbox]).options.headers["if-none-match"], "*");
console.log("private mailbox origin, slot and conditional request constraints passed");

Object.defineProperty(navigator, "locks", { configurable: true, value: {
  request: (_name, _options, callback) => callback({}),
} });
const tagOf = packet => '"' + createHash("sha256").update(packet).digest("hex") + '"';
const otherTag = tagOf("encrypted peer update");
const savedTag = tagOf("encrypted local update");
const sent = [];
const accepted = [];
let writes = 0;
let wrongPeerTag = false;
const syncMailbox = walletMailbox({ gid: id, role: 1, origins: [mailbox],
  call: async request => {
    sent.push(request);
    if (request.method === "GET") return request.tag
      ? { status: 304, headers: { etag: wrongPeerTag ? tag : otherTag }, body: new Uint8Array() }
      : { status: 200, headers: { etag: otherTag }, body: new TextEncoder().encode("encrypted peer update") };
    if (request.method === "HEAD") return writes === 0
      ? { status: 404, headers: {} } : { status: 200, headers: { etag: writes === 1 ? tag : savedTag } };
    assert.equal(request.method, "PUT");
    return ++writes === 1 ? { status: 412, headers: {} } : { status: 204, headers: { etag: savedTag } };
  },
  prepare: async (_gid, _auth, known) => known === "current" ? null
    : { stamp: "current", packet: "encrypted local update" },
  accept: async (_gid, packet) => accepted.push(packet),
});
let unlocked = true;
const auth = { key: "synthetic-wallet-key", active: () => unlocked };
const signal = new AbortController().signal;
await syncMailbox(auth, signal);
await syncMailbox(auth, signal);
await syncMailbox(auth, signal);
assert.deepEqual(accepted, ["encrypted peer update"], "an unchanged update is imported once");
assert.deepEqual(sent.filter(r => r.method === "PUT").map(r => r.tag), ["*", tag],
  "a conflict retries with the mailbox's new version and a saved update is left intact");
assert.notEqual(sent[0].slot, sent[1].slot, "the two directions use different mailbox capabilities");
wrongPeerTag = true;
await assert.rejects(syncMailbox(auth, signal), /Approval delivery is unavailable/);
assert.equal(accepted.length, 1, "an inconsistent ETag does not import an update");
unlocked = false;
const requests = sent.length;
await assert.rejects(syncMailbox(auth, signal), /Unlock the wallet/);
assert.equal(sent.length, requests, "a locked wallet makes no mailbox request");
console.log("private mailbox stale-write retry, replay and lock checks passed");

unlocked = true;
const routes = [{}, {}];
const primaryResponse = Promise.withResolvers();
const primaryPublication = Promise.withResolvers();
let primaryReads = 0, backupReads = 0;
let snapshots = 0;
const dualSync = walletMailbox({ gid: id, role: 1, origins: [mailbox, backup],
  call: async ({ mailbox: index, method, slot, body }) => {
    const route = routes[index];
    if (method === "GET") {
      route.peer = slot;
      if (index === 0) {
        primaryReads++;
        return primaryResponse.promise;
      }
      backupReads++;
      return { status: 404, headers: {} };
    }
    if (method === "HEAD") return route.etag
      ? { status: 200, headers: { etag: route.etag } } : { status: 404, headers: {} };
    assert.equal(method, "PUT");
    route.own = slot;
    route.etag = tagOf(body);
    if (index === 0) primaryPublication.resolve();
    return { status: 204, headers: { etag: route.etag } };
  },
  prepare: async (_gid, _auth, known) => known === "current" ? null
    : { stamp: "current", packet: "local update " + ++snapshots },
  accept: async () => assert.fail("empty mailboxes do not provide remote updates"),
});
await dualSync(auth, signal);
assert.ok(routes[1].etag);
assert.equal(routes[0].etag, undefined);
await dualSync(auth, signal);
assert.equal(backupReads, 2, "the backup polls again while the primary is still waiting");
assert.equal(primaryReads, 1, "the stalled primary has only one request in flight");
primaryResponse.resolve({ status: 503, headers: {} });
await primaryPublication.promise;
assert.ok(routes[0].etag, "an unreadable peer slot does not stop publishing");
assert.notEqual(routes[0].etag, routes[1].etag);
assert.equal(new Set(routes.flatMap(route => [route.own, route.peer])).size, 4);

const enteredImport = Promise.withResolvers();
const finishImport = Promise.withResolvers();
const stop = new AbortController();
const cancellableSync = walletMailbox({ gid: id, role: 1, origins: [mailbox],
  call: async ({ method }) => {
    assert.equal(method, "GET", "cancellation prevents further requests");
    return { status: 200, headers: { etag: otherTag }, body: new TextEncoder().encode("encrypted peer update") };
  },
  prepare: async () => assert.fail("cancellation prevents preparation"),
  accept: async (_gid, _packet, routeAuth) => {
    enteredImport.resolve();
    await finishImport.promise;
    assert.equal(routeAuth.active(), false, "the in-progress import sees the abort");
  },
});
const cancelling = cancellableSync(auth, stop.signal);
await enteredImport.promise;
stop.abort();
finishImport.resolve();
await assert.rejects(cancelling, { name: "AbortError" });
navigator.locks.request = (_name, _options, callback) => callback(null);
assert.equal(await dualSync(auth, signal), false, "skipped routes are not a successful network poll");
delete navigator.locks;
console.log("independent mailbox failover, cancellation, route capabilities and publication passed");

const {solanaSubmissions} = await import("../private-solana-submit.js");
const {base58} = await import("../sol/docs.js");
const raw = new Uint8Array(154).fill(5);
raw[0] = 0x81; raw[1] = 1;
const encoded = btoa(String.fromCharCode(...raw)), signature = base58("05".repeat(64));
const send = tx => ({...read,body:body({...rpc("sendTransaction"),
  params:[tx,{encoding:"base64",preflightCommitment:"confirmed"}]})});
const signed = send(encoded);
assert.throws(()=>privateTarget(signed,"test"));
assert.ok(privateTarget(signed,"test",true));
const batch = {...read,body:body([JSON.parse(new TextDecoder().decode(signed.body))])};
assert.throws(()=>privateTarget(batch,"test",true));
const key = {kind:"proving-key",method:"GET",file:"transfer_confidential_1_2.zopro",
  range:"bytes=0-8191",body:new Uint8Array()};
assert.ok(!privateTarget(key,"test").url.includes("?"));
for (const changes of [{range:"bytes=0-8388608"},{file:"../transfer_confidential_1_2.zopro"}])
  assert.throws(()=>privateTarget({...key,...changes},"test"));
let pending, seen = null, valid = true, drop = true, sends = 0;
const lock = cb => cb(pending,async item=>{pending=item;},()=>{});
const call = async msg => {
  const request = JSON.parse(new TextDecoder().decode(msg.body));
  let result;
  if (request.method === "sendTransaction") {
    sends++;
    assert.equal(pending.tx,request.params[0]);
    if (drop) throw new Error("lost response");
    result = signature;
  } else if (request.method === "isBlockhashValid") result = {context:{slot:5},value:valid};
  else result = {context:{slot:6},value:[seen]};
  return {status:200,body:body({jsonrpc:"2.0",id:request.id,result})};
};
const journal = () => solanaSubmissions(call,lock);
await assert.rejects(journal().submit(signed),/lost response/);
assert.equal(pending.signature,signature);
await assert.rejects(journal().submit(signed),/previous Solana/);
assert.equal(sends,1);
assert.match(await journal().review(),/awaiting/);
drop=false;
assert.match(await journal().review(null,true),/submitted again/);
assert.equal(sends,2);
seen={confirmationStatus:"finalized",err:null};
await journal().submit(signed);
assert.equal(sends,2);
assert.match(await journal().review(),/confirmed/);
assert.equal(pending,null);
seen=null; valid=false;
await journal().submit(signed);
assert.match(await journal().review(null,true),/expired/);
assert.equal(sends,3);
assert.equal(operationalOwner(id,root+"solsessions/"+"f".repeat(32)+"/commits/2"),2);
assert.equal(operationalOwner(id,root+"solsessions/"+"f".repeat(20)),0);
console.log("Solana pending signatures, exact-byte retries, expiry and route constraints passed");

const mismatch = solanaSubmissions(async msg => {
  const response = await call(msg);
  return {...response,body:body({jsonrpc:"2.0",id:1,result:"another signature"})};
},lock);
await assert.rejects(mismatch.submit(signed),/previous Solana/);
assert.equal(pending.answered,false);
seen={confirmationStatus:"finalized",err:"InstructionError"};
assert.match(await journal().review(),/failed on-chain/);
assert.equal(pending,null);
const opts = JSON.parse(new TextDecoder().decode(signed.body));
opts.params[1].skipPreflight = true;
await assert.rejects(journal().submit({...signed,body:body(opts)}),/Invalid signed/);
assert.equal(pending,null);
