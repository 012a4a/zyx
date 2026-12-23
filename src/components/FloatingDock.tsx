import React, { useEffect, useRef, useMemo } from 'react';
import { TabIcon } from './TabIcon';
import { amEndPadding } from './AppleDock';
import { zxEndPadding } from './ZyxDock';
import { Cover } from './Cover';
import { playerOrigin } from './PlayerTransition';
import { Animated, Easing, LayoutAnimation, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './T';
import { Ionicons } from '@expo/vector-icons';
import RAnimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { GestureDetector } from 'react-native-gesture-handler';

// Tab icon: the selected tab is slightly bigger, switching tabs shrinks it back to normal (smooth, no bounce)
function DockIcon({ active, children }: { active: boolean; children: React.ReactNode }) {
  const sc = useSharedValue(active ? 1.16 : 1);
  useEffect(() => {
    sc.value = withTiming(active ? 1.16 : 1, { duration: 220 });
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const st = useAnimatedStyle(() => ({ transform: [{ scale: sc.value }] }));
  return <RAnimated.View style={[{ alignItems: 'center' }, st]}>{children}</RAnimated.View>;
}
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { GlassFill, glassShadow, hasLiquidGlass } from './Glass';
import { skinMode } from '../theme/skin';
import { useT } from '../i18n';
import { usePlayerPick, ViewRef } from '../player/PlayerProvider';
import { TabId } from '../theme/types';
import { DOCK_RESIZE, useDraggable } from './useDraggable';
import {
  computeLayout, DOCK_GAP, DOCK_PADDING, DOCK_THICKNESS, dockCell,
  isVertical, MP_THICKNESS, STACK_GAP,
} from './layout';

const USE_NATIVE = Platform.OS !== 'web';
// "#RRGGBB" color with added transparency (0..1)
const withAlpha = (hex: string, a: number) => hex.slice(0, 7) + Math.round(a * 255).toString(16).padStart(2, '0');

type Origin = { cx: number; cy: number };

// Solid icons for every tab (Apple Music style): open tab in the accent, others in the theme's main text color
export const ICONS: Record<Exclude<TabId, 'player'>, keyof typeof Ionicons.glyphMap> = {
  home: 'home',
  search: 'search',
  library: 'library',
  settings: 'settings',
  live: 'add',
};

// Labels under icons come from the strings
export const LABELS = { home: 'tab.home', search: 'tab.search', library: 'tab.library', settings: 'tab.settings', live: 'tab.live' } as const;

// The dock and mini player float over the content, so only the safe area is returned.
// endPadding lets scrolling screens pull the last item clear of the floating blocks at the bottom.
// Same object while nothing changes (log 27/11: the Player re-rendered ~50 times a session listing "pad" as changed,
// because a new object was returned on every render)
export function useContentInsets() {
  const insets = useSafeAreaInsets();
  const { theme, landscape } = useTheme();
  const mode = theme.dock.mode;
  const margin = theme.dock.style.margin;
  return useMemo(() => contentInsets(insets, landscape, mode, margin), [insets, landscape, mode, margin]);
}

function contentInsets(insets: { top: number; bottom: number; left: number; right: number }, landscape: boolean, mode: string, margin: number) {
  // Landscape (bar dock): the dock stands vertically on the right edge → reserve exactly the dock thickness on the right, little at the list end
  if (landscape) {
    return {
      // sideways iOS has no status bar, so the top inset is 0 and Alex's hat / the avatar frame spilled off the top edge
      // (10/12): every page keeps at least 14 pt above its header
      top: Math.max(insets.top, 14),
      bottom: insets.bottom,
      // the content area already reserves the notch and dock (ContentArea in App.tsx), screens don't need extra
      left: 0,
      right: 0,
      // Apple / Seas docks keep the mini player as a bubble in the dock column sideways (10/12): no strip to leave free
      endPadding: mode === 'apple' || mode === 'zyx' ? 16 : MP_THICKNESS + 16,
    };
  }
  if (mode === 'apple') return { top: insets.top, bottom: insets.bottom, left: insets.left, right: insets.right, endPadding: amEndPadding(insets.bottom) };
  if (mode === 'zyx') return { top: insets.top, bottom: insets.bottom, left: insets.left, right: insets.right, endPadding: zxEndPadding(insets.bottom) };
  return {
    top: insets.top,
    bottom: insets.bottom,
    left: insets.left,
    right: insets.right,
    endPadding: DOCK_THICKNESS + MP_THICKNESS + STACK_GAP + margin * 2,
  };
}

function PlayerItem({
  active,
  cellW,
  cellH,
  onPress,
  onDetach,
}: {
  active: boolean;
  cellW: number;
  cellH: number;
  onPress: () => void;
  onDetach: (origin: Origin | null) => void;
}) {
  const { theme } = useTheme();
  const { track } = usePlayerPick('track');
  const appear = useRef(new Animated.Value(0)).current;
  const ref = useRef<ViewRef>(null);

  useEffect(() => {
    Animated.timing(appear, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: USE_NATIVE }).start();
  }, [appear]);

  // Measure this item's position so the mini player flies out from exactly there
  const detach = () => {
    if (!ref.current) return onDetach(null);
    ref.current.measureInWindow((x, y, w, h) => onDetach({ cx: x + w / 2, cy: y + h / 2 }));
  };

  const open = () => {
    if (!ref.current) return onPress();
    ref.current.measureInWindow((x, y, w, h) => {
      playerOrigin.current = { x, y, w, h, r: 16 };
      onPress();
    });
  };

  return (
    <Pressable
      ref={ref}
      collapsable={false}
      onPress={open}
      onLongPress={detach}
      delayLongPress={350}
      style={{ width: cellW, height: cellH, alignItems: 'center', justifyContent: 'center' }}
    >
      <Animated.View
        style={{
          opacity: appear,
          transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
          width: 40,
          height: 40,
          borderRadius: 12,
          borderWidth: 2,
          padding: 2,
          borderColor: active ? theme.colors.accent : 'transparent',
        }}
      >
        <Cover track={track} style={{ flex: 1, borderRadius: 8 }}>
          <Ionicons name="musical-notes" size={16} color="#FFFFFF" />
        </Cover>
      </Animated.View>
    </Pressable>
  );
}

export function FloatingDock({ active, onChange, hidden = false }: { active: TabId; onChange: (t: TabId) => void; hidden?: boolean }) {
  const { theme, setMerged } = useTheme();
  const t = useT();
  const { dockRef, setEmergeFrom } = usePlayerPick('dockRef', 'setEmergeFrom');
  const insets = useSafeAreaInsets();
  const d = useDraggable('dock');
  const { dockStyle } = computeLayout(theme, insets);
  const { position, items, labels } = theme.dock;

  const ids: TabId[] = theme.miniPlayer.merged ? [...items, 'player'] : items;
  const vertical = isVertical(position);
  const lit = d.active || d.merging;

  // Tuck into the screen edge the dock sits on (bottom dock tucks down, left tucks left...). hidden=true tucks in.
  const slide = useRef(new Animated.Value(hidden ? 1 : 0)).current;
  useEffect(() => {
    if (hidden) {
      Animated.timing(slide, { toValue: 1, duration: 260, easing: Easing.bezier(0.4, 0, 0.2, 1), useNativeDriver: USE_NATIVE }).start();
    } else {
      Animated.timing(slide, { toValue: 0, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: USE_NATIVE }).start();
    }
  }, [hidden, slide]);
  const OUT = 180; // far enough to move the dock fully off screen
  const toX = position === 'top' || position === 'bottom' ? 0 : position.endsWith('left') || position === 'left' ? -OUT : OUT;
  const toY = position === 'top' ? -OUT : position === 'bottom' ? OUT : 0;
  const slideX = slide.interpolate({ inputRange: [0, 1], outputRange: [0, toX] });
  const slideY = slide.interpolate({ inputRange: [0, 1], outputRange: [0, toY] });

  // Highlight behind the open tab: slides smoothly to the new tab on tab change
  const activeIndex = ids.indexOf(active);
  const hi = useRef(new Animated.Value(Math.max(0, activeIndex))).current;
  useEffect(() => {
    if (activeIndex < 0) return;
    Animated.timing(hi, { toValue: activeIndex, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: USE_NATIVE }).start();
  }, [activeIndex, hi]);
  const cell = dockCell(position, labels);
  const cellW = vertical ? cell.cross : cell.main;
  const cellH = vertical ? cell.main : cell.cross;
  const step = cell.main + DOCK_GAP;
  const hiMove = hi.interpolate({ inputRange: [0, 10], outputRange: [0, step * 10] });
  // Rectangle glass with continuous rounded corners (squircle) like ground-edge glass, no longer a pill
  const radius = Math.round((cell.cross + DOCK_PADDING * 2) * 0.36);
  const hiColor = withAlpha(theme.colors.text, theme.colors.glassTint === 'dark' ? 0.16 : 0.1);

  const detachPlayer = (origin: Origin | null) => {
    setEmergeFrom(origin);
    if (Platform.OS !== 'web') LayoutAnimation.configureNext(DOCK_RESIZE);
    setMerged(false);
  };

  // Soft shadow to lift the dock off the content behind; higher while dragging
  // Glass resting on a table: two-layer shadow (tight + spread); picked up to drag, it floats higher
  const glow = glassShadow(lit ? 1.7 : 1, theme.colors.glassTint !== 'dark');

  return (
    <View pointerEvents={hidden ? 'none' : 'box-none'} style={[styles.layer, dockStyle, { zIndex: d.zIndex }]}>
      <View ref={dockRef} collapsable={false}>
        {/* hide / show slide (core Animated) outside, the drag (UI thread) inside */}
        <Animated.View style={{ transform: [{ translateX: slideX }, { translateY: slideY }] }}>
        <GestureDetector gesture={d.gesture}>
        <RAnimated.View style={[{ borderRadius: radius, borderCurve: 'continuous', ...glow }, d.fullStyle]}>
          {/* Apple Music-style floating glass: blur behind + highlight + glass edge */}
          <GlassFill radius={radius} solid={0.5} slab dock chrome noRim={!hasLiquidGlass} />
          {/* Long-press on the gaps between buttons also drags the dock */}
          <Pressable
            {...d.pressProps}
            style={{ flexDirection: vertical ? 'column' : 'row', padding: DOCK_PADDING, gap: DOCK_GAP }}
          >
            {/* Highlight of the open tab */}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: DOCK_PADDING,
                top: DOCK_PADDING,
                width: cellW,
                height: cellH,
                borderRadius: Math.max(8, radius - DOCK_PADDING),
                borderCurve: 'continuous',
                backgroundColor: skinMode.id ? skinMode.look.well : hiColor,
                boxShadow: skinMode.id ? skinMode.look.wellShadow : undefined,
                opacity: activeIndex < 0 ? 0 : 1,
                transform: vertical ? [{ translateY: hiMove }] : [{ translateX: hiMove }],
              }}
            />
            {ids.map((id) => {
              const isActive = id === active;
              if (id === 'player') {
                return (
                  <PlayerItem
                    key={id}
                    active={isActive}
                    cellW={cellW}
                    cellH={cellH}
                    onPress={() => onChange('player')}
                    onDetach={detachPlayer} // long-press to detach the player from the dock
                  />
                );
              }
              // Material: the chosen tab lies on the accent-tinted well, so its glyph takes the on-accent colour
              const color = isActive ? (skinMode.id === 'material' ? theme.colors.onAccent : skinMode.id === 'dot' ? theme.colors.text : theme.colors.accentText) : theme.colors.text;
              return (
                <Pressable
                  key={id}
                  {...d.pressProps}
                  testID={`tab-${id}`}
                  onPress={() => onChange(id)}
                  style={{ width: cellW, height: cellH, alignItems: 'center', justifyContent: 'center' }}
                >
                  <DockIcon active={isActive}>
                    <TabIcon id={id} size={labels ? 25 : 27} color={color} />
                  </DockIcon>
                  {labels && <Text numberOfLines={1} style={{ color, fontSize: 11, fontWeight: '600', marginTop: 3 }}>{t(LABELS[id])}</Text>}
                </Pressable>
              );
            })}
          </Pressable>
        </RAnimated.View>
        </GestureDetector>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute' },
});