// Draw-on-demand scheduler. A frame is requested only while something is still changing:
// the one settle sequence, a damped pointer tilt, or a short data transition. Otherwise no
// animation frame is pending and the canvas holds its last still.
const RAD = Math.PI / 180;
export const SETTLE_MS = 900;
const TILT = 4 * RAD, STIFFNESS = 13, REST = 1e-4;
const YAW_FROM = -14 * RAD, YAW_TO = -6 * RAD;

/** CSS cubic-bezier(x1, y1, x2, y2) evaluated at x by bisection. */
export function cubicBezier([x1, y1, x2, y2]) {
  const axis = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return x => {
    if (x <= 0 || x >= 1) return Math.min(1, Math.max(0, x));
    let low = 0, high = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2;
      if (axis(x1, x2, mid) < x) low = mid; else high = mid;
    }
    return axis(y1, y2, (low + high) / 2);
  };
}

// Critically damped follow, integrated exactly so it cannot overshoot at any frame time.
function follow(axis, seconds) {
  const offset = axis.value - axis.target;
  const drive = axis.speed + STIFFNESS * offset, decay = Math.exp(-STIFFNESS * seconds);
  axis.value = axis.target + (offset + drive * seconds) * decay;
  axis.speed = (axis.speed - STIFFNESS * drive * seconds) * decay;
  if (Math.abs(axis.value - axis.target) > REST || Math.abs(axis.speed) > REST) return true;
  axis.value = axis.target;
  axis.speed = 0;
  return false;
}

export function createLoop({ win, draw, ease = [.2, .8, .2, 1], still = null }) {
  const curve = cubicBezier(ease), frozen = still !== null;
  const yaw = { value: 0, target: 0, speed: 0 }, pitch = { value: 0, target: 0, speed: 0 };
  let elapsed = frozen ? still : 0, shift = null, frame = 0, last = 0, paused = false;
  let dirty = false, stopped = false;

  function advance(delta) {
    let active = false;
    if (!frozen && elapsed < SETTLE_MS) {
      elapsed = Math.min(SETTLE_MS, elapsed + delta);
      active = elapsed < SETTLE_MS;
    }
    if (follow(yaw, delta / 1000)) active = true;
    if (follow(pitch, delta / 1000)) active = true;
    if (shift) {
      shift.time = frozen ? shift.duration : Math.min(shift.duration, shift.time + delta);
      shift.apply(curve(shift.time / shift.duration));
      if (shift.time >= shift.duration) shift = null; else active = true;
    }
    return active;
  }
  function tick(now) {
    frame = 0;
    if (paused || stopped) return;
    const active = advance(last ? Math.min(50, now - last) : 0);
    last = now;
    dirty = false;
    const settled = curve(Math.min(1, elapsed / SETTLE_MS));
    draw({ yaw: YAW_FROM + (YAW_TO - YAW_FROM) * settled + yaw.value, pitch: pitch.value,
      light: settled });
    if (active || dirty) request(); else last = 0;
  }
  function request() {
    if (!frame && !paused && !stopped) frame = win.requestAnimationFrame(tick);
  }
  return {
    /** Redraw once with the current values (resize, theme, first frame). */
    invalidate() { dirty = true; request(); },
    /** Pointer position in the host, each axis in -1..1. Ignored for frozen samples. */
    tilt(x, y) {
      if (frozen) return;
      yaw.target = Math.max(-1, Math.min(1, x)) * TILT;
      pitch.target = Math.max(-1, Math.min(1, y)) * TILT;
      request();
    },
    /** One eased transition; `apply` receives progress 0..1. Replaces a running one. */
    transition(duration, apply) {
      shift = { duration, apply, time: 0 };
      request();
    },
    cancelTransition() { shift = null; },
    pause() {
      paused = true;
      if (frame) win.cancelAnimationFrame(frame);
      frame = 0;
      last = 0;
    },
    /** Continues where it stopped; a finished settle is not replayed. */
    resume() {
      if (!paused) return;
      paused = false;
      request();
    },
    stop() {
      stopped = true;
      if (frame) win.cancelAnimationFrame(frame);
      frame = 0;
      shift = null;
    },
  };
}
