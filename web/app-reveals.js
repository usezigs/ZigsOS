// Only decorative cards may enter. Never rewrite displayed financial values.
let scrollObs = null;

const reduced = () => typeof matchMedia === "function"
  && matchMedia("(prefers-reduced-motion: reduce)").matches;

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
  const obs = ensureScrollObserver();
  for (const card of document.querySelectorAll(".earn-card, .earn-track-card, .yield-track-card")) {
    if (card.hasAttribute("data-in-view")) continue;
    if (reduced() || !obs) card.setAttribute("data-in-view", "1");
    else obs.observe(card);
  }
}
