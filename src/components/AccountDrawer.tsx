// 10/12 (Tyson): the panel is fixed now — nothing scrolls up or down, a swipe to the right still closes it — and its
// rows are spread evenly over the height. The Share tile is gone (sharing lives in the QR popup), Streak took its
// place, and the wide tile is My Collection.
// 09/12 redesign (Tyson picked the tile mock, "clean"): no banner and no streak chip; the avatar (with its frame) and
// the name sit in the middle of the panel; every entry is a glass tile in a two-column grid with a thin line icon and
// a small second line, the streak tile is a wide warm one; Settings and Support are two pills at the bottom. The iOS
// Settings look (coloured icon squares in grouped lists) is gone, and the panel is wider so no label is cut short.
// Account drawer (08/12, Tyson's sketch + approved mockup): tapping the avatar in the top-right capsule slides a
// frosted glass panel in from the right edge, a little over half the screen wide, full height, rounded on its left
// corners. Behind it the page blurs and dims. Inside: my avatar, name, #tag and followers (tap = my profile), then
// Notifications (unread count), History, My QR, Share profile, Import playlists, a line, Settings and Support Seas.
// Close: tap the blurred page or swipe the panel to the right (no ✕ since 08/12; a small handle on the left edge hints it) (it follows the finger and keeps its speed).
// Motion: the panel slides in on a no-bounce spring (~300 ms); the rows fade in one after another; Reduce Motion
// turns it into a plain fade.
import React, { useEffect, useState } from 'react';
import { ONLINE } from '../backend/online';
import { SUPPORT_ON } from '../data/support';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from './T';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from './kit/Blur';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { FadeIn, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { SPRING_SETTLE } from '../theme/motion';
import { useT } from '../i18n';
import { useNav } from '../nav/Nav';
import { useProfile } from '../data/profile';
import { useUnreadCount } from '../data/notifications';
import { requestTab } from '../nav/homeEvents';
import { openMyQr } from './QrSheet';
import { Tap } from './Tap';
import { RingAvatar } from './StreakAvatar';
import { CountryPicker } from './CountryPicker';
import { useCountry } from '../data/country';
import { useStreak } from '../data/streak';
import { useFrame } from '../data/frames';
import { CAPACITY, useCollection } from '../data/collection';
import { DockGlyph } from './DockIcons';

// open from anywhere (the avatar in TopCluster)
const subs = new Set<() => void>();
export function openAccountDrawer() {
  subs.forEach((f) => f());
}

const SPRING = SPRING_SETTLE; // shared: comes to rest with no overshoot (theme/motion.ts)

export function AccountDrawer() {
  const { theme } = useTheme();
  const country = useCountry();
  const [countryOpen, setCountryOpen] = useState(false);
  const t = useT();
  const { push } = useNav();
  const profile = useProfile();
  const unread = useUnreadCount();
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const inCollection = useCollection().filter(Boolean).length;
  // sideways (10/12): a wider panel split in two columns; upright: room for two tiles side by side
  const land = width > height;
  // 12/12: sideways the panel takes 74% (was 64%): on a short, narrow sideways screen (812 x 375 with the phone's
  // larger-text display) the left column was too narrow for its controls and they ran over the tiles
  const W = land ? Math.min(660, Math.round(width * 0.74)) : Math.min(320, Math.round(width * 0.82));
  const streak = useStreak();
  const frame = useFrame();
  const dark = theme.colors.glassTint === 'dark';
  const text = dark ? '#F2F3F5' : '#15171B';
  const soft = dark ? 'rgba(255,255,255,0.65)' : 'rgba(0,0,0,0.55)';
  const [open, setOpen] = useState(false);
  const x = useSharedValue(W); // panel offset: W = hidden off the right edge, 0 = open
  const shade = useSharedValue(0);

  useEffect(() => {
    const f = () => setOpen(true);
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  useEffect(() => {
    if (!open) return;
    x.set(W);
    if (reduced) {
      x.set(0);
      shade.set(withTiming(1, { duration: 180 }));
    } else {
      x.set(withSpring(0, SPRING));
      shade.set(withTiming(1, { duration: 260 }));
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = () => setOpen(false);
  const close = (velocity = 0) => {
    shade.set(withTiming(0, { duration: 200 }));
    if (reduced) {
      x.set(withTiming(W, { duration: 160 }, () => scheduleOnRN(finish)));
      return;
    }
    x.set(withSpring(W, { ...SPRING, velocity, overshootClamping: true }, (done) => done && scheduleOnRN(finish)));
  };
  // run an action after the panel has started closing (pages open under it)
  const go = (fn: () => void) => () => {
    close();
    setTimeout(fn, 180);
  };

  const onUpdate = (e: { translationX: number }) => {
    'worklet';
    x.set(e.translationX < 0 ? e.translationX * 0.12 : e.translationX); // a little resistance when pulled left
    shade.set(1 - Math.max(0, e.translationX) / W);
  };
  const onDeactivate = (e: { translationX: number; velocityX: number }) => {
    'worklet';
    if (e.translationX > W * 0.3 || e.velocityX > 700) scheduleOnRN(close, Math.max(0, e.velocityX));
    else {
      x.set(withSpring(0, { ...SPRING, velocity: e.velocityX }));
      shade.set(withTiming(1, { duration: 160 }));
    }
  };
  const drag = usePanGesture({ activeOffsetX: 10, failOffsetY: [-16, 16], onUpdate, onDeactivate });

  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const shadeStyle = useAnimatedStyle(() => ({ opacity: shade.get() }));

  // 09/12, bento layout (the first version wrapped into one column on the phone: two half-width tiles plus the gap
  // came out a hair wider than the row, so every tile dropped to its own line). Rows are now built explicitly with
  // flex, no width maths: a tall Notifications tile beside History over My QR, the wide streak tile, then three small
  // squares.
  type Tile = { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; sub?: string; run: () => void; alert?: boolean; warm?: boolean; collection?: boolean };
  const T: Record<'noti' | 'history' | 'qr' | 'collection' | 'streak' | 'import' | 'settings', Tile> = {
    noti: { icon: 'notifications-outline', label: t('noti.title'), sub: unread ? t('noti.newCount', { n: unread > 99 ? '99+' : String(unread) }) : t('drawer.sub.noti'), run: () => push({ type: 'notifications' }), alert: unread > 0 },
    history: { icon: 'time-outline', label: t('lib.history'), sub: t('drawer.sub.history'), run: () => push({ type: 'stats' }) },
    qr: { icon: 'qr-code-outline', label: t('profile.myQr'), sub: t('drawer.sub.qr'), run: () => setTimeout(openMyQr, 100) },
    collection: { icon: 'albums-outline', label: t('drawer.collection'), sub: t('drawer.sub.collection', { n: String(inCollection), max: String(CAPACITY) }), run: () => push({ type: 'myCollection' }), collection: true },
    streak: { icon: 'flame-outline', label: t('drawer.streak'), sub: t('drawer.sub.streak', { n: String(streak.current) }), run: () => push({ type: 'borders' }), warm: true },
    import: { icon: 'download-outline', label: t('drawer.import'), sub: t('drawer.sub.import'), run: () => push({ type: 'import' }) },
    settings: { icon: 'settings-outline', label: t('tab.settings'), sub: t('drawer.sub.settings'), run: () => push({ type: 'settings' }) },
  };
  // 11/12: on a light panel the tiles were white on white (60% white fill, a 6% hairline) and could not be told apart;
  // they are now a soft grey with a clearer edge, in every style
  const tileBg = dark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.055)';
  const tileLine = dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.11)';
  const GAP = 10;
  // room for the tiles: the height minus the avatar block and the bottom controls
  const small = height < 760;
  const rowH = land
    ? Math.max(56, Math.min(88, Math.floor((height - insets.top - insets.bottom - 30 - GAP * 3) / 4)))
    : Math.max(64, Math.min(96, Math.floor((height - insets.top - insets.bottom - (small ? 150 : 180) - 190 - GAP * 3) / 4)));
  // sideways with short rows: a tile lies flat (icon beside its two lines) so nothing is cut at the bottom
  const flatTile = land && rowH < 84;
  let order = 0;
  // one tile; `h` = its height, `big` = the tall one (larger icon and title), `small` = icon over a short label
  const tile = (r: Tile, h: number, kind: 'big' | 'std' | 'small' = 'std') => (
    <Animated.View key={r.label} entering={reduced ? undefined : FadeIn.duration(220).delay(90 + order++ * 35)} style={{ flex: 1 }}>
      <Tap
        kind="card"
        radius={22}
        onPress={go(r.run)}
        accessibilityLabel={r.sub ? `${r.label}, ${r.sub}` : r.label}
        style={[styles.tile, { height: h, backgroundColor: r.warm ? 'rgba(242,154,46,0.2)' : tileBg, borderColor: r.warm ? 'rgba(242,154,46,0.4)' : r.collection ? 'rgba(200,180,255,0.34)' : tileLine, overflow: 'hidden' }, kind === 'small' && { padding: 12 }, flatTile && { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 10, paddingVertical: 8, paddingHorizontal: 12 }]}
      >
        {r.collection && <LinearGradient colors={['rgba(96,76,210,0.55)', 'rgba(204,74,146,0.42)', 'rgba(240,150,70,0.4)']} locations={[0, 0.6, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />}
        <View style={{ alignSelf: 'flex-start' }}>
          {r.collection ? <DockGlyph id="library" size={24} color={text} /> : <Ionicons name={r.icon} size={kind === 'big' ? 28 : 22} color={text} />}
          {r.alert && <View style={[styles.dot, { borderColor: dark ? '#2A2B33' : '#FFFFFF' }]} />}
        </View>
        <View style={flatTile ? { flex: 1, minWidth: 0 } : null}>
          <Text numberOfLines={kind === 'std' ? 1 : 2} adjustsFontSizeToFit={kind === 'std'} minimumFontScale={0.85} style={{ color: text, fontSize: kind === 'big' ? 17 : kind === 'small' ? 12 : 14, fontWeight: '700', lineHeight: kind === 'big' ? 21 : kind === 'small' ? 15 : 17 }}>{r.label}</Text>
          {r.sub ? <Text numberOfLines={1} style={{ color: r.alert ? '#FF6B63' : soft, fontSize: kind === 'big' ? 12 : 11, fontWeight: '600', marginTop: 2 }}>{r.sub}</Text> : null}
        </View>
      </Tap>
    </Animated.View>
  );

  if (!open) return null;
  const meEl = (
              <Tap kind="card" radius={22} onPress={go(() => requestTab('library'))} accessibilityLabel={profile.name} style={styles.me}>
                <RingAvatar size={small ? 68 : 84} ring={streak.border} frame={frame} animated uri={profile.avatar} color={profile.avatarColor} initial={profile.name.slice(0, 1).toUpperCase()} />
                <Text numberOfLines={1} style={{ color: text, fontSize: 21, fontWeight: '800', marginTop: small ? 14 : 22, maxWidth: W - 48 }}>
                  {profile.name}
                  {profile.tag ? <Text style={{ color: soft, fontSize: 15, fontWeight: '600' }}>{`  #${profile.tag}`}</Text> : null}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 4 }}>
                  <Text numberOfLines={1} style={{ color: theme.colors.accentText, fontSize: 13, fontWeight: '600' }}>{t('drawer.viewProfile')}</Text>
                  <Ionicons name="chevron-forward" size={13} color={theme.colors.accentText} />
                </View>
              </Tap>
  );
  const tilesEl = (
    <>
              {/* 10/12, Tyson's order: Notifications | My QR, Import | Streak, the wide My Collection tile, History | Settings */}
              <View style={{ gap: GAP }}>
                {ONLINE && (
                  <View style={{ flexDirection: 'row', gap: GAP }}>
                    {tile(T.noti, rowH)}
                    {tile(T.qr, rowH)}
                  </View>
                )}
                <View style={{ flexDirection: 'row', gap: GAP }}>
                  {tile(T.import, rowH)}
                  {tile(T.streak, rowH)}
                </View>
                <View style={{ height: rowH }}>{tile(T.collection, rowH)}</View>
                <View style={{ flexDirection: 'row', gap: GAP }}>
                  {tile(T.history, rowH)}
                  {tile(T.settings, rowH)}
                </View>
              </View>
    </>
  );
  const chipsEl = (
            <View style={land ? { gap: 8, paddingHorizontal: 16, paddingTop: 8 } : { flexDirection: 'row', gap: GAP, paddingHorizontal: 16, paddingTop: 8 }}>
              <Tap kind="button" radius={20} onPress={() => setCountryOpen(true)} accessibilityLabel={`${t('country.title')}: ${country || t('country.auto')}`} style={[styles.chip, land && styles.chipLand, { backgroundColor: tileBg, borderColor: tileLine }]}>
                <Ionicons name="earth-outline" size={16} color={soft} />
                <Text numberOfLines={1} style={{ color: soft, fontSize: 13, fontWeight: '600', flexShrink: 1 }}>{t('country.short')}</Text>
                <Text style={{ color: text, fontSize: 13, fontWeight: '700', marginLeft: 'auto' }}>{country || '—'}</Text>
              </Tap>
            </View>
  );
  const pillsEl = (
            <View style={{ flexDirection: 'row', gap: GAP, paddingHorizontal: 16, paddingTop: GAP, paddingBottom: land ? 0 : insets.bottom + 14 }}>
              <Tap kind="button" radius={26} onPress={go(() => push({ type: 'homeEdit' }))} accessibilityLabel={t('home.edit.title')} style={[styles.pill, land && styles.pillLand, { backgroundColor: tileBg, borderColor: tileLine }]}>
                <Ionicons name="options-outline" size={18} color={text} />
                <Text numberOfLines={1} style={{ color: text, fontSize: land ? 13.5 : 15, fontWeight: '700', flexShrink: 1 }}>{t('home.edit.title')}</Text>
              </Tap>
              {SUPPORT_ON && <Tap kind="button" radius={26} onPress={go(() => push({ type: 'support' }))} accessibilityLabel={t('settings.support')} style={[styles.pill, land && styles.pillLand, { backgroundColor: dark ? 'rgba(240,106,168,0.22)' : 'rgba(240,106,168,0.2)', borderColor: 'rgba(240,106,168,0.4)' }]}>
                <Ionicons name="heart" size={18} color="#FF8FB4" />
                <Text numberOfLines={1} style={{ color: text, fontSize: land ? 13.5 : 15, fontWeight: '700', flexShrink: 1 }}>{t('drawer.support')}</Text>
              </Tap>}
            </View>
  );

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={() => close()} supportedOrientations={['portrait', 'landscape-left', 'landscape-right']}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        {/* the page behind: blurred and dimmed; tap to close (the blur's strength never animates, only its opacity) */}
        <Animated.View style={[StyleSheet.absoluteFill, shadeStyle]}>
          <BlurView intensity={18} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? 'rgba(0,0,0,0.28)' : 'rgba(0,0,0,0.12)' }]} />
          <Pressable style={StyleSheet.absoluteFill} onPress={() => close()} accessibilityLabel={t('common.cancel')} />
        </Animated.View>

        <GestureDetector gesture={drag}>
          <Animated.View style={[styles.panel, { width: W, borderColor: dark ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.1)' }, panelStyle]}>
            <BlurView flat="panel" intensity={70} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
            <View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? 'rgba(40,44,54,0.35)' : 'rgba(255,255,255,0.35)' }]} />
            {/* a small handle on the left edge: the panel closes with a swipe to the right (no ✕, 08/12) */}
            <View style={[styles.handle, { backgroundColor: dark ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.2)' }]} />
            {land ? (
              // Sideways (10/12): the panel is wider and splits in two, so nothing has to squeeze into the short height:
              // left = me, country / language, Edit Home / Support; right = the tiles
              <View style={{ flex: 1, flexDirection: 'row', paddingTop: insets.top + 14, paddingBottom: insets.bottom + 12, paddingLeft: 20, paddingRight: 16 + insets.right, gap: 16 }}>
                <View style={{ flex: 0.44, justifyContent: 'space-between' }}>
                  {meEl}
                  <View style={{ marginHorizontal: -16 }}>
                    {chipsEl}
                    {pillsEl}
                  </View>
                </View>
                <View style={{ flex: 0.56, justifyContent: 'center' }}>{tilesEl}</View>
              </View>
            ) : (
              <>
            {/* 10/12: fixed, no scrolling. The avatar block, the four rows of tiles and the bottom controls share the
                height; the tiles take what is left, between 64 and 96 points each. */}
            <View style={{ flex: 1, paddingTop: insets.top + (small ? 16 : 28), paddingHorizontal: 16, justifyContent: 'space-between' }}>
              {meEl}
              {tilesEl}
              <View />
            </View>
            {/* 09/12 (Tyson): country on the left, app language on the right, in the gap above the two pills. Both show
                their short code; Alex suggests music for the country (data/alexBrain.ts). */}
            {chipsEl}
            {pillsEl}
              </>
            )}
          </Animated.View>
        </GestureDetector>
        <CountryPicker visible={countryOpen} onClose={() => setCountryOpen(false)} />
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  panel: { position: 'absolute', top: 0, bottom: 0, right: 0, borderTopLeftRadius: 34, borderBottomLeftRadius: 34, borderCurve: 'continuous', borderLeftWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  handle: { position: 'absolute', left: 7, top: '50%', marginTop: -22, width: 4, height: 44, borderRadius: 2 },
  me: { alignItems: 'center', paddingTop: 8, paddingBottom: 6 },
  tile: { borderRadius: 22, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, padding: 14, justifyContent: 'space-between' },
  dot: { position: 'absolute', left: 15, top: -1, width: 10, height: 10, borderRadius: 5, backgroundColor: '#FF5A52', borderWidth: 2 },
  chip: { flex: 1, height: 40, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12 },
  // sideways: the two chips are stacked, one per line, and the pills are lower
  chipLand: { flex: 0, flexGrow: 0, flexShrink: 0, flexBasis: 'auto', height: 36 },
  pillLand: { height: 44, paddingHorizontal: 8, gap: 6 },
  pill: { flex: 1, height: 52, borderRadius: 26, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});
