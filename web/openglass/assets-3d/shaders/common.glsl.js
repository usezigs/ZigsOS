// Shared GLSL ES 3.00 for both emblems: uniforms, SDF operators, value noise (3 octaves),
// one orbit camera, a 48-step march that also returns analytic edge coverage, and one matte
// lighting model (broad key, cool rim, hemisphere fill). Colours arrive linear from JS.
export const HEADER = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform vec3 uCam;
uniform vec3 uPanel;
uniform vec3 uBody;
uniform vec3 uGraphite;
uniform vec3 uSilverHi;
uniform vec3 uSilverLo;
uniform vec3 uEmber;
uniform float uShadow;
out vec4 fragColor;
float map(vec3 p);
`;

export const COMMON = `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return v;
}
float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}
// Box with every edge cut at 45 degrees by c.
float sdChamferBox(vec3 p, vec3 b, float c) {
  vec3 q = abs(p) - b;
  float cut = max(max(q.x + q.y, q.y + q.z), q.x + q.z) + c;
  return max(sdBox(p, b), cut * 0.70710678);
}
float sdDisc(vec3 p, float r, float h, float c) {
  vec2 q = vec2(length(p.xz) - r, abs(p.y) - h);
  float body = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  return max(body, (q.x + q.y + c) * 0.70710678);
}
void camera(vec2 frag, vec3 target, float dist, float focal, out vec3 ro, out vec3 rd) {
  vec2 uv = (2.0 * frag - uRes) / uRes.y;
  float cy = cos(uCam.x), sy = sin(uCam.x), cp = cos(uCam.y), sp = sin(uCam.y);
  ro = target + dist * vec3(sy * cp, sp, cy * cp);
  vec3 fw = normalize(target - ro);
  vec3 rt = normalize(cross(fw, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(rt, fw);
  rd = normalize(fw * focal + rt * uv.x + up * uv.y);
}
vec3 keyLight() { return normalize(vec3(mix(-1.05, -0.5, uCam.z), 0.78, 0.62)); }
vec3 normalAt(vec3 p, float e) {
  vec2 k = vec2(1.0, -1.0);
  return normalize(k.xyy * map(p + k.xyy * e) + k.yyx * map(p + k.yyx * e)
    + k.yxy * map(p + k.yxy * e) + k.xxx * map(p + k.xxx * e));
}
// Returns the surface distance along the ray. cov is the analytic pixel coverage of the
// nearest approach, so silhouettes are smoothed without multisampling.
float march(vec3 ro, vec3 rd, float pix, float far, out float cov) {
  float t = 0.0, best = 1e9, near = 0.0;
  for (int i = 0; i < 48; i++) {
    float d = map(ro + rd * t);
    float r = d / (pix * t + 1e-5);
    if (r < best) { best = r; near = t; }
    if (r < 0.25 || t > far) break;
    t += d;
  }
  cov = smoothstep(1.0, 0.0, best);
  return near;
}
float contact(vec3 p, vec3 l, float reach) {
  return smoothstep(0.0, reach, map(p + l * reach));
}
vec3 shade(vec3 alb, vec3 n, vec3 v, float rough, float lit) {
  vec3 l = keyLight();
  float nl = max(dot(n, l), 0.0) * lit;
  float spec = pow(max(dot(n, normalize(l + v)), 0.0), mix(42.0, 9.0, rough));
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  // The lower hemisphere is light bounced off the panel the piece stands on.
  vec3 fill = alb * mix(0.14 + 0.3 * uPanel, vec3(0.36), n.y * 0.5 + 0.5);
  return fill + alb * nl * 0.95 + spec * nl * mix(0.3, 0.05, rough)
    + rim * vec3(0.56, 0.66, 0.8) * 0.14;
}
// Premultiplied output: the object over the ground shadow over nothing.
vec4 compose(vec3 col, float cov, float shadow) {
  vec3 srgb = pow(clamp(col, 0.0, 1.0), vec3(0.4545));
  float under = shadow * uShadow * (1.0 - cov);
  return vec4(srgb * cov, cov + under);
}
float groundShadow(vec3 ro, vec3 rd, float y, float reach, float fade) {
  if (rd.y > -1e-4) return 0.0;
  vec3 g = ro + rd * ((y - ro.y) / rd.y);
  float near = 1.0 - contact(g, keyLight(), reach);
  return near * (1.0 - smoothstep(fade * 0.6, fade, length(g.xz)));
}
`;
