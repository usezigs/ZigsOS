// @ts-check
import { portfolioGeometry } from "./portfolio-geometry.js";
import { chartSvg } from "./portfolio-chart-dom.js";
import { createInterfaceMotionScope } from "./interface-motion.js";
/** @typedef {typeof import('./portfolio-chart-dom.js').portfolioChartDom} DomFactory */
/** @typedef {import('./portfolio-geometry.js').Geometry} Geometry */

// The first line is uncovered once from left to right. Its path is complete from the first frame;
// only a clip moves, so no intermediate value is drawn.
const DRAW_FRAMES = { clipPath: ["inset(-8px 100% -8px -8px)", "inset(-8px -8px -8px -8px)"] };
const END_FRAMES = { opacity: [0, 0, 1], offset: [0, .85, 1] };
const DRAW_TIMING = { duration: .52, ease: [.4, 0, .2, 1] };

function animateArrival(node, frames, { duration, ease }) {
  return node.animate(frames, {
    duration: duration * 1000,
    easing: Array.isArray(ease) ? "cubic-bezier(" + ease.join(",") + ")" : ease,
  });
}

const pt = (v) => `${v.x.toFixed(3)},${v.y.toFixed(3)}`;
const gapBridges = (vertices) => vertices.slice(1)
  .map((cur, i) => (cur.breakBefore && vertices[i].point.value === cur.point.value
    ? `M${pt(vertices[i])}L${pt(cur)}` : "")).join("");

function baselinePath(target) {
  const { vertices, width, height, area } = target;
  if (!width || !height) return { guide: "", fill: area };
  if (vertices.length > 1) return { guide: gapBridges(vertices), fill: area };
  const x0 = 8, x1 = Math.max(x0, width - 8).toFixed(3);
  const y = (vertices[0]?.y ?? height * 0.62).toFixed(3);
  const bottom = Math.max(0, height - 10).toFixed(3);
  const flatFill = `M${x0},${y}L${x1},${y}L${x1},${bottom}L${x0},${bottom}Z`;
  return { guide: `M${x0},${y}L${x1},${y}`, fill: area || flatFill };
}

function canShowArrival(root, plot, win) {
  if (!root.isConnected || root.contains(root.ownerDocument.activeElement)) return false;
  const bounds = plot.getBoundingClientRect();
  return bounds.width > 0 && bounds.height > 0 && bounds.bottom > 0
    && bounds.right > 0 && bounds.top < win.innerHeight && bounds.left < win.innerWidth;
}

/** Exact chart presentation; RAF batches pointer input, never financial geometry. The first line
 * of a chart is uncovered once from left to right; inspection ends that at once. */
export class PortfolioChartMotion {
  /** @param {ReturnType<DomFactory>} dom @param {(x:number)=>void} pointer */
  constructor(dom, pointer) {
    this.dom = dom; this.pointer = pointer;
    this.target = portfolioGeometry([], 600, 192);
    this.frame = 0; this.destroyed = false; this._selected = -1;
    /** @type {number|null} */
    this.pointerX = null;
    this.arrivalFrame = 0; this.arrivalSeen = false;
    this.arrivalScope = null;
  }
  get selected() { return this._selected; }
  /** Selection and the caller's exact header/ARIA update share one synchronous task.
   * @param {number} index */
  set selected(index) {
    if (this.destroyed) return;
    this._selected = index;
    if (index >= 0 && (!this.arrivalSeen || this.arrivalScope)) this.settleArrival();
    this.paintMarker();
  }
  queue() {
    if (!this.frame && !this.destroyed && this.pointerX !== null)
      this.frame = requestAnimationFrame(() => this.tick());
  }
  /** @param {Geometry} target */
  shape(target) {
    if (this.destroyed) return;
    cancelAnimationFrame(this.frame); this.frame = 0;
    if (this.arrivalScope) this.settleArrival();
    this.target = target; this._selected = -1; this.pointerX = null;
    this.paintGeometry();
    this.dom.root.dataset.animating = "false";
    this.queueArrival();
  }
  queueArrival() {
    if (this.arrivalSeen || this.arrivalFrame
      || !this.target.vertices.some((vertex, index) => index > 0 && !vertex.breakBefore)) return;
    // The factory can build detached. Read the settled plot after the native mount.
    this.arrivalFrame = requestAnimationFrame(() => this.playArrival());
  }
  playArrival() {
    this.arrivalFrame = 0; this.arrivalSeen = true;
    const { root, plot, line, area, dots, end } = this.dom;
    const win = root.ownerDocument.defaultView;
    if (this.destroyed || !win?.matchMedia || !line.animate
      || !canShowArrival(root, plot, win)) return;
    const scope = createInterfaceMotionScope(root);
    this.arrivalScope = scope;
    const play = (node, frames) => scope.play(animateArrival, node, frames, "content", DRAW_TIMING);
    const effects = [line, area, dots].map((node) => play(node, DRAW_FRAMES));
    if (!effects[0]) { this.settleArrival(); return; }
    effects.push(play(end, END_FRAMES));
    root.dataset.drawing = "true";
    const settle = () => {
      if (this.arrivalScope !== scope) return;
      effects.forEach((effect) => scope.cancel(effect));
      this.settleArrival();
    };
    scope.on(root, "focusin", settle);
    scope.on(win, "scroll", settle, { passive: true, capture: true });
    void effects[0].finished.then(settle, settle);
  }
  settleArrival() {
    this.arrivalSeen = true;
    cancelAnimationFrame(this.arrivalFrame); this.arrivalFrame = 0;
    const scope = this.arrivalScope;
    this.arrivalScope = null;
    scope?.destroy();
    if (scope) this.dom.root.dataset.drawing = "false";
  }
  paintGeometry() {
    if (this.destroyed) return;
    const { dom, target } = this;
    const base = baselinePath(target);
    dom.baseline.dataset.flat = String(target.vertices.length <= 1);
    dom.baseline.setAttribute("d", base.guide);
    dom.line.setAttribute("d", target.line);
    dom.area.setAttribute("d", base.fill);
    const end = target.vertices.at(-1);
    dom.end.style.display = end ? "" : "none";
    dom.end.setAttribute("cx", String(end?.x ?? 0));
    dom.end.setAttribute("cy", String(end?.y ?? 0));
    const hasGaps = target.vertices.some((p, i) => i > 0 && p.breakBefore);
    const flat = target.vertices.length > 0
      && target.vertices.every((p) => p.point.value === target.vertices[0].point.value);
    dom.root.dataset.gaps = String(hasGaps);
    dom.root.dataset.flat = String(flat);
    const marked = target.vertices.filter((p, i, list) =>
      (i === 0 || p.breakBefore || !list[i + 1] || list[i + 1].breakBefore));
    dom.dots.replaceChildren(...marked.map((p) => chartSvg("circle", {
      cx: String(p.x), cy: String(p.y), r: "2.5", fill: "currentColor" })));
  }
  paintMarker() {
    const vertex = this.target.vertices[this.selected];
    if (!vertex) return;
    for (const dot of [this.dom.halo, this.dom.marker]) {
      dot.setAttribute("cx", String(vertex.x));
      dot.setAttribute("cy", String(vertex.y));
    }
    this.dom.crosshair.setAttribute("x1", String(vertex.x));
    this.dom.crosshair.setAttribute("x2", String(vertex.x));
  }
  tick() {
    this.frame = 0;
    if (this.destroyed) return;
    if (this.pointerX !== null) {
      const x = this.pointerX; this.pointerX = null; this.pointer(x);
    }
  }
  destroy() {
    this.settleArrival();
    this.destroyed = true; cancelAnimationFrame(this.frame);
    this.frame = 0; this.pointerX = null;
    this.dom.root.dataset.animating = "false";
  }
}
