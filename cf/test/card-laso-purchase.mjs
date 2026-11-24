import assert from "node:assert/strict";
import { base58 } from "../../web/sol/docs.js";
import { createLasoCardPurchase } from "../src/card-laso-purchase.js";
import { LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from "../src/laso-card-quotes.js";

const encode = (body) => Buffer.from(JSON.stringify(body)).toString("base64");
const now = 1_800_000_000_000;
const payer = base58("31".repeat(32));
const payee = base58("32".repeat(32));
const feePayer = base58("33".repeat(32));
const signature = base58("34".repeat(64));
const resource = "https://laso.finance/get-card?amount=5.25";
const issuerCardId = "card_synthetic";
const order = {
  id: "order-synthetic",
  state: "dispatching",
  payer,
  dispatchId: "dispatch-synthetic",
  faceCents: 525,
  providerFeeUsdcAtomic: "0",
  paymentUsdcAtomic: "5250000",
  challenge: { id: "challenge-synthetic", payee, feePayer, amountUsdcAtomic: "5250000", validUntil: now + 30_000 },
};
const transactionMessage = Uint8Array.of(128, 2, 0, 0, 2, 42);
const transactionWire = Uint8Array.of(2, ...new Uint8Array(64), ...new Uint8Array(64).fill(1), ...transactionMessage);
const header = {
  x402Version: 2,
  resource: { url: resource },
  accepted: { scheme: "exact", network: LASO_SOLANA_NETWORK, asset: LASO_SOLANA_USDC,
    amount: order.paymentUsdcAtomic, payTo: payee, maxTimeoutSeconds: 30, extra: { feePayer } },
  payload: { transaction: Buffer.from(transactionWire).toString("base64") },
};
const proof = { dispatchId: order.dispatchId, payer, challengeId: order.challenge.id,
  resourceUrl: resource, paymentSignature: encode(header), transactionMessage };
const receipt = { success: true, transaction: signature, network: LASO_SOLANA_NETWORK, payer };
const card = { card_id: issuerCardId, usd_amount: 5.25, country: "US", status: "pending" };
const body = { user_id: "opaque-synthetic-account", card, auth: { id_token: "sensitive-synthetic-token",
  refresh_token: "sensitive-synthetic-refresh" } };
const makeResponse = ({ headers = {}, paid = receipt, issued = body, status = 200 } = {}) =>
  Response.json(issued, { status, headers: { "payment-response": encode(paid), ...headers } });
const unknown = { status: "unknown" };

function fixture({ fetchFn = () => makeResponse(), recordReceipt, verifyFinalizedPayment, clock = () => now } = {}) {
  const events = [];
  const purchase = createLasoCardPurchase({
    now: clock,
    fetchFn: (url, init) => {
      events.push("send");
      assert.equal(url, resource);
      assert.equal(init.method, "GET");
      assert.equal(init.redirect, "error");
      assert.equal(init.credentials, "omit");
      assert.equal(init.referrerPolicy, "no-referrer");
      assert.equal(init.cache, "no-store");
      assert.ok(init.signal instanceof AbortSignal);
      assert.deepEqual([...new Headers(init.headers)], [
        ["accept", "application/json"], ["payment-signature", proof.paymentSignature],
      ]);
      assert.equal(init.body, undefined);
      return fetchFn(url, init);
    },
    recordReceipt: (input) => {
      events.push("record");
      assert.deepEqual(input, { signature, issuerCardId, order, proof });
      return recordReceipt?.(input);
    },
    verifyFinalizedPayment: (input) => {
      events.push("verify");
      assert.deepEqual(input, { signature, order, proof });
      return verifyFinalizedPayment ? verifyFinalizedPayment(input) : true;
    },
  });
  return { events, sendPayment: purchase.sendPayment };
}

assert.throws(() => createLasoCardPurchase({ verifyFinalizedPayment: () => true }));
const success = fixture();
assert.deepEqual(await success.sendPayment({ order, proof }), {
  status: "settled", dispatchId: order.dispatchId, challengeId: order.challenge.id,
  payee, amountUsdcAtomic: order.paymentUsdcAtomic, settlementRef: signature, issuerCardId,
});
assert.deepEqual(success.events, ["send", "record", "verify"]);

const refused = fixture();
for (const modifiedOrder of [
  { ...order, state: "paymentReview" },
  { ...order, dispatchId: "different-dispatch" },
  { ...order, providerFeeUsdcAtomic: "1" },
  { ...order, challenge: { ...order.challenge, validUntil: now } },
  { ...order, challenge: { ...order.challenge, payee: payer } },
]) assert.deepEqual(await refused.sendPayment({ order: modifiedOrder, proof }), unknown);
for (const modifiedProof of [
  { ...proof, resourceUrl: resource + "0" },
  { ...proof, resourceUrl: resource + "&format=html" },
  { ...proof, paymentSignature: "not a valid header" },
  { ...proof, paymentSignature: encode({ ...header, x402Version: 1 }) },
  { ...proof, paymentSignature: encode({ ...header, accepted: { ...header.accepted, amount: "5250001" } }) },
  { ...proof, paymentSignature: encode({ ...header, accepted: { ...header.accepted, payTo: feePayer } }) },
  { ...proof, paymentSignature: encode({ ...header, accepted: { ...header.accepted, extra: { feePayer: payee } } }) },
  { ...proof, transactionMessage: Uint8Array.from(transactionMessage, (byte) => byte ^ 1) },
]) assert.deepEqual(await refused.sendPayment({ order, proof: modifiedProof }), unknown);
assert.deepEqual(refused.events, []);

const loss = fixture({ fetchFn: () => { throw new DOMException("synthetic delivery timeout", "TimeoutError"); } });
assert.deepEqual(await loss.sendPayment({ order, proof }), unknown);
assert.deepEqual(loss.events, ["send"]);

for (const fetchFn of [
  () => makeResponse({ status: 402 }),
  () => Response.redirect("https://example.invalid/"),
  () => makeResponse({ headers: { age: "1" } }),
  () => makeResponse({ headers: { "payment-response": "" } }),
  () => makeResponse({ headers: { "payment-response": "invalid" } }),
  () => makeResponse({ headers: { "content-length": "65537" } }),
  () => makeResponse({ paid: { ...receipt, success: false } }),
  () => makeResponse({ paid: { ...receipt, transaction: "wrong" } }),
  () => makeResponse({ paid: { ...receipt, network: "solana:unsupported" } }),
  () => makeResponse({ paid: { ...receipt, payer: feePayer } }),
  () => makeResponse({ issued: { ...body, card: { ...card, usd_amount: 5.26 } } }),
  () => makeResponse({ issued: { ...body, card: { ...card, card_type: "Reloadable" } } }),
  () => makeResponse({ issued: { ...body, card: { ...card, card_id: "" } } }),
  () => makeResponse({ issued: { ...body, card: { ...card, country: "CA" } } }),
]) {
  const invalid = fixture({ fetchFn });
  assert.deepEqual(await invalid.sendPayment({ order, proof }), unknown);
  assert.deepEqual(invalid.events, ["send"]);
}

const pending = fixture({ verifyFinalizedPayment: () => false });
assert.deepEqual(await pending.sendPayment({ order, proof }), unknown);
assert.deepEqual(pending.events, ["send", "record", "verify"]);

const failedRead = fixture({ verifyFinalizedPayment: () => { throw new Error("synthetic private error"); } });
assert.deepEqual(await failedRead.sendPayment({ order, proof }), unknown);
assert.deepEqual(failedRead.events, ["send", "record", "verify"]);

const failedStage = fixture({ recordReceipt: () => { throw new Error("synthetic journal error"); } });
assert.deepEqual(await failedStage.sendPayment({ order, proof }), unknown);
assert.deepEqual(failedStage.events, ["send", "record"]);

console.log("ok Laso card purchase transport");
