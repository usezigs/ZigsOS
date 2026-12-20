// White-label Bitrefill API v2 proxy for Spend -> Gift Cards.
// Never sends user emails (send_email: false) and never logs or persists redemption codes.

const BITREFILL_BASE = "https://api.bitrefill.com/v2";
const HEADERS = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const ALLOWED_METHODS = new Set(["usdc_solana", "solana", "usdc_base", "usdc_arbitrum"]);
const INVOICE_ID_RE = /^[A-Za-z0-9_-]{6,80}$/;
const PRODUCT_ID_RE = /^[a-z0-9][a-z0-9_-]{1,80}$/i;
const COUNTRY_RE = /^[A-Z]{2}$/;

const json = (data, status = 200) => Response.json(data, { status, headers: HEADERS });

function authHeader(env) {
  const id = (env?.BITREFILL_API_ID || "").trim();
  const secret = (env?.BITREFILL_API_SECRET || "").trim();
  if (id && secret) return "Basic " + btoa(`${id}:${secret}`);
  const key = (env?.BITREFILL_API_KEY || "").trim();
  return key ? `Bearer ${key}` : null;
}

async function bitrefillFetch(env, path, init = {}) {
  const auth = authHeader(env);
  if (!auth) return { ok: false, status: 503, error: "Gift card provider is not configured." };
  const res = await fetch(BITREFILL_BASE + path, {
    ...init,
    headers: {
      Authorization: auth,
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    return {
      ok: false,
      status: res.status >= 400 && res.status < 500 ? res.status : 502,
      error: body?.message || body?.error || "Gift card provider request failed.",
    };
  }
  return { ok: true, status: 200, data: body?.data ?? body };
}

function summarizeProduct(item) {
  return {
    id: item.id,
    name: item.name,
    country: item.country_code || "",
    currency: item.currency,
    inStock: item.in_stock !== false,
    packages: Array.isArray(item.packages)
      ? item.packages.slice(0, 12).map((p) => ({
        id: p.id, value: p.value, price: p.price ?? p.usd_price ?? null,
      }))
      : [],
    range: item.range
      ? { min: item.range.min, max: item.range.max, step: item.range.step }
      : null,
  };
}

async function listProducts(env, url) {
  const country = (url.searchParams.get("country") || "US").toUpperCase();
  const q = (url.searchParams.get("q") || "").trim().toLowerCase().slice(0, 48);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 24, 1), 50);
  const params = new URLSearchParams({ limit: String(limit) });
  if (COUNTRY_RE.test(country)) params.set("country", country);
  const out = await bitrefillFetch(env, `/products?${params.toString()}`);
  if (!out.ok) return json({ configured: !!authHeader(env), error: out.error }, out.status);
  const list = out.data;
  if (!Array.isArray(list) || !list.every(validProduct)) {
    return json({ configured: true, error: "Unable to verify the gift card catalog." }, 502);
  }
  const filtered = q
    ? list.filter((p) => `${p.name || ""} ${p.id || ""}`.toLowerCase().includes(q))
    : list;
  return json({ configured: true, products: filtered.slice(0, limit).map(summarizeProduct) });
}

function validProduct(item) {
  if (![item?.id, item?.name, item?.currency].every(value => typeof value === "string" && value.trim())) {
    return false;
  }
  if (item.packages != null && (!Array.isArray(item.packages)
    || !item.packages.every(pkg => pkg?.id && Number.isFinite(Number(pkg.value)) && Number(pkg.value) > 0))) {
    return false;
  }
  if (item.range == null) return true;
  const { min, max, step } = item.range;
  return typeof item.range === "object" && !Array.isArray(item.range)
    && [min, max, step].every(value => value == null || Number.isFinite(Number(value)))
    && (min == null || Number(min) >= 0) && (max == null || Number(max) > 0)
    && (min == null || max == null || Number(min) <= Number(max)) && (step == null || Number(step) > 0);
}

function parseInvoiceBody(raw) {
  if (!raw || typeof raw !== "object") return { error: "Invalid request body." };
  const productId = String(raw.product_id || "").trim();
  const method = String(raw.payment_method || "usdc_solana").trim();
  if (!PRODUCT_ID_RE.test(productId)) return { error: "Invalid gift card product." };
  if (!ALLOWED_METHODS.has(method)) return { error: "Unsupported settlement method." };
  const item = { product_id: productId, quantity: 1 };
  if (raw.package_id) item.package_id = String(raw.package_id).slice(0, 120);
  else if (Number(raw.value) > 0) item.value = Number(raw.value);
  else return { error: "Select a gift card amount." };
  return { payload: { products: [item], payment_method: method, send_email: false } };
}

function shapeInvoice(inv) {
  const pay = inv?.payment || {};
  const orders = Array.isArray(inv?.orders) ? inv.orders.map((o) => ({
    id: o.id,
    status: o.status,
    redemption: o.redemption_info ? {
      code: o.redemption_info.code || null,
      pin: o.redemption_info.pin || null,
      link: o.redemption_info.link || null,
      instructions: o.redemption_info.instructions || null,
    } : null,
  })) : [];
  return {
    id: inv?.id || null,
    status: inv?.status || "unknown",
    expiration: inv?.expiration_time || null,
    payment: {
      method: pay.method || null,
      address: pay.address || null,
      amount: pay.price ?? pay.altcoinPrice ?? null,
      currency: pay.currency || null,
    },
    orders,
  };
}

async function createInvoice(req, env) {
  const raw = await req.json().catch(() => null);
  const parsed = parseInvoiceBody(raw);
  if (parsed.error) return json({ error: parsed.error }, 400);
  const out = await bitrefillFetch(env, "/invoices", {
    method: "POST",
    body: JSON.stringify(parsed.payload),
  });
  if (!out.ok) return json({ error: out.error }, out.status);
  return json({ invoice: shapeInvoice(out.data) });
}

async function hydrateOrder(env, order) {
  if (order.redemption || !order.id || !INVOICE_ID_RE.test(order.id)) return order;
  const out = await bitrefillFetch(env, `/orders/${encodeURIComponent(order.id)}`);
  const red = out.ok ? out.data?.redemption_info : null;
  if (!red) return order;
  return {
    ...order,
    redemption: {
      code: red.code || null, pin: red.pin || null,
      link: red.link || null, instructions: red.instructions || null,
    },
  };
}

async function getInvoice(env, id) {
  if (!INVOICE_ID_RE.test(id)) return json({ error: "Invalid invoice id." }, 400);
  const out = await bitrefillFetch(env, `/invoices/${encodeURIComponent(id)}`);
  if (!out.ok) return json({ error: out.error }, out.status);
  const invoice = shapeInvoice(out.data);
  if (invoice.orders.length) {
    invoice.orders = await Promise.all(invoice.orders.map((o) => hydrateOrder(env, o)));
  }
  return json({ invoice });
}

export async function giftcardsRoute(req, env, url) {
  const sub = url.pathname.slice("/api/giftcards/".length);
  if (sub === "status" && req.method === "GET") {
    return json({
      configured: !!authHeader(env),
      provider: "bitrefill",
      paymentMethods: [...ALLOWED_METHODS],
    });
  }
  if (sub === "products" && req.method === "GET") return listProducts(env, url);
  if (sub === "invoices" && req.method === "POST") return createInvoice(req, env);
  if (sub.startsWith("invoices/") && req.method === "GET") {
    return getInvoice(env, sub.slice("invoices/".length));
  }
  return json({ error: "Not found." }, 404);
}
