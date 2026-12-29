// The same orthographic projection and milled profile as scripts/render-fingerprint.py.
// Keep the Cycles reflections registered to the model as the viewing angle changes.
import { ridges } from "./assets/brand/fingerprint-mesh.js";
export { sceneSample } from "./homepage-timing.js";

const vertex = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
uniform vec3 pose;
varying vec3 N;
varying vec2 uv;
void main() {
  vec2 c = cos(pose.xy), s = sin(pose.xy);
  mat3 yaw = mat3(c.x,0.,-s.x, 0.,1.,0., s.x,0.,c.x);
  mat3 pitch = mat3(1.,0.,0., 0.,c.y,s.y, 0.,-s.y,c.y);
  vec3 p = pitch * yaw * position;
  uv = .5 + position.xy / 12.8;
  N = pitch * yaw * normal;
  gl_Position = vec4(p.xy / 6.4, -p.z * .16, 1.);
}`;

const fragment = `
precision highp float;
uniform sampler2D finish;
uniform vec3 pose;
varying vec3 N;
varying vec2 uv;
void main() {
  vec4 metal = texture2D(finish, uv);
  vec3 n = normalize(N);
  vec3 reflection = reflect(vec3(0.,0.,-1.), n);
  // A softbox follows the hand. A narrower highlight catches the polished bevels.
  float tilt = min(1., length(pose.xy)*5.);
  float studio = dot(reflection.xy, vec2(.93,.37)) + .4*(uv.y-.5);
  float spot = 1.-smoothstep(.0,.36,abs(studio + pose.x*2.7 + pose.y));
  float sweep = 1.-smoothstep(.0,.22,abs(uv.x - .24*(uv.y-.5) - pose.z));
  float rim = pow(1.-abs(n.z),2.);
  vec3 base = mix(vec3(.18,.17,.16), metal.rgb, smoothstep(.08,.72,metal.a));
  float strength = tilt*(.45*spot+.2*rim) + sweep*(.26+.26*rim);
  vec3 gleam = mix(vec3(1.,.98,.93), vec3(1.,.73,.34), max(0.,base.r-base.b));
  gl_FragColor = vec4(mix(base*(1.-.18*tilt), gleam, min(.84,strength)),1.);
}`;

// Inset, depth and slope of each ring from the crown to the bottom chamfer.
const section = [
  [.049,0,0], [.025,-.006,.4], [.012,-.025,.8], [-.003,-.06,1.42],
  [-.003,-.168,1.57], [.013,-.179,2.1], [.013,-.204,1.25],
  [-.002,-.215,1.1], [-.002,-.29,1.57], [.018,-.32,2.4],
];

function direction(points, i) {
  const j = (i + 2) % points.length;
  const x = points[j] - points[i], y = points[j + 1] - points[i + 1];
  const d = Math.hypot(x, y);
  return [x/d, y/d];
}

function outline(points) {
  const loop = [];
  let [u,v] = direction(points, points.length - 2);
  for (let i = 0; i < points.length; i += 2) {
    const [x,y] = direction(points, i);
    const d = Math.hypot(x+u, y+v);
    loop.push([points[i]/1000, points[i+1]/1000, -(y+v)/d, (x+u)/d]);
    u = x;
    v = y;
  }
  return loop;
}

function ridge(vertices, indices, points, cap) {
  const loop = outline(points), base = vertices.length / 6;
  for (const index of cap) indices.push(base + index);
  for (const [inset, depth, angle] of section) {
    const start = vertices.length / 6, count = loop.length;
    const c = Math.cos(angle), s = Math.sin(angle);
    for (const [px,py,u,v] of loop) {
      const x = px + u*inset, y = py + v*inset;
      const z = .68 - .044*(x+.48)**2 - .021*y*y + depth;
      vertices.push(x-.33*z, y+.41*z-.06, z, .088*(x+.48)*c-u*s, .042*y*c-v*s, c);
    }
    if (start === base) continue;
    for (let i = 0; i < count; i++) {
      const a = start + i, b = start + (i+1)%count;
      indices.push(a-count,a,b, a-count,b,b-count);
    }
  }
}

function geometry(gl, program, buffers) {
  const vertices = [], indices = [];
  for (const [points, cap] of ridges) ridge(vertices, indices, points, cap);
  for (const [target, data] of [[gl.ARRAY_BUFFER, new Float32Array(vertices)],
    [gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices)]]) {
    const buffer = gl.createBuffer();
    buffers.push(buffer);
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data, gl.STATIC_DRAW);
  }
  for (const [name, offset] of [["position", 0], ["normal", 12]]) {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 24, offset);
  }
  return indices.length;
}

function initialize(gl, program, texture, image) {
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error("Metal unavailable");
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
}

export function createHeroScene(image, doc) {
  const canvas = doc.createElement("canvas");
  canvas.className = "home-hero-lighting home-hero-portrait";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl", { alpha:true, antialias:true, depth:true,
    stencil:false, powerPreference:"low-power", preserveDrawingBuffer:false });
  if (!gl) throw Error("No 3D context");
  const program = gl.createProgram(), texture = gl.createTexture(), buffers = [];
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const buffer of buffers) gl.deleteBuffer(buffer);
    gl.deleteTexture(texture);
    gl.deleteProgram(program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
  try {
    initialize(gl, program, texture, image);
    const count = geometry(gl, program, buffers);
    if (gl.getError() !== gl.NO_ERROR) throw Error("No finish");
    const pose = gl.getUniformLocation(program, "pose");
    return { canvas, dispose,
      resize(width, ratio = 1) {
        const scale = Math.min(2, Math.max(1.75, ratio));
        const size = Math.min(1152, Math.max(1, Math.ceil(width * scale)));
        if (canvas.width === size && canvas.height === size) return;
        canvas.width = canvas.height = size;
        gl.viewport(0,0,size,size);
      },
      draw(sample) {
        if (disposed || gl.isContextLost()) throw Error("Context lost");
        gl.uniform3f(pose, sample.x, sample.y, sample.sweep);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
      } };
  } catch (error) {
    dispose();
    throw error;
  }
}
