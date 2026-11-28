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

function plateShapes(plate) {
  const depth = Math.cos(plate.angle), x = 100 + Math.sin(plate.angle) * plate.radius * 104;
  const base = 146 + depth * plate.radius * 24, half = 9.2 * depth + 1.4, top = base - 78;
  const role = plate.silver > .6 ? "plate-lit" : plate.silver > .1 ? "plate-dim" : "plate";
  const box = (from, to) => points([[x - half, from], [x + half, from], [x + half, to],
    [x - half, to]]);
  const list = [shape("polygon", role, { points: box(top, base) })];
  if (plate.inlay > 0) list.push(shape("polygon", "ember", { points: box(top, top + 6) }));
  return { base, list };
}

function quorumShapes(data) {
  const plates = quorumPlates(data).map(plateShapes).sort((a, b) => a.base - b.base);
  return [
    shape("ellipse", "shadow", { cx: 108, cy: 163, rx: 90, ry: 21 }),
    shape("ellipse", "side", { cx: 100, cy: 159, rx: 88, ry: 22 }),
    shape("ellipse", "plinth", { cx: 100, cy: 153, rx: 88, ry: 22 }),
    ...plates.flatMap(plate => plate.list),
  ];
}

function shapes(kind, data, clip) {
  return kind === "quorum" ? quorumShapes(data) : monolithShapes(clip);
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
  if (role === "bands" || !role) return "";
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
