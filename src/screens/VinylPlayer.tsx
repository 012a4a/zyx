// "Vinyl" player (Settings → Player style → Vinyl), built from the "Seas – Vinyl player" test page:
//  - background: gradient extracted from the cover (theme/coverGradient), constantly drifting
//  - a huge vinyl disc centered at the top-left of the screen, only a quarter visible; the center label = the song's cover
//  - playing: the label spins very slowly (3 rpm); paused: it coasts a little then stops (inertia)
//    (the grooves are concentric circles so they look the same spinning or not → only the label IMAGE spins, grooves drawn with Skia, very light)
//  - the progress bar curves along the disc rim, reaching nearly both screen edges; the time labels follow the curve too; tap / drag along the arc to seek
//  - left column: lyrics · queue · shuffle · repeat; right: vertical volume
//  - bottom center (top to bottom): artist, title, glass pill ( ❤️ | effects ), 3 buttons ◀◀ ▶ ▶▶ in a row
// LYRICS VIEW (tap the lyrics button, or swipe UP on empty space): the disc keeps spinning but slides to the top of the screen (center moved to the middle, above
// the screen) → only a curved rim remains at the very top, around the Dynamic Island, showing a bit of cover; the progress bar follows the disc and
// becomes a balanced arc at the top center; lyrics slide up into the middle. The bottom stays as is. Swipe DOWN → the disc returns
// Everything follows one value lp (0 = disc, 1 = lyrics) running on the UI thread.
// LANDSCAPE: big disc on the left (progress bar curving along the disc's right rim), the right half is title + lyrics + buttons (LandPanel);
// on rotation the disc slides in from the left, the right half slides in from the right
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Image as RNImage, Platform, Pressable, StatusBar, StyleSheet, View } from 'react-native';
import { Text } from '../components/T';
import Animated, {
  cancelAnimation, Easing, makeMutable, withDelay, interpolate, interpolateColor, useAnimatedProps, useAnimatedReaction, useFrameCallback, useAnimatedStyle, useDerivedValue, useReducedMotion, useSharedValue, withRepeat, withSpring, withTiming, type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { GestureDetector, GestureStateManager, usePanGesture } from 'react-native-gesture-handler';
import { Canvas, Fill, Shader } from '@shopify/react-native-skia';
import Svg, { Circle as SvgCircle, Path as SvgPath } from 'react-native-svg';
import { smokeShader } from '../theme/effects/smoke';
import { discImage, discImageCached, discPad } from '../theme/effects/discImage';
import { markRender } from '../components/JankMonitor';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCoverGradient, type CoverGradient } from '../theme/coverGradient';
import { useT } from '../i18n';
import { useProgress } from '../player/PlayerProvider';
import type { Track } from '../data/mock';
import { SmartImage } from '../components/Cover';
import { CloseZone, playerProgress, usePlayerTransition, vinylArt } from '../components/PlayerTransition';
import { PlayPauseGlyph, SkipGlyph, useBounce } from '../components/PlayerIcons';
import { useScreenSize } from '../components/ScreenSize';
import { log } from '../data/applog';

const ACCENT = '#E8C9A0';
const TEXT = '#F3EEE8';
const TEXT2 = 'rgba(255,255,255,0.68)';
const RPM = 3; // spin speed: slowest
const LABEL = 0.84; // image label = 84% of the disc diameter
const M = 14; // both ends of the progress bar are this far from the screen edge
const MOVE = { duration: 520, easing: Easing.bezier(0.25, 0.8, 0.25, 1) };
// tapping the progress bar: the knob glides to the tap spot, slowing down (no bounce)
const SEEK_GLIDE = { duration: 260, easing: Easing.bezier(0.23, 1, 0.32, 1) };

const fmt = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

// (functions used in worklets must be declared BEFORE the worklets that use them)
// Opening the player: the disc rolls in from the left edge to its corner (instead of the flying cover). 0 = still off the left edge, 1 = in place.
// Runs ON ITS OWN with a spring (~0.7 s), starting right as the player starts opening — the earlier version followed the player's openness so most
// of the roll happened while the player screen was still small / faded → almost invisible
const discOpen = makeMutable(1);
const AnimatedSvgPath = Animated.createAnimatedComponent(SvgPath);
const AnimatedSvgCircle = Animated.createAnimatedComponent(SvgCircle);
const mix = (a: number, b: number, k: number) => {
  'worklet';
  return a + (b - a) * k;
};
// Progress bar (SVG): circular arc centered at (cx, cy) from angle s0 to angle s1 (radians, screen coordinates with y pointing down).
// Decreasing angle (s1 < s0) = counterclockwise on screen → sweep flag 0
const svgArc = (cx: number, cy: number, rr: number, s0: number, s1: number) => {
  'worklet';
  const x0 = cx + rr * Math.cos(s0);
  const y0 = cy + rr * Math.sin(s0);
  const x1 = cx + rr * Math.cos(s1);
  const y1 = cy + rr * Math.sin(s1);
  const large = Math.abs(s1 - s0) > Math.PI ? 1 : 0;
  const sweep = s1 > s0 ? 1 : 0;
  return `M ${x0} ${y0} A ${rr} ${rr} 0 ${large} ${sweep} ${x1} ${y1}`;
};
// Time labels: a point on the text path (radius rt) at angle mix(ta, tb, k), rotated along the arc's direction (decreasing angle) → the text baseline
// sits on the text path, the tops of the letters point to the disc center (like the Skia version's TextPath)
const labelAt = (k: number, cx0: number, cx1: number, cy0: number, cy1: number, rt: number, ta: number, tb: number) => {
  'worklet';
  const th = mix(ta, tb, k);
  const x = mix(cx0, cx1, k) + rt * Math.cos(th);
  const y = mix(cy0, cy1, k) + rt * Math.sin(th);
  return { transform: [{ translateX: x }, { translateY: y }, { rotate: `${Math.atan2(-Math.cos(th), Math.sin(th))}rad` }] };
};

// Song change: the offset to move the disc fully out of sight. Viewing the disc (lp 0): diagonally to the top-left, far enough for the whole rim (radius R) to leave the screen.
// Viewing lyrics (lp 1): straight up, past the top edge
// Landscape: the disc is on the left → slide straight left out of sight (sdx0 / sdy0 precomputed in useGeo)
const swapDX = (sdx0: number, k: number) => {
  'worklet';
  return mix(sdx0, 0, k);
};
const swapDY = (sdy0: number, sdy1: number, k: number) => {
  'worklet';
  return mix(sdy0, sdy1, k);
};

// Geometry in the two states (screen coordinates):
//  0 (disc): disc center at the top-left corner (0,0); the time arc from the left edge (bottom) up to the right edge (top)
//  1 (lyrics): disc center at (W/2, rimY − R) → the disc's bottom edge is at rimY; the time arc balanced on both sides, right under the rim
// LANDSCAPE (land): big disc on the left, centered vertically, the disc's right edge at ~40% of the width; the curved progress bar runs
// along the disc's right rim (bottom to top). No separate "lyrics view" state (lyrics are always on the right half) → the two states coincide
function useGeo(W: number, H: number, top: number, bottomInset: number) {
  return useMemo(() => {
    const SHORT = 0.125;
    const cut = (s: number, e: number) => [s + (e - s) * SHORT, e - (e - s) * SHORT] as const;
    if (W > H) {
      const R = Math.round(Math.min(H * 0.74, W * 0.36));
      const r = R + 18;
      const rt = r + 14;
      const cx0 = Math.round(W * 0.4 - R);
      const cy0 = H / 2;
      const th = Math.asin(Math.min(1, (H / 2 - M) / r));
      const tht = Math.asin(Math.min(1, (H / 2 - M) / rt));
      const [a0, a1] = cut(th, -th);
      const [ta0, ta1] = cut(tht, -tht);
      return {
        land: true,
        R, r, rt, rimY: 0,
        cx0, cy0, cx1: cx0, cy1: cy0,
        a0, a1, b0: a0, b1: a1,
        ta0, ta1, tb0: ta0, tb1: ta1,
        gx0a: 0, gx1a: 0, gx0b: 0, gx1b: 0,
        sdx0: -(cx0 + R + 40), sdy0: 0, sdy1: 0,
        panelL: cx0 + rt + 30, // the right half (title, lyrics, buttons) starts after the progress bar's time labels
        yLeft: 0, yRight: 0, yEnds1: 0, yLow1: 0,
      };
    }
    const R = Math.round(Math.min(W * 1.46, H - 270 - bottomInset * 0.5));
    const r = R + 18; // progress bar: just outside the disc rim
    const rt = r + 14; // time labels: outside the progress bar
    const rimY = top + 96;
    const half = (rr: number) => Math.asin(Math.min(1, (W / 2 - M) / rr));
    // A 3/4 arc progress bar spanning the whole screen width: trim both ends evenly (1/8 each) — cut() at the top of the function
    const A0 = Math.acos(Math.min(1, M / r));
    const A1 = Math.acos(Math.min(1, (W - M) / r));
    const [a0, a1] = cut(A0, A1);
    const [b0, b1] = cut(Math.PI / 2 + half(r), Math.PI / 2 - half(r));
    const [ta0, ta1] = cut(Math.acos(Math.min(1, M / rt)), Math.acos(Math.min(1, (W - M) / rt)));
    const [tb0, tb1] = cut(Math.PI / 2 + half(rt), Math.PI / 2 - half(rt));
    const g = {
      land: false,
      R, r, rt, rimY,
      cx0: 0,
      cy0: 0,
      cx1: W / 2,
      cy1: rimY - R,
      // time arc: [song start, song end] in the two states (0 = disc view, 1 = lyrics view)
      a0, a1, b0, b1,
      // time label text path
      ta0, ta1, tb0, tb1,
      // x positions of the bar's two ends in the two states (the fake ring is clipped exactly to this range)
      gx0a: r * Math.cos(a0),
      gx1a: r * Math.cos(a1),
      gx0b: W / 2 + r * Math.cos(b0),
      gx1b: W / 2 + r * Math.cos(b1),
      sdx0: -(R + 40) / Math.SQRT2,
      sdy0: -(R + 40) / Math.SQRT2,
      sdy1: -(rimY + 40),
      panelL: 0,
    };
    return {
      ...g,
      // the other parts' positions (icon column, lyrics) are still computed from the full arc as before → nothing shifts
      yLeft: r * Math.sin(A0),
      yRight: r * Math.sin(A1),
      yEnds1: g.cy1 + r * Math.sin(g.b0), // the arc's two ends in lyrics view
      yLow1: g.cy1 + r, // the arc's lowest point in lyrics view
    };
  }, [W, H, top, bottomInset]);
}
type Geo = ReturnType<typeof useGeo>;

type VinylProps = {
  track: Track;
  isPlaying: boolean;
  loading: boolean;
  failed: boolean;
  duration: number;
  togglePlay: () => void;
  next: () => void;
  prev: () => void;
  seekTo: (s: number) => void;
  onClose: () => void;
  title: string;
  artist: string;
  icons: React.ReactNode; // left column: lyrics · queue · shuffle · repeat (built in NowPlayingScreen)
  like: React.ReactNode; // like button (left of the glass pill)
  fx: React.ReactNode; // audio effects button (right of the glass pill)
  volume: React.ReactNode; // vertical volume bar
  lyricsOpen: boolean;
  setLyricsOpen: (v: boolean) => void;
  lyrics: React.ReactNode;
  /** song has no lyrics (search finished, none found): the empty lyrics frame doesn't catch touches → swiping down anywhere above returns to
   *  the disc (one more swipe shrinks to the mini player) */
  noLyrics?: boolean;
  children?: React.ReactNode; // queue...
};

// memo: only redraw when a prop really changes (everything passed in is prebuilt with useMemo in NowPlayingScreen)
export const VinylPlayer = React.memo(function VinylPlayer(p: VinylProps) {
  const win = useScreenSize();
  const W = win.width;
  const H = win.height;
  const insets = useSafeAreaInsets();
  const g = useGeo(W, H, insets.top, insets.bottom);
  const swipe = usePlayerTransition();
  const reduced = useReducedMotion();
  const { R } = g;
  const LR = R * LABEL;
  const land = g.land;

  // ---- disc ⇄ lyrics (landscape: the disc is always on the left, lyrics on the right half → no "disc slides up" state)
  const lp = useSharedValue(p.lyricsOpen && !land ? 1 : 0);
  useEffect(() => {
    lp.value = withTiming(p.lyricsOpen && !land ? 1 : 0, reduced ? { duration: 200 } : MOVE);
  }, [p.lyricsOpen, land]); // eslint-disable-line react-hooks/exhaustive-deps
  // (Landscape auto-opening lyrics / portrait restoring them: now computed in VinylNowPlaying in NowPlayingScreen.tsx, no state change here anymore)
  const firstLand = useRef(true);
  // Rotation effect: the disc slides in from the left, the rest (right half / buttons) slides gently in from the right and fades in.
  // The layout changes on the very first frame after rotating (iOS already rotated the whole screen) → only need to "settle into place" smoothly, no jerk
  const ori = useSharedValue(1);
  const roll = useSharedValue(0);
  useEffect(() => {
    if (firstLand.current) {
      firstLand.current = false;
      return;
    }
    if (reduced) return;
    // Slightly bouncy spring: the disc rolls a bit past its spot then bounces back. The label (cover) turns an extra ~half turn while rolling in
    // (roll distance / radius) → looks like a real rolling disc, not just sliding
    ori.value = 0;
    ori.value = withSpring(1, { damping: 14, stiffness: 150, mass: 0.9 });
    roll.value = -170;
    roll.value = withSpring(0, { damping: 16, stiffness: 120, mass: 1 });
  }, [land]); // eslint-disable-line react-hooks/exhaustive-deps
  // + on player open / close: the whole disc (and the progress bar following it) slides from off the left edge into the corner
  const discIn = useAnimatedStyle(() => {
    const e = discOpen.value;
    return { opacity: Math.min(1, 0.35 + 0.65 * ori.value), transform: [{ translateX: (1 - ori.value) * -110 - (1 - e) * W * 0.6 }] };
  });
  useAnimatedReaction(
    () => playerProgress.value > 0.04,
    (up, was) => {
      if (!up || was !== false) return;
      if (reduced) {
        discOpen.value = 1;
        return;
      }
      discOpen.value = 0;
      discOpen.value = withDelay(60, withSpring(1, { damping: 18, stiffness: 110, mass: 1 }));
    }
  );
  const restIn = useAnimatedStyle(() => ({ opacity: Math.min(1, ori.value), transform: [{ translateX: (1 - ori.value) * 40 }] }));
  // The lyrics frame is built AHEAD (hidden) as soon as the player shows, and lyrics are preloaded too (NowPlayingScreen) → swiping up shows text right away,
  // no more "loading" gap / flash while a new lyrics frame builds and measures its lines
  // ...but built AFTER the player finishes opening (~0.15 s later), not right when it starts: building a hundred text lines right while the
  // open animation runs dropped frames (log: 130–250 ms hitch at the start of every player open)
  const settled = swipe.active && !swipe.moving;
  // App to BACKGROUND (screen off / another app): fully freeze the player's visuals — stop spinning, stop the smoke, remove the two Skia canvases
  // (smoke + progress bar). Background listening doesn't need them, and none of them should keep running and eat CPU (a crash once:
  // iOS killed the app because a JavaScript thread used 84% CPU for 1 minute during background listening)
  const [fg, setFg] = useState(AppState.currentState !== 'background');
  const fgRef = useRef(fg);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      const on = st !== 'background';
      // log OUTSIDE the state updater: React may call it several times → before it produced 5 freeze/unfreeze lines within 1 ms
      if (fgRef.current !== on) {
        fgRef.current = on;
        log('ui', on ? 'vinyl: unfrozen (app back)' : 'vinyl: frozen in the background');
      }
      setFg(on);
    });
    return () => sub.remove();
  }, []);
  const [lyricsReady, setLyricsReady] = useState(false);
  // Once built, KEEP it when closing the player (before, closing removed it and reopening rebuilt the whole lyrics frame → JS thread stuck 1.3–1.7 seconds
  // after EVERY player open)
  useEffect(() => {
    if (!settled || lyricsReady) return;
    const id = setTimeout(() => setLyricsReady(true), 150);
    return () => clearTimeout(id);
  }, [settled, swipe.active]); // eslint-disable-line react-hooks/exhaustive-deps
  const lyricsLive = fg && (lyricsReady || p.lyricsOpen);

  // ---- Progress bar: debugging "the bar is missing when opening the player"
  // The bar is removed when the app goes to the background (fg) and re-attached when it comes back — at that point the player is usually hidden (display: none) so the Skia
  // drawing area may be built at 0×0 and never redraw itself. So: any bar re-attached while the player was hidden is rebuilt once (key change)
  // after the player finishes opening. Each completed open logs 1 line with the bar's state to debug if it still goes missing
  const [arcKey, setArcKey] = useState(0);
  const arcHidden = useRef(false);
  const arcSize = useRef({ w: 0, h: 0 });
  useEffect(() => {
    if (fg && !swipe.active) arcHidden.current = true;
  }, [fg]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!settled) return;
    const rebuilt = arcHidden.current;
    if (rebuilt) {
      arcHidden.current = false;
      setArcKey((k) => k + 1);
    }
    const id = setTimeout(() => {
      const { w, h } = arcSize.current;
      const why = !fg ? 'unmounted (app in background)' : w < 1 || h < 1 ? `canvas ${Math.round(w)}×${Math.round(h)}` : '';
      log(
        'ui',
        `time arc: ${why ? `NOT shown — ${why}` : `shown · canvas ${Math.round(w)}×${Math.round(h)}`}` +
          `${rebuilt ? ' · rebuilt (mounted while the player was hidden)' : ''} · ${p.isPlaying ? 'playing' : 'paused'}` +
          ` · ${p.duration > 0 ? `${Math.round(p.duration)}s long` : 'no length yet'}${p.loading ? ' · loading' : ''}${land ? ' · landscape' : ''}`
      );
    }, 400);
    return () => clearTimeout(id);
  }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- label spin: runs on the UI thread; pauses while the player is zooming in / out or hidden
  const rot = useSharedValue(0);
  // Start the disc spin / smoke ~0.12 s after the open finishes: on the open animation's last frame the player screen just stopped being
  // a "snapshot" and must draw for real for the first time — piling the spin + smoke start onto that moment made the last frame 60–90 ms long
  // The 0.12 s delay uses Reanimated (UI thread), NOT setTimeout: reopening the player while it was shrinking back,
  // the JS thread's setTimeout didn't run for ~11 seconds → `late` stuck at false → the disc didn't spin, the smoke froze while playing.
  // The UI thread was still running normally then, so the timer runs there and reports back to JS (scheduleOnRN needs no JS timer)
  const [late, setLate] = useState(settled);
  const lateSV = useSharedValue(0);
  useEffect(() => {
    cancelAnimation(lateSV);
    if (!settled) {
      lateSV.value = 0;
      setLate(false);
      return;
    }
    lateSV.value = 0;
    lateSV.value = withDelay(120, withTiming(1, { duration: 0 }, (done) => {
      if (done) scheduleOnRN(setLate, true);
    }));
    return () => cancelAnimation(lateSV);
  }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps
  const spinning = p.isPlaying && late && fg && !reduced;
  const visible = !swipe.moving && swipe.active;
  useEffect(() => {
    cancelAnimation(rot);
    const from = rot.value % 360;
    rot.value = from;
    if (spinning) {
      rot.value = withRepeat(withTiming(from + 360, { duration: 60000 / RPM, easing: Easing.linear }), -1, false);
    } else if (visible && !reduced) {
      // just paused: the disc coasts a short way before stopping
      rot.value = withTiming(from + 10, { duration: 1400, easing: Easing.out(Easing.cubic) });
    }
  }, [spinning]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Sometimes opening the player the disc is still, not spinning". Cause unknown → ~0.8 s after each open, check:
  // log why the disc is still (if it is), and if it should be spinning but the angle isn't changing, restart it + log for further debugging
  const spinNow = useRef({ spinning, playing: p.isPlaying, fg, spin: true });
  spinNow.current = { spinning, playing: p.isPlaying, fg, spin: true };
  useEffect(() => {
    if (!late) return;
    const r0 = rot.value;
    const id = setTimeout(() => {
      const { spinning, playing, fg, spin } = spinNow.current;
      const moved = Math.abs(rot.value - r0) > 0.5;
      if (spinning && !moved) {
        cancelAnimation(rot);
        const from = rot.value % 360;
        rot.value = withRepeat(withTiming(from + 360, { duration: 60000 / RPM, easing: Easing.linear }), -1, false);
        log('ui', 'disc: should spin but stood still → spinning again');
      } else if (!spinning) {
        const why = !playing ? 'music paused' : !fg ? 'app in background' : !spin ? 'off in the debug panel' : reduced ? 'Reduce Motion is on' : 'not open yet';
        log('ui', `disc: still · because ${why}`);
      }
    }, 800);
    return () => clearTimeout(id);
  }, [late]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = late && fg && !reduced;

  // Tell the player open / close effect (PlayerTransition) that vinyl is in use: the mini player cover just fades quickly,
  // no longer flying onto the label — the disc rolls into the corner by itself (discIn). The cover flying onto the label didn't look smooth
  useEffect(() => {
    vinylArt.on.value = 1;
    return () => {
      vinylArt.on.value = 0;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- song change: the old disc slides away then the new song's disc slides in (the progress bar stays put, background + colors change gradually at the same time)
  //  · viewing the disc: slides diagonally to the top-left (fully out of sight), the new disc slides in from that corner
  //  · viewing lyrics: the disc slides up past the top edge then slides back down
  // The disc sliding out still carries the OLD song's image; only once fully out of sight does it switch to the new song's image
  const sw = useSharedValue(0); // 0 = disc in place, 1 = disc out of sight
  const [disc, setDisc] = useState({ id: p.track.id, thumb: p.track.thumb, color: p.track.color });
  const latest = useRef(disc);
  latest.current = { id: p.track.id, thumb: p.track.thumb, color: p.track.color };
  const commitDisc = () => setDisc(latest.current);
  useEffect(() => {
    if (p.track.id === disc.id) return;
    if (!visible || reduced) {
      cancelAnimation(sw);
      sw.value = 0;
      setDisc(latest.current);
      return;
    }
    sw.value = withTiming(1, { duration: 340, easing: Easing.bezier(0.4, 0, 0.9, 0.6) }, (done) => {
      if (done) scheduleOnRN(commitDisc);
    });
  }, [p.track.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (sw.value > 0.01) sw.value = withTiming(0, { duration: 520, easing: Easing.bezier(0.2, 0.8, 0.25, 1) });
  }, [disc.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // ---- colors from the cover: progress bar + play button. On song change the colors shift gradually to the new ones (~0.7 s)
  const grad = useCoverGradient(p.track.thumb?.replace(/=(w\d+-h\d+|s\d+)/, '=w120-h120'));
  const accentTo = grad?.accent ?? ACCENT;
  const cFrom = useSharedValue(accentTo);
  const cTo = useSharedValue(accentTo);
  const cT = useSharedValue(1);
  const lastAccent = useRef(accentTo);
  useEffect(() => {
    if (lastAccent.current === accentTo) return;
    cFrom.value = lastAccent.current;
    cTo.value = accentTo;
    lastAccent.current = accentTo;
    cT.value = 0;
    cT.value = withTiming(1, { duration: 700, easing: Easing.inOut(Easing.cubic) });
  }, [accentTo]); // eslint-disable-line react-hooks/exhaustive-deps
  const accent = useDerivedValue(() => interpolateColor(cT.value, [0, 1], [cFrom.value, cTo.value]) as string);
  const playBg = useAnimatedStyle(() => ({ backgroundColor: accent.value }));

  const ctlBottom = insets.bottom + 12;
  const iconsTop = g.yLeft + 38;
  // Lyrics frame: from right under the time arc down to the icon column; long top / bottom fades (LyricsView fadeStops) so no frame is visible
  const lyricsTop = g.yLow1 + 26;
  const lyricsStyle = useAnimatedStyle(() => ({
    opacity: interpolate(lp.value, [0.3, 1], [0, 1], 'clamp'),
    transform: [{ translateY: interpolate(lp.value, [0, 1], [90, 0]) }],
  }));

  // ---- gestures on empty space: viewing the disc → swipe UP opens lyrics (swipe down still shrinks the player, see CloseZone);
  // viewing lyrics → swipe DOWN returns the disc
  // The gesture config is built ONCE (useMemo): before, every player redraw created a new config → the gesture detector was
  // rebuilt on the UI thread each time (suspected of contributing to the ~130 ms UI hitches right after the player redrew)
  const setLyr = useRef(p.setLyricsOpen);
  setLyr.current = p.setLyricsOpen;
  const gest = useMemo(() => {
    const open = () => setLyr.current(true);
    const close = () => setLyr.current(false);
    return {
      up: {
        activeOffsetY: -12,
        failOffsetX: [-24, 24] as [number, number],
        onDeactivate: (e: { translationY: number; velocityY: number }) => {
          'worklet';
          if (e.translationY < -40 || e.velocityY < -500) scheduleOnRN(open);
        },
      },
      down: {
        activeOffsetY: 12,
        failOffsetX: [-24, 24] as [number, number],
        onDeactivate: (e: { translationY: number; velocityY: number }) => {
          'worklet';
          if (e.translationY > 40 || e.velocityY > 500) scheduleOnRN(close);
        },
      },
    };
  }, []);
  const up = usePanGesture(gest.up);
  const down = usePanGesture(gest.down);

  // ---- seeking on the curved progress bar: on the SAME empty-space layer as swipe up / down. Touching down near the arc (±30) is taken right away
  // (the swipe gestures are cancelled); touching elsewhere is ignored right away → swipe down to shrink / swipe up for lyrics still works on ANY empty space,
  // including above the artist name and next to the volume bar (before, a rectangle around the arc blocked all of that)
  const scrubSV = useSharedValue(-1);
  // posSV: the knob / played part position being DRAWN (0..1), running entirely on the UI thread:
  //  - drag: follows the finger exactly every frame (before it went through JS → lag, jerks)
  //  - single tap: glides gently to the tap spot (260 ms, slowing down)
  //  - playing: moves steadily between the player's time reports (VinylArc)
  const posSV = useSharedValue(0);
  const dragSV = useSharedValue(0);
  const startSV = useSharedValue({ x: 0, y: 0 }); // where the finger touched down (to tell a drag from a tap)
  // just seeked: hold the knob at the new spot until the player reports the new time (no jumping back to the old time for a beat)
  const holdRef = useRef({ v: -1, t: 0 });
  const seekRef = useRef({ seekTo: p.seekTo, duration: p.duration });
  seekRef.current = { seekTo: p.seekTo, duration: p.duration };
  const seekGest = useMemo(() => {
    const { r, cx0, cy0, cx1, cy1, a0, a1, b0, b1 } = g;
    const hold = (v: number) => {
      holdRef.current = { v, t: Date.now() };
    };
    const commit = (v: number) => {
      const q = seekRef.current;
      hold(v);
      log('music', `vinyl time arc: seek to ${(v * q.duration).toFixed(1)}/${q.duration.toFixed(1)}s`);
      if (q.duration > 0) q.seekTo(v * q.duration);
    };
    const note = (msg: string) => log('music', `vinyl time arc: ${msg}`);
    const drop = () => {
      hold(-1);
      log('music', 'vinyl time arc: seek cancelled or finger left the arc (no seek)');
    };
    const local = (x: number, y: number, k: number) => {
      'worklet';
      const lx = x - mix(cx0, cx1, k);
      const ly = y - mix(cy0, cy1, k);
      return { lx, ly, s: k > 0.5 ? b0 : a0, e: k > 0.5 ? b1 : a1 };
    };
    const raw = (x: number, y: number, k: number) => {
      'worklet';
      const l = local(x, y, k);
      // Seas: keep the angle on the arc's side of the circle. The arc sits where the angle jumps from +180° to -180°, so
      // dragging past that point used to read as 0% and jump the song back to 0:00 (log 22/12: touched at 88% → seek to 0.0)
      const span = l.e - l.s;
      let d = Math.atan2(l.ly, l.lx) - l.s;
      while (d - span / 2 > Math.PI) d -= 2 * Math.PI;
      while (d - span / 2 < -Math.PI) d += 2 * Math.PI;
      return d / span;
    };
    const at = (x: number, y: number, k: number) => {
      'worklet';
      return Math.max(0, Math.min(1, raw(x, y, k)));
    };
    // the finger has really dragged (>6px from the touch spot) → the knob follows the finger directly, no more gliding
    const move = (x: number, y: number) => {
      'worklet';
      if (scrubSV.value < 0) return; // not a touch on the bar (or already lifted)
      const st = startSV.value;
      if (!dragSV.value && Math.hypot(x - st.x, y - st.y) > 6) {
        dragSV.value = 1;
        scheduleOnRN(note, 'drag started');
      }
      if (!dragSV.value) return;
      // The finger has left the arc (more than 60px off it): this is a swipe, not a seek. Drop the scrub so lifting the
      // finger does not seek. Log 04/12 14:36 (OnePlus): touched the bar at 31% while swiping the player down, the angle
      // clamped to 0 and the song jumped back to 0:00, which users read as "the song restarts after a pause"
      const l = local(x, y, lp.value);
      if (Math.abs(Math.hypot(l.lx, l.ly) - r) > 60) {
        scrubSV.value = -1;
        dragSV.value = 0;
        scheduleOnRN(drop);
        return;
      }
      const v = at(x, y, lp.value);
      scrubSV.value = v;
      posSV.value = v;
    };
    // end of a touch on the bar: only the FIRST call has an effect (scrubSV goes to -1 right away)
    const finish = (canceled: boolean, v: number) => {
      'worklet';
      if (v < 0 || scrubSV.value < 0) return;
      scrubSV.value = -1;
      if (canceled) scheduleOnRN(drop);
      else scheduleOnRN(commit, v);
    };
    return {
      manualActivation: true,
      // Swipe up (open lyrics) / swipe down must WAIT for the seek gesture to fail before running. Before, dragging the knob along the arc (the arc runs
      // diagonally so the finger moves up / down) more than 12px let the swipe-up gesture take over and cancel the seek gesture → hold-dragging didn't work
      block: [up, down],
      onTouchesDown: (e: { handlerTag: number; allTouches: { x: number; y: number }[] }) => {
        'worklet';
        const t0 = e.allTouches[0];
        const k = lp.value;
        const l = local(t0.x, t0.y, k);
        const q = raw(t0.x, t0.y, k);
        // near the arc (±30) AND within the bar's span (a little extra at both ends to make it easier to hit)
        if (Math.abs(Math.hypot(l.lx, l.ly) - r) < 30 && q > -0.05 && q < 1.05) {
          const v = Math.max(0, Math.min(1, q));
          scrubSV.value = v;
          dragSV.value = 0;
          startSV.value = { x: t0.x, y: t0.y };
          posSV.value = withTiming(v, SEEK_GLIDE); // tap: glide there gently
          scheduleOnRN(hold, v);
          scheduleOnRN(note, `touched at ${Math.round(v * 100)}%`);
          GestureStateManager.activate(e.handlerTag);
        } else GestureStateManager.fail(e.handlerTag);
      },
      // Finger moving: read the touch coordinates directly (onTouchesMove) — the same coordinate system as touch down. The log showed
      // the gesture's onUpdate never reported a drag (only "touch" then "seek", no "drag start") → use both
      onTouchesMove: (e: { allTouches: { x: number; y: number }[] }) => {
        'worklet';
        const t = e.allTouches[0];
        if (t) move(t.x, t.y);
      },
      onUpdate: (e: { x: number; y: number }) => {
        'worklet';
        move(e.x, e.y);
      },
      onDeactivate: (e: { canceled: boolean }) => {
        'worklet';
        const v = scrubSV.value;
        finish(e.canceled, v);
      },
      // Lift: seek RIGHT here (don't wait for onDeactivate). Before, the seek was only in onDeactivate; if it didn't run / ran
      // after onFinalize (onFinalize resets the position to -1 first) nothing was seeked → the knob slid back to the playing position
      onTouchesUp: () => {
        'worklet';
        finish(false, scrubSV.value);
      },
      onTouchesCancel: () => {
        'worklet';
        finish(true, scrubSV.value);
      },
      onFinalize: (e: { canceled: boolean }) => {
        'worklet';
        finish(e.canceled, scrubSV.value);
      },
    };
  }, [g, up, down]); // eslint-disable-line react-hooks/exhaustive-deps
  const seekA = usePanGesture(seekGest);
  const seekB = usePanGesture(seekGest);

  return (
    <View style={{ flex: 1 }}>
      <VinylBackdrop color={p.track.color} grad={grad} run={run} smoke={fg} />
      <StatusBar barStyle="light-content" />

      {/* Disc (display only, doesn't take touches) */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, discIn]}>
        <DiscUnder g={g} lp={lp} sw={sw} />
        <VinylLabel id={disc.id} thumb={disc.thumb} color={disc.color} LR={LR} g={g} lp={lp} sw={sw} rot={rot} roll={roll} />
        <DiscOver g={g} lp={lp} sw={sw} />
        {/* the fake ring clipped by width only matches the horizontal bar in portrait */}
        {!land && <GhostArc g={g} lp={lp} sw={sw} W={W} H={H} />}
      </Animated.View>

      {/* Gesture layer on empty space */}
      {p.lyricsOpen && !land ? (
        <GestureDetector key="down" gesture={down}>
          <View style={StyleSheet.absoluteFill}>
            <GestureDetector gesture={seekA}>
              <View style={StyleSheet.absoluteFill} />
            </GestureDetector>
          </View>
        </GestureDetector>
      ) : (
        <CloseZone key="up" waitFor={seekB}>
          <View style={StyleSheet.absoluteFill}>
            <GestureDetector gesture={up}>
              <View style={StyleSheet.absoluteFill}>
                <GestureDetector gesture={seekB}>
                  <View style={StyleSheet.absoluteFill} />
                </GestureDetector>
              </View>
            </GestureDetector>
          </View>
        </CloseZone>
      )}

      {fg && (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, discIn]}
          onLayout={(e) => (arcSize.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        >
          <VinylArc key={arcKey} g={g} lp={lp} accent={accent} scrubSV={scrubSV} posSV={posSV} holdRef={holdRef} playing={p.isPlaying} duration={p.duration} loading={p.loading} failed={p.failed} />
        </Animated.View>
      )}

      {land && (
        <LandPanel p={p} g={g} W={W} insets={insets} lyricsLive={lyricsLive} playBg={playBg} style={restIn} />
      )}

      {!land && lyricsLive && (
        <Animated.View
          pointerEvents={p.lyricsOpen && !p.noLyrics ? 'auto' : 'none'}
          style={[{ position: 'absolute', top: lyricsTop, left: 20, right: 20, bottom: H - iconsTop + 2 }, lyricsStyle]}
        >
          {p.lyrics}
        </Animated.View>
      )}

      {!land && (
      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, restIn]}>
      <View style={[styles.grabberWrap, { top: insets.top + 4 }]} pointerEvents="box-none">
        <Pressable testID="player-close" onPress={p.onClose} hitSlop={14} style={{ paddingVertical: 8, paddingHorizontal: 24 }}>
          <View style={styles.grabber} />
        </Pressable>
      </View>

      {/* left column: like · lyrics · queue · effects */}
      <View style={[styles.icons, { left: 12 + insets.left, top: iconsTop }]}>{p.icons}</View>

      {/* vertical volume on the right */}
      <View style={[styles.vol, { right: 18 + insets.right, bottom: ctlBottom }]}>
        <Text style={styles.volSign}>+</Text>
        <View style={{ flex: 1, alignItems: 'center' }}>{p.volume}</View>
        <Text style={styles.volSign}>−</Text>
      </View>

      {/* artist + title, centered above the glass pill */}
      <View pointerEvents="none" style={[styles.info, { bottom: ctlBottom + 68 + 12 + PILL + 16 }]}>
        <Text numberOfLines={1} style={styles.artist}>{p.artist}</Text>
        <Text numberOfLines={1} style={styles.title}>{p.title}</Text>
      </View>

      {/* glass pill ( ❤️ | effects ), right above the 3 buttons */}
      <View style={[styles.ctlWrap, { bottom: ctlBottom + 68 + 12 }]} pointerEvents="box-none">
        <View style={styles.pill}>
          <Frost radius={PILL / 2} />
          <View style={styles.pillCell}>{p.like}</View>
          <View style={styles.pillSep} />
          <View style={styles.pillCell}>{p.fx}</View>
        </View>
      </View>

      {/* 3 buttons in a row, centered */}
      <View style={[styles.ctlWrap, { bottom: ctlBottom }]} pointerEvents="box-none">
        <View style={styles.controls}>
          <Frost radius={22} />
          <Btn onPress={p.prev}>
            <SkipGlyph dir="back" size={26} color={TEXT} />
          </Btn>
          <Btn onPress={p.togglePlay} bg={playBg}>
            {p.loading ? <ActivityIndicator color="#1b1510" /> : <PlayPauseGlyph playing={p.isPlaying} size={28} color="#1b1510" />}
          </Btn>
          <Btn onPress={p.next}>
            <SkipGlyph dir="forward" size={26} color={TEXT} />
          </Btn>
        </View>
      </View>
      </Animated.View>
      )}

      {p.children}
    </View>
  );
});

const PILL = 46;

// ---- The LANDSCAPE right half: at the top the title + 4 buttons (lyrics · queue · shuffle · repeat), in the middle the lyrics (lyrics off:
// big title in the middle), at the bottom the glass pill ( ❤️ | effects ) + 3 buttons. Volume: use the phone's hardware buttons (landscape is short)
function LandPanel({
  p, g, W, insets, lyricsLive, playBg, style,
}: {
  p: VinylProps; g: Geo; W: number; insets: { top: number; bottom: number; left: number; right: number }; lyricsLive: boolean;
  playBg: ReturnType<typeof useAnimatedStyle>; style: ReturnType<typeof useAnimatedStyle>;
}) {
  const left = g.panelL;
  const right = W - Math.max(insets.right, 12) - 8;
  const showLyrics = p.lyricsOpen && !p.noLyrics;
  // lyrics ⇄ big title: gentle crossfade
  const lyrK = useSharedValue(showLyrics ? 1 : 0);
  useEffect(() => {
    lyrK.value = withTiming(showLyrics ? 1 : 0, { duration: 260, easing: Easing.bezier(0.23, 1, 0.32, 1) });
  }, [showLyrics]); // eslint-disable-line react-hooks/exhaustive-deps
  const lyrStyle = useAnimatedStyle(() => ({ opacity: lyrK.value, transform: [{ translateY: (1 - lyrK.value) * 18 }] }));
  const bigStyle = useAnimatedStyle(() => ({ opacity: 1 - lyrK.value, transform: [{ scale: 0.96 + 0.04 * (1 - lyrK.value) }] }));
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[{ position: 'absolute', left, width: Math.max(0, right - left), top: 0, bottom: 0, paddingTop: Math.max(insets.top, 6), paddingBottom: Math.max(insets.bottom, 10) }, style]}
    >
      <View style={{ alignItems: 'center' }} pointerEvents="box-none">
        <Pressable testID="player-close" onPress={p.onClose} hitSlop={14} style={{ paddingVertical: 6, paddingHorizontal: 24 }}>
          <View style={styles.grabber} />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} pointerEvents="box-none">
        <View style={{ flex: 1, minWidth: 0 }} pointerEvents="none">
          <Animated.View style={lyrStyle}>
            <Text numberOfLines={1} style={styles.artist}>{p.artist}</Text>
            <Text numberOfLines={1} style={[styles.title, { fontSize: 20 }]}>{p.title}</Text>
          </Animated.View>
        </View>
        <View style={{ flexDirection: 'row' }}>{p.icons}</View>
      </View>
      <View style={{ flex: 1, marginTop: 4 }} pointerEvents="box-none">
        {lyricsLive && (
          <Animated.View pointerEvents={showLyrics ? 'auto' : 'none'} style={[StyleSheet.absoluteFill, lyrStyle]}>
            {p.lyrics}
          </Animated.View>
        )}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { justifyContent: 'center' }, bigStyle]}>
          <Text numberOfLines={1} style={[styles.artist, { fontSize: 16 }]}>{p.artist}</Text>
          <Text numberOfLines={2} style={[styles.title, { fontSize: 30, textAlign: 'left' }]}>{p.title}</Text>
        </Animated.View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, marginTop: 6 }} pointerEvents="box-none">
        <View style={styles.pill}>
          <Frost radius={PILL / 2} />
          <View style={styles.pillCell}>{p.like}</View>
          <View style={styles.pillSep} />
          <View style={styles.pillCell}>{p.fx}</View>
        </View>
        <View style={styles.controls}>
          <Frost radius={22} />
          <Btn onPress={p.prev}>
            <SkipGlyph dir="back" size={24} color={TEXT} />
          </Btn>
          <Btn onPress={p.togglePlay} bg={playBg}>
            {p.loading ? <ActivityIndicator color="#1b1510" /> : <PlayPauseGlyph playing={p.isPlaying} size={26} color="#1b1510" />}
          </Btn>
          <Btn onPress={p.next}>
            <SkipGlyph dir="forward" size={24} color={TEXT} />
          </Btn>
        </View>
      </View>
    </Animated.View>
  );
}

// Glass slightly darker than the background. NO real blur layer (BlurView): the smoke behind is already soft so extra blur looks almost
// the same, while each blur layer must be recomputed EVERY frame because the smoke is always moving — 3 such layers overloaded the GPU, especially
// during screen recording (the iPhone draws the app while also encoding video). Replaced by a clear dark layer + a thin bright rim at the top edge
function Frost({ radius }: { radius: number }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: 'rgba(8,8,14,0.32)' }]}>
      <View style={{ position: 'absolute', left: radius * 0.6, right: radius * 0.6, top: 0, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.28)' }} />
    </View>
  );
}

// Background: colored smoke extracted from the cover (theme/effects/smoke.ts), rolling continuously at a moderate pace. Song change: smoke colors shift gradually (~1 s)
const SMOKE_DIV = 5; // draw at 1/5 size then scale up
const FALLBACK: number[][] = [
  [0.16, 0.2, 0.4],
  [0.45, 0.3, 0.6],
  [0.2, 0.42, 0.62],
  [0.1, 0.12, 0.24],
];
// Fallback smoke colors from one hex color (#RRGGBB): that color + 3 darker / lighter variants
function fromColor(hex?: string): number[][] | null {
  const m = hex ? /^#?([0-9a-f]{6})/i.exec(hex) : null;
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const c = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  const k = (f: number) => c.map((v) => Math.min(1, v * f));
  return [k(0.9), k(1.35), k(0.6), k(0.35)];
}
const VinylBackdrop = React.memo(function VinylBackdrop({ color, grad, run, smoke }: { color?: string; grad: CoverGradient | null; run: boolean; smoke: boolean }) {
  const win = useScreenSize();
  const effect = useMemo(() => smokeShader(), []);
  const cw = Math.ceil(win.width / SMOKE_DIV);
  const ch = Math.ceil(win.height / SMOKE_DIV);
  // 30 frames / second clock, only runs while the player is showing
  const time = useSharedValue(0);
  const last = useSharedValue(0);
  const clock = useFrameCallback((f) => {
    'worklet';
    const d = f.timeSincePreviousFrame ?? 0;
    last.value += d;
    if (last.value >= 33) {
      time.value += last.value / 1000;
      last.value = 0;
    }
  }, false);
  useEffect(() => {
    clock.setActive(run && smoke);
  }, [run, smoke]); // eslint-disable-line react-hooks/exhaustive-deps
  // 4 colors: a dark version of the main color, then 3 standout colors
  const target = useMemo(() => {
    // cover colors not computed yet / can't be: build from the song's own color (track.color) so the background still changes with the new song
    const c = grad?.rgb?.length ? grad.rgb : fromColor(color) ?? FALLBACK;
    const g = (i: number) => c[i % c.length];
    return [g(0).map((v) => v * 0.42), g(1), g(0), g(2)].flat();
  }, [grad, color]);
  const from = useSharedValue(target);
  const to = useSharedValue(target);
  const k = useSharedValue(1);
  const shown = useRef(target);
  useEffect(() => {
    if (shown.current === target) return;
    // transition from the shown colors (computing the exact mid-point if songs change in a row)
    const kk = k.value;
    from.value = from.value.map((v, i) => v + (to.value[i] - v) * kk);
    to.value = target;
    shown.current = target;
    k.value = 0;
    k.value = withTiming(1, { duration: 1000, easing: Easing.inOut(Easing.cubic) });
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  const uniforms = useDerivedValue(() => {
    const a = from.value;
    const b = to.value;
    const m = (i: number) => a[i] + (b[i] - a[i]) * k.value;
    return {
      res: [cw, ch],
      time: time.value,
      c0: [m(0), m(1), m(2)],
      c1: [m(3), m(4), m(5)],
      c2: [m(6), m(7), m(8)],
      c3: [m(9), m(10), m(11)],
    };
  });
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden', backgroundColor: color || '#1a1820' }]}>
      {effect && smoke && (
        <Canvas
          style={{
            position: 'absolute',
            width: cw,
            height: ch,
            left: (win.width - cw) / 2,
            top: (win.height - ch) / 2,
            transform: [{ scale: SMOKE_DIV * 1.02 }],
          }}
        >
          <Fill>
            <Shader source={effect} uniforms={uniforms} />
          </Fill>
        </Canvas>
      )}
      {/* slight darkening so white text is always readable */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.18)' }]} />
    </View>
  );
});

// The disc's center label = the cover, spinning. Separate + memo: player redraws (several times per second while playing) don't touch this big image.
// NOT wrapped in a clip (overflow: hidden): a ~1000-point layer that's both clipped round and spinning makes the iPhone redraw the whole layer every frame
const VinylLabel = React.memo(function VinylLabel({
  id, thumb, color, LR, g, lp, sw, rot, roll,
}: { id: string; thumb?: string; color?: string; LR: number; g: Geo; lp: SharedValue<number>; sw: SharedValue<number>; rot: SharedValue<number>; roll: SharedValue<number> }) {
  const { cx0, cy0, cx1, cy1, sdx0, sdy0, sdy1 } = g;
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: mix(cx0, cx1, lp.value) + swapDX(sdx0, lp.value) * sw.value },
      { translateY: mix(cy0, cy1, lp.value) + swapDY(sdy0, sdy1, lp.value) * sw.value },
      // rolling in on player open: the label turns back an extra ~200° then returns to the right angle → looks like a rolling disc, not just sliding
      { rotate: `${rot.value + roll.value - 240 * (1 - discOpen.value)}deg` },
    ],
  }));
  // song change: the label fades out then the new image appears
  const fade = useSharedValue(1);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    fade.value = 0.25;
    fade.value = withTiming(1, { duration: 380, easing: Easing.out(Easing.cubic) });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }));
  const imgStyle = useMemo(() => ({ width: LR * 2, height: LR * 2, borderRadius: LR }), [LR]);
  return (
    <Animated.View style={[{ position: 'absolute', left: -LR, top: -LR, width: LR * 2, height: LR * 2 }, style]}>
      <View style={[StyleSheet.absoluteFill, { borderRadius: LR, backgroundColor: color || '#333' }]} />
      {!!thumb && (
        <Animated.View style={[StyleSheet.absoluteFill, fadeStyle]}>
          <SmartImage url={thumb} size={1200} style={imgStyle} />
        </Animated.View>
      )}
    </Animated.View>
  );
});

// bg (play button): slightly translucent accent (the smoke behind shows faintly) + thin bright rim
function Btn({ onPress, bg, children }: { onPress: () => void; bg?: ReturnType<typeof useAnimatedStyle>; children: React.ReactNode }) {
  const b = useBounce();
  return (
    <Pressable onPress={onPress} onPressIn={b.onPressIn} onPressOut={b.onPressOut} hitSlop={6}>
      <Animated.View style={[styles.btn, b.style]}>
        {bg && (
          <>
            <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: 16, borderCurve: 'continuous', opacity: 0.86 }, bg]} />
            <View style={[StyleSheet.absoluteFill, { borderRadius: 16, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.35)' }]} />
          </>
        )}
        {children}
      </Animated.View>
    </Pressable>
  );
}

// The disc is drawn with plain Views (circles with borders), NOT a Skia canvas anymore:
//  - when the player opens / shrinks, the player screen is "snapshotted" for smoothness — Skia canvases aren't captured → the disc vanished during
//    the transition then popped back (jerky, obvious in screen recordings); plain Views are captured normally
//  - no more bug where a Skia canvas built while hidden stays blank (it used to be rebuilt on every player open)
//  - round borders are drawn by the system, no big images, lighter on the GPU than two full-screen Skia canvases
// The whole block moves with lp (disc ⇄ lyrics) and sw (song change) like the image label
function useDiscStyle(g: Geo, lp: SharedValue<number>, sw: SharedValue<number>) {
  const { cx0, cy0, cx1, cy1, sdx0, sdy0, sdy1 } = g;
  return useAnimatedStyle(() => ({
    transform: [
      { translateX: mix(cx0, cx1, lp.value) + swapDX(sdx0, lp.value) * sw.value },
      { translateY: mix(cy0, cy1, lp.value) + swapDY(sdy0, sdy1, lp.value) * sw.value },
    ],
  }));
}
// circle centered at (0,0) with radius r
const ring = (r: number, extra: object) => ({ position: 'absolute' as const, left: -r, top: -r, width: r * 2, height: r * 2, borderRadius: r, ...extra });

// Disc face + grooves — under the image label: ONE prebuilt image (theme/effects/discImage). No image yet (first time, still drawing): a temporary
// black circle
const DiscUnder = React.memo(function DiscUnder({ g, lp, sw }: { g: Geo; lp: SharedValue<number>; sw: SharedValue<number> }) {
  const { R } = g;
  const style = useDiscStyle(g, lp, sw);
  const [uri, setUri] = useState(() => discImageCached(R));
  useEffect(() => {
    let alive = true;
    const id = setTimeout(() => discImage(R).then((u) => alive && u && setUri(u)), uri ? 0 : 1200);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [R]); // eslint-disable-line react-hooks/exhaustive-deps
  const S = R + discPad;
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: 0, height: 0 }, style]}>
      {uri ? (
        <RNImage source={{ uri }} fadeDuration={0} style={{ position: 'absolute', left: -S, top: -S, width: S * 2, height: S * 2 }} />
      ) : (
        <View style={ring(R, { backgroundColor: '#0b0b0c' })} />
      )}
    </Animated.View>
  );
});

// Dark ring around the label + center hole — on top of the image label (still, not spinning)
// ghost: while the player hasn't finished opening (opening / shrinking / hidden) also draw a progress bar ring with Views — the real progress bar is
// a Skia canvas, not captured in the transition snapshot, so it would vanish and reappear
const DiscOver = React.memo(function DiscOver({ g, lp, sw }: { g: Geo; lp: SharedValue<number>; sw: SharedValue<number> }) {
  const { R } = g;
  const LR = R * LABEL;
  const style = useDiscStyle(g, lp, sw);
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: 0, height: 0 }, style]}>
      <View style={ring(LR + 3, { borderWidth: 3.5, borderColor: '#0b0b0b' })} />
      <View style={ring(LR + 4, { borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' })} />
      <View style={ring(11, { backgroundColor: '#6d6862' })} />
      <View style={ring(7.5, { backgroundColor: '#c9c3bb' })} />
      <View style={ring(5, { backgroundColor: '#050505' })} />
    </Animated.View>
  );
});

// FAKE progress bar ring (plain View): during the transition the whole player is snapshotted and the snapshot lacks anything drawn with
// Skia → the fake ring stands in for the progress bar's track. Always mounted, only shown while the player isn't fully open (reads the player's openness
// directly on the UI thread: building it right as the player starts shrinking caused a 60–75 ms first frame).
// A full circle is longer than the real bar → dragging the player down showed the bar "stretching out to both sides". The real bar always runs from x = M to
// x = W − M (in both disc and lyrics view) → clipping the fake ring to exactly that band lines it up with the real bar
const GhostArc = React.memo(function GhostArc({ g, lp, sw, W, H }: { g: Geo; lp: SharedValue<number>; sw: SharedValue<number>; W: number; H: number }) {
  const style = useDiscStyle(g, lp, sw);
  const { gx0a, gx0b, gx1a, gx1b } = g;
  const clip = useAnimatedStyle(() => {
    const k = lp.value;
    const l = mix(gx0a, gx0b, k);
    return { left: l, width: Math.max(0, mix(gx1a, gx1b, k) - l), opacity: playerProgress.value > 0.995 ? 0 : 1 };
  });
  const back = useAnimatedStyle(() => ({ left: -mix(gx0a, gx0b, lp.value) }));
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, height: H, overflow: 'hidden' }, clip]}>
      <Animated.View style={[{ position: 'absolute', top: 0, width: W, height: H }, back]}>
        <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: 0, height: 0 }, style]}>
          <View style={ring(g.r + 1.5, { borderWidth: 3, borderColor: 'rgba(255,255,255,0.18)' })} />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
});

// Curved progress bar: only this part reads the played time (changes several times per second). Follows the disc when switching to lyrics
const VinylArc = React.memo(function VinylArc({
  g, lp, accent, scrubSV, posSV, holdRef, playing, duration, loading, failed,
}: {
  g: Geo; lp: SharedValue<number>; accent: SharedValue<string>; scrubSV: SharedValue<number>; posSV: SharedValue<number>;
  holdRef: React.MutableRefObject<{ v: number; t: number }>; playing: boolean; duration: number; loading: boolean; failed: boolean;
}) {
  const t = useT();
  const progress = useProgress();
  markRender('time bar');
  // while drag-seeking (the seek gesture lives in VinylPlayer): the left time label only updates when the SECOND changes (no redraw every frame)
  const durSV = useSharedValue(duration);
  useEffect(() => {
    durSV.value = duration;
  }, [duration]); // eslint-disable-line react-hooks/exhaustive-deps
  const [scrubSec, setScrubSec] = useState<number | null>(null);
  useAnimatedReaction(
    () => (scrubSV.value < 0 ? -1 : Math.floor(scrubSV.value * durSV.value)),
    (v, prev) => {
      if (v !== prev) scheduleOnRN(setScrubSec, v < 0 ? null : v);
    }
  );
  // The knob follows the playing time: the player reports time every ~0.5 s → before, the knob jumped in steps. Now on each report the knob moves STEADILY
  // (linearly) to where it will be in 0.5 s → seamless. Big jumps (song change, seeking with another control) glide quickly over 250 ms
  const h = holdRef.current;
  const holding = h.v >= 0 && Date.now() - h.t < 2500 && Math.abs(progress - h.v * duration) > 1.5;
  useEffect(() => {
    if (duration <= 0 || scrubSV.value >= 0) return;
    if (holdRef.current.v >= 0) {
      if (holding) return;
      holdRef.current.v = -1;
    }
    const now = Math.min(1, progress / duration);
    const jump = Math.abs(now - posSV.value) * duration > 2;
    if (jump || !playing) posSV.value = withTiming(now, { duration: jump ? 250 : 150, easing: Easing.bezier(0.23, 1, 0.32, 1) });
    else posSV.value = withTiming(Math.min(1, (progress + 0.5) / duration), { duration: 500, easing: Easing.linear });
  }, [progress, duration, playing]); // eslint-disable-line react-hooks/exhaustive-deps
  const curSec = scrubSec ?? (holding ? h.v * duration : progress);
  const cur = fmt(curSec);
  const right = loading ? t('common.loading') : failed ? t('np.failed') : fmt(duration);

  // ---- drawn by lp (knob position: posSV, on the UI thread)
  // The Skia (Canvas) version sometimes didn't draw when opening the player (so it was switched to react-native-svg). SVG is a plain iOS
  // native view so it doesn't depend on the Metal layer like Skia. The geometry is unchanged: an arc centered at (cx, cy), radius r, running from the
  // song-start angle to the song-end angle; the time labels are plain text rotated along the tangent at the two ends of the text path (short text, very large arc → nearly
  // identical to the old version's curved text)
  const { r, rt, cx0, cy0, cx1, cy1, a0, a1, b0, b1, ta0, ta1, tb0, tb1 } = g;
  const trackProps = useAnimatedProps(() => {
    const k = lp.value;
    return { d: svgArc(mix(cx0, cx1, k), mix(cy0, cy1, k), r, mix(a0, b0, k), mix(a1, b1, k)) };
  });
  const fillProps = useAnimatedProps(() => {
    const k = lp.value;
    const s0 = mix(a0, b0, k);
    return { d: svgArc(mix(cx0, cx1, k), mix(cy0, cy1, k), r, s0, mix(s0, mix(a1, b1, k), posSV.value)), stroke: accent.value };
  });
  const knobProps = useAnimatedProps(() => {
    const k = lp.value;
    const a = mix(mix(a0, b0, k), mix(a1, b1, k), posSV.value);
    return { cx: mix(cx0, cx1, k) + r * Math.cos(a), cy: mix(cy0, cy1, k) + r * Math.sin(a), r: scrubSV.value >= 0 ? 9 : 6.5 };
  });
  const leftLabel = useAnimatedStyle(() => labelAt(lp.value, cx0, cx1, cy0, cy1, rt, ta0, tb0));
  const rightLabel = useAnimatedStyle(() => labelAt(lp.value, cx0, cx1, cy0, cy1, rt, ta1, tb1));

  return (
    <>
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
        <AnimatedSvgPath animatedProps={trackProps} stroke="rgba(255,255,255,0.18)" strokeWidth={3} strokeLinecap="round" fill="none" />
        <AnimatedSvgPath animatedProps={fillProps} strokeWidth={3} strokeLinecap="round" fill="none" />
        <AnimatedSvgCircle animatedProps={knobProps} fill="#FFFFFF" />
      </Svg>
      {/* time labels: a 0×0 frame placed at the start of the text path, rotated along the tangent; the text sits on the frame origin (left: starts at the origin,
          right: ends at the origin) */}
      <Animated.View pointerEvents="none" style={[styles.label, leftLabel]}>
        <Text numberOfLines={1} style={[styles.labelText, { left: 0 }]}>{cur}</Text>
      </Animated.View>
      <Animated.View pointerEvents="none" style={[styles.label, rightLabel]}>
        <Text numberOfLines={1} style={[styles.labelText, { right: 0, textAlign: 'right' }, failed && { color: '#FF8A80' }]}>{right}</Text>
      </Animated.View>
    </>
  );
});

const styles = StyleSheet.create({
  grabberWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  grabber: { width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.45)' },
  icons: { position: 'absolute', gap: 8 },
  vol: { position: 'absolute', width: 40, height: 230, alignItems: 'center', gap: 6 },
  volSign: { color: TEXT2, fontWeight: '700', fontSize: 15 },
  info: { position: 'absolute', left: 64, right: 64, alignItems: 'center' },
  artist: { color: TEXT2, fontSize: 14, fontWeight: '600', letterSpacing: 0.3 },
  title: { color: TEXT, fontSize: 24, fontWeight: '800', letterSpacing: -0.3, marginTop: 2 },
  ctlWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  controls: {
    flexDirection: 'row', alignItems: 'center', gap: 6, padding: 6, borderRadius: 22, borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.12)',
  },
  pill: {
    height: PILL, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, borderRadius: PILL / 2, borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.12)',
  },
  pillCell: { width: 52, height: PILL, alignItems: 'center', justifyContent: 'center' },
  pillSep: { width: StyleSheet.hairlineWidth * 2, height: 20, backgroundColor: 'rgba(255,255,255,0.28)' },
  label: { position: 'absolute', left: 0, top: 0, width: 0, height: 0 },
  labelText: { position: 'absolute', bottom: -3, width: 120, color: TEXT2, fontSize: 12, fontWeight: '600', fontFamily: Platform.select({ ios: 'Helvetica Neue', default: undefined }) },
  btn: { width: 62, height: 56, borderRadius: 16, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
});
