import { ribbonIcon } from "./ribbon-icons.js";

// Original Zigs vector objects, inspired by Vitrum's bevels and studio-lit materials.
// Fixed local geometry only. No WebGL, image requests, wallet data or animation loop.
const SVG = "http://www.w3.org/2000/svg";
let sequence = 0;

const shape = (d, material = "body", depth = true) => ({ d, material, depth });
const line = (d, width = 2, material = "metal") => ({ d, width, material });
const OBJECTS = Object.freeze({
  phone: [
    shape("M34 12 61 8Q68 7 68 15V78Q68 85 61 86L34 90Q27 91 27 83V21"
      + "Q27 13 34 12Z", "metal"),
    shape("M32 23 63 19V73L32 77Z", "body", false),
    line("M42 17 53 15.5", 1.5, "side"),
    line("M42 82 53 80.5", 1.5, "side"),
    line("M29 27V72", .7),
  ],
  laptop: [
    shape("M16 23 71 15Q77 14 77 21V63L16 72Q11 73 11 67V30Q11 24 16 23Z", "metal"),
    shape("M16 29 72 21V60L16 68Z", "body", false),
    shape("M11 72 77 63 91 76Q92 78 88 79L21 89Q17 90 13 87L3 80Q0 77 5 75Z", "metal"),
    shape("M21 73 69 66 79 74 29 82Z", "body", false),
    line("M18 86 86 76", .8),
    line("M42 82 57 80", 1, "side"),
  ],
  chat: [
    shape("M36 31 76 26Q81 25 81 31V60Q81 65 76 66L64 67 50 79V69L36 71Z"),
    shape("M16 24Q16 19 22 18L62 13Q68 12 68 18V50Q68 55 62 56L38 59 23 73V61"
      + "L22 61Q16 62 16 56Z"),
    line("M23 25 61 20", 1),
    line("M28 34 55 31M28 43 46 41", 3, "accent"),
    line("M55 60 73 58V39", 1),
  ],
  addressBook: [
    shape("M28 18 66 12Q72 11 73 18L79 70Q80 77 73 78L34 84Z", "metal"),
    shape("M22 17 60 11Q66 10 67 17L73 70Q74 76 68 77L28 83Q23 84 22 78L16 25"
      + "Q15 19 22 17Z"),
    line("M27 21 33 76", 1),
    line("M13 32 23 30M15 47 25 45M17 62 27 60", 3),
    shape("M47 29a7 7 0 1 1 0 14 7 7 0 0 1 0-14Z", "accent", false),
    shape("M36 61V58a12 12 0 0 1 24-2V58Z", "metal", false),
    line("M38 70 61 66", 1),
  ],
  devices: [
    shape("M16 17 60 12Q66 11 66 17V52Q66 57 60 58L16 63Q10 64 10 58V23"
      + "Q10 18 16 17Z", "metal"),
    shape("M16 23 60 18V50L16 55Z", "body", false),
    line("M24 65 24 71 47 68V62M17 74 53 70", 2),
    shape("M58 39 77 36Q82 35 82 41V77Q82 82 77 83L58 86Q53 87 53 81V45"
      + "Q53 40 58 39Z"),
    shape("M59 46 76 43V72L59 75Z", "accent", false),
    line("M65 80 71 79", 1.5),
    line("M27 33 36 39 48 27", 2),
  ],
  lock: [
    line("M30 45V30a16 16 0 0 1 32 0V41", 10, "side"),
    line("M28 42V27a16 16 0 0 1 32 0V39", 7),
    shape("M22 41 67 34Q74 33 74 40V72Q74 78 68 79L24 86Q17 87 17 80V48"
      + "Q17 42 22 41Z"),
    line("M25 48 65 42", 1),
    shape("M46 53a5 5 0 0 1 3 9L50 71 42 72 43 63a5 5 0 0 1 3-10Z",
      "accent", false),
  ],
  wallet: [
    shape("M24 22 62 13Q68 12 69 19L72 42 27 52Z", "metal"),
    shape("M32 20 63 16 66 30 35 36Z", "accent", false),
    shape("M18 36 68 27Q75 26 75 33V72Q75 78 68 79L20 87Q13 88 13 81V44"
      + "Q13 38 18 36Z"),
    line("M21 43 66 35M21 78 65 71", 1),
    shape("M59 48 80 44V64L59 68Q54 69 54 63V55Q54 49 59 48Z", "metal"),
    shape("M65 54a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z", "body", false),
  ],
  key: [
    shape("M55 12a23 23 0 1 1-7 44L32 75H24V84H13V72L36 45A23 23 0 0 1 55 12Z",
      "metal"),
    shape("M59 24a8 8 0 1 1 0 16 8 8 0 0 1 0-16Z", "body", false),
    line("M21 73 42 49", 2, "body"),
    line("M44 24a16 16 0 0 1 13-7", 1.5),
  ],
  bank: [
    shape("M14 38 47 16 81 27 49 49Z", "metal"),
    shape("M19 44 49 54 77 36V43L49 61 19 51Z", "body"),
    shape("M23 52 31 55V77L23 74Z", "metal"),
    shape("M40 58 48 61V83L40 80Z", "metal"),
    shape("M56 54 63 50V73L56 77Z", "metal"),
    shape("M70 45 77 41V65L70 69Z", "metal"),
    shape("M13 76 48 88 85 64V73L48 97 13 85Z", "body"),
    shape("M13 76 48 88 85 64 77 61 48 80 22 71Z", "metal", false),
    line("M27 37 47 23 68 29", 1, "accent"),
  ],
  swap: [
    shape("M21 28 61 21V11L82 29 61 54V42L21 49Q15 50 15 44V35Q15 29 21 28Z",
      "metal"),
    shape("M71 61 32 68V56L11 81 32 95V86L71 79Q77 78 77 72V66Q77 60 71 61Z",
      "accent"),
    line("M23 34 61 27", 1),
  ],
});

// The wallet controls and their larger artwork share geometry. The slanted edge and
// paired polished cuts are part of the object, independent of selection or payment state.
const VAULT_EMBLEMS = Object.freeze({
  approvals: {
    back: "M8 4.2 16.8 2.5q1.5-.3 1.8 1.2l2.8 13.1q.3 1.4-1.1 1.7l-2.2.5Z",
    face: "M5.2 6.4 13.9 4.7 18.5 8.6v10.1q0 1.2-1.2 1.5L5.6 22.4Q4 22.7 4 21.1V8q0-1.4 1.2-1.6Z",
    mark: "M7.6 11.2l6.9-1.3m-6.9 5.2 5.7-1.1",
    rim: "M5.8 7.1l7.9-1.5 3 2.5",
    engraving: "M7.8 18.6l1.7-.3m1.1-.2 1.7-.4m1.1-.2 1.7-.3",
  },
  cards: {
    back: "M3.5 6.5 16.2 3.3q1.6-.4 2.1 1.1l1.1 4-15.5 5.8-1.7-5.7q-.4-1.6 1.3-2Z",
    face: "M4.3 10.4 19 6.8q2-.5 2 1.6v8q0 1.6-1.7 2L5 22q-2 .5-2-1.6v-8q0-1.7 1.3-2Z",
    mark: "M6.6 13.6l2.8-.7v2.8l-2.8.7Zm6.3 2.2 4.7-1.2",
    rim: "M4.9 11.1l13.8-3.4",
    engraving: "M14.3 10.5l-1.8 2.7m4.9-3.5-1.8 2.7m4-3.1-1.8 2.7",
  },
  activity: {
    back: "M7 4 17.2 2.8q1.7-.2 2 1.4l2.2 13.5-2.2 2-2.7-1.1-2.6 1.9Z",
    face: "M5.3 5.7 15.5 4.3q1.8-.2 2 1.5l1.6 13.5-2.5-1.1-2.2 2.2-2.8-1.1-2.1 2.3-2.8-1.1-2.1 " +
      "1.6L3.7 7.5q-.1-1.6 1.6-1.8Z",
    mark: "M7.4 10.3l6.8-1.05m-6.5 4.4 1.2-.2m2.6-.4 3.2-.5m-6.7 4.5 1.2-.2m2.6-.4 3.2-.5",
    rim: "M5.9 6.6 15.5 5.25",
    engraving: "M5.65 10.5l.6 7.1",
  },
  security: {
    back: "M13.2 1.9q4.1 2.4 8.3 2.3l-.6 7.5q-.4 5.2-6.3 9.1l-2.1-.4Z",
    face: "M11.2 3.3C9.1 5 6.5 6 3.7 6.4l.4 6c.3 4.2 3.4 7.4 7.6 9.5 4.2-2.1 7.1-5.5 " +
      "7.4-9.6l.4-7.2c-2.8.1-5.5-.5-8.3-1.8Z",
    mark: "M11.6 9.4a1.85 1.85 0 1 1 0 3.7 1.85 1.85 0 0 1 0-3.7Zm0 3.9v3.1",
    rim: "M5 7.1q3.4-.8 6.3-2.7Q14 5.5 18.4 6",
    engraving: "M6.3 10.2l.2 2.6q.3 2.3 2.3 4.4",
  },
  restore: {
    back: "M8.7 4.8 16.4 2.7l4.1 3.2.6 9.4-5.2 3.3Z",
    face: "M4.2 8.1 9 7.3l2.2 1.7 7.2-1.2q1.5-.3 1.5 1.3v8.7q0 1.4-1.5 1.8L5 " +
      "22.2q-1.8.4-1.8-1.4V9.6q0-1.2 1-1.5Z",
    mark: "M7.2 12.2v4l8-1.5m-3.4-2.15 3.4 2.15-3.4 3.3",
    rim: "M4.6 9l4.2-.7 2.2 1.7 7.4-1.3",
    engraving: "M12.5 5.5l4.25-.9",
  },
});

function node(tag, attrs) {
  const result = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) result.setAttribute(key, value);
  return result;
}

const COLORS = Object.freeze({
  body: ["#898783", "#393937", "#191919", "#51504c"],
  side: ["#504e4c", "#141414", "#090909", "#64635f"],
  metal: ["#faf9f6", "#a29f99", "#e6e4de", "#6c6a66", "#c8c6c0"],
  accent: ["#faf8f2", "#c7c3b9", "#85827b", "#e3dfd5"],
});

function materials(id) {
  const defs = node("defs", {});
  for (const [name, stops] of Object.entries(COLORS)) {
    const gradient = node("linearGradient", { id: id + "-" + name,
      x1: "0", y1: "0", x2: ".7", y2: "1" });
    stops.forEach((color, i) => gradient.append(node("stop", {
      offset: String(i / (stops.length - 1)), "stop-color": color,
    })));
    defs.append(gradient);
  }
  return defs;
}

function objectPart(part, id, index) {
  const group = node("g", { class: "object-part object-part-" + index });
  if (part.depth) group.append(node("path", { d: part.d,
    fill: "url(#" + id + "-side)", transform: "translate(3 4)",
    stroke: "#75746e", "stroke-width": ".5", class: "object-depth" }));
  const paint = "url(#" + id + "-" + part.material + ")";
  group.append(node("path", { d: part.d, fill: part.width ? "none" : paint,
    stroke: part.width ? paint : "var(--object-edge, #edeae280)",
    "stroke-width": part.width || ".7", class: part.width ? "object-line" : "object-face",
    "data-material": part.material }));
  return group;
}

function emblemClass(variant) {
  return "symbol" + (variant === "object" ? " symbol-sculpted icon-object"
    : variant === "sidebar" ? " sidebar-symbol"
    : variant === "interface" ? " interface-symbol" : "");
}

/** Use one mark at control and illustration sizes, with an engraved finish on the larger object. */
export function vaultEmblem(name, variant = "control") {
  if (!Object.hasOwn(VAULT_EMBLEMS, name)) return null;
  const art = VAULT_EMBLEMS[name];
  const object = variant === "object";
  const span = document.createElement("span");
  span.className = emblemClass(variant);
  span.setAttribute("aria-hidden", "true");
  span.setAttribute("data-icon", name);
  span.setAttribute("data-vault-emblem", "");
  if (variant === "sidebar") span.setAttribute("data-sidebar-icon", "");
  if (variant === "interface") span.setAttribute("data-interface-icon", "");
  const svg = node("svg", { viewBox: "0 0 24 24", fill: "none", focusable: "false",
    "stroke-linejoin": "round", "stroke-linecap": "round" });
  const back = node("path", { d: art.back, class: "vault-emblem-back" });
  const face = node("path", { d: art.face, class: "vault-emblem-face" });
  if (object) {
    const id = "zigs-object-" + ++sequence;
    svg.append(materials(id));
    back.setAttribute("fill", "url(#" + id + "-side)");
    face.setAttribute("fill", "url(#" + id + "-metal)");
  }
  svg.append(back, face, node("path", { d: art.mark, class: "vault-emblem-mark" }),
    node("path", { d: art.rim, class: "vault-emblem-rim" }));
  if (object) svg.append(node("path", { d: art.engraving, class: "vault-emblem-engraving" }));
  span.append(svg);
  return span;
}

/** Decorative, finite vector object. Adjacent text supplies all meaning and status. */
export function sculptedIcon(name) {
  const emblem = ribbonIcon(name, "object") || vaultEmblem(name, "object");
  if (emblem) return emblem;
  if (!Object.hasOwn(OBJECTS, name)) throw new Error("app-icons: no object named " + name);
  const span = document.createElement("span"), id = "zigs-object-" + ++sequence;
  span.className = "symbol symbol-sculpted icon-object";
  span.setAttribute("aria-hidden", "true");
  span.setAttribute("data-icon", name);
  const svg = node("svg", { viewBox: "0 0 100 100", fill: "none", focusable: "false",
    "stroke-linejoin": "round", "stroke-linecap": "round" });
  svg.append(materials(id));
  svg.append(node("ellipse", { cx: "51", cy: "92", rx: "29", ry: "2.5",
    fill: "currentColor", opacity: ".1", class: "object-ground" }));
  OBJECTS[name].forEach((part, i) => svg.append(objectPart(part, id, i)));
  span.append(svg);
  return span;
}
