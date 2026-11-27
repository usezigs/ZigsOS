import { COMMON, HEADER } from "./common.glsl.js";

// Up to seven upright plates on an arc around a low plinth. Each plate is one uniform row:
// uPlate[i] = (sin a, cos a, radius, silver) and uInlay[i] = ember amount on its top edge.
export const QUORUM_FRAG = HEADER + `
uniform int uCount;
uniform vec4 uPlate[7];
uniform float uInlay[7];
` + COMMON + `
const float FLOOR = -0.5;
const vec3 PLATE = vec3(0.088, 0.36, 0.017);
const float TOP = FLOOR + 0.06;

vec3 plateSpace(vec3 p, vec4 plate) {
  return vec3(plate.y * p.x - plate.x * p.z, p.y - TOP - PLATE.y,
    plate.x * p.x + plate.y * p.z - plate.z);
}
float plinth(vec3 p) { return sdDisc(p - vec3(0.0, FLOOR + 0.03, 0.0), 0.88, 0.03, 0.012); }
float map(vec3 p) {
  float d = plinth(p);
  for (int i = 0; i < 7; i++) {
    if (i >= uCount) break;
    d = min(d, sdChamferBox(plateSpace(p, uPlate[i]), PLATE, 0.006));
  }
  return d;
}
vec3 surface(vec3 p, float fp, out float rough) {
  rough = 0.88;
  vec3 alb = uBody * (p.y > TOP - 0.004 ? 1.12 : 0.9);
  float best = plinth(p);
  for (int i = 0; i < 7; i++) {
    if (i >= uCount) break;
    vec3 q = plateSpace(p, uPlate[i]);
    float d = sdChamferBox(q, PLATE, 0.006);
    if (d >= best) continue;
    best = d;
    float grain = noise(vec2(q.x * 90.0, q.y * 3.0));
    vec3 metal = mix(uSilverLo, uSilverHi, 0.55 + 0.45 * grain);
    float edge = smoothstep(-fp, fp, q.y - PLATE.y + 0.05);
    alb = mix(mix(uGraphite, metal, uPlate[i].w), uEmber, edge * uInlay[i]);
    rough = mix(0.86, 0.5, uPlate[i].w);
  }
  return alb;
}
void main() {
  vec3 ro, rd;
  camera(gl_FragCoord.xy, vec3(0.0, -0.2, 0.0), 4.4, 4.3, ro, rd);
  float pix = 2.0 / (4.3 * uRes.y), cov;
  float t = march(ro, rd, pix, 8.0, cov);
  vec3 col = vec3(0.0);
  if (cov > 0.0) {
    vec3 p = ro + rd * t;
    vec3 n = normalAt(p, max(0.0015, pix * t * 0.75));
    float rough;
    vec3 alb = surface(p, pix * t, rough);
    float lit = 0.35 + 0.65 * contact(p + n * 0.004, keyLight(), 0.16);
    col = shade(alb, n, -rd, rough, lit);
  }
  fragColor = compose(col, cov, groundShadow(ro, rd, FLOOR, 0.3, 1.6));
}
`;
