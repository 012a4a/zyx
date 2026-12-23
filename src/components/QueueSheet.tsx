import { skinMode } from '../theme/skin';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, StyleSheet, Switch, View } from 'react-native';
import { Text } from './T';
import { Ionicons } from '@expo/vector-icons';
import { FrostFill } from './kit/FrostFill';
import { popupFill } from './kit/popupFill';
import { BlurView } from './kit/Blur';
import { LinearGradient } from 'expo-linear-gradient';
import RNMaskedView from '@react-native-masked-view/masked-view';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureDetector, GestureHandlerRootView, GestureStateManager, useNativeGesture, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useTheme } from '../theme/ThemeProvider';
import { useT } from '../i18n';
import { QueueItem, usePlayerPick } from '../player/PlayerProvider';
import { Cover } from './Cover';
import { Reorderable } from './Reorderable';
import { ReorderableScrollView } from './ReorderableScrollView';
import { Tap } from './Tap';

const MaskedView = RNMaskedView as unknown as React.ComponentType<any>;
const EDGE_H = 34; // how tall the blurred strip under the header is

// Colours: white on dark glass normally; in Pop the sheet is a flat outlined card in the theme's card colour,
// so text follows the theme (set on every render of the sheet)
let SOFT = 'rgba(255,255,255,0.6)';
let FG = '#FFFFFF';
let POP = false;
const PAD = 16;
const SHOW_WHY = false;
const ROW_H = 60;
const PAGE = 40; // songs to build each time // each queue row is exactly this tall (image 48 + 6 padding top and bottom)

// Soft spring without overshoot: open / pull up to see all / release all slide smoothly
const SPRING = { damping: 32, stiffness: 210, mass: 1, overshootClamping: true };

// The "Queue" sheet slides up from the bottom of the player screen (like Spotify).
//  - Opening: only half the screen tall. Swipe up to see everything, swipe down to shrink / close
//  - Translucent frosted glass background, the player still visible behind
//  - Tap a song: play it. Long-press then drag: reorder. ✕ button: remove from queue. Tap outside: close
// All motion runs on the UI thread (Reanimated + Gesture Handler) so the sheet follows the finger exactly, no hitches.
// The sheet is built up front (hidden at the bottom) so opening shows the list right away, no empty frame first.
// inModal: shown in its own window (Modal) always on top. Used in the landscape player: the two 3D-tilted pages can't cover it
// so they don't need flattening when the queue opens (cover and lyrics stay put)
export function QueueSheet({ visible, onClose, inModal }: { visible: boolean; onClose: () => void; inModal?: boolean }) {
  const { theme } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { queue, index, jumpTo, removeFromQueue, reorderUpNext, autoplay, setAutoplay, radioLoading, loadMoreSuggestions } = usePlayerPick('queue', 'index', 'jumpTo', 'removeFromQueue', 'reorderUpNext', 'autoplay', 'setAutoplay', 'radioLoading', 'loadMoreSuggestions');
  const accent = theme.colors.accent;
  POP = theme.style === 'pop';
  FG = POP ? theme.colors.text : '#FFFFFF';
  SOFT = POP ? theme.colors.textSecondary : 'rgba(255,255,255,0.6)';

  const [box, setBox] = useState({ width: 0, height: 0 });
  // The sheet is always nearly full-screen tall, it only slides up and down:
  //  y = 0 → fully open, y = HALF → half open, y = CLOSED → closed (below the bottom)
  const sheetH = Math.max(0, box.height - insets.top - 12);
  const CLOSED = sheetH + 40;
  const HALF = Math.max(0, sheetH - Math.round(box.height * 0.5));

  const y = useSharedValue(100000);
  const half = useSharedValue(HALF);
  const closed = useSharedValue(CLOSED);
  const isFull = useSharedValue(false);
  const [full, setFull] = useState(false); // only used to enable list scrolling once fully open
  const listY = useSharedValue(0); // list scroll position (0 = at the top)
  // Build the sheet after the player has finished opening (building it as the player opens makes the zoom stutter).
  // If Queue is tapped before then, build right away
  const [armed, setArmed] = useState(visible);
  useEffect(() => {
    if (visible) return setArmed(true);
    const id = setTimeout(() => setArmed(true), 900);
    return () => clearTimeout(id);
  }, [visible]);
  // Sheet open (or sliding): the queue list only updates while the sheet is open
  const [glass, setGlass] = useState(visible);

  useEffect(() => {
    half.value = HALF;
    closed.value = CLOSED;
  }, [HALF, CLOSED]); // eslint-disable-line react-hooks/exhaustive-deps

  // Open: slide up from the bottom to half the screen. Close: slide all the way down
  useEffect(() => {
    if (!sheetH) return;
    if (visible) {
      isFull.value = false;
      setFull(false);
      setGlass(true);
      y.value = CLOSED;
      y.value = withSpring(HALF, SPRING);
    } else {
      isFull.value = false;
      setFull(false);
      y.value = withTiming(CLOSED, { duration: 260, easing: Easing.out(Easing.cubic) }, (done) => {
        if (done) {
          scheduleOnRN(setGlass, false);
          scheduleOnRN(setLimit, PAGE);
        }
      });
    }
  }, [visible, sheetH]); // eslint-disable-line react-hooks/exhaustive-deps

  const enableScrollLater = () => setTimeout(() => setFull(true), 280);

  // Drag the sheet (on the UI thread). Release: snap to the nearest position, including swipe momentum
  const start = useSharedValue(0);
  const onBegin = () => {
    'worklet';
    start.value = y.value;
  };
  const onUpdate = (e: { translationY: number }) => {
    'worklet';
    const v = start.value + e.translationY;
    // Pulling past fully open only nudges a little (rubber-band feel)
    y.value = v < 0 ? v * 0.2 : v;
  };
  const onDeactivate = (e: { translationY: number; velocityY: number }) => {
    'worklet';
    const h = half.value;
    const c = closed.value;
    const p = start.value + e.translationY + e.velocityY * 0.12;
    if (p > (h + c) / 2) {
      scheduleOnRN(onClose);
      return;
    }
    const toFull = p < h / 2;
    isFull.value = toFull;
    y.value = withSpring(toFull ? 0 : h, { ...SPRING, velocity: e.velocityY });
    // Only allow list scrolling once fully open (enabling it midway redraws the list while sliding → hitch)
    if (!toFull) scheduleOnRN(setFull, false);
    else scheduleOnRN(enableScrollLater);
  };

  // Top bar: always draggable
  const headerPan = usePanGesture({ activeOffsetY: [-6, 6], onBegin, onUpdate, onDeactivate });
  // The whole sheet:
  //  - half open: a vertical swipe anywhere drags the sheet
  //  - fully open: list at the top and swiping down → drags the sheet down (shrink / close),
  //    otherwise (swiping up, or list scrolled midway) scrolls the list normally
  //  - long-pressing a song (reorder) or swiping sideways keeps the sheet still
  const sx = useSharedValue(0);
  const sy = useSharedValue(0);
  const reordering = useSharedValue(false);
  // The list's scroll gesture runs alongside dragging the sheet. Before, (iOS) scrolling often took the gesture
  // when fully open and swiping down at the list top → the sheet wouldn't go down
  const listNative = useNativeGesture({ delaysChildPressedState: false });
  const bodyPan = usePanGesture({
    manualActivation: true,
    simultaneousWith: listNative,
    onTouchesDown: (e) => {
      const tt = e.changedTouches[0];
      if (!tt) return;
      sx.value = tt.absoluteX;
      sy.value = tt.absoluteY;
    },
    onTouchesMove: (e) => {
      const tt = e.allTouches[0];
      if (!tt) return;
      const dx = tt.absoluteX - sx.value;
      const dy = tt.absoluteY - sy.value;
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy)) return GestureStateManager.fail(e.handlerTag);
      // A song is lifted for reordering: leave it to the song drag
      if (reordering.value) return GestureStateManager.fail(e.handlerTag);
      const atTop = isFull.value && listY.value <= 1;
      if (Math.abs(dy) < (atTop ? 5 : 8)) return;
      if (!isFull.value || (dy > 0 && atTop)) GestureStateManager.activate(e.handlerTag);
      else GestureStateManager.fail(e.handlerTag);
    },
    onBegin,
    onUpdate,
    onDeactivate,
  });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(y.value, [0, Math.max(1, half.value), closed.value], [0.35, 0.18, 0], 'clamp'),
  }));
  // Only build part of the queue (each song is a drag-and-drop cell, fairly heavy): playing a 200-song playlist
  // and building all of it keeps the JS thread busy for seconds, stuttering the player open / close.
  // Later songs are still in the queue, tap "Show more" to see them
  const [limit, setLimit] = useState(PAGE);
  const allNext = queue.length - index - 1;
  const upNext = useMemo(() => queue.slice(index + 1, index + 1 + limit).map((q) => ({ id: q.qid, item: q })), [queue, index, limit]);
  // sheet width minus the list's side padding (10) and the Next up tile's padding (8): the × no longer runs off the edge
  const listW = Math.max(0, Math.min(box.width - 16, 520) - 10 * 2 - 8 * 2);
  // 08/12 (Tyson): rows scrolled up under the header blur out instead of being cut by a hard line. The strip is a static
  // BlurView faded in by the scroll position (opacity only; animating blur intensity re-renders the blur each frame)
  const edgeStyle = useAnimatedStyle(() => ({ opacity: interpolate(listY.value, [0, 24], [0, 1], 'clamp') }));

  // Queue redesign 07/12 (same logic, new look): the song playing sits in its own tile, the songs after it in one
  // tile under it; rounder covers, the "why" of a suggested song as a pill, × as a small round button
  const row = (q: QueueItem, current: boolean) => (
    <View style={[styles.row, current && { paddingVertical: 0 }, skinMode.id === 'material' && !current ? { backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 14, paddingHorizontal: 8, marginVertical: 1.5 } : null]}>
      <Cover track={q} style={[{ width: current ? 58 : 46, height: current ? 58 : 46, borderRadius: current ? 18 : 12 }, POP && { borderWidth: 2, borderColor: theme.colors.border }]}>
        <Ionicons name="musical-notes" size={18} color="rgba(255,255,255,0.8)" />
      </Cover>
      <View style={{ flex: 1 }}>
        {current && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="stats-chart" size={10} color={SOFT} />
            <Text style={{ color: SOFT, fontSize: 11, fontWeight: '800', letterSpacing: 0.4 }}>{t('queue.nowPlaying')}</Text>
          </View>
        )}
        <Text numberOfLines={1} style={{ color: FG, fontSize: current ? 16 : 14.5, fontWeight: current ? '800' : '700', marginTop: current ? 2 : 0 }}>
          {q.title}
        </Text>
        <Text numberOfLines={1} style={{ color: SOFT, fontSize: current ? 12.5 : 12, marginTop: 1 }}>
          {q.auto ? '✦ ' : ''}
          {q.artist}
        </Text>
      </View>
      {/* Suggested songs: why this one (an artist you listen to a lot, or similar to what's playing) */}
      {/* hidden (Tyson 07/12): the reason stays on the queue item, not on screen */}
      {SHOW_WHY && q.auto && q.why && !current && (
        <View style={[styles.why, POP ? { backgroundColor: '#D4F25A', borderWidth: 1.5, borderColor: theme.colors.border } : { backgroundColor: accent }]}>
          <Text style={{ color: POP ? '#111111' : theme.colors.onAccent, fontSize: 11, fontWeight: '700' }}>{t(q.why === 'artist' ? 'queue.why.artist' : q.why === 'genre' ? 'queue.why.genre' : 'queue.why.similar')}</Text>
        </View>
      )}
    </View>
  );

  const current = queue[index] as QueueItem | undefined;
  const tileSkin = POP ? { backgroundColor: theme.colors.surface, borderWidth: 2.5, borderColor: theme.colors.border } : { backgroundColor: popupFill(false) };
  if (!armed && !inModal) return <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={(e) => setBox(e.nativeEvent.layout)} />;
  if (inModal && !visible && !glass) return null;

  const body = (
    // High zIndex: the landscape player has two 3D-tilted "book pages" leaning forward; without raising it they cover the queue
    <View style={[StyleSheet.absoluteFill, { zIndex: 500, elevation: 50 }]} pointerEvents={visible ? 'auto' : 'none'} onLayout={(e) => setBox(e.nativeEvent.layout)}>
      {/* Very light dark overlay behind, tap to close */}
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, backdropStyle]}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>

      <GestureDetector gesture={bodyPan}>
      <Animated.View style={[styles.sheet, { height: sheetH, width: Math.min(box.width - 16, 520) }, sheetStyle]}>
        {/* Clear glass, slightly blurring the player behind */}
        <FrostFill radius={32} wash={0.72} dark={!POP} /> {/* 11/12 (Tyson): frosted (was glass) */}
        {/* Top bar: drag up / down */}
        <GestureDetector gesture={headerPan}>
        <View collapsable={false} style={{ paddingHorizontal: PAD, paddingBottom: 8 }}>
          <View style={[styles.grab, POP && { backgroundColor: SOFT }]} />
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={{ flex: 1, color: FG, fontSize: 26, fontWeight: '800', letterSpacing: -0.5 }}>{t('queue.title')}</Text>
            <Text style={{ color: SOFT, fontSize: 14, fontWeight: '700', marginRight: 10 }}>{t('queue.autoplay')}</Text>
            <Switch value={autoplay} onValueChange={setAutoplay} trackColor={{ true: accent, false: POP ? theme.colors.switchOff : '#3A3A3A' }} />
          </View>
        </View>
        </GestureDetector>

        <View style={{ flex: 1 }}>
        <ReorderableScrollView
          scrollEnabled={full}
          scrollYOut={listY}
          reorderingOut={reordering}
          nativeGesture={listNative}
          // Scrolled to the bottom: show the next page of the queue, or (at the very end) load more suggestions
          onNearEnd={() => (allNext > upNext.length ? setLimit((l) => l + PAGE) : loadMoreSuggestions())} contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: insets.bottom + 32 }}>
          <View style={[styles.tile, tileSkin, { paddingVertical: 10, paddingLeft: 10 }]}>
            {current ? row(current, true) : <Text style={{ color: SOFT, padding: 6 }}>{t('queue.nothing')}</Text>}
          </View>

          <View style={[styles.tile, tileSkin, { marginTop: 10, paddingHorizontal: 8 }]}>
          <Text style={[styles.section, { color: SOFT }]}>{t('queue.next')}</Text>
          {upNext.length === 0 && !radioLoading && (
            <Text style={{ color: SOFT, fontSize: 14 }}>
              {t(autoplay ? 'queue.endAuto' : 'queue.end')}
            </Text>
          )}
          {/* The list is built ahead (while the sheet is hidden) and always kept: opening just slides it up,
              no building or re-showing the list mid-slide → no more jank */}
          {listW > 0 && upNext.length > 0 && (
            <Reorderable
              key={`${Math.round(listW)}`}
              data={upNext}
              enabled
              columns={1}
              cellWidth={listW}
              gapX={0}
              gapY={2}
              onReorder={reorderUpNext}
              estimatedHeight={ROW_H}
              renderItem={({ item }) => (
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Tap kind="row" radius={12} style={{ flex: 1 }} onPress={() => jumpTo(item.qid)}>
                    {row(item, false)}
                  </Tap>
                  <Tap kind="button" radius={16} onPress={() => removeFromQueue(item.qid)} hitSlop={8} accessibilityLabel={t('queue.remove')} style={[styles.x, POP ? { borderWidth: 2, borderColor: theme.colors.border } : { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
                    <Ionicons name="close" size={14} color={FG} />
                  </Tap>
                </View>
              )}
            />
          )}
          {glass && allNext > upNext.length && (
            <Tap kind="row" radius={12} onPress={() => setLimit((l) => l + PAGE)} style={{ paddingVertical: 12, alignItems: 'center' }}>
              <Text style={{ color: SOFT, fontSize: 14, fontWeight: '700' }}>{t('queue.more', { n: allNext - upNext.length })}</Text>
            </Tap>
          )}
          {radioLoading && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 }}>
              <ActivityIndicator color={SOFT} />
              <Text style={{ color: SOFT, fontSize: 13 }}>{t('queue.finding')}</Text>
            </View>
          )}
          {upNext.some((x) => x.item.auto) && (
            <Text style={{ color: SOFT, fontSize: 11.5, lineHeight: 16, paddingHorizontal: 8, paddingTop: 8 }}>{t('queue.note')}</Text>
          )}
          </View>
        </ReorderableScrollView>
        {Platform.OS !== 'web' && (
          <Animated.View pointerEvents="none" style={[styles.edgeBlur, edgeStyle]}>
            <MaskedView style={StyleSheet.absoluteFill} maskElement={<LinearGradient colors={['#000', '#000', 'transparent']} locations={[0, 0.45, 1]} style={{ flex: 1 }} />}>
              <BlurView flat="none" intensity={28} tint={POP ? 'light' : 'dark'} style={StyleSheet.absoluteFill} />
            </MaskedView>
          </Animated.View>
        )}
        </View>
      </Animated.View>
      </GestureDetector>
    </View>
  );
  if (!inModal) return body;
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent supportedOrientations={['portrait', 'landscape-left', 'landscape-right']} onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>{body}</GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // a floating card 8 pt off the edges, all four corners round (redesign 07/12)
  sheet: {
    position: 'absolute',
    bottom: 8,
    alignSelf: 'center',
    borderRadius: 32,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  edgeBlur: { position: 'absolute', top: 0, left: 0, right: 0, height: EDGE_H },
  tile: { borderRadius: 26, borderCurve: 'continuous', paddingVertical: 10 },
  x: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
  edge: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  grab: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.3)', marginTop: 8, marginBottom: 12 },
  section: { color: SOFT, fontSize: 12, fontWeight: '600', marginBottom: 6, paddingHorizontal: 8, paddingTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  why: { height: 24, paddingHorizontal: 8, borderRadius: 12, justifyContent: 'center' },
});
