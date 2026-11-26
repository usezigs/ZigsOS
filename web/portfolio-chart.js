// @ts-check
import { PORTFOLIO_RANGES, portfolioMoney, portfolioPoints,
  samplePortfolio } from "./portfolio-model.js";
import { nearestPortfolioPoint, portfolioGeometry } from "./portfolio-geometry.js";
import { portfolioChartDom } from "./portfolio-chart-dom.js";
import { PortfolioChartMotion } from "./portfolio-chart-motion.js";
import { portfolioEndpointContent, portfolioHeaderContent,
  portfolioStateContent } from "./portfolio-chart-content.js";
import { bindPortfolioInteraction } from "./portfolio-interaction.js";
/** @typedef {import('./portfolio-types').PortfolioChartProps & {
 * viewOnlyUsdc?: boolean, pendingZec?: boolean }} Props */
/** @typedef {import('./portfolio-types').PortfolioRange} Range */
const HEIGHT = 96;

function isFirstDeposit(props, content, hasHistory, verifiedZero) {
  return verifiedZero && !hasHistory && !props.failed && !content.loading;
}

class PortfolioChart {
  /** @param {Props} props */
  constructor(props) {
    this.props = props;
    this.dom = portfolioChartDom(PORTFOLIO_RANGES);
    this.width = 600; this.height = HEIGHT; this.summaryWidth = 0; this.selected = -1; this
      .signature = "";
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
        const { plot, root, value } = this.dom;
        const next = Math.max(160, plot.clientWidth || root.clientWidth);
        const height = Math.max(72, plot.clientHeight);
        if (next !== this.width || height !== this.height) this.resize(next, height);
        else if (value.clientWidth && value.clientWidth !== this.summaryWidth) this.fitValue();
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
  /** Keep the selected observation stable while the viewport itself changes.
   * @param {number} width @param {number} height */
  resize(width, height) {
    const at = this.motion.target.vertices[this.selected]?.point.at;
    this.width = width; this.height = height; this.rebuildGeometry();
    this.selected = this.motion.target.vertices.findIndex((vertex) => vertex.point.at === at);
    this.motion.selected = this.selected; this.updateHeader(); this.fitValue();
  }
  bindRanges() {
    this.dom.buttons.forEach((button, index) => {
      button.addEventListener("click", () => this.props.onRange(
        /** @type {Range} */ (button.dataset.range)), { signal: this.abort.signal });
      button.addEventListener("keydown", (ev) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) return;
        ev.preventDefault();
        const at = ev.key === "Home" ? 0 : ev.key === "End" ? 5
          : (index + (ev.key === "ArrowLeft" ? 5 : 1)) % 6;
        this.dom.buttons[at].focus(); this.dom.buttons[at].click();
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
    if (dom.value.textContent !== text) dom.value.textContent = text;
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
    dom.plot.setAttribute("aria-valuenow", String(this.selected < 0
      ? Math.max(0, motion.target.vertices.length - 1) : this.selected));
    dom.plot.setAttribute("aria-valuetext", content.value === null ? "No observations"
      : portfolioMoney(content.value) + ", " + content.date);
  }
  /** @param {number} index @param {boolean} [speak] */
  select(index, speak = false) {
    if (index === this.selected) return;
    this.selected = index; this.motion.selected = index; this.updateHeader();
    if (speak) this.dom.spoken.textContent = this.dom.plot.getAttribute("aria-valuetext");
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
    const values = this.props.observations.map((p) => p.value);
    const largest = Math.max(this.props.current.value ?? 0, ...values);
    this.measure.font = `${styles.fontWeight} ${base}px ${styles.fontFamily}`;
    const measured = this.measure.measureText(portfolioMoney(largest)).width;
    const fitted = Math.min(base, base * (this.summaryWidth - 4) / Math.max(1, measured));
    value.style.fontSize = Math.max(12, fitted).toFixed(2) + "px";
    this.measure.font = `600 11px ${styles.fontFamily}`;
    const changeWidth = this.measure.measureText(this.dom.changeValue.textContent ?? "").width;
    this.dom.changeValue.style.fontSize = Math.max(9,
      Math.min(11, 11 * (this.summaryWidth - 4) / Math.max(1, changeWidth))).toFixed(2) + "px";
  }
  updateRetry() {
    const remaining = Math.max(0, this.retryUntil - performance.now());
    this.dom.retry.disabled = this.props.loading || remaining > 0;
    this.dom.retry.textContent = this.props.loading ? "Retrying…" : remaining > 0
      ? `Try again in ${Math.ceil(remaining / 1000)}s` : "Try again";
    if (this.props.failed && remaining > 0) this.retryTimer = window.setTimeout(
      () => this.updateRetry(), Math.min(1000, remaining));
  }
  /** @param {string} key */
  key(key) {
    if (key === "Escape") { this.reset(); return; }
    const last = this.motion.target.vertices.length - 1;
    const at = this.selected < 0 ? last : this.selected;
    const index = key === "Home" ? 0 : key === "End" ? last
      : Math.max(0, Math.min(last, at + (key === "ArrowLeft" ? -1 : 1)));
    this.select(index, true);
  }
  rebuildGeometry() {
    const { props, dom } = this;
    const points = samplePortfolio(portfolioPoints(props.observations, props.range, props.now));
    const key = [props.range, this.width, this.height, points.length,
      points.map((p) => p.at + ":" + p.value + ":" + p.breakBefore).join(",")].join("|");
    if (key === this.signature) return;
    this.signature = key; this.selected = -1;
    this.motion.shape(portfolioGeometry(points, this.width, this.height));
    dom.svg.setAttribute("viewBox", `0 0 ${this.width} ${this.height}`);
    dom.svg.setAttribute("width", String(this.width));
    dom.svg.setAttribute("height", String(this.height));
    dom.crosshair.setAttribute("y2", String(this.height - 4));
    const dates = portfolioEndpointContent(props, this.motion.target);
    dom.firstDate.textContent = dates.first ? "Recorded " + dates.first : "";
    dom.lastDate.textContent = dates.last;
    dom.plot.setAttribute("aria-valuemax", String(Math.max(0, points.length - 1)));
  }
  paintState() {
    const { props } = this, count = this.motion.target.vertices.length;
    const content = portfolioStateContent(props, count);
    const hasHistory = props.observations.length >= 2;
    const verifiedZero = !props.current.missing.length && props.current.value === 0;
    this.paintHistory(count);
    this.paintFunding(count, content, hasHistory, verifiedZero);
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
    const vertices = this.motion.target.vertices;
    dom.gaps.hidden = !vertices.some((vertex, index) => index > 0 && vertex.breakBefore);
    const flat = vertices.length > 1 && vertices.every(vertex => vertex.point.value ===
      vertices[0].point.value);
    dom.gaps.textContent = flat
      ? "All recorded values are " + portfolioMoney(vertices[0].point.value)
        + ". Gaps indicate periods without comparable data."
      : "Recorded balances only. Gaps indicate periods without comparable data.";
  }
  paintFunding(count, content, hasHistory, verifiedZero) {
    const { dom, props } = this;
    dom.root.dataset.loading = String(content.loading);
    dom.root.dataset.failed = String(props.failed);
    const firstDeposit = isFirstDeposit(props, content, hasHistory, verifiedZero);
    dom.root.dataset.funding = firstDeposit ? "first-deposit" : "";
    const awaitingBlock = props.pendingZec && !hasHistory;
    dom.fundingNote.hidden = !firstDeposit && !awaitingBlock;
    dom.fundingNote.textContent = awaitingBlock ?
      "An incoming Zcash payment is waiting for a block."
      : count ? "First balance recorded. History builds as balances update."
        : "History starts once this browser records a complete balance.";
  }
  paintInteraction(count, hasHistory) {
    const { dom, props } = this;
    dom.controls.hidden = !props.observations.length;
    dom.plot.hidden = false;
    const canExplore = hasHistory && count > 0;
    dom.plot.setAttribute("aria-disabled", String(!canExplore));
    if (!canExplore) {
      dom.plot.removeAttribute("role");
      dom.plot.tabIndex = -1;
    } else {
      dom.plot.setAttribute("role", "slider");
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
    const { dom, props } = this;
    const holdings = props.current.observation?.holdings;
    const soleViewOnly = holdings?.some(({ asset, amount }) => asset === "usdc" && amount > 0)
      && holdings.every(({ asset, amount }) => asset === "usdc" || amount === 0);
    dom.transferNote.textContent = !props.viewOnlyUsdc ? "" : soleViewOnly
      ? "The current estimate is entirely from view-only shielded USDC."
      : "Shielded USDC is view-only in this wallet.";
    dom.transferNote.hidden = !props.viewOnlyUsdc;
  }
  /** @param {Props} props */
  update(props) {
    this.dom.attribution.hidden = !props.priceSource;
    this.dom.attribution.textContent = props.priceSource === "kraken"
      ? "USD quotes from Kraken · bid/ask midpoint at retrieval" : "Data provided by CoinGecko";
    if (this.selected >= 0 && props.range === this.props.range) {
      this.pendingProps = props; return;
    }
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
    clearTimeout(this.retryTimer);
    this.dom.root.remove();
  }
}

/** Framework-independent live component. Scrubbing never invokes the application's render loop.
 * @param {Props} props */
export function createPortfolioChart(props) {
  const chart = new PortfolioChart(props);
  return { element: chart.dom.root, mount: () => {
    chart.observer.observe(chart.dom.plot);
    chart.observer.observe(chart.dom.root);
    chart.observer.observe(chart.dom.value);
    chart.fitValue();
  },
    update: (/** @type {Props} */ next) => chart.update(next), destroy: () => chart.destroy(),
    interacting: () => chart.selected >= 0 || chart.interaction.active()
      || chart.dom.root.contains(document.activeElement) };
}
