import { createInterfaceMotionScope } from "./interface-motion.js";

const ENTER = .35, EXIT = .15;

/**
 * Runs an explicitly requested lesson on its visible illustration. Start with step 0
 * rendered and Play unavailable. Construction is silent and the first eligible
 * intersection enables Play. onChange renders the same step with or without motion.
 */
export function createLessonPlayback(element, {
  durations, onChange, onPlaybackChange, autoplay = false, loop = false,
}) {
  const win = element.ownerDocument.defaultView;
  const dwell = [...durations];
  const playable = dwell.length > 1 && dwell.every(duration => Number.isFinite(duration) && duration > 0);
  let index = 0, timer = null;
  let active = false, intersecting = false, playing = false, destroyed = false;
  let automatic = autoplay;
  let reportedPlaying = false, reportedAvailable = false;

  const scope = createInterfaceMotionScope(element, { onChange: sync });
  const observer = typeof win.IntersectionObserver === "function"
    ? new win.IntersectionObserver(entries => {
      if (!active || destroyed) return;
      for (const entry of entries) {
        if (entry.target === element)
          intersecting = entry.isIntersecting && entry.intersectionRatio >= (intersecting ? EXIT : ENTER);
      }
      sync();
    }, { threshold: [EXIT, ENTER] })
    : null;

  const allowsMotion = () => active && !destroyed && scope.allowed();

  function canAnimate() {
    return allowsMotion() && intersecting && element.isConnected
      && !element.closest("[hidden],[inert]");
  }

  function publish() {
    const available = playable && canAnimate();
    if (destroyed || (playing === reportedPlaying && available === reportedAvailable)) return;
    reportedPlaying = playing;
    reportedAvailable = available;
    onPlaybackChange(playing, available);
  }

  function cancelRun() {
    if (timer !== null) win.clearTimeout(timer);
    timer = null;
    playing = false;
  }

  function sync() {
    if (destroyed) return;
    if (!canAnimate() && (playing || reportedAvailable)) {
      cancelRun();
      onChange(index, false);
    } else if (automatic && playable && canAnimate() && !playing) {
      playing = true;
      showBeat(index);
    }
    publish();
  }

  function showBeat(next) {
    index = next;
    const pending = win.setTimeout(() => {
      if (timer !== pending) return;
      timer = null;
      if (!canAnimate()) {
        sync();
        return;
      }
      if (index + 1 < dwell.length) showBeat(index + 1);
      else if (loop) showBeat(0);
      else {
        cancelRun();
        publish();
      }
    }, dwell[index]);
    timer = pending;
    onChange(index, true);
  }

  function select(next) {
    if (destroyed || !Number.isInteger(next) || next < 0 || next >= dwell.length) return;
    cancelRun();
    index = next;
    if (automatic && playable && canAnimate()) {
      playing = true;
      showBeat(index);
    } else {
      onChange(index, canAnimate());
    }
    publish();
  }

  function play({ resume = false } = {}) {
    if (destroyed || !playable || !canAnimate()) {
      sync();
      return;
    }
    cancelRun();
    automatic = autoplay;
    playing = true;
    showBeat(resume ? index : 0);
    publish();
  }

  function pause() {
    automatic = false;
    if (!playing) return;
    cancelRun();
    onChange(index, false);
    publish();
  }

  function stopObserving() {
    intersecting = false;
    observer?.disconnect();
    observer?.takeRecords();
  }

  function setActive(value) {
    if (destroyed || active === value) return;
    active = value;
    if (active) observer?.observe(element);
    else stopObserving();
    sync();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelRun();
    stopObserving();
    scope.destroy();
  }

  // Recheck the viewport after a cached return, while retaining the reader's still.
  scope.on(win, "pagehide", event => {
    if (event.persisted) stopObserving();
    else destroy();
  });
  scope.on(win, "pageshow", () => {
    if (active) observer?.observe(element);
  });

  return { select, play, pause, setActive, destroy, allowsMotion };
}
