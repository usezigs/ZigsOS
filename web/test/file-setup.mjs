// Real engine encryption and Ed25519 signatures. Each store models a separate browser profile.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as Z from "../pkg/zigs_engine.js";
import { newSignKey } from "../chat.js";
import { enroll, exportPacket, groupRequest, importPacket, progress } from "../file-setup-store.js";

Z.initSync({ module: readFileSync(new URL("../pkg/zigs_engine_bg.wasm", import.meta.url)) });
const gid = "ab".repeat(10), key = "A".repeat(43), base = "groups/" + gid;
let device;
Object.defineProperty(globalThis, "localStorage", { configurable:true, value:{
  getItem: name => device.data.get(name) ?? null,
  setItem: (name,value) => device.data.set(name,value),
} });
Object.defineProperty(navigator, "locks", { configurable:true, value:{ request:(_,job) => job() } });
const phone = async () => ({ credentials:await newSignKey(), data:new Map() });
const first = await phone(), second = await phone();
const auth = d => ({ Z,key,secret:() => d.credentials, active:() => true });
async function record(path, fields) {
  const data = Object.fromEntries(Object.entries(fields).map(([field,v]) =>
    [field,Z.secretSeal(key,path + "\n" + field,JSON.stringify(v))]));
  assert.ok((await groupRequest(gid,{ op:"set",path,data })).ok);
}
device = first;
await enroll(gid,1);
await record(base, { n:2,t:2,network:"mainnet",version:3 });
await record(base + "/seats/1",{signPk:first.credentials.signPk});
const firstFile = await exportPacket(gid,auth(first));
const checkpoint = new Map(first.data);
assert.equal((await groupRequest(gid,{op:"set",path:base + "/seats/2",data:{}})).ok,false);

device = second;
await enroll(gid,2,first.credentials.signPk);
assert.equal(await importPacket(gid,firstFile,auth(second)),2);
await assert.rejects(importPacket(gid,firstFile,{...auth(second),key:"B".repeat(43)}));
const before = progress(gid);
assert.equal(await importPacket(gid,firstFile,auth(second)),0);
assert.deepEqual(progress(gid),before);

device = first;
await record(base + "/dkg1/1",{round:"synthetic round"});
const next = await exportPacket(gid,auth(first));
device = second;
await assert.rejects(importPacket(gid,next,{...auth(second),active:() => false}));
assert.deepEqual(progress(gid),before);
assert.equal(await importPacket(gid,next,auth(second)),1);
assert.equal(await importPacket(gid,firstFile,auth(second)),0);
assert.equal(progress(gid).received,3);

// A restored sender may have a different signed history at the same index.
device = first;
first.data = checkpoint;
await record(base + "/dkg1/1",{round:"different synthetic round"});
const divergent = await exportPacket(gid,auth(first));
device = second;
await assert.rejects(importPacket(gid,divergent,auth(second)),/histories disagree/);
assert.equal(progress(gid).received,3);

device = await phone();
await enroll(gid,2,device.credentials.signPk);
await assert.rejects(importPacket(gid,firstFile,auth(device)),/different device/);
assert.equal(progress(gid).received,0);
console.log("File setup verifies roles, pairing, session keys, lock state and append-only history.");
