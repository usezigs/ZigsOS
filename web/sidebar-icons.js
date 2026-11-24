// Original Zigs interface glyphs on a 24-unit grid. Cut corners and short inset seams
// belong to objects. Plain directional strokes stay open to read at 16–20 px.
// Only a declared surface can pick up fill in a selected control.
export const SIDEBAR_GLYPHS = Object.freeze({
  home: {
    surface: true,
    body: "M5 4.5h12.5l3 3V18a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18V6A1.5 1.5 0 0 1 5 4.5Z",
    detail: "M3.5 9h17M9.5 9v10.5M12.75 13h4.5",
  },
  approvals: {
    surface: true,
    body: "M6.5 5.5h11A1.5 1.5 0 0 1 19 7v10.5l-3 3H6.5A1.5 1.5 0 0 1 5 19V7a1.5 1.5 0 0 1 1.5-1.5Z",
    detail: "M9 5.5V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1.5M8.5 12.5l2.5 2.5 4.5-5",
  },
  activity: {
    surface: true,
    body: "M6.5 3.5h8.25L19 7.75V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5Z",
    detail: "M14.75 3.5v4.25H19M8.5 12h7M8.5 16h4.5",
  },
  addressBook: {
    surface: true,
    body: "M6 4h11l3 3v12a1 1 0 0 1-1 1H6a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 6 4Z",
    detail: "M3 9h3M3 15h3M10 16.5a3.5 3.5 0 0 1 7 0M15.5 9.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  },
  swap: {
    body: "M4 8h15.5L16 4.5M19.5 8 16 11.5",
    detail: "M20 16H4.5L8 12.5M4.5 16 8 19.5",
  },
  chat: {
    surface: true,
    body: "M5 4.5h12.5l3 3v7A1.5 1.5 0 0 1 19 16H11l-4.5 4v-4H5a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 5 4.5Z",
    detail: "M7.5 9h9M7.5 12.5h5.5",
  },
  security: {
    surface: true,
    body: "M12 3.5 19.5 6v5.75c0 3.75-2.75 6.6-7.5 8.75-4.75-2.15-7.5-5-7.5-8.75V6Z",
    detail: "M12 7.5v8.75M12 11l3.25-1.25",
  },
  settings: {
    surface: true,
    body: "M9 4.5h6l.75 3 2.75.75 2 3.75-2 3.75-2.75.75-.75 3H9l-.75-3-2.75-.75-2-3.75 2-3.75 2.75-.75Z",
    detail: "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  },
  plus: { body: "M5 12h14", detail: "M12 5v14" },
  wallet: {
    surface: true,
    body: "M5.5 6.5H17l3 3V18a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V8a1.5 1.5 0 0 1 1.5-1.5Z",
    detail: "M5.5 6.5 15 3.5M20 11h-4a2.5 2.5 0 0 0 0 5h4M16 13.5h.01",
  },
  cards: {
    surface: true,
    body: "M5 8.5h13l2.5 2.5v7.5A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5V10A1.5 1.5 0 0 1 5 8.5Z",
    detail: "M6.5 5H18l2 2M3.5 13h17M7 16.5h3",
  },
  browser: { surface: true, body: "M3.5 5h17v14h-17zM3.5 9h17", detail: "M6.5 7h.01M9 7h.01M8 12.5h8M8 15.5h5" },
  menu: { body: "M5 6h14M5 18h14", detail: "M5 12h14", open: "M6 6l12 12M18 6 6 18" },
  chevronDown: { body: "", detail: "m7 10 5 5 5-5" },
  devices: { body: "M3.5 5h10l2 2v2M13 15.5H3.5V5M2.5 19H12M17 11h4v9h-5v-8Z", detail: "M6.5 8h4M18.5 17.5h.01" },
  preview: { body: "M4 4.5h16v15H4zM4 8h16", detail: "M7 6.3h.01M9.5 6.3h.01m.5 4.2 5 3-5 3z" },
  publicSwap: { body: "M4 6h3v3H4zM17 15h3v3h-3z", detail: "M10 7.5h10m-3-3 3 3-3 3M14 16.5H4m3-3-3 3 3 3" },
  confidentialSwap: { body: "M7 3.5H4a.5.5 0 0 0-.5.5v3M17 3.5h3a.5.5 0 0 1 .5.5v3M20.5 17v3a.5.5 0 0 1-.5.5h-3M7 20.5H4a.5.5 0 0 1-.5-.5v-3", detail: "M8 10.5h8V18H8zM9.5 10.5V8a2.5 2.5 0 0 1 5 0v2.5M12 13.5v1.5" },
  sliders: { body: "M4 7h5M13 7h7M4 17h9M17 17h3", detail: "M9 4h4v6H9zM13 14h4v6h-4z" },
  lock: { surface: true, body: "M6 10h10l2.5 2.5V19a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z", detail: "M8.5 10V7a3.5 3.5 0 0 1 7 0v3M12 14v2.5" },
  unshield: { body: "M9 4.5 12 3.5 19.5 6v5.75c0 1.15-.25 2.2-.75 3.15M14.9 19l-2.9 1.5C7.25 18.35 4.5 15.5 4.5 11.75V8", detail: "m3.5 3.5 17 17" },
  info: { surface: true, body: "M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z", detail: "M12 10.5v6M12 7.5h.01M10.5 16.5h3" },
  copy: { body: "M5.5 8.5h7.75l2.25 2.25V19A1.5 1.5 0 0 1 14 20.5H5.5A1.5 1.5 0 0 1 4 19v-9a1.5 1.5 0 0 1 1.5-1.5Z", detail: "M8.5 5V4h9l2.5 2.5V16h-1" },
  check: { body: "", detail: "m5.5 12.5 4 4 9-9" },
  close: { body: "", detail: "m6 6 12 12M18 6 6 18" },
  chevronRight: { body: "", detail: "m10 7 5 5-5 5" },
  forward: { body: "M4 12h15", detail: "m13 6 6 6-6 6" },
  back: { body: "M5 12h15", detail: "m11 6-6 6 6 6" },
  send: { body: "m5.5 18.5 13-13", detail: "M11 5.5h7.5V13" },
  receive: { body: "m18.5 5.5-13 13", detail: "M5.5 11v7.5H13" },
  external: { body: "M10 4.5H4.5v15h15V14", detail: "M14 4.5h5.5V10M19 5 10 14" },
  restore: {
    body: "M8 8V5a1.5 1.5 0 0 1 1.5-1.5H15L19.5 8v11a1.5 1.5 0 0 1-1.5 1.5H9.5A1.5 1.5 0 0 1 8 19v-2",
    detail: "M15 3.5V8h4.5M13 12.5H4m5.5-3.5 3.5 3.5L9.5 16",
  },
  refresh: { body: "M19.5 9A8 8 0 0 0 5.6 7.1M4.5 15a8 8 0 0 0 13.9 1.9", detail: "M19.5 4.5V9H15M4.5 19.5V15H9" },
  play: { body: "", detail: "m8 5 11 7-11 7Z" },
  pause: { body: "", detail: "M7 5h3v14H7zM14 5h3v14h-3z" },
  fingerprint: { body: "M4.5 8A8 8 0 0 1 20 11v2M4 12v2M7 17c.7-1.2 1-2.6 1-4v-2a4 4 0 0 1 8 0v3c0 2-.4 4-1.1 6", detail: "M11 19c1-2 1-4 1-7M5 18l-1 2M19 16l-1 4" },
  search: { surface: true, body: "M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z", detail: "m14.5 14.5 5 5" },
  minus: { body: "M5 12h14", detail: "" },
  key: { body: "M14.75 3.5A5.25 5.25 0 1 1 13 13.7l-2.25 2.3H8.5v2.25H6.25v2.25H3.5v-3l6.3-6.3a5.25 5.25 0 0 1 4.95-7.7Z", detail: "M17 8.75a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z" },
  phone: { surface: true, body: "M8 3h7.5L18 5.5v14A1.5 1.5 0 0 1 16.5 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3Z", detail: "M10.5 6h3.5M12.25 17.5h.01" },
  laptop: { surface: true, body: "M4.5 5h13l2 2v9h-15Z", detail: "M4.5 16 2.5 19.5h19L19.5 16M10 19.5h4" },
  download: { body: "M4 15v3l2 2h12l2-2v-3", detail: "M12 4v11m-4-4 4 4 4-4" },
  theme: { surface: true, body: "M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z", detail: "M12 4v16m3-13v10m2.5-8v6" },
  bell: { surface: true, body: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z", detail: "M10 20.5h4" },
  people: { body: "M9 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM3 20v-2a6 6 0 0 1 12 0v2", detail: "M16 5a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v1" },
  sol: { asset: "/assets/solana.svg" },
  zec: { asset: "/assets/zcash.svg" },
  usdc: { asset: "/assets/usdc.svg" },
});
const SVG = "http://www.w3.org/2000/svg";
const attributes = (node, attrs) => { for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value); return node; };
const node = (tag, attrs) => attributes(document.createElementNS(SVG, tag), attrs);

function glyphIcon(name, sidebar) {
  if (!Object.hasOwn(SIDEBAR_GLYPHS, name)) throw new Error("Unknown interface icon: " + name);
  const glyph = SIDEBAR_GLYPHS[name];
  const span = attributes(document.createElement("span"), { class: "symbol " + (sidebar ? "sidebar-symbol" : "interface-symbol"),
    "data-icon": name, [sidebar ? "data-sidebar-icon" : "data-interface-icon"]: "", "aria-hidden": "true" });
  if (glyph.surface) span.setAttribute("data-glyph-surface", "");
  const cls = (part) => "interface-glyph-" + part + (sidebar ? " sidebar-glyph-" + part : "");
  const svg = node("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round", focusable: "false" });
  if (glyph.asset) svg.append(node("image", { href: glyph.asset, x: sidebar ? "2" : "0", y: sidebar ? "2" : "0",
    width: sidebar ? "20" : "24", height: sidebar ? "20" : "24" }));
  else {
    if (glyph.surface) svg.append(node("path", { class: cls("plane"), d: glyph.body }));
    svg.append(node("path", { class: cls("body"), d: glyph.body }));
    const detail = node("g", { class: cls("detail") });
    detail.append(node("path", { d: glyph.detail })); svg.append(detail);
    svg.append(node("path", { class: cls("trace"), d: glyph.detail, pathLength: "1" }));
    if (glyph.open) svg.append(node("path", { class: cls("open"), d: glyph.open }));
  }
  span.append(svg); return span;
}

/** Decorative glyphs; adjacent labels and actual application state supply their meaning. */
export const sidebarIcon = (name) => glyphIcon(name, true);
export const interfaceIcon = (name) => glyphIcon(name, false);
