// The static stills. Same silhouettes as the WebGL pieces, flat silver and one ember stripe.
// This module is small and part of the main bundle, so a host has its still before any
// network or GPU work. Shapes are plain data; one writer makes DOM nodes (classes, coloured
// by emblem.css tokens) and one makes a standalone SVG string (literal colours) for posters.
import { quorumPlates } from "./quorum-model.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const PREFIX = "zigs-emblem3d-";
let clipCount = 0;

const shape = (tag, role, attrs) => ({ tag, role, attrs });
const points = list => list.map(([x, y]) => +x.toFixed(2) + "," + +y.toFixed(2)).join(" ");

const BANDS = 10, EMBER_BAND = 6;
function band(index) {
  const y = 43 + index * 13.6, bend = 4 * Math.sin(index * 1.7);
  const d = `M60 ${(y + 11).toFixed(1)}C88 ${(y + 12 + bend).toFixed(1)} `
    + `120 ${(y - 15 - bend).toFixed(1)} 148 ${(y - 13).toFixed(1)}`;
  return shape("path", index === EMBER_BAND ? "ember-line" : "groove", { d });
}

function monolithShapes(clip) {
  const face = [[67, 34], [141, 34], [146, 39], [146, 163], [141, 168], [67, 168], [62, 163],
    [62, 39]];
  return [
    shape("ellipse", "shadow", { cx: 114, cy: 169, rx: 58, ry: 5.5 }),
    shape("polygon", "side", { points: points([[62, 39], [62, 163], [55, 159], [55, 43]]) }),
    shape("polygon", "body", { points: points(face) }),
    { tag: "g", role: "bands", attrs: { "clip-path": `url(#${clip})` },
      children: Array.from({ length: BANDS }, (_, index) => band(index)) },
  ];
}

// The studio sits 21 degrees above the plinth. Match its settled camera in the still.
const round = value => +value.toFixed(2);
const metal = (id, name) => `url(#${id}-${name})`;
function finish(id, name, colours) {
  return { tag: "linearGradient", role: null, attrs: { id: id + "-" + name, x2: 1, y2: .22 },
    children: colours.map((colour, i) => shape("stop", null,
      { offset: i / (colours.length - 1), "stop-color": colour })) };
}

function finishes(id) {
  return { tag: "defs", role: null, attrs: {}, children: [
    finish(id, "silver", ["#a6a7a5", "#e7e6e2", "#fcfbf7", "#c5c6c3", "#9d9e9c"]),
    finish(id, "graphite", ["#505254", "#35373a", "#252629", "#434548", "#262729"]),
    finish(id, "dim", ["#686968", "#a4a4a0", "#777775"]),
    finish(id, "rim", ["#393b3e", "#c6c6c2", "#595958", "#353537", "#989994", "#414143"]),
    finish(id, "foot", ["#939492", "#eeede9", "#c1c1bc", "#888984"]),
  ] };
}

function plateShapes(plate, i, plates) {
  const count = plates.length, selected = plate.silver > .6, dim = plate.silver > .1;
  const offset = i - (count - 1) / 2;
  const z = .28 * (Math.cos(plate.angle) - .8) + plate.radius - .58;
  const x = round(100 + offset * Math.min(56, 144 / count) + z * 10);
  const base = round(141 + z * 34 - offset * 1.1);
  const w = count === 1 ? 58 : Math.min(45, 120 / count - 3.6);
  const h = (selected ? 92 : 67) + (count === 1 ? 6 : 0);
  const bevel = count > 4 ? 1.7 : 3.2;
  const role = selected ? "plate-lit" : dim ? "plate-dim" : "plate";
  return { x, base, w, h, role, bevel, inlay: plate.inlay,
    finish: selected ? "silver" : dim ? "dim" : "graphite" };
}

function drawPlate({ x, base, w, h, role, bevel: b, inlay, finish }, id) {
  const width = round(w), depth = round(Math.min(6, w * .15));
  const transform = `translate(${round(x - w / 2)} ${base - h}) skewY(-5)`;
  const edge = points([[0,b], [b,0], [w-b,0], [w,b], [w,h-b], [w-b,h], [b,h], [0,h-b]]);
  const side = `M0 ${b}l-${depth} -3v${h-2*b}l${depth} 3Z`;
  const top = `M0 ${b}l-${depth} -3L${b-depth} -3H${round(w-b-depth)}L${round(w-b)} 0H${b}Z`;
  return { tag: "g", role: null, attrs: { transform }, children: [
    shape("ellipse", "contact", { cx: round(w/2), cy: h, rx: round(w*.74), ry: 4 }),
    shape("path", "facet", { d: side, fill: metal(id, "rim") }),
    shape("path", inlay ? "ember" : "facet", inlay ? { d: top } : { d: top, fill: "#d9d8d4" }),
    shape("polygon", role, { points: edge, fill: metal(id, finish) }),
    shape("path", "facet", { d: `M1 ${b}V${h-b} M${width-1} ${b}V${h-b}`,
      stroke: "#fff", opacity: .46, "stroke-width": .85 }),
    shape("path", "facet", { transform: `translate(0 ${round(h*.56)}) scale(${width/100} 1)`,
      d: "M5 8C40 8 38 -7 95 -7C42 -4 57 11 5 8M5 14C52 14 49 1 95 1C53 4 64 16 5 14",
      fill: finish === "silver" ? "#373738" : "#c8c8c6", opacity: .65 }),
  ] };
}

function quorumShapes(data, id) {
  const plates = quorumPlates(data).map(plateShapes).sort((a, b) => a.base - b.base);
  const r = plates.length === 1 ? 66 : 84;
  const oval = (role, cy, rx, ry, fill) =>
    shape("ellipse", role, { cx: 100, cy, rx, ry, fill: metal(id, fill) });
  return [
    finishes(id),
    shape("ellipse", "contact", { cx: 103, cy: 151, rx: r+4, ry: round(.367*r) }),
    oval("facet", 148, r, round(.35*r), "rim"),
    oval("plinth", 142, r, round(.35*r), "foot"),
    shape("ellipse", "facet", { cx: 100, cy: 142, rx: r-6, ry: round(.35*(r-6)),
      fill: "none", stroke: "#575755", "stroke-width": .65, opacity: .62 }),
    ...plates.map(plate => drawPlate(plate, id)),
  ];
}

function shapes(kind, data, clip) {
  return kind === "quorum" ? quorumShapes(data, clip) : monolithShapes(clip);
}

function clipDefinition(clip) {
  return { tag: "clipPath", role: null, attrs: { id: clip },
    children: [shape("rect", null, { x: 71, y: 44, width: 66, height: 114 })] };
}

function tree(kind, data, clip) {
  const body = shapes(kind, data, clip);
  return kind === "quorum" ? body : [clipDefinition(clip), ...body];
}

function toNode(doc, item) {
  const node = doc.createElementNS(SVG_NS, item.tag);
  for (const [name, value] of Object.entries(item.attrs)) node.setAttribute(name, value);
  if (item.role) node.setAttribute("class", PREFIX + item.role);
  for (const child of item.children || []) node.append(toNode(doc, child));
  return node;
}

/** Builds the inline still. It carries no meaning of its own: adjacent text does. */
export function fallbackSvg(doc, kind, data) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 200 200");
  svg.setAttribute("class", PREFIX + "still");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const item of tree(kind, data, PREFIX + "clip-" + ++clipCount)) {
    svg.append(toNode(doc, item));
  }
  return svg;
}

/** Puts the still in the host, replacing an earlier one and leaving a live canvas alone. */
export function renderFallback(host, kind, data) {
  const next = fallbackSvg(host.ownerDocument, kind, data);
  const current = host.querySelector(":scope > svg." + PREFIX + "still");
  if (current) current.replaceWith(next); else host.prepend(next);
  return next;
}

export const POSTER_PALETTES = Object.freeze({
  dark: { body: "#1c1c1c", side: "#111111", plinth: "#222222", plate: "#262626",
    "plate-dim": "#5c5b59", "plate-lit": "#d9d8d4", groove: "#b9b8b4", ember: "#e0703a",
    shadow: "#000000" },
  light: { body: "#d9d8d4", side: "#b4b3af", plinth: "#e4e3df", plate: "#a9a8a4",
    "plate-dim": "#c9c8c4", "plate-lit": "#fbfaf8", groove: "#8a8986", ember: "#c8541f",
    shadow: "#202020" },
});

function paint(role, palette) {
  if (role === "contact") return ' fill="#000" opacity=".22"';
  if (role === "bands" || role === "facet" || role === "plinth"
    || role?.startsWith("plate") || !role) return "";
  if (role === "groove" || role === "ember-line") {
    const stroke = palette[role === "groove" ? "groove" : "ember"];
    return ` fill="none" stroke="${stroke}" stroke-width="5.2"`;
  }
  return ` fill="${palette[role]}"` + (role === "shadow" ? ' opacity=".28"' : "");
}

function toMarkup(item, palette) {
  const attrs = Object.entries(item.attrs).map(([name, value]) => ` ${name}="${value}"`).join("");
  const inner = (item.children || []).map(child => toMarkup(child, palette)).join("");
  return `<${item.tag}${attrs}${paint(item.role, palette)}>${inner}</${item.tag}>`;
}

/** Standalone poster still (noscript and social cards). No scripts, styles or links. */
export function posterMarkup(kind, data, theme = "dark") {
  const palette = POSTER_PALETTES[theme];
  const inner = tree(kind, data, "clip").map(item => toMarkup(item, palette)).join("");
  return `<svg xmlns="${SVG_NS}" viewBox="0 0 200 200" width="200" height="200">${inner}</svg>\n`;
}
