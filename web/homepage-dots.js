// Independent decorative layer: no wallet, signer, security or persistence imports.
// A dot screen (halftone) behind the welcome picture: round dots on a turned grid whose size
// follows a slow field, so the pattern appears to flow. One small WebGL program, written for
// Zigs. It draws at most 30 times a second, only while the welcome picture is on screen, and
// one still frame where motion is not wanted. Without WebGL the layer is not added.
// Under a mouse the dots near the pointer grow; the place follows the pointer with a soft delay.
const HERO = ".lobby-home .welcome-new [data-home-hero] .welcome-brand";
const STILL = ["(prefers-reduced-motion: reduce)", "(update: slow)"];
const OFF = "(forced-colors: active)";
const FRAME_MS = 1000 / 30, MAX_RATIO = 1.5, INK_MS = 500;

const VERTEX = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
const FRAGMENT = `precision mediump float;
uniform vec2 u_size, u_point; uniform float u_time, u_cell, u_near; uniform vec3 u_ink;
float field(vec2 p, float t) {
  float v = sin(p.x * 1.7 + t * .40) + sin(p.y * 2.3 - t * .31)
    + sin((p.x + p.y) * 1.3 + t * .23) + sin(length(p - vec2(.4, .5)) * 5.0 - t * .52);
  return .5 + .125 * v;
}
void main() {
  vec2 px = gl_FragCoord.xy, uv = px / u_size.y;
  vec2 turned = mat2(.7071, -.7071, .7071, .7071) * px / u_cell;
  vec2 cell = fract(turned) - .5;
  vec2 centre = mat2(.7071, .7071, -.7071, .7071) * (floor(turned) + .5) * u_cell / u_size.y;
  float close = u_near * (1. - smoothstep(0., 13., length(px - u_point) / u_cell));
  float radius = min(.5, .46 * smoothstep(.18, .9, field(centre, u_time)) + .2 * close);
  float dot = 1. - smoothstep(radius - .06, radius + .06, length(cell));
  // The pattern is strongest behind the picture and ends before the edges of the panel.
  vec2 from = px / u_size - vec2(.5, .56);
  float alpha = dot * (.26 + .14 * close) * (1. - smoothstep(.30, .74, length(from)));
  gl_FragColor = vec4(u_ink * alpha, alpha);
}`;

function program(gl) {
  const made = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error("Dot screen unavailable");
    gl.attachShader(made, shader); gl.deleteShader(shader);
  }
  gl.linkProgram(made);
  if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error("Dot screen unavailable");
  return made;
}

export function installHomepageDots(doc = document) {
  const win = doc.defaultView;
  if (!win?.MutationObserver || !win.IntersectionObserver || !win.ResizeObserver) return null;
  const still = STILL.map((query) => win.matchMedia(query)), off = win.matchMedia(OFF);
  const lost = (event) => { event.preventDefault(); failed = true; gl = null; queue(); };
  function blank() {
    const made = doc.createElement("canvas");
    made.className = "home-dot-screen"; made.setAttribute("aria-hidden", "true");
    made.frames = 0;
    made.addEventListener("webglcontextlost", lost);
    return made;
  }
  let canvas = blank();
  let gl = null, uniforms = null, failed = false, hero = null, seen = false;
  let frame = 0, last = 0, time = 0, ink = [1, 1, 1], inkAt = -Infinity, pending = 0;
  // Pointer place in canvas CSS pixels: `aim` is where the mouse is, `point` is what is drawn.
  const aim = { x: 0, y: 0, near: 0 }, point = { x: 0, y: 0, near: 0 };
  const follow = (event) => {
    if (event.pointerType !== "mouse") return;
    const box = canvas.getBoundingClientRect();
    Object.assign(aim, { x: event.clientX - box.left, y: event.clientY - box.top, near: 1 });
    if (!point.near) Object.assign(point, { x: aim.x, y: aim.y });
  };
  const leave = () => { aim.near = 0; };
  const ease = (step) => {
    const part = 1 - Math.exp(-step * 7);
    for (const key of ["x", "y", "near"]) point[key] += (aim[key] - point[key]) * part;
    if (!aim.near && point.near < .004) point.near = 0;
  };

  function start() {
    if (gl || failed) return !failed;
    try {
      gl = canvas.getContext("webgl", { alpha: true, antialias: false, depth: false, stencil: false,
        premultipliedAlpha: true, powerPreference: "low-power", failIfMajorPerformanceCaveat: true });
      if (!gl) throw new Error("Dot screen unavailable");
      const made = program(gl);
      gl.useProgram(made);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const at = gl.getAttribLocation(made, "a");
      gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
      uniforms = Object.fromEntries(["size", "time", "cell", "ink", "point", "near"]
        .map((name) => [name, gl.getUniformLocation(made, "u_" + name)]));
      return true;
    } catch { failed = true; gl = null; canvas.remove(); return false; }
  }

  function readInk(now) {
    if (now - inkAt < INK_MS) return;
    inkAt = now;
    const parts = win.getComputedStyle(canvas).color.match(/[\d.]+/g);
    if (parts?.length >= 3) ink = parts.slice(0, 3).map((part) => Number(part) / 255);
  }

  function fit() {
    const ratio = Math.min(MAX_RATIO, win.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    return ratio;
  }

  function paint(now) {
    if (!gl || gl.isContextLost() || !canvas.clientWidth) return;
    const ratio = fit();
    readInk(now);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uniforms.size, canvas.width, canvas.height);
    gl.uniform1f(uniforms.time, time); gl.uniform1f(uniforms.cell, 9 * ratio);
    gl.uniform3f(uniforms.ink, ink[0], ink[1], ink[2]);
    gl.uniform2f(uniforms.point, point.x * ratio, canvas.height - point.y * ratio);
    gl.uniform1f(uniforms.near, point.near);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    canvas.frames++;
  }

  const moving = () => seen && !doc.hidden && !off.matches && !win.navigator?.connection?.saveData
    && !still.some((query) => query.matches);

  function tick(now) {
    frame = 0;
    if (!moving()) return;
    frame = win.requestAnimationFrame(tick);
    if (now - last < FRAME_MS - 2) return;
    const step = Math.min(.1, (now - (last || now)) / 1000);
    time += step; last = now; ease(step);
    paint(now);
  }

  function refresh() {
    win.cancelAnimationFrame(frame); frame = 0;
    if (!hero || off.matches || !start()) return;
    if (moving()) { last = 0; frame = win.requestAnimationFrame(tick); }
    else if (seen && !doc.hidden) {
      inkAt = -Infinity; point.near = 0; paint(win.performance.now());
    }
  }

  const visible = new win.IntersectionObserver((entries) => {
    seen = entries.at(-1).isIntersecting; refresh();
  });
  const sized = new win.ResizeObserver(() => { if (!frame) refresh(); });

  // A canvas keeps its graphics context for as long as it lives, so a welcome page that has gone
  // gives the context back, and the next welcome page starts on a new canvas.
  function release() {
    win.cancelAnimationFrame(frame); frame = 0;
    canvas.removeEventListener("webglcontextlost", lost);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    gl = null; uniforms = null;
    canvas.remove();
  }

  let panel = null;
  const unlisten = () => {
    panel?.removeEventListener("pointermove", follow);
    panel?.removeEventListener("pointerleave", leave);
    panel = null;
  };

  function discover() {
    pending = 0;
    const found = failed ? null : doc.querySelector(HERO);
    if (found === hero && (!hero || canvas.parentNode === hero)) return;
    visible.disconnect(); sized.disconnect();
    unlisten();
    hero = found; seen = false; aim.near = point.near = 0;
    if (!hero) { release(); canvas = blank(); return; }
    hero.prepend(canvas);
    // The picture takes no pointer input, so the panel around it reports the pointer.
    panel = hero.closest("[data-home-hero]");
    panel.addEventListener("pointermove", follow, { passive: true });
    panel.addEventListener("pointerleave", leave, { passive: true });
    visible.observe(canvas); sized.observe(canvas);
  }
  const queue = () => { pending ||= win.requestAnimationFrame(discover); };
  const mutations = new win.MutationObserver(queue);
  for (const query of [...still, off]) query.addEventListener("change", refresh);
  doc.addEventListener("visibilitychange", refresh);
  mutations.observe(doc.body, { childList: true, subtree: true });
  discover();

  return { get canvas() { return canvas; }, destroy() {
    mutations.disconnect(); visible.disconnect(); sized.disconnect();
    win.cancelAnimationFrame(pending);
    for (const query of [...still, off]) query.removeEventListener("change", refresh);
    doc.removeEventListener("visibilitychange", refresh);
    unlisten();
    release();
  } };
}

if (typeof document !== "undefined") {
  if (document.body) installHomepageDots(document);
  else document.addEventListener("DOMContentLoaded", () => installHomepageDots(document), { once: true });
}
