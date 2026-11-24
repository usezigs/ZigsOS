// Small interface symbols use fixed vector paths. Asset marks use the official, locally
// bundled artwork; sources and trademark terms are recorded in assets/README.md. No artwork
// comes from a wallet document, a person or a remote request.
import { ribbonIcon } from "./ribbon-icons.js";
import { vaultEmblem } from "./icon-objects.js";
import { SIDEBAR_GLYPHS } from "./sidebar-icons.js";
export { sculptedIcon } from "./icon-objects.js";
const SVG = "http://www.w3.org/2000/svg";

function svgNode(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function symbolPath(value, className) {
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", value); path.setAttribute("class", className);
  return path;
}

/** Decorative brand object only; never a device, wallet or security status. */
export function zigsEmblem(size = "hero") {
  const hero = size !== "small";
  const plate = document.createElement("div");
  plate.className = "zigs-emblem zigs-emblem--" + (hero ? "hero welcome-brand-plate" : "small");
  plate.setAttribute("aria-hidden", "true");
  if (hero) {
    plate.setAttribute("data-motion", "brand");
    plate.setAttribute("data-welcome-brand", "");
  }
  const face = document.createElement("div");
  face.className = "zigs-emblem-face";
  const image = document.createElement("img");
  image.className = "zigs-emblem-logo" + (hero ? " welcome-brand-logo" : "");
  const attrs = { src: "/logo.png?v=fingerprint-17dbdecb64d0", alt: "", width: "160", height: "160",
    draggable: "false" };
  for (const [key, value] of Object.entries(attrs)) image.setAttribute(key, value);
  face.append(image);
  plate.append(face);
  return plate;
}

/**
 * A decorative symbol: a span with an inline SVG, hidden from screen readers. The text next to
 * it carries the meaning.
 * @param {string} name An interface symbol or asset mark; an unknown name throws.
 * @returns {HTMLSpanElement}
 */
export function icon(name) {
  const emblem = ribbonIcon(name) || vaultEmblem(name);
  if (emblem) return emblem;
  if (!Object.hasOwn(SIDEBAR_GLYPHS, name)) {
    throw new Error("app-icons: no symbol named " + name);
  }
  const glyph = SIDEBAR_GLYPHS[name];
  const span = document.createElement("span");
  span.className = "symbol";
  span.setAttribute("data-icon", name);
  span.setAttribute("aria-hidden", "true");
  if (glyph.surface) span.setAttribute("data-glyph-surface", "");
  const svg = svgNode("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round",
    focusable: "false" });
  if (glyph.asset) {
    svg.append(svgNode("image", { href: glyph.asset, width: "24", height: "24" }));
  } else {
    if (glyph.body) {
      if (glyph.surface) svg.append(symbolPath(glyph.body, "icon-plane"));
      svg.append(symbolPath(glyph.body, "icon-body"));
    }
    if (glyph.detail) {
      const detail = svgNode("g", { class: "icon-detail" });
      detail.append(symbolPath(glyph.detail, "icon-face"));
      svg.append(detail);
    }
  }
  span.append(svg);
  return span;
}
