import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { hapticSnap } from './haptics';
import { beginMotion, endMotion } from './JankMonitor';
import { BlurView } from './kit/Blur';
import Animated, { Easing, interpolate, makeMutable, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { usePlayerPick } from '../player/PlayerProvider';
import { SmartImage } from './Cover';
import { ArtSlab, GlassInside, NoLens, glassShadow as liftShadow } from './Glass';
import { Freeze } from './Freeze';
import { useTheme } from '../theme/ThemeProvider';
import { useScreenSize } from './ScreenSize';

export type Rect = {
  x: number; y: number; w: number; h: number; r: number;
  slab?: boolean; // the starting point is a glass-block bubble
  // sized: the player frame really shrinks / grows to exactly this frame, and the effect layer vanishes RIGHT when the shrink finishes
  // (the real button sitting exactly there shows instead) — by default only on for a flat pill (width > 2.2× height)
  sized?: boolean;
  // fade: at the end of shrinking, the effect layer (plain cover) fades out revealing the real button below (bubble with a metal rim)
  // instead of vanishing abruptly — the two line up exactly so you only see the rim "fade in" on the image, never two images
  fade?: boolean;
  // The player frame grows from (x,y,w,h,r) — e.g. the whole mini player pill; while the cover flies separately from this small image cell (if any)
  art?: { x: number; y: number; w: number; h: number; r: number };
}; // slab: the starting point is a glass-block bubble

// Where the player was opened from (the album image on the mini player or the dock's Player item).
// The tap spot is written here before the tab change, and the effect reads it to know where to zoom from.
export const playerOrigin: {
  current: Rect | null;
  // The mini player registers this so on close it re-measures the album image at its current spot
  measureLive?: (cb: (r: Rect | null) => void) => void;
} = { current: null };

// Player openness (0 = mini player, 1 = full), shared with the background blur layer behind (BackdropBlur in App)
export const playerProgress = makeMutable(0);
// 1 = temporarily remove the (closed) player screen from the frame — when a theme change snapshots the screen (ThemeTransition):
// a closed player is only transparent (opacity 0) but still there, so the snapshot has to draw it too (big cover, Skia smoke, frosted glass...) → very slow
export const playerShotHide = makeMutable(0);
// VINYL player in use (on = 1): where the disc label is (top-left x, y + diameter d, in screen coordinates when
// the player is fully open) and its current rotation. The cover flies to land exactly on the label: shrinks into a circle, rotates to match, then fades
// to reveal the real label below. VinylPlayer writes these numbers (UI thread); 0 = normal player → the image lands as a square at the top
export const vinylArt = { on: makeMutable(0) };
// Rect.fade: the effect layer fades out over p 0.08 → 0 (by then the player is almost exactly the button frame, a few points off)
export const FADE_LAND = 0.08;

// Wake the player screen BEFORE opening: as soon as a finger touches the bubble (before lifting), the sleeping player screen is redrawn
// right away (still hidden), so by the time the finger lifts it's ready — no more growing out with missing buttons that only show after the zoom
let warmHook: (() => void) | null = null;
export function prewarmPlayer() {
  warmHook?.();
}

type CloseCfg = Parameters<typeof usePanGesture>[0];
type Ctx = {
  reportCover: (r: Rect) => void; // no longer used, kept so old files don't break
  closeCfg: CloseCfg | null; // swipe-down-to-exit gesture config (each <CloseZone> creates its own gesture from this)
  // true while zooming in / out (or swiping down): the player screen should pause all motion inside
  moving: boolean;
  // false once the player is fully closed (hidden): the player screen should stop everything running continuously
  active: boolean;
};
const TransitionContext = createContext<Ctx>({ reportCover: () => {}, closeCfg: null, moving: false, active: true });
export const usePlayerTransition = () => useContext(TransitionContext);

// Area that allows swiping down to shrink the player (grab bar, cover, empty space...). The gesture runs on the UI thread:
// the player follows the finger 1:1 even while JS is busy
// waitFor: child gestures that need priority (e.g. dragging the vinyl progress bar): swipe-down-to-shrink waits for them to fail first
export function CloseZone({ children, waitFor }: { children: React.ReactElement; waitFor?: ReturnType<typeof usePanGesture> }) {
  const { closeCfg } = useContext(TransitionContext);
  const cfg = useMemo(() => (closeCfg ? (waitFor ? { ...closeCfg, requireToFail: waitFor } : closeCfg) : { enabled: false }), [closeCfg, waitFor]);
  const g = usePanGesture(cfg);
  return <GestureDetector gesture={g}>{children}</GestureDetector>;
}

// Grows like a floating window bubble (Xiaomi / OPPO): spring with a slight settle at the end
const SPRING = { damping: 24, stiffness: 210, mass: 1, overshootClamping: true }; // no overshoot past the target

// Opening the player like opening an iPhone app: a rounded cell from the album image zooms out to fill the screen.
// The whole player screen is scaled down evenly inside that cell (no distortion), the cell only clips the excess at the bottom.
// At first the cell shows the album image, which fades to reveal the player screen; closing runs it in reverse.
export function PlayerTransition({ open, onClose, onClosed, onOpened, onReopen, children }: { open: boolean; onClose: () => void; onClosed?: () => void; onOpened?: () => void; onReopen?: () => void; children: React.ReactNode }) {
  const reduced = useReducedMotion(); // "Reduce Motion": the player only fades in / out, no zoom from the bubble
  const { width: W, height: H } = useScreenSize();
  const { track } = usePlayerPick('track');
  const light = useTheme().theme.colors.glassTint !== 'dark';
  const [mounted, setMountedState] = useState(open);
  const mountedRef = useRef(open);
  const openRef = useRef(open);
  openRef.current = open;
  const setMounted = useCallback((v: boolean) => {
    mountedRef.current = v;
    setMountedState(v);
  }, []);
  // Only remove the player from the screen if it's still closed when the close animation finishes
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  // Shrink finished (the flying album image is exactly in place, at the right size and corner radius of the bubble):
  //  1. tell App to show the real bubble again, RIGHT UNDER the flying album image (the two line up exactly)
  //  2. wait a few frames for the real bubble to draw before removing the flying image
  // → the eye only sees one shape shrinking in one go then staying still.
  // (Before, the bubble was shown early while the flying image was still bigger → the bubble popped out first, off position)
  const unmountTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishClose = useCallback(() => {
    if (openRef.current || !mountedRef.current || unmountTimer.current) return;
    endMotion('collapsed');
    onClosedRef.current?.();
    unmountTimer.current = setTimeout(() => {
      unmountTimer.current = null;
      if (!openRef.current) setMounted(false);
    }, 600); // remove fully after a beat (the transition layer already hid itself on the UI thread), to avoid covering the dock / mini player right as they reappear
  }, [setMounted]);
  useEffect(() => () => {
    if (unmountTimer.current) clearTimeout(unmountTimer.current);
  }, []);

  const p = playerProgress; // 0 = mini player, 1 = full player
  const first = useRef(true);
  if (first.current) {
    first.current = false;
    p.value = open ? 1 : 0;
  }
  const ox = useSharedValue(0), oy = useSharedValue(0), ow = useSharedValue(1), oh = useSharedValue(1), or = useSharedValue(0);
  // start cell of the flying cover (defaults to the player frame)
  const sized = useSharedValue(0); // 1 = the frame really changes size (starting from a flat pill)
  const fadeSV = useSharedValue(0); // 1 = fade out at the end (see Rect.fade)
  const liveSV = useSharedValue(0); // 1 = player opening / shrinking back (mounted); 0 = hidden and waiting (including while warming up)
  const ax = useSharedValue(0), ay = useSharedValue(0), aw = useSharedValue(1), ar = useSharedValue(0);

  const openSize = useRef({ W, H }); // screen size when the player opened
  const hRef = useRef(H);
  hRef.current = H;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const reportCover = useCallback(() => {}, []);
  const frozenRef = useRef(false); // for the motion log: whether the player screen was asleep on open
  const warmRef = useRef(false);
  // During the transition, the whole player screen is "snapshotted" into one image (rasterize) and that image is just zoomed in / out.
  // Otherwise every frame the device redraws everything: the cover with a faded edge (mask), glowing text, blurred background...
  // inside a rounded frame that's changing size → dropped frames
  const [moving, setMoving] = useState(open);
  const onOpenedRef = useRef(onOpened);
  onOpenedRef.current = onOpened;
  const stopMoving = useCallback(() => {
    endMotion(openRef.current ? '' : 'released → springs back open');
    setMoving(false);
    if (openRef.current) onOpenedRef.current?.(); // fully zoomed in
  }, []);

  useEffect(() => {
    if (open) {
      // Waiting to remove the flying image but opening again: cancel the removal, the player stays on screen intact
      if (unmountTimer.current) {
        clearTimeout(unmountTimer.current);
        unmountTimer.current = null;
      }
      flung.value = 0; // reopened mid swipe-shrink: the next close must run normally
      let justMounted = false;
      let from = '';
      if (!mountedRef.current) {
        justMounted = true;
        // Reduce Motion: the "starting point" is the whole screen → no zoom / move, only a fade
        const o = reduced ? { x: 0, y: 0, w: W, h: H, r: 0 } : playerOrigin.current ?? { x: W / 2 - 24, y: H - 120, w: 48, h: 48, r: 24 };
        artOff.value = reduced ? 1 : 0;
        ox.value = o.x; oy.value = o.y; ow.value = o.w; oh.value = o.h; or.value = o.r;
        const a = (o as Rect).art ?? o;
        ax.value = a.x; ay.value = a.y; aw.value = a.w; ar.value = a.r;
        const isSized = o.sized ?? (o.h > 0 && o.w / o.h > 2.2);
        sized.value = isSized ? 1 : 0;
        fadeSV.value = isSized && o.fade ? 1 : 0;
        // Log real numbers: reading motion values right after assigning them, the JS thread still returns the old numbers ("bubble 1×1")
        from = `${o.h > 0 && o.w / o.h > 2.2 ? 'from the mini player' : isSized ? 'from the Seas dock bubble' : 'from the bubble'} ${Math.round(o.w)}×${Math.round(o.h)}`;
        p.value = 0;
        flung.value = 0;
        openSize.current = { W, H };
        setMounted(true);
      }
      setMoving(true);
      beginMotion('open player', `${justMounted ? from : 'reopened before it finished unmounting'}${frozenRef.current && !warmRef.current ? ', player screen was asleep (must redraw)' : ''}`);
      p.value = withSpring(1, SPRING, (done) => {
        if (done) runOnJS(stopMoving)();
      });
      // Safety net: if the open animation for some reason never reports done, still turn off the "transitioning" state.
      // (Stuck in this state, the player screen stays snapshotted forever → frozen lyrics, everything heavier)
      const id = setTimeout(stopMoving, 900);
      return () => clearTimeout(id);
    } else if (mountedRef.current) {
      setMoving(true);
      if (!flung.value) beginMotion('close player', sized.value ? 'to the mini player' : 'to the bubble');
      // The screen rotated while the player was open (portrait ↔ landscape): the bubble's old spot is no longer right,
      // shrink back to the bubble's new spot (computed from geometry, not measured, so it's never wrong)
      const os = openSize.current;
      const o = playerOrigin.current;
      if (o && (Math.abs(os.W - W) > 1 || Math.abs(os.H - H) > 1)) {
        ox.value = o.x; oy.value = o.y; ow.value = o.w; oh.value = o.h; or.value = o.r;
        const a = (o as Rect).art ?? o;
        ax.value = a.x; ay.value = a.y; aw.value = a.w; ar.value = a.r;
      }
      // Shrink immediately (don't wait to measure the mini player): even if the JS thread is busy the animation runs on the UI thread
      // A curve that reaches the target decisively (no slow crawl at the end): before, the last part dragged on, the album image stayed a bit bigger
      // than the bubble and then "popped" into the bubble
      // A swipe-down release already shrinks back with a spring carrying the swipe momentum (see closeCfg) → don't restart it here
      if (!flung.value)
        p.value = withTiming(0, { duration: 360, easing: Easing.bezier(0.3, 0, 0.15, 1) }, (done) => {
          if (done) runOnJS(finishClose)();
        });
      // Shrink back exactly to where it opened from (the mini player's album image when tapped). DON'T re-measure on close: the mini player
      // has just reappeared and is still animating (detaching from the dock, shrinking into a bubble...) so measurements are wrong
      // → the album image flies elsewhere, two images at once. While the player is open the mini player can't move
      // Safety net: if for some reason the animation never reports done, still remove the player
      const id = setTimeout(finishClose, 900);
      return () => clearTimeout(id);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Swipe down to exit (on the UI thread): the player shrinks back as far as the finger drags.
  // Release: a quick flick OR dragging far enough closes it — the player shrinks back with a spring taking the exact finger velocity at release
  // (hard swipes shrink fast, gentle ones slow, no hitch on release); not far enough springs back open, also with momentum
  const flung = useSharedValue(0); // 1 = shrinking back from a swipe
  const artOff = useSharedValue(0); // 1 = reduce motion: no flying image
  const hV = useSharedValue(H);
  useEffect(() => {
    hV.value = H;
  }, [H]); // eslint-disable-line react-hooks/exhaustive-deps
  const startDrag = useCallback(() => {
    setMoving(true);
    beginMotion('swipe player down');
  }, []);
  const requestClose = useCallback(() => onCloseRef.current(), []);
  const closeCfg = useMemo<CloseCfg>(
    () => ({
      activeOffsetY: 8,
      failOffsetX: [-24, 24],
      onActivate: () => {
        'worklet';
        scheduleOnRN(startDrag);
      },
      onUpdate: (e) => {
        'worklet';
        const t = e.translationY;
        // dragging up past the top: resist (rubber band), don't fling the player up
        p.value = t >= 0 ? 1 - Math.min(1, t / (hV.value * 0.9)) : 1;
      },
      onDeactivate: (e) => {
        'worklet';
        const dist = hV.value * 0.9;
        const v = -e.velocityY / dist; // openness velocity (1/second)
        if (e.translationY > 120 || e.velocityY > 900) {
          flung.value = 1;
          p.value = withSpring(0, { duration: 380, dampingRatio: 1, velocity: v, overshootClamping: true }, (done) => {
            if (done) scheduleOnRN(finishClose);
          });
          scheduleOnRN(hapticSnap);
          scheduleOnRN(requestClose);
        } else
          p.value = withSpring(1, { duration: 400, dampingRatio: 0.8, velocity: v, overshootClamping: true }, (done) => {
            if (done) scheduleOnRN(stopMoving);
          });
      },
    }),
    [] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Corner radius (in real screen pixels) at each moment.
  // Round bubble: near the bubble the radius = half the flying image's side (always a circle), farther away it shifts
  // to the normal radius. Otherwise the flying image looks like a rounded square that only "pops" into a circle at the end
  const radiusAt = (pv: number) => {
    'worklet';
    const base = interpolate(pv, [0, 0.97, 1], [or.value, 48, 0], 'clamp');
    const round = or.value >= ow.value / 2 - 0.5;
    if (!round) return base;
    const size = interpolate(pv, [0, 1], [ow.value, W]); // side of the flying album image
    const t = interpolate(pv, [0, 0.35], [0, 1], 'clamp');
    return (size / 2) * (1 - t) + base * t;
  };
  // (must come AFTER radiusAt: the animation function captures variables at declaration, calling before they exist crashes the app)
  // Corner radius of the flying cover: from the small image cell's radius to the big image's
  const artRadiusAt = (pv: number) => {
    'worklet';
    if (ar.value === or.value && aw.value === ow.value) return radiusAt(pv);
    return interpolate(pv, [0, 0.97, 1], [ar.value, 48, 0], 'clamp');
  };


  // Window cell: from the mini player's album image frame growing to full screen
  // Window cell: from the mini player's album image frame growing to full screen.
  // ONLY uses transform (translate + scale), never changes left/top/width/height: changing size forces a layout
  // every frame (very heavy), while transforms are done by the GPU → player open / close is much smoother.
  //  - the window cell is a W×H frame scaled horizontally by sw and vertically by sh (two different ratios) to become exactly
  //    the rectangle to clip
  //  - inside it counter-scales vertically (sw / sh) so the player screen shrinks evenly, no distortion
  const win = useAnimatedStyle(() => {
    // Fully open: frame = 100% of the screen, not the W×H numbers from JS. On rotation, iOS changes the screen size right away but W×H in JS
    // waits for a render (~100–200 ms) → before, the player frame was still the old PORTRAIT frame in LANDSCAPE: the top half rotated first,
    // the bottom half showed the dock + Home background, then a jerk before the full landscape player appeared
    if (p.value >= 0.999) return { width: '100%', height: '100%', borderRadius: 0, transform: [{ translateX: 0 }, { translateY: 0 }, { scaleX: 1 }, { scaleY: 1 }] };
    const sw = interpolate(p.value, [0, 1], [ow.value / W, 1]);
    const sh = interpolate(p.value, [0, 1], [oh.value / H, 1]);
    // Desired corner radius (in real pixels), converted to the frame's units before scaling
    const r = radiusAt(p.value);
    if (sized.value) {
      // Starting from a flat pill (Apple Music-style mini player): scaling the two axes differently distorts the corners
      // into a sharp-cornered rectangle → here the frame really changes size (inside it is only the absolutely-positioned player screen,
      // fixed size, so the device only re-lays out this frame), corners are real corners, position still moves by transform
      return {
        width: W * sw,
        height: H * sh,
        borderRadius: r,
        transform: [
          { translateX: interpolate(p.value, [0, 1], [ox.value, 0]) },
          { translateY: interpolate(p.value, [0, 1], [oy.value, 0]) },
          { scaleX: 1 },
          { scaleY: 1 },
        ],
      };
    }
    return {
      width: W,
      height: H,
      transform: [
        { translateX: interpolate(p.value, [0, 1], [ox.value, 0]) },
        { translateY: interpolate(p.value, [0, 1], [oy.value, 0]) },
        { scaleX: sw },
        { scaleY: sh },
      ],
      borderRadius: r / ((sw + sh) / 2),
    };
  });

  // Inside the window cell: the whole player screen scales evenly by k = the LARGER of the two ratios, then the cell clips the excess.
  //  - portrait: k = sw → the player fits the width exactly, the excess at the bottom is clipped (as before)
  //  - landscape: k = sh → the player fits the height exactly, the excess on the right is clipped. Before it still used sw so the player was smaller than the cell,
  //    the bottom of the cell was empty, and the flying cover was bigger than the player → it stuck out at the bottom as a misaligned block, looking very awkward
  const inner = useAnimatedStyle(() => {
    if (p.value >= 0.999) return { width: '100%', height: '100%', transform: [{ scaleX: 1 }, { scaleY: 1 }] };
    const sw = interpolate(p.value, [0, 1], [ow.value / W, 1]);
    const sh = interpolate(p.value, [0, 1], [oh.value / H, 1]);
    const k = Math.max(sw, sh);
    if (sized.value) return { width: W, height: H, transform: [{ scaleX: k }, { scaleY: k }] };
    return { width: W, height: H, transform: [{ scaleX: k / sw }, { scaleY: k / sh }] };
  });
  const veil = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0, 0.04, 0.3, 0.92], [0, 1, 1, 0], 'clamp') }));
  // Fully shrunk back (openness ~0): hide the whole transition layer right on the UI thread, without waiting for JS to remove it.
  // Before, the player frame (mini player pill sized, with a blur layer) stayed over the mini player pill for a few seconds → the pill looked blurred
  // Only for the mini player pill style (Apple Music dock): the real pill fades in with openness on the UI thread so there's no gap.
  // The bubble only reappears when JS reports (onClosed) → hiding early here leaves a beat with nothing (the bubble flickers)
  const rootVis = useAnimatedStyle(() => {
    if (playerShotHide.value && p.value < 0.003) return { opacity: 0, display: 'none' as const };
    if (fadeSV.value && sized.value) return { opacity: interpolate(p.value, [0.003, FADE_LAND], [0, 1], 'clamp'), display: 'flex' as const };
    return { opacity: (sized.value || !liveSV.value) && p.value < 0.003 ? 0 : 1, display: 'flex' as const };
  });
  const screen = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0.22, 0.55], [0, 1], 'clamp') }));

  // The album image (square, at the top) covers it and fades to reveal the player screen (closing brings it back gradually).
  // It sits outside the window cell and scales evenly by itself (not stretched), with the same corner radius as the mini player image:
  // when shrinking back the mini player matches the circle / rounded corners exactly, no more squarish then round again
  // Corner radius of the clip layer inside the flying album image (same as the outer layer)
  // The flying image is a square of side A = the screen's short side. In landscape it used to take side = width (longer
  // than the height) so the image stuck out below the player frame while shrinking → a square bottom edge, looking awkward
  const A = Math.min(W, H);
  const artScaleAt = (pv: number) => {
    'worklet';
    return interpolate(pv, [0, 1], [aw.value / A, 1]);
  };
  const artClip = useAnimatedStyle(() => {
    const sw = artScaleAt(p.value);
    return { borderRadius: artRadiusAt(p.value) / sw };
  });

  // Glass edge on the flying image: same size as the flying image (A), radius = the bubble radius scaled by A / bubble side
  const o0 = playerOrigin.current;
  const slabRadius = o0?.slab && o0.w > 0 ? (o0.r * A) / o0.w : 0;
  const slabFade = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0, 0.3], [1, 0], 'clamp') }));
  // The bubble's drop shadow fades in too (the real bubble has a shadow, the flying image used to have none → the shadow "popped" out)
  const shadowFade = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0, 0.25], [1, 0], 'clamp') }));

  const art = useAnimatedStyle(() => {
    const v = vinylArt.on.value === 1;
    const sw = artScaleAt(p.value);
    return {
      // Vinyl: the cover just fades quickly at the start (the disc rolls into the corner inside the player screen by itself), doesn't fly to the label
      opacity: artOff.value ? 0 : v ? interpolate(p.value, [0, 0.2], [1, 0], 'clamp') : interpolate(p.value, [0.25, 0.6], [1, 0], 'clamp'),
      borderRadius: artRadiusAt(p.value) / sw,
      transform: [
        { translateX: interpolate(p.value, [0, 1], [ax.value, 0]) },
        { translateY: interpolate(p.value, [0, 1], [ay.value, 0]) },
        { scale: sw },
      ],
    };
  });

  // Once opened, the player is kept (hidden + frozen on close), not removed and rebuilt each time:
  // building the whole player screen costs ~0.3–0.6 s of JS thread (player open stutters), removing it also stutters ~0.3 s right as it shrinks into the bubble
  const everRef = useRef(false);
  if (mounted) everRef.current = true;
  // Prebuild the player screen while idle, ~2.5 seconds after launch (transparent, no one sees it), then let it sleep.
  // Before, the FIRST player open after launch had to build the whole screen from scratch → only ~90–100fps; later opens were ~120fps
  const [pre, setPre] = useState(false);
  if (pre) everRef.current = true;
  // Freeze after a beat: let the player screen receive active = false (stop background rotation, stop the lyrics clock...) before going still
  const [frozen, setFrozen] = useState(false);
  const [warm, setWarm] = useState(false);
  frozenRef.current = frozen;
  warmRef.current = warm;
  const warmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    warmHook = () => {
      setWarm(true);
      // Touched then dragged away (didn't open): go back to sleep after a while
      if (warmTimer.current) clearTimeout(warmTimer.current);
      warmTimer.current = setTimeout(() => setWarm(false), 2500);
    };
    return () => {
      warmHook = null;
    };
  }, []);
  useEffect(() => {
    if (mounted) return setFrozen(false);
    // Wait a good while after shrinking back before freezing: freezing = hiding the whole player screen tree on the UI thread (costs a few
    // tens of ms) — doing it right as the shrink ends lands on the motion's last moment → a visible hitch
    const id = setTimeout(() => setFrozen(true), 1200);
    return () => clearTimeout(id);
  }, [mounted]);
  useEffect(() => {
    liveSV.value = mounted ? 1 : 0;
  }, [mounted, liveSV]);
  // Warm up (finger just touched the mini player, not lifted yet): do all the heavy work BEFORE the open animation runs —
  // unfreeze, show the whole player screen tree again (transparent, nothing visible yet), turn on active (lyrics clock, rotating background...).
  // Before, all of this piled up right as the player started growing → one 50–130 ms frame mid-animation (~65fps)
  useEffect(() => {
    const t = setTimeout(() => {
      const ric = (globalThis as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback;
      if (ric) ric(() => setPre(true));
      else setPre(true);
    }, 2500);
    return () => clearTimeout(t);
  }, []);
  // Just prebuilt: stay awake a while so the whole tree can draw, then sleep again (like right after closing the player)
  useEffect(() => {
    if (!pre || mountedRef.current) return;
    setFrozen(false);
    const id = setTimeout(() => {
      if (!mountedRef.current) setFrozen(true);
    }, 1500);
    return () => clearTimeout(id);
  }, [pre]);
  const ready = mounted || warm;
  const ctx = useMemo<Ctx>(() => ({ reportCover, closeCfg, moving, active: ready }), [reportCover, closeCfg, moving, ready]);
  if (!everRef.current) return null;

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { zIndex: 50 }, !ready && !pre && styles.gone, rootVis]} pointerEvents={open ? 'auto' : 'box-none'}>
      {/* No background fill for the frame: the frame's background gets stretched on both axes so at the end of shrinking it becomes squarish
          (that's the square seen before it turns into a circle). The player screen already has its own background inside */}
      <Animated.View pointerEvents={open ? 'auto' : 'none'} style={[styles.frame, win]}>
        <Animated.View style={[styles.innerFrame, inner]}>
          <TransitionContext.Provider value={ctx}>
            <Animated.View style={[{ width: '100%', height: '100%' }, screen]} shouldRasterizeIOS={moving} renderToHardwareTextureAndroid={moving}>
              {/* glass inside the player (lyrics cell, buttons...) uses self-drawn glass — see GlassInside in Glass.tsx */}
              {/* the player draws its own cover backdrop, not the app background: its glass does not refract (NoLens) */}
              <GlassInside>
                <NoLens>
                  <Freeze freeze={frozen && !mounted && !warm}>{children}</Freeze>
                </NoLens>
              </GlassInside>
            </Animated.View>
            {/* Motion blur: right as it grows the player screen is blurred, sharpening as it nears full size (closing reverses it) —
                the eye sees a smoother motion, and it also hides frames that weren't drawn yet */}
            {Platform.OS === 'ios' && (
              <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, veil]}>
                <BlurView flat="none" intensity={40} tint={light ? "light" : "dark"} style={StyleSheet.absoluteFill} />
              </Animated.View>
            )}
          </TransitionContext.Provider>
        </Animated.View>
      </Animated.View>
      {/* Shrinking back and the flying image is touched: open back up from that exact spot, no need to wait for the shrink to finish */}
      <Animated.View
        pointerEvents={!open && mounted && onReopen ? 'auto' : 'none'}
        onTouchStart={!open && mounted ? onReopen : undefined}
        style={[styles.artShadow, { width: A, height: A }, art]}
      >
        {slabRadius > 0 && (
          <Animated.View
            style={[StyleSheet.absoluteFill, { borderRadius: slabRadius, borderCurve: 'continuous' }, liftShadow(1.15 * (A / (o0?.w || A)), light), shadowFade]}
          />
        )}
        <Animated.View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }, artClip]}>
          {track.thumb ? (
            <>
              <Image source={{ uri: track.thumb }} resizeMode="cover" style={StyleSheet.absoluteFill} />
              <SmartImage url={track.thumb} size={600} style={StyleSheet.absoluteFill} />
            </>
          ) : (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: track.color }]} />
          )}
          {/* Nearly back at the bubble: the glass edge (rim, bevel, refraction rim) fades in on the flying image, in proportion to the bubble,
              so switching to the real bubble no longer has a "plain image, then the rim" beat */}
          {slabRadius > 0 && (
            <Animated.View style={[StyleSheet.absoluteFill, slabFade]}>
              <ArtSlab track={track} size={A} radius={slabRadius} />
            </Animated.View>
          )}
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  frame: { position: 'absolute', left: 0, top: 0, overflow: 'hidden', transformOrigin: 'left top' },
  innerFrame: { position: 'absolute', left: 0, top: 0, transformOrigin: 'left top' },
  // Flying album image: the outer layer handles position / scale, the inner layer clips the corners. No drop shadow (like the bubble)
  artShadow: { position: 'absolute', left: 0, top: 0, transformOrigin: 'left top' },
  // Player closed: fully hidden (still kept in memory)
  gone: { display: 'none' },
});
