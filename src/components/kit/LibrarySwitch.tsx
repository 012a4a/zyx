// Library controls (07/12, from Tyson's references):
//  - SegmentSwitch: one rounded track with two options, the chosen one sits on a lighter pill that slides across
//    (replaces the four Profile / Playlists / Albums / Artists buttons)
//  - LibraryCornerPill: top right of Library in Playlists — a filter button (three lines) and the user's avatar in one
//    glass capsule. Three lines open the filter menu, the avatar opens the account menu
import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Text } from '../T';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { Tap } from '../Tap';
import { GlassFill, glassShadow } from '../Glass';
import { FrostFill } from './FrostFill';
import { skinMode } from '../../theme/skin';
import { useTheme } from '../../theme/ThemeProvider';
import { POP_ACCENTS, popMode } from '../../theme/pop';
import { isLightBg } from '../../theme/accents';

import { EASE_OUT } from '../../theme/motion';
// direction A (07/12): 40 pt, sentence case; the chosen side is white on light themes, a lighter grey on dark ones
const TRACK_H = 40;
const INSET = 3;

// "#RRGGBB" + alpha
const alpha = (hex: string, a: number) => hex.slice(0, 7) + Math.round(a * 255).toString(16).padStart(2, '0');

// icons (11/12): draw an icon in each segment instead of its label (the label stays as the accessibility name)
export function SegmentSwitch({ options, index, onChange, icons }: { options: string[]; index: number; onChange: (i: number) => void; icons?: ((color: string) => React.ReactNode)[] }) {
  const { theme } = useTheme();
  const pop = popMode.on;
  const { text, textSecondary } = theme.colors;
  const light = isLightBg(theme.colors.bg);
  const [w, setW] = useState(0);
  // 09/12 fix (the chosen pill ran right up to the track's right end): the track also has a border, and the pill is
  // placed inside it — so the room for the pills is the width minus the inset AND the border on both sides. Without the
  // border the pill sat 4 pt from the left end but only 2 pt from the right one.
  const edge = INSET + (pop ? popMode.line : 1);
  const segW = w > 0 ? (w - edge * 2) / options.length : 0;
  const x = useSharedValue(0);
  useEffect(() => {
    if (segW > 0) x.set(withTiming(index * segW, { duration: 200, easing: EASE_OUT }));
  }, [index, segW, x]);
  const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));

  return (
    <View
      onLayout={(e) => {
        const nw = e.nativeEvent.layout.width;
        if (nw !== w) {
          setW(nw);
          x.set(index * ((nw - edge * 2) / options.length)); // first layout: no slide
        }
      }}
      style={[
        styles.track,
        { borderColor: 'transparent' },
        pop && { borderWidth: popMode.line, borderColor: popMode.ink },
      ]}
    >
      {/* 11/12 (Tyson): a light frosted track (was glass) */}
      {/* Material: a button group — every option is its own block, small corners between them, large at the two ends */}
      {skinMode.id === 'material' && segW > 0
        ? options.map((o, i) => {
            const first = i === 0;
            const last = i === options.length - 1;
            const on = i === index;
            const end = TRACK_H / 2;
            return (
              <View
                key={o}
                pointerEvents="none"
                style={{
                  position: 'absolute', top: INSET, bottom: INSET, left: edge + i * segW + (first ? 0 : 1.5), width: segW - (first || last ? 1.5 : 3),
                  backgroundColor: on ? skinMode.look.knob : skinMode.look.dn, borderCurve: 'circular',
                  // the chosen block is fully round; the others keep small corners towards their neighbours
                  borderTopLeftRadius: first || on ? end : 7, borderBottomLeftRadius: first || on ? end : 7, borderTopRightRadius: last || on ? end : 7, borderBottomRightRadius: last || on ? end : 7,
                }}
              />
            );
          })
        : !pop && <FrostFill radius={TRACK_H / 2} sunk />}
      {segW > 0 && skinMode.id !== 'material' && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.thumb,
            { width: segW, backgroundColor: pop ? POP_ACCENTS.yellow : skinMode.id ? skinMode.look.knob : light ? '#FFFFFF' : alpha(text, 0.22), borderColor: pop ? popMode.ink : 'transparent' },
            // Dot: the chosen side is a raised knob lying in the recessed track
            skinMode.id ? { boxShadow: skinMode.look.knobShadow } : null,
            light && !pop && { boxShadow: '0px 1px 3px rgba(0,0,0,0.10)' },
            pop && { borderWidth: popMode.line },
            thumbStyle,
          ]}
        />
      )}
      {options.map((label, i) => {
        const on = i === index;
        return (
          <Tap
            key={label}
            kind="row"
            radius={TRACK_H / 2}
            haptic="select"
            onPress={() => on || onChange(i)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={label}
            style={styles.seg}
          >
            {icons?.[i] ? (
              icons[i](on ? (pop ? '#111111' : text) : textSecondary)
            ) : (
            <Text numberOfLines={1} style={[styles.segText, { color: on ? (pop ? '#111111' : text) : textSecondary, fontWeight: on ? '700' : '600' }]}>
              {label}
            </Text>
            )}
          </Tap>
        );
      })}
    </View>
  );
}

export function LibraryCornerPill({
  avatar, avatarColor, initial, filtered, dot, onFilter, onAvatar, filterLabel, avatarLabel,
}: {
  avatar?: string;
  avatarColor: string;
  initial: string;
  filtered: boolean; // a filter other than All is on: the lines take the accent colour
  dot?: boolean; // unread notifications: a red dot on the avatar (08/12)
  onFilter: () => void;
  onAvatar: () => void;
  filterLabel: string;
  avatarLabel: string;
}) {
  const { theme } = useTheme();
  const { text } = theme.colors;
  return (
    <View style={[styles.pill, glassShadow(0.6, theme.colors.glassTint !== 'dark')]}>
      {/* the same liquid glass as Home's Song / Live / Feed bar (07/12: it was the plain glass) */}
      <GlassFill radius={PILL_H / 2} solid={0.5} slab dock />
      <Tap kind="button" radius={20} haptic="select" onPress={onFilter} hitSlop={6} accessibilityLabel={filterLabel} style={styles.filterBtn}>
        <Ionicons name="filter" size={22} color={filtered ? theme.colors.accentText : text} />
      </Tap>
      <Tap kind="button" radius={AV / 2} onPress={onAvatar} hitSlop={6} accessibilityLabel={avatarLabel} style={styles.avWrap}>
        <View style={[styles.av, { backgroundColor: avatarColor }]}>
          {avatar ? (
            <Image source={{ uri: avatar }} style={StyleSheet.absoluteFill} />
          ) : (
            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 15 }}>{initial}</Text>
          )}
        </View>
        {dot && <View style={[styles.dot, { borderColor: theme.colors.bg }]} />}
      </Tap>
    </View>
  );
}

const PILL_H = 46;
const AV = 36;

const styles = StyleSheet.create({
  // circular, like the glass inside it (Glass.tsx EDGE): a continuous capsule clipped the glass's rim at both ends
  track: { height: TRACK_H, borderRadius: TRACK_H / 2, borderCurve: 'circular', borderWidth: 1, flexDirection: 'row', padding: INSET, overflow: 'hidden' },
  thumb: { position: 'absolute', top: INSET, left: INSET, bottom: INSET, borderRadius: (TRACK_H - INSET * 2) / 2, borderWidth: 1 },
  seg: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  segText: { fontSize: 14 },
  pill: { height: PILL_H, borderRadius: PILL_H / 2, flexDirection: 'row', alignItems: 'center', paddingLeft: 8, paddingRight: 4, gap: 4, overflow: 'visible' },
  filterBtn: { width: 40, height: 36, alignItems: 'center', justifyContent: 'center' },
  avWrap: { width: AV, height: AV },
  av: { width: AV, height: AV, borderRadius: AV / 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: -2, right: -2, width: 12, height: 12, borderRadius: 6, borderWidth: 2, backgroundColor: '#E5484D' },
});
