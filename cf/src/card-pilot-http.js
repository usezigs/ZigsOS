import { cardAccountLinkMessage, isCardAccountToken, validCardAccountAudience } from "../../web/card-account-link.js";
import { CARD_LIMITS, planCardFunding } from "../../web/cards-order.js";
import { isAddress, isSignature } from "../../web/sol/plain/guard.js";
import { LASO_CARD_PRODUCT, LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from "./laso-card-quotes.js";

import { LASO_TOP_UP_LIMITS } from "./laso-reloadable-topup.js";

const BASE = "/api/cards/pilot";
const REF = /^[a-z0-9:_-]{1,160}$/i;
const LINK_SIGNATURE = /^[A-Za-z0-9_-]{85}[AQgw]$/;
const JSON_TYPE = /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const CARD_ID = /^[a-z0-9_-]{1,128}$/i;
const EXPIRY = /^(?:0[1-9]|1[0-2])\/\d{2}$/;
const DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const LASO_AUTH = "https://laso.finance/auth";
const ORDER_STATES = new Set(["funded", "paymentReview", "dispatching", "uncertain", "issuing", "ready", "credit", "cancelled"]);
const CARD_DISPLAY_STATES = new Set(["ready", "depleted", "expired"]);
const ORDER_TERMS = ["faceCents", "paymentUsdcAtomic", "providerFeeUsdcAtomic"];
const ERRORS = Object.freeze({
  invalid_request: 400,
  unauthenticated: 401,
  ineligible: 403,
  invalid_origin: 403,
  not_found: 404,
  method_not_allowed: 405,
  link_required: 409,
  issuer_connection_required: 409,
  order_locked: 409,
  insufficient_usdc: 409,
  review_required: 409,
  body_too_large: 413,
  unsupported_media_type: 415,
  temporarily_unavailable: 503,
});

const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const matches = (value, pattern) => typeof value === "string" && pattern.test(value);
const reference = (value) => matches(value, REF);
const time = (value) => Number.isSafeInteger(value) && value > 0;
const faceValue = (value) => Number.isInteger(value) && value >= CARD_LIMITS.minCents && value <= CARD_LIMITS.maxCents;
const proofHeader = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max && BASE64.test(value);
const pick = (value, keys) => Object.fromEntries(keys.map((key) => [key, value[key]]));

// Service handlers can raise a fixed public error. Never forward provider error messages or responses.
export class CardPilotHttpError extends Error {
  constructor(code) {
    super("Card pilot request failed.");
    this.code = Object.hasOwn(ERRORS, code) ? code : "temporarily_unavailable";
  }
}

function response(status, body, headers = {}) {
  return Response.json(body, { status, headers: {
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    ...headers,
  } });
}

function errorResponse(code, headers) {
  return response(ERRORS[code], { error: code }, headers);
}

function requireResult(condition) {
  if (!condition) throw new CardPilotHttpError("temporarily_unavailable");
}

async function checkedBody(request, fields, limit) {
  const type = request.headers.get("content-type");
  const encoding = request.headers.get("content-encoding");
  if (!matches(type, JSON_TYPE) || (encoding !== null && encoding.toLowerCase() !== "identity")) {
    throw new CardPilotHttpError("unsupported_media_type");
  }
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) {
    throw new CardPilotHttpError("body_too_large");
  }
  if (!request.body) throw new CardPilotHttpError("invalid_request");

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let json = "";
  let complete = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new CardPilotHttpError("body_too_large");
      json += decoder.decode(value, { stream: true });
    }
    complete = true;
    const input = JSON.parse(json + decoder.decode());
    if (!object(input) || Object.keys(input).length !== Object.keys(fields).length
      || Object.entries(fields).some(([key, validate]) => !Object.hasOwn(input, key) || !validate(input[key]))) {
      throw new CardPilotHttpError("invalid_request");
    }
    return input;
  } catch (error) {
    if (error instanceof CardPilotHttpError) throw error;
    throw new CardPilotHttpError("invalid_request");
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function publicBootstrap(value, context) {
  requireResult(object(value) && (value.payer === null || isAddress(value.payer))
    && typeof value.issuerConnected === "boolean" && (!value.issuerConnected || value.payer !== null));
  const result = { payer: value.payer, issuerConnected: value.issuerConnected };
  if (value.order === undefined || value.order === null) return result;
  requireResult(value.order.payer === value.payer);
  return { ...result, order: publicOrder(value.order, context) };
}

function publicLinkChallenge(value, { payer, origin }) {
  requireResult(object(value) && value.payer === payer && value.audience === origin);
  const challenge = pick(value, ["audience", "binding", "payer", "nonce", "expiresAt"]);
  cardAccountLinkMessage(challenge);
  return challenge;
}

function publicLink(value, { session }) {
  requireResult(object(value) && value.ownerId === session.ownerId && isAddress(value.payer) && time(value.linkedAt));
  return pick(value, ["payer", "linkedAt"]);
}

function publicIssuerChallenge(value) {
  const { challenge, expiresAt } = value ?? {};
  const info = challenge?.info;
  const chain = challenge?.supportedChains?.[0];
  requireResult(object(info) && time(expiresAt) && info.domain === "laso.finance" && info.uri === LASO_AUTH
    && info.version === "1" && info.statement === "Sign in to Laso Finance" && matches(info.nonce, /^[a-z0-9]{8,128}$/i)
    && matches(info.issuedAt, DATE) && matches(info.expirationTime, DATE)
    && Date.parse(info.issuedAt) < expiresAt && Date.parse(info.expirationTime) === expiresAt
    && Array.isArray(info.resources) && info.resources.length === 1 && info.resources[0] === LASO_AUTH
    && Array.isArray(challenge.supportedChains) && challenge.supportedChains.length === 1
    && chain?.chainId === LASO_SOLANA_NETWORK && chain.type === "ed25519");
  return { expiresAt, challenge: {
    info: { ...pick(info, ["domain", "uri", "version", "statement", "nonce", "issuedAt", "expirationTime"]), resources: [LASO_AUTH] },
    supportedChains: [{ chainId: LASO_SOLANA_NETWORK, type: "ed25519" }],
  } };
}

function publicIssuerConnection(value) {
  requireResult(object(value) && time(value.expiresAt));
  return { issuerConnected: true, expiresAt: value.expiresAt };
}

function publicOrder(value, { session, orderId, faceCents }) {
  requireResult(object(value) && value.ownerId === session.ownerId && reference(value.id)
    && (orderId === undefined || value.id === orderId) && (faceCents === undefined || value.faceCents === faceCents)
    && isAddress(value.payer) && ORDER_STATES.has(value.state) && time(value.validUntil)
    && faceValue(value.faceCents) && value.providerFeeUsdcAtomic === "0"
    && value.paymentUsdcAtomic === String(value.faceCents * 10_000)
    && value.minimumOutUsdcAtomic === "0" && value.fundingQuoteId === null
    && value.sourceLamports === "0" && value.networkFeeLamports === "0"
    && planCardFunding(value.paymentUsdcAtomic, value.openingUsdcAtomic).shortfallUsdcAtomic === "0");

  const order = pick(value, ["id", "payer", "state", "validUntil", "openingUsdcAtomic", ...ORDER_TERMS]);
  if (!value.challenge) {
    requireResult(value.state === "funded" || value.state === "cancelled");
    return order;
  }
  const { id, payee, feePayer, amountUsdcAtomic, validUntil } = value.challenge;
  requireResult(reference(id) && [payee, feePayer].every(isAddress) && new Set([order.payer, payee, feePayer]).size === 3
    && amountUsdcAtomic === order.paymentUsdcAtomic && time(validUntil));
  return { ...order, challenge: { id, payee, feePayer, amountUsdcAtomic, validUntil } };
}

function publicApproval(value, order) {
  requireResult(object(value) && order.state === "paymentReview" && order.challenge
    && ORDER_TERMS.every((key) => value[key] === order[key])
    && value.product === LASO_CARD_PRODUCT && value.x402Version === 2 && value.scheme === "exact"
    && value.network === LASO_SOLANA_NETWORK && value.asset === LASO_SOLANA_USDC
    && value.payTo === order.challenge.payee && value.feePayer === order.challenge.feePayer
    && value.validUntil === order.challenge.validUntil
    && value.resourceUrl === `https://laso.finance/get-card?amount=${(order.faceCents / 100).toFixed(2).replace(/\.?0+$/, "")}`
    && Number.isInteger(value.maxTimeoutSeconds) && value.maxTimeoutSeconds >= 1 && value.maxTimeoutSeconds <= 300
    && (value.recentBlockhash === undefined || isAddress(value.recentBlockhash)));
  return pick(value, [...ORDER_TERMS, "product", "x402Version", "scheme", "network", "asset", "payTo",
    "feePayer", "validUntil", "resourceUrl", "maxTimeoutSeconds", "recentBlockhash"]);
}

export function projectCardPilotOrderResult(value, context) {
  requireResult(object(value));
  const order = publicOrder(value.order, context);
  return value.approval === undefined ? { order } : { order, approval: publicApproval(value.approval, order) };
}

function publicReconciliation(value, context) {
  const result = projectCardPilotOrderResult(value, context);
  const observation = value.chainPayment;
  if (observation === undefined) return result;
  requireResult(result.order.state === "uncertain" && reference(value.order.dispatchId)
    && !value.order.settlementRef && !value.order.issuerCardId && !value.order.creditRef
    && isSignature(observation?.signature) && Number.isSafeInteger(observation.slot) && observation.slot > 0);
  return { order: result.order, chainPayment: pick(observation, ["signature", "slot"]) };
}

function publicReview(value, context) {
  requireResult(value?.approval !== undefined);
  return projectCardPilotOrderResult(value, context);
}

function publicQuote(value, context) {
  if (value?.state !== "needsUsdc") return projectCardPilotOrderResult(value, context);
  const { availableUsdcAtomic, shortfallUsdcAtomic, paymentUsdcAtomic, receive } = value;
  requireResult(paymentUsdcAtomic === String(context.faceCents * 10_000));
  const funding = planCardFunding(paymentUsdcAtomic, availableUsdcAtomic);
  requireResult(shortfallUsdcAtomic === funding.shortfallUsdcAtomic && shortfallUsdcAtomic !== "0");
  requireResult(object(receive) && isAddress(receive.payer) && isAddress(receive.tokenAccount)
    && receive.payer !== receive.tokenAccount && typeof receive.accountInitialized === "boolean"
    && (receive.accountInitialized || availableUsdcAtomic === "0"));
  return { state: "needsUsdc", ...funding, paymentUsdcAtomic, receive: {
    network: LASO_SOLANA_NETWORK, mint: LASO_SOLANA_USDC,
    ...pick(receive, ["payer", "tokenAccount", "accountInitialized"]),
  } };
}

function publicCard(value) {
  requireResult(object(value) && matches(value.id, CARD_ID) && time(value.observedAt));
  const { status, displayState, observedAt } = value;
  if (status === "pending" && displayState === "pending") return { status, displayState, observedAt };
  requireResult(status === "ready" && CARD_DISPLAY_STATES.has(displayState) && matches(value.lastFour, /^\d{4}$/)
    && matches(value.expiry, EXPIRY) && Number.isSafeInteger(value.balanceCents) && value.balanceCents >= 0
    && value.balanceCents <= CARD_LIMITS.maxCents
    && (value.balanceAsOf === undefined || (time(value.balanceAsOf) && value.balanceAsOf <= observedAt)));
  return pick(value, ["status", "displayState", "observedAt", "lastFour", "expiry", "balanceCents", "balanceAsOf"]);
}

function publicInventory(value, { session }) {
  requireResult(Array.isArray(value?.items) && value.items.length <= 20
    && (value.cursor === undefined || (reference(value.cursor) && value.cursor === value.items.at(-1)?.id)));
  const items = value.items.map((item) => {
    const order = publicOrder(item, { session });
    requireResult(order.state === "ready" && matches(item.card?.lastFour, /^\d{4}$/) && matches(item.card?.expiry, EXPIRY));
    return { orderId: order.id, faceCents: order.faceCents, lastFour: item.card.lastFour, expiry: item.card.expiry };
  });
  return { items, ...(value.cursor === undefined ? {} : { cursor: value.cursor }) };
}

const orderPath = (suffix = "") => new RegExp(`^/orders/((?:[A-Za-z0-9:_-]|%3A){1,160})${suffix}$`);

const reloadableAmount = (cents) => Number.isSafeInteger(cents)
  && cents >= LASO_TOP_UP_LIMITS.minCents && cents <= LASO_TOP_UP_LIMITS.maxCents;
const RELOADABLE_STATES = new Set(["needsFunding", "awaitingWithdrawal", "funded", "paymentReview",
  "dispatching", "uncertain", "deliveryPending", "credited", "issuerCredit", "cancelled"]);
const DELIVERY_STATES = new Set(["acknowledged", "paid", "bridging", "delivered", "credited", "failed"]);
const ISSUANCE_STATES = new Set(["unavailable", "notStarted", "pending", "expired", "ready"]);

function publicReloadable(value, context) {
  const { order, issuance, quote } = value;
  const bootstrap = Object.hasOwn(value, "payer");
  requireResult(ISSUANCE_STATES.has(issuance?.state)
    && (issuance.state === "unavailable" || (order?.state === "credited" && order.delivery === "credited"))
    && (issuance.state !== "ready" || matches(issuance.cardId, CARD_ID))
    && (!bootstrap || ((value.payer === null || isAddress(value.payer))
      && typeof value.issuerConnected === "boolean" && (value.payer !== null || (!order && !value.issuerConnected)))));
  const result = {
    ...(bootstrap ? pick(value, ["payer", "issuerConnected"]) : {}),
    issuance: pick(issuance, issuance.state === "ready" ? ["state", "cardId"] : ["state"]),
  };
  if (!order && bootstrap) return result;
  const shortfall = order?.funding?.shortfallUsdcAtomic;
  requireResult(reference(order?.id) && isAddress(order.payer) && reloadableAmount(order.faceCents)
    && RELOADABLE_STATES.has(order.state) && (!order.delivery || DELIVERY_STATES.has(order.delivery))
    && (!bootstrap || order.payer === value.payer) && (!context.orderId || context.orderId === order.id)
    && (context.faceCents === undefined || context.faceCents === order.faceCents)
    && order.paymentUsdcAtomic === String(BigInt(order.faceCents) * 10_000n)
    && matches(shortfall, /^(?:0|[1-9][0-9]{0,19})$/) && BigInt(shortfall) <= BigInt(order.paymentUsdcAtomic));
  result.order = { ...pick(order, ["id", "payer", "state", "faceCents", "paymentUsdcAtomic", "delivery"]),
    shortfallUsdcAtomic: shortfall };
  if (quote) {
    requireResult(order.state === "paymentReview" && quote.network === LASO_SOLANA_NETWORK
      && quote.providerFeeUsdcAtomic === "0" && time(quote.validUntil));
    result.quote = pick(quote, ["validUntil", "network", "providerFeeUsdcAtomic"]);
  }
  return result;
}

const reloadableRoutes = [
  { path: "/reloadable", method: "GET", operation: "reloadableBootstrap" },
  { path: "/reloadable/orders", method: "POST", operation: "reloadableBegin", fields: { faceCents: reloadableAmount } },
  { path: /^\/reloadable\/orders\/([a-f0-9-]{36})\/review$/, method: "POST", operation: "reloadableReview", fields: {} },
  { path: /^\/reloadable\/orders\/([a-f0-9-]{36})\/reconcile$/, method: "POST", operation: "reloadableReconcile", fields: {} },
  { path: /^\/reloadable\/orders\/([a-f0-9-]{36})\/card$/, method: "POST", operation: "reloadableCreateCard", fields: {} },
].map((route) => ({ ...route, project: publicReloadable }));

const routes = [
  { path: "", method: "GET", operation: "bootstrap", project: publicBootstrap },
  { path: "/account/link/begin", method: "POST", operation: "beginLink", project: publicLinkChallenge, fields: { payer: isAddress } },
  { path: "/account/link/finish", method: "POST", operation: "finishLink", project: publicLink,
    fields: { nonce: isCardAccountToken, signature: (value) => matches(value, LINK_SIGNATURE) } },
  { path: "/issuer/connect/begin", method: "POST", operation: "beginIssuer", project: publicIssuerChallenge, fields: {}, optional: true },
  { path: "/issuer/connect/finish", method: "POST", operation: "finishIssuer", project: publicIssuerConnection,
    fields: { header: (value) => proofHeader(value, 4096) }, limit: 4608, optional: true },
  { path: "/orders", method: "POST", operation: "quoteOrder", project: publicQuote, fields: { faceCents: faceValue } },
  { path: orderPath(), method: "GET", operation: "readOrder", project: projectCardPilotOrderResult },
  { path: orderPath("/review"), method: "POST", operation: "reviewOrder", project: publicReview, fields: {} },
  { path: orderPath("/submit"), method: "POST", operation: "submitOrder", project: projectCardPilotOrderResult,
    fields: { challengeId: reference, envelope: (value) => proofHeader(value, 8192) }, limit: 8704 },
  { path: orderPath("/reconcile"), method: "POST", operation: "reconcileOrder",
    project: publicReconciliation, fields: {} },
  { path: orderPath("/cancel"), method: "POST", operation: "cancelOrder",
    project: projectCardPilotOrderResult, fields: {} },
  { path: "/cards", method: "GET", operation: "listCards", project: publicInventory },
  { path: /^\/cards\/before\/((?:[A-Za-z0-9:_-]|%3A){1,160})$/, method: "GET", operation: "listCards", project: publicInventory },
  { path: /^\/cards\/((?:[A-Za-z0-9:_-]|%3A){1,160})$/, method: "GET", operation: "readCard", project: publicCard },
];

function findRoute(path, available) {
  if (path !== BASE && !path.startsWith(`${BASE}/`)) return {};
  const suffix = path.slice(BASE.length);
  for (const route of available) {
    if (typeof route.path === "string") {
      if (suffix === route.path) return { route };
    } else {
      const match = route.path.exec(suffix);
      if (match) return { route, orderId: match[1].replaceAll("%3A", ":") };
    }
  }
  return {};
}

/**
 * This handler is only an HTTP boundary. The deployment must supply verified
 * owner sessions, eligibility, and handlers that recheck their resource scope.
 * Submit must verify the signed envelope and durable dispatch in that same scope.
 * Reconciliation must only observe existing payment attempts and apply their evidence.
 */
export function createCardPilotHttp(options = {}) {
  if (options.enabled !== true) return async () => errorResponse("not_found");
  const { origin, authenticate, checkEligibility, operations } = options;
  const issuer = typeof operations?.beginIssuer === "function" && typeof operations?.finishIssuer === "function";
  if (!validCardAccountAudience(origin) || typeof authenticate !== "function" || typeof checkEligibility !== "function"
    || routes.some(({ optional, operation }) => !optional && typeof operations?.[operation] !== "function")
    || (!issuer && (operations.beginIssuer !== undefined || operations.finishIssuer !== undefined))) {
    throw new Error("The card pilot needs an explicit origin, owner authentication, eligibility and operation handlers.");
  }
  const reloadable = origin === "https://staging.zigs.app"
    && reloadableRoutes.every(({ operation }) => typeof operations[operation] === "function");
  const available = [...routes.filter(({ optional }) => !optional || issuer), ...(reloadable ? reloadableRoutes : [])]
    .map((route) => ({ ...route, run: operations[route.operation] }));

  return async (request) => {
    try {
      const url = new URL(request.url);
      if (url.origin !== origin || url.search || url.hash) return errorResponse("not_found");
      const { route, orderId } = findRoute(url.pathname, available);
      if (!route) return errorResponse("not_found");
      if (request.method !== route.method) return errorResponse("method_not_allowed", { allow: route.method });

      const callerOrigin = request.headers.get("origin");
      const callerSite = request.headers.get("sec-fetch-site");
      if ((route.fields ? callerOrigin !== origin : callerOrigin !== null && callerOrigin !== origin)
        || (callerSite !== null && callerSite !== "same-origin" && (route.fields || callerSite !== "none"))) {
        return errorResponse("invalid_origin");
      }

      const verified = await authenticate(request);
      if (!reference(verified?.ownerId) || !reference(verified?.sessionId)) return errorResponse("unauthenticated");
      const session = Object.freeze({ ownerId: verified.ownerId, sessionId: verified.sessionId });
      if (await checkEligibility(session) !== true) return errorResponse("ineligible");

      const input = route.fields ? await checkedBody(request, route.fields, route.limit ?? 512) : {};
      const scope = Object.freeze({ session, ...(orderId === undefined ? {} : { orderId }), ...input });
      const result = await route.run(scope);
      if (result === null && orderId !== undefined) return errorResponse("not_found");
      return response(200, route.project(result, { ...scope, origin }));
    } catch (error) {
      const code = error instanceof CardPilotHttpError && Object.hasOwn(ERRORS, error.code)
        ? error.code : "temporarily_unavailable";
      return errorResponse(code);
    }
  };
}
