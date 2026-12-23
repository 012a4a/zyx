import React, { useMemo } from 'react';
import { Image, Platform, View } from 'react-native';

// Icons drawn with Skia but shown as a plain IMAGE (drawn once to PNG, remembered for reuse).
// Why: a Skia canvas (<Canvas>) is its own GPU layer — when the player screen is "snapshotted" to zoom in / out
// smoothly (shouldRasterizeIOS), Skia canvases are NOT captured → play, seek, repeat, lyrics buttons vanish
// while the player opens. Plain images are captured normally and look identical to Skia.
const skia = Platform.OS === 'web' ? null : (require('@shopify/react-native-skia') as typeof import('@shopify/react-native-skia'));

// clear: draw with an "eraser" (punch a transparent hole) — e.g. a note cut out of a solid shape
export type VectorOp =
  | { d: string; fill?: boolean; stroke?: number; round?: boolean; clear?: boolean } // round: rounded joins / caps
  | { circle: [number, number, number]; stroke?: number; clear?: boolean }; // stroke: hollow ring instead of solid

const cache = new Map<string, string>();

// Draw the icon in SOLID WHITE once per (shape, size); the real color is tinted at display (Image tintColor) and transparency
// set with opacity. Before, each color was drawn + PNG-encoded on the JS thread: a theme change (new accent) redrew every icon at
// once → JS thread stalled. Solid drawing also keeps overlapping strokes seamless
function render(ops: VectorOp[], box: number, px: number): string | null {
  if (!skia) return null;
  const key = `${px}|${box}|${JSON.stringify(ops)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const { Skia, PaintStyle, StrokeJoin, StrokeCap, BlendMode } = skia;
    const surface = Skia.Surface.Make(px, px);
    if (!surface) return null;
    const c = surface.getCanvas();
    c.scale(px / box, px / box);
    const col = Skia.Color('#FFFFFF');
    for (const op of ops) {
      const paint = Skia.Paint();
      paint.setAntiAlias(true);
      paint.setColor(col);
      if (op.clear) paint.setBlendMode(BlendMode.Clear);
      if ('circle' in op) {
        if (op.stroke) {
          paint.setStyle(PaintStyle.Stroke);
          paint.setStrokeWidth(op.stroke);
        }
        c.drawCircle(op.circle[0], op.circle[1], op.circle[2], paint);
        continue;
      }
      const path = Skia.Path.MakeFromSVGString(op.d);
      if (!path) continue;
      if (op.fill) c.drawPath(path, paint);
      if (op.stroke) {
        const s = Skia.Paint();
        s.setAntiAlias(true);
        s.setColor(col);
        if (op.clear) s.setBlendMode(BlendMode.Clear);
        s.setStyle(PaintStyle.Stroke);
        s.setStrokeWidth(op.stroke);
        if (op.round !== false) {
          s.setStrokeJoin(StrokeJoin.Round);
          s.setStrokeCap(StrokeCap.Round);
        }
        c.drawPath(path, s);
      }
    }
    surface.flush();
    const uri = `data:image/png;base64,${surface.makeImageSnapshot().encodeToBase64()}`;
    cache.set(key, uri);
    return uri;
  } catch (e) {
    console.warn('[icon]', e);
    return null;
  }
}

// ops are in a box × box coordinate system (default = size), shown at exactly size × size points
export function VectorIcon({ ops, size, color, box = size, fallback }: { ops: VectorOp[]; size: number; color: string; box?: number; fallback?: React.ReactNode }) {
  const scale = Platform.OS === 'web' ? 1 : Math.min(3, Math.max(2, Math.ceil((require('react-native').PixelRatio as typeof import('react-native').PixelRatio).get())));
  const uri = useMemo(() => render(ops, box, Math.round(size * scale)), [ops, box, size, scale]);
  // color → (solid color, opacity)
  const tint = useMemo(() => {
    if (!skia) return { c: color, a: 1 };
    const f = skia.Skia.Color(color);
    const to = (v: number) => Math.round(v * 255);
    return { c: `rgb(${to(f[0])},${to(f[1])},${to(f[2])})`, a: f[3] };
  }, [color]);
  if (!uri) return <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>{fallback}</View>;
  return <Image source={{ uri }} style={{ width: size, height: size, tintColor: tint.c, opacity: tint.a }} fadeDuration={0} />;
}
