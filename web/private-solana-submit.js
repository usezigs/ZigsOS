import { allowedSolanaRpc } from "./private-solana-rpc.js";
import { base58 } from "./sol/docs.js";

const encode = payload => new TextEncoder().encode(JSON.stringify(payload));
const decode = bytes => JSON.parse(new TextDecoder().decode(bytes));
const conflict = "Review the previous Solana submission on device 1 before starting another.";
const confirmed = status => ["confirmed","finalized"].includes(status);
const toBase58 = bytes => base58(Array.from(bytes, b => b.toString(16).padStart(2,"0")).join(""));
function signedWire(tx) {
  const raw = Uint8Array.from(atob(tx), c => c.charCodeAt(0));
  const at = raw.length - 64 * raw[1];
  if (raw[0] !== 0x81 || ![1,2].includes(raw[1]) || raw.length > 4096 || at < 40)
    throw new Error("Invalid signed Solana transaction.");
  return {signature:toBase58(raw.subarray(at,at+64)),
    blockhash:raw[1] === 1 ? toBase58(raw.subarray(8,40)) : null};
}
function result(reply, id) {
  const body = decode(reply.body);
  if (reply.status !== 200 || body.jsonrpc !== "2.0" || body.id !== id || body.error)
    throw new Error("Solana submission could not be verified.");
  return body.result;
}
function payload(method,params,id) {
  return {kind:"provider",path:"/",method:"POST",query:"",
    body:encode({jsonrpc:"2.0",id,method,params})};
}
async function statusOf(call,signature,signal) {
  const request = payload("getSignatureStatuses",[[signature],{searchTransactionHistory:true}],1);
  const reply = result(await call(request,signal),1);
  const status = reply?.value;
  if (!Array.isArray(status) || status.length !== 1) throw new Error("Invalid Solana status.");
  return {entry:status[0],slot:reply.context?.slot};
}

/** Serialize submissions across tabs and persist the original signature before the first send. */
export function solanaSubmissions(call, lock) {
  async function submit(msg,signal) {
    const rpc = decode(msg.body);
    if (rpc.method !== "sendTransaction") return call(msg,signal);
    if (!allowedSolanaRpc("/",rpc,true)) throw new Error("Invalid signed Solana submission.");
    const tx = rpc.params[0], {signature} = signedWire(tx);
    return lock(async (prior,save,unlocked) => {
      if (prior) {
        const {entry:status} = await statusOf(call,prior.signature,signal);
        if (prior.tx === tx && confirmed(status?.confirmationStatus) && !status.err) {
          return {status:200,headers:{"content-type":"application/json"},
            body:encode({jsonrpc:"2.0",id:rpc.id,result:signature})};
        }
        if (!prior.answered || !confirmed(status?.confirmationStatus) || prior.tx === tx)
          throw new Error(conflict);
      }
      const pending = {signature,tx,answered:false};
      await save(pending);
      unlocked();
      const reply = await call(msg,signal);
      if (result(reply,rpc.id) !== signature) throw new Error(conflict);
      await save({...pending,answered:true});
      return reply;
    });
  }
  async function review(signal, retry = false) {
    return lock(async (prior,save,unlocked) => {
      if (!prior) return "There is no pending Solana submission on this device.";
      const {entry:seen} = await statusOf(call,prior.signature,signal);
      if (confirmed(seen?.confirmationStatus)) {
        await save(null);
        return seen.err ? "The original transaction failed on-chain." :
          "The original transaction was confirmed. Refresh the wallet before starting another payment.";
      }
      const {blockhash} = signedWire(prior.tx);
      if (!seen && blockhash) {
        const req = payload("isBlockhashValid",[blockhash,{commitment:"finalized"}],2);
        const validity = result(await call(req,signal),2);
        if (validity?.value === false && Number.isSafeInteger(validity.context?.slot)) {
          const latest = await statusOf(call,prior.signature,signal);
          if (!latest.entry && latest.slot >= validity.context.slot) {
            await save(null);
            return "The original blockhash expired and the node has no confirmation. Check wallet history and balances before creating another payment.";
          }
        }
      }
      if (!retry || seen) return "The original transaction is awaiting confirmation.";
      unlocked();
      const rpc = payload("sendTransaction",[prior.tx,{encoding:"base64",preflightCommitment:"confirmed"}],1);
      const reply = await call(rpc,signal);
      if (result(reply,1) !== prior.signature) throw new Error(conflict);
      await save({...prior,answered:true});
      return "The original signed transaction was submitted again. Check its confirmation.";
    });
  }
  return {submit,review};
}
