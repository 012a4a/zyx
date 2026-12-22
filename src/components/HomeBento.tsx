// Home header as a bento grid (04/12): greeting card, Donate / stats / edit row, and the three tab tiles
// (For You / Community / Music rooms). Everything is Pop (PopCard / PopButton), cells sized with flex only.
import React, { useEffect } from 'react';
import { LayoutChangeEvent, StyleSheet, View } from 'react-native';
import { Text } from './T';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { popMode, POP_ACCENTS } from '../theme/pop';
import { useT } from '../i18n';
import { useSession } from '../data/auth';
import { popShadowOffset, squareRadius } from './Glass';
import { EASE, PopButton, PopCard } from './PopKit';
import { FeedIcon, ForYouIcon, RoomIcon } from './ZyxIcons';

export type HomeTabId = 'forYou' | 'community' | 'rooms';

// Row 3 of the bento, lined up under row 2: Music rooms is wide like Donate (its label is long), For You and Community
// are icon-only squares like stats / edit (Tyson 04/12)
const TABS: { id: HomeTabId; flex: number; showLabel: boolean; key: 'home.tab.forYou' | 'home.tab.community' | 'home.tab.rooms' }[] = [
  { id: 'rooms', flex: 2, showLabel: true, key: 'home.tab.rooms' },
  { id: 'forYou', flex: 1, showLabel: false, key: 'home.tab.forYou' },
  { id: 'community', flex: 1, showLabel: false, key: 'home.tab.community' },
];
export const HOME_TAB_ORDER: HomeTabId[] = TABS.map((x) => x.id);

function TabIcon({ id, size, color }: { id: HomeTabId; size: number; color: string }) {
  if (id === 'community') return <FeedIcon size={size} color={color} />;
  if (id === 'rooms') return <RoomIcon size={size} color={color} />;
  return <ForYouIcon size={size} color={color} />;
}

// One tab tile. The selected one is yellow and lifted: it moves up-left by 2 px and (Pop) gets a longer hard shadow.
function TabTile({ id, label, showLabel, flex, on, height, compact, onPress }: { id: HomeTabId; label: string; showLabel: boolean; flex: number; on: boolean; height: number; compact: boolean; onPress: (v: HomeTabId) => void }) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const lift = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    lift.value = withTiming(on ? 1 : 0, { duration: reduced ? 0 : 180, easing: EASE });
  }, [on, reduced, lift]);
  const liftStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -2 * lift.value }, { translateY: -2 * lift.value }] }));
  const R = squareRadius(height);
  const o = popShadowOffset(R);
  const ink = on && popMode.on ? '#111111' : theme.colors.text;
  return (
    <Animated.View style={[{ flex, minWidth: 0 }, liftStyle]}>
      <PopButton
        height={height}
        fill={on ? POP_ACCENTS.yellow : undefined}
        accessibilityLabel={label}
        onPress={() => {
          if (!on) Haptics.selectionAsync().catch(() => {});
          onPress(id);
        }}
        style={[
          { width: '100%', gap: 8, paddingHorizontal: 8 },
          on && popMode.on && popMode.offset ? { boxShadow: `${o + 3}px ${o + 3}px 0px ${popMode.shadow}` } : null,
        ]}
      >
        <TabIcon id={id} size={compact ? 19 : 24} color={ink} />
        {showLabel && (
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ color: ink, fontSize: compact ? 13.5 : 16, fontWeight: '800', flexShrink: 1 }}>
            {label}
          </Text>
        )}
      </PopButton>
    </Animated.View>
  );
}

// The three tab tiles alone. compact = the small sticky version (height 40).
export function HomeTabTiles({ value, onChange, compact, height = 56, gap = 12 }: { value: HomeTabId; onChange: (v: HomeTabId) => void; compact?: boolean; height?: number; gap?: number }) {
  const t = useT();
  const h = compact ? 40 : height;
  return (
    <View style={[{ flexDirection: 'row', gap: compact ? 8 : gap }, compact && { maxWidth: 330, width: '100%', alignSelf: 'center' }]}>
      {TABS.map((x) => (
        <TabTile key={x.id} id={x.id} label={t(x.key)} showLabel={x.showLabel} flex={x.flex} on={value === x.id} height={h} compact={!!compact} onPress={onChange} />
      ))}
    </View>
  );
}

// memo (08/12 log): a Home tab switch drew it again each time (~25–38 ms) though none of its props changed
export const HomeBento = React.memo(function HomeBento({
  greeting,
  landscape,
  showTabs,
  tab,
  onTab,
  onDonate,
  onLayout,
  fontStyle,
  noGreeting,
}: {
  noGreeting?: boolean; // 07/12: the greeting is gone; only Donate stays, on the left of the top row
  greeting: string;
  landscape: boolean;
  showTabs?: boolean; // the old tab tiles (unused since the HomeSwitcher, 06/12)
  tab?: HomeTabId;
  onTab?: (v: HomeTabId) => void;
  onDonate?: () => void;
  onLayout?: (e: LayoutChangeEvent) => void;
  fontStyle?: any;
}) {
  const { theme } = useTheme();
  const t = useT();
  const session = useSession();
  const gap = landscape ? 10 : 12;
  const rowH = landscape ? 48 : 56;
  const date = new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'short' });
  const name = session && session.mode === 'account' ? session.username : '';
  const second = name ? `${name} · ${date}` : date;
  const lift = !popMode.on && theme.colors.glassTint === 'dark'; // dark glass themes only: a light theme would get a muddy halo
  const iconColor = (fill?: boolean) => (popMode.on && fill ? '#111111' : theme.colors.text);
  if (noGreeting) {
    return (
      // 07/12 (later): Donate left Home (Support Seas is in Settings); the row is only the slot of the floating bar
      <View onLayout={onLayout} style={{ height: 52 }} />
    );
  }
  return (
    <View onLayout={onLayout} style={{ gap }}>
      {/* Greeting on the background, no card; Donate is a small money pill on the same row (Tyson 06/12). Stats and
          Edit Home moved to Settings; Live / Song / Feed is the floating HomeSwitcher (HomeScreen). Glass themes: a soft
          text shadow keeps the greeting readable over photos, video and starry skies; Pop stays flat */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: landscape ? 2 : 6, paddingBottom: 2 }}>
        <View style={{ flex: 1, minWidth: 0, paddingHorizontal: 4 }}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.greeting, { color: theme.colors.text, fontSize: landscape ? 26 : 32 }, lift && styles.lift, fontStyle]}>
            {greeting}
          </Text>
          <Text numberOfLines={1} style={[{ color: theme.colors.textSecondary, fontSize: 14, fontWeight: '700', marginTop: 2 }, lift && styles.lift]}>
            {second}
          </Text>
        </View>
        {onDonate && <PopButton height={44} fill={POP_ACCENTS.coral} accessibilityLabel={t('donate.button')} onPress={onDonate} style={{ width: 68 }} icon={<Ionicons name="cash-outline" size={22} color={iconColor(true)} />} />}
      </View>
      {showTabs && tab && onTab && <HomeTabTiles value={tab} onChange={onTab} height={rowH} gap={gap} />}
    </View>
  );
});

const styles = StyleSheet.create({
  lift: { textShadowColor: 'rgba(0,0,0,0.35)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 },
  greeting: { fontWeight: '800' },
});
