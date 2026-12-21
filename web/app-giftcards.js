// White-label Gift Cards view (Spend -> Gift cards) backed by /api/giftcards/* (Bitrefill v2).
import { copyBtn, el } from "./app-dom.js";
import { focusAfter, render } from "./app-loop.js";
import { isSiteAddress } from "./site-codec.js";
import { state, ui } from "./app-state.js";
import { reviewingPrivateSolana } from "./app-sol.js";

const COUNTRIES = {
  US: "United States", ES: "Spain", GB: "United Kingdom", DE: "Germany",
  FR: "France", CA: "Canada", NL: "Netherlands",
};
// Keep each order in the wallet that requested it, in memory only.
const sessions = new Map();
const catalog = () => ({
  loaded: false,
  revision: 0,
  busy: "",
  country: "US",
  query: "",
  products: [],
  selected: null,
  packageId: "",
  customValue: "",
  method: "usdc_solana",
  invoice: null,
  stale: false,
  productName: "",
  error: null,
});

let activeSession;
let deadlineTimer;
let sendInvoice;

export function scopeGiftCards(locked) {
  if (sendInvoice && (locked || ui.tab !== "send" || sendInvoice.wallet !== state.gid)) {
    sendInvoice = null;
    clearTimeout(deadlineTimer);
  }
  const open = ui.tab === "feature-spend-giftcards"
    || (ui.tab === "feature-spend" && ui.spendOption === "giftcards");
  if (activeSession && (locked || !open || activeSession.wallet !== state.gid)) {
    activeSession.stale = true;
    activeSession.revision++;
    activeSession = null;
    clearTimeout(deadlineTimer);
  }
}

function resetProduct(gc) {
  gc.selected = null;
  gc.packageId = "";
  gc.customValue = "";
}

async function fetchCatalog(gc) {
  if (gc.busy || gc.invoice) return;
  resetProduct(gc);
  gc.products = [];
  gc.busy = "Loading brands…";
  gc.error = null;
  render();
  try {
    const qs = new globalThis.URLSearchParams({ country: gc.country, q: gc.query, limit: "24" });
    const res = await globalThis.fetch(`/api/giftcards/products?${qs.toString()}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body?.configured === false || !Array.isArray(body?.products)
      || !body.products.every(product => product?.id && product.name && product.currency
        && Array.isArray(product.packages) && product.packages.every(pkg => pkg?.id && pkg.value != null))) {
      gc.products = [];
      gc.error = body?.configured === false || res.status === 503
        ? "Gift cards are unavailable right now."
        : "Could not load brands. Search again.";
    } else {
      gc.products = body.products;
    }
  } catch {
    gc.error = "Unable to reach the gift card service.";
  } finally {
    gc.busy = "";
    gc.loaded = true;
    render();
  }
}

function validInvoice(inv) {
  return typeof inv?.id === "string" && /^[A-Za-z0-9_-]{6,80}$/.test(inv.id)
    && Array.isArray(inv.orders) && inv.orders.every(order => order && typeof order === "object");
}

async function createOrder(gc) {
  if (!gc.selected || gc.busy || gc.invoice || gc.wallet !== state.gid) return;
  if (!gc.packageId && !(Number(gc.customValue) > 0 && Number.isFinite(Number(gc.customValue)))) return;
  const body = { product_id: gc.selected.id, payment_method: gc.method };
  if (gc.packageId) body.package_id = gc.packageId;
  else body.value = Number(gc.customValue);
  const revision = gc.revision;
  gc.busy = "Creating invoice…";
  gc.error = null;
  render();
  try {
    const res = await globalThis.fetch("/api/giftcards/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const out = await res.json();
    if (!res.ok || !validInvoice(out?.invoice)) throw new Error();
    gc.invoice = out.invoice;
    gc.productName = gc.selected.name;
    gc.stale = gc !== activeSession || document.hidden || revision !== gc.revision;
    resetProduct(gc);
  } catch {
    gc.error = "Could not verify the invoice. No payment was sent by this step.";
  } finally {
    gc.busy = "";
    render();
  }
}

async function refreshInvoice(gc) {
  const id = gc.invoice?.id;
  if (!id || gc.busy) return;
  const revision = gc.revision;
  gc.busy = "Checking delivery…";
  gc.stale = true;
  gc.error = null;
  render();
  try {
    const res = await globalThis.fetch("/api/giftcards/invoices/" + encodeURIComponent(id));
    const out = await res.json();
    if (!res.ok || !validInvoice(out?.invoice) || out.invoice.id !== id) throw new Error();
    gc.invoice = out.invoice;
    gc.stale = gc !== activeSession || document.hidden || revision !== gc.revision;
  } catch {
    gc.error = "Showing the last invoice. Check delivery again before sending any money.";
  } finally {
    gc.busy = "";
    render();
  }
}

const invoiceLabels = {
  unpaid: "Awaiting payment", payment_detected: "Payment detected · awaiting confirmation",
  payment_confirmed: "Payment confirmed", pending: "Preparing your gift card",
  complete: "Order complete", blocked: "Invoice blocked", denied: "Payment rejected",
  payment_error: "Payment issue", expired: "Invoice expired",
};

function currentDeadline(expiration) {
  if (typeof expiration !== "string"
    || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(expiration)
    || !(Date.parse(expiration) > Date.now())) return false;
  // Date.parse normalizes impossible dates such as February 30 into March.
  const day = expiration.slice(0, 10);
  return new Date(day).toISOString().startsWith(day);
}

function canPay(gc) {
  const { status, orders, payment, expiration } = gc.invoice;
  if (gc.stale || gc.busy || status !== "unpaid") return false;
  if (!currentDeadline(expiration)) return false;
  if (!orders.length || !orders.every(o => o.status === "created" && !o.redemption)) return false;
  return payment?.method === gc.method && payment.currency === "USDC"
    && isSiteAddress(payment.address)
    && ["string", "number"].includes(typeof payment.amount)
    && /^\d+(?:\.\d{1,6})?$/.test(payment.amount)
    && Number.isFinite(Number(payment.amount)) && Number(payment.amount) > 0;
}

function openRoute(gc, tab) {
  if (gc !== activeSession || document.hidden || !gc.invoice || state.gid !== gc.wallet) return;
  const valid = canPay(gc);
  gc.stale = true;
  if (valid) {
    if (tab === "send") sendInvoice = { wallet: gc.wallet, invoice: gc.invoice };
    ui.tab = tab;
    focusAfter("panel-" + tab, true);
  }
  render();
}

// Keep the verified terms beside Send without replacing an existing draft or review.
export function giftInvoiceReference() {
  if (!sendInvoice || sendInvoice.wallet !== state.gid || ui.tab !== "send" || ui.sendReview) return null;
  if (reviewingPrivateSolana()) return null;
  if (ui.sendingSol || ui.sendFor || ui.requestPayment || ui.businessPayment || ui.sendMove || ui.after) return null;
  const { payment, expiration } = sendInvoice.invoice;
  const remaining = Date.parse(expiration) - Date.now();
  clearTimeout(deadlineTimer);
  if (remaining > 0) deadlineTimer = setTimeout(render, Math.min(remaining + 1, 2_147_483_647));
  return el("aside", { class: "card card-pad", "aria-label": "Gift card invoice", style: "overflow-wrap:anywhere" },
    remaining > 0 ? [
      el("strong", {}, "Gift card · " + payment.amount + " USDC · Public Solana"),
      el("p", { class: "mono small" }, payment.address),
      el("p", {}, "Pay by " + expiration + ". Choose public USDC on Solana. Check the address, amount and fees before approval."),
      copyBtn(payment.address, "Copy invoice address"), copyBtn(String(payment.amount), "Copy invoice amount"),
    ] : el("p", { role: "alert" }, "This invoice has expired. Do not pay it."),
    el("button", { class: "btn ghost", type: "button", onclick: () => {
      ui.spendOption = "giftcards";
      ui.tab = "feature-spend";
      focusAfter("panel-feature-spend-giftcards", true);
      render();
    } }, "Return to invoice"));
}

function orderRow(order, index) {
  const red = order.redemption;
  const title = "Item " + (index + 1);
  if (!red || !(red.code || red.pin || red.link || red.instructions)) {
    return el("p", {}, title + " · " + (order.status || "Status unavailable"));
  }
  const contents = el("div");
  const toggle = el("button", {
    class: "btn ghost", type: "button", "aria-expanded": "false",
    onclick: () => {
      const show = !contents.childElementCount;
      toggle.setAttribute("aria-expanded", String(show));
      toggle.textContent = title + (show ? " · Hide details" : " · Show redemption details");
      contents.replaceChildren(...(show ? redemptionDetails(red) : []));
    },
  }, title + " · Show redemption details");
  return el("div", { "data-gift-redemption": "" },
    el("p", {}, title + " · " + (order.status || "Status unavailable")), toggle, contents);
}

function redemptionDetails(red) {
  return [
    el("p", { class: "small muted" }, "Keep these details private. Anyone with them may use this card."),
    red.code ? el("p", {}, el("strong", {}, "Code: "), red.code) : null,
    red.pin ? el("p", {}, el("strong", {}, "PIN: "), red.pin) : null,
    red.link ? redemptionLink(red.link) : null,
    red.instructions ? el("p", { class: "small muted" }, red.instructions) : null,
  ].filter(Boolean);
}

function redemptionLink(link) {
  let url;
  try { url = new URL(link); } catch { /* Invalid provider response. */ }
  if (url?.protocol !== "https:" || url.username || url.password) {
    return el("p", {}, "Redemption link unavailable. Check delivery again.");
  }
  const value = el("p", { class: "mono small", tabindex: "0" }, link);
  const select = () => {
    if (!value.isConnected) return;
    value.focus();
    window.getSelection()?.selectAllChildren(value);
  };
  return el("div", {},
    el("p", {}, "Redemption site · " + url.host + ". Check the site before using this private link."),
    value, copyBtn(link, "Copy redemption link", "btn sm", select));
}

function hideCodes() {
  for (const toggle of document.querySelectorAll('[data-gift-redemption] button[aria-expanded="true"]')) {
    toggle.click();
  }
}

function paymentActions(gc) {
  const pay = gc.invoice.payment;
  return el("div", {},
    el("p", {}, "USDC on Solana · Public transfer"),
    el("p", { class: "mono small" }, pay.address),
    copyBtn(pay.address, "Copy address"), copyBtn(String(pay.amount), "Copy amount"),
    el("p", { class: "small muted" }, "Use public USDC on Solana in Send or Swap. Enter the details above. Check the destination, "
      + "amount and fees before approval. If you already paid, check delivery first."),
    el("div", { class: "row", style: "gap:8px;flex-wrap:wrap" },
      el("button", { class: "btn primary", type: "button", onclick: () => openRoute(gc, "send") },
        "Open Send"),
      el("button", { class: "btn ghost", type: "button", onclick: () => openRoute(gc, "swap") },
        "Open Swap")));
}

function invoicePanel(gc) {
  const inv = gc.invoice;
  if (!inv) return null;
  const pay = inv.payment;
  const payable = canPay(gc);
  clearTimeout(deadlineTimer);
  if (payable) {
    const remaining = Date.parse(inv.expiration) - Date.now();
    deadlineTimer = setTimeout(render, Math.min(remaining + 1, 2_147_483_647));
  }
  const status = Object.hasOwn(invoiceLabels, inv.status) ? invoiceLabels[inv.status] : "Status unavailable";
  return el("div", { class: "card card-pad", style: "overflow-wrap:anywhere" },
    el("h2", { id: "spend-giftcards-title" }, gc.productName),
    el("p", { role: "status" }, gc.stale ? "Last known · " + status : status),
    pay?.amount != null ? el("p", {}, "Invoice amount: " + pay.amount + " " + (pay.currency || "")) : null,
    inv.expiration ? el("p", { class: "small muted" }, "Payment deadline: " + inv.expiration) : null,
    payable ? paymentActions(gc) : null,
    !payable && inv.status === "unpaid"
      ? el("p", {}, "Payment details need verification. Check delivery before paying.") : null,
    ...inv.orders.map(orderRow),
    el("button", { class: "btn ghost", type: "button", disabled: !!gc.busy,
      onclick: () => refreshInvoice(gc) }, "Check delivery"),
    el("details", {}, el("summary", {}, "Invoice details"),
      el("p", { class: "mono small" }, inv.id),
      el("p", {}, "Closing removes the invoice and codes from this view. Save them privately first. "
        + "This does not cancel the order."),
      el("button", { class: "btn ghost", type: "button", disabled: !!gc.busy,
        onclick: () => { gc.invoice = null; gc.error = null; render(); } }, "Close invoice")));
}

function selectedPanel(gc) {
  const p = gc.selected;
  if (!p) return null;
  const pkgs = p.packages || [];
  return el("form", { class: "card card-pad", onsubmit: event => {
    event.preventDefault();
    if (!pkgs.length || gc.packageId) createOrder(gc);
  } },
    el("h2", {}, p.name),
    el("p", { class: "small muted" }, "Redemption country · " + COUNTRIES[gc.country]),
    pkgs.length
      ? el("div", { class: "row", style: "gap:8px;flex-wrap:wrap;margin:8px 0" },
        ...pkgs.map((pkg) => el("button", {
          class: "btn sm " + (gc.packageId === pkg.id ? "primary" : "ghost"),
          type: "button", disabled: !!gc.busy, "aria-pressed": String(gc.packageId === pkg.id),
          onclick: () => { gc.packageId = pkg.id; gc.customValue = ""; render(); },
        }, `${pkg.value} ${p.currency}`)))
      : el("label", {}, "Amount (" + p.currency + ")", el("input", {
        class: "input", type: "number", min: p.range?.min ?? 0, max: p.range?.max,
        step: p.range?.step || "any", required: true, disabled: !!gc.busy,
        value: gc.customValue,
        oninput: ({ target }) => {
          target.setCustomValidity(target.value && target.valueAsNumber <= 0 ? "Enter an amount above zero." : "");
          gc.customValue = target.value;
          gc.packageId = "";
        },
      }), p.range ? el("span", { class: "hint" }, [
        p.range.min != null && "Minimum " + p.range.min,
        p.range.max != null && "Maximum " + p.range.max,
        p.range.step && "Increments of " + p.range.step,
      ].filter(Boolean).join(" · ")) : null),
    el("p", { class: "small muted" }, "Bitrefill receives your selection. Creating an invoice sends no money."),
    el("div", { class: "row", style: "gap:8px;margin-top:10px;flex-wrap:wrap" },
      el("button", {
        class: "btn primary", type: "submit", disabled: !!gc.busy || (pkgs.length > 0 && !gc.packageId),
      }, "Create invoice"),
      el("button", {
        class: "btn ghost", type: "button",
        disabled: !!gc.busy, onclick: () => { resetProduct(gc); gc.error = null; render(); },
      }, "Cancel")));
}

export function giftCardsView() {
  if (!sessions.size) {
    document.addEventListener("visibilitychange", () => {
      hideCodes();
      const wasSending = !!sendInvoice;
      if (document.hidden) sendInvoice = null;
      if (activeSession && document.hidden) {
        activeSession.revision++;
        activeSession.stale = true;
      }
      if (document.hidden && (activeSession || wasSending)) render();
    });
    window.addEventListener("pagehide", hideCodes);
  }
  const wallet = state.gid;
  if (!sessions.has(wallet)) sessions.set(wallet, { ...catalog(), wallet });
  const gc = sessions.get(wallet);
  activeSession = gc;
  if (!gc.loaded && !gc.busy) fetchCatalog(gc);
  return el("section", {
    class: "page spend-catalog", id: "panel-feature-spend-giftcards",
    "data-key": "panel-feature-spend-giftcards", tabindex: "-1",
    "aria-labelledby": "spend-giftcards-title",
  },
  gc.invoice ? null : el("div", { class: "spend-stage" },
    el("div", { class: "spend-illustration spend-giftcards", "aria-hidden": "true" }),
    el("div", { class: "spend-copy" },
      el("h2", { id: "spend-giftcards-title" }, "Gift cards"),
      el("p", { class: "small muted" }, "Choose where the card will be redeemed. Cards may only work in that country. Search shows up to 24 brands."),
      el("div", { class: "spend-markets", role: "group", "aria-label": "Country" },
        ...Object.entries(COUNTRIES).map(([c, name]) => el("button", {
          class: "btn sm ghost", type: "button", "data-key": "gift-country-" + c,
          "aria-pressed": String(gc.country === c), disabled: !!gc.busy,
          onclick: () => { gc.country = c; fetchCatalog(gc); },
        }, name))),
      el("form", { class: "spend-search", role: "search", onsubmit: e => {
        e.preventDefault();
        if (!gc.busy) fetchCatalog(gc);
      } },
      el("input", {
        class: "input", type: "search", placeholder: "Search brands", "aria-label": "Search brands",
        "data-key": "gift-search", value: gc.query, disabled: !!gc.busy,
        oninput: e => { gc.query = e.target.value; },
      }),
      el("button", { class: "btn primary", type: "submit", disabled: !!gc.busy }, "Search")))),
  gc.busy ? el("p", { role: "status" }, gc.busy) : null,
  gc.error ? el("div", { class: "card card-pad", role: "alert" },
    el("p", {}, gc.error))
    : null,
  selectedPanel(gc),
  invoicePanel(gc),
  !gc.busy && !gc.invoice && !gc.selected && !gc.error && !gc.products.length
    ? el("p", { role: "status" }, "No brands found. Try another name or country.") : null,
  !gc.busy && !gc.invoice && !gc.selected && !gc.error && gc.products.length ? el("div", { class: "spend-results" },
    el("h2", {}, "Available brands · " + COUNTRIES[gc.country]),
    el("div", { class: "spend-brands" },
      ...gc.products.map(p => el("button", {
        class: "spend-brand", type: "button", disabled: p.inStock === false,
        onclick: () => {
          resetProduct(gc);
          gc.selected = p;
          render();
        },
      }, el("span", { class: "spend-initial", "aria-hidden": "true" },
      Array.from(p.name || "")[0]), p.name, p.inStock === false ? " · Sold out" : null)))) : null);
}
