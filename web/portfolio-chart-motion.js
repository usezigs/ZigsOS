// @ts-check
import { portfolioGeometry } from "./portfolio-geometry.js";
import { chartSvg } from "./portfolio-chart-dom.js";
/** @typedef {typeof import('./portfolio-chart-dom.js').portfolioChartDom} DomFactory */
/** @typedef {import('./portfolio-geometry.js').Geometry} Geometry */
/** Exact chart presentation; RAF batches pointer input, never financial geometry. */
export class PortfolioChartMotion {
  /** @param {ReturnType<DomFactory>} dom @param {(x:number)=>void} pointer */
  constructor(dom, pointer) {
    this.dom = dom; this.pointer = pointer;
    this.target = portfolioGeometry([], 600, 192);
    this.frame = 0; this.destroyed = false; this._selected = -1;
    /** @type {number|null} */
    this.pointerX = null;
  }
  get selected() { return this._selected; }
  /** Selection and the caller's exact header/ARIA update share one synchronous task.
   * @param {number} index */
  set selected(index) {
    if (this.destroyed) return;
    this._selected = index;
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
    this.destroyed = true; cancelAnimationFrame(this.frame);
    this.frame = 0; this.pointerX = null;
    this.dom.root.dataset.animating = "false";
  }
}
