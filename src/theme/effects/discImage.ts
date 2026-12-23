// Vinyl disc face image (soft shadow + black face + grooves + rim) drawn ONCE with Skia and saved as a PNG in the app cache.
// Next launches just read the file, no redraw.
// Why not draw it live:
//  - an on-screen Skia canvas isn't "captured" in the snapshot while the player opens / shrinks → the disc vanishes and reappears (jerky)
//  - drawing with ~40 View circles made the iPhone draw each ~1300-point ring when snapshotting the player
//    → 0.5–2 s hitch on opening / closing the player ("App Hang")
//  - one image is just ONE layer: fast to snapshot, cheap to rotate / move
import { Platform } from 'react-native';
import { log } from '../../data/applog';

const K = 1.2; // sharpness: pixels per screen point (grooves are thin so screen sharpness isn't needed)
const VER = 1; // bump this when the drawing changes, to redraw
const mem = new Map<number, string>();
const pending = new Map<number, Promise<string | null>>();

export const discPad = 30; // soft shadow outside the disc edge (points)

export function discImageCached(R: number): string | null {
  return mem.get(R) ?? null;
}

export function discImage(R: number): Promise<string | null> {
  const hit = mem.get(R);
  if (hit) return Promise.resolve(hit);
  const p = pending.get(R);
  if (p) return p;
  const job = build(R).finally(() => pending.delete(R));
  pending.set(R, job);
  return job;
}

async function build(R: number): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    const FS = require('expo-file-system') as typeof import('expo-file-system');
    const file = new FS.File(FS.Paths.cache, `zyx-disc-${R}-v${VER}.png`);
    if (file.exists) {
      mem.set(R, file.uri);
      return file.uri;
    }
    const t0 = Date.now();
    const { Skia, vec, TileMode } = require('@shopify/react-native-skia') as typeof import('@shopify/react-native-skia');
    const half = Math.round((R + discPad) * K);
    const N = half * 2;
    const surf = Skia.Surface.Make(N, N);
    if (!surf) return null;
    const c = surf.getCanvas();
    const C = vec(half, half);
    const r = R * K;
    const fill = (shader: ReturnType<typeof Skia.Shader.MakeRadialGradient>, rad: number) => {
      const p = Skia.Paint();
      p.setShader(shader);
      p.setAntiAlias(true);
      c.drawCircle(half, half, rad, p);
    };
    // soft shadow around the disc
    fill(Skia.Shader.MakeRadialGradient(C, half, [Skia.Color('rgba(0,0,0,0.5)'), Skia.Color('rgba(0,0,0,0.5)'), Skia.Color('rgba(0,0,0,0)')], [0, r / half, 1], TileMode.Clamp), half);
    // disc face
    fill(Skia.Shader.MakeRadialGradient(C, r, [Skia.Color('#1b1b1d'), Skia.Color('#0d0d0e'), Skia.Color('#050505')], [0, 0.7, 1], TileMode.Clamp), r);
    // grooves
    const stroke = (rad: number, w: number, col: string) => {
      const p = Skia.Paint();
      p.setStyle(1); // Stroke
      p.setStrokeWidth(w);
      p.setAntiAlias(true);
      p.setColor(Skia.Color(col));
      c.drawCircle(half, half, rad, p);
    };
    for (let rr = 0.84 * r + 4 * K; rr < r - K; rr += 3 * K) stroke(rr, K, 'rgba(255,255,255,0.035)');
    stroke(r * 0.875, r * 0.004, 'rgba(255,255,255,0.05)');
    stroke(r * 0.934, r * 0.003, 'rgba(255,255,255,0.04)');
    stroke(r - 0.5 * K, K, 'rgba(255,255,255,0.06)');
    surf.flush();
    const bytes = surf.makeImageSnapshot().encodeToBytes();
    file.create({ overwrite: true });
    await file.write(bytes);
    mem.set(R, file.uri);
    log('ui', `vinyl: drew the disc face ${N}px (${Date.now() - t0}ms, first time only)`);
    return file.uri;
  } catch (e) {
    console.warn('[discImage]', e);
    return null;
  }
}
