// Tactile visual primitives for Zigs Earn: micro-haptics, Aave Pro-style
// mini sparklines, capacity micro-rings, and pointer-scrubbable SVG charts.
import { el } from "./app-dom.js";
import { buildProjectionPaths } from "./earn-model.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export function hapticTap(ms = 8) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(ms);
    }
  } catch {}
}

export function svgNode(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  for (const child of children) node.appendChild(child);
  return node;
}

export function miniSparkline(values, color = "#34d399") {
  const w = 64;
  const h = 22;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [
    Math.round((2 + (i / (values.length - 1)) * (w - 6)) * 10) / 10,
    Math.round((h - 3 - ((v - min) / span) * (h - 6)) * 10) / 10,
  ]);
  const d = pts.map(([x, y], i) => (i ? "L" : "M") + x + " " + y).join(" ");
  const [ex, ey] = pts[pts.length - 1];
  return svgNode("svg", {
    class: "earn-spark",
    viewBox: "0 0 " + w + " " + h,
    "aria-hidden": "true",
  }, [
    svgNode("path", { d, fill: "none", stroke: color, "stroke-width": "1.6", "stroke-linecap": "round" }),
    svgNode("circle", { cx: ex, cy: ey, r: "2.4", fill: color }),
  ]);
}

export function capacityRing(pct, color = "#34d399") {
  const clamped = Math.min(100, Math.max(0, Number(pct) || 0));
  const c = 37.7;
  const off = Math.round(c * (1 - clamped / 100) * 10) / 10;
  return svgNode("svg", {
    class: "earn-ring",
    viewBox: "0 0 16 16",
    "aria-hidden": "true",
  }, [
    svgNode("circle", { cx: "8", cy: "8", r: "6", class: "earn-ring-track" }),
    svgNode("circle", {
      cx: "8", cy: "8", r: "6",
      class: "earn-ring-fill",
      stroke: color,
      "stroke-dasharray": String(c),
      "stroke-dashoffset": String(off),
    }),
  ]);
}

export function scrubbableChart({
  series,
  width = 460,
  height = 148,
  stroke = "#34d399",
  gradId = "earnScrubGrad",
  horizonLabel = "1Y",
  unit = "ZEC",
}) {
  const paths = buildProjectionPaths(series, width, height);
  const pad = 14;
  const baseAmt = series[0]?.total ?? 0;
  const ys = series.map((p) => p.total);
  const minY = Math.min(...ys);
  const spanY = Math.max(0.0001, Math.max(...ys) - minY);
  const toXY = (idx) => {
    const p = series[idx];
    const x = pad + (idx / Math.max(1, series.length - 1)) * (width - pad * 2);
    const y = (height - pad) - ((p.total - minY) / spanY) * (height - pad * 2);
    return { x, y, p };
  };
  const cross = svgNode("line", { class: "earn-crosshair", x1: "0", y1: "8", x2: "0", y2: String(height - 8) });
  const hoverDot = svgNode("circle", { class: "earn-hover-dot", cx: paths.endX, cy: paths.endY, r: "4.5", fill: stroke });
  const grad = svgNode("linearGradient", { id: gradId, x1: "0", y1: "0", x2: "0", y2: "1" }, [
    svgNode("stop", { offset: "0%", "stop-color": stroke, "stop-opacity": "0.30" }),
    svgNode("stop", { offset: "100%", "stop-color": stroke, "stop-opacity": "0.0" }),
  ]);
  const svg = svgNode("svg", {
    class: "earn-chart-svg",
    viewBox: "0 0 " + width + " " + height,
    preserveAspectRatio: "none",
    role: "img",
    "aria-label": "Interactive projected growth curve over " + horizonLabel,
  }, [
    svgNode("defs", {}, [grad]),
    svgNode("line", { class: "earn-grid-line", x1: "14", y1: "38", x2: "446", y2: "38" }),
    svgNode("line", { class: "earn-grid-line", x1: "14", y1: "92", x2: "446", y2: "92" }),
    svgNode("path", { d: paths.area, fill: "url(#" + gradId + ")" }),
    svgNode("path", { class: "earn-line-path earn-draw-path", d: paths.line, stroke }),
    cross,
    svgNode("circle", { class: "earn-pulse-ring", cx: paths.endX, cy: paths.endY, r: "8", fill: stroke }),
    hoverDot,
  ]);
  const badge = el("div", { class: "earn-scrub-pill fig", "aria-live": "polite" },
    "Hover or drag curve to inspect " + horizonLabel + " trajectory");
  const wrap = el("div", { class: "earn-chart-wrap is-interactive" }, badge, svg);
  const updateAt = (clientX) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const idx = Math.round(ratio * (series.length - 1));
    const { x, y, p } = toXY(idx);
    cross.setAttribute("x1", x.toFixed(1));
    cross.setAttribute("x2", x.toFixed(1));
    cross.classList.add("is-on");
    hoverDot.setAttribute("cx", x.toFixed(1));
    hoverDot.setAttribute("cy", y.toFixed(1));
    const gain = Math.max(0, p.total - baseAmt);
    badge.textContent = "Day " + Math.round(p.day) + "  ·  +" + gain.toFixed(5) + " " + unit
      + "  (" + p.total.toFixed(4) + " " + unit + ")";
    badge.classList.add("is-active");
  };
  wrap.addEventListener("pointermove", (e) => updateAt(e.clientX));
  wrap.addEventListener("pointerdown", (e) => { hapticTap(6); updateAt(e.clientX); });
  wrap.addEventListener("pointerleave", () => {
    cross.classList.remove("is-on");
    hoverDot.setAttribute("cx", String(paths.endX));
    hoverDot.setAttribute("cy", String(paths.endY));
    badge.textContent = "Hover or drag curve to inspect " + horizonLabel + " trajectory";
    badge.classList.remove("is-active");
  });
  return wrap;
}
