import { el } from "./app-dom.js";
import { ledgerFlex3DStage } from "./app-hardware-flex-3d.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v != null) node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child != null) node.append(child);
  }
  return node;
}

/**
 * 24x24 Monolith/Stripe Ledger Flex device glyph (currentColor, 1.75px stroke).
 * Recognizable silhouette: vertical rounded-bezel E-Ink body, inset screen plane,
 * right-edge side button, and subtle Zigs diagonal cutout mark.
 */
export function ledgerFlexGlyph(size = 20) {
  return svgEl("svg", {
    viewBox: "0 0 24 24",
    width: size,
    height: size,
    fill: "none",
    xmlns: SVG_NS,
    "aria-hidden": "true",
    focusable: "false",
  }, [
    svgEl("rect", {
      x: 5, y: 2.5, width: 14, height: 19, rx: 3,
      stroke: "currentColor", "stroke-width": 1.75,
    }),
    svgEl("rect", {
      x: 7.5, y: 5, width: 9, height: 11.5, rx: 1.25,
      fill: "currentColor", opacity: "0.18",
      stroke: "currentColor", "stroke-width": 1.25,
    }),
    svgEl("path", {
      d: "M9.75 9.25h4.5l-4.5 3.5h4.5",
      stroke: "currentColor", "stroke-width": 1.5,
      "stroke-linecap": "round", "stroke-linejoin": "round",
    }),
    svgEl("line", {
      x1: 10, y1: 18.75, x2: 14, y2: 18.75,
      stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round",
    }),
    svgEl("line", {
      x1: 20.5, y1: 7.5, x2: 20.5, y2: 11.5,
      stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round",
    }),
  ]);
}

function screenLines(mode) {
  if (mode === "usb-connect") {
    return [
      svgEl("text", { x: 46, y: 31, "text-anchor": "middle", fill: "currentColor",
        "font-size": 6.5, "font-weight": 600, opacity: "0.7" }, "ZIGS TEST"),
      svgEl("rect", { x: 28, y: 38, width: 36, height: 16, rx: 3,
        stroke: "currentColor", "stroke-width": 1.25, opacity: "0.55" }),
      svgEl("text", { x: 46, y: 48.5, "text-anchor": "middle", fill: "currentColor",
        "font-size": 6.5, "font-weight": 600 }, "Open app"),
      svgEl("path", { d: "M46 78v16M42 84h8", stroke: "currentColor",
        "stroke-width": 1.75, "stroke-linecap": "round" }),
      svgEl("rect", { x: 41, y: 92, width: 10, height: 7, rx: 1.5,
        stroke: "currentColor", "stroke-width": 1.5 }),
    ];
  }
  const label = mode === "roster" ? "ROSTER" : mode === "pair" ? "PAIRING" : "LEDGER FLEX";
  const detail = mode === "pair" || mode === "roster" ? "Match all" : "2-of-3 Signer";
  return [
    svgEl("text", { x: 46, y: 30, "text-anchor": "middle", fill: "currentColor",
      "font-size": 6, "font-weight": 600, opacity: "0.65" }, label),
    svgEl("path", { d: "M38 39h16l-16 11h16", stroke: "currentColor",
      "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round" }),
    svgEl("text", { x: 46, y: 62, "text-anchor": "middle", fill: "currentColor",
      "font-size": 6.2, "font-family": "monospace", opacity: "0.9" }, detail),
  ];
}

/**
 * Architectural Ledger Flex E-Ink device visual for onboarding cards.
 */
export function ledgerFlexIllustration(mode = "overview") {
  const height = mode === "usb-connect" ? 104 : 84;
  return svgEl("svg", {
    viewBox: `0 0 92 ${height}`,
    width: 92,
    height,
    fill: "none",
    xmlns: SVG_NS,
    class: "hardware-flex-svg",
    "aria-hidden": "true",
    focusable: "false",
  }, [
    svgEl("rect", {
      x: 16, y: 4, width: 60, height: 74, rx: 10,
      stroke: "currentColor", "stroke-width": 1.75,
    }),
    svgEl("rect", {
      x: 23, y: 12, width: 46, height: 56, rx: 4,
      fill: "currentColor", opacity: "0.09",
      stroke: "currentColor", "stroke-width": 1.25,
    }),
    svgEl("line", {
      x1: 78.5, y1: 22, x2: 78.5, y2: 36,
      stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round",
    }),
    svgEl("line", {
      x1: 38, y1: 72.5, x2: 54, y2: 72.5,
      stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round", opacity: "0.6",
    }),
    ...screenLines(mode),
  ]);
}

export function ledgerFlexHeroCard() {
  return el("div", { class: "hardware-flex-hero" },
    ledgerFlex3DStage("overview", ledgerFlexIllustration("overview")),
    el("div", { class: "hardware-flex-hero-copy" },
      el("span", { class: "hardware-flex-badge" }, "Ledger Flex · 3D Preview"),
      el("strong", {}, "Trusted hardware approval on your Flex touchscreen"),
      el("p", { class: "small muted" },
        "Verify every recipient, amount, and signing pair directly on the Ledger Flex E-Ink display. Drag the device to inspect.")));
}

export function ledgerFlexHowItWorks() {
  const steps = [
    ["1. Two of three approve",
      "This desktop, your phone, and your Ledger Flex each hold one key share. Any two can sign."],
    ["2. Independent Flex check",
      "Ledger Flex parses Zcash Testnet and Solana Devnet payments on-device before signing."],
    ["3. Test payments only",
      "Connect your Flex with a USB-C data cable. This preview uses test networks only."],
  ];
  return el("ol", { class: "hardware-guide-list", role: "list",
    "aria-label": "How Ledger Flex setup works" },
  steps.map(([title, body]) => el("li", {},
    el("strong", {}, title),
    el("span", { class: "small muted" }, body))));
}

export function ledgerFlexConnectGuide(connected) {
  const visual = ledgerFlex3DStage("usb-connect", ledgerFlexIllustration("usb-connect"));
  if (connected) {
    return el("div", { class: "hardware-flex-hero" },
      visual,
      el("div", { class: "hardware-flex-hero-copy" },
        el("span", { class: "hardware-flex-badge" }, "USB-C Connected"),
        el("strong", {}, "Checking the Zigs Test app on your Ledger Flex"),
        el("p", { class: "small muted", role: "status" },
          "Ledger connected by USB. Checking the Zigs Test app.")));
  }
  const checklist = [
    "Connect your Flex by USB and unlock it on the device.",
    "Open Zigs Test 0.9.0 on the Flex.",
    "Select Connect Ledger here, then choose your Flex in the browser prompt.",
  ];
  return el("div", { class: "hardware-flex-connect" },
    visual,
    el("ol", { class: "hardware-checklist", "aria-label": "Ledger connection steps", role: "list" },
      checklist.map(item => el("li", { class: "small muted" }, item))));
}

export function ledgerFlexCompareVisual(mode) {
  return ledgerFlex3DStage(mode, ledgerFlexIllustration(mode));
}
