// Availability is readable on the first paint, including when the campaign is unavailable.
import { el } from "./app-dom.js";
import { sidebarIcon } from "./sidebar-icons.js";

function countLabel(count) {
  return el("span", { class: "plan-odometer" }, count.toLocaleString("en-US"));
}

export function launchCounterPill({ count, live, onOpen }) {
  const suffix = live ? "free wallets left" : "free wallets at launch";
  const label = `${count.toLocaleString("en-US")} ${suffix}`;
  const attrs = onOpen ? {
    class: "plan-counter-pill",
    type: "button",
    "data-key": "welcome-free-counter",
    "data-live": String(Boolean(live)),
    "aria-label": `${label}. View plans`,
    onclick: onOpen,
  } : {
    class: "plan-counter-pill plan-counter-pill-static",
    "data-key": "welcome-free-counter",
    "data-live": String(Boolean(live)),
  };
  return el(onOpen ? "button" : "div", attrs,
    el("span", { class: "plan-counter-dot", "aria-hidden": "true" }),
    countLabel(count),
    el("span", { class: "plan-counter-pill-label" }, suffix));
}

export function launchCounterCard({ count, limit, live, statusText, error, loading, onRefresh }) {
  const ratio = live && limit > 0 && Number.isFinite(count)
    ? Math.max(0, Math.min(1, count / limit)) : null;
  const heading = live ? "free wallets left" : "free Individual wallets at launch";
  const summary = error || statusText || (live
    ? `${count.toLocaleString("en-US")} of ${limit.toLocaleString("en-US")} free spots remaining.`
    : `First ${limit.toLocaleString("en-US")} Individual wallets are free, then 0.1 SOL once.`);
  return el("section", {
    class: "wallet-plan-counter plan-counter-card",
    "data-key": "free-wallet-counter",
    "data-live": String(Boolean(live)),
    "aria-label": "Free Individual wallet availability",
  },
  el("div", { class: "wallet-plan-counter-line" },
    el("div", { class: "plan-counter-readout" },
      el("span", { class: "plan-counter-dot", "aria-hidden": "true" }),
      Number.isFinite(count) ? countLabel(count) : null,
      el("span", { class: "plan-counter-unit" }, heading)),
    onRefresh ? el("button", {
      class: "btn ghost sm plan-counter-refresh",
      type: "button",
      disabled: loading,
      "aria-label": "Refresh free wallet availability",
      onclick: onRefresh,
    }, sidebarIcon("refresh")) : null),
  ratio == null ? null : el("div", { class: "plan-counter-track", "aria-hidden": "true" },
    el("span", { class: "plan-counter-fill", style: `--fill:${ratio.toFixed(4)}` })),
  el("p", { class: "small muted plan-counter-note" }, summary));
}
