// Internal Laso transport for the reloadable product. The caller owns the wallet
// authorization, durable dispatch claim and any state transitions.
import { base64Bytes, isAddress, isSignature } from "../../web/sol/plain/guard.js";
import { LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from "./laso-card-quotes.js";

export const LASO_RELOADABLE_TOP_UP = "reloadable_card_top_up";
export const LASO_TOP_UP_LIMITS = Object.freeze({ minCents: 500, maxCents: 1_000_000 });
const ORIGIN = "https://laso.finance";
const TOP_UP = ORIGIN + "/fund-card-balance";
const ISSUER_STATUS = ORIGIN + "/get-card-issuer-status";
const HISTORY = ORIGIN + "/list-card-transactions?limit=20";
const SETUP = ORIGIN + "/agent/dashboard/verified/card";
const MAX_BODY_BYTES = 256 * 1024;
const MAX_MATCHES = 8;
const DEADLINE_MS = 7_500;
const SIGNED_MESSAGE_OFFSET = 129;
const REF = /^[a-z0-9:_-]{1,160}$/i;
const BEARER = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const BASE_ADDRESS = /^0x[0-9a-f]{40}$/i;
const LINK_STATUS = new Set(["not_started", "code_sent", "linked", "kyc_required"]);
const PAYMENT_STATUS = new Set(["paid", "bridging", "delivered", "credited", "failed"]);
const ACCEPT_KEYS = new Set(["scheme", "network", "asset", "amount", "payTo", "maxTimeoutSeconds", "extra"]);
const EXTRA_KEYS = new Set(["feePayer", "recentBlockhash"]);
const NON_WALLET = new Set(["11111111111111111111111111111111", LASO_SOLANA_USDC,
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"]);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const ref = (value) => typeof value === "string" && REF.test(value);
const timestamp = (value) => Number.isSafeInteger(value) && value >= 0;
const validCents = (value) => Number.isSafeInteger(value)
  && value >= LASO_TOP_UP_LIMITS.minCents && value <= LASO_TOP_UP_LIMITS.maxCents;
const wallet = (value) => isAddress(value) && !NON_WALLET.has(value);
const validMessage = (value) => value instanceof Uint8Array
  && value.length > 0 && value.length <= 1232 - SIGNED_MESSAGE_OFFSET && value[0] === 0x80;

export class LasoReloadableTopUpError extends Error {
  constructor(code) {
    super("The Laso reloadable card service could not confirm this request.");
    this.name = "LasoReloadableTopUpError";
    this.code = code;
  }
}

const failure = (code) => new LasoReloadableTopUpError(code);
const discardBody = (response) => { if (response.body) void response.body.cancel().catch(() => {}); };

function topUpUrl(cents) {
  const whole = Math.floor(cents / 100), fraction = String(cents % 100).padStart(2, "0").replace(/0+$/, "");
  return TOP_UP + "?amount=" + whole + (fraction ? "." + fraction : "");
}

function usdCents(value) {
  const str = typeof value === "number" ? String(value) : value;
  if (typeof str !== "string" || !/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(str)) return null;
  const [whole, fraction = ""] = str.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function headerJson(value) {
  try {
    const bytes = base64Bytes(value);
    return bytes && JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch { return null; }
}

function usableParties(values) {
  return Array.isArray(values) && values.length > 0 && values.length <= 32 && Array.from(values).every(wallet);
}

function quoteTerms(header, payer, faceCents, payees, feePayers) {
  const body = headerJson(header), extensions = body?.extensions;
  const url = /^https:\/\/laso\.finance\/fund-card-balance\?amount=([0-9.]+)$/.exec(body?.resource?.url);
  if (!object(body) || body.x402Version !== 2 || !url || url[0] !== body.resource.url || usdCents(url[1]) !== faceCents
    || !Array.isArray(body.accepts) || !body.accepts.every(object)
    || (extensions !== undefined && (!object(extensions) || Object.keys(extensions).some((key) => key !== "bazaar")))) {
    throw failure("challenge");
  }
  const options = body.accepts.filter(({ network }) => network === LASO_SOLANA_NETWORK);
  if (options.length !== 1) throw failure("challenge");
  const [terms] = options;
  const { scheme, network, asset, amount, payTo, maxTimeoutSeconds, extra } = terms;
  if (Object.keys(terms).some((key) => !ACCEPT_KEYS.has(key)) || scheme !== "exact" || asset !== LASO_SOLANA_USDC
    || amount !== String(faceCents * 10_000) || !Number.isSafeInteger(maxTimeoutSeconds)
    || maxTimeoutSeconds < 1 || maxTimeoutSeconds > 300 || !object(extra)
    || Object.keys(extra).some((key) => !EXTRA_KEYS.has(key)) || !payees.has(payTo) || !feePayers.has(extra.feePayer)
    || new Set([payTo, payer, extra.feePayer]).size !== 3
    || (extra.recentBlockhash !== undefined && !isAddress(extra.recentBlockhash))) throw failure("challenge");
  return { scheme, network, asset, paymentUsdcAtomic: amount, payTo, feePayer: extra.feePayer, maxTimeoutSeconds,
    ...(extra.recentBlockhash === undefined ? {} : { recentBlockhash: extra.recentBlockhash }) };
}

async function readBody(response) {
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const declared = response.headers.get("content-length");
  if (contentType !== "application/json" || !response.body
    || (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_BODY_BYTES))) {
    discardBody(response);
    throw failure("response");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "", complete = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) throw failure("response");
      text += decoder.decode(value, { stream: true });
    }
    complete = true;
    const body = JSON.parse(text + decoder.decode());
    if (!object(body)) throw failure("response");
    return body;
  } catch { throw failure("response"); }
  finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function checkedDispatch(scope, order, proof, at, payees, feePayers) {
  const { faceCents, dispatchId, challenge, paymentUsdcAtomic } = order;
  if (order.state !== "dispatching" || order.ownerId !== scope.ownerId || order.payer !== scope.payer
    || !ref(order.id) || !ref(dispatchId) || !ref(challenge?.id) || !validCents(faceCents)
    || order.providerFeeUsdcAtomic !== "0" || paymentUsdcAtomic !== String(faceCents * 10_000)
    || challenge.amountUsdcAtomic !== paymentUsdcAtomic || !timestamp(at) || !timestamp(challenge.validUntil)
    || at >= challenge.validUntil || proof?.dispatchId !== dispatchId || proof.payer !== scope.payer
    || proof.challengeId !== challenge.id || !payees.has(challenge.payee) || !feePayers.has(challenge.feePayer)
    || new Set([scope.payer, challenge.payee, challenge.feePayer]).size !== 3
    || !validMessage(proof.transactionMessage)) return null;
  const url = topUpUrl(faceCents), envelope = headerJson(proof.paymentSignature), accepted = envelope?.accepted;
  const wire = base64Bytes(envelope?.payload?.transaction);
  if (proof.resourceUrl !== url || envelope?.resource?.url !== url || envelope.x402Version !== 2
    || accepted?.scheme !== "exact" || accepted.network !== LASO_SOLANA_NETWORK
    || accepted.asset !== LASO_SOLANA_USDC || accepted.amount !== paymentUsdcAtomic
    || accepted.payTo !== challenge.payee || accepted.extra?.feePayer !== challenge.feePayer
    || wire?.[0] !== 2 || wire.length !== SIGNED_MESSAGE_OFFSET + proof.transactionMessage.length
    || !proof.transactionMessage.every((byte, index) => wire[SIGNED_MESSAGE_OFFSET + index] === byte)) return null;
  return url;
}

export function createLasoReloadableTopUp({ ownership, credentials, verifyFinalizedPayment, payToAllowlist,
  feePayerAllowlist, fetchFn = fetch, now = Date.now } = {}) {
  if (typeof ownership?.getLink !== "function" || typeof credentials?.readForService !== "function"
    || typeof verifyFinalizedPayment !== "function" || typeof fetchFn !== "function" || typeof now !== "function"
    || !usableParties(payToAllowlist) || !usableParties(feePayerAllowlist)) throw failure("configuration");
  const payees = new Set(payToAllowlist), feePayers = new Set(feePayerAllowlist);

  async function authorize(session, expected) {
    const { ownerId, sessionId } = session ?? {};
    if (!ref(ownerId) || !ref(sessionId) || (expected && expected.ownerId !== ownerId)) throw failure("scope");
    let link;
    try { link = await ownership.getLink(session); } catch { throw failure("scope"); }
    if (link?.ownerId !== ownerId || !wallet(link.payer) || (expected && expected.payer !== link.payer)) {
      throw failure("scope");
    }
    let pair;
    try { pair = await credentials.readForService(session, link.payer); } catch { throw failure("authentication"); }
    const at = now();
    if (!timestamp(at) || !timestamp(pair?.expiresAt) || pair.expiresAt <= at || typeof pair.idToken !== "string"
      || pair.idToken.length > 16_384 || !BEARER.test(pair.idToken)) throw failure("authentication");
    return { ownerId, payer: link.payer, authorization: "Bearer " + pair.idToken };
  }

  async function request(url, headers, status) {
    let response;
    try {
      response = await fetchFn(url, {
        method: "GET", redirect: "error", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(DEADLINE_MS), headers: { accept: "application/json", ...headers },
      });
    } catch { throw failure("unavailable"); }
    const age = response.headers.get("age");
    if (response.redirected || (response.url && response.url !== url) || response.status !== status
      || (age !== null && !/^0+$/.test(age))) {
      discardBody(response);
      throw failure(response.status === 401 ? "authentication" : "unavailable");
    }
    return response;
  }

  async function readIssuer(scope) {
    const body = await readBody(await request(ISSUER_STATUS, { authorization: scope.authorization }, 200));
    if (!LINK_STATUS.has(body.status)) throw failure("response");
    return Object.freeze({ status: body.status, ...(body.status === "linked" ? {} : { setupUrl: SETUP }) });
  }

  return Object.freeze({
    async readIssuerStatus(session) {
      return readIssuer(await authorize(session));
    },

    async quote(session, faceCents) {
      if (!validCents(faceCents)) throw failure("amount");
      const scope = await authorize(session);
      if ((await readIssuer(scope)).status !== "linked") throw failure("issuer_link_required");
      const resourceUrl = topUpUrl(faceCents), startedAt = now();
      if (!timestamp(startedAt)) throw failure("challenge");
      const response = await request(resourceUrl, {}, 402);
      discardBody(response);
      const terms = quoteTerms(response.headers.get("payment-required"), scope.payer, faceCents, payees, feePayers);
      const validUntil = startedAt + terms.maxTimeoutSeconds * 1_000, checkedAt = now();
      if (!timestamp(validUntil) || !timestamp(checkedAt) || checkedAt < startedAt || checkedAt >= validUntil) {
        throw failure("challenge");
      }
      return Object.freeze({ x402Version: 2, product: LASO_RELOADABLE_TOP_UP, faceCents, providerFeeUsdcAtomic: "0",
        resourceUrl, ...terms, validUntil });
    },

    // A paid acknowledgement only locates the issuer history entry. The order
    // may remain uncertain even if the request succeeded and the response was lost.
    async sendTopUp(session, { order, proof } = {}) {
      const notSent = Object.freeze({ status: "notSent" });
      if (!object(order)) return notSent;
      let scope, url;
      try {
        scope = await authorize(session, order);
        url = checkedDispatch(scope, order, proof, now(), payees, feePayers);
      } catch { return notSent; }
      if (!url) return notSent;
      try {
        const response = await request(url, { "PAYMENT-SIGNATURE": proof.paymentSignature }, 200);
        const receipt = headerJson(response.headers.get("payment-response"));
        if (receipt?.success !== true || receipt.network !== LASO_SOLANA_NETWORK || !isSignature(receipt.transaction)
          || (receipt.payer !== undefined && receipt.payer !== scope.payer)) {
          discardBody(response);
          return null;
        }
        const body = await readBody(response);
        if (!ref(body.top_up_id) || body.status !== "paid" || body.network !== "base" || body.asset !== "USDC"
          || body.payment_network !== "solana" || !BASE_ADDRESS.test(body.deposit_address)
          || usdCents(body.funded_usd) !== order.faceCents) return null;
        return Object.freeze({ topUpId: body.top_up_id, paymentSignature: receipt.transaction });
      } catch { return null; }
    },

    // The proof comes from the persisted, wallet-verified dispatch. Without an
    // acknowledgement, the finalized message can still identify a history row.
    async readTopUp(session, expected) {
      const { faceCents, paymentSignature, topUpId, proof } = expected ?? {};
      if (!validCents(faceCents) || !validMessage(proof?.transactionMessage)
        || (paymentSignature !== undefined && !isSignature(paymentSignature))
        || (topUpId !== undefined && !ref(topUpId))) throw failure("scope");
      const scope = await authorize(session, expected);
      if (proof.payer !== undefined && proof.payer !== scope.payer) throw failure("scope");
      const body = await readBody(await request(HISTORY, { authorization: scope.authorization }, 200));
      if (!Array.isArray(body.top_ups)) throw failure("response");
      const candidates = body.top_ups.filter((row) => object(row)
        && (paymentSignature !== undefined ? row.payment_transaction_hash === paymentSignature
          : row.payer_address === scope.payer && usdCents(row.amount) === faceCents && isSignature(row.payment_transaction_hash)));
      if (candidates.length === 0 || candidates.length > MAX_MATCHES) return null;
      let matched = null;
      for (const row of candidates) {
        const signature = row.payment_transaction_hash;
        if (await verifyFinalizedPayment({ signature, proof }) !== true) continue;
        if (matched || row.payer_address !== scope.payer || row.payment_network !== "solana" || usdCents(row.amount) !== faceCents
          || !ref(row.top_up_id) || (topUpId !== undefined && row.top_up_id !== topUpId) || !PAYMENT_STATUS.has(row.status)) return null;
        matched = Object.freeze({ status: row.status, topUpId: row.top_up_id, paymentSignature: signature, faceCents });
      }
      return matched;
    },
  });
}
