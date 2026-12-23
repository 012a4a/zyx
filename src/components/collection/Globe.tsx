// My Collection's globe (10/12/2026). One flat picture of the whole surface (globeTexture.ts) is bent over a globe by a
// shader: for each pixel, how far it is from the screen centre gives an angle on the globe, and that angle gives the
// point of the flat picture to show. The surface wraps both ways, so dragging never reaches an edge. The view is always
// the close one: the globe fills the screen and only its soft bulge shows.
// Everything that moves (position, zoom, the glow on a card) is a shared value read on the UI thread; React does not
// re-render while the globe is dragged.
import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { useScreenSize } from '../ScreenSize';
import { Canvas, FilterMode, MipmapMode, Picture, Skia, TileMode, type SkImage, type SkPicture } from '@shopify/react-native-skia';
import Animated, { Easing, cancelAnimation, useDerivedValue, useFrameCallback, useSharedValue, withDelay, withSequence, withTiming, type SharedValue } from 'react-native-reanimated';
import { GestureDetector, usePanGesture, useLongPressGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { PLACES, PLACE_GAP, SURF_H, SURF_W } from '../../data/collection';
import { TEX_SCALE } from './globeTexture';

const SKSL = `
uniform shader tex;
uniform float2 res;
uniform float2 cam;
uniform float2 size;
uniform float R;
uniform float zoom;
uniform float ts;
uniform float pickOn;
uniform float4 pickR;
uniform float4 fxR[4];
uniform float2 fxV[4];
float2 near(float2 q, float2 c) { return mod(q - c + size * 0.5, size) - size * 0.5; }
half4 main(float2 xy) {
  float2 p = (xy - res * 0.5) / zoom;
  float r = length(p);
  float3 bg = float3(0.027, 0.024, 0.043);
  if (r >= R) return half4(bg, 1.0);
  float th = asin(r / R);
  float d = R * th;
  float2 q = cam;
  if (r > 0.001) q += p / r * d;
  q = mod(q, size);
  // cards that are being filled: each rises (drawn a little larger, with a shadow around it), fades to a soft veil
  // while its content changes underneath, then clears and sinks back
  float2 qs = q;
  float veil = 0.0;
  float lift = 0.0;
  float shade = 1.0;
  for (int i = 0; i < 4; i++) {
    float l = fxV[i].x;
    if (l <= 0.001 && fxV[i].y <= 0.001) continue;
    float2 dd = near(q, fxR[i].xy);
    float s = 1.0 + 0.09 * l;
    float rad = fxR[i].z * 0.22 * s;
    float2 e = abs(dd) - fxR[i].zw * s + rad;
    float sd = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0) - rad;
    if (sd <= 0.0) { qs = fxR[i].xy + dd / s; veil = fxV[i].y; lift = l; }
    else { shade *= 1.0 - 0.5 * l * (1.0 - smoothstep(0.0, 18.0, sd)); }
  }
  float3 col = tex.eval(mod(qs, size) * ts).rgb;
  col = mix(col, float3(0.6, 0.58, 0.68), veil);
  col *= shade * (1.0 + 0.12 * lift);
  float2 b = abs(near(q, pickR.xy));
  float m = max(b.x - pickR.z, b.y - pickR.w);
  col = mix(col, float3(1.0), pickOn * smoothstep(-7.0, -3.0, m) * (1.0 - smoothstep(-1.0, 2.0, m)));
  col *= mix(0.16, 1.0, pow(cos(th), 1.15));
  col += 0.06 * pow(max(0.0, 1.0 - length(p - float2(-0.28, -0.34) * R) / (R * 0.9)), 2.0);
  col = mix(bg, col, smoothstep(R, R * 0.93, r));
  return half4(col, 1.0);
}`;
let effect: ReturnType<typeof Skia.RuntimeEffect.Make> | undefined;
const fx = () => (effect === undefined ? (effect = Skia.RuntimeEffect.Make(SKSL)) : effect);

// place rectangles as flat numbers for the worklets: x, y, w, h per place
const RECTS = PLACES.flatMap((p) => [p.x, p.y, p.w, p.h]);
const N = PLACES.length;
const ZMIN = 0.85;
const ZMAX = 1.9;

export type GlobeHandle = {
  // glide so that this place sits in the middle of the screen; `lift` (points) puts it that much above the middle
  face: (place: number, done?: () => void, lift?: number) => void;
  // the place, among `free`, closest to what the user is looking at (`lift` points above the middle of the screen)
  nearest: (free: number[], lift?: number) => number;
  // a card being filled: it rises and fades to a veil ...
  raise: (place: number) => void;
  // ... and once its new content is in the picture, the veil clears and it sinks back
  settle: (place: number) => void;
  // a short rise and fall, for a card that just changed (a swap in Edit)
  pop: (place: number) => void;
};

// size: the canvas's own size when it is not the page's (My Collection sideways reaches under the notch strip and the
// dock column, 10/12)
type Props = { image: SkImage | null; picked: number | null; onTap: (place: number) => void; onHold?: (place: number) => void; size?: { width: number; height: number } };

export const Globe = forwardRef<GlobeHandle, Props>(function Globe({ image, picked, onTap, onHold, size }, ref) {
  // the page's own size (10/12): sideways the page is narrower than the window (notch strip + dock column), and the
  // globe's centre and taps are measured in the page
  const page = useScreenSize();
  const { width: W, height: H } = size ?? page;
  const R = Math.max(W, H) * 0.64;
  const camX = useSharedValue(SURF_W / 2);
  const camY = useSharedValue(SURF_H / 2);
  const vx = useSharedValue(14); // points per second; a slow drift when nobody touches the globe
  const vy = useSharedValue(4);
  const zoom = useSharedValue(1);
  const touching = useSharedValue(false);
  const gliding = useSharedValue(false);
  const idleAt = useSharedValue(0);
  const now = useSharedValue(0); // the last frame's time, for worklets that need "now"
  // up to four cards can be mid-change at once (several songs picked in a row); each slot: place, rise, veil
  const fxAt = useSharedValue<number[]>([-1, -1, -1, -1]);
  const l0 = useSharedValue(0);
  const l1 = useSharedValue(0);
  const l2 = useSharedValue(0);
  const l3 = useSharedValue(0);
  const v0 = useSharedValue(0);
  const v1 = useSharedValue(0);
  const v2 = useSharedValue(0);
  const v3 = useSharedValue(0);
  const lifts: SharedValue<number>[] = [l0, l1, l2, l3];
  const veils: SharedValue<number>[] = [v0, v1, v2, v3];
  const nextSlot = useRef(0);
  const slotOf = (place: number, take: boolean) => {
    const cur = fxAt.value.indexOf(place);
    if (cur >= 0 || !take) return cur;
    const k = nextSlot.current;
    nextSlot.current = (k + 1) % 4;
    const at = fxAt.value.slice();
    at[k] = place;
    fxAt.value = at;
    return k;
  };

  const child = useMemo(() => image?.makeShaderOptions(TileMode.Repeat, TileMode.Repeat, FilterMode.Linear, MipmapMode.None) ?? null, [image]);
  const eff = fx();

  useImperativeHandle(ref, () => ({
    face: (place, done, lift = 0) => {
      const p = PLACES[place];
      if (!p) return;
      const wrap = (d: number, m: number) => (((d % m) + m * 1.5) % m) - m / 2;
      const cfg = { duration: 900, easing: Easing.inOut(Easing.cubic) };
      vx.value = 0;
      vy.value = 0;
      gliding.value = true;
      camX.value = withTiming(camX.value + wrap(p.cx - camX.value, SURF_W), cfg);
      camY.value = withTiming(camY.value + wrap(p.cy + lift / zoom.value - camY.value, SURF_H), cfg, (fin) => {
        'worklet';
        gliding.value = false;
        if (fin && done) scheduleOnRN(done);
      });
    },
    nearest: (free, lift = 0) => {
      const wrap = (d: number, m: number) => (((d % m) + m * 1.5) % m) - m / 2;
      const vx0 = camX.value;
      const vy0 = camY.value - lift / zoom.value;
      let best = -1;
      let bestD = Infinity;
      for (const i of free) {
        const p = PLACES[i];
        const d = Math.hypot(wrap(p.cx - vx0, SURF_W), wrap(p.cy - vy0, SURF_H));
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    },
    raise: (place) => {
      const k = slotOf(place, true);
      const cfg = { duration: 320, easing: Easing.out(Easing.cubic) };
      lifts[k].value = withTiming(1, cfg);
      veils[k].value = withTiming(1, cfg);
    },
    settle: (place) => {
      const k = slotOf(place, false);
      if (k < 0) return;
      veils[k].value = withTiming(0, { duration: 520, easing: Easing.inOut(Easing.cubic) });
      lifts[k].value = withDelay(380, withTiming(0, { duration: 460, easing: Easing.inOut(Easing.cubic) }));
    },
    pop: (place) => {
      const k = slotOf(place, true);
      veils[k].value = 0;
      lifts[k].value = withSequence(withTiming(1, { duration: 200, easing: Easing.out(Easing.cubic) }), withTiming(0, { duration: 420, easing: Easing.inOut(Easing.cubic) }));
    },
  }));

  // inertia after a drag, then a slow drift once the globe has been left alone for a few seconds
  useFrameCallback((f) => {
    'worklet';
    now.value = f.timestamp;
    if (touching.value || gliding.value) return;
    const dt = Math.min(0.05, (f.timeSincePreviousFrame ?? 16) / 1000);
    const sp = Math.hypot(vx.value, vy.value);
    if (sp > 16) {
      const k = Math.pow(0.05, dt); // loses 95% of its speed each second
      vx.value *= k;
      vy.value *= k;
    } else if (f.timestamp - idleAt.value > 5000) {
      vx.value += (14 - vx.value) * Math.min(1, dt * 2);
      vy.value += (4 - vy.value) * Math.min(1, dt * 2);
    } else {
      vx.value *= Math.pow(0.02, dt);
      vy.value *= Math.pow(0.02, dt);
    }
    camX.value += vx.value * dt;
    camY.value += vy.value * dt;
  });

  const pan = usePanGesture({
    minDistance: 6,
    hitSlop: { left: -30 }, // the left edge belongs to the swipe-back gesture
    onActivate: () => {
      'worklet';
      cancelAnimation(camX);
      cancelAnimation(camY);
      gliding.value = false;
      touching.value = true;
      vx.value = 0;
      vy.value = 0;
    },
    onUpdate: (e) => {
      'worklet';
      camX.value -= e.changeX / zoom.value;
      camY.value -= e.changeY / zoom.value;
    },
    onDeactivate: (e) => {
      'worklet';
      vx.value = -e.velocityX / zoom.value;
      vy.value = -e.velocityY / zoom.value;
    },
    onFinalize: () => {
      'worklet';
      touching.value = false;
      idleAt.value = now.value;
    },
  });
  const pinch = usePinchGesture({
    onUpdate: (e) => {
      'worklet';
      const k = e.scaleChange;
      if (!isFinite(k) || k <= 0) return;
      zoom.value = Math.max(ZMIN, Math.min(ZMAX, zoom.value * k));
    },
  });
  // a tap: the same bend as the shader, backwards, to find which place is under the finger
  const placeAt = (ex: number, ey: number) => {
    'worklet';
    const x = (ex - W / 2) / zoom.value;
    const y = (ey - H / 2) / zoom.value;
    const r = Math.hypot(x, y);
    if (r >= R) return -1;
    const d = R * Math.asin(r / R);
    const k = r > 0.001 ? d / r : 0;
    const qx = (((camX.value + x * k) % SURF_W) + SURF_W) % SURF_W;
    const qy = (((camY.value + y * k) % SURF_H) + SURF_H) % SURF_H;
    for (let i = 0; i < N; i++) {
      const px = RECTS[i * 4];
      const py = RECTS[i * 4 + 1];
      const pw = RECTS[i * 4 + 2];
      const ph = RECTS[i * 4 + 3];
      if (qx < px || qx >= px + pw) continue;
      if ((qy >= py && qy < py + ph) || (qy + SURF_H >= py && qy + SURF_H < py + ph)) return i;
    }
    return -1;
  };
  const stopAt = () => {
    'worklet';
    cancelAnimation(camX);
    cancelAnimation(camY);
    vx.value = 0;
    vy.value = 0;
    idleAt.value = now.value;
  };
  // shorter than the hold below, so one press is never both a tap and a hold
  const tap = useTapGesture({
    maxDistance: 10,
    maxDuration: 350,
    onDeactivate: (e) => {
      'worklet';
      if (e.canceled) return;
      const i = placeAt(e.x, e.y);
      if (i < 0) return;
      stopAt();
      scheduleOnRN(onTap, i);
    },
  });
  // holding a card (10/12): a playlist opens as a list of its songs
  const hold = useLongPressGesture({
    minDuration: 420,
    maxDistance: 10,
    onActivate: (e) => {
      'worklet';
      if (!onHold) return;
      const i = placeAt(e.x, e.y);
      if (i < 0) return;
      stopAt();
      scheduleOnRN(onHold, i);
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch, tap, hold);

  const pickedAt = picked ?? -1;
  const picture = useDerivedValue<SkPicture>(() => {
    const rec = Skia.PictureRecorder();
    const cv = rec.beginRecording(Skia.XYWHRect(0, 0, W, H));
    if (eff && child) {
      const rectOf = (i: number) => {
        if (i < 0) return [0, 0, 0, 0];
        const cx = RECTS[i * 4] + RECTS[i * 4 + 2] / 2;
        const cy = (RECTS[i * 4 + 1] + RECTS[i * 4 + 3] / 2) % SURF_H;
        return [cx, cy, (RECTS[i * 4 + 2] - PLACE_GAP) / 2, (RECTS[i * 4 + 3] - PLACE_GAP) / 2];
      };
      const kr = rectOf(pickedAt);
      const at = fxAt.value;
      const cx = ((camX.value % SURF_W) + SURF_W) % SURF_W;
      const cy = ((camY.value % SURF_H) + SURF_H) % SURF_H;
      const paint = Skia.Paint();
      paint.setShader(eff.makeShaderWithChildren([W, H, cx, cy, SURF_W, SURF_H, R, zoom.value, TEX_SCALE, pickedAt >= 0 ? 1 : 0, kr[0], kr[1], kr[2], kr[3], ...rectOf(at[0]), ...rectOf(at[1]), ...rectOf(at[2]), ...rectOf(at[3]), l0.value, v0.value, l1.value, v1.value, l2.value, v2.value, l3.value, v3.value], [child]));
      cv.drawRect(Skia.XYWHRect(0, 0, W, H), paint);
    }
    return rec.finishRecordingAsPicture();
  });

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={StyleSheet.absoluteFill} collapsable={false}>
        <Canvas style={StyleSheet.absoluteFill}>
          <Picture picture={picture} />
        </Canvas>
      </Animated.View>
    </GestureDetector>
  );
});
