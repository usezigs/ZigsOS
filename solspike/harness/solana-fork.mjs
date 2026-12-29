// Optional funded acceptance against a loopback-only Surfpool fork and its Photon indexer.
// No upstream for writes is configurable. The wallet retains its signed network and program pins.
import assert from "node:assert/strict";
import { waitForWallet } from "./tor-payment-fixture.mjs";
const validator = "http://127.0.0.1:19799";
const photon = "http://127.0.0.1:19784";
const keys = "https://d3gbdb0egjwcw9.cloudfront.net/proving-keys/78751f5d1c591777/";
const outage = process.argv.includes("--solana-outage");
const options = body => ({method:"POST",redirect:"error",body,
  headers:{"content-type":"application/json"}});
const rpc = async (method,params) => {
  const res = await fetch(validator,options(JSON.stringify({jsonrpc:"2.0",id:1,method,params})));
  const answer = await res.json();
  if (answer.error) throw new Error("Isolated validator refused " + method);
  return answer.result;
};
let sent = 0, dropNext = false, execution;
async function recordSubmission(response, params, frame) {
  const { result: signature } = await response.clone().json();
  assert.ok(signature);
  sent++;
  if (dropNext) {
    if (dropNext === "execution") {
      execution = { signature, wire:params[0], frame, hidden:true, withheld:0, readers:new Set() };
    }
    dropNext = false;
    throw new Error("Dropped accepted submission reply");
  }
}

async function maskedSignatureStatuses(response, params) {
  const body = await response.json();
  assert.ok(body.result && Array.isArray(body.result.value));
  body.result.value = body.result.value.map((entry,i) =>
    params[0][i] === execution.signature ? null : entry);
  execution.withheld++;
  return Response.json(body);
}

async function executionTransaction(response, request, frame) {
  if (execution.hidden) return Response.json({jsonrpc:"2.0",id:request.id,result:null});
  if ((await response.clone().json()).result) execution.readers.add(frame);
  return response;
}

async function maskedSignatureHistory(response) {
  const body = await response.json();
  if (Array.isArray(body.result)) {
    body.result = body.result.filter(item => item.signature !== execution.signature);
  }
  return Response.json(body);
}

function mustMaskStatus(method, params) {
  return execution && method === "getSignatureStatuses"
    && params[0].includes(execution.signature) && execution.hidden;
}

function isExecutionTransaction(method, params) {
  return execution && method === "getTransaction" && params[0] === execution.signature;
}

function fixtureDestination(url) {
  const path = new URL(url).pathname;
  return path === "/" ? validator : photon + "/" + path.split("/").at(-1);
}

export async function route(url,body,frame) {
  const dest = fixtureDestination(url);
  const raw = typeof body === "string" ? body : Buffer.from(body).toString();
  const request = JSON.parse(raw), { method, params } = request;
  const response = await fetch(dest,options(raw));
  if (method === "sendTransaction") await recordSubmission(response, params, frame);
  if (mustMaskStatus(method, params)) {
    return maskedSignatureStatuses(response, params);
  }
  if (isExecutionTransaction(method, params)) {
    return executionTransaction(response, request, frame);
  }
  if (execution?.hidden && method === "getSignaturesForAddress") {
    return maskedSignatureHistory(response);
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
  if (outage) {
    const paymentState = await payment(devices,sendFile,"pay","solana-mainnet:" +
      recipient.shielded,{ loseReply:true });
    await verifyExecutionOutage(devices,sendFile,connect,paymentState,recipient.shielded);
    return;
  }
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
async function payment(devices,sendFile,kind,recipient,{ loseReply = false } = {}) {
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
  const before = sent;
  if (loseReply) dropNext = "execution";
  return waitForPayment(a, b, sendFile, { id, before, loseReply });
}

async function relayPayment(a, b, sendFile, loseReply) {
  try {
    await sendFile(b,a);
    if (!execution) await sendFile(a,b);
  } catch (error) {
    if (!loseReply || !execution) throw error;
  }
}

async function waitForPayment(a, b, sendFile, { id, before, loseReply }) {
  for (let i=0;i<50;i++) {
    await relayPayment(a, b, sendFile, loseReply);
    if (loseReply && execution) return { id, before };
    const status = await a.evaluate(async sid => (await import("/app-sol.js")).sol.ctl.sessions
      .find(s=>s.id === sid)?.status,id);
    if (status === "sent") {
      assert.ok(!loseReply, "The fixture must lose the execution reply");
      return;
    }
    assert.notEqual(status,"failed");
    await a.waitForTimeout(1000);
  }
  throw new Error("Two-device payment did not finish");
}

async function verifyExecutionOutage([sender,peer],sendFile,connect,{ id, before },recipient) {
  assert.equal(sent, before + 1, "Exactly one execution send can reach the validator");
  assert.equal(execution.frame.page(), sender, "Only device 1 submitted the payment");
  await sender.getByRole("button",{name:"Connect through Tor",exact:true}).waitFor(
    {timeout:35_000});
  console.log("The disposable Solana validator accepted the approved execution and dropped its " +
    "reply.");

  await sender.reload();
  await connect(sender);
  const request = { id, signature:execution.signature };
  await waitForWallet(sender, async ({id,signature}) => {
    const { sol } = await import("/app-sol.js");
    const c = sol?.ctl, ss = c?.sessions.find(s => s.id === id);
    if (!ss || ss.status !== "signed" || !c.execUncertain[id] || c.sending[id]?.txId !==
      signature) return false;
    return (await import("/sol/execute.js")).outcomeUncertain(c,ss);
  }, request, {timeout:90_000});
  const review = sender.getByText("Review a Solana submission",{exact:true});
  await review.click();
  await sender.getByRole("button",{name:"Check confirmation",exact:true}).click();
  await sender.locator(".file-exchange [role=status]").getByText(
    "The original transaction is awaiting confirmation.",
    {exact:true}).waitFor();
  assert.ok(execution.withheld > 0);
  assert.equal(sent,before + 1,"Reconnect and status polling may not send again");
  console.log("After reload and a read-only confirmation check, the original payment remained " +
    "unverified with no second send.");

  // Device 2 receives the threshold approval while the sender has no chain outcome to share.
  await sendFile(sender,peer);
  await waitForWallet(peer,async sid => (await import("/app-sol.js")).sol.ctl.sessions
    .some(s => s.id === sid && s.status === "signed" && !s.txId),id);
  await sender.context().setOffline(true);
  await sender.waitForFunction(() => !window.zigsPrivateSession.online());
  await peer.bringToFront();
  execution.hidden = false;
  let receipt;
  const expires = Date.now() + 60_000;
  do {
    receipt = await peer.evaluate(verifyPeerExecution, {id,recipient});
    if (receipt) break;
    await new Promise(resolve => setTimeout(resolve,400));
  } while (Date.now() < expires);
  assert.ok(receipt,"Device 2 found the exact locally approved execution in chain history");
  assert.equal(receipt.signature,execution.signature);
  assert.ok(receipt.wire === execution.wire && receipt.slot === receipt.historySlot,
    "The independently fetched receipt must bind to the original signature, bytes and slot");
  assert.ok([...execution.readers].some(frame => frame.page() === peer),
    "Device 2 must use its own session to read the transaction");
  await waitForWallet(peer,async () => (await window.testRecipient.call("sync")).balance ===
    "1000000",
    undefined,{timeout:90_000});
  assert.equal(sent,before + 1);
  console.log("Device 2 found the exact execution through its own chain history and decrypted " +
    "the approved private amount.");
}

async function verifyPeerExecution({id,recipient}) {
  const [{ sol }, { ensureWorker }, { agreement }, { publishedFee }, { base58 }, { rolesOf }, {
    bytesOf, bytesOfBase64, decodeIntent, describeMessage, hexOf, intentHex, pinsHex, snapshotHex,
  }, { bodyOf }] = await Promise.all([
    import("/app-sol.js"), import("/sol/session.js"), import("/sol/ceremony.js"),
      import("/sol/fee.js"),
    import("/sol/docs.js"), import("/sol/approve.js"), import("/sol/intent.js"),
      import("/sol/execute.js"),
  ]);
  const c = sol.ctl, ss = c.sessions.find(value => value.id === id);
  if (ss?.status !== "signed" ||
    ss.txId) throw new Error("The peer must start with the approval alone.");
  const approved = decodeIntent(ss.intent);
  const approvedMatches = () => approved?.kind === "approve" && approved.payee === recipient
    && approved.amount === 1_000_000n
    && c.W.sol_approval_digest("mainnet-private",ss.account,ss.body) === ss.digest;
  if (!approvedMatches()) {
    throw new Error("The peer's approval does not match the disposable private payment.");
  }
  const payer = publishedFee(c,1), worker = await ensureWorker(c), body = bodyOf(ss.body);
  const pins = bytesOf(pinsHex(agreement(c).done,payer,c.genesis));
  const snapshot = bytesOf(snapshotHex(rolesOf(c,2,"execute")));
  const history = await worker.call("history",{account:base58(ss.account)});
  const validWire = (result, signature) => {
    const wire = bytesOfBase64(result.tx);
    if (wire[0] !== 0x81 || wire[1] !== 1 || wire.length < 104) return false;
    const message = wire.subarray(0,-64), feeSignature = hexOf(wire.subarray(-64));
    if (base58(feeSignature) !== signature ||
      !c.W.sol_fee_verify(payer,message,feeSignature)) return false;
    const intent = bytesOf(intentHex("execute",{expiry:body.expiry,rentRecipient:body.rentRecipient,
      signature:ss.signature,blockhash:describeMessage(message).lifetime}));
    const verified = c.W.check_message(message,intent,pins,snapshot,BigInt(Math.floor(Date.now(
      )/1000)));
    return verified.split("\n",1)[0] === "accepted";
  };
  const inspect = async candidate => {
    if (candidate.failed) return null;
    const { signature } = candidate;
    const result = await worker.call("transaction",{signature});
    if (!result.found || result.failed || !validWire(result, signature)) return null;
    const seen = await worker.call("status",{signature,searchTransactionHistory:true});
    if (["confirmed","finalized"].includes(seen.status)) {
      return {signature,wire:result.tx,slot:seen.slot,historySlot:candidate.slot};
    }
    return null;
  };
  for (const candidate of history) {
    const receipt = await inspect(candidate);
    if (receipt) return receipt;
  }
  return null;
}
