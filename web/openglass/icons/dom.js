import { iconSpec, pathAttributes, SVG_NS, svgAttributes, VIEW_BOX } from "./model.js";

function svgElement(tag, attributes) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of svgAttributes(attributes)) element.setAttribute(key, value);
  return element;
}

export function createIcon(name, { size, variant } = {}) {
  const spec = iconSpec(name, size, variant);
  const span = document.createElement("span");
  span.className = "symbol zi";
  span.dataset.icon = name;
  span.dataset.ziName = spec.name;
  span.dataset.ziSize = spec.size;
  span.setAttribute("aria-hidden", "true");

  const svg = svgElement("svg", {
    viewBox: VIEW_BOX, width: spec.size, height: spec.size, fill: "currentColor",
    focusable: "false",
  });
  for (const path of spec.paths) svg.append(svgElement("path", pathAttributes(path, spec.size)));
  span.append(svg);
  return span;
}
