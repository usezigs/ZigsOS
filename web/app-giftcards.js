// White-label Gift Cards view (Spend -> Gift cards) backed by /api/giftcards/* (Bitrefill v2).
import { el } from "./app-dom.js";
import { focusAfter, render } from "./app-loop.js";
import { ui } from "./app-state.js";

const COUNTRIES = ["US", "ES", "GB", "DE", "FR", "CA", "NL"];
const gc = {
  loaded: false,
  busy: false,
  country: "US",
  query: "",
  products: [],
  selected: null,
  packageId: "",
  customValue: "",
  method: "usdc_solana",
  invoice: null,
  error: null,
};

async function fetchCatalog() {
  gc.busy = true;
  gc.error = null;
  render();
  try {
    const qs = new globalThis.URLSearchParams({ country: gc.country, q: gc.query, limit: "24" });
    const res = await globalThis.fetch(`/api/giftcards/products?${qs.toString()}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      gc.products = [];
      gc.error = body.configured === false || res.status === 503
        ? "Gift cards are unavailable right now."
        : body.error || "Gift card catalog is not available.";
    } else {
      gc.products = Array.isArray(body.products) ? body.products : [];
    }
  } catch {
    gc.error = "Unable to reach the gift card service.";
  } finally {
    gc.busy = false;
    gc.loaded = true;
    render();
  }
}

async function createOrder() {
  if (!gc.selected || gc.busy) return;
  gc.busy = true;
  gc.error = null;
  render();
  try {
    const body = { product_id: gc.selected.id, payment_method: gc.method };
    if (gc.packageId) body.package_id = gc.packageId;
    else body.value = Number(gc.customValue);
    const res = await globalThis.fetch("/api/giftcards/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) gc.error = out.error || "Could not create gift card invoice.";
    else gc.invoice = out.invoice || null;
  } catch {
    gc.error = "Unable to create gift card invoice.";
  } finally {
    gc.busy = false;
    render();
  }
}

async function refreshInvoice() {
  if (!gc.invoice?.id || gc.busy) return;
  gc.busy = true;
  gc.error = null;
  render();
  try {
    const res = await globalThis.fetch(`/api/giftcards/invoices/${encodeURIComponent(gc.invoice.id)}`);
    const out = await res.json().catch(() => ({}));
    if (!res.ok) gc.error = out.error || "Could not check invoice status.";
    else gc.invoice = out.invoice || gc.invoice;
  } catch {
    gc.error = "Unable to check gift card delivery status.";
  } finally {
    gc.busy = false;
    render();
  }
}

function openRoute(tab) {
  ui.tab = tab;
  focusAfter("panel-" + tab, true);
  render();
}

function redemptionCard(invoice) {
  const red = invoice.orders?.find((o) => o.redemption)?.redemption;
  if (!red) return null;
  return el("div", { class: "card card-pad" },
    el("h2", {}, "Gift card ready"),
    red.code ? el("p", {}, el("strong", {}, "Code: "), red.code) : null,
    red.pin ? el("p", {}, el("strong", {}, "PIN: "), red.pin) : null,
    red.link ? el("p", {}, el("strong", {}, "Redemption link: "), red.link) : null,
    red.instructions ? el("p", { class: "small muted" }, red.instructions) : null);
}

function invoicePanel() {
  const inv = gc.invoice;
  if (!inv) return null;
  const pay = inv.payment || {};
  return el("div", { class: "card card-pad" },
    el("h2", {}, `Invoice ${inv.status || "pending"}`),
    el("p", { class: "small muted" },
      "Settle anonymously from Shielded ZEC via Swap (NEAR Intents) or from Solana USDC/SOL."),
    pay.amount ? el("p", {}, el("strong", {}, "Amount: "), `${pay.amount} ${pay.currency || ""}`) : null,
    pay.address ? el("p", { class: "mono small" }, pay.address) : null,
    el("div", { class: "row", style: "gap:8px;margin-top:12px;flex-wrap:wrap" },
      el("button", { class: "btn primary", type: "button", onclick: () => openRoute("swap") },
        "Settle from Shielded ZEC (Swap)"),
      el("button", { class: "btn ghost", type: "button", onclick: () => openRoute("send") },
        "Pay from Solana (Send)"),
      el("button", { class: "btn ghost", type: "button", disabled: gc.busy, onclick: refreshInvoice },
        "Check delivery")),
    redemptionCard(inv));
}

function selectedPanel() {
  const p = gc.selected;
  if (!p) return null;
  const pkgs = p.packages || [];
  return el("div", { class: "card card-pad" },
    el("h2", {}, p.name),
    pkgs.length
      ? el("div", { class: "row", style: "gap:8px;flex-wrap:wrap;margin:8px 0" },
        ...pkgs.map((pkg) => el("button", {
          class: "btn sm " + (gc.packageId === pkg.id ? "primary" : "ghost"),
          type: "button",
          onclick: () => { gc.packageId = pkg.id; gc.customValue = ""; render(); },
        }, `${pkg.value} ${p.currency}`)))
      : el("input", {
        class: "input", type: "number", placeholder: `Amount (${p.currency})`,
        value: gc.customValue,
        oninput: (e) => { gc.customValue = e.target.value; gc.packageId = ""; },
      }),
    el("div", { class: "row", style: "gap:8px;margin-top:10px;flex-wrap:wrap" },
      el("button", {
        class: "btn primary", type: "button", disabled: gc.busy, onclick: createOrder,
      }, "Create anonymous invoice"),
      el("button", {
        class: "btn ghost", type: "button",
        onclick: () => { gc.selected = null; gc.packageId = ""; render(); },
      }, "Cancel")));
}

export function giftCardsView() {
  if (!gc.loaded && !gc.busy) fetchCatalog();
  return el("section", {
    class: "page spend-catalog", id: "panel-feature-spend-giftcards",
    "data-key": "panel-feature-spend-giftcards", tabindex: "-1",
    "aria-labelledby": "spend-giftcards-title",
  },
  el("div", { class: "spend-stage" },
    el("div", { class: "spend-illustration spend-giftcards", "aria-hidden": "true" }),
    el("div", { class: "spend-copy" },
      el("h2", { id: "spend-giftcards-title" }, "Gift cards"),
      el("p", { class: "small muted" }, "Choose a country to see available brands."),
      el("div", { class: "spend-markets", role: "group", "aria-label": "Country" },
        ...COUNTRIES.map(c => el("button", {
          class: "btn sm ghost", type: "button", "data-key": "gift-country-" + c,
          "aria-pressed": String(gc.country === c), disabled: gc.busy,
          onclick: () => { gc.country = c; fetchCatalog(); },
        }, c))),
      el("form", { class: "spend-search", role: "search", onsubmit: e => {
        e.preventDefault();
        if (!gc.busy) fetchCatalog();
      } },
      el("input", {
        class: "input", type: "search", placeholder: "Search brands", "aria-label": "Search brands",
        "data-key": "gift-search", value: gc.query,
        oninput: e => { gc.query = e.target.value; },
      }),
      el("button", { class: "btn primary", type: "submit", disabled: gc.busy }, "Search")))),
  gc.busy && !gc.invoice && !gc.selected ? el("p", { role: "status" }, "Loading brands…") : null,
  gc.error ? el("div", { class: "card card-pad", role: "note" },
    el("p", {}, gc.error))
    : null,
  selectedPanel(),
  invoicePanel(),
  !gc.busy && !gc.error && !gc.products.length
    ? el("p", { role: "status" }, "No brands found. Try another name or country.") : null,
  !gc.busy && !gc.error && gc.products.length ? el("div", { class: "spend-results" },
    el("h2", {}, `Available brands (${gc.country})`),
    el("div", { class: "spend-brands" },
      ...gc.products.map(p => el("button", {
        class: "spend-brand", type: "button", "aria-pressed": String(gc.selected === p),
        onclick: () => {
          gc.selected = p;
          gc.packageId = p.packages?.[0]?.id || "";
          gc.invoice = null;
          render();
        },
      }, el("span", { class: "spend-initial", "aria-hidden": "true" },
      Array.from(p.name || "")[0]), p.name)))) : null);
}
