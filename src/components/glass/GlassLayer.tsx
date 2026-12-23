import React, { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { Canvas, Picture, Skia, type SkPicture, type SkShader } from '@shopify/react-native-skia';
import Animated, { measure, useAnimatedRef, useAnimatedStyle, useDerivedValue, useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { getLensEffect, LENS_PEAK } from './Lens';

// ONE canvas per tab / page that draws the refraction of every card glass in it (07/12). Before, every card had its
// own Skia canvas (dozens of GPU surfaces on one screen) and its own redraw: the main reason Liquid glass lagged on a
// 16 Pro Max. Now each card glass only measures where it is and writes that into this layer; the layer redraws all of
// them in one picture, at most once per frame, and only when something moved.
// The layer sits behind the page's content, so it is only for glass IN the page (cards, rows, buttons). Floating glass
// (dock, mini player, the Live/Song/Feed bar, a page's top buttons) floats over other content and keeps its own canvas.

const LAYER_SLOTS = 48; // a glass that finds the layer full draws itself, as before

type LayerSlot = {
  child: SkShader;
  soft: SkShader; // the softened background the bent band reads near the rim
  pillow: number; // 1 = the cushion edge (ColorOS 17)
  r: number;
  strength: number;
  bezel: number | 'dome';
  chroma: number;
  mag: number;
  scale: number;
};

type LayerCtx = {
  take: () => number; // -1 = full
  give: (i: number) => void;
  setSlot: (i: number, s: LayerSlot | null) => void;
  pos: SharedValue<number[]>; // x, y, w, h per slot, in screen coordinates
  dirty: SharedValue<number>;
  wake: SharedValue<number>; // +1 each time the tab / page comes back on screen
};
const Ctx = createContext<LayerCtx | null>(null);
export const useGlassLayer = () => useContext(Ctx);

// fade / shift / awake (tabs): the tab hides its content with display: none, and a Skia canvas that comes back from
// display: none shows nothing for a frame or two (the Home ⇄ Library glitch, 07/12). So for a tab the canvas lives
// OUTSIDE the hidden view, always on screen, following the tab's own fade and slide; `awake` tells it the tab is shown.
export function GlassLayer({
  children,
  fade,
  shift,
  awake = true,
}: {
  children: React.ReactNode;
  fade?: SharedValue<number>;
  shift?: SharedValue<number>;
  awake?: boolean;
}) {
  const fx = getLensEffect();
  const { width: SW, height: SH } = useWindowDimensions();
  const ref = useAnimatedRef<Animated.View>();
  const pos = useSharedValue<number[]>(new Array(LAYER_SLOTS * 4).fill(0));
  const slots = useSharedValue<(LayerSlot | null)[]>(new Array(LAYER_SLOTS).fill(null));
  const dirty = useSharedValue(0);
  const version = useSharedValue(0);
  const wake = useSharedValue(0);
  const shown = useSharedValue(0);
  const origin = useSharedValue([0, 0]); // where the layer itself is on screen (a tab or page can be moved)
  const free = useRef<number[]>(Array.from({ length: LAYER_SLOTS }, (_, i) => LAYER_SLOTS - 1 - i));

  const ctx = useMemo<LayerCtx>(
    () => ({
      take: () => free.current.pop() ?? -1,
      give: (i) => {
        if (i < 0) return;
        pos.modify((a) => {
          'worklet';
          a[i * 4 + 2] = 0;
          return a;
        }, false);
        slots.modify((s) => {
          'worklet';
          s[i] = null;
          return s;
        });
        dirty.value = 1;
        free.current.push(i);
      },
      setSlot: (i, s) => {
        if (i < 0) return;
        slots.modify((a) => {
          'worklet';
          a[i] = s;
          return a;
        });
        dirty.value = 1;
      },
      pos,
      dirty,
      wake,
    }),
    [] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // one check per frame for the whole page: has the layer moved, or did a glass write a new place?
  useFrameCallback(() => {
    'worklet';
    const m = measure(ref);
    if (!m || m.width === 0) {
      shown.value = 0; // hidden tab
      return;
    }
    // 07/12 fix (glitch when switching Home ⇄ Library with refraction on): coming back from a hidden tab, every glass
    // in it was asleep (it had backed off to one look every 30 frames) and the canvas showed its old picture until they
    // woke up. Now the layer wakes them all on the first visible frame and redraws at once.
    if (!shown.value) {
      shown.value = 1;
      wake.value = wake.value + 1;
      dirty.value = 1;
    }
    const o = origin.value;
    if (Math.abs(m.pageX - o[0]) > 0.25 || Math.abs(m.pageY - o[1]) > 0.25) {
      origin.value = [m.pageX, m.pageY];
      dirty.value = 1;
    }
    if (dirty.value) {
      dirty.value = 0;
      version.value = version.value + 1;
    }
  });

  const picture = useDerivedValue<SkPicture>(() => {
    version.value; // the only trigger: pos is written without notifying anyone
    const a = pos.value;
    const s = slots.value;
    const [ox, oy] = origin.value;
    const rec = Skia.PictureRecorder();
    const cv = rec.beginRecording(Skia.XYWHRect(0, 0, SW, SH));
    if (fx) {
      for (let i = 0; i < LAYER_SLOTS; i++) {
        const sl = s[i];
        if (!sl) continue;
        const x = a[i * 4];
        const y = a[i * 4 + 1];
        const w = a[i * 4 + 2];
        const h = a[i * 4 + 3];
        if (w < 1 || h < 1) continue;
        if (y + h < -40 || y > SH + 40 || x + w < -40 || x > SW + 40) continue; // off screen
        const half = Math.min(w, h) / 2;
        const B = Math.max(1, sl.bezel === 'dome' ? half : Math.min(sl.bezel, sl.pillow ? half * 0.7 : half)); // small glass: a narrower cushion (Lens.tsx)
        const r = Math.min(sl.r, half);
        const paint = Skia.Paint();
        paint.setShader(fx.makeShaderWithChildren([w, h, r, x, y, B, sl.pillow ? Math.min(sl.strength, B) : sl.strength, sl.chroma, sl.mag, sl.scale, LENS_PEAK, sl.pillow], [sl.child, sl.soft]));
        cv.save();
        cv.translate(x - ox, y - oy);
        cv.drawRRect(Skia.RRectXY(Skia.XYWHRect(0, 0, w, h), r, r), paint);
        cv.restore();
      }
    }
    return rec.finishRecordingAsPicture();
  });

  useEffect(() => {
    if (!awake) return;
    wake.value = wake.value + 1;
    dirty.value = 1;
  }, [awake]); // eslint-disable-line react-hooks/exhaustive-deps
  const follow = useAnimatedStyle(() =>
    fade || shift ? { opacity: fade ? fade.value : 1, transform: [{ translateX: shift ? shift.value : 0 }] } : {}
  );

  if (!fx) return <>{children}</>;
  return (
    <Ctx.Provider value={ctx}>
      <Animated.View ref={ref} pointerEvents="none" style={[StyleSheet.absoluteFill, follow]} collapsable={false}>
        <Canvas style={StyleSheet.absoluteFill}>
          <Picture picture={picture} />
        </Canvas>
      </Animated.View>
      {children}
    </Ctx.Provider>
  );
}
