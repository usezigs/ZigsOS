// One quiet turn in the light. The sculpture returns precisely to its baked pose.
export const duration = 3600;

export function sceneSample(milliseconds, x = 0, y = 0) {
  const time = Math.max(0, Number.isFinite(milliseconds) ? milliseconds : 0);
  const t = Math.min(1, time / duration);
  const rise = t*t*(3-2*t);
  const turn = t === 1 ? 0 : Math.sin(Math.PI * rise);
  return {
    seconds: time / 1000,
    x: .098 * turn + .24 * x,
    y: -.042 * turn + .16 * y,
    sweep: -.42 + 1.84 * rise,
  };
}
