// Decorative setup illustrations. The browser's own protection status remains the source of truth.
import { icon } from "./interface-icons.js";

const SVG_NS = "http://www.w3.org/2000/svg";
let protectionArtId = 0;

function svg(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

export function ownershipMark(el, ownership) {
  const mark = svg("svg", { viewBox: "0 0 32 32", focusable: "false", fill: "none",
    stroke: "currentColor", "stroke-width": "1.55", "stroke-linecap": "round", "stroke-linejoin": "round" });
  if (ownership === "shared") {
    mark.append(
      svg("circle", { cx: "6.5", cy: "12.5", r: "2.75" }),
      svg("circle", { cx: "25.5", cy: "12.5", r: "2.75" }),
      svg("path", { d: "M3 23v-1a4.25 4.25 0 0 1 5.1-4.16M29 23v-1a4.25 4.25 0 0 0-5.1-4.16" }));
  }
  mark.append(
    svg("circle", { cx: "16", cy: ownership === "shared" ? "10" : "10.5", r: "3.65" }),
    svg("path", { d: "M9.5 25v-1.9a6.5 6.5 0 0 1 13 0V25" }));
  return el("span", { class: "intent-ownership-mark", "aria-hidden": "true" }, mark);
}

export function onboardingCue(el, id, from, to, via = "forward") {
  const mark = (name, phase) => el("span", { "data-education-mark": phase }, icon(name));
  return el("div", { class: "onboarding-cue", "aria-hidden": "true",
    "data-education": "onboarding-cue", "data-education-value": id },
    mark(from, "source"), mark(via, "path"), mark(to, "target"));
}

export function protectionVisual(el, state) {
  const art = svg("svg", { viewBox: "0 0 216 140", fill: "none", focusable: "false",
    "stroke-linecap": "round", "stroke-linejoin": "round" });
  const faceId = "protection-face-" + ++protectionArtId;
  const defs = svg("defs", {});
  const face = svg("linearGradient", { id: faceId, x1: "0%", y1: "0%", x2: "95%", y2: "100%" });
  face.append(svg("stop", { offset: "0%", "stop-color": "var(--raised)" }),
    svg("stop", { offset: "100%", "stop-color": "var(--panel)" }));
  defs.append(face);
  art.append(defs,
    svg("rect", { class: "intent-protection-browser-back", x: "38", y: "14",
      width: "153", height: "104", rx: "13" }),
    svg("rect", { class: "intent-protection-browser", x: "24", y: "24",
      width: "153", height: "104", rx: "13", fill: "url(#" + faceId + ")" }),
    svg("path", { class: "intent-protection-rim", d: "M26 37c0-6 5-11 11-11h126" }),
    svg("path", { class: "intent-protection-browser-rule", d: "M24 112h103M71 128v5h35v-5M59 134h59" }),
    svg("path", { class: "intent-protection-controls", d: "M100 33h.1" }),
    svg("path", { class: "intent-protection-data", d: "M44 64h26m-26 11h43m-43 11h34m-34 11h20" }),
    svg("path", { class: "intent-protection-link", d: "M75 99h26l10-14h20", pathLength: "100" }),
    svg("path", { class: "intent-protection-signal", d: "M75 99h26l10-14h20", pathLength: "100" }));
  const shield = svg("g", { class: "intent-protection-shield" });
  shield.append(
    svg("path", { class: "intent-protection-shield-body",
      d: "M158 52c7 5 17 9 28 11v17c0 18-12 35-28 41-16-6-28-23-28-41V63c11-2 21-6 28-11Z" }),
    svg("path", { class: "intent-protection-shield-trace", pathLength: "100",
      d: "M158 52c7 5 17 9 28 11v17c0 18-12 35-28 41-16-6-28-23-28-41V63c11-2 21-6 28-11Z" }),
    svg("path", { class: "intent-protection-lock",
      d: "M152 85v-4a6 6 0 0 1 12 0v4m-15 0h18v13h-18zm9 5.5v2" }),
    svg("path", { class: "intent-protection-check", d: "m148 87 7 7 13-15", pathLength: "100" }),
    svg("path", { class: "intent-protection-skip", d: "m149 95 18-18" }));
  art.append(shield);
  return el("div", { class: "intent-protection-visual", "data-protection-visual": state,
    "aria-hidden": "true" }, art);
}
