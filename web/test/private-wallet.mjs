import assert from "node:assert/strict";
import { privateTarget } from "../private-wallet-wire.js";
import { operationalOwner } from "../private-wallet-store.js";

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
