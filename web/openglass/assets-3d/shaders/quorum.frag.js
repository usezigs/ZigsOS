import { COMMON, HEADER } from "./common.glsl.js";

// Each device owns a stable slot. Silver, seat and inlay come from quorumPlates.
export const QUORUM_FRAG = HEADER + `
uniform int uCount;
uniform vec4 uPlate[7];
uniform float uInlay[7];
` + COMMON + `
const float FLOOR = -0.5;
const float TOP = FLOOR + 0.06;
float radius() { return uCount == 1 ? 0.66 : 0.84; }
float plinth(vec3 p) {
  return sdDisc(p - vec3(0.0, FLOOR + 0.03, 0.0), radius(), 0.03, 0.012);
}

// Separate the outer plates even during the existing camera settle and pointer tilt.
float plateSpace(vec3 p, int i, out vec3 q, out vec3 size) {
  vec4 plate = uPlate[i];
  float count = float(uCount);
  float slot = (float(i) - (count - 1.0) * 0.5) * min(0.56, 1.44/count);
  float arc = 0.28 * (plate.y - 0.8) + plate.z - 0.58;
  float halfWidth = uCount == 1 ? 0.29 : min(0.226, 0.6/count - 0.018);
  float height = 0.67 + 0.25 * smoothstep(0.3,1.0,plate.w) + (uCount == 1 ? 0.06 : 0.0);
  size = vec3(halfWidth, height * 0.5, min(0.074,halfWidth * 0.34));
  vec2 planeXY = mat2(0.968,0.25,-0.25,0.968) * (p.xz - vec2(slot,arc));
  q = vec3(planeXY.x, p.y - TOP - size.y, planeXY.y);
  return sdChamferBox(q, size, min(0.022,halfWidth * 0.18));
}
float map(vec3 p) {
  float d = plinth(p);
  for (int i = 0; i < 7; i++) {
    if (i >= uCount) break;
    vec3 q, size;
    d = min(d,plateSpace(p,i,q,size));
  }
  return d;
}

vec3 brushed(vec3 q, vec3 size, float silver, float inlay, float fp) {
  vec2 uv = q.xy / size.xy * 0.5 + 0.5;
  float grain = noise(vec2(q.x * 126.0, q.y * 6.0));
  float sheen = 0.5 + 0.5 * cos(5.2 * (uv.x - 0.42) - uv.y + uCam.z);
  vec3 steel = max(uSilverHi,uBody) * (0.46 + 0.56 * sheen + 0.08 * grain);
  vec3 stone = min(uGraphite,uSilverHi) * (0.6 + 0.65 * sheen) + uSilverLo * 0.06;
  vec3 metal = mix(stone,steel,silver);
  float wave = smoothstep(0.02,0.98,uv.x) * 0.14;
  float line = abs(abs(q.y - wave + 0.15) - 0.036);
  float cut = 1.0 - smoothstep(0.002,fp+0.009,line);
  float bevel = smoothstep(-0.02,-0.004,max(abs(q.x)-size.x,abs(q.y)-size.y));
  metal = mix(metal, mix(uSilverLo, metal * 0.42, silver),cut * 0.8);
  metal = mix(metal,uSilverLo * (q.x < 0.0 ? 1.9 : 0.68),bevel * 0.8);
  return mix(metal,uEmber,inlay * smoothstep(-fp,fp,q.y - size.y + 0.05));
}

vec3 surface(vec3 p, float fp, out float rough) {
  float ring = radius() - length(p.xz);
  float cut = smoothstep(0.002,fp + 0.008,abs(ring - 0.06));
  vec3 steel = mix(uSilverLo,max(uBody,uSilverHi),0.46);
  vec3 alb = steel * (p.y > TOP - 0.004 ? 0.57 + 0.33 * cut : 0.31);
  rough = 0.68;
  float best = plinth(p);
  float foot = 1.0;
  for (int i = 0; i < 7; i++) {
    if (i >= uCount) break;
    vec3 q, size;
    float d = plateSpace(p,i,q,size);
    foot = min(foot,smoothstep(0.0,0.12,length(max(abs(q.xz) - size.xz,0.0))));
    if (d >= best) continue;
    best = d;
    alb = brushed(q,size,uPlate[i].w,uInlay[i],fp);
    rough = 0.45;
  }
  return p.y < TOP + fp ? alb * (0.29 + 0.71 * foot) : alb;
}

void main() {
  vec3 ro, rd;
  camera(gl_FragCoord.xy, vec3(0.0, -0.03, 0.0), 4.4, 4.3, ro, rd);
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
