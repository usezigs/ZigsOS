// Fingerprint ridge animation inside the original zebra alpha mask (.nav-zebra).
// Keeps the outer zebra silhouette pixel-identical while animating the inner ridges on hover/click.

const SVG_NS = "http://www.w3.org/2000/svg";

// 49 ridge centerlines traced from /assets/brand/rail-zebra.png, sorted outward from cheek whorl.
const RIDGES = [
  "M53 89Q51 82 52.5 79.0L54 76",
  "M60 70Q62 72 62.0 75.5L62 79",
  "M45 89Q44 82 45.5 77.5Q47 73 49.5 70.5Q52 68 55.0 68.0L58 68",
  "M59 96L71 101",
  "M69 74L69 79",
  "M73 88L73 95",
  "M39 94Q37 81 40.5 74.0L44 67",
  "M60 61Q66 66 67.0 69.0L68 72",
  "M47 64L52 61",
  "M62 54Q69 59 71.5 63.5Q74 68 74.0 77.0L74 86",
  "M59 105L76 112",
  "M73 102L78 106",
  "M31 103L33 98",
  "M17 86Q31 69 38.5 62.5Q46 56 48.5 55.0L51 54",
  "M54 111L69 117",
  "M53 53L60 53",
  "M17 98L30 80",
  "M37 106Q36 118 37.5 121.5L39 125",
  "M29 120Q28 113 29.0 109.0L30 105",
  "M84 58Q87 66 92.5 70.0L98 74",
  "M56 121L69 126",
  "M20 72Q31 60 38.5 54.0Q46 48 51.0 46.5Q56 45 59.0 45.5Q62 46 68.0 50.5"
    + "Q74 55 77.5 62.0Q81 69 81.5 77.0Q82 85 81.0 86.5Q80 88 77.5 87.5L75 87",
  "M21 111L23 103",
  "M55 129L65 133",
  "M89 77Q108 84 110.0 87.5L112 91",
  "M85 57Q92 56 90.5 53.0L89 50",
  "M94 65L104 69",
  "M23 60Q37 46 44.5 42.5Q52 39 60.0 40.0Q68 41 74.5 47.0L81 53",
  "M89 84Q102 88 104.5 90.0Q107 92 105.5 98.0L104 104",
  "M98 51L100 61",
  "M35 40L47 34",
  "M49 33Q65 33 69.5 35.0Q74 37 78.0 40.5L82 44",
  "M106 70L111 73",
  "M109 108L111 101",
  "M70 28L82 35",
  "M100 75Q111 78 114.0 81.0Q117 84 118.0 90.0L119 96",
  "M113 71L118 78",
  "M46 27Q54 25 60.5 25.5L67 26",
  "M92 32Q102 45 103.0 49.5L104 54",
  "M113 109L118 98",
  "M114 110L120 108",
  "M82 20Q81 25 82.5 27.5L84 30",
  "M52 20L64 19",
  "M124 103L126 97",
  "M66 14L73 15",
  "M94 23L96 18",
  "M89 25Q89 18 90.5 14.0L92 10",
  "M85 13L89 8",
  "M96 14L98 9",
];

let pulseTimer = 0;
let introPlayed = false;
let baseFaviconHref = null;
let heroParallaxMounted = false;

const APPROVAL_FAVICON = "data:image/svg+xml," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">'
  + '<rect width="32" height="32" rx="8" fill="#141416"/>'
  + '<path d="M8 10h16M8 16h12M8 22h16" stroke="#f4f3f0" stroke-width="2.4" stroke-linecap="round"/>'
  + '<circle cx="24" cy="22" r="4.5" fill="#f59e0b"/>'
  + "</svg>",
);

/** Updates the browser tab favicon when approvals are waiting (item 121). */
export function syncApprovalFavicon(pending) {
  const link = typeof document !== "undefined" ? document.querySelector('link[rel~="icon"]') : null;
  if (!link) return;
  if (baseFaviconHref === null) baseFaviconHref = link.getAttribute("href") || "/favicon.ico";
  const next = pending > 0 ? APPROVAL_FAVICON : baseFaviconHref;
  if (link.getAttribute("href") !== next) link.setAttribute("href", next);
}

/** Subtle 4px pointer parallax and tab-visibility pause for hero zebra art (items 123–124). */
export function mountHeroParallax() {
  if (heroParallaxMounted || typeof window === "undefined") return;
  heroParallaxMounted = true;
  document.addEventListener("visibilitychange", () => {
    document.documentElement.toggleAttribute("data-tab-hidden", document.hidden);
  });
  window.addEventListener("pointermove", (ev) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const x = ((ev.clientX / (window.innerWidth || 1)) - 0.5) * 8;
    const y = ((ev.clientY / (window.innerHeight || 1)) - 0.5) * 8;
    document.documentElement.style.setProperty("--hero-px", x.toFixed(1) + "px");
    document.documentElement.style.setProperty("--hero-py", y.toFixed(1) + "px");
  }, { passive: true });
}

function buildRidgeSvg() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 144 144");
  svg.setAttribute("class", "nav-zebra-ridges");
  svg.setAttribute("aria-hidden", "true");
  RIDGES.forEach((d, i) => {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("pathLength", "100");
    path.setAttribute("class", "nav-zebra-ridge");
    path.style.setProperty("--i", String(i));
    path.style.setProperty("--dir", i % 3 === 1 ? "-1" : "1");
    path.style.setProperty("--spd", String((i % 4) * 0.25));
    svg.append(path);
  });
  return svg;
}

/** Mounts the masked fingerprint ridge SVG inside .side > .logo .nav-zebra once. */
export function mountLogoMotion(logo) {
  const mark = logo?.querySelector(".nav-zebra");
  if (!mark || mark.dataset.zebraMotion === "1") return;
  mark.dataset.zebraMotion = "1";
  const base = document.createElement("span");
  base.className = "nav-zebra-base";
  const beam = document.createElement("span");
  beam.className = "nav-zebra-beam";
  mark.replaceChildren(base, beam, buildRidgeSvg());
  if (!introPlayed) {
    introPlayed = true;
    logo.classList.add("logo-intro");
    setTimeout(() => logo.classList.remove("logo-intro"), 960);
  }
}

/** Reflects live engine startup breath and payment-signing sweep on the sidebar logo. */
export function syncLogoState(logo, { loading = false, signing = false } = {}) {
  if (!logo) return;
  logo.toggleAttribute("data-logo-loading", !!loading);
  logo.toggleAttribute("data-logo-signing", !!signing);
}

function spawnSilverPoints(logo) {
  if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
  const host = logo.querySelector(".nav-zebra");
  if (!host) return;
  const wrap = document.createElement("span");
  wrap.className = "logo-sparks";
  wrap.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 10; i++) {
    const pt = document.createElement("span");
    pt.className = "logo-spark";
    const ang = (i / 10) * Math.PI * 2;
    pt.style.setProperty("--sx", (Math.cos(ang) * 26).toFixed(1) + "px");
    pt.style.setProperty("--sy", (Math.sin(ang) * 26).toFixed(1) + "px");
    wrap.append(pt);
  }
  host.append(wrap);
  setTimeout(() => wrap.remove(), 560);
}

/** Plays a radial fingerprint unlock ripple outward from the cheek whorl on click. */
export function pulseLogo(logo) {
  if (!logo) return;
  clearTimeout(pulseTimer);
  logo.classList.remove("logo-pulse");
  void logo.offsetWidth;
  logo.classList.add("logo-pulse");
  spawnSilverPoints(logo);
  pulseTimer = setTimeout(() => logo.classList.remove("logo-pulse"), 760);
}
