// Actual scene lifecycle with controllable decoding, viewport, renderer and frame scheduling.
import assert from "node:assert/strict";
import test from "node:test";
import { startHomepageMotion } from "../homepage-motion.js";
import { sceneSample } from "../homepage-scene.js";

function events() {
  const listeners = new Map();
  return {
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
    },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
    emit(name, event = {}) {
      for (const fn of listeners.get(name) || []) fn({ target: this, ...event });
    },
    count() { return [...listeners.values()].reduce((n, items) => n + items.size, 0); },
  };
}

function hero({ loaded = true, broken = false, welcomeDots = false } = {}) {
  const classes = new Set(), styles = new Map(), children = [];
  const dotClasses = new Set(), dotStyles = new Map();
  let boundsReads = 0;
  let decode, reject;
  const decoded = new Promise((resolve, fail) => { decode = resolve; reject = fail; });
  const art = { ...events(), complete: loaded, naturalWidth: broken ? 0 : 1254, src: "/logo.png",
    decode: () => decoded };
  const host = { ...events(), append: (node) => children.push(node),
    style: { setProperty: (key, value) => dotStyles.set(key, value),
      removeProperty: (key) => dotStyles.delete(key) },
    classList: { add: (name) => dotClasses.add(name), remove: (name) => dotClasses.delete(name) },
    getBoundingClientRect() {
      boundsReads++;
      return { left: 0, top: 0, width: 640, height: 640 };
    } };
  const node = { ...events(),
    matches: selector => welcomeDots && selector.includes(".welcome-new"),
    style: { setProperty: (key, value) => styles.set(key, value),
      removeProperty: (key) => styles.delete(key) },
    classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name),
      toggle: (name, set) => set ? classes.add(name) : classes.delete(name) },
    querySelector: (selector) => ({ ".welcome-brand": host,
      ".home-hero-art": art })[selector] };
  return { node, host, art, children, decode, reject,
    live: () => classes.has("home-scene-live"),
    dotsEntering: () => classes.has("home-dots-arriving"),
    dotsHovering: () => dotClasses.has("home-dots-hover"),
    dotStyles, boundsReads: () => boundsReads };
}

function fixture({ current = hero(), hidden = false, reduced = false,
  saveData = false, loader = null } = {}) {
  const mutations = [], intersections = [], resizes = [], frames = new Map(), scenes = [];
  const media = new Map(); let next = 1, created = 0;
  function fakeCreate() {
    created++;
    const scene = { canvas: { ...events(), remove() {} }, samples: [], disposed: false,
      resize(width, dpr) { this.size = [width, dpr]; },
      draw(sample) { this.samples.push(sample); }, dispose() { this.disposed = true; } };
    scenes.push(scene); return scene;
  }
  const connection = { ...events(), saveData };
  const win = { ...events(), devicePixelRatio: 2, navigator: { connection },
    CSS: { supports: () => true },
    matchMedia(query) {
      if (!media.has(query)) media.set(query, { ...events(), matches: query.includes("hover")
        || query.includes("reduced") && reduced });
      return media.get(query);
    },
    requestAnimationFrame(fn) { const id = next++; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    MutationObserver: class {
      constructor(fn) { this.fn = fn; mutations.push(this); }
      observe() { this.connected = true; } disconnect() { this.connected = false; }
    },
    IntersectionObserver: class {
      constructor(fn) { this.fn = fn; intersections.push(this); }
      observe(target) { this.target = target; this.connected = true; }
      disconnect() { this.connected = false; }
    },
    ResizeObserver: class {
      constructor(fn) { this.fn = fn; resizes.push(this); }
      observe() { this.connected = true; } disconnect() { this.connected = false; }
    },
  };
  const doc = { ...events(), body: {}, defaultView: win, hidden,
    querySelector: () => current?.node || null };
  const controller = startHomepageMotion(doc, loader || (async () => fakeCreate));
  return { doc, win, controller, frames, scenes, media, connection,
    created: () => created, fakeCreate,
    visible(value = true) {
      intersections.filter((o) => o.connected).forEach((o) =>
        o.fn([{ target: o.target, isIntersecting: value, intersectionRatio: value ? 1 : 0 }]));
    },
    draw(nextHero) {
      current = nextHero; mutations.filter((o) => o.connected).forEach((o) => o.fn([]));
    },
    frame(time) {
      const pending = [...frames.values()]; frames.clear(); pending.forEach((fn) => fn(time));
    },
    resize() { resizes.filter((o) => o.connected).forEach((o) => o.fn([])); },
    preference(name, value) {
      const item = [...media].find(([key]) => key.includes(name))[1];
      item.matches = value; item.emit("change");
    },
    clean(...heroes) {
      assert.equal(frames.size, 0);
      assert.ok([...mutations, ...intersections, ...resizes].every((o) => !o.connected));
      assert.ok(scenes.every((s) => s.disposed));
      const mediaListeners = [...media.values()].reduce((n, m) => n + m.count(), 0);
      assert.equal(doc.count() + win.count() + connection.count() + mediaListeners, 0);
      for (const item of heroes)
        assert.equal(item.node.count() + item.host.count() + item.art.count(), 0);
    } };
}
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const ready = async (f, item) => { item.decode(); f.visible(); await flush(); };

test("decoded, visible artwork initializes one renderer", async () => {
  const item = hero(), f = fixture({ current: item });
  f.visible(); await flush(); assert.equal(f.created(), 0); assert.equal(item.live(), false);
  item.decode(); await flush();
  assert.equal(f.created(), 1); assert.ok(item.live()); assert.equal(f.frames.size, 1);
  assert.deepEqual(f.scenes[0].size, [640, 2]);
  assert.equal(startHomepageMotion(f.doc), f.controller);
  f.controller.destroy(); f.clean(item);
});

test("welcome dots settle once and cancel offscreen without replaying on redraw", async () => {
  const item = hero({ welcomeDots: true }), f = fixture({ current: item });
  f.visible();
  assert.equal(item.dotsEntering(), false, "waits for visible, decoded artwork");
  await ready(f, item);
  assert.ok(item.dotsEntering());
  assert.equal(f.created(), 1, "dots use the existing portrait renderer lifecycle");
  f.visible(false);
  assert.equal(item.dotsEntering(), false);
  f.visible();
  assert.equal(item.dotsEntering(), false, "returning onscreen does not replay the entrance");
  const next = hero({ welcomeDots: true });
  f.draw(next);
  await ready(f, next);
  assert.equal(next.dotsEntering(), false, "a replacement welcome does not replay the entrance");
  f.controller.destroy(); f.clean(item, next);
});

test("welcome dots stay still after an initially restricted appearance", async () => {
  const item = hero({ welcomeDots: true }), f = fixture({ current: item, reduced: true });
  await ready(f, item);
  assert.equal(item.dotsEntering(), false);
  f.preference("reduced", false);
  await flush();
  assert.equal(item.dotsEntering(), false, "changing preference does not replay arrival");
  f.controller.destroy(); f.clean(item);
});

test("welcome dots batch local mouse moves independently of the ambient scene", async () => {
  const item = hero({ welcomeDots: true }), f = fixture({ current: item });
  await ready(f, item);
  const boundsReads = item.boundsReads();
  const originalFrames = f.frames.size;
  item.node.emit("pointermove", { pointerType: "mouse", clientX: 160, clientY: 64 });
  item.node.emit("pointermove", { pointerType: "mouse", clientX: 320, clientY: 192 });
  assert.equal(f.frames.size, originalFrames + 1);
  assert.equal(item.dotsHovering(), false);
  f.frame(16);
  assert.equal(item.boundsReads(), boundsReads + 1);
  assert.ok(item.dotsHovering());
  assert.deepEqual([...item.dotStyles.values()], ["50.00%", "30.00%"]);
  assert.equal(f.frames.size, originalFrames, "only the ambient frame stays scheduled");
  assert.equal(f.scenes[0].samples.at(-1).x, 0, "queued moves wait for the next scene frame");
  item.node.emit("pointermove", { pointerType: "mouse", clientX: 500, clientY: 200,
    target: { closest: () => item.node } });
  assert.equal(item.dotsHovering(), false, "moving onto the introduction clears the layer");
  assert.equal(item.dotStyles.size, 0);
  f.controller.destroy(); f.clean(item);
});

test("welcome dot hover resets without replaying after exit or a capability change", async () => {
  const item = hero({ welcomeDots: true }), f = fixture({ current: item });
  await ready(f, item);
  const move = (extra) => item.node.emit("pointermove",
    { pointerType: "mouse", clientX: 320, clientY: 192, ...extra });
  const checkReset = (reset) => {
    move();
    f.frame(32);
    assert.ok(item.dotsHovering());
    move();
    reset();
    f.frame(48);
    assert.equal(item.dotsHovering(), false);
    assert.equal(item.dotStyles.size, 0);
  };
  for (const name of ["pointerleave", "pointercancel", "pointerdown"]) {
    checkReset(() => item.node.emit(name));
  }
  checkReset(() => move({ pointerType: "touch" }));
  checkReset(() => move({ buttons: 1 }));
  checkReset(() => move({ clientX: 740 }));
  checkReset(() => f.doc.emit("scroll"));
  checkReset(() => f.win.emit("blur"));
  checkReset(() => f.resize());
  checkReset(() => f.visible(false));
  f.visible();
  checkReset(() => { f.doc.hidden = true; f.doc.emit("visibilitychange"); });
  f.doc.hidden = false; f.doc.emit("visibilitychange");
  for (const name of ["fine", "reduced", "forced", "slow"]) {
    checkReset(() => f.preference(name, name !== "fine"));
    move();
    f.frame(64);
    assert.equal(item.dotsHovering(), false, name);
    f.preference(name, name === "fine");
    assert.equal(item.dotsHovering(), false);
  }
  checkReset(() => { f.connection.saveData = true; f.connection.emit("change"); });
  move();
  f.frame(80);
  assert.equal(item.dotsHovering(), false, "Save-Data keeps the static dots");
  f.connection.saveData = false; f.connection.emit("change");
  checkReset(() => f.win.emit("pagehide"));
  f.win.emit("pageshow");
  await ready(f, item);
  const next = hero({ welcomeDots: true });
  checkReset(() => f.draw(next));
  assert.equal(item.node.count(), 0, "removed heroes release their listeners");
  assert.equal(next.dotsHovering(), false);
  f.controller.destroy(); f.clean(item, next);
});

test("hidden and offscreen loading does no GPU work, then resumes only when visible", async () => {
  const item = hero(), f = fixture({ current: item, hidden: true });
  item.decode(); f.visible(); await flush(); assert.equal(f.created(), 0);
  f.doc.hidden = false; f.doc.emit("visibilitychange"); await flush(); assert.equal(f.created(), 1);
  f.frame(10); f.frame(60); const elapsed = f.controller.elapsed;
  f.doc.hidden = true; f.doc.emit("visibilitychange");
  const painted = f.scenes[0].samples.length;
  f.resize(); assert.equal(f.scenes[0].samples.length, painted, "hidden resize does not paint");
  f.doc.hidden = false; f.doc.emit("visibilitychange");
  f.visible(false); assert.equal(f.frames.size, 0); f.frame(5000);
  assert.equal(f.controller.elapsed, elapsed);
  f.visible(); f.frame(6000); assert.equal(f.controller.elapsed, elapsed);
  f.controller.destroy(); f.clean(item);
});

test("the metal turns once, comes to rest and stops scheduling frames", async () => {
  const item = hero(), f = fixture({ current: item }); await ready(f, item);
  for (let t = 16; t < 3600; t += 40) f.frame(t);
  assert.ok(f.controller.elapsed > 1500); assert.equal(f.frames.size, 1);
  const samples = f.scenes[0].samples;
  assert.ok(samples.some((s) => s.seconds < 1.5)); assert.ok(samples.at(-1).seconds > 1.5);
  assert.ok(samples.some(s => s.x > .09));
  for (let t = 3600; t < 4600; t += 20) f.frame(t);
  assert.equal(f.frames.size, 0);
  assert.equal(samples.at(-1).x, 0);
  assert.equal(samples.at(-1).y, 0);
  f.controller.destroy(); f.clean(item);
});

test("pointer and touch steer inside the art and settle on exit", async () => {
  const item = hero(), f = fixture({ current: item }); await ready(f, item);
  for (let t = 1; t < 4600; t += 40) f.frame(t);
  const samples = f.scenes[0].samples;
  item.node.emit("pointermove", { pointerType: "mouse", clientX: 900, clientY: -100 });
  f.frame(4650);
  assert.equal(f.frames.size, 0);
  item.node.emit("pointermove", { pointerType: "mouse", clientX: 600, clientY: 100 });
  for (let t = 4700; t < 6000; t += 17) f.frame(t);
  assert.ok(samples.at(-1).x > .19 && samples.at(-1).y < -.08);
  assert.equal(f.frames.size, 0);
  item.node.emit("pointerleave");
  for (let t = 6000; t < 7400; t += 17) f.frame(t);
  assert.equal(samples.at(-1).x, 0);
  assert.equal(f.frames.size, 0);
  item.node.emit("pointerdown", { pointerType: "touch", buttons: 1, clientX: 20, clientY: 480 });
  for (let t = 7400; t < 7800; t += 17) f.frame(t);
  assert.ok(samples.at(-1).x < -.18 && samples.at(-1).y > .05);
  item.node.emit("pointercancel");
  for (let t = 7800; t < 9200; t += 17) f.frame(t);
  assert.equal(samples.at(-1).x, 0);
  assert.equal(f.frames.size, 0);
  f.controller.destroy(); f.clean(item);
});

test("redraw reuses the renderer and continues without replaying the entrance", async () => {
  const item = hero(), f = fixture({ current: item }); await ready(f, item);
  for (let t = 10; t < 2000; t += 40) f.frame(t);
  const elapsed = f.controller.elapsed;
  const second = hero(); f.draw(second); await ready(f, second);
  assert.equal(f.created(), 1, "redraw reuses the same texture and context");
  assert.equal(f.scenes[0].disposed, false);
  assert.equal(f.frames.size, 1); assert.equal(f.controller.elapsed, elapsed);
  f.frame(9000); assert.equal(f.controller.elapsed, elapsed);
  f.frame(9040); assert.ok(f.controller.elapsed > elapsed);
  f.controller.destroy(); f.clean(item, second);
});

test("motion, color and data preferences retain the original still", async () => {
  for (const preference of ["reduced", "slow", "forced", "saveData"]) {
    const item = hero(), f = fixture({ current: item, saveData: preference === "saveData" });
    if (preference !== "saveData") f.preference(preference, true);
    await ready(f, item);
    assert.equal(f.created(), 0); assert.equal(f.frames.size, 0); assert.equal(item.live(), false);
    f.controller.destroy(); f.clean(item);
  }
});

test("preference changes dispose the renderer without replaying intro", async () => {
  const item = hero(), f = fixture({ current: item }); await ready(f, item); f.frame(10);
  f.preference("reduced", true);
  assert.equal(f.scenes[0].disposed, true); assert.equal(item.live(), false);
  assert.equal(f.frames.size, 0);
  f.preference("reduced", false); await flush();
  assert.equal(f.created(), 2); assert.ok(f.controller.elapsed >= 1500);
  f.controller.destroy(); f.clean(item);
});

test("late preparation cannot mount into a replaced or departed homepage", async () => {
  let resolve;
  const pending = new Promise((done) => { resolve = done; });
  const first = hero(), f = fixture({ current: first, loader: () => pending });
  await ready(f, first); const second = hero(); f.draw(second); await ready(f, second);
  resolve(f.fakeCreate); await flush(); assert.equal(f.created(), 1);
  assert.equal(first.live(), false); assert.ok(second.live());
  f.draw(null); assert.equal(f.frames.size, 0); assert.ok(f.scenes[0].disposed);
  f.controller.destroy(); f.clean(first, second);
});

test("WebGL context loss and renderer errors restore the still without retrying", async () => {
  const item = hero(), f = fixture({ current: item }); await ready(f, item);
  f.scenes[0].canvas.emit("webglcontextlost");
  assert.equal(item.live(), false);
  assert.equal(f.frames.size, 0);
  f.visible(false); f.visible(true); await flush(); assert.equal(f.created(), 1);
  f.controller.destroy(); f.clean(item);
  const other = hero(), broken = fixture({ current: other,
    loader: async () => () => { throw new Error("Unavailable GPU"); } });
  await ready(broken, other); assert.equal(other.live(), false);
  assert.equal(broken.frames.size, 0);
  broken.controller.destroy(); broken.clean(other);
});

test("pagehide releases resources; restored pages skip a second entrance", async () => {
  const item = hero(), f = fixture({ current: item }); await ready(f, item);
  f.win.emit("pagehide", { persisted: true }); assert.ok(f.scenes[0].disposed);
  assert.equal(f.frames.size, 0); f.win.emit("pageshow", { persisted: true }); await ready(f, item);
  assert.equal(f.created(), 2); assert.ok(f.controller.elapsed >= 1500);
  f.controller.destroy(); f.clean(item);
});

test("normal image load, failed images and absent browser capabilities stay safe", async () => {
  const item = hero({ loaded: false }), f = fixture({ current: item });
  f.visible(); await flush(); assert.equal(f.created(), 0);
  item.art.emit("load"); item.decode(); await flush(); assert.equal(f.created(), 1);
  f.controller.destroy(); f.clean(item);
  const broken = hero({ broken: true }), other = fixture({ current: broken });
  await ready(other, broken); assert.equal(other.created(), 0); assert.equal(other.frames.size, 0);
  other.controller.destroy(); other.clean(broken);
  assert.equal(startHomepageMotion({ body: {}, defaultView: {} }), null);
});

test("the sculpture has a bounded turn and one finite reflection", () => {
  for (const time of [-10, 0, 1500, 15500, 1e14, NaN, Infinity]) {
    const s = sceneSample(time);
    assert.ok(Object.values(s).every(Number.isFinite));
    assert.ok(s.seconds >= 0 && s.x >= 0 && s.x < .1 && Math.abs(s.y) < .05);
  }
  assert.ok(sceneSample(0).sweep < 0 && sceneSample(4000).sweep > 1);
  assert.equal(sceneSample(1800).sweep, .5);
  for (let t = 3600; t < 120000; t += 100) {
    assert.equal(sceneSample(t).x, 0);
    assert.equal(sceneSample(t).y, 0);
  }
});

test("frame guard releases resources even before the media change event arrives", async () => {
  const item = hero(), f = fixture({ current: item }); await ready(f, item);
  f.frame(10);
  [...f.media].find(([key]) => key.includes("reduced"))[1].matches = true;
  f.frame(30);
  assert.equal(f.frames.size, 0); assert.ok(f.scenes[0].disposed); assert.equal(item.live(), false);
  f.controller.destroy(); f.clean(item);
});
