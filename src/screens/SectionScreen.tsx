// A Home block's own page, opened by the "···" next to the block's title (Home redesign 07/12, approved board
// "More"). Every section has the same shape:
//  - top bar: back, the section's name; Trending also has the country button at the right and Week / Month / Year
//    in the middle under it
//  - the #1 as a big hero card (a sticker, the name, a strip of the next four covers, two buttons)
//  - #2–#8 in a two-column grid, and in the 9th place a "···" tile that opens the rest as a card deck starting at #9.
//    The deck's left end stops at #9, the right keeps going; it is fed 8 at a time and only draws 5 cards.
//  - suggestions under it: 4 at first, Show more adds 4 (up to 16), Show less goes back to 4
// Each section builds the same `Model` from its own data; the page only draws it.
import React, { useEffect, useMemo, useState } from 'react';
import { landDockStrip } from '../components/layout';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useScreenSize } from '../components/ScreenSize';
import { ActivityIndicator, PixelRatio, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/T';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useT } from '../i18n';
import { SectionKind, SectionPage, useNav } from '../nav/Nav';
import { useAnimatedBack } from '../nav/SwipeBack';
import { useContentInsets } from '../components/FloatingDock';
import { usePlayerPick } from '../player/PlayerProvider';
import { SmartImage } from '../components/Cover';
import { Tap } from '../components/Tap';
import { FrostFill } from '../components/kit/FrostFill';
import { GlassFill } from '../components/Glass';
import { CardDeck, DeckItem } from '../components/kit/CardDeck';
import { coverEdge, onImagePill, onImageText } from '../components/kit/pill';
import { popMode } from '../theme/pop';
import { isMat, matChip } from '../theme/skin';
import { useDisplayFont } from '../theme/fonts';
import { cacheGet, getTopArtists, isSaved, setSaved, useDbVersion } from '../data/db';
import { artistRefKey, ArtistRef, explore, findArtist, homeFeed, loadTrending, once, useRemote } from '../data/homeData';
import { musicSupported, toTrack, ytmusic } from '../music/lazy';
import type { Card, Shelf } from '../music/ytmusic';
import type { Track } from '../data/mock';
import type { TrendingRange } from '../theme/types';
import { useOpenContext } from './openContext';

const PAD = 16;
const PAGE = 8; // the deck is fed this many at a time
const LIKES_STEP = 4;
const LIKES_MAX = 16;

type Item = { key: string; title: string; sub: string; thumb?: string; round?: boolean; song?: boolean; onPress: () => void };
type Like = { key: string; title: string; sub: string; why: string; thumb?: string; round?: boolean; icon: 'play' | 'chevron-forward'; onPress: () => void };
type Btn = { label: string; icon?: keyof typeof Ionicons.glyphMap; onPress: () => void };
type Model = {
  title: string;
  intro?: string;
  status: 'loading' | 'error' | 'done';
  retry?: () => void;
  items: Item[];
  heroLabel: string;
  heroSub: string;
  main: Btn;
  second: Btn;
  grid: string;
  more: string;
  likeTitle: string;
  likeIntro: string;
  likes: Like[] | null; // null = still loading
  round?: boolean;
};

export function SectionScreen({ page }: { page: SectionPage }) {
  const { theme } = useTheme();
  const t = useT();
  const insets = useContentInsets();
  const { pop } = useNav();
  const goBack = useAnimatedBack() ?? pop;
  const df = useDisplayFont();
  const m = useSection(page.section);
  const { text, textSecondary, bg } = theme.colors;
  const [deck, setDeck] = useState(false);
  const [loaded, setLoaded] = useState(PAGE);
  const [loadingMore, setLoadingMore] = useState(false);
  const [playingKey, setPlayingKey] = useState<string | undefined>();
  const [likeN, setLikeN] = useState(LIKES_STEP);
  const rest = m.items.slice(8);
  const deckItems = rest.slice(0, loaded);
  const isPop = popMode.on;

  const topH = insets.top + 62;
  const { width: pageW, height: pageH } = useScreenSize();
  const landscape = pageW > pageH;
  // sideways the top fade reaches under the notch strip and the dock column too, so it has no hard edge (10/12)
  const safe = useSafeAreaInsets();
  const leftW = Math.round(Math.min(380, Math.max(300, pageW * 0.44)));
  const heroH = Math.max(240, pageH - topH - insets.bottom - 24);
  return (
    <View style={StyleSheet.absoluteFill}>
      {landscape ? (
        // Sideways (10/12): the #1 card on the left at the screen's height, the rest of the list scrolling on the right
        <View style={{ flex: 1, flexDirection: 'row', gap: 20, paddingHorizontal: PAD }}>
          <ScrollView style={{ width: leftW, flexGrow: 0 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: topH + 4, paddingBottom: insets.bottom + insets.endPadding + 16 }}>
        {page.section === 'trending' ? <RangeChips /> : !!m.intro && <Text style={[styles.intro, { color: textSecondary }]}>{m.intro}</Text>}
        {m.status === 'loading' && !m.items.length && <ActivityIndicator color={theme.colors.accentText} style={{ marginTop: 60 }} />}
        {m.status === 'error' && !m.items.length && (
          <Tap kind="button" radius={12} onPress={() => m.retry?.()} style={{ paddingVertical: 20, alignItems: 'center' }}>
            <Text style={{ color: textSecondary }}>{t('common.loadFailed')}</Text>
          </Tap>
        )}
        {m.status === 'done' && !m.items.length && <Text style={[styles.intro, { color: textSecondary, marginTop: 30 }]}>{t('sec.empty')}</Text>}
            {!!m.items.length && <Hero m={m} height={heroH} />}
          </ScrollView>
          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: topH - 18, paddingBottom: insets.bottom + insets.endPadding + 24 }}>
        {m.items.length > 1 && (
          <>
            <Text style={[styles.h2, { color: text }, df]}>{m.grid}</Text>
            <View style={styles.grid}>
              {m.items.slice(1, 8).map((it, i) => (
                <GridTile key={it.key} item={it} rank={i + 2} />
              ))}
              {rest.length > 0 && (
                <MoreTile
                  label={m.more}
                  faces={rest.slice(0, 3).map((x) => x.thumb)}
                  round={m.round}
                  onPress={() => {
                    setLoaded(PAGE);
                    setPlayingKey(undefined);
                    setDeck(true);
                  }}
                />
              )}
            </View>
          </>
        )}
        {m.items.length > 0 && m.likes !== null && m.likes.length > 0 && (
          <>
            <Text style={[styles.h2, { color: text, marginTop: 26, marginBottom: 4 }, df]}>{m.likeTitle}</Text>
            <Text style={[styles.intro, { color: textSecondary }]}>{m.likeIntro}</Text>
            <View style={{ gap: 10 }}>
              {m.likes.slice(0, likeN).map((l) => (
                <LikeRow key={l.key} like={l} />
              ))}
            </View>
            <View style={styles.likeBtns}>
              {likeN < Math.min(LIKES_MAX, m.likes.length) && <PillButton label={t('sec.showMore')} onPress={() => setLikeN((n) => Math.min(LIKES_MAX, n + LIKES_STEP))} />}
              {likeN > LIKES_STEP && <PillButton label={t('sec.showLess')} onPress={() => setLikeN(LIKES_STEP)} />}
            </View>
          </>
        )}
        {m.items.length > 0 && m.likes === null && <ActivityIndicator color={textSecondary} style={{ marginTop: 26 }} />}
          </ScrollView>
        </View>
      ) : (
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: topH + 8, paddingHorizontal: PAD, paddingBottom: insets.bottom + insets.endPadding + 24 }}>
        {page.section === 'trending' ? <RangeChips /> : !!m.intro && <Text style={[styles.intro, { color: textSecondary }]}>{m.intro}</Text>}
        {m.status === 'loading' && !m.items.length && <ActivityIndicator color={theme.colors.accentText} style={{ marginTop: 60 }} />}
        {m.status === 'error' && !m.items.length && (
          <Tap kind="button" radius={12} onPress={() => m.retry?.()} style={{ paddingVertical: 20, alignItems: 'center' }}>
            <Text style={{ color: textSecondary }}>{t('common.loadFailed')}</Text>
          </Tap>
        )}
        {m.status === 'done' && !m.items.length && <Text style={[styles.intro, { color: textSecondary, marginTop: 30 }]}>{t('sec.empty')}</Text>}
        {!!m.items.length && <Hero m={m} />}
        {m.items.length > 1 && (
          <>
            <Text style={[styles.h2, { color: text }, df]}>{m.grid}</Text>
            <View style={styles.grid}>
              {m.items.slice(1, 8).map((it, i) => (
                <GridTile key={it.key} item={it} rank={i + 2} />
              ))}
              {rest.length > 0 && (
                <MoreTile
                  label={m.more}
                  faces={rest.slice(0, 3).map((x) => x.thumb)}
                  round={m.round}
                  onPress={() => {
                    setLoaded(PAGE);
                    setPlayingKey(undefined);
                    setDeck(true);
                  }}
                />
              )}
            </View>
          </>
        )}
        {m.items.length > 0 && m.likes !== null && m.likes.length > 0 && (
          <>
            <Text style={[styles.h2, { color: text, marginTop: 26, marginBottom: 4 }, df]}>{m.likeTitle}</Text>
            <Text style={[styles.intro, { color: textSecondary }]}>{m.likeIntro}</Text>
            <View style={{ gap: 10 }}>
              {m.likes.slice(0, likeN).map((l) => (
                <LikeRow key={l.key} like={l} />
              ))}
            </View>
            <View style={styles.likeBtns}>
              {likeN < Math.min(LIKES_MAX, m.likes.length) && <PillButton label={t('sec.showMore')} onPress={() => setLikeN((n) => Math.min(LIKES_MAX, n + LIKES_STEP))} />}
              {likeN > LIKES_STEP && <PillButton label={t('sec.showLess')} onPress={() => setLikeN(LIKES_STEP)} />}
            </View>
          </>
        )}
        {m.items.length > 0 && m.likes === null && <ActivityIndicator color={textSecondary} style={{ marginTop: 26 }} />}
      </ScrollView>
      )}

      {/* top bar over a fade of the page colour, so the list scrolls away under it */}
      <LinearGradient pointerEvents="none" colors={[bg, bg + (isPop ? 'EE' : 'CC'), bg + '00']} locations={[0, 0.6, 1]} style={[styles.topFade, { height: topH + 40 }, landscape && { left: -safe.left, right: -(safe.right + landDockStrip(theme.dock.mode) + theme.dock.style.margin * 2) }]} />
      <View style={[styles.topBar, { top: insets.top + 8 }]}>
        <RoundGlass onPress={goBack} label={t('common.back')}>
          <Ionicons name="chevron-back" size={20} color={text} />
        </RoundGlass>
        <Text numberOfLines={1} style={[styles.title, { color: text }, df]}>{m.title}</Text>
        {/* 09/12: no region button — Trending follows the country picked in the account panel (data/country.ts) */}
      </View>

      <CardDeck
        open={deck}
        onClose={() => setDeck(false)}
        title={m.more}
        meta={t('deck.fromRank', { n: 9 })}
        hint={t(rest[0]?.song ? 'deck.hintPlay' : 'deck.hintOpen')}
        closeLabel={t('common.close')}
        loadingLabel={t('deck.loadingMore')}
        playingKey={playingKey}
        playingLabel={t('queue.nowPlaying')}
        items={deckItems.map<DeckItem>((it, i) => ({ key: it.key, title: it.title, sub: it.sub, thumb: it.thumb, rank: i + 9, round: it.round }))}
        lazy={{
          more: loaded < rest.length,
          loading: loadingMore,
          // everything a section shows is already on the phone; the deck still takes it a page at a time so a long
          // list never builds more than it draws
          onNeedMore: () => {
            setLoadingMore(true);
            setTimeout(() => {
              setLoaded((n) => n + PAGE);
              setLoadingMore(false);
            }, 120);
          },
        }}
        onPick={(i) => {
          const it = deckItems[i];
          if (!it) return;
          if (it.song) setPlayingKey(it.key);
          else setDeck(false);
          it.onPress();
        }}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------
function RoundGlass({ children, onPress, label, style }: { children: React.ReactNode; onPress: () => void; label: string; style?: object }) {
  return (
    <Tap kind="button" radius={21} shadow="fill" onPress={onPress} hitSlop={8} accessibilityLabel={label} style={[styles.round, style]}>
      {(p) => (
        <>
          {/* 11/12 (Tyson): light frost (was glass) */}
          <FrostFill radius={21} />
          {children}
        </>
      )}
    </Tap>
  );
}

function PillButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap kind="button" radius={18} shadow="fill" onPress={onPress} style={styles.pillBtn}>
      {(p) => (
        <>
          <GlassFill radius={18} solid={0.4} slab press={p} />
          <Text style={{ color: theme.colors.text, fontSize: 12.5, fontWeight: '700' }}>{label}</Text>
        </>
      )}
    </Tap>
  );
}

function RangeChips() {
  const { theme, setHome } = useTheme();
  const t = useT();
  const range = theme.home.trendingRange;
  const { accent, onAccent, text, surface } = theme.colors;
  const pop = popMode.on;
  return (
    <View style={styles.ranges}>
      {(['week', 'month', 'year'] as TrendingRange[]).map((k) => {
        const on = k === range;
        return (
          <Tap
            key={k}
            kind="button"
            radius={17}
            haptic="select"
            onPress={() => setHome({ trendingRange: k })}
            style={[styles.range, { backgroundColor: on ? accent : surface }, pop && { borderWidth: 2, borderColor: popMode.ink }, matChip(on)]}
          >
            {isMat() && on && <Ionicons name="checkmark" size={14} color={text} />}
            <Text style={{ color: on ? (isMat() ? text : onAccent) : text, fontSize: 12.5, fontWeight: '700' }}>{t(`home.range.${k}`)}</Text>
          </Tap>
        );
      })}
    </View>
  );
}

function Hero({ m, height }: { m: Model; height?: number }) {
  const { theme } = useTheme();
  const pop = popMode.on;
  const first = m.items[0];
  const strip = m.items.slice(1, 5);
  const edge = coverEdge(30);
  const ink = popMode.ink;
  return (
    <Tap kind="card" radius={32} onPress={first.onPress} accessibilityLabel={first.title} style={[styles.hero, height ? { height } : null, edge]}>
      <View style={[StyleSheet.absoluteFill, { borderRadius: 32 - edge.borderWidth, overflow: 'hidden', backgroundColor: theme.colors.surface }]}>
        {first.thumb ? <SmartImage url={first.thumb} size={Math.round(400 * PixelRatio.get())} style={StyleSheet.absoluteFill} /> : null}
        <LinearGradient colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0.05)', 'rgba(0,0,0,0.6)']} locations={[0, 0.45, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
        <View style={[styles.sticker, pop && { borderWidth: 2, borderColor: ink }]} pointerEvents="none">
          <Text style={styles.stickerText}>{m.heroLabel}</Text>
        </View>
        <View style={styles.heroText} pointerEvents="none">
          <Text numberOfLines={2} style={styles.heroName}>{first.title}</Text>
          <Text numberOfLines={1} style={styles.heroSub}>{m.heroSub}</Text>
        </View>
        <View style={styles.strip} pointerEvents="none">
          {strip.map((s) => (
            <View key={s.key} style={[styles.stripCell, { borderRadius: m.round ? 42 : 16 }, pop ? { borderWidth: 2, borderColor: ink } : { boxShadow: '0px 4px 12px rgba(0,0,0,0.3)' }]}>
              <View style={[StyleSheet.absoluteFill, { borderRadius: m.round ? 42 : 14, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.12)' }]}>
                {s.thumb ? <SmartImage url={s.thumb} size={200} style={StyleSheet.absoluteFill} /> : null}
              </View>
            </View>
          ))}
        </View>
        <View style={styles.heroBtns}>
          <Tap kind="button" radius={20} onPress={m.main.onPress} style={[styles.heroMain, pop ? { backgroundColor: '#FFFFFF', borderWidth: 2.5, borderColor: ink } : { backgroundColor: 'rgba(255,255,255,0.92)' }]}>
            {m.main.icon && <Ionicons name={m.main.icon} size={14} color="#111111" />}
            <Text style={styles.heroMainText}>{m.main.label}</Text>
          </Tap>
          {/* 11/12 (Tyson): the second button is a dark frost on the photo; Pop keeps its white pill */}
          <Tap kind="button" radius={20} onPress={m.second.onPress} style={[styles.heroSecond, pop ? onImagePill() : { overflow: 'hidden' }]}>
            {!pop && <FrostFill radius={20} dark wash={0.2} />}
            {m.second.icon && <Ionicons name={m.second.icon} size={13} color={onImageText()} />}
            <Text style={{ color: onImageText(), fontSize: 13, fontWeight: '700' }}>{m.second.label}</Text>
          </Tap>
        </View>
      </View>
    </Tap>
  );
}

function GridTile({ item, rank }: { item: Item; rank: number }) {
  const { theme } = useTheme();
  const edge = coverEdge(24);
  return (
    <Tap kind="card" radius={24} onPress={item.onPress} accessibilityLabel={item.title} style={[styles.tile, edge]}>
      <View style={[StyleSheet.absoluteFill, { borderRadius: 24 - edge.borderWidth, overflow: 'hidden', backgroundColor: theme.colors.surface }]}>
        {item.thumb ? <SmartImage url={item.thumb} size={Math.round(200 * PixelRatio.get())} style={StyleSheet.absoluteFill} /> : null}
        <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.65)']} style={styles.tileFade} pointerEvents="none" />
        <View style={styles.tileText} pointerEvents="none">
          <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 11, opacity: 0.85 }}>
            <Text style={{ fontWeight: '700' }}>{`#${rank}`}</Text>
            {item.sub ? `  ${item.sub}` : ''}
          </Text>
          <Text numberOfLines={2} style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '800', lineHeight: 18.5 }}>{item.title}</Text>
        </View>
      </View>
    </Tap>
  );
}

function MoreTile({ label, faces, round, onPress }: { label: string; faces: (string | undefined)[]; round?: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  const pop = popMode.on;
  const ink = popMode.ink;
  return (
    <Tap
      kind="card"
      radius={24}
      onPress={onPress}
      accessibilityLabel={label}
      style={[styles.tile, styles.moreTile, pop ? { backgroundColor: '#FFFFFF', borderWidth: 2.5, borderStyle: 'dashed', borderColor: ink } : { backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1.5, borderStyle: 'dashed', borderColor: theme.colors.textSecondary + '66' }]}
    >
      <View style={{ flexDirection: 'row', paddingLeft: 14 }}>
        {faces.map((u, i) => (
          <View
            key={i}
            style={[
              styles.face,
              { borderRadius: round ? 23 : 14, transform: [{ rotate: `${(i - 1) * 8}deg` }], backgroundColor: theme.colors.surface },
              pop ? { borderWidth: 2, borderColor: ink } : { boxShadow: '0px 6px 14px rgba(0,0,0,0.4)' },
            ]}
          >
            {u ? <SmartImage url={u} size={140} style={[StyleSheet.absoluteFill, { borderRadius: round ? 21 : 12 }]} /> : null}
          </View>
        ))}
      </View>
      <Ionicons name="ellipsis-horizontal" size={28} color={theme.colors.text} />
      <Text style={{ color: theme.colors.text, fontSize: 12.5, fontWeight: '700', opacity: 0.75 }}>{label}</Text>
    </Tap>
  );
}

function LikeRow({ like }: { like: Like }) {
  const { theme } = useTheme();
  const pop = popMode.on;
  const { text, textSecondary, accent, accentText, onAccent } = theme.colors;
  return (
    <Tap kind="row" radius={20} shadow="fill" onPress={like.onPress} accessibilityLabel={like.title} style={styles.likeRow}>
      {(p) => (
        <>
          <GlassFill radius={20} solid={0.45} slab press={p} />
          <View style={[styles.likeThumb, { borderRadius: like.round ? 29 : 14, backgroundColor: theme.colors.surface }, pop && { borderWidth: 2, borderColor: popMode.ink }]}>
            {like.thumb ? <SmartImage url={like.thumb} size={160} style={StyleSheet.absoluteFill} /> : null}
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: text, fontSize: 15, fontWeight: '700' }}>{like.title}</Text>
            <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12 }}>{like.sub}</Text>
            <Text numberOfLines={1} style={{ color: accentText, fontSize: 11, fontWeight: '700', marginTop: 3 }}>{like.why}</Text>
          </View>
          <View style={[styles.likePlay, { backgroundColor: accent }, pop && { borderWidth: 2, borderColor: popMode.ink }]}>
            <Ionicons name={like.icon} size={15} color={onAccent} />
          </View>
        </>
      )}
    </Tap>
  );
}

// ---------------------------------------------------------------------------
// Data: one model per section
// ---------------------------------------------------------------------------
function useSection(kind: SectionKind): Model {
  // all four hooks run (rules of hooks); the ones not shown do no network work (`on` = false)
  const tr = useTrendingModel(kind === 'trending');
  const ar = useArtistsModel(kind === 'topArtists');
  const fy = useForYouModel(kind === 'forYou');
  const pk = usePicksModel(kind === 'picks');
  return kind === 'trending' ? tr : kind === 'topArtists' ? ar : kind === 'forYou' ? fy : pk;
}

const songItem = (s: Track, i: number, play: () => void): Item => ({ key: `${s.id}:${i}`, title: s.title, sub: s.artist, thumb: s.thumb, song: true, onPress: play });

function useTrendingModel(on: boolean): Model {
  const { theme } = useTheme();
  const t = useT();
  const { playTrack } = usePlayerPick('playTrack');
  const range = theme.home.trendingRange;
  const region = theme.home.trendingRegion;
  const key = `trending:${region}:${range}`;
  const r = useRemote(key, () => once(key, () => loadTrending(range, region)), on, 6 * 60 * 60 * 1000);
  const songs = r.data?.songs ?? [];
  const chartTitle = r.data ? r.data.title || t(range === 'month' ? 'home.topMonthSongs' : range === 'year' ? 'home.topYearSongs' : 'home.topWeekSongs') : '';
  const ctx = { kind: 'chart' as const, id: r.data?.playlistId ?? 'chart', title: chartTitle };
  const items = useMemo(() => songs.map((s, i) => songItem(s, i, () => playTrack(s, songs, ctx))), [songs]); // eslint-disable-line react-hooks/exhaustive-deps
  // You might like: songs YouTube Music plays after your top 3 artists' most played songs, minus what is already here
  const dbv = useDbVersion();
  const tops = useMemo(() => (on ? getTopArtists(30, 3) : []), [on, dbv]);
  const likeKey = `sec:likes:trending:${tops.map((a) => a.seed.id).join(',')}`;
  const likes = useRemote(
    likeKey,
    async () => {
      const out: { song: Track; why: string }[] = [];
      for (const a of tops) {
        const next = await ytmusic().getUpNext(a.seed.id).catch(() => []);
        for (const s of next.slice(1, 7)) out.push({ song: toTrack(s), why: a.artist.split(',')[0] });
      }
      return out;
    },
    on && tops.length > 0 && musicSupported,
    6 * 60 * 60 * 1000
  );
  const likeRows = useMemo<Like[] | null>(() => {
    if (!tops.length) return [];
    if (!likes.data) return likes.status === 'error' ? [] : null;
    const have = new Set(songs.map((s) => s.id));
    const seen = new Set<string>();
    const list = likes.data.filter((x) => !have.has(x.song.id) && !seen.has(x.song.id) && !!seen.add(x.song.id)).slice(0, LIKES_MAX);
    const tracks = list.map((x) => x.song);
    return list.map((x, i) => ({
      key: x.song.id, title: x.song.title, sub: x.song.artist, why: t('home.mixBecause', { artist: x.why }), thumb: x.song.thumb, icon: 'play',
      onPress: () => playTrack(tracks[i], tracks),
    }));
  }, [likes.data, likes.status, songs, tops.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    title: t('home.section.trending'),
    status: r.status,
    retry: r.retry,
    items,
    heroLabel: t('sec.trending.hero', { range: t(`sec.range.${range}`) }),
    heroSub: songs[0]?.artist ?? '',
    main: { label: t('sec.trending.play1'), icon: 'play', onPress: () => songs[0] && playTrack(songs[0], [songs[0]]) },
    second: { label: t('sec.trending.playAll', { n: songs.length }), icon: 'play', onPress: () => songs[0] && playTrack(songs[0], songs, ctx) },
    grid: t('sec.trending.grid'),
    more: t('sec.trending.more'),
    likeTitle: t('sec.trending.likeTitle'),
    likeIntro: t('sec.trending.likeIntro'),
    likes: likeRows,
  };
}

// The artist's YouTube Music page (id + photo) is looked up by name, a second after the page opens and one at a time,
// then kept in the cache (the same cache Home's Top artists uses)
function useArtistRefs(names: string[], on: boolean) {
  const [refs, setRefs] = useState<Record<string, ArtistRef>>(() => {
    const out: Record<string, ArtistRef> = {};
    for (const n of names) {
      const hit = cacheGet<ArtistRef>(artistRefKey(n));
      if (hit) out[n] = hit.value;
    }
    return out;
  });
  const missing = names.filter((n) => !refs[n]).slice(0, 12).join('|');
  useEffect(() => {
    if (!on || !missing) return;
    let dead = false;
    const timer = setTimeout(async () => {
      for (const n of missing.split('|')) {
        if (dead) return;
        const ref = await findArtist(n).catch(() => null);
        if (ref && !dead) setRefs((m) => ({ ...m, [n]: ref }));
      }
    }, 1000);
    return () => {
      dead = true;
      clearTimeout(timer);
    };
  }, [missing, on]);
  const withRef = async (name: string, run: (ref: ArtistRef) => void) => {
    const ref = refs[name] ?? (await findArtist(name).catch(() => null));
    if (!ref) return;
    if (!refs[name]) setRefs((m) => ({ ...m, [name]: ref }));
    run(ref);
  };
  return { refs, withRef };
}

function useArtistsModel(on: boolean): Model {
  const t = useT();
  const dbv = useDbVersion();
  const { push } = useNav();
  const { startMix } = useOpenContext();
  const tops = useMemo(() => (on ? getTopArtists(30, 60) : []), [on, dbv]);
  const names = useMemo(() => tops.map((a) => a.artist.split(',')[0]), [tops]);
  const { refs, withRef } = useArtistRefs(names, on);
  const items = tops.map<Item>((a, i) => {
    const name = names[i];
    return {
      key: a.artist, title: name, sub: t('home.artistPlays', { n: a.plays }), thumb: refs[name]?.thumb ?? a.seed.thumb, round: true,
      onPress: () => withRef(name, (r) => push({ type: 'artist', id: r.id, name, thumb: r.thumb })),
    };
  });
  const top = names[0];
  const topRef = top ? refs[top] : undefined;
  const following = !!topRef && isSaved('artist', topRef.id);
  // Artists you might like: the "Fans might also like" shelf of your top 3 artists' pages
  const refIds = names.slice(0, 3).map((n) => refs[n]?.id).filter(Boolean).join(',');
  const likes = useRemote(
    `sec:likes:artists:${refIds}`,
    async () => {
      const out: { card: Card; why: string }[] = [];
      for (const n of names.slice(0, 3)) {
        const ref = refs[n];
        if (!ref) continue;
        const page = await ytmusic().getArtist(ref.id).catch(() => null);
        for (const c of page?.shelves.flatMap((s: Shelf) => s.cards).filter((c: Card) => c.kind === 'artist').slice(0, 6) ?? []) out.push({ card: c, why: n });
      }
      return out;
    },
    on && !!refIds && musicSupported,
    24 * 60 * 60 * 1000
  );
  const mine = new Set(names.map((n) => n.toLowerCase()));
  const seen = new Set<string>();
  const likeRows: Like[] | null = !tops.length
    ? []
    : !likes.data
      ? likes.status === 'error' || !refIds ? (refIds ? [] : null) : null
      : likes.data
          .filter((x) => !mine.has(x.card.title.toLowerCase()) && !seen.has(x.card.id) && !!seen.add(x.card.id))
          .slice(0, LIKES_MAX)
          .map((x) => ({
            key: x.card.id, title: x.card.title, sub: t('kind.artist'), why: t('sec.artists.why', { artist: x.why }), thumb: x.card.thumb, round: true, icon: 'chevron-forward' as const,
            onPress: () => push({ type: 'artist', id: x.card.id, name: x.card.title, thumb: x.card.thumb }),
          }));
  return {
    title: t('home.section.topArtists'),
    intro: t('sec.artists.intro'),
    status: 'done',
    items,
    round: true,
    heroLabel: t('sec.artists.hero'),
    heroSub: tops[0] ? t('home.artistPlays', { n: tops[0].plays }) : '',
    main: {
      label: following ? t('artist.following') : t('artist.follow'),
      onPress: () => top && withRef(top, (r) => setSaved({ kind: 'artist', id: r.id, title: top, subtitle: '', thumb: r.thumb }, !isSaved('artist', r.id))),
    },
    second: { label: t('sec.playMix'), icon: 'play', onPress: () => tops[0] && startMix(tops[0].seed, t('home.mixTitle', { artist: top })) },
    grid: t('sec.artists.grid'),
    more: t('sec.artists.more'),
    likeTitle: t('sec.artists.likeTitle'),
    likeIntro: t('sec.artists.likeIntro'),
    likes: likeRows,
  };
}

function useForYouModel(on: boolean): Model {
  const t = useT();
  const dbv = useDbVersion();
  const { push } = useNav();
  const { startMix } = useOpenContext();
  const tops = useMemo(() => (on ? getTopArtists(30, 40) : []), [on, dbv]);
  const names = useMemo(() => tops.map((a) => a.artist.split(',')[0]), [tops]);
  const { withRef } = useArtistRefs(names.slice(0, 1), on);
  const items = tops.map<Item>((a, i) => ({
    key: a.artist, title: t('home.mixTitle', { artist: names[i] }), sub: t('home.mixBecause', { artist: names[i] }), thumb: a.seed.thumb, song: true,
    onPress: () => startMix(a.seed, t('home.mixTitle', { artist: names[i] })),
  }));
  // New mixes to try: songs from YouTube Music's home shelves by artists you don't play yet; a tap starts a mix
  const feed = useRemote('home', homeFeed, on, 3 * 60 * 60 * 1000);
  const mine = new Set(names.map((n) => n.toLowerCase()));
  const likeRows: Like[] | null = !feed.data
    ? feed.status === 'error' ? [] : null
    : (feed.data as Shelf[])
        .flatMap((s) => s.cards)
        .filter((c) => c.song && !mine.has((c.song.artist ?? '').split(',')[0].trim().toLowerCase()))
        .slice(0, LIKES_MAX)
        .map((c) => {
          const tr = toTrack(c.song!);
          return { key: c.id, title: t('home.mixTitle', { artist: tr.title }), sub: tr.artist, why: t('sec.forYou.why'), thumb: tr.thumb, icon: 'play' as const, onPress: () => startMix(tr, t('home.mixTitle', { artist: tr.title })) };
        });
  return {
    title: t('home.section.recommended'),
    intro: t('sec.forYou.intro'),
    status: 'done',
    items,
    heroLabel: t('sec.forYou.hero'),
    heroSub: names[0] ? t('home.mixBecause', { artist: names[0] }) : '',
    main: { label: t('sec.playMix'), icon: 'play', onPress: () => items[0]?.onPress() },
    second: { label: t('sec.forYou.second'), onPress: () => names[0] && withRef(names[0], (r) => push({ type: 'artist', id: r.id, name: names[0], thumb: r.thumb })) },
    grid: t('sec.forYou.grid'),
    more: t('sec.forYou.more'),
    likeTitle: t('sec.forYou.likeTitle'),
    likeIntro: t('sec.forYou.likeIntro'),
    likes: likeRows,
  };
}

function usePicksModel(on: boolean): Model {
  const t = useT();
  const { push } = useNav();
  useDbVersion(); // the Save button follows the library
  const home = useRemote('home', homeFeed, on, 3 * 60 * 60 * 1000);
  const exp = useRemote('explore', explore, on, 6 * 60 * 60 * 1000);
  const open = (c: Card) => push({ type: 'collection', source: 'yt', kind: c.kind === 'album' ? 'album' : 'playlist', id: c.id, title: c.title, thumb: c.thumb });
  const lists = (shelves: Shelf[] | undefined) => (shelves ?? []).flatMap((s) => s.cards.filter((c) => c.kind === 'playlist' || c.kind === 'album').map((c) => ({ c, shelf: s.title })));
  const seen = new Set<string>();
  const main = lists(home.data as Shelf[] | undefined).filter((x) => !seen.has(x.c.id) && !!seen.add(x.c.id));
  const items = main.map<Item>(({ c }) => ({ key: c.id, title: c.title, sub: c.subtitle || t(c.kind === 'album' ? 'kind.album' : 'kind.playlist'), thumb: c.thumb, onPress: () => open(c) }));
  const likeRows: Like[] | null = !exp.data
    ? exp.status === 'error' ? [] : null
    : lists(exp.data as Shelf[])
        .filter((x) => !seen.has(x.c.id) && !!seen.add(x.c.id))
        .slice(0, LIKES_MAX)
        .map(({ c, shelf }) => ({ key: c.id, title: c.title, sub: c.subtitle || t(c.kind === 'album' ? 'kind.album' : 'kind.playlist'), why: shelf, thumb: c.thumb, icon: 'chevron-forward' as const, onPress: () => open(c) }));
  const first = main[0]?.c;
  const saved = !!first && isSaved(first.kind === 'album' ? 'album' : 'playlist', first.id);
  return {
    title: t('home.section.playlistPicks'),
    intro: t('sec.picks.intro'),
    status: home.status,
    retry: home.retry,
    items,
    heroLabel: t('sec.picks.hero'),
    heroSub: first?.subtitle ?? '',
    main: { label: t('sec.picks.open'), icon: 'open-outline', onPress: () => first && open(first) },
    second: {
      label: saved ? t('sec.picks.saved') : t('sec.picks.save'),
      icon: saved ? 'heart' : 'heart-outline',
      onPress: () => first && setSaved({ kind: first.kind === 'album' ? 'album' : 'playlist', id: first.id, title: first.title, subtitle: first.subtitle ?? '', thumb: first.thumb }, !saved),
    },
    grid: t('sec.picks.grid'),
    more: t('sec.picks.more'),
    likeTitle: t('sec.picks.likeTitle'),
    likeIntro: t('sec.picks.likeIntro'),
    likes: likeRows,
  };
}

const styles = StyleSheet.create({
  topFade: { position: 'absolute', left: 0, right: 0, top: 0 },
  topBar: { position: 'absolute', left: PAD, right: PAD, flexDirection: 'row', alignItems: 'center', gap: 10 },
  round: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  region: { height: 42, paddingLeft: 14, paddingRight: 12, borderRadius: 21, flexDirection: 'row', alignItems: 'center', gap: 6 },
  ranges: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginBottom: 16 },
  range: { height: 34, paddingHorizontal: 16, borderRadius: 17, justifyContent: 'center' },
  intro: { fontSize: 12.5, marginHorizontal: 2, marginBottom: 12 },
  hero: { height: 360, borderCurve: 'continuous' },
  sticker: { position: 'absolute', top: 14, left: 14, height: 30, paddingHorizontal: 12, borderRadius: 15, justifyContent: 'center', backgroundColor: '#FFE45C', transform: [{ rotate: '-4deg' }] },
  stickerText: { color: '#1B1B1B', fontSize: 12, fontWeight: '800' },
  heroText: { position: 'absolute', left: 20, right: 20, top: 58, alignItems: 'center' },
  heroName: { color: '#FFFFFF', fontSize: 30, fontWeight: '800', letterSpacing: -0.6, lineHeight: 33, textAlign: 'center' },
  heroSub: { color: '#FFFFFF', fontSize: 13.5, opacity: 0.85, marginTop: 8 },
  strip: { position: 'absolute', left: 12, right: 12, bottom: 62, flexDirection: 'row', gap: 8 },
  stripCell: { flex: 1, height: 84 },
  heroBtns: { position: 'absolute', left: 12, right: 12, bottom: 12, flexDirection: 'row', gap: 8 },
  heroMain: { flex: 1, height: 40, borderRadius: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  heroMainText: { color: '#111111', fontSize: 14, fontWeight: '800' },
  heroSecond: { height: 40, paddingHorizontal: 14, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 6 },
  h2: { fontSize: 19, fontWeight: '700', marginTop: 22, marginBottom: 12, marginHorizontal: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  tile: { width: '48.2%', height: 220, borderCurve: 'continuous' },
  tileFade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '60%' },
  tileText: { position: 'absolute', left: 12, right: 12, bottom: 12 },
  moreTile: { borderRadius: 24, alignItems: 'center', justifyContent: 'center', gap: 10 },
  face: { width: 46, height: 46, marginLeft: -14 },
  likeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8, borderRadius: 20 },
  likeThumb: { width: 58, height: 58, overflow: 'hidden' },
  likePlay: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  likeBtns: { flexDirection: 'row', gap: 8, justifyContent: 'center', marginTop: 14 },
  pillBtn: { height: 36, paddingHorizontal: 18, borderRadius: 18, justifyContent: 'center' },
});
