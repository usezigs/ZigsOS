import { COMMON, HEADER } from "./common.glsl.js";

// Chamfered slab, half extents 0.5 x 0.8 x 0.12 (5 : 8 : 1.2). The zebra-fingerprint field is a
// domain-warped stripe function evaluated on the front face as a 0.02-unit recessed height
// field: groove walls take their normal from the field's slope, so they catch the key light.
export const MONOLITH_FRAG = HEADER + COMMON + `
const vec3 HALF = vec3(0.5, 0.8, 0.12);
const float CHAMFER = 0.045;
const float DEPTH = 0.02;
const float FREQ = 40.0;
const float EMBER_BAND = -2.0;

float map(vec3 p) { return sdChamferBox(p, HALF, CHAMFER); }

float phase(vec2 q) {
  float arc = length(q - vec2(1.25, -0.55));
  return dot(q, vec2(-0.42, 0.9075)) * FREQ + arc * 9.0 + (fbm(q * 1.55 + 3.1) - 0.5) * 7.5;
}
float groove(float ph, float w) { return smoothstep(0.2 - w, 0.2 + w, sin(ph)); }
float faceMask(vec2 q, float w) {
  vec2 inset = HALF.xy - CHAMFER - 0.055 - abs(q);
  return smoothstep(0.0, w, min(inset.x, inset.y));
}
vec3 surface(vec3 p, float fp, inout vec3 n, out float rough) {
  float grain = noise(vec2(p.x * 64.0 + p.z * 31.0, p.y * 2.6));
  vec3 alb = uBody * (0.94 + 0.06 * grain * smoothstep(0.012, 0.004, fp));
  rough = 0.86;
  if (n.z < 0.7 || p.z < HALF.z - 0.006) return alb;
  float mask = faceMask(p.xy, max(0.012, fp * 2.0));
  if (mask <= 0.0) return alb;
  float w = max(0.3, FREQ * fp * 1.5), e = max(0.003, fp);
  float ph = phase(p.xy);
  float h = groove(ph, w);
  vec2 slope = vec2(groove(phase(p.xy + vec2(e, 0.0)), w) - h,
    groove(phase(p.xy + vec2(0.0, e)), w) - h) * (DEPTH * mask / e);
  n = normalize(vec3(slope, 1.0));
  float wall = clamp(length(slope) * 0.75, 0.0, 1.0);
  float ember = 1.0 - step(0.5, abs(floor(ph / 6.2831853) - EMBER_BAND));
  vec3 bed = mix(uSilverLo * 0.42, uEmber, ember);
  vec3 metal = mix(uSilverLo, uSilverHi, 0.35 + 0.65 * grain);
  alb = mix(mix(alb, bed, h * mask), mix(metal, uEmber, ember * 0.55), wall);
  rough = mix(rough, 0.42, wall);
  return alb;
}
void main() {
  vec3 ro, rd;
  camera(gl_FragCoord.xy, vec3(0.0, -0.07, 0.0), 4.4, 3.95, ro, rd);
  float pix = 2.0 / (3.95 * uRes.y), cov;
  float t = march(ro, rd, pix, 8.0, cov);
  vec3 col = vec3(0.0);
  if (cov > 0.0) {
    vec3 p = ro + rd * t;
    vec3 n = normalAt(p, max(0.0015, pix * t * 0.75));
    float rough;
    vec3 alb = surface(p, pix * t, n, rough);
    col = shade(alb, n, -rd, rough, 1.0);
  }
  fragColor = compose(col, cov, groundShadow(ro, rd, -HALF.y, 0.34, 1.5));
}
`;
