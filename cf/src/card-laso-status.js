// Internal card status transport. The route must supply an authenticated session and a
// trusted resolver for card IDs persisted after settlement and acknowledgement.
import { isAddress } from "../../web/sol/plain/guard.js";
import { readLasoCardSummary } from "./laso-card-summary.js";

const ENDPOINT = "https://laso.finance/get-card-data";
const REFRESH_ENDPOINT = "https://laso.finance/refresh-card-data";
const DEADLINE_MS = 7_500;
const MAX_STATUS_BYTES = 64 * 1024;
const MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60;
const REFERENCE = /^[a-z0-9:_-]{1,160}$/i;
const CARD_ID = /^[a-z0-9_-]{1,128}$/i;
const IDEMPOTENCY_KEY = /^[a-z0-9:_-]{1,255}$/i;
const BEARER = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const validRef = (value) => typeof value === "string" && REFERENCE.test(value);
const validTime = (value) => Number.isSafeInteger(value) && value >= 0;

const messages = {
  scope: "This card order could not be verified for the signed-in owner.",
  authentication: "Reconnect Laso to check this card.",
  unavailable: "Laso card status is unavailable. Check again later.",
  response: "Laso did not confirm the expected card status.",
  refresh: "The balance refresh request could not be verified.",
};

export class LasoCardStatusError extends Error {
  constructor(code) {
    super(messages[code]);
    this.name = "LasoCardStatusError";
    this.code = code;
  }
}

const failure = (code) => new LasoCardStatusError(code);

function discardBody(response) {
  if (response.body) void response.body.cancel().catch(() => {});
}

async function readBody(response) {
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const length = response.headers.get("content-length");
  if (type !== "application/json" || !response.body
    || (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_STATUS_BYTES))) {
    discardBody(response);
    throw failure("response");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, json = "", complete = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_STATUS_BYTES) throw failure("response");
      json += decoder.decode(value, { stream: true });
    }
    complete = true;
    return JSON.parse(json + decoder.decode());
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function summarize(body, order, observedAt) {
  const card = readLasoCardSummary(body, { id: order.cardId, faceCents: order.faceCents });
  if (card.status === "pending") return Object.freeze({ ...card, displayState: "pending", observedAt });

  const [month, year] = card.expiry.split("/").map(Number);
  // Laso returns a month and year, not an exact expiry instant for this product.
  // Derive a display state through the end of the stated month in UTC.
  const endOfMonth = Date.UTC(2000 + year, month, 1);
  const displayState = observedAt >= endOfMonth ? "expired" : card.balanceCents === 0 ? "depleted" : "ready";
  const updated = body.last_updated_timestamp;
  const balanceAsOf = validTime(updated) && updated <= observedAt ? updated : undefined;
  return Object.freeze({ ...card, displayState, observedAt, ...(balanceAsOf === undefined ? {} : { balanceAsOf }) });
}

/** resolveCard takes { ownerId, payer, orderId } and returns that exact scope plus
 * { cardId, faceCents, settlementRef } from the server's reconciled order records. */
export function createLasoCardStatusReader({ ownership, credentials, resolveCard, fetchFn = fetch, now = Date.now } = {}) {
  if (typeof ownership?.getLink !== "function" || typeof credentials?.readForService !== "function"
    || typeof resolveCard !== "function" || typeof fetchFn !== "function" || typeof now !== "function") {
    throw new Error("Laso status needs internal ownership, credentials and order services.");
  }

  async function bind(session, orderId) {
    const { ownerId, sessionId } = session ?? {};
    if (!validRef(ownerId) || !validRef(sessionId) || !validRef(orderId)) throw failure("scope");
    let link, order;
    try {
      link = await ownership.getLink(session);
      if (link?.ownerId !== ownerId || !isAddress(link?.payer)) throw failure("scope");
      order = await resolveCard({ ownerId, payer: link.payer, orderId });
    } catch {
      throw failure("scope");
    }
    if (order?.ownerId !== ownerId || order?.payer !== link.payer || order?.orderId !== orderId
      || !validRef(order?.settlementRef) || typeof order.cardId !== "string" || !CARD_ID.test(order.cardId)
      || !Number.isSafeInteger(order.faceCents) || order.faceCents <= 0) throw failure("scope");

    let pair;
    try { pair = await credentials.readForService(session, link.payer); }
    catch { throw failure("authentication"); }
    const at = now();
    if (!validTime(at) || !validTime(pair?.expiresAt) || pair.expiresAt <= at
      || typeof pair.idToken !== "string" || pair.idToken.length > 16_384 || !BEARER.test(pair.idToken)) {
      throw failure("authentication");
    }
    return { order, at, authorization: `Bearer ${pair.idToken}` };
  }

  async function request(url, authorization, { method = "GET", headers = {}, body } = {}) {
    let response;
    try {
      response = await fetchFn(url, {
        method, redirect: "error", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(DEADLINE_MS), headers: { accept: "application/json", authorization, ...headers },
        ...(body === undefined ? {} : { body }),
      });
    } catch {
      throw failure("unavailable");
    }
    if (response.redirected || (response.url && response.url !== url) || response.status === 401) {
      discardBody(response);
      throw failure(response.status === 401 ? "authentication" : "unavailable");
    }
    return response;
  }

  return Object.freeze({
    async read(session, orderId) {
      const { order, at, authorization } = await bind(session, orderId);
      const url = new URL(ENDPOINT);
      url.searchParams.set("card_id", order.cardId);
      const response = await request(url.href, authorization);
      if (response.status !== 200) {
        discardBody(response);
        throw failure("unavailable");
      }

      try {
        const body = await readBody(response);
        const observedAt = now();
        if (!validTime(observedAt) || observedAt < at) throw failure("response");
        return summarize(body, order, observedAt);
      } catch {
        throw failure("response");
      }
    },

    // This request queues a refresh. Only read() can report a new issuer balance.
    async requestBalanceRefresh(session, orderId, idempotencyKey) {
      if (typeof idempotencyKey !== "string" || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw failure("refresh");
      const { order, authorization } = await bind(session, orderId);
      const response = await request(REFRESH_ENDPOINT, authorization, {
        method: "POST", headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
        body: JSON.stringify({ card_id: order.cardId, card_type: "Non-Reloadable U.S." }),
      });
      if (response.status === 200) {
        try {
          if ((await readBody(response))?.success !== true) throw failure("refresh");
          return Object.freeze({ status: "requested" });
        } catch {
          throw failure("refresh");
        }
      }
      discardBody(response);
      if (response.status === 409) return Object.freeze({ status: "pending" });
      if (response.status === 429) {
        const header = response.headers.get("retry-after");
        const seconds = header !== null && /^\d{1,5}$/.test(header) ? Number(header) : undefined;
        return Object.freeze({ status: "rate_limited",
          ...(seconds !== undefined && seconds <= MAX_RETRY_AFTER_SECONDS ? { retryAfterSeconds: seconds } : {}) });
      }
      throw failure("unavailable");
    },
  });
}
