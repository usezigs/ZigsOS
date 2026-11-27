// @ts-check
import { portfolioGeometry } from "./portfolio-geometry.js";
import { chartSvg } from "./portfolio-chart-dom.js";
/** @typedef {typeof import('./portfolio-chart-dom.js').portfolioChartDom} DomFactory */
/** @typedef {import('./portfolio-geometry.js').Geometry} Geometry */
const DRAW_MS = 520;
const reducedMotion = () =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches !== false;
/** Exact chart presentation; RAF batches pointer input, never financial geometry. The first line
 * of a chart is uncovered once from left to right; its path is complete from the first frame. */
export class PortfolioChartMotion {
  /** @param {ReturnType<DomFactory>} dom @param {(x:number)=>void} pointer */
  constructor(dom, pointer) {
    this.dom = dom; this.pointer = pointer;
    this.target = portfolioGeometry([], 600, 192);
    this.frame = 0; this.destroyed = false; this._selected = -1;
    /** @type {number|null} */
    this.pointerX = null;
    this.drawn = false;
    /** @type {Animation[]} */
    this.draws = [];
  }
  /** Uncovers the finished line once. Inspection and reduced motion show it whole; a new shape
   * replaces the exact path under the same cover. */
  draw() {
    if (this.drawn || !this.target.vertices.some((p, i) => i > 0 && !p.breakBefore)) return;
    this.drawn = true;
    const { dom } = this;
    if (reducedMotion() || document.hidden || typeof dom.line.animate !== "function") return;
    dom.root.dataset.drawing = "true";
    const frames = [{ clipPath: "inset(-8px 100% -8px -8px)" },
      { clipPath: "inset(-8px -8px -8px -8px)" }];
    const timing = { duration: DRAW_MS, easing: "cubic-bezier(.4,0,.2,1)" };
    this.draws = [dom.line, dom.area, dom.dots].map((node) => node.animate(frames, timing));
    this.draws.push(dom.end.animate([{ opacity: 0 }, { opacity: 0, offset: .85 }, { opacity: 1 }],
      timing));
    const done = this.draws[0];
    void done.finished.then(() => { if (this.draws[0] === done) this.finishDraw(); }, () => {});
  }
  finishDraw() {
    if (!this.draws.length) return;
    const draws = this.draws; this.draws = [];
    for (const draw of draws) draw.cancel();
    this.dom.root.dataset.drawing = "false";
  }
  get selected() { return this._selected; }
  /** Selection and the caller's exact header/ARIA update share one synchronous task.
   * @param {number} index */
  set selected(index) {
    if (this.destroyed) return;
    this._selected = index;
    if (index >= 0) this.finishDraw();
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
    this.target = target; this._selected = -1; this.pointerX = null;
    this.paintGeometry();
    this.dom.root.dataset.animating = "false";
    this.draw();
  }
  paintGeometry() {
    if (this.destroyed) return;
    const { dom, target } = this;
    dom.line.setAttribute("d", target.line); dom.area.setAttribute("d", target.area);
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
    this.finishDraw();
    this.destroyed = true; cancelAnimationFrame(this.frame);
    this.frame = 0; this.pointerX = null;
    this.dom.root.dataset.animating = "false";
  }
}
