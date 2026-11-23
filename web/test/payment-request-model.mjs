import assert from "node:assert/strict";
import { decodePaymentRequest, encodePaymentRequest, paymentRequestStatus, requestProposalId } from "../payment-request-model.js";
import { qrMatrix } from "../qr.js";
const request = { version: 1, id: "ab".repeat(16), asset: "ZEC", route: "zec-shielded", network: "testnet",
  address: "utest1" + "q".repeat(180), amountAtomic: "10000000", memo: "Zigs request " + "ab".repeat(16) };
assert.deepEqual(decodePaymentRequest(encodePaymentRequest(request)), request);
assert.doesNotThrow(() => qrMatrix("https://wallet.example.invalid/#request/" + encodePaymentRequest({ ...request, address: "u1" + "q".repeat(298) })),
  "the largest supported request fits the same link in a QR code");
assert.throws(() => decodePaymentRequest("bad"));
assert.throws(() => encodePaymentRequest({ ...request, route: "sol-public" }));
assert.throws(() => encodePaymentRequest({ ...request, amountAtomic: "999999999999999999999" }));
const received = [{ confirmed: true, value: 10000000, txid: "synthetic-settlement", memos: [{ status: "text", text: request.memo }] }];
const pending = { ...received[0], confirmed: false, txid: "synthetic-pending" };
assert.equal(paymentRequestStatus(request, received).status, "unknown");
assert.equal(paymentRequestStatus(request, received, { current: true }).status, "paid");
assert.deepEqual(paymentRequestStatus(request, [pending], { current: true }),
  { status: "unpaid", message: "Matching payment is confirming." });
assert.equal(paymentRequestStatus(request, [pending]).status, "unknown");
assert.deepEqual(paymentRequestStatus(request, [pending, ...received], { current: true }),
  paymentRequestStatus(request, received, { current: true }), "A confirmed receipt takes precedence over a confirming match");
for (const other of [{ ...pending, value: 9999999 }, { ...pending, memos: [] },
  { ...pending, memos: [{ status: "text", text: "Different request" }] }, { ...pending, confirmed: undefined }]) {
  assert.deepEqual(paymentRequestStatus(request, [other], { current: true }),
    paymentRequestStatus(request, [], { current: true }), "A different or incomplete receipt cannot establish a confirming match");
}
assert.equal(paymentRequestStatus(request, [{ ...received[0], value: 20000000 }], { current: true }).status, "unpaid");
assert.equal(paymentRequestStatus(request, [{ ...received[0], memos: [] }], { current: true }).status, "unpaid");
assert.equal(paymentRequestStatus(request, [...received, ...received], { current: true }).duplicatePayments, true);
assert.equal(await requestProposalId(request, "cd".repeat(10)), await requestProposalId(request, "cd".repeat(10)));
assert.notEqual(await requestProposalId(request, "cd".repeat(10)), await requestProposalId(request, "ef".repeat(10)));
console.log("payment requests: link/QR payload, read-only opening, confirming and confirmed matches, and stable proposal references pass");
