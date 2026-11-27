// Presentation only. The OpenGlass bridge supplies the Zigs icon family and the emblems; a
// page without the bridge (unit checks, file setup) keeps the legacy symbol and no emblem.
import { icon } from "./interface-icons.js";

const hosts = new Map();

/** A Tier A interface icon, or the legacy symbol `fallback` where the bridge is absent. */
export function zi(name, fallback = name) {
  const make = globalThis.zigsGlass?.icon;
  if (!make) return icon(fallback);
  try { return make(name); } catch { return icon(fallback); }
}

function sweep() {
  for (const [key, entry] of hosts) {
    if (entry.host.isConnected) continue;
    entry.handle?.dispose();
    hosts.delete(key);
  }
}

function hostFor(key, kind, place) {
  let entry = hosts.get(key);
  if (entry && (entry.kind !== kind || !entry.host.isConnected)) {
    entry.handle?.dispose();
    hosts.delete(key);
    entry = null;
  }
  if (entry) return entry;
  const host = document.createElement("span");
  host.className = "zigs-emblem3d";
  host.dataset.emblemKind = kind;
  host.dataset.emblemPlace = place;
  host.setAttribute("aria-hidden", "true");
  entry = { host, kind, handle: null, data: "" };
  hosts.set(key, entry);
  return entry;
}

/**
 * A decorative emblem host owned by the calling view. The same key returns the same node on a
 * redraw, so the canvas survives; a host the view stops rendering is disposed.
 * `kind` is "monolith" or "quorum"; `data` is `{ devices, required, approved }` for quorum.
 */
export function emblemHost(key, kind, place, data = null) {
  const api = globalThis.zigsGlass?.emblem;
  if (!api || typeof document === "undefined") return null;
  const entry = hostFor(key, kind, place), next = JSON.stringify(data);
  if (!entry.handle) entry.handle = api.mount(entry.host, kind, { data });
  else if (next !== entry.data) entry.handle.update(data);
  entry.data = next;
  entry.host.dataset.emblemPlace = place;
  setTimeout(sweep, 0);
  return entry.host;
}

/** The static SVG still alone: no canvas and no motion, for screens with recovery material. */
export function emblemStill(kind, place, data = null) {
  const draw = globalThis.zigsGlass?.emblemStill;
  if (!draw || typeof document === "undefined") return null;
  const host = document.createElement("span");
  host.className = "zigs-emblem3d";
  host.dataset.emblemKind = kind;
  host.dataset.emblemPlace = place;
  host.dataset.emblemState = "fallback";
  host.setAttribute("aria-hidden", "true");
  draw(host, kind, data);
  return host;
}
