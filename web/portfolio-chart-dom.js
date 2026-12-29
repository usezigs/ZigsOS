// @ts-check
import { portfolioMoney } from "./portfolio-model.js";
import { portfolioDate } from "./portfolio-chart-content.js";

let chartIds = 0;
/** @param {string} tag @param {string} className @param {string} [text] */
export function chartNode(tag, className, text = "") {
  const node = document.createElement(tag);
  node.className = className; node.textContent = text;
  return node;
}
/** @param {string} tag @param {Record<string,string>} [attributes] */
export function chartSvg(tag, attributes = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}
const chartLine = (cls, width) => chartSvg("path", {
  class: cls, fill: "none", "stroke-width": width, stroke: "currentColor",
  "stroke-linecap": "round", "stroke-linejoin": "round",
});
/** @param {string} id @param {HTMLElement} change */
function chartStatus(id, change) {
  const retry = /** @type {HTMLButtonElement} */ (
    chartNode("button", "portfolio-retry", "Try again"));
  retry.type = "button";
  const status = chartNode("div", "portfolio-chart-status");
  const countdown = chartNode("span", "portfolio-countdown");
  countdown.id = id + "-countdown";
  retry.setAttribute("aria-describedby", countdown.id);
  const retryStatus = chartNode("span", "sr-only");
  retryStatus.setAttribute("role", "status");
  status.append(change, retry, countdown, retryStatus);
  const pending = chartNode("div", "portfolio-pending");
  pending.setAttribute("role", "status");
  return { retry, status, countdown, retryStatus, pending };
}
/** Build once: the pointer loop only writes the value, date and SVG attributes.
 * @param {readonly string[]} ranges */
export function portfolioChartDom(ranges) {
  const id = "portfolio-" + ++chartIds, root = chartNode("section", "portfolio-chart");
  root.setAttribute("aria-label", "Portfolio value history");
  const heading = chartNode("div", "portfolio-chart-heading");
  const title = chartNode("h2", "portfolio-chart-title", "Total portfolio value");
  heading.append(title);
  const value = chartNode("p", "portfolio-chart-value", "—");
  const change = chartNode("p", "portfolio-chart-change");
  const changeValue = chartNode("span", "portfolio-change-value");
  const changeLabel = chartNode("span", "portfolio-change-label");
  change.append(changeValue, changeLabel);
  const date = chartNode("p", "portfolio-chart-date", "Current balance");
  const plot = chartNode("div", "portfolio-chart-plot");
  const svg = chartSvg("svg", { "aria-hidden": "true", focusable: "false" });
  const defs = chartSvg("defs");
  const gradient = chartSvg("linearGradient", { id: id + "-fill", x1: "0", y1: "0",
    x2: "0", y2: "1" });
  gradient.append(chartSvg("stop", { offset: "0", "stop-color": "currentColor",
    "stop-opacity": ".17" }), chartSvg("stop", { offset: "1", "stop-color": "currentColor",
    "stop-opacity": "0" }));
  defs.append(gradient);
  const baseline = chartLine("portfolio-chart-baseline", "1.5");
  const area = chartSvg("path", { class: "portfolio-chart-area", fill: `url(#${id}-fill)` });
  const line = chartLine("portfolio-chart-line", "2");
  const dots = chartSvg("g", { class: "portfolio-chart-dots" });
  const crosshair = chartSvg("line", { class: "portfolio-chart-crosshair", y1: "4",
    y2: "188", "stroke-width": "1" });
  const halo = chartSvg("circle", { class: "portfolio-chart-marker-halo", r: "8" });
  const marker = chartSvg("circle", { class: "portfolio-chart-marker", r: "4",
    "stroke-width": "2" });
  const end = chartSvg("circle", { class: "portfolio-chart-end", r: "3" });
  svg.append(defs, area, baseline, line, dots, end, crosshair, halo, marker);
  const empty = chartNode("div", "portfolio-chart-empty");
  const emptyTitle = chartNode("p", "portfolio-empty-title", "No observations in this range");
  const emptyText = chartNode("p", "portfolio-empty-text",
    "Choose a longer range to explore your recorded balances.");
  const { retry, status, countdown, retryStatus, pending } = chartStatus(id, change);
  empty.append(emptyTitle, emptyText);
  const endpoints = chartNode("div", "portfolio-chart-endpoints");
  const firstDate = chartNode("span", ""), lastDate = chartNode("span", "");
  const firstNote = chartNode("span", "portfolio-first-note", "First balance");
  endpoints.append(firstDate, lastDate, firstNote);
  plot.append(svg, date, endpoints, empty);
  const gaps = chartNode("p", "portfolio-chart-gaps",
    "Recorded balances only. Gaps indicate periods without comparable data.");
  gaps.id = id + "-gaps";
  gaps.hidden = true;
  const controls = chartNode("div", "portfolio-chart-ranges");
  controls.setAttribute("role", "group"); controls.setAttribute("aria-label", "Chart time range");
  const indicator = chartNode("span", "portfolio-range-indicator");
  indicator.setAttribute("aria-hidden", "true");
  controls.append(indicator);
  const buttons = ranges.map((range) => {
    const button = document.createElement("button");
    button.type = "button"; button.textContent = range;
    button.dataset.range = range;
    controls.append(button); return button;
  });
  const details = chartNode("div", "sr-only");
  details.id = id + "-method";
  root.setAttribute("aria-describedby", details.id);
  const coverageDetails = chartNode("p", "");
  const explanation = chartNode("p", "", "Value is the sum of each observed asset balance × its "
    + "USD market price. Value changes include deposits, withdrawals and fees; they are not "
    + "investment returns. Gaps and balance changes break the line. History starts when this "
    + "browser records the wallet and is saved encrypted on this device, up to 10,000 "
    + "observations. "
    + "Earlier holdings and offline activity cannot be reconstructed.");
  const attribution = chartNode("span", "", "Data provided by CoinGecko");
  const help = chartNode("p", "sr-only", "Use the arrow keys to explore observations. "
    + "Home and End select the first and last. Escape returns to the portfolio summary.");
  help.id = id + "-help";
  const storage = chartNode("p", "portfolio-chart-storage");
  const fundingNote = chartNode("p", "portfolio-funding-note",
    "History starts in this browser with your first complete balance observation.");
  const transferNote = chartNode("p", "portfolio-transfer-note");
  transferNote.hidden = true;
  details.append(coverageDetails, explanation, attribution);
  const face = chartNode("div", "overview-vault-face");
  const summaryContent = chartNode("div", "portfolio-chart-summary");
  const engraving = chartNode("div", "overview-vault-engraving");
  engraving.setAttribute("aria-hidden", "true");
  summaryContent.append(heading, value, status, pending, transferNote, fundingNote);
  face.append(summaryContent, engraving);
  root.append(face, plot, gaps, controls, storage, details, help);
  return { root, value, changeValue, changeLabel, date, plot, help, svg, baseline, line, area,
    marker, halo, crosshair, end, dots, empty, emptyTitle, emptyText, retry, firstDate, lastDate,
    firstNote, gaps, controls, indicator, buttons, coverageDetails, fundingNote, transferNote,
    storage, title, attribution, pending, countdown, retryStatus };
}

/** Local calendar day for a date input, including dates across clock changes.
 * @param {number} at */
function calendarDay(at) {
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** Inspect original observations even when the plot only draws a sample.
 * @param {HTMLElement} root */
export function historyByDate(root) {
  const details = document.createElement("details");
  details.className = "portfolio-by-date";
  const first = chartNode("p", "");
  const day = document.createElement("input");
  day.type = "date";
  day.className = "input";
  day.setAttribute("aria-label", "Recorded date");
  const time = document.createElement("select");
  time.className = "input";
  time.setAttribute("aria-label", "Recorded time");
  const result = chartNode("output", "");
  const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "long" });
  details.append(chartNode("summary", "", "Find a recorded balance"), first, day, time, result);
  root.append(details);
  /** @type {import('./portfolio-types').PortfolioObservation[]} */
  let records = [];
  details.hidden = true;
  function showBalance() {
    const record = records.find(point => String(point.at) === time.value);
    result.textContent = record
      ? portfolioMoney(record.value) + " · " + portfolioDate.format(record.at)
      : "No balance recorded on this date.";
  }
  function showDay() {
    if (!details.open || !records.length) return;
    const selected = time.value;
    const from = new Date(day.value + "T00:00");
    const until = new Date(from);
    until.setDate(from.getDate() + 1);
    const start = from.getTime(), end = until.getTime();
    const matches = records.filter(point => point.at >= start && point.at < end);
    time.replaceChildren(...matches.map(point =>
      new Option(clock.format(point.at), String(point.at))));
    time.hidden = !matches.length;
    time.value = matches.some(point => String(point.at) === selected)
      ? selected : String(matches.at(-1)?.at ?? "");
    showBalance();
  }
  time.addEventListener("change", showBalance);
  day.addEventListener("change", showDay);
  details.addEventListener("toggle", showDay);
  return (/** @type {typeof records} */ observations) => {
    if (records === observations) return;
    records = observations;
    details.hidden = !records.length;
    if (!records.length) {
      details.open = false;
      day.value = "";
      time.replaceChildren();
      first.textContent = result.textContent = "";
      return;
    }
    const start = records[0].at, end = records[records.length - 1].at;
    first.textContent = "First record on this device · " + portfolioDate.format(start)
      + ". Dates include all ranges in local time. Offline periods may have gaps.";
    day.min = calendarDay(start);
    day.max = calendarDay(end);
    if (!details.open || !day.value) day.value = day.max;
    showDay();
  };
}
