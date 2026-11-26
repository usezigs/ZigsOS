// @ts-check
import { portfolioMoney, valueChange } from "./portfolio-model.js";
/** @typedef {import('./portfolio-types').PortfolioChartProps} Props */
/** @typedef {import('./portfolio-types').PortfolioObservation} Observation */
/** @typedef {import('./portfolio-geometry.js').Geometry} Geometry */
export const portfolioDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric",
  year: "numeric", hour: "2-digit", minute: "2-digit" });
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const shortTime = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

/** @param {Props} props */
const noChange = () => ({ change: "", direction: "neutral", label: "" });
/** @param {Observation|undefined} start @param {Observation|null|undefined} end
 * @param {number|null} value @param {number} count */
const comparable = (start, end, value, count) => !!start && !!end && value !== null
  && count > 1 && start.scope === end.scope;

/** @param {Props} props @param {Geometry} geometry
 * @param {Observation|undefined} point @param {number|null} value */
function changeContent(props, geometry, point, value) {
  const start = geometry.vertices[0]?.point, end = point ?? props.current.observation;
  if (!point && props.current.missing.length) return noChange();
  if (!comparable(start, end, value, geometry.vertices.length)) return noChange();
  const delta = valueChange(/** @type {Observation} */ (start).value,
    /** @type {number} */ (value));
  const percent = delta.percent === null ? ""
    : ` (${delta.sign}${Math.abs(delta.percent).toFixed(2)}%)`;
  return { change: delta.sign + portfolioMoney(Math.abs(delta.amount)) + percent,
    direction: delta.direction, label: "value change · since " + shortDate.format(start.at) };
}
/** @param {Observation|undefined} point @param {Props} props @param {Observation|undefined} last */
const currentValue = (props) => props.current.missing.length ? null : props.current.value;

/** @param {Observation|undefined} point @param {Observation|null|undefined} recorded
 * @param {number|null} current */
function headerLabels(point, recorded, current) {
  const recordedAt = recorded ? portfolioDate.format(recorded.at) : "";
  const date = point ? portfolioDate.format(point.at) : recordedAt ? "Last recorded · " +
    recordedAt : "Current balance";
  const currentTitle = current === null ? "Portfolio value unavailable" : "Total portfolio value";
  const title = point ? "Recorded portfolio value" : recorded ? "Last recorded portfolio value" :
    currentTitle;
  return { recordedAt, date, title };
}

/** @param {Observation|undefined} point @param {number|null} current
 * @param {Observation|null|undefined} recorded */
const headerValue = (point, current,
  recorded) => point?.value ?? current ?? recorded?.value ?? null;

/** @param {Props} props @param {Geometry} geometry @param {number} selected */
export function portfolioHeaderContent(props, geometry, selected) {
  const point = geometry.vertices[selected]?.point, last = geometry.vertices.at(-1)?.point;
  const current = currentValue(props);
  const recorded = !point && current === null ? last : null;
  const value = headerValue(point, current, recorded);
  return { value, ...headerLabels(point, recorded, current), ...changeContent(props, geometry,
    point, value) };
}

/** @param {Props} props */
function portfolioAssetDetails(props) {
  const missing = props.current.missing;
  const assets = props.assets ?? props.current.observation?.holdings.map(({ asset }) => asset);
  const scope = assets?.length
    ? `${assets.length - missing.length} of ${assets.length} assets valued` : "";
  const detail = missing.length
    ? "Missing a current balance or price for " + missing.map((id) => id.toUpperCase()).join(", ")
    : assets?.map((id) => id.toUpperCase()).join(", ");
  return [scope, detail].filter(Boolean).join(" · ");
}

/** @param {Props} props @param {number} count */
export function portfolioStateContent(props, count) {
  return {
    emptyRange: count === 0 && props.observations.length >= 2,
    details: portfolioAssetDetails(props),
    loading: props.loading && count === 0 && currentValue(props) === null,
  };
}

/** @param {Props} props @param {Geometry} geometry */
export function portfolioEndpointContent(props, geometry) {
  const firstVertex = geometry.vertices[0], lastVertex = geometry.vertices.at(-1);
  if (!firstVertex || !lastVertex) return { first: "", last: "" };
  const first = firstVertex.point, last = lastVertex.point;
  const sameDay = new Date(first.at).toDateString() === new Date(last.at).toDateString();
  const format = props.range === "1D" || sameDay ? shortTime : shortDate;
  return { first: format.format(first.at),
    last: geometry.vertices.length > 1 ? format.format(last.at) : "" };
}
