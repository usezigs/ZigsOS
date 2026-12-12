// The still remains mounted. Lighting runs only on a fine pointer inside the artwork.
const vertex = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = p;
  gl_Position = vec4(2. * p - 1., 0., 1.);
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D relief;
uniform vec3 light;
in vec2 uv;
out vec4 color;
void main() {
  vec3 map = texture(relief, uv).rgb;
  vec2 xy = 2. * map.rg - 1.;
  vec3 n = normalize(vec3(xy, sqrt(max(.01, 1. - dot(xy, xy)))));
  vec3 h = normalize(vec3(light.xy * .78, 1.));
  float spec = pow(max(dot(n, h), 0.), 18.);
  float panel = 1. - smoothstep(.02, .38, abs(dot(uv - .5, vec2(.93, -.34)) - light.x * .46));
  float metal = smoothstep(.14, .9, map.b);
  float mask = smoothstep(.055, .185, map.b);
  float strength = mask * (spec * .27 + panel * .22) * (.27 + .73 * metal) * light.z;
  color = vec4(vec3(.99, .976, .945) * strength, strength);
}`;

function makeLayer(host, image, failed) {
  const surface = document.createElement("canvas");
  surface.setAttribute("aria-hidden", "true");
  const size = Math.ceil(host.clientWidth * Math.min(devicePixelRatio, 2));
  surface.width = surface.height = Math.min(640, size);
  const gl = surface.getContext("webgl2", { alpha: true, antialias: false, depth: false,
    stencil: false, preserveDrawingBuffer: false, powerPreference: "low-power" });
  if (!gl) return null;
  const program = gl.createProgram();
  const texture = gl.createTexture();
  function dispose() {
    surface.removeEventListener("webglcontextlost", failed);
    surface.remove();
    gl.deleteTexture(texture);
    gl.deleteProgram(program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error("Relief unavailable");
    gl.useProgram(program);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
    if (gl.getError() !== gl.NO_ERROR) throw Error("Map unavailable");
    const location = gl.getUniformLocation(program, "light");
    surface.addEventListener("webglcontextlost", failed);
    host.append(surface);
    return { dispose, paint(x, y, a) {
      gl.uniform3f(location, x, y, a);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }};
  } catch {
    dispose();
    return null;
  }
}

export function relight(host, mapSource, initial) {
  const blocked = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active), " +
    "(prefers-reduced-transparency: reduce), (update: slow), (hover: none), (pointer: coarse)");
  let visible = false, disposed = false, disabled = false, hovered = false;
  let layer, pending, frame, last, desiredX, desiredY, x, y, strength = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = last = 0;
    strength = 0;
    hovered = false;
    layer?.dispose();
    layer = null;
  };
  const failed = () => { disabled = true; stop(); };
  const allowed = () => !disabled && !disposed && visible && host.isConnected &&
    !blocked.matches && !navigator.connection?.saveData && !document.hidden;
  function paint(time) {
    frame = 0;
    if (!allowed()) return stop();
    const factor = 1 - Math.exp(-Math.min((time - last) || 16, 40) / 42);
    last = time;
    x += (desiredX - x) * factor;
    y += (desiredY - y) * factor;
    strength += (Number(hovered) - strength) * factor;
    if (!hovered && strength < .012) return stop();
    layer.paint(x, y, strength);
    if (Math.max(Math.abs(x - desiredX), Math.abs(y - desiredY),
      Math.abs(Number(hovered) - strength)) > .005) frame = requestAnimationFrame(paint);
  }
  function schedule() {
    if (!frame && layer) frame = requestAnimationFrame(paint);
  }
  async function move(event) {
    if (!allowed() || event.pointerType !== "mouse") return;
    const rect = host.getBoundingClientRect();
    hovered = true;
    desiredX = (event.clientX - rect.x) * 2 / rect.width - 1;
    desiredY = 1 - (event.clientY - rect.y) * 2 / rect.height;
    if (layer) return schedule();
    if (!pending) await start();
  }
  async function start() {
    const image = new Image();
    image.src = mapSource;
    pending = image.decode();
    try {
      await pending;
      if (!hovered || !allowed()) return;
      layer = makeLayer(host, image, failed);
      if (!layer) return failed();
      x = desiredX;
      y = desiredY;
      schedule();
    } catch { failed(); } finally { pending = null; }
  }
  const exit = () => { initial = null; hovered = false; schedule(); };
  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (!visible) stop();
    else if (initial && host.matches(":hover")) move(initial);
    initial = null;
  });
  const resize = new ResizeObserver(() => {
    if (layer) stop();
  });
  io.observe(host);
  resize.observe(host);
  const c = new AbortController();
  const events = { signal: c.signal, passive: true };
  host.addEventListener("pointermove", move, events);
  host.addEventListener("pointerleave", exit, events);
  host.addEventListener("pointercancel", stop, events);
  blocked.addEventListener("change", stop, events);
  document.addEventListener("visibilitychange", stop, events);
  window.addEventListener("pagehide", stop, events);
  window.addEventListener("blur", stop, events);
  navigator.connection?.addEventListener?.("change", stop, events);
  return () => { disposed = true; stop(); c.abort(); io.disconnect(); resize.disconnect(); };
}
