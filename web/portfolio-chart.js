// @ts-check
import { PORTFOLIO_RANGES, portfolioMoney, portfolioPoints,
  samplePortfolio } from "./portfolio-model.js";
import { nearestPortfolioPoint, portfolioGeometry } from "./portfolio-geometry.js";
import { historyByDate, portfolioChartDom } from "./portfolio-chart-dom.js";
import { PortfolioChartMotion } from "./portfolio-chart-motion.js";
import { portfolioEndpointContent, portfolioHeaderContent,
  portfolioStateContent } from "./portfolio-chart-content.js";
import { bindPortfolioInteraction } from "./portfolio-interaction.js";
/** @typedef {import('./portfolio-types').PortfolioChartProps & {
 * viewOnlyUsdc?: boolean, pendingZec?: boolean }} Props */
/** @typedef {import('./portfolio-types').PortfolioRange} Range */
const HEIGHT = 96;

class PortfolioChart {
  /** @param {Props} props */
  constructor(props) {
    this.props = props;
    this.dom = portfolioChartDom(PORTFOLIO_RANGES);
    this.updateHistory = historyByDate(this.dom.root);
    this.width = 600; this.height = HEIGHT; this.summaryWidth = 0; this.selected = -1;
    this.signature = "";
    this.rangeFrame = 0;
    this.largestValue = 0;
    this.retryTimer = 0; this.retryUntil = 0;
    /** @type {Props|null} */
    this.pendingProps = null;
    this.measure = document.createElement("canvas").getContext("2d");
    this.abort = new AbortController();
    this.motion = new PortfolioChartMotion(this.dom, (x) => {
      const width = this.dom.plot.getBoundingClientRect().width || this.width;
      if (this.motion.target.vertices.length) this.select(nearestPortfolioPoint(
        this.motion.target.vertices, x * this.motion.target.width / width));
    });
    this.interaction = bindPortfolioInteraction(this.dom.plot, {
      selectX: (x) => { this.motion.pointerX = x; this.motion.queue(); },
      reset: () => this.reset(), enabled: () => this.dom.plot.getAttribute("aria-disabled") ===
        "false",
      key: (key) => this.key(key),
    });
    this.resizeFrame = 0;
    this.observer = new ResizeObserver(() => {
      if (this.resizeFrame) return;
      this.resizeFrame = requestAnimationFrame(() => {
        this.resizeFrame = 0;
        this.measurePlot();
      });
    });
    this.bindRanges();
    this.dom.root.addEventListener("focusout", () => queueMicrotask(() => {
      if (!this.motion.destroyed && !this.dom.root.contains(document.activeElement))
        this.props.onInteractionEnd?.();
    }), { signal: this.abort.signal });
    this.dom.retry.addEventListener("click", () => this.props.onRetry(),
      { signal: this.abort.signal });
    this.update(props);
    void document.fonts.ready.then(() => { if (!this.motion.destroyed) this.fitValue(); });
  }
  measurePlot(fit = false) {
    const { plot, root, value } = this.dom;
    const width = Math.max(160, plot.clientWidth || root.clientWidth);
    const height = Math.max(72, plot.clientHeight);
    if (width !== this.width || height !== this.height) this.resize(width, height);
    else if (fit || (value.clientWidth && value.clientWidth !== this.summaryWidth)) this.fitValue();
  }
  /** Keep the selected observation stable while the viewport itself changes.
   * @param {number} width @param {number} height */
  resize(width, height) {
    const at = this.motion.target.vertices[this.selected]?.point.at;
    this.width = width; this.height = height; this.drawGeometry();
    this.selected = this.motion.target.vertices.findIndex((vertex) => vertex.point.at === at);
    this.motion.selected = this.selected; this.updateHeader(); this.fitValue();
  }
  bindRanges() {
    this.dom.buttons.forEach((button) => {
      button.addEventListener("click", () => {
        cancelAnimationFrame(this.rangeFrame);
        this.props.onRange(/** @type {Range} */ (button.dataset.range));
      }, { signal: this.abort.signal });
      button.addEventListener("keydown", (ev) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) return;
        ev.preventDefault();
        const enabled = this.dom.buttons.filter(item => !item.disabled && !item.hidden);
        const count = enabled.length, index = enabled.indexOf(button);
        if (index < 0) return;
        const step = ev.key === "ArrowLeft" ? -1 : 1;
        const at = ev.key === "Home" ? 0 : ev.key === "End" ? count - 1
          : (index + step + count) % count;
        const next = enabled[at];
        next.focus();
        cancelAnimationFrame(this.rangeFrame);
        this.rangeFrame = requestAnimationFrame(() => {
          if (!next.hidden && !next.disabled) next.click();
        });
      }, { signal: this.abort.signal });
    });
  }
  updateHeader() {
    const { motion } = this;
    const content = portfolioHeaderContent(this.props, motion.target, this.selected);
    const text = portfolioMoney(content.value);
    this.updateHeaderLabels(content, text);
    this.updateHeaderAria(content);
    motion.queue();
  }
  updateHeaderLabels(content, text) {
    const { dom } = this;
    if (dom.value.textContent !== text) {
      // Prefer thousands boundaries over splitting off the last cent at large text sizes.
      const groups = text.split(",");
      dom.value.replaceChildren(...groups.flatMap((part, index) =>
        index ? [",", document.createElement("wbr"), part] : [part]));
    }
    dom.title.textContent = content.title === "Total portfolio value"
      ? "Estimated portfolio value" : content.title;
    dom.date.textContent = content.date;
    dom.root.dataset.scrubbing = String(this.selected >= 0);
    dom.root.dataset.direction = content.direction;
    dom.value.setAttribute("aria-label", content.value === null ? "Value unavailable" : text);
    this.updateHeaderChange(content);
    dom.root.dataset.valueStatus = content.value === null ? "unavailable" : "available";
    if (content.value === null) dom.value.style.removeProperty("font-size");
  }
  updateHeaderChange(content) {
    const { dom } = this;
    dom.changeValue.textContent = content.recordedAt || content.change;
    dom.changeLabel.textContent = content.label;
    if (this.props.loading && content.value ===
      null) dom.changeLabel.textContent = "Checking market prices…";
    const verifiedZero = !this.props.current.missing.length && this.props.current.value === 0;
    if (this.props.failed && !verifiedZero) dom.changeLabel.textContent = this.props.priceError ===
      "not_configured"
      ? "Market prices are not enabled" : "Market price update failed";
    dom.changeValue.hidden = !dom.changeValue.textContent;
    dom.changeLabel.hidden = !dom.changeLabel.textContent;
  }
  updateHeaderAria(content) {
    const { dom, motion } = this;
    if (dom.plot.getAttribute("aria-disabled") === "true") return;
    dom.plot.setAttribute("aria-valuenow", String(this.selected < 0
      ? Math.max(0, motion.target.vertices.length - 1) : this.selected));
    dom.plot.setAttribute("aria-valuetext", content.value === null ? "Value unavailable"
      : portfolioMoney(content.value) + ", " + content.date);
  }
  /** @param {number} index */
  select(index) {
    if (index === this.selected) return;
    this.selected = index; this.motion.selected = index; this.updateHeader();
  }
  reset() {
    this.motion.pointerX = null; this.select(-1);
    const pending = this.pendingProps;
    this.pendingProps = null;
    if (pending) this.update(pending);
    this.props.onInteractionEnd?.();
  }
  fitValue() {
    const value = this.dom.value;
    this.summaryWidth = value.clientWidth || this.width;
    if (!this.measure || this.dom.root.dataset.valueStatus === "unavailable") return;
    const styles = getComputedStyle(value);
    const base = parseFloat(styles.getPropertyValue("--portfolio-balance-base")) || 46;
    const largest = Math.max(this.props.current.value ?? 0, this.largestValue);
    this.measure.font = `${styles.fontWeight} ${base}px ${styles.fontFamily}`;
    const measured = this.measure.measureText(portfolioMoney(largest)).width;
    const fitted = Math.min(base, base * (this.summaryWidth - 4) / Math.max(1, measured));
    value.style.fontSize = `max(1rem, ${fitted.toFixed(2)}px)`;
  }
  updateRetry() {
    const remaining = Math.max(0, this.retryUntil - performance.now());
    const { retry, countdown, retryStatus } = this.dom;
    const wasDisabled = retry.disabled;
    retry.disabled = this.props.loading || remaining > 0;
    if (retry.hidden || retry.disabled) retryStatus.textContent = "";
    else if (wasDisabled) retryStatus.textContent = "Retry available";
    countdown.textContent = "";
    if (retry.hidden) return;
    if (this.props.loading) { countdown.textContent = "Retrying…"; return; }
    if (remaining <= 0) return;
    countdown.textContent = Math.ceil(remaining / 1000) + "s";
    this.retryTimer = window.setTimeout(
      () => this.updateRetry(), Math.min(1000, Math.ceil(remaining)));
  }
  /** @param {string} key */
  key(key) {
    if (key === "Escape") { this.reset(); return; }
    const last = this.motion.target.vertices.length - 1;
    const at = this.selected < 0 ? last : this.selected;
    const index = key === "Home" ? 0 : key === "End" ? last
      : Math.max(0, Math.min(last, at + (key === "ArrowLeft" ? -1 : 1)));
    this.motion.pointerX = null;
    this.select(index);
  }
  rebuildGeometry() {
    const { props } = this;
    this.largestValue = props.observations.reduce((max, p) => Math.max(max, p.value), 0);
    const points = samplePortfolio(portfolioPoints(props.observations, props.range, props.now));
    const key = [props.range, ...points.map(p =>
      [p.at, p.value, p.scope, p.breakBefore].join(":"))].join("|");
    if (key === this.signature) return;
    this.signature = key;
    this.selected = -1;
    this.points = points;
    this.drawGeometry();
  }
  drawGeometry() {
    const { props, dom } = this;
    this.motion.shape(portfolioGeometry(this.points, this.width, this.height));
    dom.svg.setAttribute("viewBox", `0 0 ${this.width} ${this.height}`);
    dom.svg.setAttribute("width", String(this.width));
    dom.svg.setAttribute("height", String(this.height));
    dom.crosshair.setAttribute("y2", String(this.height - 4));
    const dates = portfolioEndpointContent(props, this.motion.target);
    dom.firstDate.textContent = dates.first ? "Recorded " + dates.first : "";
    dom.lastDate.textContent = dates.last;
  }
  paintState() {
    const { props } = this, count = this.motion.target.vertices.length;
    const content = portfolioStateContent(props, count);
    const hasHistory = props.observations.length >= 2;
    const verifiedZero = !props.current.missing.length && props.current.value === 0;
    this.updateHistory(props.observations);
    this.paintHistory(count);
    this.paintFunding(content, hasHistory);
    this.paintInteraction(count, hasHistory);
    this.paintEmpty(count, content);
    this.paintNotes(content, verifiedZero);
    clearTimeout(this.retryTimer);
    this.retryUntil = performance.now() + (props.retryAfterMs ?? 0);
    this.updateRetry();
  }
  paintHistory(count) {
    const { dom } = this;
    dom.root.dataset.history = count > 1 ? "ready" : count ? "single" : "empty";
  }
  paintFunding(content, hasHistory) {
    const { dom, props } = this;
    dom.root.dataset.loading = String(content.loading);
    dom.root.dataset.failed = String(props.failed);
    const awaitingBlock = props.pendingZec && !hasHistory;
    dom.fundingNote.hidden = !awaitingBlock;
    dom.fundingNote.textContent = awaitingBlock
      ? "An incoming Zcash payment is waiting for a block." : "";
  }
  paintInteraction(count, hasHistory) {
    const { dom } = this;
    dom.controls.hidden = !hasHistory;
    dom.root.dataset.firstObservation = String(!hasHistory && count === 1);
    dom.firstNote.hidden = hasHistory || count !== 1;
    dom.plot.hidden = false;
    const canExplore = hasHistory && count > 0;
    dom.plot.setAttribute("aria-disabled", String(!canExplore));
    dom.help.hidden = !canExplore;
    if (!canExplore) {
      dom.plot.setAttribute("role", "group");
      dom.plot.setAttribute("aria-label", "Portfolio history");
      for (const attr of ["describedby", "valuemin", "valuemax", "valuenow", "valuetext"])
        dom.plot.removeAttribute("aria-" + attr);
      dom.plot.tabIndex = -1;
    } else {
      dom.plot.setAttribute("role", "slider");
      dom.plot.setAttribute("aria-label", "Explore portfolio history");
      const description = dom.gaps.hidden ? dom.help.id : dom.help.id + " " + dom.gaps.id;
      dom.plot.setAttribute("aria-describedby", description);
      dom.plot.setAttribute("aria-valuemin", "0");
      dom.plot.setAttribute("aria-valuemax", String(count - 1));
      dom.plot.tabIndex = 0;
    }
  }
  paintEmpty(count, content) {
    const { dom, props } = this;
    dom.empty.hidden = count > 0;
    dom.emptyTitle.textContent = content.emptyRange ? "No observations in this range"
      : content.loading ? "Checking balances" : props.current.missing.length
        ? "Waiting for complete balances" : "Starting your history";
    dom.emptyText.textContent = content.emptyRange ?
      "Choose a longer range to explore your recorded balances."
      : content.loading || props.current.missing.length ?
        "The chart will appear when the data is available."
        : "Your first recorded balance will appear here.";
  }
  paintNotes(content, verifiedZero) {
    const { dom, props } = this;
    dom.retry.hidden = !props.failed || props.priceError === "not_configured" || verifiedZero;
    dom.root.dataset.priceError = props.priceError || "";
    dom.coverageDetails.textContent = content.details;
    dom.coverageDetails.hidden = !content.details;
    this.paintTransferNote();
    dom.storage.textContent = props.storageNote; dom.storage.hidden = !props.storageNote;
  }
  paintTransferNote() {
    this.dom.transferNote.textContent = "";
    this.dom.transferNote.hidden = true;
  }
  /** @param {Props} props */
  update(props) {
    if (this.selected >= 0 && props.range === this.props.range) {
      this.pendingProps = props;
      const current = this.props.current, next = props.current;
      const changed = current.value !== next.value
        || current.missing.join() !== next.missing.join();
      const message = changed ? "Updated balance available" : "";
      if (this.dom.pending.textContent !== message) this.dom.pending.textContent = message;
      return;
    }
    this.pendingProps = null;
    this.dom.pending.textContent = "";
    this.dom.attribution.hidden = !props.priceSource;
    this.dom.attribution.textContent = props.priceSource === "kraken"
      ? "USD quotes from Kraken · bid/ask midpoint at retrieval" : "Data provided by CoinGecko";
    this.props = props; this.rebuildGeometry(); this.paintState(); this.updateHeader();
    this.fitValue();
    this.dom.buttons.forEach((button) => button.setAttribute("aria-pressed",
      String(button.dataset.range === props.range)));
    const index = PORTFOLIO_RANGES.indexOf(props.range);
    this.dom.indicator.style.transform = `translateX(${index * 100}%)`;
  }
  destroy() {
    this.motion.destroy(); this.observer.disconnect(); this.interaction.destroy();
    this.abort.abort();
    cancelAnimationFrame(this.resizeFrame);
    cancelAnimationFrame(this.rangeFrame);
    clearTimeout(this.retryTimer);
    this.dom.root.remove();
  }
}

/** Framework-independent live component. Scrubbing never invokes the application's render loop.
 * @param {Props} props */
export function createPortfolioChart(props) {
  const chart = new PortfolioChart(props);
  return { element: chart.dom.root, mount: () => {
    // Paint at the connected plot size before its first frame.
    chart.measurePlot(true);
    chart.observer.observe(chart.dom.plot);
    chart.observer.observe(chart.dom.root);
    chart.observer.observe(chart.dom.value);
  },
    update: (/** @type {Props} */ next) => chart.update(next), destroy: () => chart.destroy(),
    interacting: () => chart.selected >= 0 || chart.interaction.active()
      || chart.dom.root.contains(document.activeElement) };
}
