import { skinMode } from '../theme/skin';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { GlassScroll } from '../components/glass/scrollContext';
import { FadeBottom } from '../components/FadeBottom';
import { ActivityIndicator, PixelRatio, ScrollView, Share, StyleSheet, View } from 'react-native';
import { Text } from '../components/T';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../theme/ThemeProvider';
import { usePlayerPick } from '../player/PlayerProvider';
import { useContentInsets } from '../components/FloatingDock';
import { SmartImage } from '../components/Cover';
import { useSongMenu } from '../components/useSongMenu';
import { ArtistPage as ArtistNavPage, useNav } from '../nav/Nav';
import { useAnimatedBack, useEntered } from '../nav/SwipeBack';
import { useT } from '../i18n';
import { musicSupported, toTrack, ytmusic } from '../music/lazy';
import type { ArtistPage, Card } from '../music/ytmusic';
import { getArtistListening, isSaved, PlayContext, setSaved, useDbVersion } from '../data/db';
import { useScreenSize } from '../components/ScreenSize';
import Animated, { interpolate, useAnimatedStyle } from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { FrostFill } from '../components/kit/FrostFill';
import RNMaskedView from '@react-native-masked-view/masked-view';
import { GlassFill } from '../components/Glass';
import { popMode } from '../theme/pop';
import { PickCard } from '../components/kit/PickCard';
import { RecentCard } from '../components/kit/RecentCard';
import { coverEdge, onImagePill, onImageText } from '../components/kit/pill';
import { StretchyBg, useStretchScroll } from '../components/Stretchy';
import { useActionSheet } from '../components/ActionSheet';
import { openComposer } from '../components/PostComposer';
import { squareRadius } from '../components/Glass';
import { Tap } from '../components/Tap';

const PAD = 16;
const HERO_H = 520;
const HERO_FLAT = 400; // Dot / Material: the photo's height before the sheet covers its foot
const PlainFill = ({ children }: { children: React.ReactNode; from?: number }) => <View style={StyleSheet.absoluteFill}>{children}</View>;
const CARD = 140;

// Trang nghệ sĩ đã tải: mở lại trong cùng phiên thì hiện ngay
const pageCache = new Map<string, ArtistPage>();
const MaskedView = RNMaskedView as unknown as React.ComponentType<any>;

// Trang nghệ sĩ: ảnh lớn + tên, nút Theo dõi (lưu vào Thư viện), phát / trộn bài,
// bài hát nổi bật, rồi các kệ Album, Đĩa đơn, Video, Nghệ sĩ tương tự lấy từ YouTube Music
export function ArtistScreen({ page }: { page: ArtistNavPage }) {
  const BACK_R = squareRadius(38); // computed while rendering so Theme Studio → Button shape applies
  const PLAY_R = squareRadius(56);
  const { theme, landscape } = useTheme();
  const t = useT();
  const pad = useContentInsets();
  const { width, height } = useScreenSize();
  const { push, pop } = useNav();
  const sheet = useActionSheet();
  const openMore = () =>
    sheet.openActions({ title: page.name, subtitle: t('kind.artist'), thumb: page.thumb, round: true }, [
      {
        label: t('sheet.share'),
        icon: 'share-outline',
        run: () => void Share.share({ message: `${page.name}\nhttps://music.youtube.com/channel/${page.id}` }).catch(() => {}),
      },
    ]);
  const goBack = useAnimatedBack() ?? pop;
  // Trượt vào xong mới dựng các kệ album / video (nhiều ảnh) để hiệu ứng mở trang không bị khựng
  const entered = useEntered();
  const { track, playTrack, shuffle, toggleShuffle } = usePlayerPick('track', 'playTrack', 'shuffle', 'toggleShuffle');
  const songMenu = useSongMenu();
  const dbv = useDbVersion();
  const { text, textSecondary, accent, accentText, onAccent, surface, border } = theme.colors;
  const { scrollY, onScroll } = useStretchScroll();

  const [data, setData] = useState<ArtistPage | null>(pageCache.get(page.id) ?? null);
  const [status, setStatus] = useState<'loading' | 'done' | 'error'>(data ? 'done' : 'loading');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!musicSupported) return setStatus('error');
    let dead = false;
    if (!pageCache.has(page.id)) setStatus('loading');
    ytmusic()
      .getArtist(page.id)
      .then((a) => {
        if (dead) return;
        pageCache.set(page.id, a);
        setData(a);
        setStatus('done');
      })
      .catch((e) => {
        console.warn('[artist]', e);
        if (!dead && !pageCache.has(page.id)) setStatus('error');
      });
    return () => {
      dead = true;
    };
  }, [page.id, retry]);

  const name = data?.name || page.name;
  const thumb = data?.thumb || page.thumb;
  const following = useMemo(() => isSaved('artist', page.id), [page.id, dbv]);
  const toggleFollow = () => setSaved({ kind: 'artist', id: page.id, title: name, subtitle: '', thumb }, !following);

  const songs = useMemo(() => (data?.songs ?? []).map(toTrack), [data]);
  const ctx: PlayContext = { kind: 'artist', id: page.id, title: name, thumb };
  const playAll = useCallback(
    (shuffled: boolean) => {
      if (!songs.length) return;
      if (shuffled !== shuffle) toggleShuffle();
      playTrack(shuffled ? songs[Math.floor(Math.random() * songs.length)] : songs[0], songs, ctx);
    },
    [songs, shuffle, toggleShuffle, playTrack, ctx]
  );

  const openCard = (c: Card) => {
    if (c.kind === 'album' || c.kind === 'playlist') push({ type: 'collection', source: 'yt', kind: c.kind, id: c.id, title: c.title, thumb: c.thumb });
    else if (c.kind === 'artist') push({ type: 'artist', id: c.id, name: c.title, thumb: c.thumb });
    else if (c.song) playTrack(toTrack(c.song), [toTrack(c.song)]);
  };

  // Artist page redesign (07/12): the photo fills the top, its lower part blurs and fades into the page, the name,
  // what you played and the buttons sit on it. Scrolled past the photo, a top bar with the name fades in (glass:
  // blurred, its lower edge fading out so there is no hard line; Pop: a flat bar)
  const imgSize = Math.round(Math.max(width, HERO_H) * PixelRatio.get());
  const mine = useMemo(() => getArtistListening(name), [name, dbv]);
  const isPop = popMode.on;
  const shelfKind = (title: string, cards: Card[]): 'albums' | 'singles' | 'videos' | 'artists' | 'other' => {
    if (cards.some((c) => c.kind === 'artist')) return 'artists';
    if (cards.some((c) => c.kind === 'video')) return 'videos';
    if (/single|đĩa đơn|ep\b/i.test(title)) return 'singles';
    if (cards.some((c) => c.kind === 'album')) return 'albums';
    return 'other';
  };
  const barStyle = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.value, [HERO_H - 160, HERO_H - 80], [0, 1], 'clamp') }));
  const lastDay = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: 'long' });
  const ink = popMode.ink;

  // Pieces shared by the upright page and the sideways one (10/12). onPhoto: the buttons sit on the artist photo
  // (white text); sideways they sit on the page, so they take the theme's colours
  // Material: Follow is the key block, Following an outlined pill with a tick
  const matFollow = skinMode.id === 'material' && !isPop ? (following ? { backgroundColor: 'transparent', borderWidth: 1, borderColor: 'rgba(128,128,128,0.45)' } : { backgroundColor: theme.colors.accent, borderWidth: 0, borderRadius: 16 }) : null;
  const actionsEl = (onPhoto: boolean) => (
            <View style={styles.actions}>
              <Tap kind="button" radius={23} haptic="light" onPress={() => playAll(false)} disabled={!songs.length} accessibilityLabel={t('home.play')} style={[styles.pillBtn, !onPhoto && styles.pillFit, { backgroundColor: accent, opacity: songs.length ? 1 : 0.4 }, isPop && { borderWidth: 2.5, borderColor: ink }]}>
                <Ionicons name="play" size={16} color={onAccent} />
                <Text style={{ color: onAccent, fontWeight: '600', fontSize: 15 }}>{t('home.play')}</Text>
              </Tap>
              <Tap
                kind="button"
                radius={23}
                haptic="light"
                onPress={toggleFollow}
                style={[styles.pillBtn, !onPhoto && styles.pillFit, isPop ? { backgroundColor: '#FFFFFF', borderWidth: 2.5, borderColor: ink } : !onPhoto ? { backgroundColor: following ? theme.colors.border : 'transparent', borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.border } : { overflow: 'hidden' }, matFollow]}
              >
                {/* 11/12 (Tyson): on the photo Follow is a dark frost (a lighter wash once followed) */}
                {!isPop && onPhoto && <FrostFill radius={23} dark wash={following ? 0.08 : 0.2} />}
                {following && <Ionicons name="checkmark" size={16} color={isPop ? ink : (onPhoto ? '#FFFFFF' : text)} />}
                <Text style={{ color: isPop ? ink : matFollow && !following ? theme.colors.onAccent : (onPhoto ? '#FFFFFF' : text), fontWeight: '600', fontSize: 15 }}>{t(following ? 'artist.following' : 'artist.follow')}</Text>
              </Tap>
              <Tap kind="button" radius={23} shadow="fill" haptic="select" onPress={() => playAll(true)} disabled={!songs.length} accessibilityLabel={t('artist.shuffle')} style={styles.roundBtn}>
                {(p) => (
                  <>
                    {/* 11/12 (Tyson): light frost (was glass); dark on the photo */}
                    {isPop ? <GlassFill radius={23} solid={0.35} slab press={p} /> : <FrostFill radius={23} dark={onPhoto} wash={onPhoto ? 0.2 : undefined} />}
                    <Ionicons name="shuffle" size={20} color={shuffle ? accentText : isPop || !onPhoto ? text : '#FFFFFF'} />
                  </>
                )}
              </Tap>
            </View>
  );
  const mineEl = (
mine.top && (
            <Tap kind="row" radius={20} shadow="fill" onPress={() => playTrack(mine.top!.track, [mine.top!.track], ctx)} style={styles.mineRow}>
              {(p) => (
                <>
                  <GlassFill radius={20} solid={0.45} slab press={p} />
                  <SmartImage url={mine.top!.track.thumb ?? ''} size={150} style={[styles.mineThumb, { backgroundColor: surface }, isPop && { borderWidth: 2, borderColor: ink }]} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: textSecondary, fontSize: 11, fontWeight: '600' }}>{t('artist.yourMost')}</Text>
                    <Text numberOfLines={1} style={{ color: text, fontSize: 15, fontWeight: '700', marginTop: 2 }}>{mine.top!.track.title}</Text>
                    <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12 }}>{t('artist.mostLine', { n: mine.top!.plays, day: lastDay(mine.top!.lastAt) })}</Text>
                  </View>
                  <View style={[styles.minePlay, { backgroundColor: accent }, isPop && { borderWidth: 2, borderColor: ink }]}>
                    <Ionicons name="play" size={14} color={onAccent} style={{ marginLeft: 2 }} />
                  </View>
                </>
              )}
            </Tap>
          )
  );
  const flat = !!skinMode.id;
  const HeroWrap = flat ? PlainFill : FadeBottom;
  const songsEl = (
    <>
          {songs.length > 0 && <Text style={[styles.section, { color: text }]}>{t('artist.topSongs')}</Text>}
          {songs.map((s, i) => (
            <Tap kind="row" radius={16} key={s.id} onPress={() => playTrack(s, songs, ctx)} onLongPress={() => songMenu(s)} style={[styles.row, skinMode.id === 'material' ? { backgroundColor: s.id === track.id ? skinMode.look.tint : surface, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 8, marginVertical: 1.5 } : null]}>
              <Text style={{ width: 20, color: s.id === track.id ? accentText : text, fontSize: 14, fontWeight: '500', fontVariant: ['tabular-nums'], textAlign: 'center', opacity: s.id === track.id ? 1 : 0.55 }}>{i + 1}</Text>
              {s.thumb ? (
                <SmartImage url={s.thumb} size={150} style={[styles.thumb, { backgroundColor: surface }, isPop && { borderWidth: 2, borderColor: ink }]} />
              ) : (
                <View style={[styles.thumb, { backgroundColor: surface }]} />
              )}
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ color: s.id === track.id ? accentText : text, fontSize: 15, fontWeight: '500' }}>{s.title}</Text>
                <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12, marginTop: 1 }}>{s.album || s.artist}</Text>
              </View>
              <Tap kind="button" radius={12} onPress={() => songMenu(s)} hitSlop={10}>
                <Ionicons name="ellipsis-horizontal" size={20} color={textSecondary} />
              </Tap>
            </Tap>
          ))}
    </>
  );
  const shelvesEl = (side: number) =>
        (entered ? data?.shelves ?? [] : []).map((shelf, si) => {
          const kind = shelfKind(shelf.title, shelf.cards);
          return (
            <View key={`${si}:${shelf.title}`}>
              <Text style={[styles.section, { color: text, paddingHorizontal: side }]}>{shelf.title}</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                // room for the cards' shadows (a sideways list clips them)
                style={{ marginTop: -10, marginBottom: -28 }}
                contentContainerStyle={{ gap: 14, paddingHorizontal: side, paddingTop: 10, paddingBottom: 28 }}
              >
                {shelf.cards.map((c) =>
                  kind === 'albums' ? (
                    <PickCard key={`${c.kind}:${c.id}`} width={132} title={c.title} thumb={c.thumb} onPress={() => openCard(c)} />
                  ) : kind === 'singles' || kind === 'other' ? (
                    <RecentCard key={`${c.kind}:${c.id}`} title={c.title} subtitle={c.subtitle} thumb={c.thumb} onPress={() => openCard(c)} />
                  ) : kind === 'videos' ? (
                    <VideoCard key={`${c.kind}:${c.id}`} card={c} onPress={() => openCard(c)} />
                  ) : (
                    <FanCard key={`${c.kind}:${c.id}`} card={c} sub={t('kind.artist')} onPress={() => openCard(c)} />
                  )
                )}
              </ScrollView>
            </View>
          );
        });

  // Sideways (approved mock, 10/12): a fixed left column with the round photo, the name, what you played, the buttons
  // and "Your most played"; the songs and the shelves scroll on the right
  if (landscape) {
    const leftW = Math.round(Math.min(330, Math.max(280, width * 0.38)));
    const photo = Math.min(116, Math.max(80, height - pad.top - pad.bottom - 270));
    return (
      <View style={[StyleSheet.absoluteFill, { flexDirection: 'row' }]}>
        <ScrollView style={{ width: leftW, flexGrow: 0 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: pad.top + 8, paddingBottom: pad.bottom + pad.endPadding, paddingHorizontal: PAD }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Tap kind="button" radius={BACK_R} onPress={goBack} hitSlop={10} accessibilityLabel={t('common.back')} style={[styles.back, styles.backStatic, { borderRadius: BACK_R }]}>
              <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
            </Tap>
            <Tap kind="button" radius={BACK_R} onPress={openMore} hitSlop={10} accessibilityLabel={t('home.more')} style={[styles.back, styles.backStatic, { borderRadius: BACK_R }]}>
              <Ionicons name="ellipsis-horizontal" size={20} color="#FFFFFF" />
            </Tap>
          </View>
          <View style={[{ width: photo, height: photo, borderRadius: photo / 2, overflow: 'hidden', backgroundColor: surface, marginTop: 4, alignItems: 'center', justifyContent: 'center' }, isPop && { borderWidth: 2.5, borderColor: ink }]}>
            {thumb ? <SmartImage url={thumb} size={Math.round(photo * PixelRatio.get())} style={StyleSheet.absoluteFill} /> : <Ionicons name="person" size={44} color={textSecondary} />}
          </View>
          <Text numberOfLines={2} style={[styles.name, { color: text, fontSize: 28, lineHeight: 32, marginTop: 12 }]}>{name}</Text>
          <Text numberOfLines={1} style={[styles.heroSub, { color: textSecondary }]}>{mine.plays ? t('artist.playedTimes', { n: mine.plays }) : t('kind.artist')}</Text>
          {actionsEl(false)}
          <View style={{ marginTop: 14 }}>{mineEl}</View>
        </ScrollView>
        <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: pad.top + 4, paddingBottom: pad.bottom + pad.endPadding }}>
          <View style={{ paddingHorizontal: PAD }}>
            {status === 'loading' && <ActivityIndicator color={accentText} style={{ marginTop: 24 }} />}
            {status === 'error' && (
              <Tap kind="button" radius={12} onPress={() => setRetry((r) => r + 1)} style={{ marginTop: 24, alignItems: 'center' }}>
                <Text style={{ color: textSecondary }}>{t('common.loadFailed')}</Text>
              </Tap>
            )}
            {songsEl}
          </View>
          {shelvesEl(PAD)}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={StyleSheet.absoluteFill}>
      <GlassScroll y={scrollY}>
      <Animated.ScrollView showsVerticalScrollIndicator={false} onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingBottom: pad.bottom + pad.endPadding }}>
        <View style={{ height: flat ? HERO_FLAT : HERO_H }}>
          <StretchyBg scrollY={scrollY} height={flat ? HERO_FLAT : HERO_H}>
            <HeroWrap from={0.62}>
              {thumb ? (
                <SmartImage url={thumb} size={imgSize} style={StyleSheet.absoluteFill} />
              ) : (
                <View style={[StyleSheet.absoluteFill, { backgroundColor: surface, alignItems: 'center', justifyContent: 'center' }]}>
                  <Ionicons name="person" size={96} color={textSecondary} />
                </View>
              )}
              <LinearGradient colors={['rgba(0,0,0,0.3)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.45)']} locations={[0, 0.35, 1]} style={StyleSheet.absoluteFill} />
            </HeroWrap>
            {/* the lower part of the photo blurs in gradually. A sibling of FadeBottom, not inside it: two masks
                nested drew the blur at the top of the screen with a hard edge on iPhone (Tyson 07/12) */}
            {!isPop && !flat && (
              <MaskedView style={styles.heroBlur} maskElement={<LinearGradient colors={['transparent', '#000', '#000', 'transparent']} locations={[0, 0.5, 0.72, 1]} style={{ flex: 1 }} />}>
                {/* the blur also fades out at the bottom (08/12: it stopped in a hard line where the photo ended) */}
                <BlurView intensity={30} tint={theme.colors.glassTint === 'dark' ? 'dark' : 'light'} style={{ flex: 1 }} />
              </MaskedView>
            )}
          </StretchyBg>
          {!flat && <View style={styles.heroBottom}>
            <Text numberOfLines={2} style={[styles.name, { color: isPop ? text : '#FFFFFF' }]}>{name}</Text>
            <Text numberOfLines={1} style={[styles.heroSub, { color: isPop ? textSecondary : '#FFFFFF' }]}>
              {mine.plays ? t('artist.playedTimes', { n: mine.plays }) : t('kind.artist')}
            </Text>
            {/* design 10 (10/12): Play with its label, Follow beside it, shuffle as a round button; all left-aligned */}
            {actionsEl(true)}
          </View>}
        </View>
        {/* Dot / Material (11/12, Tyson): the page is a sheet with round top corners lying over the photo; the name and
            the buttons sit on the sheet, not on the picture */}
        {flat && (
          <View style={{ marginTop: -40, borderTopLeftRadius: 36, borderTopRightRadius: 36, borderCurve: 'continuous', backgroundColor: theme.colors.bg, paddingHorizontal: PAD + 4, paddingTop: 26, boxShadow: skinMode.id === 'dot' ? '0px -10px 24px rgba(0,0,0,0.18)' : undefined }}>
            <Text numberOfLines={2} style={[styles.name, { color: text }]}>{name}</Text>
            <Text numberOfLines={1} style={[styles.heroSub, { color: textSecondary }]}>
              {mine.plays ? t('artist.playedTimes', { n: mine.plays }) : t('kind.artist')}
            </Text>
            {actionsEl(false)}
          </View>
        )}

        <View style={{ paddingHorizontal: PAD, paddingTop: 8, backgroundColor: flat ? theme.colors.bg : undefined }}>
          {/* Your most played: the song of this artist played most on this phone */}
          {mineEl}

          {status === 'loading' && <ActivityIndicator color={accentText} style={{ marginTop: 24 }} />}
          {status === 'error' && (
            <Tap kind="button" radius={12} onPress={() => setRetry((r) => r + 1)} style={{ marginTop: 24, alignItems: 'center' }}>
              <Text style={{ color: textSecondary }}>{t('common.loadFailed')}</Text>
            </Tap>
          )}

          {songsEl}
        </View>

        {/* Albums (tall cover cards), Singles (small cards), Videos (wide), Fans also like (tall artist cards) */}
        {shelvesEl(PAD)}
      </Animated.ScrollView>
      </GlassScroll>

      {/* Top bar: fades in once the photo has scrolled away */}
      <Animated.View pointerEvents="none" style={[styles.bar, { height: pad.top + 64 }, barStyle]}>
        {isPop ? (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.bg, borderBottomWidth: 2.5, borderColor: ink }]} />
        ) : flat ? (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.bg }]} />
        ) : (
          <MaskedView style={StyleSheet.absoluteFill} maskElement={<LinearGradient colors={['#000', '#000', 'transparent']} locations={[0, 0.6, 1]} style={{ flex: 1 }} />}>
            <BlurView intensity={40} tint={theme.colors.glassTint === 'dark' ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
            <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.bg + '66' }]} />
          </MaskedView>
        )}
        <Text numberOfLines={1} style={[styles.barName, { top: pad.top + 18, color: text }]}>{name}</Text>
      </Animated.View>
      <Tap kind="button" radius={BACK_R} onPress={goBack} hitSlop={10} accessibilityLabel={t('common.back')} style={[styles.back, { borderRadius: BACK_R, top: pad.top + 8, left: PAD }, !isPop && styles.backFrost]}>
        {!isPop && <FrostFill radius={BACK_R} dark wash={0.2} />}
        <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
      </Tap>
      <Tap kind="button" radius={BACK_R} onPress={openMore} hitSlop={10} accessibilityLabel={t('home.more')} style={[styles.back, { borderRadius: BACK_R, top: pad.top + 8, right: PAD }, !isPop && styles.backFrost]}>
        {!isPop && <FrostFill radius={BACK_R} dark wash={0.2} />}
        <Ionicons name="ellipsis-horizontal" size={20} color="#FFFFFF" />
      </Tap>
    </View>
  );
}

function VideoCard({ card, onPress }: { card: Card; onPress: () => void }) {
  const { theme } = useTheme();
  const edge = coverEdge(20);
  return (
    <Tap kind="card" radius={20} onPress={onPress} style={{ width: 260 }}>
      <View style={[{ width: 260, height: 146 }, edge]}>
        <View style={[StyleSheet.absoluteFill, { borderRadius: 20 - edge.borderWidth, overflow: 'hidden', backgroundColor: theme.colors.surface }]}>
          {card.thumb ? <SmartImage url={card.thumb} size={Math.round(260 * PixelRatio.get())} style={StyleSheet.absoluteFill} /> : null}
          <View style={[styles.videoPlay, onImagePill()]}>
            <Ionicons name="play" size={16} color={onImageText()} style={{ marginLeft: 2 }} />
          </View>
        </View>
      </View>
      <Text numberOfLines={1} style={{ color: theme.colors.text, fontSize: 14, fontWeight: '700', marginTop: 8, paddingHorizontal: 4 }}>{card.title}</Text>
      {!!card.subtitle && <Text numberOfLines={1} style={{ color: theme.colors.textSecondary, fontSize: 12, paddingHorizontal: 4 }}>{card.subtitle}</Text>}
    </Tap>
  );
}

function FanCard({ card, sub, onPress }: { card: Card; sub: string; onPress: () => void }) {
  const { theme } = useTheme();
  const edge = coverEdge(24);
  return (
    <Tap kind="card" radius={24} onPress={onPress} accessibilityLabel={card.title} style={[{ width: 150, height: 200 }, edge]}>
      <View style={[StyleSheet.absoluteFill, { borderRadius: 24 - edge.borderWidth, overflow: 'hidden', backgroundColor: theme.colors.surface }]}>
        {card.thumb ? <SmartImage url={card.thumb} size={Math.round(200 * PixelRatio.get())} style={StyleSheet.absoluteFill} /> : null}
        <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.7)']} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '55%' }} />
        <View style={{ position: 'absolute', left: 12, right: 12, bottom: 12, alignItems: 'center' }}>
          <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '700' }}>{card.title}</Text>
          <Text style={{ color: '#FFFFFF', fontSize: 11, opacity: 0.7 }}>{sub}</Text>
        </View>
      </View>
    </Tap>
  );
}

const styles = StyleSheet.create({
  backStatic: { position: 'relative', top: 0, left: 0, right: 0 },
  back: {
    position: 'absolute', zIndex: 3, width: 42, height: 42,
    backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center',
  },
  backFrost: { backgroundColor: 'transparent', overflow: 'hidden' }, // 11/12: back / ··· are a dark frost
  heroBlur: { position: 'absolute', left: 0, right: 0, bottom: 0, height: Math.round(HERO_H * 0.46) },
  heroBottom: { position: 'absolute', left: PAD + 4, right: PAD + 4, bottom: 16 },
  name: { fontSize: 34, fontWeight: '700', letterSpacing: -0.6, lineHeight: 38 },
  heroSub: { fontSize: 13, marginTop: 4, opacity: 0.75 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 },
  // sideways the buttons share the left column's width instead of overflowing it (10/12)
  pillFit: { flex: 1, paddingHorizontal: 10 },
  pillBtn: { height: 46, borderRadius: 23, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  roundBtn: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  mineRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 20, marginTop: 6 },
  mineThumb: { width: 52, height: 52, borderRadius: 14 },
  minePlay: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  section: { fontSize: 19, fontWeight: '700', marginTop: 24, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  thumb: { width: 44, height: 44, borderRadius: 8 },
  bar: { position: 'absolute', left: 0, right: 0, top: 0, zIndex: 2 },
  barName: { position: 'absolute', left: 70, right: 70, textAlign: 'center', fontSize: 17, fontWeight: '700' },
  videoPlay: { position: 'absolute', left: '50%', top: '50%', width: 44, height: 44, marginLeft: -22, marginTop: -22, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
