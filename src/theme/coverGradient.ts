// "Extracted from cover" colors for the Vinyl player: cover shrunk to 16×16 with Skia, pixels grouped by hue → 4 dominant
// colors (for the smoke background — theme/effects/smoke.ts) + 1 bright accent (progress bar, play button)
// Each cover is computed once (last 40 remembered). Takes a few ms, runs when idle
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { log } from '../data/applog';

type Rgb = [number, number, number];
// rgb: 4 colors (0..1) for the smoke shader · accent: bright cover color for the progress bar / play button
export type CoverGradient = { rgb: number[][]; colors: string[]; accent: string };

const cache = new Map<string, CoverGradient>();

function toHsl(r: number, g: number, b: number) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
  return { h, s, l };
}
function fromHsl(h: number, s: number, l: number): Rgb {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255);
  };
  return [f(0), f(8), f(4)];
}
const css = (c: Rgb, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

// Group into 12 hue bands (30° each). Pale / gray colors grouped separately by lightness.
// Each color is pulled to a medium lightness (white text always readable) and saturated a bit so the background feels alive
function palette(px: Uint8Array): Rgb[] {
  type Bin = { w: number; h: number; s: number; l: number };
  const bins: Bin[] = Array.from({ length: 12 }, () => ({ w: 0, h: 0, s: 0, l: 0 }));
  const grey = { w: 0, l: 0 };
  for (let i = 0; i < px.length; i += 4) {
    const { h, s, l } = toHsl(px[i], px[i + 1], px[i + 2]);
    if (s < 0.14 || l < 0.08 || l > 0.95) {
      grey.w += 1;
      grey.l += l;
      continue;
    }
    const b = bins[Math.floor(h / 30) % 12];
    const w = 0.4 + s;
    b.w += w;
    b.h += h * w; // (bands are only 30° wide so a plain average works)
    b.s += s * w;
    b.l += l * w;
  }
  const out: Rgb[] = [];
  const top = bins.filter((b) => b.w > 1.5).sort((a, b) => b.w - a.w).slice(0, 4);
  for (const b of top) {
    const h = b.h / b.w;
    const s = Math.min(0.75, Math.max(0.35, (b.s / b.w) * 1.15));
    const l = Math.min(0.5, Math.max(0.26, b.l / b.w));
    out.push(fromHsl(h, s, l));
  }
  // Nearly black-and-white / low-color image: add slightly cool grays at a few lightness levels so the background keeps depth
  const base = top.length ? top[0].h / top[0].w : 230;
  const gl = grey.w ? grey.l / grey.w : 0.4;
  const greys: Rgb[] = [fromHsl(base, 0.08, Math.min(0.46, Math.max(0.3, gl))), fromHsl(base, 0.1, 0.2), fromHsl((base + 30) % 360, 0.12, 0.36), fromHsl(base, 0.06, 0.28)];
  for (const g of greys) if (out.length < 4) out.push(g);
  return out;
}

// Accent: the most saturated color in the palette, brightened to stand out on a dark background. Black and white image → ivory
function accentOf(colors: Rgb[]): string {
  let best = toHsl(...colors[0]);
  for (const c of colors) {
    const x = toHsl(...c);
    if (x.s > best.s) best = x;
  }
  const rgb = best.s < 0.2 ? fromHsl(best.h, 0.12, 0.88) : fromHsl(best.h, Math.min(0.85, Math.max(0.5, best.s)), 0.74);
  return css(rgb);
}

export async function coverGradient(url: string): Promise<CoverGradient | null> {
  if (Platform.OS === 'web') return null;
  const hit = cache.get(url);
  if (hit) return hit;
  const t0 = Date.now();
  try {
    const S = require('@shopify/react-native-skia') as typeof import('@shopify/react-native-skia');
    const data = await S.Skia.Data.fromURI(url);
    const img = S.Skia.Image.MakeImageFromEncoded(data);
    if (!img) {
      log('ui', `cover gradient: could NOT read the picture (${Date.now() - t0}ms)`);
      return null;
    }
    const N = 16;
    const surf = S.Skia.Surface.Make(N, N);
    if (!surf) return null;
    const paint = S.Skia.Paint();
    surf.getCanvas().drawImageRect(img, S.Skia.XYWHRect(0, 0, img.width(), img.height()), S.Skia.XYWHRect(0, 0, N, N), paint);
    surf.flush();
    const px = surf.makeImageSnapshot().readPixels(0, 0, { width: N, height: N, colorType: S.ColorType.RGBA_8888, alphaType: S.AlphaType.Unpremul });
    if (!px) return null;
    const cols = palette(px instanceof Uint8Array ? px : Uint8Array.from(px, (v) => Math.round(v * 255)));
    const g = { rgb: cols.map((c) => c.map((v) => v / 255)), colors: cols.map((c) => css(c)), accent: accentOf(cols) };
    cache.set(url, g);
    if (cache.size > 40) cache.delete(cache.keys().next().value as string);
    log('ui', `cover gradient: ${cols.length} colors (${Date.now() - t0}ms)`);
    return g;
  } catch (e) {
    // before, errors (offline, broken image) only went to the console → smoke kept the PREVIOUS song's colors with nothing in the log
    log('ui', `cover gradient: error ${String((e as Error)?.message ?? e).slice(0, 80)} (${Date.now() - t0}ms)`);
    return null;
  }
}

// Gradient of cover url (null while computing the first time; on song change keep the old gradient until the new one is ready).
// Failed (offline, bad image) → return null so callers switch to the NEW song's fallback color (before, the old song's color stuck:
// "smoke doesn't follow the album art, keeps the previous album's color"), then retry once after 4 seconds
export function useCoverGradient(url: string | undefined | null) {
  const [g, setG] = useState<CoverGradient | null>(() => (url ? cache.get(url) ?? null : null));
  useEffect(() => {
    if (!url) {
      setG(null);
      return;
    }
    const hit = cache.get(url);
    if (hit) {
      setG(hit);
      return;
    }
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const run = (again: boolean) =>
      coverGradient(url).then((r) => {
        if (!alive) return;
        setG(r);
        if (!r && again) retry = setTimeout(() => run(false), 4000);
      });
    const id = setTimeout(() => run(true), 60);
    return () => {
      alive = false;
      clearTimeout(id);
      if (retry) clearTimeout(retry);
    };
  }, [url]);
  return g;
}
