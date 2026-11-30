// GPU-composited rolling odometer counter for the free Individual wallet launch offer.
import { el } from "./app-dom.js";
import { sidebarIcon } from "./sidebar-icons.js";

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
const reducedMotion = () => typeof matchMedia === "function"
  && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function rollingDigits(count, ariaLabel) {
  const formatted = Number.isFinite(count) ? Math.max(0, Math.floor(count)).toLocaleString("en-US") : "—";
  const chars = [...formatted];
  const total = chars.length;
  const animate = !reducedMotion();
  const reels = [];
  const slots = chars.map((ch, index) => {
    if (!/^\d$/.test(ch)) {
      return el("span", { class: "plan-odometer-sep", "aria-hidden": "true" }, ch);
    }
    const digit = Number(ch);
    const start = animate ? (digit + 6) % 10 : digit;
    const delayMs = Math.min(220, (total - 1 - index) * 32);
    const reel = el("span", {
      class: "plan-odometer-reel",
      style: `--digit:${start};--stagger:${delayMs}ms`,
    }, DIGITS.map((d) => el("span", { class: "plan-odometer-cell" }, d)));
    if (animate) reels.push([reel, digit]);
    return el("span", { class: "plan-odometer-slot", "aria-hidden": "true" }, reel);
  });
  if (reels.length && typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const [reel, digit] of reels) {
        if (reel.isConnected) reel.style.setProperty("--digit", String(digit));
      }
    }));
  }
  return el("span", { class: "plan-odometer", "data-value": formatted },
    el("span", { class: "sr-only" }, ariaLabel || formatted),
    ...slots);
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
    rollingDigits(count, label),
    el("span", { class: "plan-counter-pill-label" }, suffix));
}

export function launchCounterCard({ count, limit, live, statusText, error, loading, onRefresh }) {
  const ratio = live && limit > 0 ? Math.max(0, Math.min(1, count / limit)) : 1;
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
      Number.isFinite(count) ? rollingDigits(count, `${count.toLocaleString("en-US")} ${heading}`) : null,
      el("span", { class: "plan-counter-unit" }, heading)),
    onRefresh ? el("button", {
      class: "btn ghost sm plan-counter-refresh",
      type: "button",
      disabled: loading,
      "aria-label": "Refresh free wallet availability",
      onclick: onRefresh,
    }, sidebarIcon("refresh")) : null),
  el("div", { class: "plan-counter-track", "aria-hidden": "true" },
    el("span", { class: "plan-counter-fill", style: `--fill:${ratio.toFixed(4)}` })),
  el("p", { class: "small muted plan-counter-note" }, summary));
}
