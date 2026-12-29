import { el } from "./app-dom.js";
import { netName } from "./app-chain.js";
import { fmtZec } from "./app-kit.js";
import { focusAfter, render } from "./app-loop.js";
import { state, ui } from "./app-state.js";
import { EARN_OPTION_PROFILES } from "./earn-model.js";

// Only the visible vault can own a request. Closing or editing a quote also
// invalidates its response if the same terms are entered again later.
let current;

export function clearEarnQuote() {
  clearTimeout(current?.timer);
  current = null;
}

function expire(request) {
  if (current !== request) return;
  const remaining = Number(request.route.expiresAtMs) - Date.now();
  if (remaining > 0) {
    request.timer = setTimeout(() => expire(request), Math.min(remaining, 2_147_483_647));
    return;
  }
  request.route = null;
  request.error = "Quote expired. Request a new quote to check the current terms.";
  if (document.activeElement?.dataset.key === "earn-review") {
    focusAfter("earn-request", true, { scroll: true });
  }
  render();
}

export function quoteScope(market, strategyId, amount, terms) {
  return JSON.stringify([state.gid, state.g && netName(state.g), market.id,
    market.live, market.metrics, strategyId, amount, terms]);
}

export function chooseEarnWallet() {
  const first = state.groups.find(wallet => !wallet.unreadable);
  const choose = () => {
    ui.tab = "overview";
    focusAfter(first ? "wallet-row-" + first.id : "home-page", true, { scroll: true });
    render();
  };
  return el("button", { class: "btn sm earn-cta-btn", type: "button", onclick: choose },
    first ? "Choose a wallet" : "Set up a wallet");
}

async function requestQuote(scope, fetchQuote) {
  if (current?.pending) return;
  clearEarnQuote();
  const request = { scope, pending: true };
  current = request;
  render();
  const result = await fetchQuote();
  if (current !== request) return;
  request.pending = false;
  if (result.ok) {
    request.route = result.route;
    expire(request);
    if (request.route && document.activeElement?.dataset.key === "earn-request") {
      focusAfter("earn-review", true, { scroll: true });
    }
  } else request.error = result.error;
  render();
}

function quoteSummary(route, title, amount) {
  const deadline = new Date(Number(route.expiresAtMs)).toISOString();
  const row = (label, value) => el("div", { class: "earn-sum-row" },
    el("span", { class: "muted" }, label), value);
  return el("div", { class: "earn-summary-list" },
    row("Selected vault", el("strong", {}, title)),
    row("Amount", el("strong", { class: "fig" }, amount)),
    row("Destination", el("bdi", { class: "mono", dir: "ltr" }, route.depositAddress.trim())),
    row("Quote reference", el("bdi", { class: "mono", dir: "ltr" }, route.quoteId.trim())),
    row("Expires", el("time", { datetime: deadline },
      deadline.replace("T", " ").replace("Z", " UTC"))));
}

export function zecReserve(balanceZec, amount) {
  if (balanceZec == null || amount <= 0 || amount > balanceZec) return null;
  const remaining = Math.round(balanceZec * 1e8) - Math.round(amount * 1e8);
  return el("p", { class: "small muted", "data-balance": "" },
    fmtZec(remaining) + " left before fees. Check the network fee in Send.");
}

export function earnQuoteActions({
  market, strategyId, title, amount, requestLabel, reviewLabel, fetchQuote, submit, terms,
}) {
  const scope = quoteScope(market, strategyId, amount, terms);
  if (current?.scope !== scope) clearEarnQuote();
  if (!state.g) return chooseEarnWallet();
  const request = current;
  const route = request?.route;
  const local = market.asset === "usdc";
  const back = () => {
    clearEarnQuote();
    focusAfter("earn-request", true, { scroll: true });
    render();
  };
  const review = () => {
    if (current !== request || !request.route) return;
    if (scope !== quoteScope(market, strategyId, amount, terms)) return back();
    const error = submit(route);
    if (error) {
      clearEarnQuote();
      current = { scope, error };
      focusAfter("earn-request", true, { scroll: true });
    } else clearEarnQuote();
    render();
  };
  return el("div", { class: "earn-inline-route" },
    route ? quoteSummary(route, title, amount) : null,
    el("p", { class: "small muted" }, EARN_OPTION_PROFILES[market.id].riskNote),
    el("p", { class: "small muted" }, local
      ? "Saving a draft only adds a note on this device. No transfer or approval follows."
      : "Before funding, verify the destination, network fee and where your vault position "
        + "will appear. Vault fees and return position are unverified. Send requires approval."),
    request?.error ? el("p", { class: "small earn-error", role: "alert" }, request.error) : null,
    el("div", { class: "earn-drawer-actions" },
      route ? el("button", {
        class: "btn sm earn-cta-btn earn-cta-full", type: "button", "data-key": "earn-review",
        disabled: !state.g, onclick: review,
      }, reviewLabel) : el("button", {
        class: "btn sm earn-cta-btn earn-cta-full", type: "button", "data-key": "earn-request",
        disabled: !!request?.pending, onclick: () => requestQuote(scope, fetchQuote),
      }, request?.pending ? "Checking quote…" : requestLabel),
      request ? el("button", { class: "btn sm", type: "button", onclick: back }, "Back") : null));
}
