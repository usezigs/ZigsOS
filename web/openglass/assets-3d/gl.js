// Raw WebGL2: one program, one full-screen triangle. No scene graph, no textures.
import { FULLSCREEN_VERT } from "./shaders/fullscreen.vert.js";

export const CONTEXT_ATTRIBUTES = Object.freeze({
  alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true,
  preserveDrawingBuffer: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: true,
});

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return { shader };
  const error = gl.getShaderInfoLog(shader) || "shader compile failed";
  gl.deleteShader(shader);
  return { error };
}

function link(gl, fragmentSource) {
  const vertex = compile(gl, gl.VERTEX_SHADER, FULLSCREEN_VERT);
  if (vertex.error) return { error: "vertex: " + vertex.error };
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  if (fragment.error) {
    gl.deleteShader(vertex.shader);
    return { error: "fragment: " + fragment.error };
  }
  const program = gl.createProgram();
  gl.attachShader(program, vertex.shader);
  gl.attachShader(program, fragment.shader);
  gl.bindAttribLocation(program, 0, "aPos");
  gl.linkProgram(program);
  const parts = { program, vertex: vertex.shader, fragment: fragment.shader };
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return parts;
  const error = "link: " + (gl.getProgramInfoLog(program) || "program link failed");
  release(gl, parts);
  return { error };
}

function triangle(gl) {
  const vao = gl.createVertexArray(), buffer = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  return { vao, buffer };
}

function release(gl, parts) {
  if (!parts) return;
  gl.deleteProgram(parts.program);
  gl.deleteShader(parts.vertex);
  gl.deleteShader(parts.fragment);
  if (parts.buffer) gl.deleteBuffer(parts.buffer);
  if (parts.vao) gl.deleteVertexArray(parts.vao);
}

function build(gl, fragmentSource) {
  const linked = link(gl, fragmentSource);
  if (linked.error) return linked;
  gl.useProgram(linked.program);
  return { ...linked, ...triangle(gl) };
}

/** Returns `{ error }` when the context or the program is unavailable; never throws. */
export function createRenderer(canvas, fragmentSource) {
  let gl = canvas.getContext("webgl2", CONTEXT_ATTRIBUTES);
  if (!gl) return { error: "webgl2 unavailable" };
  let parts = build(gl, fragmentSource), uniforms = new Map();
  if (parts.error) {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return { error: parts.error };
  }
  const at = name => {
    if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(parts.program, name));
    return uniforms.get(name);
  };
  return {
    set(name, ...values) { gl?.["uniform" + values.length + "f"](at(name), ...values); },
    setInt(name, value) { gl?.uniform1i(at(name), value); },
    setArray(name, size, values) { gl?.["uniform" + size + "fv"](at(name + "[0]"), values); },
    /** Draws one frame; false when the context was lost or the draw raised a GL error. */
    draw(width, height) {
      if (!gl || gl.isContextLost()) return false;
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return gl.getError() === gl.NO_ERROR;
    },
    /** After `webglcontextrestored`: GPU objects are gone, so build them again. */
    rebuild() {
      if (!gl) return false;
      uniforms = new Map();
      parts = build(gl, fragmentSource);
      return !parts.error;
    },
    dispose() {
      if (!gl) return;
      if (!parts.error) release(gl, parts);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      uniforms.clear();
      gl = null;
      parts = null;
    },
  };
}
