// Read-only Laso integration. Neither call authenticates a wallet or submits a payment.
import { keyOfBase58 } from "../../web/sol/docs.js";

export const LASO_CARD_PRODUCT = "usa_prepaid_card";
export const LASO_SOLANA_NETWORK = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
export const LASO_SOLANA_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const ORIGIN = "https://laso.finance";
const CARD_PATH = "/get-card";
const REQUEST_TIMEOUT_MS = 7_500;
const MAX_PRICING_BYTES = 64 * 1024;
const MAX_CHALLENGE_LENGTH = 16 * 1024;
const MAX_CHALLENGE_SECONDS = 300;
const MAX_USDC_ATOMIC = (1n << 64n) - 1n;
const ATOMIC_PER_CENT = 10_000n;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const REQUIREMENT_KEYS = new Set(["scheme", "network", "asset", "amount", "payTo", "maxTimeoutSeconds", "extra"]);
const NON_WALLET = new Set([
  "11111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  LASO_SOLANA_USDC,
]);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const address = (value) => keyOfBase58(value) !== null && !NON_WALLET.has(value);

export class LasoCardQuoteError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "LasoCardQuoteError";
    this.code = code;
  }
}

function invalidPricing() {
  return new LasoCardQuoteError("pricing_invalid", "Laso did not confirm the expected card pricing.");
}

function invalidChallenge() {
  return new LasoCardQuoteError("challenge_invalid", "Laso did not confirm the expected card payment terms.");
}

// Provider pricing is stated in USD decimals. Parse those as cents before comparing money.
function centsFromDecimal(text) {
  if (typeof text === "number") text = String(text);
  if (typeof text !== "string" || !/^(?:0|[1-9]\d{0,13})(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const cents = Number(whole + fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && BigInt(cents) * ATOMIC_PER_CENT <= MAX_USDC_ATOMIC ? cents : null;
}

export function normalizeLasoCardPricing(body) {
  if (!Array.isArray(body?.products)) throw invalidPricing();
  const products = body.products.filter((product) => product?.product === LASO_CARD_PRODUCT);
  if (products.length !== 1) throw invalidPricing();
  const item = products[0], { amount_currencies: currencies } = item;
  const minCents = centsFromDecimal(item.min_amount);
  const maxCents = centsFromDecimal(item.max_amount);
  // The supported product currently charges no provider fee. A pricing change requires
  // an explicit fee and rounding policy before requesting a corresponding payment quote.
  if (item.route !== CARD_PATH || !Array.isArray(currencies) || currencies.length !== 1
    || currencies[0] !== "USD" || minCents === null || minCents < 1 || maxCents === null
    || maxCents < minCents || item.fee_rate !== 0 || item.min_fee !== 0) throw invalidPricing();
  return Object.freeze({ product: LASO_CARD_PRODUCT, minCents, maxCents, providerFeeUsdcAtomic: "0" });
}

async function readPricingBody(response) {
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const declared = response.headers.get("content-length");
  if (contentType !== "application/json" || !response.body
    || (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_PRICING_BYTES))) {
    discardBody(response);
    throw invalidPricing();
  }
  const reader = response.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", size = 0, complete = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_PRICING_BYTES) throw invalidPricing();
      text += decoder.decode(value, { stream: true });
    }
    complete = true;
    return JSON.parse(text + decoder.decode());
  } catch {
    throw invalidPricing();
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function discardBody(response) {
  if (response.body) void response.body.cancel().catch(() => {});
}

async function unsignedGet(path, status, fetchFn, failure) {
  const url = ORIGIN + path;
  let response;
  try {
    response = await fetchFn(url, {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { accept: "application/json" },
    });
  } catch {
    throw failure();
  }
  if (response.redirected || (response.url && response.url !== url) || response.status !== status) {
    discardBody(response);
    throw failure();
  }
  return response;
}

export async function getLasoCardPricing({ fetchFn = fetch } = {}) {
  const response = await unsignedGet("/get-pricing", 200, fetchFn, invalidPricing);
  return normalizeLasoCardPricing(await readPricingBody(response));
}

function paymentAmount(faceCents, pricing) {
  if (pricing?.product !== LASO_CARD_PRODUCT || pricing.providerFeeUsdcAtomic !== "0"
    || !Number.isSafeInteger(pricing.minCents) || pricing.minCents < 1
    || !Number.isSafeInteger(pricing.maxCents) || pricing.maxCents < pricing.minCents) {
    throw invalidPricing();
  }
  if (!Number.isSafeInteger(faceCents) || faceCents < pricing.minCents || faceCents > pricing.maxCents) {
    throw new LasoCardQuoteError("amount_out_of_range", "Enter a card amount within the quoted limits.");
  }
  const amount = BigInt(faceCents) * ATOMIC_PER_CENT;
  if (amount > MAX_USDC_ATOMIC) throw invalidPricing();
  return amount.toString();
}

function cardPath(faceCents) {
  const whole = Math.floor(faceCents / 100);
  const fraction = String(faceCents % 100).padStart(2, "0").replace(/0+$/, "");
  return CARD_PATH + "?amount=" + whole + (fraction ? "." + fraction : "");
}

function allowlist(values) {
  if (!Array.isArray(values) || !values.length || values.length > 32
    || !Array.from(values).every(address)) {
    throw new LasoCardQuoteError("party_policy_missing", "Laso payment addresses are not configured.");
  }
  return new Set(values);
}

function decodeChallenge(header) {
  if (typeof header !== "string" || header.length === 0 || header.length > MAX_CHALLENGE_LENGTH
    || !BASE64.test(header)) throw invalidChallenge();
  try {
    const bytes = Uint8Array.from(atob(header), (character) => character.charCodeAt(0));
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw invalidChallenge();
  }
}

function resourceMatches(resource, faceCents) {
  if (!object(resource) || typeof resource.url !== "string") return false;
  const match = /^https:\/\/laso\.finance\/get-card\?amount=([0-9.]+)$/.exec(resource.url);
  return !!match && match[0] === resource.url && centsFromDecimal(match[1]) === faceCents;
}

function paymentRequirements(header, faceCents, expectedAmount, payTo, feePayers) {
  const body = decodeChallenge(header);
  const extensions = body?.extensions;
  // Discovery metadata is unused. Other extensions can change the payment contract.
  if (!object(body) || body.x402Version !== 2 || !resourceMatches(body.resource, faceCents)
    || !Array.isArray(body.accepts) || body.accepts.some((option) => !object(option))
    || (extensions !== undefined && (!object(extensions)
      || Object.keys(extensions).some((key) => key !== "bazaar")))) throw invalidChallenge();
  const solana = body.accepts.filter((option) => option.network === LASO_SOLANA_NETWORK);
  if (solana.length !== 1) throw invalidChallenge();
  const terms = solana[0], { extra, maxTimeoutSeconds } = terms;
  if (Object.keys(terms).some((key) => !REQUIREMENT_KEYS.has(key))
    || terms.scheme !== "exact" || terms.asset !== LASO_SOLANA_USDC || terms.amount !== expectedAmount
    || !address(terms.payTo) || !Number.isInteger(maxTimeoutSeconds)
    || maxTimeoutSeconds < 1 || maxTimeoutSeconds > MAX_CHALLENGE_SECONDS
    || !object(extra) || Object.keys(extra).some((key) => key !== "feePayer" && key !== "recentBlockhash")
    || !address(extra.feePayer)
    || (extra.recentBlockhash !== undefined && keyOfBase58(extra.recentBlockhash) === null)) {
    throw invalidChallenge();
  }
  if (!payTo.has(terms.payTo) || !feePayers.has(extra.feePayer)) {
    throw new LasoCardQuoteError("party_not_allowed", "Laso returned an unapproved payment address.");
  }
  return {
    scheme: "exact",
    network: LASO_SOLANA_NETWORK,
    asset: LASO_SOLANA_USDC,
    paymentUsdcAtomic: expectedAmount,
    payTo: terms.payTo,
    feePayer: extra.feePayer,
    ...(extra.recentBlockhash === undefined ? {} : { recentBlockhash: extra.recentBlockhash }),
    maxTimeoutSeconds,
  };
}

/**
 * Get fresh unsigned terms from the pinned resource. The result is for review only.
 * It contains no payment proof and cannot authorize a wallet or serve as settlement evidence.
 */
export async function getLasoUnsignedCardQuote(faceCents, {
  pricing, payToAllowlist, feePayerAllowlist, fetchFn = fetch, now = Date.now,
} = {}) {
  const expectedAmount = paymentAmount(faceCents, pricing);
  const payTo = allowlist(payToAllowlist), feePayers = allowlist(feePayerAllowlist);
  const path = cardPath(faceCents);
  // Count the provider's window from the start of the request so latency never extends it.
  const startedAt = now();
  if (!Number.isSafeInteger(startedAt) || startedAt < 0) throw invalidChallenge();
  const response = await unsignedGet(path, 402, fetchFn, invalidChallenge);
  discardBody(response);
  const age = response.headers.get("age");
  if (age !== null && !/^0+$/.test(age)) throw invalidChallenge();
  const terms = paymentRequirements(response.headers.get("payment-required"),
    faceCents, expectedAmount, payTo, feePayers);
  const validUntil = startedAt + terms.maxTimeoutSeconds * 1_000;
  const checkedAt = now();
  if (!Number.isSafeInteger(validUntil) || !Number.isSafeInteger(checkedAt)
    || checkedAt < startedAt || checkedAt >= validUntil) throw invalidChallenge();
  return Object.freeze({
    x402Version: 2,
    product: LASO_CARD_PRODUCT,
    faceCents,
    providerFeeUsdcAtomic: "0",
    resourceUrl: ORIGIN + path,
    ...terms,
    validUntil,
  });
}
