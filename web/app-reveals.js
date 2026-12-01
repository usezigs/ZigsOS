// Presentation-only first-impression reveals (items 141-150).
// Never gates or delays wallet state, actions, or numbers; respects reduced motion.
const countedValues = new Map();
let homeRevealed = false;
let scrollObs = null;

const reduced = () => typeof matchMedia === "function"
  && matchMedia("(prefers-reduced-motion: reduce)").matches;

function parseNumber(text) {
  const m = String(text || "").match(/^([^0-9-]*)(-?\d+(?:,\d{3})*(?:\.\d+)?)(.*)$/);
  if (!m) return null;
  const raw = m[2].replace(/,/g, "");
  const val = Number(raw);
  if (!Number.isFinite(val)) return null;
  const dec = (raw.split(".")[1] || "").length;
  return { pre: m[1], val, dec, suf: m[3] };
}

function countUp(node, parsed) {
  if (reduced() || parsed.val === 0) return;
  const start = performance.now();
  const dur = 600;
  const step = (now) => {
    if (!node.isConnected) return;
    const t = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - t, 3);
    const cur = (parsed.val * eased).toFixed(parsed.dec);
    node.textContent = parsed.pre + cur + parsed.suf;
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function syncNumbers() {
  const sel = ".balance-figure, .portfolio-total-value, .portfolio-kpi-value";
  let idx = 0;
  for (const node of document.querySelectorAll(sel)) {
    const key = (idx++) + ":" + node.className;
    const text = (node.textContent || "").trim();
    const prev = countedValues.get(key);
    if (prev === text) continue;
    countedValues.set(key, text);
    if (prev === undefined) {
      const parsed = parseNumber(text);
      if (parsed && parsed.val > 0) countUp(node, parsed);
    } else if (!reduced()) {
      node.classList.remove("digit-roll");
      void node.offsetWidth;
      node.classList.add("digit-roll");
    }
  }
}

function ensureScrollObserver() {
  const IO = globalThis.IntersectionObserver;
  if (scrollObs || typeof IO !== "function") return scrollObs;
  scrollObs = new IO((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.setAttribute("data-in-view", "1");
      scrollObs.unobserve(e.target);
    }
  }, { threshold: 0.12 });
  return scrollObs;
}

export function runReveals() {
  if (typeof document === "undefined") return;
  const home = document.getElementById("panel-overview");
  if (home && !homeRevealed) {
    homeRevealed = true;
    home.setAttribute("data-home-reveal", "1");
  }
  syncNumbers();
  const obs = ensureScrollObserver();
  for (const card of document.querySelectorAll(".earn-card, .earn-track-card, .yield-track-card")) {
    if (card.hasAttribute("data-in-view")) continue;
    if (reduced() || !obs) card.setAttribute("data-in-view", "1");
    else obs.observe(card);
  }
}
