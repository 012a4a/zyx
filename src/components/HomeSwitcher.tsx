// Home's Live / Song / Feed switch as a small dock (Tyson 06/12).
//  - The chosen tab shows icon + label on a light pill (like the main dock's selected tab, no colour); the others are icons.
//  - Drag across it to switch, like the dock.
//  - It is ONE floating bar: it sits under the greeting and, once scrolled up to the top of the screen, stays there.
//    Scrolling down shrinks it to a pill with only the chosen tab; scrolling up (or tapping the pill) opens it again.
//    Being a single bar, there is never a second copy of it on screen (the old sticky pill + header tiles could overlap).
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './T';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedReaction, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../theme/ThemeProvider';
import { popMode } from '../theme/pop';
import { useT } from '../i18n';
import { skinMode } from '../theme/skin';
import { GlassFill, glassShadow } from './Glass';
import { Tap } from './Tap';
import { FeedIcon, ForYouIcon, RoomIcon } from './ZyxIcons';
import type { HomeTabId } from './HomeBento';

// 08/12: Live moved to its own tab, Home keeps Song / Feed
const ORDER: HomeTabId[] = ['forYou', 'community'];
const KEY = { rooms: 'home.tab.rooms', forYou: 'home.tab.forYou', community: 'home.tab.community' } as const;
const H = 52;
const PAD = 5;
const ICON_W = 52;
const EASE = { duration: 240, easing: Easing.bezier(0.23, 1, 0.32, 1) };

function Icon({ id, color }: { id: HomeTabId; color: string }) {
  if (id === 'community') return <FeedIcon size={22} color={color} />;
  if (id === 'rooms') return <RoomIcon size={22} color={color} />;
  return <ForYouIcon size={22} color={color} />;
}

export function HomeSwitcher({
  value,
  onChange,
  y,
  anchor,
  stickTop = 0,
  floating = true,
  slot,
}: {
  // 07/12 top row: open, the bar sits centred between x = slot.left and slot.right (shrunk if it doesn't fit);
  // as the small pill it moves right, ending at slot.right, next to the filter + avatar capsule
  slot?: { left: number; right: number; center: number };
  value: HomeTabId;
  onChange: (v: HomeTabId) => void;
  y?: SharedValue<number>; // list scroll offset (floating only)
  anchor?: SharedValue<number>; // where the bar sits inside the scrolled content (its top, in content coordinates)
  stickTop?: number; // screen y where it stays once scrolled up to it
  floating?: boolean;
}) {
  const { theme } = useTheme();
  const t = useT();
  const pop = popMode.on;
  // Material (11/12): no track behind the bar. Each option is its own block; the chosen one is the filled pill
  const mat = skinMode.id === 'material';
  const ink = pop ? popMode.ink : theme.colors.text;
  const [labelW, setLabelW] = useState<Record<HomeTabId, number>>({ rooms: 40, forYou: 44, community: 40 });
  // top row (slot): a little tighter so the open bar fits between Donate and the capsule without scaling
  const iconW = slot ? 46 : ICON_W;
  const segPad = slot ? 12 : 14;
  const selW = (id: HomeTabId) => (slot ? 12 + 22 + 6 + labelW[id] + 12 : 14 + 22 + 8 + labelW[id] + 16);
  // The bar moves first, the page follows (07/12 log: each switch redrew Home for ~80 ms and then the screen stalled
  // ~130 ms while the new content mounted — right in the middle of the bar's own animation). The bar keeps its own
  // choice, animates at once, and tells Home after the animation (240 ms); rapid taps only send the last one
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  const sendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (sendTimer.current) clearTimeout(sendTimer.current);
  }, []);
  const sel = ORDER.indexOf(local);

  // segment widths, animated when the choice changes (chosen = icon + label, others = icon)
  const w0 = useSharedValue(sel === 0 ? selW('forYou') : iconW);
  const w1 = useSharedValue(sel === 1 ? selW('community') : iconW);
  const si = useSharedValue(sel);
  useEffect(() => {
    w0.value = withTiming(sel === 0 ? selW('forYou') : iconW, EASE);
    w1.value = withTiming(sel === 1 ? selW('community') : iconW, EASE);
    si.value = sel;
  }, [sel, labelW]); // eslint-disable-line react-hooks/exhaustive-deps

  // 0 = open bar, 1 = small pill (only while stuck at the top and scrolling down)
  const c = useSharedValue(0);
  useAnimatedReaction(
    () => (floating && y && anchor ? [y.value, anchor.value] : [0, 0]),
    (now, prev) => {
      if (!floating || !prev) return;
      const stuck = now[1] > 0 && now[1] - now[0] < stickTop;
      const dy = now[0] - prev[0];
      if (!stuck) {
        if (c.value !== 0) c.value = withTiming(0, EASE);
      } else if (dy > 6 && c.value === 0) c.value = withTiming(1, EASE);
      else if (dy < -6 && c.value === 1) c.value = withTiming(0, EASE);
    }
  );

  const before = useDerivedValue(() => (si.value === 0 ? 0 : w0.value));
  const selWidth = useDerivedValue(() => (si.value === 0 ? w0.value : w1.value));
  const barStyle = useAnimatedStyle(() => {
    const full = w0.value + w1.value + PAD * 2;
    const small = selWidth.value + PAD * 2;
    const top = floating && y && anchor ? Math.max(stickTop, anchor.value - y.value) : 0;
    const width = full + (small - full) * c.value;
    if (!slot) return { width, transform: [{ translateY: top }] };
    // no scale any more (the glass fill did not follow a scaled bar, 07/12 screenshot): open = centred between Donate
    // and the capsule, small pill = centred on the screen
    const xOpen = slot.center - full / 2; // 08/12: open = centred too (Alex left, avatar right)
    const xPill = slot.center - small / 2;
    const x = xOpen + (xPill - xOpen) * c.value;
    return { width, transform: [{ translateX: x }, { translateY: top }] };
  });
  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -before.value * c.value }] }));
  const hiStyle = useAnimatedStyle(() => ({ left: PAD + before.value * (1 - c.value), width: selWidth.value }));
  const segStyle = (i: number, w: SharedValue<number>) =>
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useAnimatedStyle(() => ({ width: w.value, opacity: si.value === i ? 1 : 1 - c.value }));
  const s0 = segStyle(0, w0);
  const s1 = segStyle(1, w1);
  const segStyles = [s0, s1];

  // drag across the bar to switch (like the dock)
  const pick = (i: number) => {
    const id = ORDER[i];
    if (id && id !== local) {
      Haptics.selectionAsync().catch(() => {});
      setLocal(id);
      if (sendTimer.current) clearTimeout(sendTimer.current);
      // 07/12 video: waiting the whole 250 ms animation made the page lag ~0.5 s behind the bar. Now the bar gets two
      // frames to start moving (it runs on the UI thread after that) and the page change is a low-priority update
      sendTimer.current = setTimeout(() => {
        sendTimer.current = null;
        onChange(id); // plain update: a transition could be held back while the list renders, which felt like lag
      }, 16);
    }
  };
  const expand = () => {
    c.value = withTiming(0, EASE);
  };
  const pan = usePanGesture({
    activeOffsetX: [-8, 8],
    failOffsetY: [-12, 12],
    onUpdate: (e) => {
      'worklet';
      if (c.value > 0.5) return;
      const x = e.x - PAD;
      const i = x < w0.value ? 0 : 1;
      if (i !== si.value) {
        si.value = i;
        scheduleOnRN(pick, i);
      }
    },
  });

  const hi = pop ? 'rgba(0,0,0,0.08)' : theme.colors.glassTint === 'dark' ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.07)';
  const shell = pop
    ? { backgroundColor: theme.colors.surface, borderWidth: Math.min(popMode.line, 2.5), borderColor: popMode.ink, boxShadow: popMode.offset ? `${popMode.offset}px ${popMode.offset}px 0px ${popMode.shadow}` : undefined }
    : mat
      ? null
      : glassShadow(0.6, theme.colors.glassTint !== 'dark');

  const bar = (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.bar, shell, barStyle]}>
        {!pop && !mat && (
          <View style={[StyleSheet.absoluteFill, { borderRadius: H / 2, overflow: 'hidden' }]}>
            <GlassFill radius={H / 2} solid={0.5} slab dock sunk />
          </View>
        )}
        <View style={[StyleSheet.absoluteFill, { borderRadius: H / 2, overflow: 'hidden' }]} pointerEvents="box-none">
          <Animated.View pointerEvents="none" style={[styles.hi, { backgroundColor: skinMode.id ? skinMode.look.knob : hi }, skinMode.id ? { boxShadow: skinMode.look.knobShadow } : null, hiStyle]} />
          <Animated.View style={[styles.row, rowStyle]}>
            {ORDER.map((id, i) => {
              const on = i === sel;
              return (
                <Animated.View key={id} style={[styles.seg, segStyles[i]]}>
                  <Tap
                    kind="row"
                    radius={(H - PAD * 2) / 2}
                    accessibilityLabel={t(KEY[id])}
                    accessibilityState={{ selected: on }}
                    onPress={() => (c.value > 0.5 ? expand() : pick(i))}
                    style={[styles.tap, slot && { paddingHorizontal: segPad, gap: 6 }, mat && !on && { backgroundColor: skinMode.look.up, borderRadius: 12, marginHorizontal: 2 }]}
                  >
                    <Icon id={id} color={ink} />
                    {on && (
                      <Text numberOfLines={1} style={[styles.label, { color: ink }]}>
                        {t(KEY[id])}
                      </Text>
                    )}
                  </Tap>
                </Animated.View>
              );
            })}
          </Animated.View>
        </View>
      </Animated.View>
    </GestureDetector>
  );

  return (
    <>
      {/* label widths, measured once off screen so the chosen segment fits its label exactly */}
      <View pointerEvents="none" style={styles.measure}>
        {ORDER.map((id) => (
          <Text
            key={id}
            style={styles.label}
            onLayout={(e) => {
              const w = Math.ceil(e.nativeEvent.layout.width);
              setLabelW((m) => (m[id] === w ? m : { ...m, [id]: w }));
            }}
          >
            {t(KEY[id])}
          </Text>
        ))}
      </View>
      {floating ? (
        <View pointerEvents="box-none" style={[styles.float, slot && { alignItems: 'flex-start' }]}>
          {bar}
        </View>
      ) : (
        <View style={{ alignItems: 'flex-start' }}>{bar}</View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  float: { position: 'absolute', left: 0, right: 0, top: 0, alignItems: 'center' },
  bar: { height: H, borderRadius: H / 2, borderCurve: 'continuous' },
  hi: { position: 'absolute', top: PAD, height: H - PAD * 2, borderRadius: (H - PAD * 2) / 2 },
  row: { position: 'absolute', left: PAD, top: PAD, bottom: PAD, flexDirection: 'row' },
  seg: { height: H - PAD * 2, overflow: 'hidden' },
  tap: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14 },
  label: { fontSize: 15, fontWeight: '800' },
  measure: { position: 'absolute', opacity: 0, left: -1000, top: 0, flexDirection: 'row', gap: 20 },
});
