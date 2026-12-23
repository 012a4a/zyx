// "Starry sky" set (astronomy style): the whole sky is a GPU shader, each pixel computes its own color.
//  - base: indigo glow in the top-left corner, darkening downward
//  - indigo–violet nebula with a touch of turquoise + dark dust lanes along the Milky Way (fbm noise)
//  - 3 star layers far / mid / near: bright core + soft halo, mostly dim, a few very bright ones with thin diffraction spikes;
//    stars get denser toward the Milky Way; the near layer drifts faster than the far one (depth)
// Drifting sky without lag: the shader draws only ONCE (base + nebula + far stars). The mid / near layers are "sprites" drawn with
// drawAtlas (one draw call for a hundred stars), only moved each frame → nearly free on the GPU (see StarryDrift in Ambient.tsx)
// Web preview (WebGL) with the same algorithm: artifact "Seas – Starry theme".
// Two bugs hit while making the web version, the fixes are kept here:
//  1. smoothstep(a, b, x) needs a < b (reversed is "undefined" on GPU → stars sliced into streaks). To reverse use 1 - smoothstep
//  2. Milky Way density is computed at the CELL CENTER, not per pixel (otherwise the star in the neighbouring cell gets sliced)
import { Skia, type SkRuntimeEffect } from '@shopify/react-native-skia';

const STARRY_SKSL = `
uniform float2 res;   // drawing area size (points)
uniform float time;   // seconds
uniform float tw;     // twinkle 0..1 (0 = still)
uniform float drift;  // sky drift speed
uniform float full;   // 1 = draw all 3 star layers; 0 = far layer only (mid / near drawn separately so they can drift, see StarryDrift)

float h21(float2 p) { p = fract(p * float2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(float2 p) {
  float2 i = floor(p); float2 f = fract(p); float2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + float2(1.0, 0.0)), u.x), mix(h21(i + float2(0.0, 1.0)), h21(i + float2(1.0, 1.0)), u.x), u.y);
}
float fbm(float2 p) {
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + float2(1.7, 9.2); a *= 0.5; }
  return v;
}
// Milky Way: a diagonal across the screen (1 in the middle of the band, 0 far away)
float bandAt(float2 uv) {
  float2 c0 = float2(res.x / res.y * 0.5, 0.55);
  float dl = dot(uv - c0, normalize(float2(0.42, 1.0)));
  return exp(-dl * dl / 0.018);
}
// One star (if the cell has one) seen from point f in the current cell; o = neighbouring cell
float3 star(float2 id, float2 o, float2 f, float scale, float sizeK, float prob, float bandK, float t, float seed, float edge) {
  float2 c = id + o + seed;
  float band = bandAt((id + o + 0.5) / scale) * bandK;
  float p = clamp(prob * (0.35 + 1.1 * band), 0.0, 1.0);
  if (h21(c * 1.31) > p) return float3(0.0);
  float2 pos = o + 0.15 + 0.7 * float2(h21(c), h21(c + 17.0));
  float2 d = f - pos;
  float b = pow(h21(c + 3.1), 5.0);
  float sz = (0.035 + 0.11 * b) * sizeK;
  float d2 = dot(d, d);
  float twk = 1.0 - tw * 0.6 * (0.5 + 0.5 * sin(t * (0.6 + 2.2 * h21(c + 7.0)) + 6.283 * h21(c + 9.0)));
  float3 tint = mix(float3(0.72, 0.8, 1.0), float3(1.0, 0.86, 0.72), step(0.82, h21(c + 11.0)));
  tint = mix(tint, float3(1.0), 0.45);
  float shape = exp(-d2 / (sz * sz)) + exp(-d2 / (sz * sz * 9.0)) * (0.1 + 0.3 * b);
  if (b > 0.55) {
    float sp = exp(-abs(d.x) / (sz * 0.12)) * exp(-abs(d.y) / (sz * 3.5)) + exp(-abs(d.y) / (sz * 0.12)) * exp(-abs(d.x) / (sz * 3.5));
    shape += sp * 0.35 * b;
  }
  // fade out before the edge of the checked area → no slicing into streaks
  shape *= 1.0 - smoothstep(edge * 0.55, edge, sqrt(d2));
  return tint * shape * (0.28 + 0.85 * b) * twk;
}
// Layer with big halos: check all 8 surrounding cells
float3 layer9(float2 uv, float scale, float sizeK, float prob, float bandK, float t, float seed) {
  float2 g = uv * scale; float2 id = floor(g); float2 f = fract(g);
  float3 col = float3(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      col += star(id, float2(float(x), float(y)), f, scale, sizeK, prob, bandK, t, seed, 1.0);
    }
  }
  return col;
}

half4 main(float2 pos) {
  float2 uv = float2(pos.x, res.y - pos.y) / res.y;   // y: 0 bottom → 1 top
  float asp = res.x / res.y;
  float t = time;
  float band = bandAt(uv);
  float2 gp = uv - float2(asp * 0.2, 1.02);
  float glow = exp(-dot(gp, gp) * 2.2);
  float3 col = mix(float3(0.016, 0.024, 0.075), float3(0.09, 0.12, 0.36), glow);
  col = mix(col, float3(0.03, 0.03, 0.1), (1.0 - uv.y) * 0.35);

  float dr = t * drift * 0.006;
  // nebula + dark dust lanes
  float2 q = uv * 2.4 + float2(dr * 0.5, 0.0);
  float n1 = fbm(q + t * 0.004);
  float n2 = fbm(q * 2.0 + n1 * 2.2);
  float3 nc = mix(float3(0.22, 0.2, 0.62), float3(0.58, 0.3, 0.72), n1);
  nc = mix(nc, float3(0.16, 0.42, 0.62), smoothstep(0.55, 0.8, n2) * 0.5);
  col += nc * smoothstep(0.35, 0.95, n2) * (0.25 + band) * 0.55;
  float dust = smoothstep(0.5, 0.78, fbm(uv * 7.0 + float2(dr, 3.0)));
  col *= 1.0 - dust * band * 0.55;
  col += float3(0.5, 0.45, 0.85) * band * 0.06;

  // 3 star layers. Far layer: tiny stars, only checks its own cell (saves 8/9 of the work)
  float2 g0 = (uv + float2(dr * 0.3, 0.0)) * 90.0;
  float3 s = star(floor(g0), float2(0.0), fract(g0), 90.0, 1.0, 0.47, 1.0, t, 0.0, 0.15) * 0.7;
  if (full > 0.5) {
    s += layer9(uv + float2(dr * 0.6, 0.0), 42.0, 0.9, 0.27, 1.0, t, 40.0);
    s += layer9(uv + float2(dr, 0.0), 16.0, 0.7, 0.14, 0.5, t, 80.0) * 1.15;
  }
  col += s;

  col = 1.0 - exp(-col * 1.15);                     // soft tone-map
  col += (h21(pos + fract(t)) - 0.5) / 255.0;       // anti-banding dither
  return half4(half3(col), 1.0);
}
`;

let cached: SkRuntimeEffect | null | undefined;
export function starryShader(): SkRuntimeEffect | null {
  if (cached === undefined) {
    const t0 = Date.now();
    cached = Skia.RuntimeEffect.Make(STARRY_SKSL);
    if (!cached) console.warn('[theme] shader compile failed: starry');
    // log the shader compile time (on the JS thread, once) — to know whether it causes a hitch
    const { log } = require('../../data/applog') as typeof import('../../data/applog');
    log('jank', `Starry: shader compiled in ${Date.now() - t0}ms`);
  }
  return cached;
}

// Milky Way density at a point (same as the shader), so drifting stars are denser in the band. x, y as screen fractions (y: 0 = top)
export function starryBand(x: number, y: number, asp: number) {
  const ux = x * asp - asp * 0.5;
  const uy = 1 - y - 0.55;
  const n = Math.hypot(0.42, 1);
  const dl = (ux * 0.42 + uy) / n;
  return Math.exp((-dl * dl) / 0.018);
}
