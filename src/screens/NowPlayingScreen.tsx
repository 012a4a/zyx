import { skinMode, skinPalette } from '../theme/skin';
import { ACCENTS } from '../theme/accents';
import { useRenderProbe } from '../components/JankMonitor';
import React, { useCallback, useMemo, useEffect, useRef, useState } from 'react';
import { squareRadius } from '../components/Glass';
import { ActivityIndicator, Animated, Easing, Platform, Pressable, StatusBar, StyleSheet, View } from 'react-native';
import { Text } from '../components/T';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useCoverTint } from '../theme/coverTint';
import { useT } from '../i18n';
import { usePlayerPick, useProgress } from '../player/PlayerProvider';
import { useContentInsets } from '../components/FloatingDock';
import { Cover, SmartImage } from '../components/Cover';
import { CloseZone, usePlayerTransition } from '../components/PlayerTransition';
import { Slider } from '../components/Slider';
import { LyricsView } from '../components/LyricsView';
import { useLyrics } from '../music/lyrics';
import { audio, musicSupported } from '../music/lazy';
import { QueueSheet } from '../components/QueueSheet';
import { useSongMenu } from '../components/useSongMenu';
import { liveSleepTimer, sleepLeftMinutes, useSleepTimerSheet } from '../components/sleepTimerSheet';
import { useSleepTimer } from '../player/sleepTimer';
import { useActionSheet, useSheetOpen } from '../components/ActionSheet';
import { useFxMode, useFxSpeed } from '../player/fxEngine';
import { useSoundSheet } from '../components/SoundSheet';
import RNMaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import RAnimated, { Easing as REasing, interpolate, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { PlayPauseGlyph, SkipGlyph, useBounce } from '../components/PlayerIcons';
import { Tap } from '../components/Tap';
import { VectorIcon, type VectorOp } from '../components/VectorIcon';
import { scheduleOnRN } from 'react-native-worklets';
import { useScreenSize } from '../components/ScreenSize';
import { crumb } from '../data/applog';
import { VinylPlayer } from './VinylPlayer';

// The library's type declarations don't match React 19 yet, cast to use it as a normal component
const MaskedView = RNMaskedView as unknown as React.ComponentType<any>;

const USE_NATIVE = Platform.OS !== 'web';

const fmt = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
// Text / icon colours of the player. White on the blurred cover normally; the Pop player (27/11) draws on a flat
// pastel of the cover colour, so NowPlayingScreen switches these to dark ink there (or keeps light on dark covers)
let FG = '#FFFFFF';
let SOFT = 'rgba(255,255,255,0.65)';
let LIGHT = false; // the player lies on a light surface (Pop on a pale cover, Dot / Material in their light theme): dark ink
let SKL = false; // ... and that surface is a flat style's own light theme
let POP = false; // Pop player: flat background, outlined art and buttons
let POP_DARK = false; // Pop player on a dark cover colour
const POP_INK_SHADOW = { off: 3, color: '#111111' }; // the 3px ink shadow of the small Pop player buttons
// Color of active buttons (shuffle, repeat, lyrics, audio mode...): follows the theme accent, reassigned on each render.
// A too-dark accent (e.g. coffee brown) is mixed with white to brighten it, otherwise it disappears on the player's dark background
let ON = '#1ED760';
function onColor(hex: string) {
  const h = hex.replace('#', '').slice(0, 6);
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  if (Number.isNaN(n)) return '#1ED760';
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum < 0.45) {
    const k = Math.min(0.6, 0.45 - lum + 0.25);
    r = Math.round(r + (255 - r) * k);
    g = Math.round(g + (255 - g) * k);
    b = Math.round(b + (255 - b) * k);
  }
  return `rgb(${r},${g},${b})`;
}

// Pop player controls (mockup 27/11): skip buttons are outlined white squares with a hard shadow, play is a big
// solid square (ink on light covers, light on dark covers)
const popSkip = (k: number) => ({
  height: 54 * k,
  width: 54 * k,
  borderRadius: squareRadius(54 * k), // Theme Studio → Button shape
  borderCurve: 'continuous' as const,
  backgroundColor: '#FFFFFF',
  borderWidth: 2.5,
  borderColor: '#111111',
  boxShadow: '4px 4px 0px #111111',
});
const popPlay = (k: number) => ({
  width: 74 * k,
  height: 74 * k,
  borderRadius: squareRadius(74 * k),
  borderCurve: 'continuous' as const,
  backgroundColor: POP_DARK ? '#F4F4F0' : '#111111',
  boxShadow: `5px 5px 0px ${POP_DARK ? '#000000' : 'rgba(0,0,0,0.3)'}`,
});
// Pop: shuffle / repeat are outlined tiles like the skip buttons; turning them on only changes the colour to lime
const popToggle = (on: boolean) => ({
  width: 44,
  height: 44,
  backgroundColor: on ? '#D4F25A' : '#FFFFFF',
  borderRadius: squareRadius(44),
  borderWidth: 2.5,
  borderColor: '#111111',
  boxShadow: '3px 3px 0px #111111',
});
// Pop: like / more buttons next to the title — outlined white circles; liked = coral
const popRound = (on: boolean) => ({
  width: 38,
  height: 38,
  borderRadius: 19,
  backgroundColor: on ? '#FF7A59' : '#FFFFFF',
  borderWidth: 2.5,
  borderColor: '#111111',
  boxShadow: '3px 3px 0px #111111',
});
const popPlayInk = () => (POP_DARK ? '#111111' : '#D4F25A');

// Repeat button: two arrows running around a rounded square (drawn with Skia, 24×24 frame).
//  - off: dim white
//  - repeat all: lit in the accent
//  - repeat one: lit in the accent + a 1 in the middle of the square
const REPEAT_PATH = 'M4 12.5V8.5A3.5 3.5 0 0 1 7.5 5H18.5M15.5 2L18.5 5L15.5 8M20 11.5V15.5A3.5 3.5 0 0 1 16.5 19H5.5M8.5 22L5.5 19L8.5 16';
const skia = Platform.OS === 'web' ? null : (require('@shopify/react-native-skia') as typeof import('@shopify/react-native-skia'));
// Every icon in the bottom row uses the same frame size so they look even
const ICON = 24;
const TITLE_SCALE = 0.72; // the title shrinks to this when it flies to the top (next to the small image)
const PLAY = 66; // play button diameter
const REPEAT_SIZE = ICON;

// Lyrics button: three lines (last one short) + an eighth note on the right (from the "Seas – Lyrics & queue icons" test page).
// The note stem + flag is ONE continuous stroke (not pieced together), the note head touches the stem edge exactly
const LYRICS_OPS: VectorOp[] = [
  { d: 'M2.5 5H12.5M2.5 8.6H12.5M2.5 12.2H8', stroke: 1.8, round: true },
  { d: 'M16 17.8V4.2A4.9 4.9 0 0 1 20.9 9.1', stroke: 1.8, round: true },
  { circle: [13.2, 17.8, 3.7] },
];
// Queue button: a pill (playing song) + two lines + a plus sign (centered on the two lines)
const QUEUE_OPS: VectorOp[] = [
  { d: 'M5.75 3.75H18.25A2.75 2.75 0 0 1 18.25 9.25H5.75A2.75 2.75 0 0 1 5.75 3.75Z', stroke: 1.8, round: true },
  { d: 'M3 14.5H11M3 19.5H11M17.5 13.5V20.5M14 17H21', stroke: 1.8, round: true },
];
function QueueIcon({ size = ICON, color = SOFT }: { size?: number; color?: string }) {
  if (!skia) return <Ionicons name="list" size={size} color={color} />;
  return <VectorIcon ops={QUEUE_OPS} size={size} color={color} />;
}
function LyricsIcon({ on, color: forced }: { on: boolean; color?: string }) {
  const color = forced ?? (on ? ON : SOFT);
  if (!skia) return <Ionicons name="chatbox-ellipses-outline" size={ICON} color={color} />;
  // Drawn to an image (no live Skia canvas): a Skia canvas disappears while the player zooms in / out
  return <VectorIcon ops={LYRICS_OPS} size={ICON} color={color} />;
}

const REPEAT_OPS: VectorOp[] = [{ d: REPEAT_PATH, stroke: 2 }];
function RepeatIcon({ mode, color: forced }: { mode: 'off' | 'all' | 'one'; color?: string }) {
  const on = mode !== 'off';
  const color = forced ?? (on ? ON : SOFT);
  return (
    <View style={{ alignItems: 'center' }}>
      <View style={{ width: REPEAT_SIZE, height: REPEAT_SIZE }}>
        {skia ? (
          <VectorIcon ops={REPEAT_OPS} box={24} size={REPEAT_SIZE} color={color} />
        ) : (
          <Ionicons name="repeat" size={REPEAT_SIZE} color={color} />
        )}
        {mode === 'one' && (
          <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]} pointerEvents="none">
            <Text style={{ color, fontSize: 9, fontWeight: '900', lineHeight: 11, includeFontPadding: false }}>1</Text>
          </View>
        )}
      </View>

    </View>
  );
}

// Song change: cover and title slide in from the new song's side (next / auto-advance: from the right; previous: from the left),
// fading in and settling to full size (smooth, no bounce)
let swapDir = 1;
function TrackSwap({ id, children, dist = 36, style }: { id: string; children: React.ReactNode; dist?: number; style?: any }) {
  const x = useSharedValue(0);
  const o = useSharedValue(1);
  const sc = useSharedValue(1);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    x.value = swapDir * dist;
    o.value = 0.2;
    sc.value = 0.96;
    const ease = { duration: 320, easing: REasing.out(REasing.cubic) };
    x.value = withTiming(0, ease);
    o.value = withTiming(1, { duration: 280 });
    sc.value = withTiming(1, ease);
    swapDir = 1;
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const st = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateX: x.value }, { scale: sc.value }] }));
  return <RAnimated.View style={[style, st]}>{children}</RAnimated.View>;
}

// Control row button: shrinks slightly on press, eases back on release.
// Pop player: the outlined box sinks onto its own hard shadow like every other Pop button (pop = its shadow size / colour)
function CtlBtn({ onPress, style, children, pop }: { onPress: () => void; style?: any; children: React.ReactNode; pop?: { off: number; color: string } }) {
  const b = useBounce();
  if (pop)
    return (
      <Tap kind="button" shadow="self" popOffset={pop.off} popColor={pop.color} onPress={onPress} hitSlop={10} style={[style, { alignItems: 'center', justifyContent: 'center' }]}>
        {children}
      </Tap>
    );
  return (
    <Pressable onPress={onPress} onPressIn={b.onPressIn} onPressOut={b.onPressOut} hitSlop={10} style={style}>
      <RAnimated.View style={[{ alignItems: 'center', justifyContent: 'center' }, b.style]}>{children}</RAnimated.View>
    </Pressable>
  );
}

// Like: the icon swells smoothly, 6 small particles burst out and fade (only when turning on)
function LikePop({ on, color, children }: { on: boolean; color: string; children: React.ReactNode }) {
  const pop = useSharedValue(1);
  const burst = useSharedValue(0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    pop.value = 0.75;
    pop.value = withTiming(1, { duration: 260, easing: REasing.out(REasing.cubic) });
    if (on) {
      burst.value = 0;
      burst.value = withTiming(1, { duration: 520, easing: REasing.out(REasing.cubic) });
    }
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  const iconStyle = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center' }}>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Particle key={i} i={i} burst={burst} color={color} />
      ))}
      <RAnimated.View style={iconStyle}>{children}</RAnimated.View>
    </View>
  );
}
function Particle({ i, burst, color }: { i: number; burst: { value: number }; color: string }) {
  const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
  const style = useAnimatedStyle(() => {
    const t = burst.value;
    const d = 6 + 16 * t;
    return {
      opacity: t <= 0 || t >= 1 ? 0 : 1 - t,
      transform: [{ translateX: Math.cos(a) * d }, { translateY: Math.sin(a) * d }, { scale: 1 - 0.5 * t }],
    };
  });
  return <RAnimated.View pointerEvents="none" style={[{ position: 'absolute', width: 5, height: 5, borderRadius: 3, backgroundColor: color }, style]} />;
}

// Remember whether lyrics or the cover was showing, so swiping down and reopening the player keeps it
let lyricsOpen = false;
// Measured player layout sizes (kept across player opens / closes)
const layoutMemo = { blockH: 52, slotW: 0, infoH: 0, headerH: 0 };
const posMemo = { ax: 0, ay: 0, lx: 0, ly: 0, ok: false };


// Player screen: picks the layout. The Vinyl style (portrait) is a SEPARATE component with only what it needs — before it lived
// inside the normal player so every render ran all ~30 hooks / effects of the normal layout (~50 ms on the JS thread each time)
export function NowPlayingScreen({ onClose }: { onClose: () => void }) {
  const { theme } = useTheme();
  const win = useScreenSize();
  // Vinyl is used in landscape too (disc left · lyrics right, VinylPlayer switches layout itself) → rotating doesn't switch to the normal player
  const tint = useCoverTint();
  POP = theme.style === 'pop' && theme.player.look !== 'vinyl';
  POP_DARK = POP && (tint ? tint.pop.dark : theme.colors.glassTint === 'dark');
  SKL = !POP && !!skinMode.id && !playerSkinDark(theme);
  LIGHT = (POP && !POP_DARK) || SKL;
  const sk = SKL ? playerSkin(theme) : null;
  FG = sk ? sk.ink : POP && !POP_DARK ? '#111111' : '#FFFFFF';
  SOFT = sk ? sk.soft : POP && !POP_DARK ? 'rgba(17,17,17,0.62)' : 'rgba(255,255,255,0.65)';
  if (theme.player.look === 'vinyl') return <VinylNowPlaying onClose={onClose} />;
  return <ClassicNowPlaying onClose={onClose} />;
}

// The player's colours in the flat styles (11/12): the player lies on the palette's own background, so it follows the
// style's light / dark switch like every other screen. The vinyl player keeps its dark stage.
type PlayerTheme = { style: string; player: { look?: string }; dot: { dark: boolean }; material: { dark: boolean; accent: keyof typeof ACCENTS } };
function playerSkinDark(theme: PlayerTheme) {
  if (theme.player.look === 'vinyl') return true;
  return theme.style === 'material' ? theme.material.dark : theme.style === 'dot' ? theme.dot.dark : true;
}
function playerSkin(theme: PlayerTheme) {
  const dark = playerSkinDark(theme);
  if (theme.style === 'material') {
    const d = skinPalette('material', dark, ACCENTS[theme.material.accent].dark.accent);
    return { bg: d.colors.bg, key: d.colors.accent, onKey: d.colors.onAccent, tonal: d.look.tonal, track: d.look.dn, ink: d.colors.text, soft: d.colors.textSecondary };
  }
  if (theme.style === 'dot' && !dark) {
    const d = skinPalette('dot', false, '');
    return { bg: d.colors.bg, key: d.colors.text, onKey: d.colors.bg, tonal: d.look.up, track: d.look.dn, ink: d.colors.text, soft: d.colors.textSecondary };
  }
  return { bg: '#0A0A0A', key: '#F2F2EE', onKey: '#0A0A0A', tonal: 'rgba(255,255,255,0.14)', track: 'rgba(255,255,255,0.22)', ink: '#FFFFFF', soft: 'rgba(255,255,255,0.65)' };
}

// Audio mode button (shared by both players): opens the sound sheet (SoundSheet)
function useFxPicker() {
  const fxMode = useFxMode();
  const fxSpeed = useFxSpeed();
  const fxOn = fxMode !== 'off' || fxSpeed !== 'normal';
  const pickFx = useSoundSheet();
  const ref = useRef(pickFx);
  ref.current = pickFx;
  const stable = useCallback(() => ref.current(), []);
  return { fxOn, pickFx: stable };
}

const V_ICON = { width: 40, height: 40, alignItems: 'center' as const, justifyContent: 'center' as const };

function VinylNowPlaying({ onClose }: { onClose: () => void }) {
  const { theme, landscape } = useTheme();
  ON = onColor(theme.colors.accent);
  const t = useT();
  const { fxOn, pickFx } = useFxPicker();
  const {
    track, isPlaying, duration, loading, failed,
    togglePlay, next, prev, seekTo, shuffle, repeat, toggleShuffle, cycleRepeat, liked, toggleLike,
  } = usePlayerPick('track', 'isPlaying', 'duration', 'loading', 'failed', 'togglePlay', 'next', 'prev', 'seekTo', 'shuffle', 'repeat', 'toggleShuffle', 'cycleRepeat', 'liked', 'toggleLike');
  const idle = track.id === 'none';
  const title = idle ? t('np.idleTitle') : track.title;
  const artist = idle ? t('np.idleArtist') : track.artist;
  const swipe = usePlayerTransition();
  // Lyrics: portrait remembers the user's choice; landscape always opens with lyrics shown (disc left · lyrics right), rotating back to portrait restores
  // the previous state. Computed straight from the orientation in this render — before it was changed with setState in an effect after rotating
  // → the player redrew 1–2 extra times (~60 ms each) right while rotating
  const [portLyrics, setPortLyrics] = useState(() => lyricsOpen);
  const [landLyrics, setLandLyrics] = useState(true);
  const [seenLand, setSeenLand] = useState(landscape);
  if (seenLand !== landscape) {
    setSeenLand(landscape);
    if (landscape && !landLyrics) setLandLyrics(true);
  }
  const showLyrics = landscape ? landLyrics : portLyrics;
  const landRef = useRef(landscape);
  landRef.current = landscape;
  const setShowLyrics = useCallback((v: boolean | ((p: boolean) => boolean)) => {
    if (landRef.current) setLandLyrics((p) => (typeof v === 'function' ? v(p) : v));
    else setPortLyrics((p) => (lyricsOpen = typeof v === 'function' ? v(p) : v));
  }, []);
  const [queueOpen, setQueueOpen] = useState(false);
  // preload lyrics as soon as the player shows → swiping the disc up shows text right away
  const lyr = useLyrics(track, showLyrics || swipe.active, duration);
  useRenderProbe('Player', { theme, track, isPlaying, duration, loading, failed, shuffle, repeat, liked, active: swipe.active, moving: swipe.moving, showLyrics, queueOpen, lyr: lyr.lyrics, lyrSt: lyr.status, fxOn });
  const isLiked = liked.has(track.id);
  const goPrev = useCallback(() => {
    swapDir = -1;
    prev();
  }, [prev]);

  // Parts prebuilt with useMemo: only rebuilt when they themselves change
  const lyricsNode = useMemo(() => <LyricsView status={lyr.status} lyrics={lyr.lyrics} onSeek={seekTo} fadeStops={[0.3, 0.6]} />, [lyr.status, lyr.lyrics, seekTo]);
  const volume = useMemo(() => <VolumeBar vertical />, []);
  const likeNode = useMemo(
    () => (
      <Tap kind="button" radius={20} haptic="light" onPress={() => track.id !== 'none' && toggleLike(track.id)} hitSlop={6} style={V_ICON}>
        <LikePop on={isLiked} color={ON}>
          <Ionicons name={isLiked ? 'heart' : 'heart-outline'} size={22} color={isLiked ? ON : '#FFFFFF'} />
        </LikePop>
      </Tap>
    ),
    [isLiked, track.id, toggleLike, theme.colors.accent] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const fxNode = useMemo(
    () => (
      <Tap kind="button" radius={20} onPress={pickFx} hitSlop={10} style={styles.sideBtn}>
        <Ionicons name={fxOn ? 'headset' : 'headset-outline'} size={22} color={fxOn ? ON : SOFT} />
      </Tap>
    ),
    [fxOn, pickFx, theme.colors.accent] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const icons = useMemo(
    () => (
      <>
        <Tap kind="button" radius={20} haptic="select" onPress={() => setShowLyrics((v) => !v)} hitSlop={6} style={V_ICON}>
          <LyricsIcon on={showLyrics} />
        </Tap>
        <Tap kind="button" radius={20} onPress={() => setQueueOpen(true)} hitSlop={6} style={V_ICON}>
          <QueueIcon />
        </Tap>
        <CtlBtn onPress={toggleShuffle} style={V_ICON}>
          <Ionicons name="shuffle" size={ICON} color={shuffle ? ON : SOFT} />
        </CtlBtn>
        <CtlBtn onPress={cycleRepeat} style={V_ICON}>
          <RepeatIcon mode={repeat} color={repeat !== 'off' ? ON : SOFT} />
        </CtlBtn>
      </>
    ),
    [showLyrics, shuffle, repeat, toggleShuffle, cycleRepeat, setShowLyrics, theme.colors.accent] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const closeQueue = useCallback(() => setQueueOpen(false), []);
  const queue = useMemo(() => <QueueSheet visible={queueOpen} onClose={closeQueue} />, [queueOpen, closeQueue]);

  return (
    <VinylPlayer
      track={track}
      isPlaying={isPlaying}
      loading={loading}
      failed={failed}
      duration={duration}
      togglePlay={togglePlay}
      next={next}
      prev={goPrev}
      seekTo={seekTo}
      onClose={onClose}
      title={title}
      artist={artist}
      lyricsOpen={showLyrics}
      setLyricsOpen={setShowLyrics}
      lyrics={lyricsNode}
      noLyrics={lyr.status === 'done' && !lyr.lyrics}
      volume={volume}
      like={likeNode}
      fx={fxNode}
      icons={icons}
    >
      {queue}
    </VinylPlayer>
  );
}

function ClassicNowPlaying({ onClose }: { onClose: () => void }) {
  const { theme } = useTheme();
  ON = SKL ? (theme.style === 'material' ? theme.colors.accent : theme.colors.accentText) : POP && !POP_DARK ? theme.colors.accentText : onColor(theme.colors.accent);
  const popTint = useCoverTint();
  const sheet = useActionSheet();
  // Queue / action sheet open: flatten the two book pages. A 3D-tilted page leans forward so the iPhone draws it
  // over everything above it (queue, the "Add to playlist" sheet), even when those sheets are on a higher layer
  const sheetOpen = useSheetOpen();
  const t = useT();
  // Audio mode: the sound sheet is shared with the Vinyl player
  const { fxOn, pickFx } = useFxPicker();
  const FxButton = (
    <Tap kind="button" radius={20} onPress={pickFx} hitSlop={10} style={styles.sideBtn}>
      <Ionicons name={fxOn ? 'headset' : 'headset-outline'} size={22} color={fxOn ? ON : SOFT} />
    </Tap>
  );
  const pad = useContentInsets();
  const songMenu = useSongMenu();
  const sleep = useSleepTimerSheet();
  const {
    track, isPlaying, duration, loading, failed,
    togglePlay, next, prev, seekTo, shuffle, repeat, toggleShuffle, cycleRepeat, liked, toggleLike,
  } = usePlayerPick('track', 'isPlaying', 'duration', 'loading', 'failed', 'togglePlay', 'next', 'prev', 'seekTo', 'shuffle', 'repeat', 'toggleShuffle', 'cycleRepeat', 'liked', 'toggleLike');
  // Nothing played yet: show a hint in the chosen language
  const idle = track.id === 'none';
  const title = idle ? t('np.idleTitle') : track.title;
  const artist = idle ? t('np.idleArtist') : track.artist;

  // Report the big cover's position so when the player opens, the mini player's album image flies to exactly this spot.
  // Areas wrapped in <CloseZone> allow swiping down to exit.
  const swipe = usePlayerTransition();

  const [showLyrics, setShowLyricsState] = useState(() => lyricsOpen);
  const setShowLyrics = (v: boolean | ((p: boolean) => boolean)) =>
    setShowLyricsState((p) => (lyricsOpen = typeof v === 'function' ? v(p) : v));
  const [queueOpen, setQueueOpen] = useState(false);

  // Landscape: the app rotates with the phone (no rotate button anymore). Close the player by swiping down
  const win = useScreenSize();
  const landscape = win.width > win.height;
  // Rotation timing marks (log 4/12: the player froze 0.6-1.7 s on rotation): the next freeze line lists these crumbs
  const rotRef = useRef(landscape);
  if (rotRef.current !== landscape) {
    rotRef.current = landscape;
    crumb(`player: rotating ${landscape ? 'portrait → landscape' : 'landscape → portrait'}, drawing`);
  }
  const rotMounted = useRef(false);
  useEffect(() => {
    if (!rotMounted.current) {
      rotMounted.current = true; // not a rotation: first render
      return;
    }
    crumb(`player: ${landscape ? 'landscape' : 'portrait'} layout drawn`);
  }, [landscape]);
  const insets = useSafeAreaInsets();
  const [landLyrics, setLandLyrics] = useState(true); // in landscape, lyrics show by default
  // Measure render time + log which values changed (log: the player redrew ~2 times / second "parent redraw / own state",
  // needed to know exactly which value)
  useRenderProbe('Player', {
    theme, sheet, sheetOpen, t, fxOn, track, isPlaying, duration, loading, failed, togglePlay, next, prev, seekTo,
    shuffle, repeat, liked, pad, songMenu, moving: swipe.moving, active: swipe.active, win, insets, showLyrics, queueOpen,
  });

  const lyr = useLyrics(track, landscape ? landLyrics : showLyrics, duration);

  // ---- Cover ⇄ lyrics transition (like Apple Music): one value lp runs 0 → 1 on the UI thread, everything follows it:
  //  the big cover blurs + darkens, a small image appears at the top, the title flies up next to the small image (and shrinks),
  //  the like / menu buttons below fade, lyrics fade in from below. Closing lyrics runs it in reverse
  const lp = useSharedValue(showLyrics ? 1 : 0);
  const [lyricsMounted, setLyricsMounted] = useState(showLyrics);
  useEffect(() => {
    if (showLyrics) setLyricsMounted(true);
    lp.value = withTiming(showLyrics ? 1 : 0, { duration: 460, easing: REasing.bezier(0.25, 0.8, 0.25, 1) }, (done) => {
      if (done && !showLyrics) scheduleOnRN(setLyricsMounted, false);
    });
  }, [showLyrics]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Full-screen lyrics: the header slides up, the progress bar + controls slide down and fade, lyrics take the whole screen
  const [full, setFull] = useState(false);
  const fp = useSharedValue(0);
  const [bodyH, setBodyH] = useState(0);
  const bodyHV = useSharedValue(0);
  const headerHV = useSharedValue(layoutMemo.headerH);
  useEffect(() => {
    if (!showLyrics && full) setFull(false);
  }, [showLyrics]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    fp.value = withTiming(full ? 1 : 0, { duration: 380, easing: REasing.bezier(0.25, 0.8, 0.25, 1) });
  }, [full]); // eslint-disable-line react-hooks/exhaustive-deps
  // The title's position in two places (measured with onLayout): under the cover (a) and at the top next to the small image (l)
  const ax = useSharedValue(posMemo.ax), ay = useSharedValue(posMemo.ay), lx = useSharedValue(posMemo.lx), ly = useSharedValue(posMemo.ly);
  const measured = useSharedValue(posMemo.ok ? 1 : 0); // only show the title once both positions are known (avoids a flash at the top-left)
  // Measured sizes are remembered for the next player open (layoutMemo, outside the component): opening the player has the right numbers at once,
  // no redrawing several times mid-zoom (each mid-way redraw makes the open animation jerk)
  const [blockH, setBlockHRaw] = useState(layoutMemo.blockH); // height of the title + artist block (large text)
  const [slotW, setSlotWRaw] = useState(layoutMemo.slotW); // width reserved for the title under the cover
  const [infoH, setInfoHRaw] = useState(layoutMemo.infoH); // height of the title area below (the cover stops right above it)
  const [headerH, setHeaderHRaw] = useState(layoutMemo.headerH); // header (drag bar + small image row): lyrics start right below
  const remember = (k: keyof typeof layoutMemo, set: (v: number) => void) => (v: number) => {
    if (Math.abs(layoutMemo[k] - v) < 0.5) return;
    layoutMemo[k] = v;
    set(v);
  };
  const setBlockH = remember('blockH', setBlockHRaw);
  const setSlotW = remember('slotW', setSlotWRaw);
  const setInfoH = remember('infoH', setInfoHRaw);
  const setHeaderH = remember('headerH', setHeaderHRaw);
  const pos = useRef({ wrapY: 0, rowY: 0, slotX: 0, slotY: 0, hRowY: 0, hSlotX: 0, hSlotY: 0, side: 0 });
  const updatePos = () => {
    const q = pos.current;
    const next = { ax: q.side + q.slotX, ay: q.wrapY + q.rowY + q.slotY, lx: q.side + q.hSlotX, ly: q.hRowY + q.hSlotY };
    // Only update when the position really changes (the next player open reuses remembered numbers, the open animation doesn't redraw)
    const same = posMemo.ok && (['ax', 'ay', 'lx', 'ly'] as const).every((k) => Math.abs(posMemo[k] - next[k]) < 0.5);
    if (same) return;
    // First time: wait until all 4 spots are measured (bottom row, title slot below, top row, title slot above) before showing the title
    if (!(q.wrapY > 0 && q.hRowY > 0 && q.slotX >= 0 && q.hSlotX > 0)) return;
    Object.assign(posMemo, next, { ok: true });
    ax.value = next.ax;
    ay.value = next.ay;
    lx.value = next.lx;
    ly.value = next.ly;
    measured.value = 1;
  };
  const floatStyle = useAnimatedStyle(() => ({
    opacity: measured.value,
    transform: [
      { translateX: interpolate(lp.value, [0, 1], [ax.value, lx.value]) },
      { translateY: interpolate(lp.value, [0, 1], [ay.value, ly.value]) },
      { scale: interpolate(lp.value, [0, 1], [1, TITLE_SCALE]) },
    ],
  }));
  // The cover zooms slightly when opening lyrics. Only the IMAGE zooms, the fade mask at the bottom edge stays put: before the mask zoomed too
  // so the fade slid past the frame edge → the image was cut off at the bottom, making a line right above the progress bar
  const sharpArtStyle = useAnimatedStyle(() => ({ opacity: interpolate(lp.value, [0, 0.65], [1, 0], 'clamp') }));
  const blurArtStyle = useAnimatedStyle(() => ({ opacity: interpolate(lp.value, [0, 0.45, 1], [0, 0.95, 0.45]) }));
  const artZoomStyle = useAnimatedStyle(() => ({ transform: [{ scale: interpolate(lp.value, [0, 1], [1, 1.08]) }] }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: lp.value * 0.35 }));
  const thumbStyle = useAnimatedStyle(() => ({
    opacity: interpolate(lp.value, [0.35, 0.9], [0, 1], 'clamp'),
    transform: [{ scale: interpolate(lp.value, [0, 1], [0.6, 1]) }],
  }));
  const infoBtnsStyle = useAnimatedStyle(() => ({ opacity: interpolate(lp.value, [0, 0.4], [1, 0], 'clamp') }));
  const headerFullStyle = useAnimatedStyle(() => ({
    opacity: 1 - fp.value,
    transform: [{ translateY: -70 * fp.value }],
  }));
  const bodyFullStyle = useAnimatedStyle(() => ({
    opacity: 1 - fp.value,
    transform: [{ translateY: (bodyHV.value + 20) * fp.value }],
  }));
  // Full-screen lyrics: the lyrics frame is ALWAYS full-screen size (top at the notch, bottom at the progress bar),
  // only the visible "window" (fading edge mask) widens / narrows. The lyrics aren't re-laid out, the current line stays put
  // in its old spot; the header slides up, the bottom slides down, revealing more lines above / below.
  // (Before, the lyrics frame's top/bottom changed every frame → constant re-layout, lyrics pushed off → jank)
  const [stageH, setStageH] = useState(0);
  const stageHV = useSharedValue(0);
  const fullTop = pad.top + 8;
  const fullBottomOver = Math.max(0, bodyH - pad.bottom - 44); // the lyrics frame extends below the stage (into the bottom area)
  const boxH = Math.max(1, stageH - fullTop + fullBottomOver);
  const lyricFocus = headerH - fullTop + (stageH - headerH) / 2; // middle of the lyrics area normally
  const windowStyle = useAnimatedStyle(() => {
    const bh = Math.max(1, stageHV.value - fullTop + Math.max(0, bodyHV.value - pad.bottom - 44));
    const y0 = headerHV.value - fullTop;
    const k = Math.max(0.05, (stageHV.value - headerHV.value) / bh);
    return {
      transform: [
        { translateY: interpolate(fp.value, [0, 1], [y0, 0]) },
        { scaleY: interpolate(fp.value, [0, 1], [k, 1]) },
      ],
    };
  });
  // Full-screen button: bottom-right of the lyrics frame, just above the progress bar (only moves, no layout change)
  const lyricBtnsStyle = useAnimatedStyle(() => ({
    opacity: interpolate(lp.value, [0.5, 1], [0, 1], 'clamp'),
    transform: [{ translateY: fp.value * (bodyHV.value + 4 - (pad.bottom + 10)) }],
  }));
  const lyricsStyle = useAnimatedStyle(() => ({
    opacity: interpolate(lp.value, [0.3, 1], [0, 1], 'clamp'),
    transform: [{ translateY: interpolate(lp.value, [0, 1], [60, 0]) }],
  }));

  const isLiked = liked.has(track.id);


  const LikeButton = (
    <CtlBtn onPress={() => track.id !== 'none' && toggleLike(track.id)} style={[styles.roundBtn, SKL && { backgroundColor: playerSkin(theme).tonal }, POP && popRound(isLiked)]} pop={POP ? POP_INK_SHADOW : undefined}>
      <LikePop on={isLiked} color={POP ? '#111111' : ON}>
        <Ionicons name={isLiked ? 'heart' : 'heart-outline'} size={20} color={POP ? '#111111' : isLiked ? ON : FG} />
      </LikePop>
    </CtlBtn>
  );
  const MoreButton = (
    <CtlBtn onPress={() => track.id !== 'none' && songMenu(track, [sleep.menuEntry()])} style={[styles.roundBtn, SKL && { backgroundColor: playerSkin(theme).tonal }, POP && popRound(false)]} pop={POP ? POP_INK_SHADOW : undefined}>
      <Ionicons name="ellipsis-horizontal" size={20} color={POP ? '#111111' : FG} />
    </CtlBtn>
  );

  // Spotify style: liked = green circle with a check, not liked = outlined circle with a plus
  const SaveButton = (
    <Tap kind="button" radius={20} haptic="light" onPress={() => track.id !== 'none' && toggleLike(track.id)} hitSlop={10} style={styles.flatBtn}>
      <LikePop on={isLiked} color={ON}>
        <Ionicons name={isLiked ? 'checkmark-circle' : 'add-circle-outline'} size={30} color={isLiked ? ON : FG} />
      </LikePop>
    </Tap>
  );
  const MoreButtonFlat = (
    <Tap kind="button" radius={20} onPress={() => track.id !== 'none' && songMenu(track, [sleep.menuEntry()])} hitSlop={10} style={styles.flatBtn}>
      <Ionicons name="ellipsis-horizontal" size={24} color={FG} />
    </Tap>
  );

  // Apple Music-style background: the cover's colors blurred into big color patches, slowly drifting and rotating.
  // Two blurred image layers rotate in opposite directions so the colors keep shifting while staying very light (just rotating images)
  // While the player zooms in / out the rotation pauses (the player screen is being snapshotted, anything moving would have to be re-captured every frame)
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (swipe.moving || !swipe.active) return;
    let alive = true;
    let anim: Animated.CompositeAnimation | null = null;
    // Continue rotating from where it stopped to the end of the turn, then loop a new turn (no jump back to the old angle)
    spin.stopAnimation((v) => {
      if (!alive) return;
      anim = Animated.timing(spin, { toValue: 1, duration: Math.max(1, (1 - v) * 60000), easing: Easing.linear, useNativeDriver: USE_NATIVE });
      anim.start(({ finished }) => {
        if (!finished || !alive) return;
        spin.setValue(0); // 360° and 0° are the same angle so no jump is visible
        anim = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 60000, easing: Easing.linear, useNativeDriver: USE_NATIVE }));
        anim.start();
      });
    });
    return () => {
      alive = false;
      anim?.stop();
    };
  }, [spin, swipe.moving, swipe.active]);
  const rot1 = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const rot2 = spin.interpolate({ inputRange: [0, 1], outputRange: ['360deg', '0deg'] });
  const blobSize = Math.max(win.width, win.height) * 1.9;
  const blob = { position: 'absolute' as const, width: blobSize, height: blobSize, left: (win.width - blobSize) / 2, top: (win.height - blobSize) / 2 };
  const smallThumb = track.thumb?.replace(/=(w\d+-h\d+|s\d+)/, '=w120-h120');
  const Background = POP ? (
    // Pop: one flat colour — a pastel of the cover (dark grey for colourless covers). No blur, nothing moving
    <View style={[StyleSheet.absoluteFill, { backgroundColor: popTint?.pop.bg ?? theme.colors.bg }]} />
  ) : skinMode.id ? (
    // Dot / Material: the palette's own background, light or dark with the style's switch. No blurred cover behind
    <View style={[StyleSheet.absoluteFill, { backgroundColor: playerSkin(theme).bg }]} />
  ) : (
    <View style={[StyleSheet.absoluteFill, { overflow: 'hidden', backgroundColor: track.color || '#222' }]}>
      {smallThumb && (
        <>
          <Animated.Image source={{ uri: smallThumb }} blurRadius={70} resizeMode="cover" style={[blob, { transform: [{ rotate: rot1 }] }]} />
          <Animated.Image
            source={{ uri: smallThumb }}
            blurRadius={70}
            resizeMode="cover"
            style={[blob, { opacity: 0.6, transform: [{ rotate: rot2 }, { scaleX: -1 }, { scale: 0.8 }] }]}
          />
        </>
      )}
      {/* Slight darkening so white text is always readable */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.32)' }]} />
    </View>
  );

  // The progress bar and volume are separate components (declared outside the screen, below):
  // dragging the bar / time ticking only redraws that bar, not the whole player like before (dragging volume once dropped to 5 fps)
  const Progress = <ProgressBar duration={duration} loading={loading} failed={failed} seekTo={seekTo} />;

  // Big white ◀◀  ❚❚  ▶▶ in the middle (like Apple Music).
  // Called as a plain function (controls(true)), NOT as a component <Controls />: a component declared inside
  // the screen is seen by React as a new type after each render (the song time changes constantly) so buttons were unmounted
  // and rebuilt mid-tap → taps sometimes didn't register
  const controls = (big = true) => (
    <View style={styles.spotRow}>{controlRow(big ? 1 : 0.8)}</View>
  );

  // New-style control row: shuffle | ◀◀ | big ▶ (no circle) | ▶▶ | repeat.
  // Active buttons just light up in the theme accent (no more dot below); repeat one shows a 1. Every button bounces lightly on tap
  // Material: the transport is three solid shapes — a wide rounded block for play in the accent colour and two tonal
  // circles for skip (the Material 3 media controls)
  const MAT = skinMode.id === 'material' && !POP;
  const ps = playerSkin(theme);
  const matPlay = MAT ? { width: PLAY * 1.5, height: PLAY, borderRadius: 24, backgroundColor: ps.key } : null;
  const matInk = ps.onKey;
  // 11/12 (Tyson): all five are blocks. Skip buttons are rounded squares (they were circles), shuffle and repeat are
  // smaller squares that fill with the accent while they are on
  const matSkip = MAT ? { borderRadius: 20, backgroundColor: ps.tonal } : null;
  const matSide = (on: boolean, k: number) => (MAT ? { width: 46 * k, height: 46 * k, borderRadius: 15 * k, backgroundColor: on ? ps.key : ps.tonal } : null);
  const controlRow = (k: number) => (
    <>
      <CtlBtn onPress={toggleShuffle} style={[styles.sideBtn, POP && popToggle(shuffle), matSide(shuffle, k)]} pop={POP ? POP_INK_SHADOW : undefined}>
        <Ionicons name="shuffle" size={Math.round((POP ? 22 : MAT ? 22 : 26) * k)} color={POP ? '#111111' : MAT ? (shuffle ? ps.onKey : ps.ink) : shuffle ? ON : FG} />
      </CtlBtn>
      <CtlBtn
        onPress={() => {
          swapDir = -1;
          prev();
        }}
        style={[styles.skipSlot, { width: 52 * k }, POP && popSkip(k), matSkip && { ...matSkip, width: 60 * k, height: 60 * k }]}
        pop={POP ? { off: 4, color: '#111111' } : undefined}
      >
        <SkipGlyph dir="back" size={Math.round((POP ? 24 : MAT ? 26 : 31) * k)} color={POP ? '#111111' : MAT ? ps.ink : FG} />
      </CtlBtn>
      <CtlBtn
        onPress={togglePlay}
        style={[{ width: PLAY * k, height: PLAY * k, alignItems: 'center', justifyContent: 'center' }, POP && popPlay(k), matPlay && { ...matPlay, width: PLAY * 1.5 * k, height: PLAY * k }]}
        pop={POP ? { off: 5, color: POP_DARK ? '#000000' : 'rgba(0,0,0,0.3)' } : undefined}
      >
        {loading ? (
          <ActivityIndicator size="large" color={POP ? popPlayInk() : MAT ? matInk : FG} />
        ) : (
          <PlayPauseGlyph playing={isPlaying} size={Math.round((POP ? 32 : MAT ? 30 : 38) * k)} color={POP ? popPlayInk() : MAT ? matInk : FG} />
        )}
      </CtlBtn>
      <CtlBtn onPress={next} style={[styles.skipSlot, { width: 52 * k }, POP && popSkip(k), matSkip && { ...matSkip, width: 60 * k, height: 60 * k }]} pop={POP ? { off: 4, color: '#111111' } : undefined}>
        <SkipGlyph dir="forward" size={Math.round((POP ? 24 : MAT ? 26 : 31) * k)} color={POP ? '#111111' : MAT ? ps.ink : FG} />
      </CtlBtn>
      <CtlBtn onPress={cycleRepeat} style={[styles.sideBtn, POP && popToggle(repeat !== 'off'), matSide(repeat !== 'off', k)]} pop={POP ? POP_INK_SHADOW : undefined}>
        <RepeatIcon mode={repeat} color={POP ? '#111111' : MAT ? (repeat !== 'off' ? ps.onKey : ps.ink) : repeat !== 'off' ? ON : FG} />
      </CtlBtn>
    </>
  );
  const spotifyControls = <View style={styles.spotRow}>{controlRow(1)}</View>;

  const Volume = <VolumeBar />;

  // ================= Landscape =================
  // With lyrics: left is the image + controls, middle is lyrics, right edge is volume and buttons.
  // Without lyrics: big cover on the left, title + controls + progress bar on the right (like Apple Music in landscape)
  if (landscape) {
    const padT = Math.max(insets.top, 12);
    const padB = Math.max(insets.bottom, 12);
    const usableH = win.height - padT - padB;
    const SideButtons = (
      <View style={{ width: 44, alignItems: 'center', gap: 14, justifyContent: 'center' }}>
        <Ionicons name="volume-high" size={18} color={SOFT} />
        {/* The volume bar doesn't take the full height: the empty space above / below lets you swipe down to shrink the player */}
        <View style={{ flex: 1, maxHeight: Math.max(110, usableH - 250), alignItems: 'center' }}>
          <VolumeBar vertical />
        </View>
        <Ionicons name="volume-low" size={18} color={SOFT} />
        {/* Lyrics | audio mode | queue: three equal cells, evenly spaced */}
        <View style={{ alignItems: 'center', gap: 6, marginTop: 4 }}>
          <Tap kind="button" radius={20} haptic="select" onPress={() => setLandLyrics((v) => !v)} hitSlop={8} style={styles.sideBtn}>
            <LyricsIcon on={landLyrics} />
          </Tap>
          {FxButton}
          <Tap kind="button" radius={20} onPress={() => setQueueOpen(true)} hitSlop={8} style={styles.sideBtn}>
            <QueueIcon size={26} />
          </Tap>
          <SleepBadge color={ON} onPress={sleep.open} />
        </View>
      </View>
    );
    // The right button column + space around it (extended left and to the screen edge): swipe down here to shrink the player.
    // Before the swipe area was exactly the 44px column, almost fully taken by the volume bar so it couldn't be dragged
    const sideZone = { alignSelf: 'stretch' as const, flexDirection: 'row' as const, justifyContent: 'center' as const, marginLeft: -20, paddingLeft: 20, paddingRight: Math.max(10, insets.right - 16) }; // pushed closer to the right edge (28/11), still clear of the Dynamic Island
    // Swipe down to exit in landscape: the bar at the top edge (the whole top strip is swipeable),
    // and any empty space that isn't lyrics / a slider (left page, right button column)
    const GrabBar = (
      <CloseZone><View  style={{ position: 'absolute', top: 0, left: 0, right: 0, height: padT + 14, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 4 }}>
        <View style={{ width: 44, height: 5, borderRadius: 3, backgroundColor: SOFT }} />
      </View></CloseZone>
    );
    const rowStyle = {
      flex: 1,
      flexDirection: 'row' as const,
      paddingTop: padT,
      paddingBottom: padB,
      paddingLeft: insets.left + 20,
      paddingRight: 0,
      gap: 28,
    };

    if (!landLyrics) {
      const art = Math.max(0, Math.round(usableH * 0.8)); // a bit smaller for breathing room
      return (
        <View style={{ flex: 1 }}>
          {Background}
          <StatusBar barStyle={LIGHT ? 'dark-content' : 'light-content'} />
          <View style={rowStyle}>
            <CloseZone><View style={{ justifyContent: 'center' }} >
              <TrackSwap id={track.id}>
              <Cover track={track} size={1200} style={{ width: art, height: art, borderRadius: 12 }}>
                <Ionicons name="musical-notes" size={48} color="rgba(255,255,255,0.8)" />
              </Cover>
              </TrackSwap>
            </View></CloseZone>
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                <View style={{ flex: 1 }} />
                {LikeButton}
                {MoreButton}
              </View>
              <Text numberOfLines={1} style={[styles.title, { color: FG }, { textAlign: 'center', fontSize: 26 }]}>{title}</Text>
              <Text numberOfLines={1} style={[styles.artist, { color: SOFT }, { textAlign: 'center' }]}>{artist}</Text>
              <View style={{ marginTop: 14 }}>
                {controls(true)}
              </View>
              <View style={{ marginTop: 14 }}>{Progress}</View>
            </View>
            <CloseZone><View  style={sideZone}>{SideButtons}</View></CloseZone>
          </View>
          {GrabBar}
          <QueueSheet visible={queueOpen} onClose={() => setQueueOpen(false)} inModal />
        </View>
      );
    }

    // Bento (28/11): flat tiles, no 3D tilt. Left: big cover, title + like, time bar.
    // Middle: lyrics. Then the 5 player buttons stacked vertically, then volume + side buttons at the right edge
    const top = padT + 14; // tiles start below the grab bar
    const innerH = win.height - top - padB;
    const TILE_PAD = 14;
    const INFO_H = 98; // title row + time bar under the cover
    const art = Math.max(120, Math.min(innerH - TILE_PAD * 2 - INFO_H, Math.round(win.width * 0.4) - TILE_PAD * 2));
    const tile = POP
      ? { borderRadius: 22, borderCurve: 'continuous' as const, borderWidth: 2.5, borderColor: '#111111', backgroundColor: POP_DARK ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.32)', boxShadow: '5px 5px 0px #111111' }
      : { borderRadius: 24, borderCurve: 'continuous' as const, backgroundColor: SKL ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.07)', borderWidth: StyleSheet.hairlineWidth, borderColor: SKL ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.14)' };
    return (
      <View style={{ flex: 1 }}>
        {Background}
        <StatusBar barStyle={LIGHT ? 'dark-content' : 'light-content'} />
        <View style={[rowStyle, { paddingTop: top, gap: 12 }]}>
          <CloseZone><View style={[tile, { width: art + TILE_PAD * 2, padding: TILE_PAD, justifyContent: 'center' }]}>
            <TrackSwap id={track.id}>
              <Cover track={track} size={1200} style={{ width: art, height: art, borderRadius: POP ? 14 : 16, borderWidth: POP ? 2.5 : 0, borderColor: '#111111' }}>
                <Ionicons name="musical-notes" size={48} color="rgba(255,255,255,0.8)" />
              </Cover>
            </TrackSwap>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }}>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={[styles.title, { color: FG }, { fontSize: 19 }]}>{title}</Text>
                <Text numberOfLines={1} style={[styles.artist, { color: SOFT }, { fontSize: 14 }]}>{artist}</Text>
              </View>
              {LikeButton}
            </View>
            <View style={{ marginTop: 6 }}>{Progress}</View>
          </View></CloseZone>
          {/* Clipping happens on an inner view: overflow hidden on the outlined tile itself breaks its border and shadow at the corners */}
          <View style={[tile, { flex: 1 }]}>
            <View style={{ flex: 1, borderRadius: tile.borderRadius - 2.5, overflow: 'hidden', paddingLeft: 24, paddingRight: 10 }}>
              <LyricsView scale={0.72} status={lyr.status} lyrics={lyr.lyrics} onSeek={seekTo} ink={LIGHT ? FG : undefined} mark={POP && !POP_DARK ? '#D4F25A' : undefined} />
            </View>
          </View>
          <View style={[tile, { width: POP ? 84 : 76, paddingVertical: 10, alignItems: 'center', justifyContent: 'space-evenly' }]}>
            {controlRow(0.8)}
          </View>
          <CloseZone><View style={[sideZone, { marginLeft: -12, paddingLeft: 12 }]}>{SideButtons}</View></CloseZone>
        </View>
        {GrabBar}
        <QueueSheet visible={queueOpen} onClose={() => setQueueOpen(false)} inModal />
      </View>
    );
  }

  // ================= Portrait (Spotify style) =================
  // Bottom: title + like/menu, progress bar, control row (shuffle first, repeat last), volume,
  // the bottom row only has the lyrics button (left) and queue (right)
  const PlayerBody = (
    <>
      <View style={{ marginTop: 20 }}>{Progress}</View>
      <View style={{ marginTop: 10 }}>{spotifyControls}</View>
      <View style={{ marginTop: 18 }}>{Volume}</View>
      {/* The bottom row is built exactly like the control row's frame (same equal-width cells) so the lyrics button sits
          right under the previous button, the queue button right under next, symmetric around the play button */}
      {/* Material: the row is one toolbar (a recessed pill), and the item that is on is the only filled one */}
      <View style={[styles.spotRow, { marginTop: 14 }, MAT && { height: 56, borderRadius: 28, paddingHorizontal: 6, backgroundColor: ps.track }]}>
        <View style={styles.sideBtn} />
        <Tap kind="button" radius={20} haptic="select" onPress={() => setShowLyrics((v) => !v)} hitSlop={10} style={[styles.skipSlot, MAT && showLyrics && { width: 60, height: 40, borderRadius: 20, backgroundColor: ps.key }]}>
          <LyricsIcon on={showLyrics} color={MAT && showLyrics ? ps.onKey : undefined} />
        </Tap>
        {/* Audio mode: between the lyrics and queue buttons, right under the play button */}
        <View style={{ width: PLAY, alignItems: 'center' }}>{FxButton}</View>
        <Tap kind="button" radius={20} onPress={() => setQueueOpen(true)} hitSlop={10} style={styles.skipSlot}>
          <QueueIcon />
        </Tap>
        <View style={styles.sideBtn}>
          <SleepBadge color={ON} onPress={sleep.open} />
        </View>
      </View>
    </>
  );

  const side = pad.left + 24;
  pos.current.side = side;
  const artMask = <LinearGradient colors={['#000', '#000', 'transparent']} locations={[0, 0.72, 1]} style={{ flex: 1 }} />;

  // One layout for both cover and lyrics: parts only change position / opacity with lp (no screen rebuild)
  return (
    <View style={{ flex: 1 }}>
      {Background}
      {/* Darken the whole screen slightly while viewing lyrics so white text is easy to read (covers the whole screen, not just the top → no horizontal line) */}
      {!POP && <RAnimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, dimStyle]} />}
      <StatusBar barStyle={LIGHT ? 'dark-content' : 'light-content'} />
      <View style={{ flex: 1, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        {/* Stage: cover, header, lyrics, title */}
        <View
          style={{ flex: 1 }}
          onLayout={(e) => {
            const v = e.nativeEvent.layout.height;
            stageHV.value = v;
            setStageH((o) => (Math.abs(o - v) < 0.5 ? o : v));
          }}
        >
          {POP ? (
            // Pop: the cover sits in an outlined square card with a hard shadow, centred above the title
            (() => {
              const top = pad.top + 44;
              const availH = Math.max(0, stageH - infoH - top - 14);
              const size = Math.max(120, Math.min(Math.min(win.width, 560) - 48, availH));
              return (
                <RAnimated.View
                  pointerEvents="none"
                  style={[
                    { position: 'absolute', top: top + Math.max(0, (availH - size) / 2), alignSelf: 'center', width: size, height: size },
                    { borderRadius: 22, borderCurve: 'continuous', borderWidth: 3, borderColor: '#111111', boxShadow: '7px 7px 0px #111111', backgroundColor: track.color || '#222' },
                    sharpArtStyle,
                  ]}
                >
                  <View style={{ flex: 1, borderRadius: 19, overflow: 'hidden' }}>
                    <TrackSwap id={track.id} dist={60} style={{ flex: 1 }}>
                      <Cover track={track} size={900} style={{ flex: 1 }}>
                        <Ionicons name="musical-notes" size={72} color="rgba(255,255,255,0.8)" />
                      </Cover>
                    </TrackSwap>
                  </View>
                </RAnimated.View>
              );
            })()
          ) : (
          <>
          {/* Full-width cover: a sharp copy (fades when opening lyrics) and a blurred copy (shows as the lyrics background) */}
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: infoH, overflow: 'hidden' }}>
            <RAnimated.View style={[StyleSheet.absoluteFill, sharpArtStyle]}>
              <MaskedView style={StyleSheet.absoluteFill} maskElement={artMask}>
                <RAnimated.View style={[StyleSheet.absoluteFill, artZoomStyle]}>
                  <TrackSwap id={track.id} dist={60} style={{ flex: 1 }}>
                    <Cover track={track} size={1200} style={{ flex: 1 }}>
                      <Ionicons name="musical-notes" size={72} color="rgba(255,255,255,0.8)" />
                    </Cover>
                  </TrackSwap>
                </RAnimated.View>
              </MaskedView>
            </RAnimated.View>
            {/* The blurred copy is only built while viewing lyrics (or transitioning): normally no extra masked image layer */}
            {!!track.thumb && lyricsMounted && (
              <RAnimated.View style={[StyleSheet.absoluteFill, blurArtStyle]}>
                <MaskedView style={StyleSheet.absoluteFill} maskElement={artMask}>
                  <RAnimated.View style={[StyleSheet.absoluteFill, artZoomStyle]}>
                    <SmartImage url={track.thumb} size={300} blurRadius={40} style={StyleSheet.absoluteFill} />
                  </RAnimated.View>
                </MaskedView>
              </RAnimated.View>
            )}
            <LinearGradient
              colors={['rgba(0,0,0,0.35)', 'rgba(0,0,0,0)']}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, height: pad.top + 60 }}
            />
          </View>
          </>
          )}

          {/* Lyrics: from right under the header to the end of the stage */}
          {lyricsMounted && stageH > 0 && (
            <RAnimated.View
              pointerEvents={showLyrics ? 'auto' : 'none'}
              style={[{ position: 'absolute', top: fullTop, height: boxH, left: side, right: pad.right + 24 }, lyricsStyle]}
            >
              <MaskedView
                style={{ flex: 1, marginHorizontal: -30 }}
                maskElement={
                  <View style={{ flex: 1 }}>
                    <RAnimated.View style={[{ position: 'absolute', left: 0, right: 0, top: 0, height: boxH, transformOrigin: 'center top' }, windowStyle]}>
                      <LinearGradient colors={['transparent', '#000', '#000', 'transparent']} locations={[0, 0.12, 0.88, 1]} style={{ flex: 1 }} />
                    </RAnimated.View>
                  </View>
                }
              >
                <View style={{ flex: 1, marginHorizontal: 30 }}>
                  {/* Lyrics ready from the first render (taken from memory if already loaded), no wait */}
                  <LyricsView status={lyr.status} lyrics={lyr.lyrics} onSeek={seekTo} focus={lyricFocus} fade={false} ink={LIGHT ? FG : undefined} mark={POP && !POP_DARK ? '#D4F25A' : undefined} />
                </View>
              </MaskedView>
            </RAnimated.View>
          )}

          {/* Header: drag bar + small image row (while viewing lyrics). Swipe down here to shrink the player */}
          <RAnimated.View style={headerFullStyle} pointerEvents={full ? 'none' : 'box-none'}>
          <CloseZone><View
            
            onLayout={(e) => {
              setHeaderH(e.nativeEvent.layout.height);
              headerHV.value = e.nativeEvent.layout.height;
            }}
            style={{ paddingTop: pad.top + 4, paddingLeft: side, paddingRight: pad.right + 24 }}
          >
            <Pressable testID="player-close" onPress={onClose} hitSlop={14} style={styles.grabberWrap}>
              <View style={[styles.grabber, { backgroundColor: SOFT }]} />
            </Pressable>
            <View
              style={styles.compact}
              pointerEvents={showLyrics ? 'auto' : 'none'}
              onLayout={(e) => {
                pos.current.hRowY = e.nativeEvent.layout.y;
                updatePos();
              }}
            >
              <RAnimated.View style={thumbStyle}>
                <Cover track={track} size={300} style={{ width: 52, height: 52, borderRadius: 6 }}>
                  <Ionicons name="musical-notes" size={22} color="rgba(255,255,255,0.8)" />
                </Cover>
              </RAnimated.View>
              {/* Where the title will fly to */}
              <View
                style={{ flex: 1, height: blockH * TITLE_SCALE }}
                onLayout={(e) => {
                  pos.current.hSlotX = e.nativeEvent.layout.x;
                  pos.current.hSlotY = e.nativeEvent.layout.y;
                  updatePos();
                }}
              />
            </View>
          </View></CloseZone>
          </RAnimated.View>

          {/* Middle empty space (swipe down to shrink the player while viewing the cover) */}
          <CloseZone><View style={{ flex: 1 }} pointerEvents={showLyrics ? 'none' : 'auto'}  /></CloseZone>

          {/* Title row under the cover: only reserves room for the title + like / menu buttons.
              The swipe area (CloseZone) wraps INSIDE: the gesture detector adds a wrapper layer, wrapping outside makes the measured coordinates (wrapY)
              relative to that wrapper (= 0) → the title flies to the wrong spot, off screen entirely */}
          <View
            style={{ paddingLeft: side, paddingRight: pad.right + 24 }}
            pointerEvents={showLyrics ? 'none' : 'auto'}
            onLayout={(e) => {
              pos.current.wrapY = e.nativeEvent.layout.y;
              setInfoH(e.nativeEvent.layout.height);
              updatePos();
            }}
            
          >
            <CloseZone><View
              style={styles.info}
              onLayout={(e) => {
                pos.current.rowY = e.nativeEvent.layout.y;
                updatePos();
              }}
            >
              <View
                style={{ flex: 1, height: blockH }}
                onLayout={(e) => {
                  pos.current.slotX = e.nativeEvent.layout.x;
                  pos.current.slotY = e.nativeEvent.layout.y;
                  setSlotW(e.nativeEvent.layout.width);
                  updatePos();
                }}
              />
              <RAnimated.View style={[{ flexDirection: 'row', gap: 8 }, infoBtnsStyle]} pointerEvents={showLyrics ? 'none' : 'auto'}>
                {SaveButton}
                {MoreButtonFlat}
              </RAnimated.View>
            </View></CloseZone>
          </View>

          {/* Title + artist: one block flying between the two spots above */}
          <RAnimated.View
            pointerEvents="none"
            onLayout={(e) => setBlockH(e.nativeEvent.layout.height)}
            style={[{ position: 'absolute', left: 0, top: 0, width: slotW || undefined, transformOrigin: 'left top' }, floatStyle]}
          >
            <TrackSwap id={track.id}>
              <Text numberOfLines={1} style={[styles.title, { color: FG }]}>{title}</Text>
              <Text numberOfLines={1} style={[styles.artist, { color: SOFT }]}>{artist}</Text>
            </TrackSwap>
          </RAnimated.View>
        </View>

        {/* Progress bar, controls, volume, bottom row: stay put during the cover ⇄ lyrics transition */}
        <CloseZone><RAnimated.View
          style={[{ paddingLeft: side, paddingRight: pad.right + 24, paddingBottom: pad.bottom + 8 }, bodyFullStyle]}
          pointerEvents={full ? 'none' : 'auto'}
          onLayout={(e) => {
            setBodyH(e.nativeEvent.layout.height);
            bodyHV.value = e.nativeEvent.layout.height;
          }}
          
        >
          {PlayerBody}
        </RAnimated.View></CloseZone>

        {/* Lyrics style + full screen: just symbols, no background */}
        {lyricsMounted && bodyH > 0 && (
          <RAnimated.View
            pointerEvents={showLyrics ? 'box-none' : 'none'}
            style={[{ position: 'absolute', right: pad.right + 18, bottom: bodyH + 4, flexDirection: 'row', gap: 18, alignItems: 'center' }, lyricBtnsStyle]}
          >
            <Tap kind="button" radius={20} onPress={() => setFull((f) => !f)} hitSlop={10}>
              <Ionicons name={full ? 'contract-outline' : 'expand-outline'} size={22} color={FG} />
            </Tap>
          </RAnimated.View>
        )}
      </View>

      <QueueSheet visible={queueOpen} onClose={() => setQueueOpen(false)} />
    </View>
  );
}

// Progress bar: only this part reads the played time (changes a few times per second)
const ProgressBar = React.memo(function ProgressBar({
  duration, loading, failed, seekTo,
}: { duration: number; loading: boolean; failed: boolean; seekTo: (s: number) => void }) {
  const t = useT();
  const progress = useProgress();
  const { theme } = useTheme();
  const { isPlaying } = usePlayerPick('isPlaying');
  const [scrub, setScrub] = useState<number | null>(null); // 0..1 while dragging
  const pct = duration > 0 ? Math.min(1, progress / duration) : 0;
  const elapsed = (scrub ?? pct) * duration;
  return (
    <View>
      <Slider
        value={pct}
        moving={isPlaying && !loading}
        thickness={POP ? 10 : 6}
        fill={POP || SKL ? (skinMode.id === 'material' ? playerSkin(theme).key : FG) : skinMode.id === 'material' ? playerSkin(theme).key : 'rgba(255,255,255,0.9)'}
        track={SKL ? playerSkin(theme).track : POP ? (POP_DARK ? 'rgba(255,255,255,0.22)' : 'rgba(17,17,17,0.16)') : skinMode.id === 'material' ? playerSkin(theme).track : 'rgba(255,255,255,0.22)'}
        onChange={setScrub}
        onCommit={(v) => {
          seekTo(v * duration);
          setScrub(null);
        }}
      />
      <View style={styles.times}>
        <Text style={[styles.time, SKL && { color: SOFT }, POP && { color: SOFT, fontWeight: '800' }]}>{fmt(elapsed)}</Text>
        <Text style={[styles.time, SKL && { color: SOFT }, POP && { color: SOFT, fontWeight: '800' }, failed && { color: '#FF8A80' }]}>
          {loading ? t('common.loading') : failed ? t('np.failed') : `-${fmt(duration - elapsed)}`}
        </Text>
      </View>
    </View>
  );
});

// Volume: keeps its own value, dragging only redraws this bar
const VolumeBar = React.memo(function VolumeBar({ vertical = false }: { vertical?: boolean }) {
  const [vol, setVol] = useState(() => (musicSupported ? audio().getUserVolume() : 1));
  const onVolume = (v: number) => {
    setVol(v);
    if (musicSupported) audio().setUserVolume(v);
  };
  if (vertical) return <Slider vertical value={vol} thickness={6} onChange={onVolume} fill="rgba(255,255,255,0.9)" track="rgba(255,255,255,0.22)" />;
  return (
    <View style={styles.volume}>
      <Ionicons name="volume-low" size={18} color={SOFT} />
      <View style={{ flex: 1 }}>
        <Slider
          value={vol}
          thickness={6}
          onChange={onVolume}
          fill={POP || SKL ? FG : 'rgba(255,255,255,0.9)'}
          track={LIGHT ? 'rgba(17,17,17,0.16)' : 'rgba(255,255,255,0.22)'}
        />
      </View>
      <Ionicons name="volume-high" size={18} color={SOFT} />
    </View>
  );
});

// Small moon + remaining time while the sleep timer is on ("23′", or a note for "end of this song"). Re-renders only itself,
// once every 30 s, so the player never redraws for it
function SleepBadge({ color, onPress }: { color: string; onPress: () => void }) {
  const s = liveSleepTimer(useSleepTimer());
  const [, setNow] = useState(0);
  const timed = s.kind === 'at';
  useEffect(() => {
    if (!timed) return;
    const id = setInterval(() => setNow((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [timed]);
  if (s.kind === 'off') return null;
  return (
    <Tap kind="button" radius={14} onPress={onPress} hitSlop={8} style={{ minWidth: 40, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name="moon" size={16} color={color} />
      <Text style={{ color, fontSize: 11, fontWeight: '800', marginTop: 1 }}>{s.kind === 'at' ? `${sleepLeftMinutes(s)}′` : '♪'}</Text>
    </Tap>
  );
}

const styles = StyleSheet.create({
  grabberWrap: { alignSelf: 'center', paddingVertical: 8, paddingHorizontal: 24 },
  grabber: { width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.45)' },
  roundBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  column: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center' },
  flatBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  spotRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sideBtn: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  skipSlot: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  playBtn: { width: PLAY, height: PLAY, borderRadius: PLAY / 2, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  compact: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10, marginBottom: 6 },
  compactTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '700', marginBottom: 1 },
  info: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  title: { color: '#FFFFFF', fontSize: 24, fontWeight: '800', marginBottom: 2 },
  artist: { color: SOFT, fontSize: 18, fontWeight: '500' },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  time: { color: 'rgba(255,255,255,0.55)', fontSize: 12, fontWeight: '600' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  volume: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 },
  bottomBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', bottom: 0, width: 4, height: 4, borderRadius: 2 },
  // "On" dot of the shuffle / repeat buttons (the buttons are in an evenly spread row so the dot is placed by the row's left / right edge)
  dotLeft: { left: 18, bottom: -2 },
  dotRight: { right: 18, bottom: -2 },
});
