// Read-only exact-output estimates for funding a card. Never allocate a deposit or accept
// a customer address here. The withdrawal leg needs a separately verified live quote.
import { SWAP_ASSETS, SWAP_SLIPPAGES } from "../../web/swap-model.js";
import { getLasoCardPricing, getLasoUnsignedCardQuote } from "./laso-card-quotes.js";

const ORIGIN = "https://1click.chaindefuser.com/v0/quote";
const SOL = SWAP_ASSETS.find((asset) => asset.key === "sol").id;
const ZEC = SWAP_ASSETS.find((asset) => asset.key === "zec").id;
const USDC = SWAP_ASSETS.find((asset) => asset.key === "usdc").id;
const SOL_SAMPLE = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
// Same transparent test address used in the Zcash quote checks. Dry runs never fund it.
const ZEC_SAMPLE = "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs";
const SOURCES = new Map([
  ["sol", { id: SOL, refundTo: SOL_SAMPLE }],
  ["zec", { id: ZEC, refundTo: ZEC_SAMPLE, confidentiality: "public" }],
]);
const MAX_ATOMIC = (1n << 64n) - 1n;
const MAX_BODY = 24_576;

function positiveAtomic(value) {
  return typeof value === "string" && /^[1-9]\d{0,19}$/.test(value)
    && BigInt(value) <= MAX_ATOMIC;
}

export function cardFundingEstimateRequest({ paymentUsdcAtomic, slippageBps, source = "sol" }, now = Date.now()) {
  const origin = SOURCES.get(source);
  if (!origin || !positiveAtomic(paymentUsdcAtomic) || !SWAP_SLIPPAGES.includes(slippageBps)
    || !Number.isFinite(now)) throw new Error("The card funding estimate terms are invalid.");
  return {
    dry: true,
    swapType: "EXACT_OUTPUT",
    slippageTolerance: slippageBps,
    originAsset: origin.id,
    depositType: "ORIGIN_CHAIN",
    destinationAsset: USDC,
    amount: paymentUsdcAtomic,
    recipient: SOL_SAMPLE,
    recipientType: "DESTINATION_CHAIN",
    refundTo: origin.refundTo,
    refundType: "ORIGIN_CHAIN",
    deadline: new Date(now + 6 * 60 * 60_000).toISOString(),
    ...(origin.confidentiality && { confidentiality: origin.confidentiality }),
  };
}

export function readCardFundingEstimate(body, request, observedAt = Date.now()) {
  const { quoteRequest: echoed, quote } = body ?? {};
  const source = request?.originAsset === SOL ? SOURCES.get("sol")
    : request?.originAsset === ZEC ? SOURCES.get("zec") : null;
  if (request?.dry !== true || request.swapType !== "EXACT_OUTPUT"
    || !source || request.destinationAsset !== USDC
    || !positiveAtomic(request.amount) || !SWAP_SLIPPAGES.includes(request.slippageTolerance)
    || request.recipient !== SOL_SAMPLE || request.refundTo !== source.refundTo
    || request.confidentiality !== source.confidentiality
    || request.depositType !== "ORIGIN_CHAIN" || request.refundType !== "ORIGIN_CHAIN"
    || request.recipientType !== "DESTINATION_CHAIN"
    || !Object.entries(request).every(([key, value]) => echoed?.[key] === value)
    || quote?.depositAddress != null || quote?.depositMemo != null
    || (quote?.chainDepositAddresses != null
      && (!Array.isArray(quote.chainDepositAddresses) || quote.chainDepositAddresses.length !== 0))
    || !positiveAtomic(quote?.amountIn) || !positiveAtomic(quote.minAmountIn)
    || BigInt(quote.minAmountIn) > BigInt(quote.amountIn)
    || quote.amountOut !== request.amount || quote.minAmountOut !== request.amount
    || !Number.isFinite(observedAt)) {
    throw new Error("NEAR Intents did not confirm the exact USDC funding estimate.");
  }
  return Object.freeze({
    kind: "estimate",
    ...(source.id === ZEC ? { maximumZecZatoshi: quote.amountIn, minimumZecZatoshi: quote.minAmountIn }
      : { maximumSolLamports: quote.amountIn, minimumSolLamports: quote.minAmountIn }),
    paymentUsdcAtomic: quote.amountOut,
    slippageBps: request.slippageTolerance,
    observedAt,
  });
}

async function boundedJson(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The funding estimate is empty.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, json = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(json + decoder.decode());
      size += value.byteLength;
      if (size > MAX_BODY) throw new Error("The funding estimate is too large.");
      json += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** No live route is registered by this adapter. Call only from a trusted service. */
export async function quoteCardFunding(input, {
  partnerKey, fetchFn = fetch, now = Date.now,
} = {}) {
  if (typeof partnerKey !== "string" || !partnerKey.trim()) {
    throw new Error("NEAR Intents partner access is required for card funding estimates.");
  }
  const request = cardFundingEstimateRequest(input, now());
  const response = await fetchFn(ORIGIN, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/json", accept: "application/json", "x-api-key": partnerKey },
    body: JSON.stringify(request),
  }).catch(() => null);
  if (!response?.ok || response.redirected) {
    throw new Error("NEAR Intents could not quote the card's exact USDC amount.");
  }
  const body = await boundedJson(response).catch(() => null);
  return readCardFundingEstimate(body, request, now());
}

/** Compose the provider reads without giving an estimate the shape of a funding approval. */
export async function estimatePrivateCard({ faceCents, slippageBps, source }, policy) {
  const { partnerKey, payToAllowlist, feePayerAllowlist, fetchFn = fetch, now = Date.now } = policy;
  if (typeof partnerKey !== "string" || !partnerKey.trim()) {
    throw new Error("NEAR Intents partner access is required for card funding estimates.");
  }
  const pricing = await getLasoCardPricing({ fetchFn });
  const payment = await getLasoUnsignedCardQuote(faceCents, {
    pricing, payToAllowlist, feePayerAllowlist, fetchFn, now,
  });
  const funding = await quoteCardFunding({
    paymentUsdcAtomic: payment.paymentUsdcAtomic, slippageBps, source,
  }, { partnerKey, fetchFn, now });
  if (funding.observedAt >= payment.validUntil) {
    throw new Error("The card price expired while estimating funding.");
  }
  return Object.freeze({
    ...funding, faceCents, providerFeeUsdcAtomic: payment.providerFeeUsdcAtomic,
    validUntil: Math.min(payment.validUntil, funding.observedAt + 60_000),
  });
}
