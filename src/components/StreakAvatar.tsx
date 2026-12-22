// The avatar at the top right of each tab (08/12 header, design D): the user's picture inside the profile border they
// wear (streak rewards), a small 🔥 badge with the streak count, a red dot for unread notifications. Tap opens the
// account drawer.
import React from 'react';
import { skinMode } from '../theme/skin';
import { DOT_RED } from './kit/DotMark';
import { Image, StyleSheet, View } from 'react-native';
import { Text } from './T';
import { LinearGradient } from 'expo-linear-gradient';
import { useT } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import { useProfile } from '../data/profile';
import { useStreak, type BorderId } from '../data/streak';
import { startNotificationWatch, useUnreadCount } from '../data/notifications';
import { openAccountDrawer } from './AccountDrawer';
import { Tap } from './Tap';
import { AvatarFrame } from './AvatarFrame';
import { useFrame, type FrameId } from '../data/frames';
import { Count } from './Count';

// Colours of each border, drawn as a gradient ring around the avatar
export const BORDER_COLORS: Record<BorderId, string[]> = {
  ice: ['#E0F7FF', '#7FD3FF', '#3A8DFF'],
  neon: ['#F0B8FF', '#B44CFF', '#6A2BFF'],
  rainbow: ['#FF5F6D', '#FFC371', '#5BE37D', '#3FA9FF', '#B44CFF'],
  gold: ['#FFF3B0', '#FFC83D', '#C9871A'],
  diamond: ['#FFFFFF', '#B9F2FF', '#E7C6FF', '#FFFFFF'],
};

// An avatar with a ring. ring = null shows a thin plain ring in the text colour
export function RingAvatar({ size, ring, uri, color, initial, frame, animated }: { size: number; ring: BorderId | null; uri?: string; color: string; initial: string; frame?: FrameId | null; animated?: boolean /* run the frame's effects */ }) {
  const { theme } = useTheme();
  // with an avatar frame (data/frames.ts) the picture fills the circle and the frame's own ring replaces the border
  if (frame) {
    return (
      <View style={{ width: size, height: size }}>
        <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
          {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} /> : <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: size * 0.4 }}>{initial}</Text>}
        </View>
        <AvatarFrame id={frame} size={size} animated={animated} />
      </View>
    );
  }
  const w = Math.max(2.5, size * 0.07);
  const inner = size - w * 2 - 2;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {ring ? (
        <LinearGradient colors={BORDER_COLORS[ring] as [string, string, ...string[]]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: size / 2 }]} />
      ) : (
        <View style={[StyleSheet.absoluteFill, { borderRadius: size / 2, borderWidth: 1.5, borderColor: theme.colors.text, opacity: 0.35 }]} />
      )}
      {ring && <View style={{ position: 'absolute', width: size - w * 2, height: size - w * 2, borderRadius: size / 2, backgroundColor: theme.colors.bg }} />}
      <View style={{ width: inner, height: inner, borderRadius: inner / 2, backgroundColor: color, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
        {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} /> : <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: inner * 0.42 }}>{initial}</Text>}
      </View>
    </View>
  );
}

// badge: false on Home (09/12), where the streak is shown in Alex's bubble instead
export function StreakAvatar({ size = 44, badge = true }: { size?: number; badge?: boolean }) {
  const t = useT();
  const { theme } = useTheme();
  const profile = useProfile();
  const s = useStreak();
  const frame = useFrame();
  const unread = useUnreadCount();
  React.useEffect(() => startNotificationWatch(), []);
  return (
    <Tap kind="button" radius={size / 2} onPress={openAccountDrawer} hitSlop={6} accessibilityLabel={t('lib.account')} style={{ width: size, height: size }}>
      <RingAvatar size={size} ring={s.border} frame={frame} animated uri={profile.avatar} color={profile.avatarColor} initial={profile.name.slice(0, 1).toUpperCase()} />
      {badge && s.current > 0 && (
        <View style={[styles.badge, { backgroundColor: theme.colors.bg, borderColor: s.listenedToday ? '#FF9500' : theme.colors.textSecondary }]}>
          <Count value={s.current} prefix="🔥" style={[styles.badgeText, { color: theme.colors.text, opacity: s.listenedToday ? 1 : 0.7 }]} />
        </View>
      )}
      {unread > 0 && <View style={[styles.dot, { borderColor: theme.colors.bg }, skinMode.id === 'dot' && { backgroundColor: DOT_RED() }]} />}
    </Tap>
  );
}

const styles = StyleSheet.create({
  badge: { position: 'absolute', bottom: -6, alignSelf: 'center', paddingHorizontal: 4, height: 18, borderRadius: 9, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 10.5, fontWeight: '800' },
  dot: { position: 'absolute', top: -1, right: -1, width: 12, height: 12, borderRadius: 6, borderWidth: 2, backgroundColor: '#E5484D' },
});
