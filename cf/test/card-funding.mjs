import assert from "node:assert/strict";
import { cardFundingEstimateRequest, estimatePrivateCard, quoteCardFunding, readCardFundingEstimate }
  from "../src/near-card-funding.js";
import { LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from "../src/laso-card-quotes.js";
import { readCardUsdcBalance } from "../src/card-usdc-balance.js";
import { nearBase58 } from "../../web/near-quote-signature.js";

const time = 1_800_000_000_000;
const input = { paymentUsdcAtomic: "5000000", slippageBps: 50,
  recipient: "private address that must not be forwarded" };
const request = cardFundingEstimateRequest(input, time);
assert.equal(request.dry, true);
assert.equal(request.swapType, "EXACT_OUTPUT");
assert.equal(request.amount, "5000000");
assert.equal(request.recipient, request.refundTo);
assert.ok(!JSON.stringify(request).includes(input.recipient));
const body = { quoteRequest: request, quote: {
  amountIn: "40001000", minAmountIn: "39801000", amountOut: "5000000", minAmountOut: "5000000",
} };
assert.deepEqual(readCardFundingEstimate(body, request, time), {
  kind: "estimate", maximumSolLamports: "40001000", minimumSolLamports: "39801000",
  paymentUsdcAtomic: "5000000", slippageBps: 50, observedAt: time,
});
for (const altered of [
  { quoteRequest: { ...request, dry: false } },
  { quoteRequest: { ...request, recipient: "different destination" } },
  { quoteRequest: { ...request, amount: "5" } },
  { quote: { ...body.quote, amountOut: "4999999" } },
  { quote: { ...body.quote, minAmountOut: "4999999" } },
  { quote: { ...body.quote, amountIn: "bad units" } },
  { quote: { ...body.quote, minAmountIn: "40001001" } },
  { quote: { ...body.quote, depositAddress: "would create a deposit" } },
  { quote: { ...body.quote, chainDepositAddresses: [{ address: "unexpected" }] } },
]) assert.throws(() => readCardFundingEstimate({ ...body, ...altered }, request, time),
  /did not confirm/);

let hit = 0;
const fetchFn = async (url, options) => {
  hit++;
  assert.equal(url, "https://1click.chaindefuser.com/v0/quote");
  assert.equal(options.redirect, "manual");
  assert.equal(options.headers["x-api-key"], "synthetic-provider-key");
  assert.deepEqual(JSON.parse(options.body), request);
  return Response.json(body);
};
await assert.rejects(quoteCardFunding(input, { fetchFn }), /partner access/);
assert.equal(hit, 0);
assert.equal((await quoteCardFunding(input, { partnerKey: "synthetic-provider-key",
  fetchFn, now: () => time })).paymentUsdcAtomic, "5000000");
assert.equal(hit, 1);

const zecInput = { ...input, source: "zec", paymentUsdcAtomic: "15000000" };
const zecRequest = cardFundingEstimateRequest(zecInput, time);
assert.equal(zecRequest.originAsset, "nep141:zec.omft.near");
assert.equal(zecRequest.destinationAsset, request.destinationAsset);
assert.equal(zecRequest.confidentiality, "public");
assert.match(zecRequest.refundTo, /^t1/);
assert.ok(!JSON.stringify(zecRequest).includes(zecInput.recipient));
const zecBody = { quoteRequest: zecRequest, quote: {
  amountIn: "4285700", minAmountIn: "4242800", amountOut: "15000000", minAmountOut: "15000000",
} };
assert.deepEqual(await quoteCardFunding(zecInput, { partnerKey: "synthetic-provider-key", now: () => time,
  fetchFn: async (url, options) => {
    assert.equal(url, "https://1click.chaindefuser.com/v0/quote");
    assert.deepEqual(JSON.parse(options.body), zecRequest);
    return Response.json(zecBody);
  },
}), { kind: "estimate", maximumZecZatoshi: "4285700", minimumZecZatoshi: "4242800",
  paymentUsdcAtomic: "15000000", slippageBps: 50, observedAt: time });
for (const altered of [
  { quoteRequest: { ...zecRequest, originAsset: request.originAsset } },
  { quoteRequest: { ...zecRequest, confidentiality: "basic" } },
  { quoteRequest: { ...zecRequest, refundTo: request.refundTo } },
  { quote: { ...zecBody.quote, depositAddress: zecRequest.refundTo } },
]) {
  assert.throws(() => readCardFundingEstimate({ ...zecBody, ...altered }, zecRequest, time), /did not confirm/);
}
assert.throws(() => cardFundingEstimateRequest({ ...input, source: "usdc" }, time), /invalid/);
await assert.rejects(quoteCardFunding(input, { partnerKey: "synthetic-provider-key",
  fetchFn: async () => new Response(null, { status: 403 }) }), /could not quote/);
await assert.rejects(quoteCardFunding(input, { partnerKey: "synthetic-provider-key",
  fetchFn: async () => new Response(" ".repeat(25_000)) }), /did not confirm/);

const payTo = nearBase58(new Uint8Array(32).fill(3));
const sponsor = nearBase58(new Uint8Array(32).fill(4));
const hosts = [];
const combined = await estimatePrivateCard({ faceCents: 525, slippageBps: 50 }, {
  partnerKey: "synthetic-provider-key", payToAllowlist: [payTo], feePayerAllowlist: [sponsor],
  now: () => time, fetchFn: async (url, options) => {
    const target = new URL(url);
    hosts.push(target.hostname);
    if (target.pathname === "/get-pricing") {
      return Response.json({ products: [{ product: "usa_prepaid_card", route: "/get-card",
        amount_currencies: ["USD"], min_amount: 5, max_amount: 1000, fee_rate: 0, min_fee: 0 }] });
    }
    if (target.pathname === "/get-card") {
      assert.equal(target.searchParams.get("amount"), "5.25");
      return new Response(null, { status: 402, headers: { "payment-required": Buffer.from(JSON.stringify({
        x402Version: 2, resource: { url }, accepts: [{
          scheme: "exact", network: LASO_SOLANA_NETWORK, asset: LASO_SOLANA_USDC, amount: "5250000",
          payTo, maxTimeoutSeconds: 300, extra: { feePayer: sponsor },
        }],
      })).toString("base64") } });
    }
    assert.equal(target.href, "https://1click.chaindefuser.com/v0/quote");
    const next = JSON.parse(options.body);
    assert.equal(next.dry, true);
    assert.equal(next.amount, "5250000");
    return Response.json({ quoteRequest: next,
      quote: { ...body.quote, amountOut: next.amount, minAmountOut: next.amount } });
  },
});
assert.deepEqual(hosts, ["laso.finance", "laso.finance", "1click.chaindefuser.com"]);
assert.equal(combined.paymentUsdcAtomic, "5250000");
assert.equal(combined.faceCents, 525);
assert.equal(combined.validUntil, time + 60_000);
assert.equal(combined.kind, "estimate");
assert.equal(combined.depositAddress, undefined);

const payer = nearBase58(new Uint8Array(32).fill(7));
const account = nearBase58(new Uint8Array(32).fill(8));
const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const info = { owner: payer, mint: LASO_SOLANA_USDC, state: 'initialized', isNative: false,
  tokenAmount: { amount: '5250000', decimals: 6 } };
const token = (accountInfo) => ({ owner: tokenProgram, executable: false,
  data: { program: 'spl-token', parsed: { type: 'account', info: accountInfo } } });
const readBalance = (value, hash = genesis) => readCardUsdcBalance({ payer,
  deriveAssociatedTokenAddress: (terms) => {
    assert.deepEqual(terms, { owner: payer, mint: LASO_SOLANA_USDC, tokenProgram });
    return account;
  }, rpc: (method, params) => {
    if (method === 'getGenesisHash') return hash;
    assert.equal(method, 'getAccountInfo');
    assert.deepEqual(params, [account, { commitment: 'finalized', encoding: 'jsonParsed' }]);
    return { context: { slot: 55 }, ...(value !== undefined ? { value } : {}) };
  },
});
assert.deepEqual(await readBalance(token(info)), { payer, account, slot: 55, initialized: true, availableUsdcAtomic: '5250000' });
assert.deepEqual(await readBalance(null), { payer, account, slot: 55, initialized: false, availableUsdcAtomic: '0' });
await assert.rejects(readBalance(undefined), /could not confirm/i);
await assert.rejects(readBalance(token(info), 'other-genesis'), /Solana Mainnet/);
for (const override of [{ owner: payTo }, { mint: sponsor }, { state: 'frozen' },
  { tokenAmount: { amount: '5250000', decimals: 9 } }]) {
  await assert.rejects(readBalance(token({ ...info, ...override })), /could not be verified/);
}
console.log("Card funding: dry exact-output estimates, privacy boundary and altered terms passed.");
