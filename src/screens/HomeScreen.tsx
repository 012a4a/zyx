import { useRenderProbe } from '../components/JankMonitor';
import { EdgeFade } from '../components/kit/EdgeFade';
import { GlassScroll } from '../components/glass/scrollContext';
import { SplitPane } from '../components/SplitPane';
import { GlassFill, glassShadow } from '../components/Glass';
import { Tap } from '../components/Tap';
import { artistRefKey, ArtistRef, explore, findArtist, homeFeed, useRemote } from '../data/homeData';
import { HomeBento } from '../components/HomeBento';
import { MomentsSection } from '../components/MomentsSection';
import { MediaCard } from '../components/kit/MediaCard';
import { RecentCard } from '../components/kit/RecentCard';
import { ArtistCard } from '../components/kit/ArtistCard';
import { HeroPager } from '../components/kit/HeroPager';
import { PickCard } from '../components/kit/PickCard';
import { CardDeck } from '../components/kit/CardDeck';

import { CLUSTER_H } from '../components/TopCluster';
import { HEADER_GAP, HEADER_H, ScrollEdge, TabHeader } from '../components/TabHeader';
import { StreakAvatar } from '../components/StreakAvatar';
import { useActionSheet as useHomeSheet } from '../components/ActionSheet';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../components/T';
import Animated, { useAnimatedScrollHandler, useReducedMotion, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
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
import { toTrack } from '../music/lazy';
import type { Card, Shelf } from '../music/ytmusic';
import type { HomeSection } from '../theme/types';
import { useT } from '../i18n';
import { SmartImage } from '../components/Cover';
import { checkNetwork, useOffline } from '../data/net';
import { cacheGet, createPlaylist, getDownloadedTracks, getLikedIds, getPlaylists, getRecent, getTopArtists, getTopTracks, isSaved, setSaved, useDbVersion } from '../data/db';
import { useDisplayFont } from '../theme/fonts';
import { useOpenContext } from './openContext';
import { popMode, popThumb } from '../theme/pop';

const PAD = 16;
type ScrollViewRef = React.ComponentRef<typeof ScrollView>;
const CARD = 148;
// room around a sideways row for the cards' shadows (see HRow)
const ROW_BLEED_TOP = 10;
const ROW_BLEED_BOTTOM = 28;


// ---------------------------------------------------------------------------
// UI components
// ---------------------------------------------------------------------------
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
  // load failed: check if it's because we're offline (offline says so clearly, and reloads by itself when back online)
  useEffect(() => {
    checkNetwork();
  }, []);
  return (
    <Tap kind="button" radius={12} onPress={onRetry} style={{ paddingVertical: 10 }}>
      <Text style={{ color: theme.colors.textSecondary, fontSize: 14 }}>{offline ? t('offline.section') : text ?? t('common.loadFailed')}</Text>
    </Tap>
  );
}

// Offline: the "Downloaded" item shows at the top of Home — tap to play straight from the files on the device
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
// Blocks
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

// list: landscape — stacked vertically as cells like "My playlists" instead of a horizontal scroll row
// The list STAYS PUT while using the app: tapping an old item (moved to the top in the data) doesn't
// reorder the row or jump it back to the start. It only refreshes with the ↻ button next to the title, or on next launch.
// When new items aren't shown yet, the ↻ button lights up in the accent
function Recent({ list }: { list?: boolean }) {
  const { theme } = useTheme();
  const t = useT();
  const dbv = useDbVersion();
  const [ver, setVer] = useState(0);
  const items = useMemo(() => getRecent(12), [ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useMemo(() => getRecent(12), [dbv]);
  // No items yet: show as soon as there are some (no ↻ tap needed the first time)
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
  // Landscape: big covers, 2 columns, flowing down (like the Library grid)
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
              // Image sharp at the big cell size (the small row image scaled up is blurry)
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

// Seas: the Trending slot shows the songs played most on this phone this month (Trending came from ZYX's server)
function Trending() {
  const { theme } = useTheme();
  const t = useT();
  const openArtist = useOpenArtist();
  const { track, playTrack } = usePlayerPick('track', 'playTrack');
  const songMenu = useSongMenu();
  const dbv = useDbVersion();
  const top = useMemo(() => getTopTracks(30, 10), [dbv]);
  const list = useMemo(() => top.map((x) => x.track), [top]);
  const ctx = { kind: 'chart' as const, id: 'chart', title: t('home.topSongsTitle') };
  return (
    <View>
      <SectionTitle title={t('home.section.trending')} />
      {!top.length && <Text style={{ color: theme.colors.textSecondary, fontSize: 14 }}>{t('home.topSongsEmpty')}</Text>}
      {top.length > 0 && (
        <HRow>
          {top.map(({ track: s }, i) => (
            <MediaCard
              key={s.id}
              testID={`top-${i}`}
              title={s.title}
              top={s.artist}
              playing={s.id === track.id}
              count={`#${i + 1}`}
              thumb={s.thumb}
              onPress={() => playTrack(s, list, ctx)}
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
  // No listening history yet: use YouTube Music's general suggestions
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
  // No other users' playlists: use YouTube Music's featured playlists instead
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
// Edit Home: toggle blocks and reorder them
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

export function HomeScreen() {
  const df = useDisplayFont();
  const { theme, landscape } = useTheme();
  const t = useT();
  const pad = useContentInsets();
  const { push } = useNav();
  // Apple Music dock: scroll down collapses it, scroll up opens it again
  const homeY = useSharedValue(0);
  const dockScroll = useAnimatedScrollHandler((e) => {
    homeY.value = e.contentOffset.y;
  });
  useDockCollapse(homeY);
  const listRef = useRef<any>(null); // the portrait list
  // Home pressed again on the dock: scroll to the top and show the dock
  useEffect(
    () =>
      onHomeReselect(() => {
        log('ui', 'tapped Home again: scrolled to the top');
        listRef.current?.scrollToOffset?.({ offset: 0, animated: true });
        setDockCollapsed(false);
      }),
    []
  );
  const offline = useOffline();
  // Top row: the avatar capsule on the right, staying at the top while the page scrolls
  const { width: winW } = useWindowDimensions();
  const rowTop = pad.top + HEADER_GAP; // where the list's content starts (its top padding), = the top row
  const sheet = useHomeSheet();
  useRenderProbe('Home', { theme, landscape, t, pad, push, offline });
  // Rotating (portrait ⇄ landscape): Home's layout changes completely (one column ⇄ two) so it's rebuilt → blocks used to "jump" to
  // their new spot. Now right after rotating, each block springs into place, staggered 45 ms (~0.5 s for the screen):
  // portrait slides up from below, landscape left column from the left, right column from the right. Not on app open / tab change
  const prevLand = useRef(landscape);
  const rotatedAt = useRef(0);
  if (prevLand.current !== landscape) {
    prevLand.current = landscape;
    rotatedAt.current = Date.now();
  }
  const reducedMotion = useReducedMotion();
  const settling = !reducedMotion && Date.now() - rotatedAt.current < 900;
  // ONLY slides, no fade: iOS Liquid Glass doesn't draw if built while its parent is still faded (opacity ~0) and doesn't redraw itself
  // → the earlier FadeIn… version made the Home cell glass disappear after rotating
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
  // Offline: only keep items readable from the device (my playlists, recently played), add "Downloaded" at the top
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

  const header = (from: 'up' | 'left') => (
    <Animated.View entering={enter(0, from)} style={{ marginBottom: 22 }}>
      <HomeBento noGreeting greeting={t(greetingKey())} landscape={landscape} fontStyle={df} />
      {!landscape && <View style={{ height: 10 }} />}
    </Animated.View>
  );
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
          <Animated.View style={{ paddingTop: CLUSTER_H + 12 }}>
            {blocks(rightList, 'right', 0)}
            {visible.length === 0 && <Text style={{ color: theme.colors.textSecondary, fontSize: 14 }}>{t('home.allHidden')}</Text>}
          </Animated.View>
        }
      />
      <TabHeader top={pad.top + 2} center={<View />} right={<StreakAvatar badge={false} />} />
      </View>
    );
  }

  const body = (
    <>
      {offline && (
        <View style={{ marginBottom: 30 }}>
          <Downloaded />
        </View>
      )}
      <SongSections sections={visibleStable} landscape={landscape} />
    </>
  );
  return (
    <View style={{ flex: 1 }}>
      <GlassScroll y={homeY}>
        <Prof id="Home.list">
          <HomeList header={header('up')} body={body} onScroll={dockScroll} listRef={listRef} />
        </Prof>
      </GlassScroll>
      {/* scroll-edge fade: above the list, under the switch and the header row */}
      <ScrollEdge y={homeY} top={rowTop} />
      <TabHeader top={rowTop + (52 - HEADER_H) / 2} center={<View />} right={<StreakAvatar badge={false} />} />
    </View>
  );
}

const CHIP_R = 16;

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
  // space-between + rowGap instead of gap: 2 cells of 48.8% always fit one row at any width (narrow left column in landscape → used to drop to 1 column)
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  bigItem: { width: '48.4%', marginBottom: 14 },
  bigCover: { width: '100%', aspectRatio: 1, borderRadius: 8 },
  // Playlist cell = a small glass tile (like the dock): cover sits inside, 6px from the glass edge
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

// Portrait Home list: the header (greeting) on top, then the sections (`body`)
function HomeList({
  header, body, onScroll, listRef,
}: {
  header: React.ReactNode;
  body: React.ReactNode;
  onScroll: ReturnType<typeof useAnimatedScrollHandler>;
  listRef?: React.Ref<any>;
}) {
  const pad = useContentInsets();
  return (
    <Animated.FlatList
      ref={listRef}
      data={NO_ROWS}
      renderItem={noRow}
      onScroll={onScroll}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingTop: pad.top + HEADER_GAP, paddingBottom: pad.bottom + pad.endPadding, paddingLeft: pad.left + PAD, paddingRight: pad.right + PAD }}
      ListHeaderComponent={
        <>
          <Prof id="Home.header">{header}</Prof>
          <Prof id="Home.sections">{body}</Prof>
        </>
      }
    />
  );
}
const NO_ROWS: never[] = [];
const noRow = () => null;
