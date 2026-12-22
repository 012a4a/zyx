// The shared top row of every tab (08/12 design): Alex on the left, the title (or Home's Song / Feed switch) in the
// middle, one action on the right. It floats over the page, so it stays put while the list scrolls under it.
//
// Polish pass: every tab puts the row at the same place (safe area + HEADER_GAP), and a scroll-edge effect sits behind
// it — once the list has scrolled a little, the content passing under the row is blurred and faded out towards the
// status bar, so titles and cards never collide with Alex, the title, the avatar or the clock (HIG: scroll edge
// effect instead of a solid bar).
import { skinMode } from '../theme/skin';
import { usePerfFlags } from '../debug/perfFlags';
import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Text } from './T';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import RNMaskedView from '@react-native-masked-view/masked-view';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { popMode } from '../theme/pop';
import { GlassFill, glassShadow } from './Glass';
import { Tap } from './Tap';

const MaskedView = RNMaskedView as unknown as React.ComponentType<any>;

export const HEADER_H = 52;
export const HEADER_GAP = 12; // from the safe area's top to the row, the same on every tab
export const HEADER_SIDE = 16 + 48 + 8; // room each side keeps for Alex / the action
const EDGE_TAIL = 22; // how far below the row the fade runs out

// The fade behind the row. y = the list's scroll offset; it appears over the first 24 pt of scrolling.
// `top` = the row's top on screen. inRow: drawn inside the row (offsets cancel the row's position); otherwise it is
// placed from the screen's top-left — Home uses that form so the fade sits UNDER its Song / Feed switch, not over it.
export function ScrollEdge({ y, top, inRow }: { y: SharedValue<number>; top: number; inRow?: boolean }) {
  const { theme } = useTheme();
  const dark = theme.colors.glassTint === 'dark';
  const style = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, y.value / 24)) }));
  const perf = usePerfFlags();
  if (!perf.headerBlur) return null; // Lab fps hunt
  const frame = { position: 'absolute' as const, left: inRow ? -16 : 0, right: inRow ? -16 : 0, top: inRow ? -top : 0, height: top + HEADER_H + EDGE_TAIL };
  // Pop is flat: the page colour fades in, no blur
  // Dot and Material too (11/12): this was the last live blur left on every tab page in those styles
  if (popMode.on || skinMode.id || Platform.OS === 'web') {
    const c = theme.colors.bg;
    return (
      <Animated.View pointerEvents="none" style={[frame, style]}>
        <LinearGradient colors={[c, c, `${c}00`]} locations={[0, 0.7, 1]} style={StyleSheet.absoluteFill} />
      </Animated.View>
    );
  }
  return (
    <Animated.View pointerEvents="none" style={[frame, style]}>
      <MaskedView style={StyleSheet.absoluteFill} maskElement={<LinearGradient colors={['#000', '#000', 'transparent']} locations={[0, 0.62, 1]} style={{ flex: 1 }} />}>
        {/* the blur's strength never animates, only the wrapper's opacity */}
        <BlurView intensity={30} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.22)' }]} />
      </MaskedView>
    </Animated.View>
  );
}

export function TabHeader({ top, title, right, center, y }: { top: number; title?: string; right?: React.ReactNode; center?: React.ReactNode; y?: SharedValue<number> }) {
  const { theme } = useTheme();
  return (
    <View pointerEvents="box-none" style={[styles.row, { top }]}>
      {y && <ScrollEdge y={y} top={top} inRow />}
      {/* the title is centred on the screen, whatever the widths of the two sides */}
      <View pointerEvents="box-none" style={styles.center}>
        {center ?? (
          <Text numberOfLines={1} allowFontScaling={false} accessibilityRole="header" style={[styles.title, { color: popMode.on ? popMode.ink : theme.colors.text }]}>
            {title}
          </Text>
        )}
      </View>
      <View style={{ flex: 1 }} />
      <View>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { position: 'absolute', left: 16, right: 16, height: HEADER_H, flexDirection: 'row', alignItems: 'center', zIndex: 20 },
  center: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 20, fontWeight: '800' },
});

// A round glass button for the right side of the header (Library's filter, Live's options)
export function HeaderCircle({ icon, label, onPress, active }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void; active?: boolean }) {
  const { theme } = useTheme();
  const dark = theme.colors.glassTint === 'dark';
  return (
    <Tap kind="button" radius={22} haptic="select" onPress={onPress} hitSlop={6} accessibilityLabel={label} style={[circle.btn, glassShadow(0.6, !dark)]}>
      <GlassFill radius={22} solid={0.5} slab dock />
      <Ionicons name={icon} size={21} color={active ? theme.colors.accentText : theme.colors.text} />
    </Tap>
  );
}
const circle = StyleSheet.create({ btn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' } });
