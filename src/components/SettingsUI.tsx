import { skinMode } from '../theme/skin';
import { EASE_OUT as SEG_EASE } from '../theme/motion';
import React from 'react';
import { StyleSheet, Switch, View } from 'react-native';
import { Text } from './T';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { POP_ACCENTS, popMode } from '../theme/pop';
import { FrostFill } from './kit/FrostFill';
import { GlassFill, glassShadow } from './Glass';
import { Tap } from './Tap';

// Building blocks for grouped settings pages (Settings, Dock, Theme Studio), from the approved 27/11 mockup:
// a group = a label + one card holding rows; each row = title (+ hint) on the left, a control on the right.
// Pop draws the label as a coloured tag sitting on the card's top edge; Glass shows it as small text above the card.

export const GROUP_COLORS = POP_ACCENTS;

// bare: the card alone, without its label (a row that continues the group above it, like Language under the
// Appearance tiles in Settings)
export function Group({ label, color, children, style, bare }: { label: string; color: string; children: React.ReactNode; style?: object; bare?: boolean }) {
  const { theme } = useTheme();
  const pop = theme.style === 'pop';
  return (
    <View style={[{ marginTop: pop ? 30 : 26 }, style]}>
      {bare ? null : pop ? (
        <View style={[styles.tag, { backgroundColor: color, borderColor: '#111111', borderWidth: Math.min(popMode.line, 2.5) }]}>
          <Text style={styles.tagText}>{label}</Text>
        </View>
      ) : (
        <Text style={[styles.glassLabel, { color: theme.colors.textSecondary }]}>{label}</Text>
      )}
      {/* 11/12 (Tyson): every Settings group is a light frost (was glass + shadow) */}
      {skinMode.id === 'material' ? (
        // Material: every row is its own block, 3 pt apart; the group's outer corners are cut large, the inner ones stay small
        <View style={{ borderRadius: 22, borderCurve: 'continuous', overflow: 'hidden', gap: 3 }}>{children}</View>
      ) : (
        <View style={styles.card}>
          <FrostFill radius={20} />
          <View style={{ paddingTop: pop && !bare ? 8 : 0 }}>{children}</View>
        </View>
      )}
    </View>
  );
}

export function Row({
  title,
  hint,
  right,
  left,
  onPress,
  first,
  danger,
}: {
  title: string;
  hint?: string;
  right?: React.ReactNode;
  left?: React.ReactNode;
  onPress?: () => void;
  first?: boolean;
  danger?: boolean;
}) {
  const { theme } = useTheme();
  const pop = theme.style === 'pop';
  const body = (
    <>
      {left}
      {/* the title keeps at least ~45% of the row: a wide control (a 4-option Seg) moves to its own line, right-aligned,
          instead of squeezing the title into one letter per line (Theme Studio, 05/12) */}
      {/* with an icon square on the left (Settings, 07/12) the title only keeps ~76 pt, so a 2-option switch still fits
          beside it; without one it keeps 45% as before */}
      <View style={{ flex: 1, minWidth: left ? 76 : '45%' }}>
        <Text style={{ color: danger ? '#E5484D' : theme.colors.text, fontSize: 15.5, fontWeight: pop ? '700' : '500' }}>{title}</Text>
        {!!hint && <Text style={{ color: theme.colors.textSecondary, fontSize: 13, marginTop: 2, lineHeight: 17 }}>{hint}</Text>}
      </View>
      {right}
    </>
  );
  const block = skinMode.id === 'material' ? { backgroundColor: theme.colors.surface, borderRadius: 6, paddingHorizontal: 14 } : null;
  const sep = first || block
    ? null
    : pop
    ? { borderTopWidth: 1.5, borderStyle: 'dashed' as const, borderTopColor: `${theme.colors.border}44` }
    : { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border };
  return onPress ? (
    <Tap kind="row" radius={12} onPress={onPress} style={[styles.row, sep, block]}>
      {body}
    </Tap>
  ) : (
    <View style={[styles.row, sep, block]}>{body}</View>
  );
}

export function Chevron({ value }: { value?: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '50%' }}>
      {!!value && (
        <Text numberOfLines={1} style={{ color: theme.colors.textSecondary, fontSize: 13.5, flexShrink: 1 }}>
          {value}
        </Text>
      )}
      <Ionicons name="chevron-forward" size={18} color={theme.colors.textSecondary} />
    </View>
  );
}

// Segmented choice (2–4 short options). The chosen fill slides to the tapped option (200 ms, strong ease-out;
// 07/12, it used to jump). Options have their own widths, so each one's place is measured.
export function Seg<T extends string>({ options, value, onSelect, labels }: { options: readonly T[]; value: T; onSelect: (v: T) => void; labels?: Partial<Record<T, string>> }) {
  const { theme } = useTheme();
  const pop = theme.style === 'pop';
  const reduced = useReducedMotion();
  const { accent, onAccent, text, border } = theme.colors;
  const line = pop ? Math.min(popMode.line, 2.5) : StyleSheet.hairlineWidth;
  const [spots, setSpots] = React.useState<Record<string, { x: number; w: number }>>({});
  const x = useSharedValue(-1);
  const w = useSharedValue(0);
  const spot = spots[value];
  React.useEffect(() => {
    if (!spot) return;
    if (x.get() < 0 || reduced) {
      x.set(spot.x); // first layout: no slide
      w.set(spot.w);
    } else {
      x.set(withTiming(spot.x, { duration: 200, easing: SEG_EASE }));
      w.set(withTiming(spot.w, { duration: 200, easing: SEG_EASE }));
    }
  }, [spot?.x, spot?.w]); // eslint-disable-line react-hooks/exhaustive-deps
  const fill = useAnimatedStyle(() => ({ opacity: x.get() < 0 ? 0 : 1, transform: [{ translateX: Math.max(0, x.get()) }], width: w.get() }));
  return (
    <View style={[styles.seg, { borderWidth: line, borderColor: pop ? border : theme.colors.border, borderRadius: pop ? 11 : 16 }]}>
      {/* the sliding fill (absolute, no children: animating its width is cheap) */}
      <Animated.View pointerEvents="none" style={[styles.segFill, { backgroundColor: accent }, fill]} />
      {options.map((o, i) => {
        const on = o === value;
        return (
          <Tap
            kind="button"
            radius={14}
            haptic="select"
            key={o}
            onPress={() => onSelect(o)}
            hitSlop={{ top: 8, bottom: 8 }}
            onLayout={(e: { nativeEvent: { layout: { x: number; width: number } } }) => {
              const { x: lx, width } = e.nativeEvent.layout;
              setSpots((p) => (p[o]?.x === lx && p[o]?.w === width ? p : { ...p, [o]: { x: lx, w: width } }));
            }}
            style={[styles.segItem, i > 0 && { borderLeftWidth: line, borderLeftColor: pop ? border : theme.colors.border }]}
          >
            <Text style={{ color: on ? onAccent : text, fontWeight: '800', fontSize: 13 }}>{labels?.[o] ?? o}</Text>
          </Tap>
        );
      })}
    </View>
  );
}

export function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const { theme } = useTheme();
  const pop = theme.style === 'pop';
  return (
    <Switch
      value={value}
      onValueChange={onChange}
      trackColor={{ true: pop ? POP_ACCENTS.mint : theme.colors.accent, false: theme.colors.switchOff }}
      thumbColor={pop ? '#111111' : undefined}
      ios_backgroundColor={theme.colors.switchOff}
    />
  );
}

const styles = StyleSheet.create({
  tag: { position: 'absolute', top: -13, left: 12, zIndex: 2, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 2 },
  tagText: { color: '#111111', fontWeight: '900', fontSize: 13 },
  glassLabel: { fontSize: 13, fontWeight: '600', marginBottom: 8, marginLeft: 4 },
  card: { borderRadius: 20, borderCurve: 'continuous', paddingHorizontal: 14, paddingVertical: 2 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 12, paddingVertical: 12, minHeight: 52 },
  seg: { flexDirection: 'row', overflow: 'hidden' },
  segItem: { paddingHorizontal: 12, paddingVertical: 6 },
  segFill: { position: 'absolute', top: 0, bottom: 0, left: 0 },
});

// Back button + big title for pages opened from Settings (Theme Studio, Dock)
export function PageHeader({ title }: { title: string }) {
  const { theme } = useTheme();
  const { useNav } = require('../nav/Nav') as typeof import('../nav/Nav');
  const { useAnimatedBack } = require('../nav/SwipeBack') as typeof import('../nav/SwipeBack');
  const { useDisplayFont } = require('../theme/fonts') as typeof import('../theme/fonts');
  const { pop: popPage } = useNav();
  const goBack = useAnimatedBack() ?? popPage;
  const df = useDisplayFont();
  const pop = theme.style === 'pop';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Tap
        kind="button"
        radius={14}
        onPress={goBack}
        hitSlop={10}
        style={[
          { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: pop ? 12 : 21, borderCurve: 'continuous' },
          pop ? glassShadow(0.75) : { overflow: 'hidden' },
        ]}
      >
        {pop ? <GlassFill radius={12} /> : <FrostFill radius={21} />}
        <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
      </Tap>
      <Text numberOfLines={1} style={[{ flex: 1, color: theme.colors.text, fontSize: 28, fontWeight: '800' }, df]}>{title}</Text>
    </View>
  );
}
