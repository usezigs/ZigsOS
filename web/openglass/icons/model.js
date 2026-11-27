import { ICON_PATHS } from "./paths.js";

export const VIEW_BOX = "0 0 24 24";
export const SVG_NS = "http://www.w3.org/2000/svg";
export const ICON_NAMES = Object.freeze(Object.keys(ICON_PATHS));

export const ICON_ALIASES = Object.freeze({
  security: "shield",
  approvals: "approve",
  restore: "recovery",
  unshield: "shield-off",
  forward: "chevron-right",
  sliders: "settings",
  people: "signers",
  preview: "eye",
});

const variants = Object.freeze({
  shield: Object.freeze({ off: "shield-off" }),
  lock: Object.freeze({ open: "lock-open" }),
  devices: Object.freeze({ signers: "signers" }),
  approve: Object.freeze({ pending: "approve-pending" }),
});

export function resolveIconName(name) {
  const canonical = Object.hasOwn(ICON_ALIASES, name) ? ICON_ALIASES[name] : name;
  return Object.hasOwn(ICON_PATHS, canonical) ? canonical : undefined;
}

export function iconSpec(name, size = 24, variant) {
  const canonical = resolveIconName(name);
  const options = Object.hasOwn(variants, canonical) ? variants[canonical] : undefined;
  const resolved = options && Object.hasOwn(options, variant) ? options[variant] : canonical;
  if (!resolved) throw new RangeError(`Unknown Zigs icon: ${name}`);
  if (size !== 16 && size !== 20 && size !== 24) {
    throw new RangeError(`Unsupported Zigs icon size: ${size}`);
  }
  const { size16, size24 } = ICON_PATHS[resolved];
  return { name: resolved, size, paths: size === 16 && size16 ? size16 : size24 };
}

function strokeAttributes(size) {
  return {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: size === 16 ? 1.5 : 1.75,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    vectorEffect: "non-scaling-stroke",
  };
}

export function pathAttributes(path, size) {
  const { d, opacity, accent, stroke, part, pathLength, transform } = path;
  return {
    d,
    ...(stroke ? strokeAttributes(size) : { fill: "currentColor", fillRule: "evenodd" }),
    ...(opacity && { opacity, "data-plane": "" }),
    ...(accent && { "data-accent": "" }),
    ...(part && { "data-part": part }),
    ...(pathLength && { pathLength }),
    ...(transform && { transform }),
  };
}

const svgNames = Object.freeze({
  fillRule: "fill-rule",
  strokeWidth: "stroke-width",
  strokeLinecap: "stroke-linecap",
  strokeLinejoin: "stroke-linejoin",
  vectorEffect: "vector-effect",
});

export function svgAttributes(attributes) {
  return Object.entries(attributes).map(([key, value]) => [
    Object.hasOwn(svgNames, key) ? svgNames[key] : key, value,
  ]);
}
