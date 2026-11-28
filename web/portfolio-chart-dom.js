// @ts-check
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
function chartStrokes() {
  const stroke = { fill: "none", stroke: "currentColor", "stroke-linecap": "round",
    "stroke-linejoin": "round" };
  const line = chartSvg("path", { ...stroke, class: "portfolio-chart-line", "stroke-width": "2" });
  const arrival = chartSvg("path", { ...stroke, class: "portfolio-chart-arrival",
    "stroke-width": "4", opacity: "0", "pointer-events": "none", "aria-hidden": "true" });
  return { line, arrival };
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
  plot.setAttribute("role", "slider");
  plot.setAttribute("aria-label", "Explore portfolio history");
  plot.setAttribute("aria-describedby", id + "-help " + id + "-gaps");
  plot.setAttribute("aria-valuemin", "0");
  const svg = chartSvg("svg", { "aria-hidden": "true", focusable: "false" });
  const defs = chartSvg("defs");
  const gradient = chartSvg("linearGradient", { id: id + "-fill", x1: "0", y1: "0",
    x2: "0", y2: "1" });
  gradient.append(chartSvg("stop", { offset: "0", "stop-color": "currentColor",
    "stop-opacity": ".17" }), chartSvg("stop", { offset: "1", "stop-color": "currentColor",
    "stop-opacity": "0" }));
  defs.append(gradient);
  const area = chartSvg("path", { class: "portfolio-chart-area", fill: `url(#${id}-fill)` });
  const { line, arrival } = chartStrokes();
  const dots = chartSvg("g", { class: "portfolio-chart-dots" });
  const crosshair = chartSvg("line", { class: "portfolio-chart-crosshair", y1: "4",
    y2: "188", "stroke-width": "1" });
  const halo = chartSvg("circle", { class: "portfolio-chart-marker-halo", r: "8" });
  const marker = chartSvg("circle", { class: "portfolio-chart-marker", r: "4",
    "stroke-width": "2" });
  const end = chartSvg("circle", { class: "portfolio-chart-end", r: "3" });
  svg.append(defs, area, line, arrival, dots, end, crosshair, halo, marker);
  const empty = chartNode("div", "portfolio-chart-empty");
  const emptyTitle = chartNode("p", "portfolio-empty-title", "No observations in this range");
  const emptyText = chartNode("p", "portfolio-empty-text",
    "Choose a longer range to explore your recorded balances.");
  const retry = /** @type {HTMLButtonElement} */ (
    chartNode("button", "portfolio-retry", "Try again"));
  retry.type = "button";
  const status = chartNode("div", "portfolio-chart-status");
  status.append(change, retry);
  empty.append(emptyTitle, emptyText);
  const endpoints = chartNode("div", "portfolio-chart-endpoints");
  const firstDate = chartNode("span", ""), lastDate = chartNode("span", "");
  endpoints.append(firstDate, lastDate);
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
  const help = chartNode("p", "sr-only", "Use Left and Right arrows to explore observations. "
    + "Home and End select the first and last. Escape returns to the portfolio summary.");
  help.id = id + "-help";
  const storage = chartNode("p", "portfolio-chart-storage");
  const fundingNote = chartNode("p", "portfolio-funding-note",
    "History starts in this browser with your first complete balance observation.");
  const transferNote = chartNode("p", "portfolio-transfer-note");
  transferNote.hidden = true;
  const spoken = chartNode("span", "sr-only");
  spoken.setAttribute("role", "status"); spoken.setAttribute("aria-live", "polite");
  details.append(coverageDetails, explanation, attribution);
  const face = chartNode("div", "overview-vault-face");
  const summaryContent = chartNode("div", "portfolio-chart-summary");
  const engraving = chartNode("div", "overview-vault-engraving");
  engraving.setAttribute("aria-hidden", "true");
  summaryContent.append(heading, value, status, transferNote, fundingNote);
  face.append(summaryContent, engraving);
  root.append(face, plot, gaps, controls, storage, details, help, spoken);
  return { root, value, changeValue, changeLabel, date, plot, svg, line, arrival, area, marker,
    halo, crosshair, end, dots, empty, emptyTitle, emptyText, retry, firstDate, lastDate, gaps,
    controls, indicator, buttons, coverageDetails, fundingNote, transferNote, storage, spoken,
    title, attribution };
}
