import { Skia, type SkRuntimeEffect } from '@shopify/react-native-skia';

// Shader that "wipes" the old screenshot, revealing the new theme underneath.
// Runs on the GPU per pixel:
//  - d: distance from the pixel to the tap point (origin)
//  - n: noise so the spreading edge isn't round but naturally ragged
//  - r: radius of the revealed area, growing with progress (0 → 1)
//  - edge > 0: pixel still belongs to the old screen; edge near 0: at the edge → paint the effect color (frost / leaves)
const COMMON = `
uniform shader image;
uniform float2 origin;
uniform float progress;
uniform float maxR;

float hash(float2 p) { return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453); }
float noise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + float2(1.0, 0.0)), u.x), mix(hash(i + float2(0.0, 1.0)), hash(i + float2(1.0, 1.0)), u.x), u.y);
}
// Sum several noise layers (big → small, rotated against each other) for a soft natural edge with no visible grid
float fbm(float2 p) {
  float v = 0.0;
  float a = 0.55;
  for (int k = 0; k < 4; k++) {
    v += a * noise(p);
    p = float2(p.x * 1.6 - p.y * 1.2, p.x * 1.2 + p.y * 1.6) + 17.0;
    a *= 0.5;
  }
  return v / 1.0;
}
`;

// Snow: frost spreads from the tapped card. The edge is a sparkling blue-white band (the old screen "freezes" then shatters)
const SNOW = `${COMMON}
half4 main(float2 p) {
  half4 c = image.eval(p);
  float d = distance(p, origin);
  float n = fbm(p * 0.018);
  float r = progress * (maxR + 185.0);
  float edge = d + n * 170.0 - r;
  float a = smoothstep(0.0, 5.0, edge);
  float band = 1.0 - smoothstep(0.0, 80.0, edge);
  half3 col = mix(c.rgb, half3(0.92, 0.96, 1.0), half(band * 0.88));
  float sparkle = step(0.994, hash(floor(p / 2.0))) * band * band;
  col = min(col + half3(half(sparkle)), half3(1.0));
  return half4(col * half(a), half(a));
}`;

// Green: the old screen is "eaten away" in patches like falling leaves, with a green edge
const LEAF = `${COMMON}
half4 main(float2 p) {
  half4 c = image.eval(p);
  float d = distance(p, origin);
  float n = fbm(p * 0.04);
  float r = progress * (maxR + 265.0);
  float edge = d + n * 250.0 - r;
  float a = smoothstep(0.0, 3.0, edge);
  float band = 1.0 - smoothstep(0.0, 22.0, edge);
  half3 col = mix(c.rgb, half3(0.30, 0.62, 0.32), half(band * 0.9));
  return half4(col * half(a), half(a));
}`;

// Ocean: a water ripple spreads from the tap. The old screen is slightly distorted at the wavefront (like looking through water),
// behind the wavefront a few faint bright ripples fade out over the new theme
const RIPPLE = `${COMMON}
half4 main(float2 p) {
  float d = distance(p, origin);
  float2 dir = d > 0.5 ? (p - origin) / d : float2(0.0, 0.0);
  float r = progress * (maxR + 150.0);
  float edge = d + fbm(p * 0.012) * 40.0 - r;
  if (edge > 0.0) {
    float ring = exp(-edge * edge / 2500.0);
    float off = sin(edge * 0.18) * 14.0 * ring;
    half4 c = image.eval(p + dir * off);
    float a = smoothstep(0.0, 4.0, edge);
    float crest = ring * 0.35 * (0.5 + 0.5 * sin(edge * 0.18));
    half3 col = mix(c.rgb, half3(0.85, 0.93, 1.0), half(crest));
    return half4(col * half(a), half(a));
  }
  float behind = -edge;
  float wave = 0.5 + 0.5 * sin(behind * 0.09 - progress * 14.0);
  float al = wave * wave * exp(-behind / 160.0) * (1.0 - progress) * 0.22;
  return half4(half3(0.45, 0.66, 0.9) * half(al), half(al));
}`;

// Dark: black ink spreads from where the drop fell. The edge has thin ink streaks, the old screen darkens before vanishing
const INK = `${COMMON}
half4 main(float2 p) {
  half4 c = image.eval(p);
  float d = distance(p, origin);
  float n = fbm(p * 0.03) * 0.6 + fbm(p * 0.11 + 5.0) * 0.4;
  float r = progress * (maxR + 230.0);
  float edge = d + n * 220.0 - r;
  float a = smoothstep(0.0, 2.5, edge);
  float bleed = 1.0 - smoothstep(0.0, 45.0, edge);
  half3 col = mix(c.rgb, half3(0.03, 0.03, 0.04), half(bleed * 0.92));
  return half4(col * half(a), half(a));
}`;

// Light: a bright ring spreads like a sunrise. Ahead of the edge a warm glow and light rays shine onto the old screen
const SUN = `${COMMON}
half4 main(float2 p) {
  half4 c = image.eval(p);
  float2 v = p - origin;
  float d = length(v);
  float r = progress * (maxR + 200.0);
  float edge = d + fbm(p * 0.01) * 30.0 - r;
  float a = smoothstep(0.0, 26.0, edge);
  float ang = atan(v.y, v.x);
  float rays = pow(0.5 + 0.5 * sin(ang * 11.0 + progress * 5.0), 6.0);
  float glow = exp(-max(edge, 0.0) / 110.0);
  float k = glow * (0.5 + 0.5 * rays) * (1.0 - progress * 0.3);
  half3 col = mix(c.rgb, half3(1.0, 0.93, 0.74), half(min(k, 1.0) * 0.9));
  return half4(col * half(a), half(a));
}`;

// Latte: a coffee drop falls then swirls like milk poured into coffee. Right at the edge a dark coffee rim, then a band of milk foam
const COFFEE = `${COMMON}
half4 main(float2 p) {
  half4 c = image.eval(p);
  float2 v = p - origin;
  float d = length(v);
  float ang = d * 0.012 + progress * 2.2;
  float2 q = float2(v.x * cos(ang) - v.y * sin(ang), v.x * sin(ang) + v.y * cos(ang));
  float n = fbm(q * 0.02);
  float r = progress * (maxR + 150.0);
  float edge = d + n * 140.0 - r;
  float a = smoothstep(0.0, 3.0, edge);
  float coffee = 1.0 - smoothstep(0.0, 14.0, edge);
  float cream = 1.0 - smoothstep(10.0, 70.0, edge);
  half3 col = mix(c.rgb, half3(0.9, 0.8, 0.65), half(cream * 0.85));
  col = mix(col, half3(0.42, 0.27, 0.17), half(coffee * 0.9));
  return half4(col * half(a), half(a));
}`;

const cache: Record<string, SkRuntimeEffect | null> = {};
function make(name: string, src: string) {
  if (!(name in cache)) {
    cache[name] = Skia.RuntimeEffect.Make(src);
    if (!cache[name]) console.warn('[theme] shader compile failed:', name);
  }
  return cache[name];
}

export const snowRevealShader = () => make('snow', SNOW);
export const leafRevealShader = () => make('leaf', LEAF);
export const rippleRevealShader = () => make('ripple', RIPPLE);
export const inkRevealShader = () => make('ink', INK);
export const sunRevealShader = () => make('sun', SUN);
export const coffeeRevealShader = () => make('coffee', COFFEE);
