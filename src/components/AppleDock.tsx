// Apple Music-style dock (Settings → Dock style → Apple Music), built from the "Seas – Apple Music dock" test page:
//  - glass pill tab bar + separate round Search button on the right + pill-shaped mini player above
//  - tapping a tab: the selection slides over (stretches slightly then shrinks)
//  - holding / dragging on the bar: the selection swells into a floating magnifier, enlarging the icon below, following the finger; fast drags stretch it
//    wide and flat; release snaps to the nearest tab
//  - scrolling down: the tab bar shrinks to a round button (open tab's icon), the mini player slides down into the middle; scrolling up opens it again
// Portrait only; in landscape App uses AppleDockLand (AppleDockLand.tsx)
import React, { useEffect, useRef, useState } from 'react';
import { GestureDetector, usePanGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { hapticSnap, hapticTick } from './haptics';
import { beginMotionAny, endMotion } from './JankMonitor';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from './T';
import Animated, { interpolate, SharedValue, useAnimatedReaction, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { useT } from '../i18n';
import { Tap } from './Tap';
import { TabId } from '../theme/types';
import { requestSearchFocus } from '../screens/searchFocus';
import { DockGlyph } from './DockIcons';
import { LABELS } from './FloatingDock';
import { skinMode } from '../theme/skin';
import { GlassFill, glassShadow, hasLiquidGlass } from './Glass';
import { SmartImage } from './Cover';
import { usePlayerPick, ViewRef } from '../player/PlayerProvider';
import { PlayPauseGlyph, SkipGlyph } from './PlayerIcons';
import { playerOrigin, playerProgress, prewarmPlayer } from './PlayerTransition';
import { dockCollapse, setDockCollapsed } from './dockCollapse';

export const AM = { M: 20, H: 62, GAP: 10, MH: 52, MGAP: 8, CH: 54 };
// Distance from the bottom edge of the screen to the dock
export const amBottom = (insetBottom: number) => Math.max(14, insetBottom - 8);
// Bottom space pages must leave so the last item can scroll clear of the dock + mini player
export const amEndPadding = (insetBottom: number) => amBottom(insetBottom) + AM.H + AM.MGAP + AM.MH + 12 - insetBottom;

const SNAP = { stiffness: 420, damping: 32, mass: 1 };
const LENS = { stiffness: 600, damping: 38, mass: 1 };
const SQUISH = { stiffness: 600, damping: 28, mass: 1 };

type Tab = Exclude<TabId, 'player'>;

// The real row's tab cell: the cell under the magnifier fades (the magnifier already shows its enlarged version) → the glass can be clear
// without showing two overlapping icons
function BaseCell({ i, tw, lensX, lensOn, children }: { i: number; tw: number; lensX: SharedValue<number>; lensOn: SharedValue<number>; children: React.ReactNode }) {
  const st = useAnimatedStyle(() => {
    const d = Math.abs(i * tw - lensX.value) / (tw * 0.8);
    return { opacity: 1 - lensOn.value * Math.max(0, 1 - d) };
  });
  return <Animated.View style={st}>{children}</Animated.View>;
}

export function Cell({ id, on, labels, width, height = AM.H, icon }: { id: Tab; on: boolean; labels: boolean; width: number; height?: number; icon?: number }) {
  const { theme } = useTheme();
  const t = useT();
  const color = on ? (skinMode.id === 'material' ? theme.colors.onAccent : skinMode.id === 'dot' ? theme.colors.text : theme.colors.accentText) : theme.colors.text;
  return (
    <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
      <DockGlyph id={id} size={icon ?? (labels ? 26 : 28)} color={color} />
      {labels && (
        <Text numberOfLines={1} style={{ color, fontSize: icon ? 11 : 10, fontWeight: '600', marginTop: 2 }}>
          {t(LABELS[id])}
        </Text>
      )}
    </View>
  );
}

export function AppleDock({ active, onChange, onOpenPlayer, hidden }: { active: TabId; onChange: (t: TabId) => void; onOpenPlayer: () => void; hidden: boolean }) {
  const { theme } = useTheme();
  const t = useT();
  const light = theme.colors.glassTint !== 'dark';
  // Rim light only with real Liquid Glass (iOS 26+), which draws its own edge light; self-drawn glass has none (27/11: setting removed)
  const noRim = !hasLiquidGlass;
  const insets = useSafeAreaInsets();
  const { width: W } = useWindowDimensions();
  const reduced = useReducedMotion(); // iPhone "Reduce Motion" on: no stretch, no swell, only position / fade
  const { M, H, GAP, MH, MGAP } = AM;
  const bottom = amBottom(insets.bottom);
  const labels = theme.dock.labels;

  const items = theme.dock.items.filter((i): i is Tab => i !== 'player');
  const tabs: Tab[] = items.filter((i) => i !== 'search');
  const hasSearch = items.includes('search');
  const n = Math.max(1, tabs.length);
  const fullW = W - M * 2 - (hasSearch ? GAP + H : 0);
  const tw = (fullW - 8) / n;
  const idx = tabs.indexOf(active as Tab);
  const shown = idx >= 0 ? idx : tabs.indexOf((lastRef.current ?? 'home') as Tab);

  // ---- selection + magnifier (all values run on the UI thread)
  const pillX = useSharedValue(Math.max(0, idx) * tw);
  const pillSX = useSharedValue(1);
  const lensOn = useSharedValue(0);
  const lensX = useSharedValue(0);
  const lensSX = useSharedValue(1);
  const lensSY = useSharedValue(1);
  const lensIdx = useSharedValue(-1);
  const barPress = useSharedValue(1);
  const down = useSharedValue(0); // finger resting on the bar (1) — so "holding still" also shows the magnifier
  const startX = useSharedValue(0);
  const twV = useSharedValue(tw);
  const nV = useSharedValue(n);
  useEffect(() => {
    twV.value = tw;
    nV.value = n;
  }, [tw, n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (idx >= 0) {
      pillX.value = withSpring(idx * tw, SNAP);
      lastRef.current = active;
    }
  }, [idx, tw]); // eslint-disable-line react-hooks/exhaustive-deps

  // tab change → reopen the dock. Opening / closing the player does NOT: the player shrinks back to where the mini player pill was when opened — if the dock
  // expanded while the player was open the pill would have moved, the player shrinks to the old spot → a leftover "ghost" image there
  const prevActive = useRef(active);
  useEffect(() => {
    const prev = prevActive.current;
    prevActive.current = active;
    if (active === 'player' || prev === 'player') return;
    setDockCollapsed(false);
  }, [active]);

  const choose = (i: number, stretch: boolean) => {
    const id = tabs[i];
    if (!id) return;
    if (stretch && i !== idx && !reduced) pillSX.value = withSequence(withTiming(1.22, { duration: 90 }), withSpring(1, SNAP));
    onChange(id);
  };
  const chooseRef = useRef(choose);
  chooseRef.current = choose;
  const pick = (i: number, stretch: boolean) => chooseRef.current(i, stretch);

  // Holding still ~170 ms (finger not moving) also shows the magnifier: one timer on the JS thread, then enabled on the UI thread
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armHold = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => {
      if (down.value === 1 && lensOn.value < 0.5) startLensUI(startX.value);
    }, 170);
  };
  function startLensUI(x: number) {
    'worklet';
    if (lensOn.value > 0.5 || dockCollapse.value > 0.5) return;
    const w = twV.value;
    lensX.value = pillX.value;
    beginMotionAny('dock magnifier');
    lensOn.value = withSpring(1, LENS);
    lensX.value = withSpring(Math.max(0, Math.min((nV.value - 1) * w, x - 4 - w / 2)), LENS);
  }

  // Gestures on the tab bar (UI thread):
  //  - touch then lift = select a tab (tap)
  //  - horizontal drag past 6px = magnifier follows the finger (pan); holding still ~170 ms also shows the magnifier
  //  - release = snap to the nearest tab
  // tapOk: this touch is a tap (no drag) → the tab under the finger may be selected
  function release(x: number, tapOk: boolean) {
    'worklet';
    if (down.value !== 1) return;
    down.value = 0;
    barPress.value = withSpring(1, SQUISH);
    const w = twV.value;
    const i = Math.max(0, Math.min(nV.value - 1, Math.floor((x - 4) / w)));
    if (lensOn.value > 0.01) {
      pillX.value = lensX.value; // the selection reappears exactly where the magnifier was released
      pillX.value = withSpring(i * w, SNAP);
      lensX.value = withSpring(i * w, LENS);
      lensOn.value = withSpring(0, LENS);
      lensSX.value = withSpring(1, LENS);
      lensSY.value = withSpring(1, LENS, (done) => {
        if (done) scheduleOnRN(endMotion, `dropped on slot ${i + 1}`);
      });
      scheduleOnRN(hapticSnap);
      scheduleOnRN(pick, i, false);
    } else if (tapOk) scheduleOnRN(pick, i, true);
  }
  const begin = (x: number) => {
    'worklet';
    if (dockCollapse.value > 0.5) {
      setDockCollapsed(false); // collapsed: a touch opens the dock
      down.value = 2; // ignore the rest of this touch
      return;
    }
    if (down.value === 1) return;
    down.value = 1;
    startX.value = x;
    lensIdx.value = -1;
    barPress.value = withSpring(reduced ? 1 : 1.03, SQUISH);
    scheduleOnRN(armHold);
  };
  const drag = usePanGesture({
    activeOffsetX: [-6, 6],
    activeOffsetY: [-12, 12], // dragging vertically off the bar is still received (so release can clean up), but doesn't show the magnifier
    onBegin: (e) => {
      'worklet';
      begin(e.x);
    },
    onActivate: (e) => {
      'worklet';
      if (down.value === 1 && Math.abs(e.translationX) >= Math.abs(e.translationY)) startLensUI(e.x);
    },
    onUpdate: (e) => {
      'worklet';
      if (down.value !== 1 || lensOn.value < 0.01) return;
      const w = twV.value;
      lensX.value = withSpring(Math.max(0, Math.min((nV.value - 1) * w, e.x - 4 - w / 2)), LENS);
      if (!reduced) {
        const st = Math.min(0.35, (Math.abs(e.velocityX) / 1000) * 0.22); // fast drag: stretch wide, flatten vertically
        lensSX.value = withSpring(1 + st, { stiffness: 420, damping: 18 });
        lensSY.value = withSpring(1 - st * 0.55, { stiffness: 420, damping: 18 });
      }
      // gliding over another tab: a small split (only when the cell changes, not every frame)
      const i = Math.max(0, Math.min(nV.value - 1, Math.floor((e.x - 4) / w)));
      if (i !== lensIdx.value) {
        if (lensIdx.value !== -1) scheduleOnRN(hapticTick);
        lensIdx.value = i;
      }
    },
    onDeactivate: (e) => {
      'worklet';
      release(e.x, false);
    },
  });
  const tap = useTapGesture({
    maxDuration: 1500, // hold still then lift (magnifier shown) still counts as a selection
    onBegin: (e) => {
      'worklet';
      begin(e.x);
    },
    onDeactivate: (e) => {
      'worklet';
      release(e.x, true);
    },
    onFinalize: () => {
      'worklet';
      // touch cancelled (dragged away / taken by another gesture): restore the bar
      if (down.value === 2) down.value = 0;
    },
  });
  const gesture = useSimultaneousGestures(drag, tap);

  // ---- motion styles
  // Collapsing / expanding the dock on scroll does NOT change the whole block's size or position (forces a layout every frame) —
  // only the background glass layer (no content inside) changes width, the tab row only fades, the mini player only moves
  const c = dockCollapse;
  // 11/12 (measured on a 16 Pro Max: every shrink / open of the dock lost ~40 frames; Software Mansion's rule: animating
  // width forces a layout pass on every frame — and here the resized views were glass, with its rim, shadow and blur).
  // Nothing changes size any more. Two glass shapes are laid out once — the full bar and the round button — and the
  // scroll only fades and transforms between them. Touches follow `collapsed`, a plain state that flips at the middle.
  const [collapsed, setCollapsed] = useState(false);
  useAnimatedReaction(
    () => c.value > 0.5,
    (now, was) => {
      if (was !== null && now !== was) scheduleOnRN(setCollapsed, now);
    }
  );
  const barPressStyle = useAnimatedStyle(() => ({ transform: [{ scale: barPress.value }] }));
  const squeeze = 1 - (1 - H / fullW) * 0.45; // how far the full bar narrows (towards the left) while it fades
  const barFull = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - c.value / 0.6),
    transform: [{ scaleX: 1 - (1 - squeeze) * c.value }],
  }));
  const barRound = useAnimatedStyle(() => ({
    opacity: Math.max(0, (c.value - 0.35) / 0.65),
    transform: [{ scale: 1.18 - 0.18 * c.value }],
  }));
  const rowFade = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - c.value * 2.2), transform: [{ scale: barPress.value }] }));
  const pillStyle = useAnimatedStyle(() => ({
    opacity: idx >= 0 ? Math.max(0, 1 - c.value * 2.2) * (1 - lensOn.value * 0.9) : 0,
    transform: [{ translateX: pillX.value }, { scaleX: pillSX.value }],
  }));
  const lw = tw + 10;
  const lh = H + 10;
  const lensStyle = useAnimatedStyle(() => {
    const s = 0.86 + 0.14 * lensOn.value;
    return { opacity: lensOn.value, transform: [{ translateX: lensX.value }, { scaleX: s * lensSX.value }, { scaleY: s * lensSY.value }] };
  });
  // tab row inside the magnifier: exactly over the real row, then enlarged around the magnifier center
  const lensRow = useAnimatedStyle(() => {
    const k = 1 + (reduced ? 0 : 0.18) * lensOn.value;
    const lx = 4 + lensX.value - 5;
    return { transform: [{ translateX: lw / 2 }, { translateY: lh / 2 }, { scale: k }, { translateX: -(lx - 4 + lw / 2) }, { translateY: -(lh / 2 - 5) }] };
  });

  // ---- mini player
  const { track, isPlaying, togglePlay, next } = usePlayerPick('track', 'isPlaying', 'togglePlay', 'next');
  const artRef = useRef<ViewRef>(null);
  const miniPress = useSharedValue(1);
  const searchPress = useSharedValue(1);
  const fullMW = W - M * 2;
  const colW = W - M * 2 - H * 2 - GAP * 2 + (hasSearch ? 0 : H + GAP);
  const dropY = H + MGAP - (H - MH) / 2; // full: sits above the bar; collapsed: drops down level with the bar
  const pp = playerProgress;
  // two pills laid out once (11/12): the full-width one above the bar and the short one beside the round button.
  // The full one sinks and fades out, the short one settles in from above — no width changes, no text re-flow per frame
  const miniFull = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - c.value / 0.55) * interpolate(pp.value, [0, 0.22], [1, 0], 'clamp'),
    transform: [{ translateX: (H + GAP) * 0.5 * c.value }, { translateY: dropY * c.value }, { scale: miniPress.value }],
  }));
  const miniShort = useAnimatedStyle(() => ({
    opacity: Math.max(0, (c.value - 0.45) / 0.55) * interpolate(pp.value, [0, 0.22], [1, 0], 'clamp'),
    transform: [{ translateY: -dropY * (1 - c.value) }, { scale: miniPress.value }],
  }));
  const searchStyle = useAnimatedStyle(() => ({ transform: [{ scale: searchPress.value }] }));
  // Follows player openness (0 → 1): the tab bar + search button slide off the bottom, closing slides them up gently;
  // the mini player pill fades right at the start (its cover is where the player grows from), and reappears at the end of closing
  const sink = bottom + H + 24;
  const barsOut = useAnimatedStyle(() => ({
    opacity: interpolate(pp.value, [0, 0.7], [1, 0], 'clamp'),
    transform: [{ translateY: interpolate(pp.value, [0, 1], [0, sink]) }],
  }));
  // The player grows from the WHOLE mini player pill (like Apple Music): the player frame = the pill expanding, the cover flies separately
  // from the small image cell to the big image spot; closing reverses it, shrinking back to the pill shape
  const pillRef = useRef<ViewRef>(null);
  const artRefS = useRef<ViewRef>(null); // the short pill's own cover and frame
  const pillRefS = useRef<ViewRef>(null);
  const openFromMini = (short = false) => {
    const art = short ? artRefS : artRef;
    const pill = short ? pillRefS : pillRef;
    art.current?.measureInWindow((ax, ay, aw, ah) => {
      pill.current?.measureInWindow((x, y, w, h) => {
        if (w > 0 && aw > 0) playerOrigin.current = { x, y, w, h, r: h / 2, art: { x: ax, y: ay, w: aw, h: ah, r: 9 } };
        else if (aw > 0) playerOrigin.current = { x: ax, y: ay, w: aw, h: ah, r: 9 };
        onOpenPlayer();
      });
    });
  };
  // press: respond right on touch (don't wait for lift)
  const squish = (sv: typeof miniPress, k: number, onIn?: () => void) => ({
    onPressIn: () => {
      onIn?.();
      sv.value = withSpring(reduced ? 1 : k, SQUISH);
    },
    onPressOut: () => (sv.value = withSpring(1, SQUISH)),
  });

  return (
    <View pointerEvents={hidden ? 'none' : 'box-none'} style={StyleSheet.absoluteFill}>
      <View pointerEvents="box-none" style={[styles.layer, { left: 0, right: 0, bottom, height: H + MGAP + MH + 20 }]}>
        {/* mini player */}
        {track &&
          ([false, true] as const).map((short) => (
            <Animated.View
              key={short ? 'short' : 'full'}
              ref={short ? pillRefS : pillRef}
              pointerEvents={short === collapsed ? 'auto' : 'none'}
              style={[
                styles.abs,
                short ? { left: M + H + GAP, bottom: (H - MH) / 2, width: colW } : { left: M, bottom: H + MGAP, width: fullMW },
                { height: MH, borderRadius: MH / 2, borderCurve: 'continuous' },
                glassShadow(1, light),
                short ? miniShort : miniFull,
              ]}
            >
              <GlassFill radius={MH / 2} solid={0.5} slab dock chrome noRim={noRim} />
              <Pressable testID={short ? 'mini-pill-short' : 'mini-pill'} onPress={() => openFromMini(short)} {...squish(miniPress, 1.03, prewarmPlayer)} style={styles.miniRow}>
                <View ref={short ? artRefS : artRef} collapsable={false} style={[styles.miniArt, { backgroundColor: track.color }]}>
                {track.thumb ? <SmartImage url={track.thumb} size={96} style={StyleSheet.absoluteFill} /> : null}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: theme.colors.text, fontSize: 15, fontWeight: '600' }}>
                  {track.title}
                </Text>
                <Text numberOfLines={1} style={{ color: theme.colors.textSecondary, fontSize: 13, marginTop: 1 }}>
                  {track.artist}
                </Text>
              </View>
              <Tap kind="button" radius={19} haptic="light" onPress={togglePlay} hitSlop={8} accessibilityLabel={t(isPlaying ? 'player.pause' : 'home.play')} style={[styles.miniBtn, skinMode.id ? { backgroundColor: theme.colors.accent, borderRadius: skinMode.id === 'material' ? 13 : 19 } : null]}>
                <PlayPauseGlyph playing={isPlaying} size={skinMode.id ? 18 : 22} color={skinMode.id ? theme.colors.onAccent : theme.colors.text} />
              </Tap>
              <Tap kind="button" radius={19} haptic="light" onPress={next} hitSlop={8} accessibilityLabel={t('player.next')} style={styles.miniBtn}>
                <SkipGlyph dir="forward" size={26} color={theme.colors.text} />
              </Tap>
              </Pressable>
            </Animated.View>
          ))}

        {/* tab bar: two glass shapes that cross-fade (see barFull / barRound), the row of tabs on top, fixed in place */}
        <Animated.View pointerEvents="box-none" style={[styles.abs, { left: M, bottom: 0, width: fullW, height: H }, barsOut]}>
          {/* the full bar's glass: fades out and narrows towards the left; never resized */}
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, barPressStyle]}>
            <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: H / 2, borderCurve: 'continuous', transformOrigin: 'left center' }, glassShadow(1, light), barFull]}>
              <GlassFill radius={H / 2} solid={0.5} slab dock chrome noRim={noRim} />
            </Animated.View>
          </Animated.View>
          {/* the round button it becomes: its own glass, laid out once, fades in */}
          <Animated.View pointerEvents="none" style={[styles.abs, styles.center, { left: 0, top: 0, width: H, height: H, borderRadius: H / 2, borderCurve: 'continuous' }, glassShadow(1, light), barRound]}>
            <GlassFill radius={H / 2} solid={0.5} slab dock chrome noRim={noRim} />
            {shown >= 0 && <DockGlyph id={tabs[shown]} size={28} color={theme.colors.accentText} />}
          </Animated.View>
          {/* touches: a plain view the size of whichever shape is showing */}
          <GestureDetector gesture={gesture}>
            <View testID="dock-bar" collapsable={false} style={[styles.abs, { left: 0, top: 0, height: H, width: collapsed ? H : fullW }]} />
          </GestureDetector>
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, rowFade]}>
            <Animated.View style={[styles.pill, { width: tw, backgroundColor: skinMode.id ? skinMode.look.well : light ? 'rgba(0,0,0,0.065)' : 'rgba(255,255,255,0.12)' }, skinMode.id ? { boxShadow: skinMode.look.wellShadow } : null, pillStyle]} />
            <View style={styles.row}>
              {tabs.map((id, i) => (
                <BaseCell key={id} i={i} tw={tw} lensX={lensX} lensOn={lensOn}>
                  <Cell id={id} on={id === active} labels={labels} width={tw} />
                </BaseCell>
              ))}
            </View>
            <Animated.View
              style={[
                styles.lens,
                { left: -1, width: lw, height: lh, borderColor: light ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.3)' },
                lensStyle,
              ]}
            >
              {/* the magnifier is real clear glass (clear Liquid Glass), no opaque tint */}
              <GlassFill radius={lh / 2} solid={0} slab dock chrome noRim={noRim} />
              <Animated.View style={[styles.row, { left: 0, top: 0, width: fullW, height: H, transformOrigin: 'left top' }, lensRow]}>
                {tabs.map((id) => (
                  <Cell key={id} id={id} on={id === active} labels={labels} width={tw} />
                ))}
              </Animated.View>
            </Animated.View>
          </Animated.View>
        </Animated.View>

        {/* separate round search button */}
        {hasSearch && (
          <Animated.View pointerEvents="box-none" style={[styles.abs, { right: M, bottom: 0, width: H, height: H }, barsOut]}>
          <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: H / 2 }, glassShadow(1, light), searchStyle]}>
            {skinMode.id === 'material' ? (
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 22, borderCurve: 'continuous', backgroundColor: skinMode.look.tint, boxShadow: skinMode.look.floatShadow }]} />
            ) : (
              <GlassFill radius={H / 2} solid={0.5} slab dock chrome noRim={noRim} />
            )}
            {/* Dot / Material: on the Search page the button is pressed in like a chosen tab (the dock's well) */}
            {!!skinMode.id && active === 'search' && (
              <View pointerEvents="none" style={{ position: 'absolute', left: 6, top: 6, right: 6, bottom: 6, borderRadius: skinMode.id === 'material' ? 16 : H / 2, borderCurve: 'continuous', backgroundColor: skinMode.look.well, boxShadow: skinMode.look.wellShadow }} />
            )}
            <Pressable
              testID="dock-search"
              onPress={() => {
                // like the Seas dock: go to Search and open the search field right away (history slides down, keyboard shows)
                onChange('search');
                // no keyboard on arrival (08/12): Search opens on its discover page; tap the field to type
                void requestSearchFocus;
              }} {...squish(searchPress, 1.12)} style={[StyleSheet.absoluteFill, styles.center]}>
              <DockGlyph id="search" size={27} color={active === 'search' ? (skinMode.id === 'material' ? theme.colors.onAccent : skinMode.id === 'dot' ? theme.colors.text : theme.colors.accentText) : theme.colors.text} />
            </Pressable>
          </Animated.View>
          </Animated.View>
        )}
      </View>
    </View>
  );
}

const lastRef: { current: TabId | null } = { current: null };

const styles = StyleSheet.create({
  layer: { position: 'absolute' },
  abs: { position: 'absolute' },
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { position: 'absolute', left: 4, top: 0, bottom: 0, flexDirection: 'row' },
  pill: { position: 'absolute', left: 4, top: 4, bottom: 4, borderRadius: 999 },
  lens: { position: 'absolute', top: -5, borderRadius: 999, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 10, shadowOffset: { width: 0, height: 5 } },
  // cover inset: the pill's left edge is a half circle, too close and the image corner hits the curve
  miniRow: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, paddingRight: 6, gap: 10 },
  miniArt: { width: 36, height: 36, borderRadius: 8, overflow: 'hidden' },
  miniBtn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
});
