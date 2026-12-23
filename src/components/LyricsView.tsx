import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Platform, Pressable, ScrollView, ScrollViewInstance, StyleSheet, View, AppState } from 'react-native';
import { KText, Text } from './T';
import type { Lyrics } from '../music/lyrics';
import { musicSupported } from '../music/lazy';
import { getLiveRate } from '../player/fxEngine';
import { usePlayerPick, playClock } from '../player/PlayerProvider';
import { useT } from '../i18n';
import { usePlayerTransition } from './PlayerTransition';
import { markRender } from './JankMonitor';
import { crumb } from '../data/applog';
import RNMaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import RAnimated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

const USE_NATIVE = Platform.OS !== 'web';
// The library's type declarations don't match React 19 yet, cast to use it as a normal component
const MaskedView = RNMaskedView as unknown as React.ComponentType<any>;
const TICK_MS = 80; // read the song time ~12 times per second
const LEAD = 0.2; // show the new line slightly early, since the eye reads slower than the ear hears
const INTRO_MIN = 4; // if the first line starts after this many seconds, treat what comes before as an intro
const GAP_MIN = 10;
const BACK_MS = 1500; // user scrolling the lyrics: this many ms after release, scroll back to the current line // lines this many seconds or more apart get an instrumental break inserted between

// Lines not being sung are blurred (Spotify style): text fades and casts a soft white shadow around it,
// blurrier the farther from the current line. Uses text shadow so it's very light, no real blur layer needed
const GLOW = 24; // space around the text for the glow
const styles = StyleSheet.create({
  // Text has wide padding (then pulled back with negative margins so the text position doesn't change) so the glow has room to spread.
  // Without padding the text shadow is clipped to the line's rectangle → looks boxy
  line: { fontSize: 30, lineHeight: 38, fontWeight: '800', paddingHorizontal: GLOW, marginHorizontal: -GLOW, paddingVertical: GLOW, marginVertical: -GLOW },
  // Current line: bright white + a glow spreading around it (bright like a lamp)
  active: { color: '#FFFFFF', textShadowColor: 'rgba(255,255,255,0.55)', textShadowRadius: 12, textShadowOffset: { width: 0, height: 0 } },
  plain: { color: '#FFFFFF' },
  // User scrolling the lyrics: other lines unblur so they're readable
  browse: { color: 'rgba(255,255,255,0.5)' },
  near: { color: 'rgba(255,255,255,0.32)', textShadowColor: 'rgba(255,255,255,0.45)', textShadowRadius: 4, textShadowOffset: { width: 0, height: 0 } },
  // LyricLine's dim layer: NO text shadow (big text shadows make the iPhone draw text very slowly; a hundred lines at once on song change)
  dim: { color: 'rgba(255,255,255,0.3)' },
  far: { color: 'rgba(255,255,255,0.2)', textShadowColor: 'rgba(255,255,255,0.4)', textShadowRadius: 9, textShadowOffset: { width: 0, height: 0 } },
});
type LineState = 'active' | 'near' | 'far' | 'browse' | 'plain';
const stateFor = (d: number): LineState => (d <= 1 ? 'near' : 'far');

// One lyric line = TWO stacked text layers whose style never changes: the bright layer (current line, with glow) and the dim layer (soft shadow).
// Moving to a new line only changes the two layers' OPACITY (on the GPU, fading ~0.3 s). Before, the text style (color + shadow) of several lines
// changed on every line → the iPhone redrew big-shadow text on the UI thread → UI hitched ~140 ms on every line change
const DIM: Record<LineState, number> = { active: 0, near: 1, far: 0.6, browse: 1, plain: 0 };
// The bright (glow) layer is only built for lines near the current one (near), far lines only have the dim layer → a song change doesn't
// build / draw a hundred glowing lines
// Text colour for lyrics: white by default; the Pop player on a light cover colour passes a dark ink instead
// (no glow then: a light glow around dark text looks dirty)
const InkCtx = React.createContext<string | null>(null);
const inkA = (ink: string, a: number) => {
  const h = ink.replace('#', '');
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
};
const useInk = () => React.useContext(InkCtx);
// Pop player: the line being sung gets a highlighter-pen background in this colour
const MarkCtx = React.createContext<string | null>(null);

const LyricLine = React.memo(function LyricLine({ text, state, near, onWidth }: { text: string; state: LineState; near: boolean; onWidth?: (w: number) => void }) {
  const lit = state === 'active' || state === 'plain';
  const a = useRef(new Animated.Value(lit ? 1 : 0)).current;
  const d = useRef(new Animated.Value(DIM[state])).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const cfg = { duration: 300, easing: Easing.out(Easing.quad), useNativeDriver: USE_NATIVE };
    Animated.parallel([Animated.timing(a, { toValue: lit ? 1 : 0, ...cfg }), Animated.timing(d, { toValue: DIM[state], ...cfg })]).start();
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  const ink = useInk();
  const base = ink ? { color: inkA(ink, state === 'browse' ? 0.5 : 0.3) } : state === 'browse' ? styles.browse : styles.dim;
  const on = ink ? { color: ink } : styles.active;
  const k = React.useContext(ScaleCtx);
  const size = k === 1 ? null : { fontSize: Math.round(30 * k), lineHeight: Math.round(38 * k) };
  return (
    <View>
      <KText
        style={[styles.line, size, base, { opacity: d }]}
        // widest wrapped line of this lyric: the Pop marker stretches to it
        onTextLayout={onWidth ? (e) => onWidth(Math.max(0, ...e.nativeEvent.lines.map((l) => l.width))) : undefined}
      >
        {text}
      </KText>
      {(near || lit) && (
        <KText style={[styles.line, size, on, { position: 'absolute', left: 0, right: 0, top: 0, opacity: a }]}>
          {text}
        </KText>
      )}
    </View>
  );
});

// Pop player: one outlined "highlighter" box behind the line being sung. When the line changes it springs to the
// new line and stretches / shrinks to that line's length and number of wrapped rows
function PopMarker({ color, y, h, w }: { color: string; y: number; h: number; w: number }) {
  const sy = useSharedValue(y);
  const sh = useSharedValue(h);
  const sw = useSharedValue(w);
  const first = useRef(true);
  useEffect(() => {
    const cfg = { damping: 18, stiffness: 190, mass: 0.9 };
    if (first.current) {
      first.current = false;
      sy.value = y;
      sh.value = h;
      sw.value = w;
      return;
    }
    sy.value = withSpring(y, cfg);
    sh.value = withSpring(h, cfg);
    sw.value = withSpring(w, cfg);
  }, [y, h, w]); // eslint-disable-line react-hooks/exhaustive-deps
  const style = useAnimatedStyle(() => ({ top: sy.value, height: sh.value, width: sw.value }));
  return (
    <RAnimated.View
      pointerEvents="none"
      style={[
        { position: 'absolute', left: -10, backgroundColor: color, borderRadius: 12, borderWidth: 2.5, borderColor: '#111111', boxShadow: '4px 4px 0px #111111' },
        style,
      ]}
    />
  );
}

// One shown line: a lyric, or an instrumental break (shows music notes)
type Row = { t: number | null; text: string; music?: boolean };

// Estimate how long a line lasts (LRC lyrics only have start times, no end times)
const singFor = (text: string) => Math.min(6, Math.max(3, text.length * 0.18));

function buildRows(lyrics: Lyrics, duration: number): Row[] {
  if (!lyrics.synced) return lyrics.lines.map((l) => ({ t: null, text: l.text }));
  const src = lyrics.lines.filter((l) => l.t != null) as { t: number; text: string }[];
  const rows: Row[] = [];
  if (src.length && src[0].t >= INTRO_MIN) rows.push({ t: 0, text: '', music: true });
  for (let i = 0; i < src.length; i++) {
    const l = src[i];
    if (!l.text) {
      // Empty lines in an LRC file are usually instrumental. Merge consecutive empty lines into one.
      if (!rows.length || !rows[rows.length - 1].music) rows.push({ t: l.t, text: '', music: true });
      continue;
    }
    rows.push({ t: l.t, text: l.text });
    // Long gap between two lines that the file doesn't mark: insert an instrumental break after this line finishes
    const nextT = i + 1 < src.length ? src[i + 1].t : duration > 0 ? duration : null;
    if (nextT != null && src[i + 1]?.text !== '' && nextT - l.t >= GAP_MIN) {
      const at = l.t + singFor(l.text);
      if (nextT - at >= GAP_MIN / 2) rows.push({ t: at, text: '', music: true });
    }
  }
  return rows;
}

function currentIndex(rows: Row[], time: number) {
  let cur = -1;
  for (let i = 0; i < rows.length; i++) {
    if ((rows[i].t ?? Infinity) <= time + LEAD) cur = i;
    else break;
  }
  return cur;
}

// Three music notes blinking in turn during an instrumental break
function MusicNotes({ active }: { active: boolean }) {
  const ink = useInk() ?? '#FFFFFF';
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active) {
      v.stopAnimation();
      v.setValue(0);
      return;
    }
    const loop = Animated.loop(Animated.timing(v, { toValue: 1, duration: 1500, easing: Easing.linear, useNativeDriver: USE_NATIVE }));
    loop.start();
    return () => loop.stop();
  }, [active, v]);

  return (
    <View style={{ flexDirection: 'row', gap: 10, height: 38, alignItems: 'center' }}>
      {[0, 1, 2].map((i) => {
        const a = i / 3;
        const opacity = active
          ? v.interpolate({ inputRange: [0, a, a + 0.15, a + 0.33, 1], outputRange: [0.35, 0.35, 1, 0.35, 0.35], extrapolate: 'clamp' })
          : 0.35;
        const translateY = active
          ? v.interpolate({ inputRange: [0, a, a + 0.15, a + 0.33, 1], outputRange: [0, 0, -5, 0, 0], extrapolate: 'clamp' })
          : 0;
        return (
          <Animated.Text key={i} style={{ color: ink, fontSize: 28, fontWeight: '800', opacity, transform: [{ translateY }] }}>
            ♪
          </Animated.Text>
        );
      })}
    </View>
  );
}

// Text size multiplier (1 = full size). The landscape bento tile uses a smaller size so lines fit the tile
const ScaleCtx = React.createContext(1);
export function LyricsView(props: React.ComponentProps<typeof LyricsViewInner> & { ink?: string; mark?: string; scale?: number }) {
  return (
    <ScaleCtx.Provider value={props.scale ?? 1}>
    <InkCtx.Provider value={props.ink ?? null}>
      <MarkCtx.Provider value={props.mark ?? null}>
        <LyricsViewInner {...props} />
      </MarkCtx.Provider>
    </InkCtx.Provider>
    </ScaleCtx.Provider>
  );
}

function LyricsViewInner({
  status,
  lyrics,
  progress = 0,
  onSeek,
  focus,
  fade = true,
  fadeStops,
}: {
  status: 'idle' | 'loading' | 'done';
  lyrics: Lyrics | null;
  progress?: number; // only used when the time can't be read from the player (web)
  onSeek: (seconds: number) => void;
  // The current line sits at this height in the frame (px from the top). Not given = centered.
  // Used by full-screen lyrics: the lyrics frame is always full-screen size, the current line keeps its spot when opening / closing full screen
  focus?: number;
  fade?: boolean; // top / bottom edges fade out (off when the outside already fades the edges)
  // [end of top fade, start of bottom fade] as frame fractions (0..1). Long + soft fades → text appears gradually from below and dissolves at
  // the top, no visible "box" (used by the Vinyl player). Default fade is a short 12%
  fadeStops?: [number, number];
}) {
  const ink = useInk();
  const { track, duration } = usePlayerPick('track', 'duration');
  const { moving, active } = usePlayerTransition();
  const activeRef = useRef(active);
  activeRef.current = active;
  const t = useT();
  // No more manual offset: lyrics are picked by exact videoId / real length so they already match
  const offset = 0;
  const scroll = useRef<ScrollViewInstance>(null);
  const ys = useRef<number[]>([]);
  const hs = useRef<number[]>([]); // each line's height, to center the current line in the frame
  const ws = useRef<number[]>([]); // text width of each line (Pop marker)
  const widthCbs = useRef<((w: number) => void)[]>([]);
  const mark = React.useContext(MarkCtx);
  const [, bumpMark] = useState(0); // re-render once the playing line's width is known
  const [h, setH] = useState(0);
  const focusAt = focus != null && h > 0 ? Math.min(h, Math.max(0, focus)) : h / 2;

  const rows = useMemo(() => (lyrics ? buildRows(lyrics, duration) : []), [lyrics, duration]);
  useEffect(() => {
    if (rows.length) crumb(`lyrics: ${rows.length} lines drawn`); // shows in a freeze line when the lyric list is what took the time
  }, [rows]);
  const last = useRef(rows);
  const gen = useRef(0);
  const wrapY = useRef(0); // position of the lines block in the scroll content (each line is measured relative to it) // lyrics change (song change) → rebuild all lines to re-measure each line's position
  // First show (opening the player, song change): jump straight to the current line, don't scroll from the top.
  // Hide the lyrics frame until the jump is done so there's no flash.
  const placed = useRef(false);
  const [ready, setReady] = useState(false);
  if (last.current !== rows) {
    last.current = rows;
    gen.current++;
    ys.current = [];
    hs.current = [];
    ws.current = [];
    widthCbs.current = [];
    placed.current = false;
  }

  // Lyrics' own clock: read the time directly from the player instead of waiting for the 0.5 s event.
  // Only redraw when moving to a new line.
  const progressRef = useRef(progress);
  progressRef.current = progress;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const readTime = () => {
    if (musicSupported && playClock.at) {
      // Interpolate from the player's last report (no call into the player)
      return playClock.t + (playClock.playing ? ((Date.now() - playClock.at) / 1000) * getLiveRate() : 0);
    }
    return progressRef.current;
  };
  const synced = !!lyrics?.synced;
  const [cur, setCur] = useState(() => (synced ? currentIndex(rows, readTime() + offset) : -1));
  const curRef = useRef(cur);
  curRef.current = cur;
  useEffect(() => {
    if (!synced) {
      setCur(-1);
      return;
    }
    const tick = () => {
      if (AppState.currentState !== 'active') return; // in background / screen off: don't read time, don't redraw lyrics
      if (!activeRef.current) return; // player closed (hidden): no need to follow the lyrics
      const i = currentIndex(rows, readTime() + offsetRef.current);
      setCur((c) => (c === i ? c : i));
    };
    tick();
    const id = setInterval(tick, TICK_MS);
    return () => clearInterval(id);
  }, [rows, synced]); // eslint-disable-line react-hooks/exhaustive-deps

  const scrollToLine = (i: number, animated: boolean) => {
    const y = ys.current[i];
    if (y == null || !h) return false;
    // Put the line's center at the right spot (frame center, or the focus height)
    scroll.current?.scrollTo({ y: Math.max(0, wrapY.current + y + (hs.current[i] ?? 0) / 2 - focusAt), animated });
    return true;
  };

  // User scrolling the lyrics: pause auto-scroll. After release (and the lyrics stop gliding), 1.5 s without touching
  // scrolls back to the current line. Touching again / scrolling more cancels the timer.
  const [browsing, setBrowsing] = useState(false);
  const browsingRef = useRef(false);
  const backTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelBack = () => {
    if (backTimer.current) clearTimeout(backTimer.current);
    backTimer.current = null;
  };
  const startBrowse = () => {
    cancelBack();
    if (!browsingRef.current) {
      browsingRef.current = true;
      setBrowsing(true);
    }
  };
  const scheduleBack = () => {
    if (!browsingRef.current) return;
    cancelBack();
    backTimer.current = setTimeout(() => {
      backTimer.current = null;
      browsingRef.current = false;
      setBrowsing(false);
      if (curRef.current >= 0) scrollToLine(curRef.current, true);
    }, BACK_MS);
  };
  useEffect(() => cancelBack, []);
  // Tapping a line to seek: back to follow mode right away
  const stopBrowse = () => {
    cancelBack();
    browsingRef.current = false;
    setBrowsing(false);
  };

  // mark a "line change" so the stall log can tell if it coincides with a new line
  useEffect(() => {
    if (cur >= 0) markRender('lyrics line change');
  }, [cur]);

  // First time (or the lyrics frame just changed height): jump instantly. After that: scroll smoothly with the current line.
  const lastH = useRef(0);
  useEffect(() => {
    if (!h) return;
    const key = h * 100000 + Math.round(focusAt);
    const resized = lastH.current !== key;
    lastH.current = key;
    if (!placed.current || resized) {
      if (cur < 0 || scrollToLine(cur, false)) {
        placed.current = true;
        setReady(true);
      }
      return;
    }
    if (cur >= 0 && !browsingRef.current) scrollToLine(cur, true);
  }, [cur, h, focusAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Safety net: if for some reason the position wasn't set, still show after 400 ms
  useEffect(() => {
    const id = setTimeout(() => setReady(true), 400);
    return () => clearTimeout(id);
  }, [rows]);

  if (status === 'loading' || status === 'idle') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={ink ?? '#FFFFFF'} />
      </View>
    );
  }
  if (!lyrics) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: ink ? inkA(ink, 0.6) : 'rgba(255,255,255,0.6)', fontSize: 16 }}>{t('lyrics.notFound')}</Text>
      </View>
    );
  }


  return (
    // The lyrics frame extends GLOW px on both sides (content pulled back in by the same amount) so the glow at the left/right edges isn't clipped
    <View style={{ flex: 1, marginHorizontal: -GLOW }}>
      {/* Top and bottom edges of the lyrics frame fade out (text dissolves as it scrolls out, not cut off) */}
      <MaskedView
        style={{ flex: 1 }}
        maskElement={
          fadeStops && fade ? (
            <LinearGradient
              colors={['transparent', 'rgba(0,0,0,0.25)', 'rgba(0,0,0,0.75)', '#000', '#000', 'rgba(0,0,0,0.6)', 'rgba(0,0,0,0.18)', 'transparent']}
              locations={[0, fadeStops[0] * 0.4, fadeStops[0] * 0.75, fadeStops[0], fadeStops[1], fadeStops[1] + (1 - fadeStops[1]) * 0.35, fadeStops[1] + (1 - fadeStops[1]) * 0.7, 1]}
              style={{ flex: 1 }}
            />
          ) : (
            <LinearGradient
              colors={['transparent', '#000', '#000', 'transparent']}
              locations={fade ? [0, 0.12, 0.88, 1] : [0, 0, 1, 1]}
              style={{ flex: 1 }}
            />
          )
        }
      >
      <ScrollView
        ref={scroll}
        bounces={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        onLayout={(e) => setH(e.nativeEvent.layout.height)}
        scrollEventThrottle={16}
        onScrollBeginDrag={startBrowse}
        onMomentumScrollBegin={cancelBack}
        onScrollEndDrag={scheduleBack}
        onMomentumScrollEnd={scheduleBack}
        style={{ flex: 1, opacity: ready ? 1 : 0 }}
        contentContainerStyle={{ paddingTop: focusAt, paddingBottom: h - focusAt, paddingHorizontal: GLOW }}
      >
        {!synced && (
          <Text style={{ color: ink ? inkA(ink, 0.55) : 'rgba(255,255,255,0.55)', fontSize: 13, marginBottom: 12 }}>
            {t('lyrics.plainOnly')}
          </Text>
        )}
        {/* key by lyrics change: the lyrics frame is now built ahead and kept across songs. A new line in exactly the old line's spot isn't
            re-measured (onLayout doesn't fire) → position unknown → no follow scroll, the current line is lit but off-center */}
        <View
          key={gen.current}
          onLayout={(e) => {
            // the lines block just appeared / moved (measured after the lines, or the lyrics frame changed height): re-center the current line
            wrapY.current = e.nativeEvent.layout.y;
            if (curRef.current >= 0 && !browsingRef.current && scrollToLine(curRef.current, false)) {
              placed.current = true;
              setReady(true);
            }
          }}
        >
        {!!mark && synced && cur >= 0 && ys.current[cur] != null && !rows[cur]?.music && !!rows[cur]?.text && (
          <PopMarker color={mark} y={ys.current[cur] + 1} h={(hs.current[cur] ?? 0) - 2} w={Math.max(40, (ws.current[cur] ?? 0) + 20)} />
        )}
        {rows.map((l, i) => {
          const onLayout = (e: any) => {
            const moved = ys.current[i] !== e.nativeEvent.layout.y || hs.current[i] !== e.nativeEvent.layout.height;
            ys.current[i] = e.nativeEvent.layout.y;
            hs.current[i] = e.nativeEvent.layout.height;
            if (mark && moved && i === curRef.current) bumpMark((n) => n + 1);
            // The current line was just measured (first time, or re-measured because the layout shifted — e.g. the lyrics frame just got its real height
            // when opening the player): re-center it right away. Before it was only placed once from the old measurement, so reopening the player
            // left the lyrics in the wrong spot and "frozen" until the next line
            if (i === curRef.current && !browsingRef.current && scrollToLine(i, false)) {
              placed.current = true;
              setReady(true);
            }
          };
          const active = synced ? i === cur : true;
          if (l.music) {
            return (
              <Pressable key={i} onLayout={onLayout} onPress={() => {
                if (l.t == null) return;
                stopBrowse();
                onSeek(Math.max(0, l.t - offset));
                scrollToLine(i, true);
              }} style={{ paddingVertical: 6 }}>
                <MusicNotes active={active && !moving} />
              </Pressable>
            );
          }
          if (!l.text) return <View key={i} onLayout={onLayout} style={{ height: 22 }} />;
          return (
            <Pressable
              key={i}
              onLayout={onLayout}
              disabled={l.t == null}
              // Tapping a line: seek to exactly when that line appears (offset included)
              onPress={() => {
                if (l.t == null) return;
                stopBrowse();
                onSeek(Math.max(0, l.t - offset));
                scrollToLine(i, true);
              }}
              style={{ paddingVertical: 6 }}
            >
              <LyricLine
                text={l.text}
                onWidth={
                  mark
                    ? (widthCbs.current[i] ??= (w: number) => {
                        if (ws.current[i] === w) return;
                        ws.current[i] = w;
                        if (i === curRef.current) bumpMark((n) => n + 1);
                      })
                    : undefined
                }
                near={!synced || Math.abs(i - cur) <= 2} state={!synced ? 'plain' : active ? 'active' : browsing ? 'browse' : stateFor(Math.abs(i - cur))} />
            </Pressable>
          );
        })}
        </View>
        {/* Where the lyrics came from (YouTube Music / LyricFind, SimpMusic, LRCLIB) */}
        {!!lyrics.source && (
          <Text style={{ color: ink ? inkA(ink, 0.45) : 'rgba(255,255,255,0.45)', fontSize: 12, marginTop: 24 }}>
            {/^(source|nguồn)/i.test(lyrics.source) ? lyrics.source : t('lyrics.source', { src: lyrics.source })}
          </Text>
        )}
      </ScrollView>
      </MaskedView>

    </View>
  );
}
