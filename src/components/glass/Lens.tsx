import { useContext, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { Canvas, FilterMode, MipmapMode, Picture, Skia, TileMode, type SkImage, type SkPicture } from '@shopify/react-native-skia';
import Animated, { measure, useAnimatedReaction, useAnimatedRef, useDerivedValue, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { useGlassLayer } from './GlassLayer';
import { lensPeak, type LensLook } from './materials';
import { useGlassScroll } from './scrollContext';
import { PressScaleCtx } from '../pressScale';

// The refracting part of the glass: the background image (backdrop.tsx), sampled at this glass's screen position and
// bent at the edge. Optics from quickliquid's PHYSICS.md, as on the test page: a rounded-rect glass slab whose edge rolls
// off in a circular bevel; light entering the bevel bends inward (Snell, n = 1.5), so the middle stays clear and the edge
// band shows the background pulled in from outside. Optional colour split (blue bends more) and a slight centre zoom.
const SKSL = `
uniform shader image;
uniform shader soft;
uniform float2 size;
uniform float radius;
uniform float2 origin;
uniform float bezel;
uniform float strength;
uniform float chroma;
uniform float mag;
uniform float K;
uniform float peak;
uniform float pillow;

float sdr(float2 p, float2 b, float r) {
  float2 q = abs(p) - b + float2(r);
  return length(max(q, float2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
// edge profile, normalised to 1 at its peak (the same curve as lensPeak in materials.ts, with T = 1.6 B)
float prof(float s) {
  float q = sqrt(s * (2.0 - s));
  float sig = 1.6 * (1.0 - s) / q;
  float ci = 1.0 / sqrt(1.0 + sig * sig);
  float si = sig * ci;
  float eta = 0.6666667;
  float st = eta * si;
  float ct = sqrt(max(0.0, 1.0 - st * st));
  float k = eta * ci - ct;
  return 1.6 * q * abs((k * si) / (-eta + k * ci)) / peak;
}
half4 main(float2 xy) {
  float2 c = size * 0.5;
  float2 p = xy - c;
  // 08/12 fix ("the cards look dented", Droplet on cards): the bend follows the distance to the glass's edge, and on a
  // rounded rectangle that distance has creases running in from every corner wherever the bent band is wider than the
  // corner radius — the direction of the bend flips there, so a wide band (Droplet's dome = half the card's height)
  // drew four fold lines like the back of an envelope. The bend is now measured to a rounder shape inside the glass,
  // whose corner radius is at least as wide as the band: its distance has no creases anywhere the band reaches.
  // A pill (radius = half its height) is that shape already, so pills look as before.
  float rr = max(radius, min(bezel, min(c.x, c.y)));
  float d = sdr(p, c, rr);
  float2 at = origin + xy;
  // 07/12 speed-up: most of a card is its flat middle, where the edge bend is zero — one texture read, no edge maths
  // (the middle only gets the slight centre zoom, if the look has one)
  if (-d >= bezel) {
    float2 o = mag > 1.0 ? -(p / max(c.x, c.y)) * (1.0 - 1.0 / mag) * 0.6 * strength : float2(0.0);
    return image.eval((at + o) * K);
  }
  float e = 0.75;
  float2 g = float2(sdr(p + float2(e, 0.0), c, rr) - sdr(p - float2(e, 0.0), c, rr),
                    sdr(p + float2(0.0, e), c, rr) - sdr(p - float2(0.0, e), c, rr));
  float gl = length(g);
  float2 n = gl > 0.0001 ? g / gl : float2(0.0);
  float s = clamp(-d / bezel, 0.0001, 1.0);
  float v = s >= 1.0 ? 0.0 : (pillow > 0.5 ? pow(1.0 - s, 2.2) : prof(s));
  // 09/12 fix ("the glass edge looks jagged, like 480p"): right at the rim the bend squeezes a wide strip of background
  // into a few pixels — neighbouring pixels read places far apart, and a detailed background (a photo) turned into
  // comb-like streaks and stair-steps along every glass edge. Where the squeeze is strong the band now reads a softened copy of the
  // background, blended in towards the rim: the rim is smooth, the middle of the glass is as sharp as before.
  float w = pillow > 0.5 ? pow(1.0 - s, 0.8) : smoothstep(1.0, 0.3, s);
  float2 off = -n * v * strength;
  if (mag > 1.0) { off += -(p / max(c.x, c.y)) * (1.0 - 1.0 / mag) * 0.6 * strength; }
  if (chroma > 0.0) {
    half r = image.eval((at + off * (1.0 - 0.15 * chroma)) * K).r;
    half4 m = image.eval((at + off) * K);
    half b = image.eval((at + off * (1.0 + 0.21 * chroma)) * K).b;
    return mix(half4(r, m.g, b, 1.0), soft.eval((at + off) * K), half(w));
  }
  return mix(image.eval((at + off) * K), soft.eval((at + off) * K), half(w));
}`;

let effect: ReturnType<typeof Skia.RuntimeEffect.Make> | undefined;
const getEffect = () => {
  if (effect === undefined) {
    effect = Skia.RuntimeEffect.Make(SKSL);
    if (!effect) console.warn('[glass] lens shader failed to compile');
  }
  return effect;
};
const PEAK = lensPeak(1);
export const getLensEffect = getEffect;
export const LENS_PEAK = PEAK;
// false when the shader did not compile on this device: GlassFill then draws plain blur instead of an empty lens
export const lensAvailable = () => !!getEffect();

// floating: glass that floats over other content (dock, mini player, top buttons) draws its own canvas; any other glass
// inside a tab or page hands its place to that page's GlassLayer, which draws all of them in one canvas
// soft: the same background, blurred a few points more — what the bent band reads near the rim (see the shader)
export function Lens({ image, soft, scale, radius, look, floating = false }: { image: SkImage; soft: SkImage; scale: number; radius: number; look: LensLook; floating?: boolean }) {
  const fx = getEffect();
  const layerCtx = useGlassLayer();
  const slotRef = useRef<number | null>(null);
  if (slotRef.current === null) slotRef.current = !floating && layerCtx ? layerCtx.take() : -1;
  const slot = slotRef.current;
  const layer = slot >= 0 ? layerCtx : null;
  const ref = useAnimatedRef<Animated.View>();
  // where this glass is on screen, read every frame on the UI thread (it moves while its page scrolls)
  const box = useSharedValue([0, 0, 0, 0]);
  // A screen can hold dozens of glasses (and hidden tabs keep theirs mounted), so a glass that has not moved for a
  // while only checks every 4th frame; once it moves it checks every frame again.
  // Inside a list that shares its scroll offset (GlassScroll): measure only while the list is still (measure lags during
  // a scroll) and remember the position in list coordinates; while scrolling, move by the live offset
  const scroll = useGlassScroll();
  const idle = useSharedValue(0);
  const tick = useSharedValue(0);
  const still = useSharedValue(0); // frames the list offset has not changed
  const lastS = useSharedValue(0);
  const baseY = useSharedValue(Number.NaN); // glass top in list coordinates = pageY + offset at the last good measure
  const { width: SW, height: SH } = useWindowDimensions();
  const last = useSharedValue([0, 0, 0, 0]);
  const miss = useSharedValue(0); // frames measure found nothing (glass on a hidden tab): back off
  // 07/12 speed-up (lag on a 16 Pro Max with many cards):
  //  - a glass that has not moved checks its position every 8th frame (was 4th)
  //  - a glass on a hidden tab (measure finds nothing) checked every frame forever; now it backs off to every 30th
  //  - a glass outside the screen does not update its picture, so scrolling a long list only redraws the visible cards
  const show = (x: number, y: number, w: number, h: number) => {
    'worklet';
    return y + h > -40 && y < SH + 40 && x + w > -40 && x < SW + 40;
  };
  const lwake = layerCtx?.wake; // floating glass inside a tab wakes with it too
  const seenWake = useSharedValue(-1);
  useFrameCallback(() => {
    'worklet';
    // the page this glass is on just came back on screen: look right now instead of waiting for the back-off
    if (lwake && lwake.value !== seenWake.value) {
      seenWake.value = lwake.value;
      miss.value = 0;
      idle.value = 0;
      still.value = 3;
    }
    const b = box.value;
    if (scroll) {
      const s = scroll.value;
      if (Math.abs(s - lastS.value) > 0.01) {
        lastS.value = s;
        still.value = 0;
        if (!Number.isNaN(baseY.value) && b[2] > 0) {
          const y = baseY.value - s;
          // off screen: leave the picture alone (no redraw), but keep it up to date once it comes back
          if (show(b[0], y, b[2], b[3]) || show(b[0], b[1], b[2], b[3])) box.value = [b[0], y, b[2], b[3]];
          idle.value = 0;
        }
        return;
      }
      if (still.value < 3) {
        still.value += 1;
        return; // let the layout settle before trusting measure again
      }
    }
    tick.value = (tick.value + 1) % 240;
    if (miss.value > 10 && tick.value % 30 !== 0) return;
    if (idle.value > 20 && tick.value % 8 !== 0) return;
    const m = measure(ref);
    if (!m || m.width === 0) {
      if (miss.value <= 10) miss.value += 1;
      return;
    }
    miss.value = 0;
    if (scroll) baseY.value = m.pageY + scroll.value;
    const l = last.value; // last measured place (box only follows it while the glass is on screen)
    if (Math.abs(m.pageX - l[0]) > 0.25 || Math.abs(m.pageY - l[1]) > 0.25 || m.width !== l[2] || m.height !== l[3]) {
      last.value = [m.pageX, m.pageY, m.width, m.height];
      // 09/12 fix (Song -> Feed left grey ghosts of the Song cards behind the posts): a glass that LEAVES the screen
      // in one step (Home tucks the page that is not chosen far off to the side) kept its old place, because only a
      // place on screen was taken over — so the layer went on drawing its refraction where the card had been. The
      // move out is taken over too (the layer skips a glass that is off screen); further moves off screen are not.
      if (show(m.pageX, m.pageY, m.width, m.height) || show(b[0], b[1], b[2], b[3]) || b[2] === 0) box.value = [m.pageX, m.pageY, m.width, m.height];
      idle.value = 0;
    } else if (b[0] !== l[0] || b[1] !== l[1] || b[2] !== l[2] || b[3] !== l[3]) {
      // scrolled back on screen after the picture was left behind
      if (show(l[0], l[1], l[2], l[3])) box.value = [l[0], l[1], l[2], l[3]];
      if (idle.value <= 20) idle.value += 1;
    } else if (idle.value <= 20) idle.value += 1;
  });
  const child = useMemo(() => image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None), [image]);
  const softChild = useMemo(() => soft.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None), [soft]);
  const { strength, bezel, chroma, mag } = look;
  const pillow = look.pillow ? 1 : 0;
  // layer mode: tell the layer how to draw this glass, and hand it every new place
  useEffect(() => {
    layer?.setSlot(slot, { child, soft: softChild, pillow, r: radius, strength, bezel, chroma, mag, scale });
  }, [layer, slot, child, softChild, pillow, radius, strength, bezel, chroma, mag, scale]);
  useEffect(() => () => layer?.give(slot), [layer, slot]);
  const lpos = layer?.pos;
  const ldirty = layer?.dirty;
  // 09/12 fix (a pressed card showed a bigger ghost of its glass behind it): the card shrinks under the finger but its
  // refraction is drawn by the page's layer, which only knew the card's resting size (measure does not see the press
  // animation). The picture now shrinks with the card, about its centre, by the same amount.
  const ps = useContext(PressScaleCtx);
  useAnimatedReaction(
    () => ({ b: box.value, k: ps && ps.shrink ? 1 - ps.shrink * ps.v.value : 1 }),
    ({ b, k }) => {
      if (!lpos || !ldirty) return;
      const w = b[2] * k;
      const h = b[3] * k;
      lpos.modify((a) => {
        'worklet';
        a[slot * 4] = b[0] + (b[2] - w) / 2;
        a[slot * 4 + 1] = b[1] + (b[3] - h) / 2;
        a[slot * 4 + 2] = w;
        a[slot * 4 + 3] = h;
        return a;
      }, false);
      ldirty.value = 1;
    }
  );
  const picture = useDerivedValue<SkPicture>(() => {
    const [x, y, w, h] = layer ? [0, 0, 0, 0] : box.value;
    const rec = Skia.PictureRecorder();
    const cv = rec.beginRecording(Skia.XYWHRect(0, 0, Math.max(w, 1), Math.max(h, 1)));
    if (fx && w >= 1 && h >= 1) {
      const half = Math.min(w, h) / 2;
      // cushion edge (ColorOS 17): on a small glass (a 40 pt switch, a chip) a full-size cushion covered the whole of it and
      // smeared the background into blotches — there the cushion is narrower and bends less, in step with the glass's size
      const B = Math.max(1, bezel === 'dome' ? half : Math.min(bezel, pillow ? half * 0.7 : half));
      const r = Math.min(radius, half);
      const paint = Skia.Paint();
      paint.setShader(fx.makeShaderWithChildren([w, h, r, x, y, B, pillow ? Math.min(strength, B) : strength, chroma, mag, scale, PEAK, pillow], [child, softChild]));
      cv.drawRect(Skia.XYWHRect(0, 0, w, h), paint);
    }
    return rec.finishRecordingAsPicture();
  });
  if (!fx) return null;
  if (layer) return <Animated.View ref={ref} pointerEvents="none" style={StyleSheet.absoluteFill} collapsable={false} />;
  return (
    <Animated.View ref={ref} pointerEvents="none" style={StyleSheet.absoluteFill} collapsable={false}>
      <Canvas style={StyleSheet.absoluteFill}>
        <Picture picture={picture} />
      </Canvas>
    </Animated.View>
  );
}
