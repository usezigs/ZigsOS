import { el } from "./app-dom.js";
import {
  buildLedgerFlexMesh, createFlexBackCanvas, createFlexScreenCanvas,
} from "./hardware-flex-mesh.js";

const VS = `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec2 aUv;
attribute float aMat;
uniform mat4 uMvp;
uniform mat3 uNormMat;
varying vec3 vNorm;
varying vec2 vUv;
varying float vMat;
void main() {
  vNorm = normalize(uNormMat * aNorm);
  vUv = aUv;
  vMat = aMat;
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;

const FS = `
precision mediump float;
uniform sampler2D uScreen;
uniform sampler2D uBack;
varying vec3 vNorm;
varying vec2 vUv;
varying float vMat;
void main() {
  vec3 N = normalize(vNorm);
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 L1 = normalize(vec3(0.55, 0.72, 0.92));
  vec3 L2 = normalize(vec3(-0.82, -0.25, 0.52));
  float d1 = max(dot(N, L1), 0.0);
  float d2 = max(dot(N, L2), 0.0);
  float spec1 = pow(max(dot(N, normalize(L1 + V)), 0.0), 42.0);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);

  vec3 base = vec3(0.24, 0.25, 0.29);
  float metal = 0.65;
  if (vMat > 0.5 && vMat < 1.5) {
    base = vec3(0.07, 0.075, 0.09);
    metal = 0.35;
  } else if (vMat > 1.5 && vMat < 2.5) {
    vec3 tex = texture2D(uScreen, vUv).rgb;
    vec3 col = tex * (0.76 + 0.26 * d1) + vec3(0.10) * spec1 * 0.35;
    gl_FragColor = vec4(col, 1.0);
    return;
  } else if (vMat > 2.5 && vMat < 3.5) {
    base = texture2D(uBack, vUv).rgb;
    metal = 0.28;
  } else if (vMat > 3.5) {
    base = vec3(0.52, 0.54, 0.60);
    metal = 0.85;
  }

  vec3 lit = base * (0.28 + 0.68 * d1 + 0.22 * d2)
    + vec3(0.92, 0.94, 1.0) * spec1 * metal
    + vec3(0.45, 0.55, 0.72) * rim * (0.22 + 0.28 * metal);
  gl_FragColor = vec4(lit, 1.0);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return sh;
  gl.deleteShader(sh);
  return null;
}

function makeProgram(gl) {
  const vs = compile(gl, gl.VERTEX_SHADER, VS);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FS);
  if (!vs || !fs) return null;
  const p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (gl.getProgramParameter(p, gl.LINK_STATUS)) return p;
  gl.deleteProgram(p);
  return null;
}

function makeTexture(gl, source) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  return tex;
}

function buildMatrices(ry, rx, ty, aspect) {
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const r00 = cy, r01 = sy * sx, r02 = sy * cx;
  const r10 = 0, r11 = cx, r12 = -sx;
  const r20 = -sy, r21 = cy * sx, r22 = cy * cx;

  const f = 2.45;
  const near = 0.2, far = 20, nf = 1 / (near - far);
  const p00 = f / aspect, p11 = f;
  const p22 = (far + near) * nf, p23 = 2 * far * near * nf;
  const tz = -3.15;

  const mvp = new Float32Array([
    p00 * r00, p11 * r10, p22 * r20, -r20,
    p00 * r01, p11 * r11, p22 * r21, -r21,
    p00 * r02, p11 * r12, p22 * r22, -r22,
    0, p11 * ty, p22 * tz + p23, -tz,
  ]);
  const nrm = new Float32Array([r00, r10, r20, r01, r11, r21, r02, r12, r22]);
  return { mvp, nrm };
}

function bindAttributes(gl, prog) {
  const stride = 9 * 4;
  const attrs = [["aPos", 3, 0], ["aNorm", 3, 12], ["aUv", 2, 24], ["aMat", 1, 32]];
  for (const [name, size, offset] of attrs) {
    const loc = gl.getAttribLocation(prog, name);
    if (loc < 0) continue;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
  }
}

function attachFlexControls(canvas, st, reduced, draw) {
  canvas.addEventListener("pointerdown", ev => {
    st.drag = true;
    st.px = ev.clientX;
    canvas.setPointerCapture?.(ev.pointerId);
  });
  canvas.addEventListener("pointermove", ev => {
    if (!st.drag) return;
    const dx = ev.clientX - st.px;
    st.px = ev.clientX;
    st.ry += dx * 0.012;
    st.vx = dx * 0.004;
    if (reduced) draw(performance.now());
  });
  const endDrag = () => { st.drag = false; };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("keydown", ev => {
    if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    ev.preventDefault();
    st.ry += ev.key === "ArrowLeft" ? -0.35 : 0.35;
    if (reduced) draw(performance.now());
  });
}

function startFlexWebGL(canvas, mode) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: true, powerPreference: "low-power" });
  if (!gl) return false;
  const prog = makeProgram(gl);
  if (!prog) return false;

  const mesh = buildLedgerFlexMesh();
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
  gl.useProgram(prog);
  bindAttributes(gl, prog);

  const screenTex = makeTexture(gl, createFlexScreenCanvas(mode));
  const backTex = makeTexture(gl, createFlexBackCanvas());
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, screenTex);
  gl.uniform1i(gl.getUniformLocation(prog, "uScreen"), 0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, backTex);
  gl.uniform1i(gl.getUniformLocation(prog, "uBack"), 1);

  const uMvp = gl.getUniformLocation(prog, "uMvp");
  const uNorm = gl.getUniformLocation(prog, "uNormMat");
  const count = mesh.length / 9;
  const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const st = {
    ry: -0.42, rx: 0.14, vx: 0, drag: false, px: 0,
    t0: performance.now(), last: performance.now(), raf: 0,
  };

  const draw = now => {
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    const w = Math.max(120, Math.round((canvas.clientWidth || 168) * dpr));
    const h = Math.max(120, Math.round((canvas.clientHeight || 168) * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);

    const sec = (now - st.t0) * 0.001;
    const ty = reduced ? 0 : Math.sin(sec * 1.45) * 0.04;
    const { mvp, nrm } = buildMatrices(st.ry, st.rx, ty, w / h);
    gl.uniformMatrix4fv(uMvp, false, mvp);
    gl.uniformMatrix3fv(uNorm, false, nrm);
    gl.drawArrays(gl.TRIANGLES, 0, count);
  };

  const cleanup = () => {
    globalThis.cancelAnimationFrame(st.raf);
    gl.deleteBuffer(vbo);
    gl.deleteTexture(screenTex);
    gl.deleteTexture(backTex);
    gl.deleteProgram(prog);
  };

  const tick = now => {
    if (!canvas.isConnected) { cleanup(); return; }
    const dt = Math.min((now - st.last) * 0.001, 0.1);
    st.last = now;
    if (!document.hidden && !st.drag) {
      st.ry += dt * 0.72 + st.vx;
      st.vx *= 0.92;
    }
    draw(now);
    st.raf = requestAnimationFrame(tick);
  };

  attachFlexControls(canvas, st, reduced, draw);
  draw(performance.now());
  if (!reduced) st.raf = requestAnimationFrame(tick);
  return true;
}

export function ledgerFlex3DStage(mode = "overview", fallback = null) {
  const canvas = el("canvas", {
    class: "hardware-flex-3d-canvas",
    width: 320,
    height: 320,
    tabindex: "0",
    role: "img",
    "aria-label": "Ledger Flex 3D preview. Use left and right arrow keys to rotate.",
  });
  const stage = el("div", { class: "hardware-flex-3d-stage" }, canvas);
  queueMicrotask(() => {
    if (!canvas.isConnected) return;
    if (!startFlexWebGL(canvas, mode) && fallback) stage.replaceChildren(fallback);
  });
  return stage;
}
