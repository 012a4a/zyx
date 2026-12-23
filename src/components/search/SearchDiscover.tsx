// Search before typing (08/12, Tyson's approved side-rail mockup):
//   left: the rail — For you / Hot / Recent
//   right: big cover cards you swipe through (they snap one by one and keep the swipe's speed; the cards beside
//          the middle one are a little smaller and dimmer), each with why it's there, title, artist and Play
//   below: a glass panel with a large rounded corner, listing the rest of the tab
// For you = songs picked from the radios of the artists you play most (the same picker as Autoplay, music/recommend);
// (the list below has no panel behind it since 08/12)
// Hot = this week's chart of your region (Home's trending source); Recent = what you played lately.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../T';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { Extrapolation, FadeIn, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useReducedMotion, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { useTheme } from '../../theme/ThemeProvider';
import { skinMode } from '../../theme/skin';
import { useT } from '../../i18n';
import { usePlayerPick } from '../../player/PlayerProvider';
import { useSongMenu } from '../useSongMenu';
import { Tap } from '../Tap';
import { SmartImage } from '../Cover';
import { SearchRail, RAIL_W } from './SearchRail';
import { getRecent, getTopArtists, type RecentItem } from '../../data/db';
import { loadTrending } from '../../data/homeData';
import { musicSupported, toTrack, ytmusic } from '../../music/lazy';
import { useOpenContext } from '../../screens/openContext';
import type { Track } from '../../data/mock';

type Tab = 'taste' | 'hot' | 'recent';
interface Item {
  key: string;
  title: string;
  sub: string;
  thumb?: string;
  tag?: string;
  track?: Track;
  recent?: RecentItem;
}

// For you is worked out once per half hour (it fetches a few radios)
let tasteCache: { at: number; items: Item[] } | null = null;
async function loadTaste(because: (a: string) => string): Promise<Item[]> {
  if (tasteCache && Date.now() - tasteCache.at < 30 * 60000) return tasteCache.items;
  const { suggestNext } = require('../../music/recommend') as typeof import('../../music/recommend');
  const seeds = getTopArtists(30, 3).map((a) => a.seed);
  if (!seeds.length || !musicSupported) return [];
  const recentIds = new Set(getRecent(30).map((r) => r.track?.id).filter(Boolean) as string[]);
  const picks = await suggestNext({ seeds, exclude: recentIds, count: 14, fetchRadio: (id) => ytmusic().getUpNext(id) });
  const items = picks.map((p) => {
    const t = toTrack(p.song);
    return { key: `t:${t.id}`, title: t.title, sub: t.artist, thumb: t.thumb, track: t, tag: p.seed?.artist ? because(p.seed.artist.split(',')[0]) : undefined };
  });
  tasteCache = { at: Date.now(), items };
  return items;
}

// What the discover block shows and does: the chosen tab, its items, and how an item is opened.
// enabled = false: nothing is loaded (the sideways screen keeps one of these for its two columns, and must not load
// anything while the phone is upright, where SearchDiscover keeps its own).
export function useDiscover(enabled = true) {
  const { theme } = useTheme();
  const t = useT();
  const { playTrack } = usePlayerPick('playTrack');
  const songMenu = useSongMenu();
  const { open } = useOpenContext();
  const [tab, setTab] = useState<Tab>('taste');
  const [data, setData] = useState<Partial<Record<Tab, Item[] | 'failed'>>>({});

  useEffect(() => {
    if (!enabled || data[tab]) return;
    let alive = true;
    const job: Promise<Item[]> =
      tab === 'taste'
        ? loadTaste((a) => t('search.because', { artist: a }))
        : tab === 'hot'
          ? loadTrending('week', theme.home.trendingRegion).then((r) =>
              (r?.songs ?? []).slice(0, 20).map((s, i) => ({ key: `h:${s.id}`, title: s.title, sub: s.artist, thumb: s.thumb, track: s, tag: `#${i + 1}` }))
            )
          : Promise.resolve(
              getRecent(20).map((r) => ({ key: `r:${r.kind}:${r.id}`, title: r.track?.title ?? r.title, sub: r.track?.artist ?? t(`search.ctx.${r.kind === 'search' ? 'song' : r.kind === 'artist' ? 'artist' : 'list'}`), thumb: r.track?.thumb ?? r.thumb, track: r.track, recent: r }))
            );
    job
      .then((items) => alive && setData((d) => ({ ...d, [tab]: items })))
      .catch(() => alive && setData((d) => ({ ...d, [tab]: 'failed' })));
    return () => {
      alive = false;
    };
  }, [tab, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  const cur = data[tab];
  const items = Array.isArray(cur) ? cur : [];
  const playable = items.map((i) => i.track).filter(Boolean) as Track[];
  const go = (i: Item) => (i.track ? playTrack(i.track, playable.length ? playable : [i.track]) : i.recent ? open(i.recent) : undefined);
  const long = (i: Item) => (i.track ? () => songMenu(i.track!) : undefined);
  return { tab, setTab, cur, items, go, long };
}
type Discover = ReturnType<typeof useDiscover>;

export function SearchDiscover({ availW }: { availW?: number } = {}) {
  const { theme } = useTheme();
  const t = useT();
  const reduced = useReducedMotion();
  const { width, height } = useWindowDimensions();
  const songMenu = useSongMenu();
  const { text, textSecondary } = theme.colors;
  const { tab, setTab, cur, items, go } = useDiscover();
  const hero = items.slice(0, 6);
  const rest = items.slice(6, 16);

  // card size: what is left beside the rail, minus a peek of the next card
  // sideways (11/12): the column is narrower than the window and the screen is short — the card takes its width from
  // the column and its height stops above the bottom edge
  const side = width > height;
  const room = availW && availW > 0 ? availW : width - 16 * 2;
  const cardW = Math.round(Math.min(300, (room - RAIL_W - 12) * 0.82));
  const cardH = Math.round(side ? Math.min(cardW * 1.32, height - 110) : cardW * 1.32);
  const step = cardW + 12;
  const x = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    x.set(e.contentOffset.x);
  });

  const rail = (
    <SearchRail
      items={[
        { id: 'taste' as Tab, label: t('search.tab.taste') },
        { id: 'hot' as Tab, label: t('search.tab.hot') },
        { id: 'recent' as Tab, label: t('search.tab.recent') },
      ]}
      value={tab}
      onChange={(v) => {
        setTab(v);
        x.set(0);
      }}
    />
  );

  return (
    <View>
      <View style={{ flexDirection: 'row', marginTop: 18, minHeight: cardH }}>
        {rail}
        <View style={{ flex: 1, marginLeft: 12, marginRight: -16 }}>
          {cur === undefined ? (
            <View style={[styles.skel, { width: cardW, height: cardH, backgroundColor: theme.colors.skeleton }]}>
              <ActivityIndicator color={textSecondary} />
            </View>
          ) : cur === 'failed' || hero.length === 0 ? (
            <View style={[styles.skel, { width: cardW, height: cardH, borderWidth: 1, borderStyle: 'dashed', borderColor: theme.colors.border }]}>
              <Ionicons name={cur === 'failed' ? 'cloud-offline-outline' : 'musical-notes-outline'} size={28} color={textSecondary} />
              <Text style={{ color: textSecondary, fontSize: 13, textAlign: 'center', marginTop: 8, paddingHorizontal: 18 }}>{t(cur === 'failed' ? 'search.discoverFail' : tab === 'taste' ? 'search.tasteEmpty' : 'search.nothingYet')}</Text>
            </View>
          ) : (
            <Animated.FlatList
              key={tab}
              horizontal
              data={hero}
              keyExtractor={(i) => i.key}
              showsHorizontalScrollIndicator={false}
              snapToInterval={step}
              decelerationRate="fast"
              disableIntervalMomentum
              onScroll={onScroll}
              scrollEventThrottle={16}
              contentContainerStyle={{ paddingRight: 16 }}
              renderItem={({ item, index }) => (
                <HeroCard item={item} index={index} x={x} step={step} w={cardW} h={cardH} reduced={reduced} onPlay={() => go(item)} onLong={item.track ? () => songMenu(item.track!) : undefined} />
              )}
            />
          )}
        </View>
      </View>

      {rest.length > 0 && (
        <Animated.View key={`rest-${tab}`} entering={reduced ? undefined : FadeIn.duration(220)} style={styles.panel}>
          <View style={{ flexDirection: 'row' }}>
            <View style={{ width: RAIL_W, alignItems: 'center' }}>
              <Text numberOfLines={1} style={[styles.panelLabel, { color: text }]}>{t(tab === 'recent' ? 'search.panel.recent' : tab === 'hot' ? 'search.panel.hot' : 'search.panel.taste')}</Text>
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              {rest.map((i) => (
                <Tap key={i.key} kind="row" radius={14} onPress={() => go(i)} onLongPress={i.track ? () => songMenu(i.track!) : undefined} accessibilityLabel={i.title} style={[styles.row, skinMode.id === 'material' && { backgroundColor: skinMode.look.up, borderRadius: 16, paddingHorizontal: 10, marginVertical: 1.5 }]}>
                  <View style={[styles.rowCover, { backgroundColor: theme.colors.skeleton }]}>{!!i.thumb && <Image source={{ uri: i.thumb }} style={StyleSheet.absoluteFill} />}</View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: text, fontSize: 15, fontWeight: '700' }}>{i.title}</Text>
                    <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>{i.sub}</Text>
                  </View>
                </Tap>
              ))}
            </View>
          </View>
        </Animated.View>
      )}
    </View>
  );
}

// ---- Sideways (12/12, mock zyx-search-sideways + Tyson: "the pictures half the size, spread downwards"):
//   left column  = a For you / Hot / Recent switch and the list of the tab (DiscoverSide)
//   right column = the tab's first eight items as a two-column grid of small cover cards that scrolls down (DiscoverGrid)
// The upright rail of rotated words is not used here, and a card's caption is plain text (no pill over the picture).
const TABS: Tab[] = ['taste', 'hot', 'recent'];
const GRID = 8;
export function DiscoverSide({ d }: { d: Discover }) {
  const { theme } = useTheme();
  const t = useT();
  const { text, textSecondary } = theme.colors;
  const L = skinMode.look;
  const dot = skinMode.id === 'dot';
  const mat = skinMode.id === 'material';
  const track = dot ? { backgroundColor: L.dn, boxShadow: L.dnShadow } : mat ? { backgroundColor: L.tonal } : { backgroundColor: theme.colors.surface };
  const knob = dot ? { backgroundColor: L.knob, boxShadow: L.knobShadow } : mat ? { backgroundColor: theme.colors.accent } : { backgroundColor: theme.colors.skeleton };
  const rest = d.items.slice(GRID, GRID + 12);
  return (
    <View style={{ marginTop: 12 }}>
      <View style={[styles.seg, track]}>
        {TABS.map((id) => {
          const on = d.tab === id;
          return (
            <Tap key={id} kind="button" radius={15} haptic="select" onPress={() => d.setTab(id)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[styles.segItem, on && knob]}>
              <Text numberOfLines={1} style={{ color: on ? (mat ? theme.colors.onAccent : text) : textSecondary, fontSize: 13.5, fontWeight: on ? '700' : '500' }}>{t(`search.tab.${id}` as never)}</Text>
            </Tap>
          );
        })}
      </View>
      <View style={{ marginTop: 6 }}>
        {rest.map((i) => (
          <Tap key={i.key} kind="row" radius={14} onPress={() => d.go(i)} onLongPress={d.long(i)} accessibilityLabel={i.title} style={[styles.row, { paddingVertical: 6, gap: 12 }]}>
            <View style={[styles.rowCover, { width: 44, height: 44, borderRadius: 11, backgroundColor: theme.colors.skeleton }]}>{!!i.thumb && <Image source={{ uri: i.thumb }} style={StyleSheet.absoluteFill} />}</View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: text, fontSize: 14.5, fontWeight: '700' }}>{i.title}</Text>
              <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12.5, marginTop: 1 }}>{i.sub}</Text>
            </View>
          </Tap>
        ))}
      </View>
    </View>
  );
}

export function DiscoverGrid({ d, availW }: { d: Discover; availW: number }) {
  const { theme } = useTheme();
  const t = useT();
  const { textSecondary } = theme.colors;
  const GAP = 10;
  const w = Math.max(96, Math.floor((availW - GAP) / 2));
  const h = Math.round(Math.min(w * 1.12, 176));
  const grid = d.items.slice(0, GRID);
  if (d.cur === undefined)
    return (
      <View style={[styles.skel, { height: h, backgroundColor: theme.colors.skeleton }]}>
        <ActivityIndicator color={textSecondary} />
      </View>
    );
  if (d.cur === 'failed' || grid.length === 0)
    return (
      <View style={[styles.skel, { height: h, borderWidth: 1, borderStyle: 'dashed', borderColor: theme.colors.border }]}>
        <Ionicons name={d.cur === 'failed' ? 'cloud-offline-outline' : 'musical-notes-outline'} size={26} color={textSecondary} />
        <Text style={{ color: textSecondary, fontSize: 13, textAlign: 'center', marginTop: 8, paddingHorizontal: 18 }}>{t(d.cur === 'failed' ? 'search.discoverFail' : d.tab === 'taste' ? 'search.tasteEmpty' : 'search.nothingYet')}</Text>
      </View>
    );
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
      {grid.map((i) => (
        <Tap key={i.key} kind="card" radius={22} onPress={() => d.go(i)} onLongPress={d.long(i)} accessibilityLabel={i.title} style={[styles.card, { width: w, height: h, borderRadius: 22 }]}>
          {i.thumb ? <SmartImage url={i.thumb} size={Math.round(w * 2.5)} style={StyleSheet.absoluteFill} /> : <View style={[StyleSheet.absoluteFill, { backgroundColor: i.track?.color ?? '#2A2D34' }]} />}
          <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.74)']} locations={[0.3, 1]} style={StyleSheet.absoluteFill} />
          <View style={{ position: 'absolute', left: 12, right: 12, bottom: 11 }}>
            {!!i.tag && <Text numberOfLines={1} style={{ color: 'rgba(255,255,255,0.8)', fontSize: 11, marginBottom: 3 }}>{i.tag}</Text>}
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={2} style={{ color: '#FFFFFF', fontSize: 15.5, fontWeight: '700', lineHeight: 19 }}>{i.title}</Text>
                <Text numberOfLines={1} style={{ color: 'rgba(255,255,255,0.85)', fontSize: 12.5, marginTop: 1 }}>{i.sub}</Text>
              </View>
              <View style={styles.playSm}>
                <Ionicons name={i.track ? 'play' : 'arrow-forward'} size={14} color="#FFFFFF" style={{ marginLeft: i.track ? 1.5 : 0 }} />
              </View>
            </View>
          </View>
        </Tap>
      ))}
    </View>
  );
}

// One big cover card. The middle card is full size; cards to the sides shrink to 92% and dim, following the swipe
function HeroCard({ item, index, x, step, w, h, reduced, onPlay, onLong }: { item: Item; index: number; x: SharedValue<number>; step: number; w: number; h: number; reduced: boolean; onPlay: () => void; onLong?: () => void }) {
  const { theme } = useTheme();
  const MAT = skinMode.id === 'material';
  const t = useT();
  const style = useAnimatedStyle(() => {
    if (reduced) return {};
    const d = (x.get() - index * step) / step;
    // d > 0: the card is leaving to the left — it blurs (see blurStyle) and fades out before it reaches the rail
    // (08/12: it used to slide under the rail and get cut off). d < 0: cards waiting on the right, smaller and dimmer
    if (d > 0) {
      return {
        transform: [{ scale: interpolate(d, [0, 0.7], [1, 0.94], Extrapolation.CLAMP) }],
        opacity: interpolate(d, [0, 0.65], [1, 0], Extrapolation.CLAMP),
      };
    }
    return {
      transform: [{ scale: interpolate(-d, [0, 1], [1, 0.92], Extrapolation.CLAMP) }],
      opacity: interpolate(-d, [0, 1], [1, 0.7], Extrapolation.CLAMP),
    };
  });
  // a blurred copy of the cover fades in over the sharp one as the card leaves to the left
  const blurStyle = useAnimatedStyle(() => {
    if (reduced) return { opacity: 0 };
    const d = (x.get() - index * step) / step;
    return { opacity: interpolate(d, [0, 0.4], [0, 1], Extrapolation.CLAMP) };
  });
  return (
    <Animated.View style={[{ width: w, height: h, marginRight: 12 }, style]}>
      <Tap kind="card" radius={28} onPress={onPlay} onLongPress={onLong} accessibilityLabel={item.title} style={[styles.card, { width: w, height: h }]}>
        {item.thumb ? <SmartImage url={item.thumb} size={Math.round(w * 2.5)} style={StyleSheet.absoluteFill} /> : <View style={[StyleSheet.absoluteFill, { backgroundColor: item.track?.color ?? '#2A2D34' }]} />}
        {!!item.thumb && (
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, blurStyle]}>
            <Image source={{ uri: item.thumb }} blurRadius={22} style={StyleSheet.absoluteFill} />
          </Animated.View>
        )}
        <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.72)']} locations={[0.4, 1]} style={StyleSheet.absoluteFill} />
        <View style={styles.cardText}>
          {!!item.tag && (
            <View style={styles.tag}>
              <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 11.5, fontWeight: '700' }}>{item.tag}</Text>
            </View>
          )}
          <Text numberOfLines={2} style={{ color: '#FFFFFF', fontSize: 22, fontWeight: '700', lineHeight: 26 }}>{item.title}</Text>
          <Text numberOfLines={1} style={{ color: 'rgba(255,255,255,0.85)', fontSize: 14.5, marginTop: 2 }}>{item.sub}</Text>
          <View style={[styles.play, MAT && { borderWidth: 0, borderRadius: 14, backgroundColor: theme.colors.accent }]} accessibilityLabel={t('col.play')}>
            <Ionicons name={item.track ? 'play' : 'arrow-forward'} size={20} color={MAT ? theme.colors.onAccent : '#FFFFFF'} style={{ marginLeft: item.track ? 2 : 0 }} />
          </View>
        </View>
      </Tap>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  skel: { borderRadius: 28, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 28, borderCurve: 'continuous', overflow: 'hidden' },
  cardText: { position: 'absolute', left: 16, right: 16, bottom: 16 },
  tag: { alignSelf: 'flex-start', backgroundColor: 'rgba(0,0,0,0.38)', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, marginBottom: 8, maxWidth: '100%' },
  play: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  playSm: { width: 30, height: 30, borderRadius: 15, borderWidth: 1.5, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  seg: { flexDirection: 'row', height: 38, borderRadius: 19, padding: 4 },
  segItem: { flex: 1, borderRadius: 15, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  // no glass behind the list (08/12): it sits straight on the page like the YouTube results
  panel: { marginTop: 22, paddingBottom: 18 },
  panelLabel: { width: 160, textAlign: 'center', fontSize: 13.5, fontWeight: '700', transform: [{ rotate: '-90deg' }], marginTop: 70 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 },
  rowCover: { width: 56, height: 56, borderRadius: 14, borderCurve: 'continuous', overflow: 'hidden' },
});
