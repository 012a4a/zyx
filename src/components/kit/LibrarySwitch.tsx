
import { Image, StyleSheet, View } from 'react-native';
import { Text } from '../T';
import { Ionicons } from '@expo/vector-icons';
import { Tap } from '../Tap';
import { GlassFill, glassShadow } from '../Glass';
import { useTheme } from '../../theme/ThemeProvider';
// direction A (07/12): 40 pt, sentence case; the chosen side is white on light themes, a lighter grey on dark ones
const TRACK_H = 40;
const INSET = 3;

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
