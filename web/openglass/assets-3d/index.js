// Main-bundle side of the emblems. `emblem.mount` puts the SVG still in the host at once and
// then decides, by policy, whether the WebGL chunk is worth requesting at all.
import { createInterfaceMotionScope, readInterfaceMotion } from "../../interface-motion.js";
import { renderFallback } from "./fallback.js";

const CHUNK = "/openglass-dist/emblem-3d.js";
const IDLE_TIMEOUT_MS = 1500;
let chunk = null;

// A variable specifier keeps the chunk external to the app bundle (as app.jsx does for the
// wallet entry). A failed load is remembered: there is no retry loop.
function loadChunk() {
  const specifier = CHUNK;
  chunk ||= import(specifier).catch(() => null);
  return chunk;
}

function whenIdle(win, run) {
  if (win.requestIdleCallback) {
    const id = win.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    return () => win.cancelIdleCallback(id);
  }
  const id = win.setTimeout(run, 200);
  return () => win.clearTimeout(id);
}

// `?emblem=still&t=<ms>` freezes the sample time for deterministic screenshots.
function stillSample(win) {
  const query = new win.URLSearchParams(win.location.search);
  if (query.get("emblem") !== "still") return null;
  const time = Number(query.get("t"));
  return Number.isFinite(time) && time >= 0 ? time : 0;
}

function prepare(host, kind) {
  host.classList.add("zigs-emblem3d");
  host.dataset.emblemKind = kind;
  host.dataset.emblemState = "fallback";
  // Decorative: the adjacent text carries the meaning.
  host.setAttribute("aria-hidden", "true");
}

function upgradeOptions(state) {
  const ease = readInterfaceMotion(state.host, "content").ease;
  return {
    data: state.data, still: stillSample(state.win), ease: Array.isArray(ease) ? ease : undefined,
    onState(next) {
      if (state.disposed) return;
      if (next === "closed") {
        // Retired by a newer mount, lost for good, or page hidden: stay on the still.
        state.handle = null;
        state.ended = true;
      }
      state.host.dataset.emblemState = next === "live" ? "live" : "fallback";
    },
  };
}

function eligible(state) {
  return !state.disposed && !state.ended && !state.handle && state.intersecting
    && state.scope.allowed() && state.doc.visibilityState === "visible";
}

async function upgrade(state) {
  state.cancelIdle = null;
  if (!eligible(state)) return void (state.pending = false);
  const module = await loadChunk();
  state.pending = false;
  if (!eligible(state)) return;
  state.handle = module?.mountEmblem(state.host, state.kind, upgradeOptions(state)) || null;
  // No context, no program, or no chunk: the still is the final state.
  if (!state.handle) state.ended = true;
}

function consider(state) {
  if (state.pending || !eligible(state)) return;
  state.pending = true;
  state.cancelIdle = whenIdle(state.win, () => upgrade(state));
}

function downgrade(state) {
  state.handle?.dispose();
  state.handle = null;
  if (!state.disposed) state.host.dataset.emblemState = "fallback";
}

function policyChanged(state) {
  // Hidden or page-cached tabs only pause (the chunk does that itself, without replaying
  // the settle). A user preference against motion or effects removes the canvas.
  if (state.disposed || state.doc.hidden || state.suspended) return;
  if (state.scope.allowed()) consider(state); else downgrade(state);
}

function dispose(state) {
  if (state.disposed) return;
  state.disposed = true;
  state.cancelIdle?.();
  state.observer.disconnect();
  state.scope.destroy();
  state.handle?.dispose();
  state.host.dataset.emblemState = "disposed";
  state.handle = state.observer = state.scope = state.cancelIdle = null;
}

function watch(state) {
  const { win, host } = state;
  state.scope = createInterfaceMotionScope(host, { material: true,
    // After this task the page listeners below have recorded a pagehide or pageshow.
    onChange: () => win.queueMicrotask(() => policyChanged(state)) });
  state.scope.on(win, "pagehide", event => {
    state.suspended = true;
    if (!event.persisted) dispose(state);
  });
  state.scope.on(win, "pageshow", () => { state.suspended = false; });
  state.observer = new win.IntersectionObserver(entries => {
    state.intersecting = entries[entries.length - 1].isIntersecting;
    consider(state);
  }, { rootMargin: "200px" });
  state.observer.observe(host);
}

export const emblem = {
  /**
   * `kind` is "monolith" or "quorum"; `opts.data` is `{ devices, required, approved }` for
   * quorum. Returns `{ update(data), dispose() }`. The owner calls `dispose()` when it
   * re-renders without the host; it is idempotent.
   */
  mount(host, kind, opts = {}) {
    const doc = host.ownerDocument, win = doc.defaultView;
    const state = { host, kind, doc, win, data: opts.data, handle: null, pending: false,
      ended: false, disposed: false, suspended: false, intersecting: false, cancelIdle: null };
    prepare(host, kind);
    renderFallback(host, kind, state.data);
    watch(state);
    return {
      update(data) {
        if (state.disposed) return;
        state.data = data;
        renderFallback(host, kind, data);
        state.handle?.update(data);
      },
      dispose: () => dispose(state),
    };
  },
};
