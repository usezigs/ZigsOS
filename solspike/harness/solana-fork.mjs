// Optional funded acceptance against a loopback-only Surfpool fork and its Photon indexer.
// No upstream for writes is configurable. The wallet retains its signed network and program pins.
import assert from "node:assert/strict";
import { waitForWallet } from "./tor-payment-fixture.mjs";
const validator = "http://127.0.0.1:19799";
const photon = "http://127.0.0.1:19784";
const keys = "https://d3gbdb0egjwcw9.cloudfront.net/proving-keys/78751f5d1c591777/";
const options = body => ({method:"POST",redirect:"error",body,
  headers:{"content-type":"application/json"}});
const rpc = async (method,params) => {
  const res = await fetch(validator,options(JSON.stringify({jsonrpc:"2.0",id:1,method,params})));
  const answer = await res.json();
  if (answer.error) throw new Error("Isolated validator refused " + method);
  return answer.result;
};
let sent = 0, dropNext = false;
export async function route(url,body) {
  const path = new URL(url).pathname;
  const dest = path === "/" ? validator : photon + "/" + path.split("/").at(-1);
  const raw = typeof body === "string" ? body : Buffer.from(body).toString();
  const response = await fetch(dest,options(raw));
  const method = JSON.parse(raw).method;
  if (method === "sendTransaction") {
    assert.ok((await response.clone().json()).result);
    sent++;
    if (dropNext) { dropNext = false; throw new Error("Dropped accepted submission reply"); }
  }
  return response;
}
export function keyChunk(url,range) {
  assert.ok(url.startsWith(keys));
  assert.match(url.slice(keys.length),/^transfer_confidential_[1-68]_2\.zopro$/);
  assert.match(range,/^bytes=\d+-\d+$/);
  return fetch(url,{redirect:"error",headers:{range}});
}
export async function exercise(devices,sendFile,connect) {
  const [a,b] = devices;
  for (const page of devices) {
    assert.ok(await page.evaluate(() => window.zigsPrivateSession.payments),"Solana readiness");
    page.on("dialog",dialog => dialog.accept());
  }
  const payer = await a.evaluate(async () => {
    const {sol} = await import("/app-sol.js");
    const {feeOf} = await import("/sol/fee.js");
    return (await import("/sol/docs.js")).base58(feeOf(sol.ctl,1).key);
  });
  const start = (await rpc("getBalance",[payer])).value;
  await rpc("requestAirdrop",[payer,50000000]);
  assert.ok((await rpc("getBalance",[payer])).value >= start + 50000000);
  console.log("Isolated validator funded the paired wallet fee payer");
  // The unified Send page has no deposit tools. Seed this isolated acceptance wallet
  // through the real deposit module, retaining its WASM checks, signature and tracking.
  // This is engine/settlement acceptance, not coverage of a public deposit button.
  dropNext = true;
  await assert.rejects(a.evaluate(async () => {
    const c = (await import("/app-sol.js")).sol.ctl;
    return (await import("/sol/addsol.js")).addSol(c,{amount:"0.004"});
  }));
  await a.getByRole("button",{name:"Connect through Tor",exact:true}).waitFor();
  assert.equal(sent,1);
  await connect(a);
  await a.getByText("Review a Solana submission",{exact:true}).click();
  await a.getByRole("button",{name:"Check confirmation",exact:true}).click();
  await a.locator(".file-exchange [role=status]").getByText(/original transaction was confirmed/)
    .waitFor();
  assert.equal(sent,1);
  console.log("Recovered the original deposit after losing its reply; one submission");
  for (const page of devices) await waitForWallet(page,async () => {
    const c = (await import("/app-sol.js")).sol.ctl;
    const worker = await (await import("/sol/session.js")).ensureWorker(c);
    return (await worker.call("sync")).balance === "4000000";
  });
  console.log("Both wallets decrypted the confirmed shielded deposit");
  await a.evaluate(async () => {
    const c = (await import("/app-sol.js")).sol.ctl;
    const worker = await (await import("/sol/session.js")).ensureWorker(c);
    await (await import("/sol/localprove.js")).turnOnLocal(c,worker);
  });
  console.log("On-device proving enabled after the browser self-test");
  await sendFile(a,b);
  const recipient = await b.evaluate(startRecipient);
  await rpc("requestAirdrop",[recipient.public,2000000]);
  const before = (await rpc("getBalance",[recipient.public])).value;
  await payment(devices,sendFile,"withdraw",recipient.public);
  assert.equal((await rpc("getBalance",[recipient.public])).value,before + 1000000);
  console.log("Confirmed the exact withdrawal amount at the independent public recipient");
  await payment(devices,sendFile,"pay","solana-mainnet:" + recipient.shielded);
  await waitForWallet(b,async () => (await window.testRecipient.call("sync")).balance==="1000000");
  console.log("Independent shielded recipient decrypted the exact two-device private payment");
}
async function startRecipient() {
  const c = (await import("/app-sol.js")).sol.ctl;
  const {base58} = await import("/sol/docs.js");
  const {hexOf} = await import("/sol/intent.js");
  const key = await crypto.subtle.generateKey({name:"Ed25519"},true,["sign","verify"]);
  const group = hexOf(new Uint8Array(await crypto.subtle.exportKey("raw",key.publicKey)));
  const seed = hexOf(crypto.getRandomValues(new Uint8Array(32)));
  const roles = JSON.parse(c.W.sol_roles(seed,group));
  const pda = JSON.parse(c.W.sol_pda_roles("mainnet-private",seed,group));
  const worker = (await import("/sol/client.js")).startSolWorker();
  await worker.call("init",{cluster:"mainnet",rpcUrl:c.rpcUrl,groupKey:group,pda:pda.pda,
    nullifierSecret:roles.nullifier_secret,pdaNullifierSecret:pda.nullifier_secret,
    viewingSecret:roles.viewing_sk});
  window.testRecipient = worker;
  return {public:base58(group),shielded:pda.address};
}
async function payment(devices,sendFile,kind,recipient) {
  const [a,b] = devices;
  const id = await a.evaluate(async args => (await import("/sol/propose.js")).propose(
    (await import("/app-sol.js")).sol.ctl,args.kind,{amount:"0.001",recipient:args.recipient}),
  {kind,recipient});
  await sendFile(a,b);
  for (const [index,page] of devices.entries()) {
    await waitForWallet(page,async sid => (await import("/app-sol.js")).sol.ctl.sessions
      .some(s=>s.id === sid),id);
    await page.evaluate(async ([sid,seat]) => {
      const c = (await import("/app-sol.js")).sol.ctl;
      await (await import("/sol/approve.js")).approve(c,c.sessions.find(s=>s.id === sid),seat);
    },[id,index+1]);
  }
  for (let i=0;i<50;i++) {
    await sendFile(b,a); await sendFile(a,b);
    const status = await a.evaluate(async sid => (await import("/app-sol.js")).sol.ctl.sessions
      .find(s=>s.id === sid)?.status,id);
    if (status === "sent") return;
    assert.notEqual(status,"failed");
    await a.waitForTimeout(1000);
  }
  throw new Error("Two-device payment did not finish");
}
