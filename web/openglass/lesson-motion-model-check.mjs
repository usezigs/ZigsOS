import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import { createLessonPlayback } from "../how-zigs-works-lesson-motion.js";

function fixture(durations, { hasObserver = true, reduced = false } = {}) {
  const view = new EventTarget();
  const document = Object.assign(new EventTarget(), { defaultView: view, hidden: false });
  const connection = Object.assign(new EventTarget(), { saveData: false });
  const preferences = new Map(), timers = new Map(), changes = [], availability = [];
  const figure = { ownerDocument: document, isConnected: true, hidden: false,
    closest() { return this.hidden ? this : null; } };
  const emit = (target, type, fields) => target.dispatchEvent(Object.assign(new Event(type), fields));
  let now = 0, nextTimer = 0, observer;
  Object.assign(view, {
    navigator: { connection },
    matchMedia(query) {
      if (!preferences.has(query)) {
        preferences.set(query, Object.assign(new EventTarget(), {
          matches: reduced && query === "(prefers-reduced-motion: reduce)",
        }));
      }
      return preferences.get(query);
    },
    setTimeout(callback, delay) {
      assert.equal(timers.size, 0, "the lesson owns at most one pending timer");
      timers.set(++nextTimer, { callback, due: now + delay });
      return nextTimer;
    },
    clearTimeout(id) { timers.delete(id); },
    IntersectionObserver: hasObserver ? class {
      constructor(callback) { this.callback = callback; observer = this; }
      observe(target) { this.target = target; }
      disconnect() { this.target = null; }
      takeRecords() { return []; }
    } : undefined,
  });
  const controller = createLessonPlayback(figure, {
    durations,
    onChange(index, animate) { changes.push([index, animate, now]); },
    onPlaybackChange(playing, available) { availability.push([playing, available, now]); },
  });
  return {
    controller, figure, changes, availability, timers,
    visible(ratio = 1) {
      if (observer?.target) observer.callback([{ target: observer.target,
        isIntersecting: ratio > 0, intersectionRatio: ratio }]);
    },
    isObserved: () => observer?.target === figure,
    listenerCount: () => [
      [view, "pagehide"], [view, "pageshow"], [document, "visibilitychange"], [connection, "change"],
      ...[...preferences.values()].map(preference => [preference, "change"]),
    ].reduce((count, [target, name]) => count + getEventListeners(target, name).length, 0),
    tick(ms) {
      const until = now + ms;
      for (const [id, timer] of timers) {
        if (timer.due > until) break;
        now = timer.due;
        timers.delete(id);
        timer.callback();
      }
      now = until;
    },
    visibility(hidden) { document.hidden = hidden; emit(document, "visibilitychange"); },
    preference(query, matches) {
      const preference = preferences.get(query);
      preference.matches = matches;
      emit(preference, "change");
    },
    saveData(value) { connection.saveData = value; emit(connection, "change"); },
    pagehide(persisted) { emit(view, "pagehide", { persisted }); },
    pageshow() { emit(view, "pageshow", { persisted: true }); },
  };
}

for (const example of [
  { name: "privacy", durations: [4200, 4200], starts: [0, 4200], end: 8400 },
  { name: "recovery", durations: [3100, 3200, 3700], starts: [0, 3100, 6300], end: 10000 },
]) {
  test(example.name + " plays once, holding every still for its full dwell", () => {
    const scene = fixture(example.durations);
    const { controller, changes, availability, timers } = scene;
    assert.deepEqual(changes, []);
    assert.deepEqual(availability, []);
    controller.setActive(true);
    controller.play();
    assert.deepEqual(changes, []);
    scene.visible(.25);
    assert.deepEqual(availability, []);
    scene.visible(.4);
    scene.visible(.25);
    assert.deepEqual(availability, [[false, true, 0]]);
    controller.play();
    scene.tick(example.end - 1);
    assert.deepEqual(changes, example.starts.map((time, index) => [index, true, time]));
    assert.deepEqual(availability, [[false, true, 0], [true, true, 0]]);
    assert.equal(timers.size, 1);
    scene.tick(1);
    assert.deepEqual(availability.at(-1), [false, true, example.end]);
    assert.equal(timers.size, 0);
    scene.tick(20000);
    assert.equal(changes.length, example.starts.length);
    controller.destroy();
  });
}

test("pause, selection, and replay invalidate even an already queued old callback", () => {
  const scene = fixture([3100, 3200, 3700]);
  const { controller, changes, availability, timers } = scene;
  controller.setActive(true);
  scene.visible();
  controller.play();
  scene.tick(3100);
  const stale = [...timers.values()][0].callback;
  controller.pause();
  assert.deepEqual(changes.at(-1), [1, false, 3100]);
  assert.deepEqual(availability.at(-1), [false, true, 3100]);
  assert.equal(timers.size, 0);
  controller.select(2);
  assert.deepEqual(changes.at(-1), [2, true, 3100]);
  controller.play();
  stale();
  assert.deepEqual(changes.at(-1), [0, true, 3100]);
  assert.deepEqual(availability.at(-1), [true, true, 3100]);
  assert.equal(timers.size, 1);
  controller.select(1);
  assert.deepEqual(changes.at(-1), [1, true, 3100]);
  assert.equal(timers.size, 0);
  controller.destroy();
});

test("backgrounding, scrolling away, and closing settle the still without resuming", () => {
  const scene = fixture([4200, 4200]);
  const { controller, changes, availability, timers } = scene;
  controller.setActive(true);
  scene.visible();
  for (const interrupt of [
    () => { scene.visibility(true); return () => scene.visibility(false); },
    () => { scene.visible(0); return () => scene.visible(); },
    () => {
      controller.setActive(false);
      assert.equal(scene.isObserved(), false);
      return () => { controller.setActive(true); scene.visible(); };
    },
  ]) {
    controller.play();
    scene.tick(4200);
    const resumeVisibility = interrupt();
    assert.deepEqual(changes.at(-1).slice(0, 2), [1, false]);
    assert.deepEqual(availability.at(-1).slice(0, 2), [false, false]);
    assert.equal(timers.size, 0);
    const count = changes.length;
    resumeVisibility();
    scene.tick(10000);
    assert.equal(changes.length, count);
    assert.deepEqual(availability.at(-1).slice(0, 2), [false, true]);
  }
  controller.destroy();
});

test("preferences disable playback immediately while manual steps remain available", () => {
  const scene = fixture([4200, 4200]);
  const { controller, changes, availability, timers } = scene;
  controller.setActive(true);
  scene.visible();
  for (const set of [
    enabled => scene.preference("(prefers-reduced-motion: reduce)", enabled),
    enabled => scene.preference("(forced-colors: active)", enabled),
    enabled => scene.preference("(update: slow)", enabled),
    scene.saveData,
  ]) {
    controller.play();
    set(true);
    assert.deepEqual(changes.at(-1).slice(0, 2), [0, false]);
    assert.deepEqual(availability.at(-1).slice(0, 2), [false, false]);
    controller.select(1);
    assert.deepEqual(changes.at(-1).slice(0, 2), [1, false]);
    controller.play();
    assert.equal(timers.size, 0);
    set(false);
    assert.deepEqual(availability.at(-1).slice(0, 2), [false, true]);
    assert.equal(timers.size, 0);
  }
  controller.destroy();
});

test("initial reduced motion and missing intersection support preserve still selection", () => {
  for (const options of [{ reduced: true }, { hasObserver: false }]) {
    const scene = fixture([4200, 4200], options);
    const { controller, changes, availability, timers } = scene;
    controller.setActive(true);
    scene.visible();
    controller.play();
    controller.select(1);
    assert.deepEqual(changes, [[1, false, 0]]);
    assert.deepEqual(availability, []);
    assert.equal(timers.size, 0);
    controller.destroy();
  }
});

test("a pending cue settles safely when the artwork detaches before its observer callback", () => {
  const scene = fixture([4200, 4200]);
  const { controller, figure, changes, availability, timers } = scene;
  controller.setActive(true);
  scene.visible();
  controller.play();
  figure.isConnected = false;
  scene.tick(4200);
  assert.deepEqual(changes, [[0, true, 0], [0, false, 4200]]);
  assert.deepEqual(availability.at(-1), [false, false, 4200]);
  assert.equal(timers.size, 0);
  controller.destroy();
  assert.equal(scene.listenerCount(), 0);
});

test("cached departures recheck visibility and a later permanent departure cleans up", () => {
  const scene = fixture([4200, 4200]);
  const { controller, changes, availability, timers } = scene;
  controller.setActive(true);
  scene.visible();
  for (let visit = 0; visit < 2; visit++) {
    controller.play();
    scene.pagehide(true);
    assert.equal(scene.isObserved(), false);
    assert.equal(timers.size, 0);
    scene.pageshow();
    assert.equal(scene.isObserved(), true);
    assert.deepEqual(availability.at(-1).slice(0, 2), [false, false]);
    controller.play();
    assert.equal(timers.size, 0);
    scene.visible();
    assert.deepEqual(availability.at(-1).slice(0, 2), [false, true]);
    scene.tick(10000);
    assert.equal(timers.size, 0);
  }
  controller.play();
  const stale = [...timers.values()][0].callback;
  scene.pagehide(false);
  const recorded = changes.length;
  assert.equal(scene.isObserved(), false);
  assert.equal(timers.size, 0);
  assert.equal(scene.listenerCount(), 0);
  stale();
  scene.pageshow();
  controller.setActive(true);
  controller.select(1);
  controller.play();
  controller.destroy();
  assert.equal(scene.isObserved(), false);
  assert.equal(changes.length, recorded);
  assert.equal(timers.size, 0);
});
