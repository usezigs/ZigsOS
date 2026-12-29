// Entry of the lazy chunk (openglass-dist/emblem-3d.js). Everything that touches WebGL lives
// behind this module; the main bundle only ever holds the SVG still and the decision to load.
import { createRenderer } from "./gl.js";
import { createLoop } from "./loop.js";
import { MAX_PLATES, quorumPlates } from "./quorum-model.js";
import { MONOLITH_FRAG } from "./shaders/monolith.frag.js";
import { QUORUM_FRAG } from "./shaders/quorum.frag.js";

const RAD = Math.PI / 180;
const KINDS = {
  monolith: { fragment: MONOLITH_FRAG, cap: 512, pitch: 7 * RAD },
  quorum: { fragment: QUORUM_FRAG, cap: 320, pitch: 21 * RAD },
};
const PROBES = ["panel", "body", "graphite", "silverHi", "silverLo", "ember"];
const DEFAULT_COLOURS = { panel: "rgb(25,25,25)", body: "rgb(28,28,28)",
  graphite: "rgb(38,38,38)", silverHi: "rgb(217,216,212)", silverLo: "rgb(138,137,134)",
  ember: "rgb(224,112,58)" };
const PLATE_MOVE_MS = 240;

// At most one live context per kind and two in total; a newer mount retires the oldest.
const live = [];
const publish = () => { globalThis.__zigsEmblemLive = live.length; };
function admit(instance) {
  live.filter(other => other.kind === instance.kind).forEach(other => close(other, true));
  while (live.length >= 2) close(live[0], true);
  live.push(instance);
  publish();
}

// Computed colours are "rgb(r, g, b)" or "color(srgb r g b)"; the shader lights in linear.
function linear(text) {
  const parts = (text.match(/-?\d*\.?\d+(e-?\d+)?/g) || []).slice(0, 3).map(Number);
  if (parts.length < 3) return [0, 0, 0];
  const unit = text.startsWith("color(") ? 1 : 255;
  return parts.map(value => Math.min(1, Math.max(0, value / unit)) ** 2.2);
}

function readPalette(host) {
  const doc = host.ownerDocument, view = doc.defaultView, palette = {};
  for (const name of PROBES) {
    const probe = doc.createElement("span");
    probe.className = "zigs-emblem3d-probe";
    probe.dataset.probe = name;
    host.append(probe);
    const style = view.getComputedStyle(probe);
    // Without emblem.css the probe is an ordinary inline span: use the built-in colours.
    palette[name] = linear(style.position === "absolute" ? style.color : DEFAULT_COLOURS[name]);
    probe.remove();
  }
  const shadow = Number.parseFloat(view.getComputedStyle(host).getPropertyValue("--emblem-shadow"));
  palette.shadow = (Number.isFinite(shadow) ? shadow : .28) * 1.7;
  return palette;
}

function backingSize(host, cap) {
  const view = host.ownerDocument.defaultView, box = host.getBoundingClientRect();
  const limit = view.innerWidth <= 480 ? 192 : cap;
  const scale = Math.min(view.devicePixelRatio || 1, 1.5);
  const side = length => Math.max(1, Math.min(limit, Math.round(length * scale)));
  return [side(box.width), side(box.height)];
}

function plateRows(plates) {
  const rows = new Float32Array(MAX_PLATES * 4), inlay = new Float32Array(MAX_PLATES);
  plates.forEach((plate, index) => {
    rows.set([Math.sin(plate.angle), Math.cos(plate.angle), plate.radius, plate.silver], index * 4);
    inlay[index] = plate.inlay;
  });
  return { count: plates.length, rows, inlay };
}

function blend(from, to, amount) {
  const mix = (a, b) => a.map((value, index) => value + (b[index] - value) * amount);
  return { count: to.count, rows: mix(from.rows, to.rows), inlay: mix(from.inlay, to.inlay) };
}

function setUniforms(state, frame) {
  const { renderer, palette, spec } = state;
  renderer.set("uRes", state.canvas.width, state.canvas.height);
  renderer.set("uCam", frame.yaw, spec.pitch + frame.pitch, frame.light);
  renderer.set("uPanel", ...palette.panel);
  renderer.set("uBody", ...palette.body);
  renderer.set("uGraphite", ...palette.graphite);
  renderer.set("uSilverHi", ...palette.silverHi);
  renderer.set("uSilverLo", ...palette.silverLo);
  renderer.set("uEmber", ...palette.ember);
  renderer.set("uShadow", palette.shadow);
  if (state.kind !== "quorum") return;
  renderer.setInt("uCount", state.plates.count);
  renderer.setArray("uPlate", 4, state.plates.rows);
  renderer.setArray("uInlay", 1, state.plates.inlay);
}

function drawFrame(state, frame) {
  if (state.closed || state.lost) return;
  if (state.stale) {
    state.palette = readPalette(state.host);
    state.stale = false;
  }
  setUniforms(state, frame);
  if (!state.renderer.draw(state.canvas.width, state.canvas.height)) {
    // A lost context reports through its own event; anything else is a hard failure.
    if (!state.canvas.getContext("webgl2")?.isContextLost()) close(state, true);
    return;
  }
  if (state.shown) return;
  state.shown = true;
  state.notify("live");
}

function gate(state) {
  const doc = state.host.ownerDocument;
  if (doc.hidden || !state.visible || state.suspended || state.lost) state.loop.pause();
  else state.loop.resume();
}

function resize(state) {
  const [width, height] = backingSize(state.host, state.spec.cap);
  if (state.canvas.width !== width) state.canvas.width = width;
  if (state.canvas.height !== height) state.canvas.height = height;
  state.loop.invalidate();
}

function watchContext(state, on) {
  on(state.canvas, "webglcontextlost", event => {
    // Without preventDefault the browser never offers the context back.
    event.preventDefault();
    if (state.retried) return close(state, true);
    state.lost = true;
    state.shown = false;
    gate(state);
    state.notify("fallback");
  });
  on(state.canvas, "webglcontextrestored", () => {
    // One retry only: a second loss, or a failed rebuild, ends on the still.
    state.retried = true;
    if (!state.renderer.rebuild()) return close(state, true);
    state.lost = false;
    gate(state);
    state.loop.invalidate();
  });
}

function watchPage(state, on) {
  const doc = state.host.ownerDocument, win = doc.defaultView;
  on(doc, "visibilitychange", () => gate(state));
  on(win, "pagehide", event => {
    if (!event.persisted) return close(state, true);
    state.suspended = true;
    gate(state);
  });
  on(win, "pageshow", () => { state.suspended = false; gate(state); });
  const restyle = () => { state.stale = true; state.loop.invalidate(); };
  on(win.matchMedia("(prefers-color-scheme: dark)"), "change", restyle);
  const theme = new win.MutationObserver(restyle);
  theme.observe(doc.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  state.cleanup.push(() => theme.disconnect());
}

function watchHost(state, on) {
  const win = state.host.ownerDocument.defaultView;
  const seen = new win.IntersectionObserver(entries => {
    state.visible = entries[entries.length - 1].isIntersecting;
    gate(state);
  });
  seen.observe(state.host);
  let pending = 0;
  const sized = new win.ResizeObserver(() => {
    if (!pending) pending = win.requestAnimationFrame(() => { pending = 0; resize(state); });
  });
  sized.observe(state.host);
  state.cleanup.push(() => seen.disconnect(), () => sized.disconnect(),
    () => win.cancelAnimationFrame(pending));
  const fine = win.matchMedia("(pointer: fine)");
  on(state.host, "pointermove", event => {
    if (!fine.matches || event.pointerType === "touch") return;
    const box = state.host.getBoundingClientRect();
    state.loop.tilt((event.clientX - box.left) / box.width * 2 - 1,
      (event.clientY - box.top) / box.height * 2 - 1);
  });
  on(state.host, "pointerleave", () => state.loop.tilt(0, 0));
}

function close(state, tell) {
  if (state.closed) return;
  state.closed = true;
  state.loop.stop();
  for (const remove of state.cleanup.splice(0)) remove();
  state.renderer.dispose();
  state.canvas.remove();
  const index = live.indexOf(state);
  if (index >= 0) live.splice(index, 1);
  publish();
  const notify = state.notify;
  state.renderer = state.canvas = state.host = state.loop = state.plates = null;
  state.notify = () => {};
  if (tell) notify("closed");
}

function update(state, data) {
  if (state.closed || state.kind !== "quorum") return;
  const next = plateRows(quorumPlates(data)), from = state.plates;
  // Show the exact rule on the first frame, even when replacing an in-flight transition.
  if (!state.shown || from.count !== next.count || data?.approved == null) {
    state.loop.cancelTransition();
    state.plates = next;
    return state.loop.invalidate();
  }
  state.loop.transition(PLATE_MOVE_MS, amount => {
    if (!state.closed) state.plates = blend(from, next, amount);
  });
}

function createCanvas(host) {
  const canvas = host.ownerDocument.createElement("canvas");
  canvas.className = "zigs-emblem3d-canvas";
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = canvas.height = 1;
  host.append(canvas);
  return canvas;
}

function createState(parts, opts) {
  const { host, kind } = parts;
  const state = { ...parts, cleanup: [], stale: true, palette: null,
    visible: true, suspended: false, lost: false, retried: false, shown: false, closed: false,
    plates: plateRows(kind === "quorum" ? quorumPlates(opts.data) : []),
    notify: opts.onState || (() => {}) };
  state.loop = createLoop({ win: host.ownerDocument.defaultView, ease: opts.ease,
    still: opts.still ?? null, draw: frame => drawFrame(state, frame) });
  return state;
}

/**
 * Mounts one emblem canvas over the still already in `host`. Returns null when WebGL2 or the
 * program is unavailable (the still stays). `opts`: `data` (quorum), `still` (frozen sample
 * time in ms), `ease` (cubic-bezier points), `onState("live" | "fallback" | "closed")`,
 * `onError(text)`.
 */
export function mountEmblem(host, kind, opts = {}) {
  const spec = KINDS[kind];
  if (!spec || !host?.isConnected) return null;
  const canvas = createCanvas(host), renderer = createRenderer(canvas, spec.fragment);
  if (renderer.error) {
    canvas.remove();
    opts.onError?.(renderer.error);
    return null;
  }
  const state = createState({ host, kind, spec, canvas, renderer }, opts);
  const on = (target, type, listener) => {
    target.addEventListener(type, listener);
    state.cleanup.push(() => target.removeEventListener(type, listener));
  };
  admit(state);
  watchContext(state, on);
  watchPage(state, on);
  watchHost(state, on);
  resize(state);
  gate(state);
  return { update: data => update(state, data), dispose: () => close(state, false) };
}
