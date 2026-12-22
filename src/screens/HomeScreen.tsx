import { useRenderProbe } from '../components/JankMonitor';
import { ONLINE } from '../backend/online';
import { SUPPORT_ON } from '../data/support';
import { registerBenchScroll } from '../debug/bench';
import { EdgeFade } from '../components/kit/EdgeFade';
import { regionLabel } from '../data/country';
import { GlassScroll } from '../components/glass/scrollContext';
import { SplitPane } from '../components/SplitPane';
import { GlassFill, glassShadow, solidShadow, squareRadius } from '../components/Glass';
import { Tap } from '../components/Tap';
import { artistRefKey, ArtistRef, explore, findArtist, homeFeed, loadTrending, once, useRemote } from '../data/homeData';
import { LoopPost } from '../components/feed/LoopPost';
import { FollowRow } from '../components/feed/FollowRow';
import { RoomsPanel } from '../components/RoomsPanel';
import { HOME_TAB_ORDER, HomeBento } from '../components/HomeBento';
import { HomeSwitcher } from '../components/HomeSwitcher';
import { MomentsSection } from '../components/MomentsSection';
import { MediaCard } from '../components/kit/MediaCard';
import { RecentCard } from '../components/kit/RecentCard';
import { ArtistCard } from '../components/kit/ArtistCard';
import { HeroPager } from '../components/kit/HeroPager';
import { PickCard } from '../components/kit/PickCard';
import { CardDeck } from '../components/kit/CardDeck';

const SWITCH_H = 52; // HomeSwitcher's height
import { CLUSTER_H } from '../components/TopCluster';
import { HEADER_GAP, HEADER_H, HEADER_SIDE, ScrollEdge, TabHeader } from '../components/TabHeader';
import { StreakAvatar } from '../components/StreakAvatar';
import { AlexBubble, BUBBLE_MIN } from '../components/AlexBubble';
import { useActionSheet as useHomeSheet } from '../components/ActionSheet';
import { feedKey, useFeed } from '../components/FeedList';
import type { Post } from '../data/social';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, LayoutChangeEvent, Modal, PixelRatio, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, useWindowDimensions, View } from 'react-native';
import { Text, TextInput } from '../components/T';
import Animated, { Easing, FadeIn, FadeOut, SharedValue, useAnimatedReaction, useAnimatedScrollHandler, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSpring, withTiming } from 'react-native-reanimated';
import { setDockCollapsed, useDockCollapse } from '../components/dockCollapse';
import { Prof } from '../components/JankMonitor';
import { onHomeReselect, onTabShown } from '../nav/homeEvents';
import { log } from '../data/applog';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useContentInsets } from '../components/FloatingDock';
import { usePlayerPick } from '../player/PlayerProvider';
import { useSongMenu } from '../components/useSongMenu';
import { useNav, useNavStack } from '../nav/Nav';
import { musicSupported, toTrack, ytmusic } from '../music/lazy';
import type { Card, Shelf } from '../music/ytmusic';
import type { HomeSection, TrendingRange, TrendingRegion } from '../theme/types';
import type { Track } from '../data/mock';
import { useT } from '../i18n';
import { SmartImage } from '../components/Cover';
import { checkNetwork, useOffline } from '../data/net';
import { cacheGet, cacheSet, createPlaylist, getDownloadedTracks, getLikedIds, getPlaylists, getRecent, getTopArtists, isSaved, RecentItem, setSaved, useDbVersion } from '../data/db';
import { useDisplayFont } from '../theme/fonts';
import { useOpenContext } from './openContext';
import { scheduleOnRN } from 'react-native-worklets';
import { popEdge, popMode, popThumb } from '../theme/pop';

const PAD = 16;
type ScrollViewRef = React.ComponentRef<typeof ScrollView>;
const CARD = 148;
// room around a sideways row for the cards' shadows (see HRow)
const ROW_BLEED_TOP = 10;
const ROW_BLEED_BOTTOM = 28;


// ---------------------------------------------------------------------------
// Thành phần giao diện
// ---------------------------------------------------------------------------
// Bảng tin: bài đăng mới nhất của mọi người (cả người mình theo dõi lẫn chưa theo dõi), mới nhất trước.
// Thích / bình luận ngay trong bảng tin, bấm tên / avatar để mở hồ sơ người đó
// Home → Community (27/11, replaces the Feed box): what other people share, newest first (people you follow and
// people you don't). Like / comment right here, tap a name or avatar to open that profile.
// Portrait: a full list under the Home header, pull down to refresh, more posts load near the end.
type HomeTab = 'forYou' | 'community' | 'rooms';
let lastHomeTab: HomeTab = 'forYou'; // remembered while the app is open
const HOME_TABS: HomeTab[] = HOME_TAB_ORDER.filter((x) => x !== 'rooms'); // 08/12: Live has its own tab now

// Small copy of the For You / Community switch that fades in at the top once the full one has scrolled away, so the
// tab can be changed from anywhere in the list. y = scroll offset, end = where the full switch ends (both shared values)
function CommunityEmpty({ posts, error, refresh }: { posts: unknown[] | null; error: string | null; refresh: () => void }) {
  const { theme } = useTheme();
  const t = useT();
  const { textSecondary, accentText } = theme.colors;
  if (posts === null && !error) return <ActivityIndicator color={accentText} style={{ marginTop: 30 }} />;
  if (error)
    return (
      <Tap kind="button" radius={12} onPress={() => refresh()}>
        <Text style={{ color: textSecondary, marginTop: 20 }}>{t('community.loadFailed')}</Text>
        <Text style={{ color: textSecondary, fontSize: 12, marginTop: 4, opacity: 0.7 }}>{error}</Text>
      </Tap>
    );
  return <Text style={{ color: textSecondary, marginTop: 20 }}>{t('community.feedEmpty')}</Text>;
}

// Landscape: the right column shows the posts; the column scrolls on its own, a "more" button loads older posts
function CommunityInline() {
  const { theme } = useTheme();
  const t = useT();
  const { posts, error, more, refresh, loadMore } = useFeed(20);
  if (!posts?.length) return <CommunityEmpty posts={posts} error={error} refresh={() => refresh()} />;
  return (
    <>
      <FollowRow />
      {posts.map((p) => (
        <LoopPost key={feedKey(p)} post={p} />
      ))}
      {more && (
        <Tap kind="button" radius={12} onPress={loadMore} style={{ alignSelf: 'center', paddingVertical: 16 }}>
          <Text style={{ color: theme.colors.accentText, fontWeight: '800' }}>{t('col.showAll')}</Text>
        </Tap>
      )}
    </>
  );
}

// 11/12 (Tyson): no ··· / › buttons any more: tapping the section's title opens the whole list
function SectionTitle({ title, right, onPress }: { title: string; right?: React.ReactNode; onPress?: () => void }) {
  const { theme } = useTheme();
  const df = useDisplayFont();
  const text = <Text style={[styles.sectionTitle, { color: theme.colors.text }, df]}>{title}</Text>;
  return (
    <View style={styles.sectionHead}>
      {onPress ? (
        <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button" accessibilityLabel={title} style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1, flexShrink: 1 })}>
          {text}
        </Pressable>
      ) : (
        text
      )}
      {right}
    </View>
  );
}

function HRow({ children, scrollRef }: { children: React.ReactNode; scrollRef?: React.RefObject<ScrollViewRef | null> }) {
  const { landscape } = useTheme();
  const bleed = { marginHorizontal: -PAD, marginTop: -ROW_BLEED_TOP, marginBottom: -ROW_BLEED_BOTTOM };
  // Sideways the row ends inside the screen (the right column): it fades out at both edges instead of a hard cut
  // (10/12). The fade wraps the row, so the row itself takes no margins there
  if (landscape)
    return (
      <EdgeFade on style={bleed}>
        <ScrollView ref={scrollRef} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingHorizontal: PAD, paddingTop: ROW_BLEED_TOP, paddingBottom: ROW_BLEED_BOTTOM }}>
          {children}
        </ScrollView>
      </EdgeFade>
    );
  return (
    // A sideways ScrollView clips what it draws to its own box, so a card's soft shadow was cut off in a straight line
    // just under the cards (Tyson 07/12: "a border at the bottom left"). The row now has room above and below for the
    // shadow, and the same amount is taken back with negative margins so the layout does not move.
    <ScrollView
      ref={scrollRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 14, paddingHorizontal: PAD, paddingTop: ROW_BLEED_TOP, paddingBottom: ROW_BLEED_BOTTOM }}
      style={{ marginHorizontal: -PAD, marginTop: -ROW_BLEED_TOP, marginBottom: -ROW_BLEED_BOTTOM }}
    >
      {children}
    </ScrollView>
  );
}

function Skeleton() {
  const { theme } = useTheme();
  return (
    <HRow>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ width: CARD }}>
          <View style={{ width: CARD, height: CARD, borderRadius: 8, backgroundColor: theme.colors.surface }} />
          <View style={{ width: CARD * 0.7, height: 12, borderRadius: 6, marginTop: 10, backgroundColor: theme.colors.surface }} />
        </View>
      ))}
    </HRow>
  );
}

function Failed({ onRetry, text }: { onRetry: () => void; text?: string }) {
  const { theme } = useTheme();
  const t = useT();
  const offline = useOffline();
  // tải lỗi: xem có phải do mất mạng không (mất mạng thì báo rõ, có mạng lại là tự tải lại được)
  useEffect(() => {
    checkNetwork();
  }, []);
  return (
    <Tap kind="button" radius={12} onPress={onRetry} style={{ paddingVertical: 10 }}>
      <Text style={{ color: theme.colors.textSecondary, fontSize: 14 }}>{offline ? t('offline.section') : text ?? t('common.loadFailed')}</Text>
    </Tap>
  );
}

// Offline: mục "Nhạc đã tải" hiện đầu Home — bấm là phát ngay từ file trong máy
function Downloaded() {
  const { theme } = useTheme();
  const t = useT();
  useDbVersion();
  const { playTrack } = usePlayerPick('playTrack');
  const list = getDownloadedTracks(50);
  const { text, textSecondary, surface } = theme.colors;
  return (
    <View>
      <SectionTitle title={t('offline.downloaded')} />
      {list.length === 0 ? (
        <Text style={{ color: textSecondary, fontSize: 14, paddingVertical: 6 }}>{t('offline.none')}</Text>
      ) : (
        list.slice(0, 12).map((s) => (
          <Tap
            kind="row"
            radius={12}
            key={s.id}
            onPress={() => playTrack(s, list, { kind: 'mix', id: 'downloads', title: t('offline.downloaded') })}
            style={styles.rankRow}
          >
            <View style={[styles.rankThumb, { backgroundColor: surface, overflow: 'hidden' }]}>
              {s.thumb ? <SmartImage url={s.thumb} size={120} style={StyleSheet.absoluteFill} /> : null}
            </View>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: text, fontSize: 15, fontWeight: '600' }}>{s.title}</Text>
              <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>{s.artist}</Text>
            </View>
            <Ionicons name="arrow-down-circle" size={18} color={theme.colors.accentText} />
          </Tap>
        ))
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Các khối
// ---------------------------------------------------------------------------
// "···" round button at the right of a block title (Home redesign 07/12): opens the block's deck or section page

type PlEntry = { key: string; title: string; sub: string; thumb?: string; icon: keyof typeof Ionicons.glyphMap; iconBg?: string; open: () => void };

function MyPlaylists({ row, side }: { row?: boolean; side?: boolean }) {
  const { theme } = useTheme();
  const t = useT();
  const { push } = useNav();
  const dbv = useDbVersion();
  const [deck, setDeck] = useState(false);
  const all = useMemo<PlEntry[]>(() => {
    const liked: PlEntry = {
      key: 'liked', title: t('home.liked'), sub: t('col.songs', { n: getLikedIds().size }), icon: 'heart', iconBg: '#5B3CC4',
      open: () => push({ type: 'collection', source: 'liked', kind: 'playlist', id: 'liked', title: t('home.liked') }),
    };
    return [
      liked,
      ...getPlaylists().map((p) => ({
        key: p.id, title: p.title, sub: t('col.songs', { n: p.count }), thumb: p.thumb, icon: 'musical-notes' as const,
        open: () => push({ type: 'collection', source: 'local', kind: 'playlist', id: p.id, title: p.title, thumb: p.thumb }),
      })),
    ];
  }, [dbv, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const create = () => {
    const name = t('home.newPlaylistName', { n: getPlaylists().length + 1 });
    const id = createPlaylist(name);
    push({ type: 'collection', source: 'local', kind: 'playlist', id, title: name });
  };
  const tile = (key: string, title: string, sub: string | undefined, onPress: () => void, cover: React.ReactNode, wide?: boolean) => (
    <Tap key={key} kind="card" radius={CHIP_R} shadow="fill" onPress={onPress} accessibilityLabel={title} style={[styles.chip, wide && styles.chipWide, glassShadow(0.8, theme.colors.glassTint !== 'dark')]}>
      {(p) => (
        <>
          <GlassFill radius={CHIP_R} solid={0.5} slab press={p} />
          {cover}
          <View style={{ flex: 1, marginHorizontal: 10 }}>
            <Text numberOfLines={1} style={[styles.chipName, { color: theme.colors.text }]}>{title}</Text>
            {!!sub && <Text numberOfLines={1} style={[styles.chipSub, { color: theme.colors.textSecondary }]}>{sub}</Text>}
          </View>
        </>
      )}
    </Tap>
  );
  const iconCover = (name: keyof typeof Ionicons.glyphMap, bg: string, fg = '#FFFFFF') => (
    <View style={[styles.chipCover, { backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }, popThumb(CHIP_R - 6)]}>
      <Ionicons name={name} size={22} color={fg} />
    </View>
  );
  const cover = (e: PlEntry) =>
    e.thumb ? <SmartImage url={e.thumb} size={150} style={[styles.chipCover, popThumb(CHIP_R - 6)]} /> : iconCover(e.icon, e.iconBg ?? theme.colors.skeleton, e.iconBg ? '#FFFFFF' : theme.colors.textSecondary);
  // Portrait (Home redesign 07/12): 2 columns × 3 rows. Liked Songs is a box too. More than 5 → the 6th box is "···"
  // (opens every playlist as a deck); otherwise the 6th box makes a new playlist
  // Landscape keeps the older two-column list of up to 8
  const many = row && all.length > 5;
  const shown = row ? all.slice(0, 5) : all.slice(0, 8);
  const plainBg = popMode.on ? '#FFFFFF' : theme.colors.surface;
  // Sideways (Home C, 10/12): the left column lists every playlist as a glass card the column's width (the same card
  // as upright, one per row), then "Create playlist"
  if (side) {
    return (
      <View style={{ gap: 8 }}>
        {all.map((e) => tile(e.key, e.title, e.sub, e.open, cover(e), true))}
        {tile('new', t('home.createPlaylist'), undefined, create, iconCover('add', theme.colors.accent, theme.colors.onAccent), true)}
      </View>
    );
  }
  return (
    <>
      <View style={styles.grid}>
        {shown.map((e) => tile(e.key, e.title, row ? e.sub : undefined, e.open, cover(e)))}
        {many
          ? tile('more', t('home.allPlaylists'), t('home.morePlaylists', { n: all.length - 5 }), () => setDeck(true), iconCover('ellipsis-horizontal', plainBg, theme.colors.text))
          : (!row || all.length < 9) && tile('new', t('home.createPlaylist'), row ? t('home.newPlaylistSub') : undefined, create, iconCover('add', theme.colors.accent, theme.colors.onAccent))}
      </View>
      <CardDeck
        open={deck}
        onClose={() => setDeck(false)}
        title={t('home.section.myPlaylists')}
        meta={t('deck.playlistsMeta', { n: all.length })}
        hint={t('deck.hintOpen')}
        closeLabel={t('common.close')}
        items={all.map((e) => ({ key: e.key, title: e.title, sub: e.sub, thumb: e.thumb, icon: e.icon, iconBg: e.iconBg }))}
        onPick={(i) => {
          setDeck(false);
          all[i]?.open();
        }}
      />
    </>
  );
}

// list: màn hình ngang — xếp dọc thành các ô giống "Playlist của tôi" thay vì hàng trượt ngang
// Danh sách ĐỨNG YÊN trong lúc dùng app: bấm một mục cũ (mục đó được đưa lên đầu trong dữ liệu) thì hàng không bị
// xếp lại, không bị giật về đầu nữa. Chỉ làm mới khi bấm nút ↻ cạnh tiêu đề, hoặc lần mở app sau.
// Có mục mới chưa hiện thì nút ↻ sáng màu nhấn
function Recent({ list }: { list?: boolean }) {
  const EDIT_R = squareRadius(38); // computed while rendering so Theme Studio → Button shape applies
  const { theme } = useTheme();
  const t = useT();
  const dbv = useDbVersion();
  const [ver, setVer] = useState(0);
  const items = useMemo(() => getRecent(12), [ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useMemo(() => getRecent(12), [dbv]);
  const sig = (l: RecentItem[]) => l.map((r) => `${r.kind}:${r.id}`).join('|');
  // Chưa có mục nào thì hiện ngay khi có (không bắt bấm ↻ cho lần đầu)
  useEffect(() => {
    if (!items.length && latest.length) setVer((v) => v + 1);
  }, [latest]); // eslint-disable-line react-hooks/exhaustive-deps
  const rowRef = useRef<ScrollViewRef>(null);
  // 11/12 (Tyson): no ↻ button. The row stays put while you use Home (tapping an old item moves it to the top of the
  // data, the row must not jump); it refreshes itself when you come back: Home's tab shown again, or a page on top of
  // it closed. Leaving for Feed and back remounts it, which also refreshes it
  const reload = () => {
    setVer((v) => v + 1);
    rowRef.current?.scrollTo({ x: 0, animated: false });
  };
  const stack = useNavStack();
  const depth = stack.length;
  const lastDepth = useRef(depth);
  useEffect(() => {
    if (depth < lastDepth.current && depth === 0) reload();
    lastDepth.current = depth;
  }, [depth]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onTabShown((tab) => tab === 'home' && reload()), []); // eslint-disable-line react-hooks/exhaustive-deps
  const { open } = useOpenContext();
  const [deck, setDeck] = useState(false);
  const [playingKey, setPlayingKey] = useState<string | undefined>();
  const deckList = useMemo(() => (deck ? getRecent(30) : []), [deck]);
  const head = (
    <SectionTitle title={t('home.section.recent')} onPress={items.length ? () => { setPlayingKey(undefined); setDeck(true); } : undefined} />
  );
  if (!items.length) {
    return (
      <>
        {head}
        <Text style={{ color: theme.colors.textSecondary, fontSize: 14 }}>{t('home.recentEmpty')}</Text>
      </>
    );
  }
  const label: Record<string, string> = {
    search: t('kind.song'), liked: t('kind.playlist'), local: t('kind.playlist'), shared: t('kind.playlist'), playlist: t('kind.playlist'),
    album: t('kind.album'), chart: t('kind.chart'), mix: t('kind.mix'), artist: t('kind.artist'),
  };
  // "···": everything played lately as a deck. A song plays right there (the deck stays, "Playing" on it); a playlist,
  // album or artist opens its page
  const recentDeck = (
    <CardDeck
      open={deck}
      onClose={() => setDeck(false)}
      title={t('home.section.recent')}
      meta={t('deck.recentMeta', { n: deckList.length })}
      hint={t('deck.hintPlay')}
      closeLabel={t('common.close')}
      playingKey={playingKey}
      playingLabel={t('queue.nowPlaying')}
      items={deckList.map((r) => ({
        key: `${r.kind}:${r.id}`,
        title: r.kind === 'liked' ? t('home.liked') : r.title,
        sub: r.kind === 'search' ? r.track?.artist ?? label[r.kind] : label[r.kind],
        thumb: r.kind === 'liked' ? undefined : r.thumb,
        icon: r.kind === 'liked' ? 'heart' : 'musical-notes',
        iconBg: r.kind === 'liked' ? '#5B3CC4' : undefined,
        round: r.kind === 'artist',
      }))}
      onPick={(i) => {
        const r = deckList[i];
        if (!r) return;
        if (r.kind === 'search' || r.kind === 'mix') {
          setPlayingKey(`${r.kind}:${r.id}`);
          open(r);
        } else {
          setDeck(false);
          open(r);
        }
      }}
    />
  );
  // Màn hình ngang: ảnh bìa to, 2 cột, trải dọc xuống (giống lưới trong Thư viện)
  if (list) {
    return (
      <>
      {head}
      {recentDeck}
      <View style={styles.grid}>
        {items.map((r) => (
          <Tap
            kind="card"
            radius={popMode.on ? 16 : 8}
            shadow={popMode.on ? 'fill' : 'none'}
            key={`${r.kind}:${r.id}`}
            onPress={() => open(r)}
            style={[styles.bigItem, popMode.on && { padding: 8, borderRadius: 16 }, popMode.on && glassShadow(1)]}
          >
            {(p) => (
            <>
            {popMode.on && <GlassFill radius={16} solid={0.5} slab press={p} />}
            {r.kind !== 'liked' && r.thumb ? (
              // Ảnh nét theo cỡ ô to (ảnh nhỏ của hàng trượt ngang phóng lên bị mờ)
              <SmartImage url={r.thumb} size={600} style={[styles.bigCover, popThumb(10), r.kind === 'artist' && { borderRadius: 999 }]} />
            ) : (
              <View style={[styles.bigCover, { backgroundColor: r.kind === 'liked' ? '#5B3CC4' : theme.colors.skeleton, alignItems: 'center', justifyContent: 'center' }, popThumb(10)]}>
                <Ionicons name={r.kind === 'liked' ? 'heart' : 'musical-notes'} size={44} color={r.kind === 'liked' ? '#FFFFFF' : theme.colors.textSecondary} />
              </View>
            )}
            <Text numberOfLines={1} style={{ color: theme.colors.text, fontSize: 15, fontWeight: '700', marginTop: 8 }}>{r.kind === 'liked' ? t('home.liked') : r.title}</Text>
            <Text numberOfLines={1} style={{ color: theme.colors.textSecondary, fontSize: 13, marginTop: 2 }}>
              {r.kind === 'search' ? r.track?.artist ?? label[r.kind] : label[r.kind]}
            </Text>
            </>
            )}
          </Tap>
        ))}
      </View>
      </>
    );
  }
  return (
    <>
    {head}
    <HRow scrollRef={rowRef}>
      {items.map((r) => (
        // Home redesign 07/12: small cover card, the kind sits in a pill on the cover, the artist under a song's title
        <RecentCard
          key={`${r.kind}:${r.id}`}
          title={r.kind === 'liked' ? t('home.liked') : r.title}
          subtitle={r.kind === 'search' ? r.track?.artist : undefined}
          pill={label[r.kind]}
          thumb={r.kind === 'liked' ? undefined : r.thumb}
          icon={r.kind === 'liked' ? 'heart' : 'musical-notes'}
          iconBg={r.kind === 'liked' ? '#5B3CC4' : undefined}
          onPress={() => open(r)}
        />
      ))}
    </HRow>
    {recentDeck}
    </>
  );
}

export const REGIONS: TrendingRegion[] = ['ZZ', 'VN', 'KR', 'US'];
export const REGION_FLAG: Record<TrendingRegion, string> = { ZZ: '🌍', VN: '🇻🇳', KR: '🇰🇷', US: '🇺🇸' };
// search without accents / case: "viet" finds "Việt Nam"
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

// Small floating country picker under (or above) the Trending block. Opens / closes with a short scale + fade from
// the block's corner; tapping outside closes it. Only regions with a chart are listed (the chart data is collected
// for these on the server); the search box is ready for when more countries are added
export function RegionPicker({ open, anchor, region, onPick, onClose }: {
  open: boolean;
  anchor: { x: number; y: number; w: number; h: number } | null;
  region: TrendingRegion;
  onPick: (r: TrendingRegion) => void;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const win = useWindowDimensions();
  const [mounted, setMounted] = useState(open);
  const [q, setQ] = useState('');
  const p = useSharedValue(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (open) {
      setMounted(true);
      setQ('');
    }
    const ease = Easing.bezier(0.23, 1, 0.32, 1);
    p.value = withTiming(open ? 1 : 0, { duration: open ? 180 : 130, easing: ease }, (done) => {
      if (done && !open) scheduleOnRN(setMounted, false);
    });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const W = 250;
  const LIST_H = 220;
  const above = !!anchor && anchor.y + anchor.h + 8 + 60 + LIST_H > win.height - 120; // too close to the bottom: open upwards
  const boxStyle = useAnimatedStyle(() => ({
    opacity: p.value,
    transform: reduced ? [] : [{ scale: 0.92 + 0.08 * p.value }, { translateY: (above ? 6 : -6) * (1 - p.value) }],
  }));
  if (!mounted || !anchor) return null;
  const { text, textSecondary, surface, border, accent, onAccent } = theme.colors;
  const pop = popMode.on;
  const list = REGIONS.filter((k) => !q.trim() || fold(regionLabel(t, k)).includes(fold(q.trim())) || k.toLowerCase().includes(fold(q.trim())));
  const left = Math.min(Math.max(12, anchor.x), win.width - W - 12);
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent supportedOrientations={['portrait', 'landscape-left', 'landscape-right']} onRequestClose={onClose}>
      {/* the whole screen behind the popup closes it — including the Trending block itself */}
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common.cancel')} />
      <Animated.View
        style={[
          styles.regionPop,
          { left, width: W, backgroundColor: surface, transformOrigin: above ? 'left bottom' : 'left top' },
          above ? { bottom: win.height - anchor.y + 8 } : { top: anchor.y + anchor.h + 8 },
          pop ? [popEdge(true), { borderRadius: 16 }] : [{ borderColor: border, borderWidth: StyleSheet.hairlineWidth }, solidShadow(1.2, theme.colors.glassTint !== 'dark')],
          boxStyle,
        ]}
      >
        <View style={[styles.regionSearch, { borderColor: pop ? theme.colors.border : border, borderWidth: pop ? 2 : StyleSheet.hairlineWidth }]}>
          <Ionicons name="search" size={16} color={textSecondary} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder={t('home.regionSearch')}
            placeholderTextColor={textSecondary}
            autoCorrect={false}
            style={{ flex: 1, color: text, fontSize: 15, paddingVertical: 8 }}
          />
        </View>
        <ScrollView style={{ maxHeight: LIST_H }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {list.map((k) => {
            const on = k === region;
            return (
              <Tap
                kind="row"
                radius={11}
                key={k}
                onPress={() => onPick(k)}
                haptic="select"
                style={[styles.regionRow, on && { backgroundColor: accent }, on && pop && { borderWidth: 2, borderColor: theme.colors.border }]}
              >
                <Text style={{ fontSize: 20 }}>{REGION_FLAG[k]}</Text>
                <Text style={{ flex: 1, color: on ? onAccent : text, fontSize: 15, fontWeight: on ? '800' : '600' }}>{regionLabel(t, k)}</Text>
                {on && <Ionicons name="checkmark" size={18} color={onAccent} />}
              </Tap>
            );
          })}
          {list.length === 0 && <Text style={{ color: textSecondary, fontSize: 13, padding: 12 }}>{t('home.regionNone')}</Text>}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

// Trending on Home (redesign 07/12): the title with "···" (opens the Trending page, where the country and Week /
// Month / Year are picked) and the top 10 as tall cover cards
// Open an artist's page from just their name (a song's artist line): look the artist up, say so when there is no page
function useOpenArtist() {
  const { push } = useNav();
  const sheet = useHomeSheet();
  const t = useT();
  return async (full: string) => {
    const name = full.split(',')[0].trim();
    const ref = await findArtist(name).catch(() => null);
    if (!ref) return sheet.toast(t('home.artistNotFound', { name }));
    push({ type: 'artist', id: ref.id, name, thumb: ref.thumb });
  };
}

function Trending() {
  const { theme } = useTheme();
  const t = useT();
  const openArtist = useOpenArtist();
  const { track, playTrack } = usePlayerPick('track', 'playTrack');
  const songMenu = useSongMenu();
  const { push } = useNav();
  const range = theme.home.trendingRange;
  const region = theme.home.trendingRegion;
  const key = `trending:${region}:${range}`;
  const r = useRemote(key, () => once(key, () => loadTrending(range, region)), true, 6 * 60 * 60 * 1000);
  const data = r.data;
  const chartTitle = data ? data.title || t(range === 'month' ? 'home.topMonthSongs' : range === 'year' ? 'home.topYearSongs' : 'home.topWeekSongs') : '';
  const ctx = data ? { kind: 'chart' as const, id: data.playlistId ?? 'chart', title: chartTitle } : null;
  return (
    <View>
      <SectionTitle title={t('home.section.trending')} onPress={() => push({ type: 'section', section: 'trending' })} />
      {r.status === 'loading' && <Skeleton />}
      {r.status === 'error' && <Failed onRetry={r.retry} />}
      {r.status === 'done' && !data && (
        <Text style={{ color: theme.colors.textSecondary, fontSize: 14 }}>
          {t('home.trendingNone', { range: t(range === 'month' ? 'home.rangeWord.month' : 'home.rangeWord.year'), region: regionLabel(t, region) })}
        </Text>
      )}
      {data && (
        <HRow>
          {data.songs.slice(0, 10).map((s, i) => (
            <MediaCard
              key={`${s.id}:${i}:${region}:${range}`}
              testID={`trending-${i}`}
              title={s.title}
              top={s.artist}
              playing={s.id === track.id}
              count={`#${i + 1}`}
              thumb={s.thumb}
              onPress={() => playTrack(s, data.songs, ctx!)}
              onTop={() => openArtist(s.artist)}
              onLongPress={() => songMenu(s)}
            />
          ))}
        </HRow>
      )}
    </View>
  );
}

function Recommended() {
  const { theme } = useTheme();
  const t = useT();
  const dbv = useDbVersion();
  const tops = useMemo(() => getTopArtists(30, 6), [dbv]);
  const { startMix } = useOpenContext();
  const { playTrack } = usePlayerPick('playTrack');
  // Chưa có lịch sử nghe: dùng gợi ý chung của YouTube Music
  const fallback = useRemote('home', homeFeed, tops.length === 0, 3 * 60 * 60 * 1000);

  if (tops.length) {
    // Home redesign 07/12: one big card per mix, swiped sideways (the featured card of the Serene reference)
    return (
      <HeroPager
        playLabel={t('home.play')}
        pad={PAD}
        pages={tops.map((a) => {
          const name = a.artist.split(',')[0];
          return { key: a.artist, title: t('home.mixTitle', { artist: name }), line: t('home.mixBecause', { artist: name }), thumb: a.seed.thumb, onPress: () => startMix(a.seed, t('home.mixTitle', { artist: name })) };
        })}
      />
    );
  }
  if (fallback.status === 'loading') return <Skeleton />;
  if (fallback.status === 'error') return <Failed onRetry={fallback.retry} />;
  const songs = (fallback.data as Shelf[] | undefined)?.flatMap((s) => s.cards).filter((c) => c.song).slice(0, 12) ?? [];
  if (!songs.length) return <Text style={{ color: theme.colors.textSecondary, fontSize: 14 }}>{t('home.recommendEmpty')}</Text>;
  const list = songs.map((c) => toTrack(c.song!));
  return (
    <HRow>
      {songs.map((c, i) => (
        <PickCard key={`${c.id}:${i}`} title={c.title} subtitle={c.subtitle} pill={t('kind.song')} thumb={c.thumb} onPress={() => playTrack(list[i], list)} />
      ))}
    </HRow>
  );
}

function TopArtists() {
  const t = useT();
  const dbv = useDbVersion();
  const { push } = useNav();
  const { startMix } = useOpenContext();
  const sheet = useHomeSheet();
  const tops = useMemo(() => getTopArtists(30, 8), [dbv]);
  const [refs, setRefs] = useState<Record<string, ArtistRef>>(() => {
    const out: Record<string, ArtistRef> = {};
    for (const a of getTopArtists(30, 8)) {
      const hit = cacheGet<ArtistRef>(artistRefKey(a.artist.split(',')[0]));
      if (hit) out[a.artist] = hit.value;
    }
    return out;
  });
  const missing = tops.filter((a) => !refs[a.artist]).map((a) => a.artist).join('|');
  useEffect(() => {
    if (!missing) return;
    let dead = false;
    // one lookup at a time, 4 s after Home opens, so the first seconds stay free for the dock and the list
    const timer = setTimeout(async () => {
      for (const full of missing.split('|')) {
        if (dead) return;
        try {
          const ref = await findArtist(full.split(',')[0]);
          if (ref && !dead) setRefs((m) => ({ ...m, [full]: ref }));
        } catch (e) {
          console.warn('[home:topArtists]', e);
        }
      }
    }, 4000);
    return () => {
      dead = true;
      clearTimeout(timer);
    };
  }, [missing]);
  if (!tops.length) return null;
  const withRef = async (full: string, run: (ref: ArtistRef) => void) => {
    const ref = refs[full] ?? (await findArtist(full.split(',')[0]).catch(() => null));
    // 09/12: this used to do nothing at all when the artist has no page (Follow and the card both looked dead)
    if (!ref) return sheet.toast(t('home.artistNotFound', { name: full.split(',')[0] }));
    if (!refs[full]) setRefs((m) => ({ ...m, [full]: ref }));
    run(ref);
  };
  return (
    <>
      <SectionTitle title={t('home.section.topArtists')} onPress={() => push({ type: 'section', section: 'topArtists' })} />
      <HRow>
        {tops.map((a) => {
          const name = a.artist.split(',')[0];
          const ref = refs[a.artist];
          const following = !!ref && isSaved('artist', ref.id);
          return (
            <ArtistCard
              key={a.artist}
              name={name}
              sub={t('home.artistPlays', { n: a.plays })}
              thumb={ref?.thumb ?? a.seed.thumb}
              following={following}
              followLabel={t('artist.follow')}
              followingLabel={t('artist.following')}
              onPress={() => withRef(a.artist, (r) => push({ type: 'artist', id: r.id, name, thumb: r.thumb }))}
              onFollow={() => withRef(a.artist, (r) => setSaved({ kind: 'artist', id: r.id, title: name, subtitle: '', thumb: r.thumb }, !isSaved('artist', r.id)))}
              onPlay={() => startMix(a.seed, t('home.mixTitle', { artist: name }))}
            />
          );
        })}
      </HRow>
    </>
  );
}

function PlaylistPicks({ side }: { side?: boolean }) {
  const { theme } = useTheme();
  const win = useWindowDimensions();
  const t = useT();
  const { push } = useNav();
  // Chưa có tài khoản nên chưa có playlist của người dùng khác: tạm lấy playlist nổi bật của YouTube Music
  const r = useRemote('picks', () => Promise.all([homeFeed().catch(() => []), explore().catch(() => [])]), true, 6 * 60 * 60 * 1000);
  const cards = useMemo(() => {
    const all = ((r.data ?? []) as Shelf[][]).flat().flatMap((s) => s.cards);
    const seen = new Set<string>();
    return all.filter((c: Card) => (c.kind === 'playlist' || c.kind === 'album') && !seen.has(c.id) && !!seen.add(c.id)).slice(0, 12);
  }, [r.data]);
  if (r.status === 'loading') return <Skeleton />;
  if (r.status === 'error') return <Failed onRetry={r.retry} />;
  if (!cards.length) return <Text style={{ color: theme.colors.textSecondary, fontSize: 14 }}>{t('home.picksEmpty')}</Text>;
  const open = (c: Card) => push({ type: 'collection', source: 'yt', kind: c.kind === 'album' ? 'album' : 'playlist', id: c.id, title: c.title, thumb: c.thumb });
  // Portrait (redesign 07/12): the top two side by side; the rest are on the Playlist picks page (···)
  if (side) {
    const w = Math.floor((win.width - PAD * 2 - 12) / 2);
    return (
      <View style={{ flexDirection: 'row', gap: 12 }}>
        {cards.slice(0, 2).map((c) => (
          <PickCard key={c.id} width={w} title={c.title} subtitle={c.subtitle} pill={t(c.kind === 'album' ? 'kind.album' : 'kind.playlist')} thumb={c.thumb} onPress={() => open(c)} />
        ))}
      </View>
    );
  }
  return (
    <>
      <Text style={{ color: theme.colors.textSecondary, fontSize: 13, marginTop: -6, marginBottom: 10 }}>
        {t('home.picksNote')}
      </Text>
      <HRow>
        {cards.map((c) => (
          <PickCard
            key={c.id}
            title={c.title}
            subtitle={c.subtitle}
            pill={t(c.kind === 'album' ? 'kind.album' : 'kind.playlist')}
            thumb={c.thumb}
            onPress={() => push({ type: 'collection', source: 'yt', kind: c.kind === 'album' ? 'album' : 'playlist', id: c.id, title: c.title, thumb: c.thumb })}
          />
        ))}
      </HRow>
    </>
  );
}

// ---------------------------------------------------------------------------
// Chỉnh Home: bật/tắt khối và đổi thứ tự
// ---------------------------------------------------------------------------
export function EditHome({ onClose, bare }: { onClose?: () => void; bare?: boolean /* inside a sheet that has its own title */ }) {
  const { theme, setHome } = useTheme();
  const t = useT();
  const { sections, hidden } = theme.home;
  const { text, textSecondary, accent, accentText, surface } = theme.colors;
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= sections.length) return;
    const next = [...sections];
    [next[i], next[j]] = [next[j], next[i]];
    setHome({ sections: next });
  };
  const toggle = (s: HomeSection, on: boolean) => setHome({ hidden: on ? hidden.filter((h) => h !== s) : [...hidden, s] });
  return (
    <View style={[styles.editBox, { backgroundColor: bare ? 'transparent' : surface }, bare && { paddingHorizontal: 20, paddingTop: 4, marginBottom: 8 } /* the custom sheet body has no padding of its own */]}>
      {!bare && (
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
        <Text style={{ flex: 1, color: text, fontSize: 17, fontWeight: '800' }}>{t('home.edit.title')}</Text>
        {onClose && (
          <Tap kind="button" radius={12} onPress={onClose} hitSlop={10}>
            <Text style={{ color: accentText, fontSize: 15, fontWeight: '700' }}>{t('common.done')}</Text>
          </Tap>
        )}
      </View>
      )}
      <Text style={{ color: textSecondary, fontSize: 13, marginBottom: 8 }}>{t('home.edit.hint')}</Text>
      {/* Bento (07/12): one tile per section, two a row. Tap a tile to show / hide it; the arrows move it earlier / later */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {sections.map((s, i) => {
          const on = !hidden.includes(s);
          const tileFill = theme.colors.glassTint === 'dark' || theme.colors.text.toUpperCase() === '#FFFFFF' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)';
          return (
            <Tap
              key={s}
              kind="card"
              radius={20}
              haptic="select"
              onPress={() => toggle(s, !on)}
              accessibilityRole="switch"
              accessibilityState={{ checked: on }}
              accessibilityLabel={t(`home.section.${s}`)}
              style={[styles.editTile, { backgroundColor: tileFill }, on && { borderWidth: 1.5, borderColor: accent }]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={on ? accentText : textSecondary} />
                <View style={{ flexDirection: 'row', gap: 2 }}>
                  <Tap kind="button" radius={12} onPress={() => move(i, -1)} hitSlop={6} disabled={i === 0} accessibilityLabel="move earlier" style={{ opacity: i === 0 ? 0.25 : 1, padding: 2 }}>
                    <Ionicons name="chevron-back" size={18} color={text} />
                  </Tap>
                  <Tap kind="button" radius={12} onPress={() => move(i, 1)} hitSlop={6} disabled={i === sections.length - 1} accessibilityLabel="move later" style={{ opacity: i === sections.length - 1 ? 0.25 : 1, padding: 2 }}>
                    <Ionicons name="chevron-forward" size={18} color={text} />
                  </Tap>
                </View>
              </View>
              <Text numberOfLines={2} style={{ color: on ? text : textSecondary, fontSize: 15, fontWeight: '700' }}>{t(`home.section.${s}`)}</Text>
            </Tap>
          );
        })}
      </View>
    </View>
  );
}

function greetingKey() {
  const h = new Date().getHours();
  if (h < 11) return 'home.greet.morning' as const;
  if (h < 14) return 'home.greet.noon' as const;
  if (h < 18) return 'home.greet.afternoon' as const;
  return 'home.greet.evening' as const;
}

// The Song sections as one memoised block (07/12 log: each Live / Song / Feed switch or return to Home re-rendered
// Home, and every section with it, 60–110 ms plus a ~110 ms native stall). With stable props it is skipped entirely
// when only the tab changes; each section still updates on its own data.
const SongSections = React.memo(function SongSections({ sections, landscape }: { sections: HomeSection[]; landscape: boolean }) {
  const t = useT();
  const { push } = useNav();
  const { theme } = useTheme();
  const one = (s: HomeSection) => {
    switch (s) {
      case 'myPlaylists':
        return <MyPlaylists row={!landscape} />;
      case 'recent':
        return <Recent list={landscape} />;
      case 'moments':
        return <MomentsSection Title={SectionTitle} />;
      case 'trending':
        return <Trending />;
      case 'topArtists':
        return <TopArtists />;
      case 'recommended':
        return (
          <>
            <SectionTitle title={t('home.section.recommended')} onPress={() => push({ type: 'section', section: 'forYou' })} />
            <Recommended />
          </>
        );
      case 'playlistPicks':
        return (
          <>
            <SectionTitle title={t('home.section.playlistPicks')} onPress={() => push({ type: 'section', section: 'picks' })} />
            <PlaylistPicks side={!landscape} />
          </>
        );
    }
  };
  return (
    <>
      {sections.map((s, i) => (
        <View key={s} style={{ marginTop: i === 0 ? 0 : 30 }}>
          {one(s)}
        </View>
      ))}
      {sections.length === 0 && <Text style={{ color: theme.colors.textSecondary, fontSize: 14 }}>{t('home.allHidden')}</Text>}
    </>
  );
});
const RoomsPanelMemo = React.memo(RoomsPanel);

export function HomeScreen() {
  const df = useDisplayFont();
  const { theme, landscape } = useTheme();
  const t = useT();
  const pad = useContentInsets();
  const { push } = useNav();
  const [tab, setTabState] = useState<HomeTab>(!ONLINE || lastHomeTab === 'rooms' ? 'forYou' : lastHomeTab);
  const builtTabs = useRef(new Set<string>()); // Home tabs already built: kept and only hidden when another is open (07/12)
  const tabChanged = useRef(false); // false until the first tab change, so opening the app does not slide
  const tabDir = useRef<1 | -1>(1); // which way the last tab change went, so the new content slides in from that side
  const switchedAt = useRef(0); // when the tab last changed: only rows that mount right then slide in
  // Song <-> Feed swap (08/12, Tyson's recording + log 17:11: the page cut over ~0.4 s after the bar, no motion).
  // Both pages stay built and are only shown / hidden, so nothing "enters" any more and the old slide never ran.
  // Now the page that comes on screen slides in from its side (UI thread). Slide only, never a fade: iOS Liquid
  // Glass does not redraw after its parent has been see-through (see the note on `enter` below).
  const [bubbleH, setBubbleH] = useState(BUBBLE_MIN); // Alex's bubble: the page keeps this much room under the header
  const swapX = useSharedValue(0); // sideways offset of the page under the bar while it comes in
  const reduceSwap = useReducedMotion();
  const setTab = (v: HomeTab) => {
    if (v === lastHomeTab) return;
    tabChanged.current = true;
    switchedAt.current = Date.now();
    tabDir.current = HOME_TABS.indexOf(v) >= HOME_TABS.indexOf(lastHomeTab) ? 1 : -1;
    lastHomeTab = v;
    setTabState(v);
  };
  const glassLayer = useGlassLayer();
  useLayoutEffect(() => {
    if (!tabChanged.current) return; // first show: no motion
    // the cards of both pages just changed place (one tucked away, one brought back): every glass looks right now
    // instead of at its next slow check (a still glass only looks every 8th frame), so no refraction is left behind
    if (glassLayer) glassLayer.wake.value = glassLayer.wake.value + 1;
    // runs after the new page is committed, so the fade starts once it is really there
    if (reduceSwap) return;
    swapX.value = tabDir.current * 48;
    swapX.value = withTiming(0, { duration: 240, easing: Easing.bezier(0.23, 1, 0.32, 1) });
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const swapStyle = useAnimatedStyle(() => ({ transform: [{ translateX: swapX.value }] }));
  // dock Apple Music: cuộn xuống thì thu dock, cuộn lên thì mở lại
  const homeY = useSharedValue(0);
  const dockScroll = useAnimatedScrollHandler((e) => {
    homeY.value = e.contentOffset.y;
  });
  useDockCollapse(homeY);
  const swAnchor = useSharedValue(0); // where the Live / Song / Feed bar's slot starts inside the scrolling content
  const listRef = useRef<any>(null); // the one portrait list (For You, Rooms and Community share it)
  useEffect(() => registerBenchScroll('home', (y) => listRef.current?.scrollToOffset?.({ offset: y, animated: false })), []); // Lab scroll benchmark
  // Another tab: the list goes back to the top, so the stored offset (and the small pill) reset too
  useEffect(() => {
    listRef.current?.scrollToOffset?.({ offset: 0, animated: false });
    homeY.value = 0;
  }, [tab, homeY]);
  // Home pressed again on the dock: scroll to the top and show the dock
  useEffect(
    () =>
      onHomeReselect(() => {
        log('ui', 'bấm Home lần nữa: cuộn về đầu');
        listRef.current?.scrollToOffset?.({ offset: 0, animated: true });
        setDockCollapsed(false);
      }),
    []
  );
  const offline = useOffline();
  const social = ONLINE && !offline; // Community / Rooms need the server and a connection
  // Top row (07/12): Donate on the left, Live / Song / Feed in the middle, the filter + avatar capsule on the right.
  // The capsule and the bar stay at the top while the page scrolls; the bar shrinks to a pill next to the capsule.
  // The capsule's three lines open "Edit Home" (show / hide and reorder sections; it left Settings)
  const { width: winW } = useWindowDimensions();
  const rowTop = pad.top + HEADER_GAP; // where the list's content starts (its top padding), = the top row
  const sheet = useHomeSheet();
  const openHomeFilter = () => sheet.openCustom({ title: t('home.edit.title'), icon: 'options-outline' }, () => <EditHome bare />);
  const homeFiltered = theme.home.hidden.length > 0;
  useRenderProbe('Home', { theme, landscape, t, pad, push, offline });
  // Xoay máy (dọc ⇄ ngang): bố cục Home đổi hẳn (một cột ⇄ hai cột) nên dựng lại từ đầu → trước đây các khối "nhảy" sang
  // chỗ mới. Giờ ngay sau khi xoay, từng khối nảy vào chỗ của mình, lần lượt cách nhau 45ms (~0,5 giây cả màn):
  // màn dọc trượt từ dưới lên, màn ngang cột trái trượt từ trái, cột phải từ phải. Mở app / đổi tab thì không chạy
  const prevLand = useRef(landscape);
  const rotatedAt = useRef(0);
  if (prevLand.current !== landscape) {
    prevLand.current = landscape;
    rotatedAt.current = Date.now();
  }
  const reducedMotion = useReducedMotion();
  const settling = !reducedMotion && Date.now() - rotatedAt.current < 900;
  // CHỈ trượt, không mờ dần: Liquid Glass của iOS không vẽ nếu được dựng lúc khung cha còn mờ (độ hiện ~0) và không tự vẽ lại
  // → bản trước dùng FadeIn… làm kính các ô ở Home mất hẳn sau khi xoay (ảnh 20/11 12:30)
  const enter = (i: number, from: 'up' | 'left' | 'right') => {
    if (!settling) return undefined;
    const dx = from === 'left' ? -60 : from === 'right' ? 60 : 0;
    const dy = from === 'up' ? 40 : 0;
    const delay = i * 45;
    return () => {
      'worklet';
      const cfg = { damping: 15, stiffness: 170, mass: 0.9 };
      return {
        initialValues: { transform: [{ translateX: dx }, { translateY: dy }] },
        animations: { transform: [{ translateX: withDelay(delay, withSpring(0, cfg)) }, { translateY: withDelay(delay, withSpring(0, cfg)) }] },
      };
    };
  };
  // Content under the bento when the tab changes: slides in from the side the tab sits on (slide only, no fade: the glass
  // theme does not draw a card built while its parent is transparent, see the note on `enter`). Reduced motion: plain fade.
  const switchEnter = () => {
    if (!tabChanged.current) return undefined;
    if (reducedMotion) return FadeIn.duration(160);
    const dx = tabDir.current * 48;
    return () => {
      'worklet';
      const ease = Easing.bezier(0.23, 1, 0.32, 1);
      return {
        initialValues: { transform: [{ translateX: dx }] },
        animations: { transform: [{ translateX: withTiming(0, { duration: 220, easing: ease }) }] },
      };
    };
  };
  // Offline: chỉ giữ các mục đọc được từ máy (playlist của mình, nghe gần đây), thêm "Nhạc đã tải" lên đầu
  const visible = theme.home.sections.filter((s) => !theme.home.hidden.includes(s) && (!offline || s === 'myPlaylists' || s === 'recent'));
  const visibleKey = visible.join(',');
  const visibleStable = useMemo(() => visible, [visibleKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const render = (s: HomeSection) => {
    switch (s) {
      case 'myPlaylists':
        return <MyPlaylists row={!landscape} />;
      case 'recent':
        return <Recent /* Home C sideways (10/12): a shelf on the wide right side, like upright */ />;
      case 'moments':
        return <MomentsSection Title={SectionTitle} />;
      case 'trending':
        return <Trending />;
      case 'topArtists':
        return <TopArtists />;
      case 'recommended':
        return (
          <>
            <SectionTitle title={t('home.section.recommended')} onPress={() => push({ type: 'section', section: 'forYou' })} />
            <Recommended />
          </>
        );
      case 'playlistPicks':
        return (
          <>
            <SectionTitle title={t('home.section.playlistPicks')} onPress={() => push({ type: 'section', section: 'picks' })} />
            <PlaylistPicks side={!landscape} />
          </>
        );
    }
  };

  // Portrait: the Live / Song / Feed bar floats over the list (HomeSwitcher); the header keeps an empty slot for it and
  // tells it where that slot is. Landscape: the bar sits in the left column like any other row
  const openSupport = useCallback(() => push({ type: 'support' }), [push]);
  const header = (from: 'up' | 'left') => (
    <Animated.View
      entering={enter(0, from)}
      style={{ marginBottom: 22 }}
      onLayout={(e) => {
        // portrait: the list's top padding comes before its header and is not counted in y
        if (!landscape) swAnchor.value = e.nativeEvent.layout.y + rowTop;
      }}
    >
      <HomeBento noGreeting greeting={t(greetingKey())} landscape={landscape} onDonate={SUPPORT_ON ? openSupport : undefined} fontStyle={df} />
      {/* room for Alex's speech bubble, which floats over this spot (AlexBubble below) */}
      {!landscape && <View style={{ height: bubbleH + 6 }} />}
      {social && landscape && (
        <View style={{ marginTop: 14 }}>
          <HomeSwitcher value={tab} onChange={setTab} floating={false} />
        </View>
      )}
    </Animated.View>
  );
  const community = tab === 'community' && social;
  const rooms = tab === 'rooms' && social;
  const blocks = (list: HomeSection[], from: 'up' | 'left' | 'right', first = 1) =>
    list.map((s, i) => (
      <Animated.View key={s} entering={enter(i + first, from)} style={{ marginTop: i === 0 ? 0 : 30 }}>
        {render(s)}
      </Animated.View>
    ));

  // Sideways = Home C (10/12): a fixed left column (Alex, the Live / Song / Feed bar, every playlist of mine as a list)
  // and the other sections scrolling on the right. Each side scrolls on its own
  if (landscape) {
    const rightList = visible.filter((s) => s !== 'myPlaylists');
    const mineShown = visible.includes('myPlaylists');
    return (
      <View style={{ flex: 1 }}>
      <SplitPane
        noEnter
        leftWidth={Math.round(Math.min(250, Math.max(210, winW * 0.26)))}
        divider
        left={
          <>
            {header('left')}
            {offline && <Downloaded />}
            {mineShown && <MyPlaylists side />}
          </>
        }
        right={
          <Animated.View key={tab} entering={switchEnter()} style={{ paddingTop: CLUSTER_H + 12 }}>
            {community ? <CommunityInline /> : rooms ? <RoomsPanel /> : blocks(rightList, 'right', 0)}
            {!community && !rooms && visible.length === 0 && <Text style={{ color: theme.colors.textSecondary, fontSize: 14 }}>{t('home.allHidden')}</Text>}
          </Animated.View>
        }
      />
      <TabHeader top={pad.top + 2} center={<View />} right={<StreakAvatar badge={false} />} />
      </View>
    );
  }

  // The one Live / Song / Feed bar (portrait, online only): rides with the list, sticks under the status bar, shrinks to
  // a pill while scrolling down (HomeSwitcher.tsx)
  const pill = !social ? null : (
    <HomeSwitcher
      value={tab}
      onChange={(v) => {
        log('ui', `thanh Live/Song/Feed: → ${v}`);
        setTab(v);
      }}
      y={homeY}
      anchor={swAnchor}
      stickTop={rowTop}
      slot={{ left: HEADER_SIDE, right: winW - HEADER_SIDE, center: winW / 2 }}
    />
  );

  // Portrait: ONE list for all three tabs, so the header (greeting + tab buttons) stays mounted and still while the tab
  // changes (05/12: Community used its own list, so the header was built again and slid in with it — the buttons glitched).
  // For You and Rooms sit under the header; Community's posts are the list's rows
  const forYouShown = !community && !rooms;
  const forYouBodyEl = (
    <View pointerEvents={forYouShown ? 'auto' : 'none'} accessibilityElementsHidden={!forYouShown} importantForAccessibility={forYouShown ? 'auto' : 'no-hide-descendants'} style={forYouShown ? undefined : TUCKED}>
    <Animated.View style={swapStyle}>
      {offline && (
        <View style={{ marginBottom: 30 }}>
          <Downloaded />
        </View>
      )}
      <SongSections sections={visibleStable} landscape={landscape} />
    </Animated.View>
    </View>
  );
  // 07/12: Song and Live stay built once opened and are only hidden, so switching back is instant (rebuilding Song's
  // sections took ~80 ms of React plus ~130 ms of native mounting on every switch, the "delay" Tyson felt)
  if (rooms) builtTabs.current.add('rooms');
  if (forYouShown) builtTabs.current.add('forYou');
  const body = (
    <>
      {builtTabs.current.has('rooms') && (
        <View style={{ display: rooms ? 'flex' : 'none' }}>
          <RoomsPanelMemo />
        </View>
      )}
      {builtTabs.current.has('forYou') && forYouBodyEl}
    </>
  );
  return (
    <View style={{ flex: 1 }}>
      <GlassScroll y={homeY}>
        <Prof id="Home.list">
          <HomeList header={header('up')} body={body} community={community} onScroll={dockScroll} listRef={listRef} swapStyle={swapStyle} />
        </Prof>
      </GlassScroll>
      {/* scroll-edge fade: above the list, under the switch and the header row */}
      <ScrollEdge y={homeY} top={rowTop} />
      <AlexBubble y={homeY} top={rowTop + SWITCH_H + 10} width={winW - 32} onHeight={setBubbleH} />
      <Prof id="Home.bar">{pill}</Prof>
      {/* 08/12 header: Alex left, the Song / Feed switch (pill above) centred, avatar with streak right */}
      <TabHeader top={rowTop + (SWITCH_H - HEADER_H) / 2} center={<View />} right={<StreakAvatar badge={false} />} />
    </View>
  );
}

const CHIP_R = 16;
// Bảng chọn nổi: hiện từ 95% + mờ → rõ (không mọc từ 0), đường cong ease-out mạnh, 160ms
const popIn = () => {
  'worklet';
  const ease = Easing.bezier(0.23, 1, 0.32, 1);
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.95 }] },
    animations: { opacity: withTiming(1, { duration: 160, easing: ease }), transform: [{ scale: withTiming(1, { duration: 160, easing: ease }) }] },
  };
};

const styles = StyleSheet.create({
  greeting: { flex: 1, fontSize: 26, fontWeight: '800' },
  donateBtn: { height: 38, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  editBtn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  moreBtn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  chipName: { fontSize: 13, fontWeight: '700' },
  chipSub: { fontSize: 11.5, marginTop: 1 },
  editBox: { borderRadius: 12, padding: 14, marginBottom: 24 },
  editTile: { flexBasis: '46%', flexGrow: 1, height: 96, borderRadius: 20, borderCurve: 'continuous', padding: 14, justifyContent: 'space-between' },
  editRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 8 },
  sectionTitle: { fontSize: 20, fontWeight: '800', flexShrink: 1 },
  // space-between + rowGap thay cho gap: 2 ô 48.8% luôn vừa một hàng ở mọi bề rộng (cột trái lúc ngang hẹp → trước đây rớt còn 1 cột)
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  bigItem: { width: '48.4%', marginBottom: 14 },
  bigCover: { width: '100%', aspectRatio: 1, borderRadius: 8 },
  // Ô playlist = tấm kính nhỏ (giống dock): ảnh bìa nằm lọt bên trong, cách mép kính 6px
  chipRow: { width: 160, marginVertical: 2 },
  chip: { width: '48.8%', height: 62, borderRadius: CHIP_R, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', padding: 6 },
  chipWide: { width: '100%', height: 58 },
  chipCover: { width: 50, height: 50, borderRadius: CHIP_R - 6, borderCurve: 'continuous', overflow: 'hidden' },
  chipTitle: { flex: 1, marginHorizontal: 10, fontSize: 13, fontWeight: '700' },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 14 },
  staleDot: { position: 'absolute', top: 6, right: 6, width: 7, height: 7, borderRadius: 4 },
  regionBox: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  regionList: { position: 'absolute', top: '100%', left: 0, marginTop: 6, minWidth: 190, borderRadius: 14, borderCurve: 'continuous', paddingVertical: 4, transformOrigin: 'left top' },
  regionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, height: 44, borderRadius: 11, marginTop: 4 },
  regionPop: { position: 'absolute', padding: 8, borderRadius: 16, borderCurve: 'continuous' },
  regionSearch: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 11, paddingHorizontal: 10 },
  trendHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', rowGap: 10, columnGap: 8, marginBottom: 12 },
  trendBlock: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 14, paddingRight: 10, paddingVertical: 8, borderRadius: 16 },
  rankRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  rankThumb: { width: 46, height: 46, borderRadius: 4 },
  popBox: { alignItems: 'center', justifyContent: 'center' },
});

// the page's refraction layer (Skia: never loaded on web, same guard as App.tsx)
const useGlassLayer: () => { wake: { value: number } } | null =
  Platform.OS === 'web' ? () => null : require('../components/glass/GlassLayer').useGlassLayer;
const KEEP_POSTS = 4; // posts that stay built (hidden) while Song is showing: what fills the first screen of Feed
const noRefresh = () => {};
// How Home hides the page that is not chosen (Song or Feed), 08/12. NOT display: none any more.
// Log 17:22: every switch still froze the screen ~140 ms about 0.1 s after the tap, although React now only flips a
// style. Cause (expo-image, ImageView.swift): an image view reloads its picture whenever its size goes from empty to
// not empty — and display: none gives every view under it an empty size. So each time Song came back, all of its
// ~50 covers (several of them blurred) were loaded, processed and cross-faded again on the main thread.
// Hidden content now keeps its size: its wrapper takes no room (height 0, clipped) and is pushed far off screen,
// so nothing is drawn, glass does not refract there, and no image notices anything.
const TUCKED = { height: 0, overflow: 'hidden', transform: [{ translateX: 20000 }] } as const;
// Portrait Home list: the header (greeting + tab buttons) on top, then For You / Rooms (`body`), or Community's posts as
// rows. Posts load the first time Community opens and stay while other tabs show. Pull to refresh and older posts on
// Community only
function HomeList({
  header, body, community, onScroll, listRef, swapStyle,
}: {
  header: React.ReactNode;
  body: React.ReactNode;
  community: boolean;
  onScroll: ReturnType<typeof useAnimatedScrollHandler>;
  listRef?: React.Ref<any>;
  swapStyle: any; // the slide shared by everything under the bar (HomeScreen: Song <-> Feed swap)
}) {
  const { theme } = useTheme();
  const pad = useContentInsets();
  // 07/12: once Feed has been opened its posts and follow row stay built and are only hidden on Song / Live, so
  // switching back does not build them again (that was most of the lag between the bar and the page)
  const feedBuilt = useRef(false);
  if (community) feedBuilt.current = true;
  const { posts, error, refreshing, more, refresh, loadMore } = useFeed(20, feedBuilt.current);
  const { accent, accentText } = theme.colors;
  const allRows = feedBuilt.current ? (posts ?? []) : [];
  // On Song the hidden posts take no room (height 0), so the list believed its screen was empty and kept building more
  // and more posts under the Song page — 5 to 9 new posts mounted during every switch to Song (log 08/12 17:33), right
  // while the page was sliding in. On Song the list now only keeps the first few posts (already built, hidden); the
  // rest come back, below the fold, when Feed is opened again.
  const kept = useMemo(() => allRows.slice(0, KEEP_POSTS), [allRows]);
  const rows = community ? allRows : kept;
  const refreshFeed = useCallback(() => refresh(true), [refresh]);
  const hide = community ? undefined : TUCKED; // see TUCKED: hidden, but never an empty size
  // a stable renderItem: with an inline one every visible post was drawn again on each tab switch (08/12 log)
  const renderPost = useCallback(
    ({ item }: { item: Post }) => (
      // every row follows the page's swap slide; nothing here changes between renders, so posts are not drawn again
      <View pointerEvents={hide ? 'none' : 'auto'} accessibilityElementsHidden={!!hide} importantForAccessibility={hide ? 'no-hide-descendants' : 'auto'} style={hide}>
        <Animated.View style={swapStyle}>
          <Prof id="Home.post">
            <LoopPost post={item} />
          </Prof>
        </Animated.View>
      </View>
    ),
    [hide, swapStyle]
  );
  return (
    <Animated.FlatList
      ref={listRef}
      data={rows}
      keyExtractor={feedKey}
      onScroll={onScroll}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      onEndReached={community ? loadMore : undefined}
      onEndReachedThreshold={0.6}
      // feed posts are heavy (big cover, comments): mount a few at a time so switching to Feed doesn't stall (07/12 log)
      initialNumToRender={3}
      maxToRenderPerBatch={3}
      windowSize={7}
      // ALWAYS present (log 08/12 17:11: every Song <-> Feed switch built the header, the Song sections and all posts
      // again, 80-200 ms of JS plus a 130-200 ms stall). On iOS the refresh control is a child of the scroll view next
      // to the content; adding / removing it moved the content to another child slot, so React threw the whole list
      // content away and mounted it again. On Song it stays, invisible and doing nothing.
      refreshControl={
        <RefreshControl
          refreshing={community && refreshing}
          onRefresh={community ? refreshFeed : noRefresh}
          tintColor={community ? accent : 'transparent'}
          colors={[community ? accent : 'transparent']}
          progressBackgroundColor={community ? undefined : 'transparent'}
          enabled={community}
        />
      }
      contentContainerStyle={{ paddingTop: pad.top + HEADER_GAP, paddingBottom: pad.bottom + pad.endPadding, paddingLeft: pad.left + PAD, paddingRight: pad.right + PAD }}
      ListHeaderComponent={
        <>
          <Prof id="Home.header">{header}</Prof>
          <Prof id="Home.song+live">{body}</Prof>
          {feedBuilt.current && (
            <View pointerEvents={hide ? 'none' : 'auto'} accessibilityElementsHidden={!!hide} importantForAccessibility={hide ? 'no-hide-descendants' : 'auto'} style={hide}>
              <Animated.View style={swapStyle}>
                <Prof id="Home.followRow">
                  <FollowRow />
                </Prof>
              </Animated.View>
            </View>
          )}
        </>
      }
      ListEmptyComponent={community ? <CommunityEmpty posts={posts} error={error} refresh={() => refresh()} /> : undefined}
      ListFooterComponent={community && posts?.length && more ? <ActivityIndicator color={accentText} style={{ marginVertical: 16 }} /> : undefined}
      renderItem={renderPost}
    />
  );
}
