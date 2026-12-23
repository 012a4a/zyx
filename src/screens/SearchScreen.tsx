import { CookieAvatar } from '../components/kit/Cookie';
import { skinMode, isMat, matChip } from '../theme/skin';
import { EASE_IN_OUT } from '../theme/motion';
import { FrostFill } from '../components/kit/FrostFill';
import { EASE_OUT } from '../theme/motion';
import { SplitPane } from '../components/SplitPane';
import { HEADER_GAP, HEADER_H, TabHeader } from '../components/TabHeader';
import { useRotateEnter } from '../components/rotateEnter';
import { onSearchFocusRequest } from './searchFocus';
import { useRenderProbe } from '../components/JankMonitor';
import { Tap } from '../components/Tap';
import { Stagger } from '../components/Stagger';
import { DiscoverGrid, DiscoverSide, SearchDiscover, useDiscover } from '../components/search/SearchDiscover';
import RNMaskedView from '@react-native-masked-view/masked-view';
import { SearchFocus } from '../components/search/SearchFocus';
import { SearchRail } from '../components/search/SearchRail';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Keyboard, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../components/T';
import RAnimated, { Easing as REasing, FadeInDown, FadeInUp, FadeOutDown, FadeOutUp, useAnimatedScrollHandler, useAnimatedStyle, useReducedMotion, useSharedValue as useRShared, withRepeat, withTiming } from 'react-native-reanimated';
import { useDockCollapse } from '../components/dockCollapse';
import { useGlass, GlassFill, glassShadow } from '../components/Glass';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { prefetchLink, usePlayerPick } from '../player/PlayerProvider';
import { useContentInsets } from '../components/FloatingDock';
import { genres, type Track } from '../data/mock';
import { useLibrary, type LibraryEntry } from '../data/library';
import { musicSupported, toTrack, ytmusic } from '../music/lazy';
import type { Card, GenreGroup, SearchKind, SearchResults, SuggestItem, Suggestions } from '../music/ytmusic';
import { cacheGet, cacheSet, kvGet, kvSet, useDbVersion } from '../data/db';

// Search history: recent queries (newest first), shown when tapping the empty search field
// the library's types do not match React 19 yet, so it is cast to use it as a normal component
const MaskedView = RNMaskedView as unknown as React.ComponentType<any>;
const HISTORY = 'search:history';
const HISTORY_MAX = 12;
const addHistory = (q: string) => {
  const v = q.trim();
  if (!v) return;
  const list = (kvGet<string[]>(HISTORY) ?? []).filter((x) => x.toLowerCase() !== v.toLowerCase());
  kvSet(HISTORY, [v, ...list].slice(0, HISTORY_MAX));
};
// crash catcher: one log line when you start scrolling Search (at most every 5 s), so a crash while scrolling shows up
let lastCrumb = 0;
const scrollCrumb = () => {
  if (Date.now() - lastCrumb < 5000) return;
  lastCrumb = Date.now();
  (require('../data/applog') as typeof import('../data/applog')).log('ui', 'scrolling Search');
};
const removeHistory = (q: string) => kvSet(HISTORY, (kvGet<string[]>(HISTORY) ?? []).filter((x) => x !== q));
import { warmGenres } from '../music/genreCache';
import { useFrame } from '../components/layout';
import { useSongMenu } from '../components/useSongMenu';
import { useNav } from '../nav/Nav';
import { useT } from '../i18n';
import { useDisplayFont } from '../theme/fonts';
import { popEdge } from '../theme/pop';

const H_PAD = 16;
const GAP = 12;
const SUGGEST_DELAY = 120; // ms after the last keystroke before fetching suggestions
const PREFETCH_DELAY = 450; // ms of no typing before preloading full results, so tapping Search shows them instantly
const CACHE_MAX = 60;

// YouTube-style duration: 3:25, 1:02:15
const fmtLong = (sec: number) => {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s2 = `${Math.floor(sec % 60)}`.padStart(2, '0');
  return h ? `${h}:${`${m}`.padStart(2, '0')}:${s2}` : `${m}:${s2}`;
};
const KINDS: SearchKind[] = ['all', 'song', 'album', 'artist', 'youtube', 'soundcloud', 'free'];

// YouTube Music's real genres & moods (saved on the device, refreshed once a day)
const GENRES_KEY = 'genres:v1';
const GENRES_TTL = 24 * 3600 * 1000;
function useGenres() {
  const [groups, setGroups] = useState<GenreGroup[] | null>(() => cacheGet<GenreGroup[]>(GENRES_KEY)?.value ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!musicSupported) return setFailed(true);
    const c = cacheGet<GenreGroup[]>(GENRES_KEY);
    if (c && Date.now() - c.at < GENRES_TTL) return;
    let dead = false;
    ytmusic()
      .getGenres()
      .then((g) => {
        if (dead) return;
        setGroups(g);
        cacheSet(GENRES_KEY, g);
      })
      .catch((e) => {
        console.warn('[genres]', e);
        if (!dead) setFailed(true);
      });
    return () => {
      dead = true;
    };
  }, []);
  // Preload the pages of the first few genres in each group (in the background, one at a time) so tapping is instant
  useEffect(() => {
    if (!groups) return;
    const id = setTimeout(() => warmGenres(groups.flatMap((g) => g.items.slice(0, 4).map((i) => i.params))), 1500);
    return () => clearTimeout(id);
  }, [groups]);
  return { groups, failed };
}

// ---------- App-wide shared cache (lives until the app closes) ----------
// Stores the Promise instead of the result: retyping the exact pending text shares the request, no extra send.
const suggestCache = new Map<string, Promise<Suggestions>>();
const searchCache = new Map<string, Promise<SearchResults>>();
// All (Seas): SoundCloud and free music too, loaded next to YouTube's results and shown under them when they arrive
type Extra = { sc: Track[]; free: Track[] };
const extraCache = new Map<string, Promise<Extra>>();
const getExtra = (q: string) =>
  cached(extraCache, norm(q), () =>
    Promise.all([
      (require('../music/soundcloud') as typeof import('../music/soundcloud')).searchSoundcloud(q.trim(), 12).catch(() => [] as Track[]),
      (require('../music/archive') as typeof import('../music/archive')).searchArchive(q.trim(), 3).catch(() => [] as Track[]),
    ]).then(([sc, free]) => ({ sc, free }))
  );

function cached<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit) {
    // Move to the end to keep frequently used ones
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const p = load();
  p.catch(() => cache.delete(key)); // on error, retry next time
  cache.set(key, p);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return p;
}

const norm = (q: string) => q.trim().toLowerCase();
const getSuggest = (q: string) => cached(suggestCache, norm(q), () => ytmusic().getSuggestions(q.trim()));
// Results by kind (All / Songs / Albums / Artists), stored per kind
// SoundCloud and Free (Internet Archive) give songs only, shown like the Songs filter
const songsOnly = (songs: Track[]): SearchResults => ({ songs, videos: [], albums: [], artists: [] });
const getResults = (q: string, kind: SearchKind) =>
  cached(searchCache, `${kind}:${norm(q)}`, () =>
    kind === 'soundcloud'
      ? (require('../music/soundcloud') as typeof import('../music/soundcloud')).searchSoundcloud(q.trim()).then(songsOnly)
      : kind === 'free'
        ? (require('../music/archive') as typeof import('../music/archive')).searchArchive(q.trim()).then(songsOnly)
        : ytmusic().searchMusic(q.trim(), kind)
  );

// Create the YouTube session when the Search tab opens (no longer at app launch: loading youtubei.js keeps the JS thread busy ~1 second,
// during which the dock can't be tapped). Opening Search means typing is coming, so creating it now is still in time for the first search.
let warmed = false;
function warmUp() {
  if (warmed || !musicSupported) return;
  warmed = true;
  ytmusic().getBrowseSession().catch(() => (warmed = false));
}

export function SearchScreen() {
  const df = useDisplayFont();
  // Seas dock: tapping the "Search" bar → come here and open the keyboard
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  useEffect(
    () =>
      onSearchFocusRequest(() => {
        inputRef.current?.focus();
      }),
    []
  );
  // Apple Music dock: scroll down collapses it, scroll up opens it again
  const searchY = useRShared(0);
  const dockScroll = useAnimatedScrollHandler((e) => {
    searchY.value = e.contentOffset.y;
  });
  useDockCollapse(searchY);
  const { theme, landscape } = useTheme();
  const disc = useDiscover(landscape); // sideways: the discover block is split over the two columns
  const rotEnter = useRotateEnter();
  useEffect(() => {
    const id = setTimeout(warmUp, 250); // let the Search screen show first
    return () => clearTimeout(id);
  }, []);
  const { track, playTrack } = usePlayerPick('track', 'playTrack');
  const tr = useT(); // localized strings (named tr because t is used for songs)
  const songMenu = useSongMenu(); // long-press a song: play next, queue, like, add to playlist
  const { push } = useNav();
  const pad = useContentInsets();
  const { width } = useFrame();
  const genreList = useGenres();

  const [query, setQuery] = useState('');
  // 'typing': typing, show suggestions. 'results': tapped Search or picked a suggestion, show full results.
  const [mode, setMode] = useState<'typing' | 'results'>('typing');
  const [suggest, setSuggest] = useState<Suggestions | null>(null);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [kind, setKind] = useState<SearchKind>('all'); // current kind filter
  const [results, setResults] = useState<SearchResults | null>(null);
  const [extra, setExtra] = useState<(Extra & { key: string }) | null>(null);
  const [resultsFor, setResultsFor] = useState<string | null>(null); // which query + kind the shown results are for ("all:abc")
  const [resultsBusy, setResultsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "Users" item (old online feature): only searched users when tapped
  const [focused, setFocused] = useState(false);
  const searchAnim = useRef(false);
  const dbv = useDbVersion();
  const history = useMemo(() => kvGet<string[]>(HISTORY) ?? [], [dbv]); // eslint-disable-line react-hooks/exhaustive-deps
  // measure redraw time (entering the page + opening the keyboard once stalled the JS thread 2.5 seconds)
  useRenderProbe('Search', { focused, query, mode, suggest, results, track, dbv, kind });

  // Latest query: late results for old queries are ignored.
  // Separate for suggestions (while typing) and results (after tapping Search): before they shared one variable,
  // switching to results let the suggestions overwrite it, the results arrived and were ignored → spinner forever
  const latest = useRef('');
  const latestSearch = useRef('');

  // Typing: fetch suggestions after a short beat, and preload full results after a longer pause
  useEffect(() => {
    const q = query.trim();
    latest.current = q;
    if (!q || !musicSupported || mode !== 'typing') {
      setSuggestBusy(false);
      return;
    }
    setSuggestBusy(true);
    const t1 = setTimeout(() => {
      getSuggest(q)
        .then((s) => {
          if (latest.current === q) setSuggest(s);
        })
        .catch(() => {})
        .finally(() => {
          if (latest.current === q) setSuggestBusy(false);
        });
    }, SUGGEST_DELAY);
    const t2 = setTimeout(() => {
      getResults(q, kind).catch(() => {});
    }, PREFETCH_DELAY);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [query, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const runSearch = (raw: string, k0: SearchKind = kind) => {
    const q = raw.trim();
    // Pasting a YouTube link: search that exact video in the YouTube tab
    const k: SearchKind = musicSupported && ytmusic().youtubeId(q) ? 'youtube' : k0;
    const key = `${k}:${q}`;
    if (!q) return;
    if (!musicSupported) return;
    addHistory(q);
    Keyboard.dismiss(); // query chosen: hide the keyboard to see the whole list
    latestSearch.current = key;
    setQuery(q);
    setKind(k);
    setMode('results');
    setError(null);
    setResultsBusy(true);
    // All: SoundCloud and free music are waited for (at most 2.5 s) and shown together with YouTube's results, never
    // added to the list later: rows dropping into the list while it scrolled crashed the app (log 22/12, search + scroll)
    const extraJob: Promise<Extra | null> =
      k === 'all' ? Promise.race([getExtra(q), new Promise<null>((res) => setTimeout(() => res(null), 2500))]) : Promise.resolve(null);
    Promise.all([getResults(q, k), extraJob])
      .then(([r, x]) => {
        if (latestSearch.current !== key) return;
        setResults(r);
        setExtra(x ? { ...x, key } : null);
        setResultsFor(key);
        // the first two songs are the likely taps: get their links now, so they start at once
        setTimeout(() => {
          if (latestSearch.current !== key) return;
          const first = [r.top?.song, ...r.songs].filter(Boolean).slice(0, 2) as { id: string }[];
          first.forEach((s) => prefetchLink(s.id));
        }, 700);
      })
      .catch((e) => {
        if (latestSearch.current === key) setError((e as { noResults?: boolean })?.noResults ? tr('search.noResultsError') : String((e as Error)?.message ?? e));
      })
      .finally(() => {
        if (latestSearch.current === key) setResultsBusy(false);
      });
  };

  const onChangeText = (t: string) => {
    setQuery(t);
    setMode('typing');
    setError(null);
  };

  const clear = () => {
    latest.current = '';
    latestSearch.current = '';
    setQuery('');
    setMode('typing');
    setSuggest(null);
    setResults(null);
    setResultsFor(null);
    setKind('all');
    setError(null);
  };

  // Tapping a suggestion: songs play right away, albums/playlists/artists open their page
  const onSuggestItem = (it: SuggestItem) => {
    Keyboard.dismiss();
    if (it.song) {
      // Only this song goes in the queue (Tyson 07/12: playing "love me not" queued every search result); Autoplay
      // then adds songs that fit after it
      playTrack(toTrack(it.song), [toTrack(it.song)]);
      return;
    }
    // Album / playlist: open the song list page. Artist: open the artist page
    if (it.kind === 'album' || it.kind === 'playlist') {
      push({ type: 'collection', source: 'yt', kind: it.kind, id: it.id, title: it.title, thumb: it.thumb });
      return;
    }
    if (it.kind === 'artist') {
      push({ type: 'artist', id: it.id, name: it.title, thumb: it.thumb });
      return;
    }
    runSearch(it.title);
  };

  const { text, textSecondary, accent, accentText } = theme.colors;
  const glass = useGlass();
  // Landscape: genres sit in the right column (about 58% width)
  // Landscape: genres sit in the SplitPane's right column (58% of what's left after the 8px gap), minus both margins.
  // Computed pixel-exact (before it was a few points too wide so the second cell wrapped → only 1 column)
  // Landscape: measure the right column's real width and size cells by it (estimates can be off a few points → second cell wraps)
  const [rightW, setRightW] = useState(0);
  const innerW = landscape && rightW > 0 ? Math.floor(rightW) - 1 : Math.floor((landscape ? (width - 8) * 0.64 : width) - H_PAD * 2) - 1;
  const cols = landscape ? Math.max(2, Math.floor(innerW / 200)) : Math.max(2, Math.floor(innerW / 180));
  const tileW = Math.floor((innerW - GAP * (cols - 1)) / cols);
  const tileH = landscape ? 78 : 96;

  // Library items matching the query (shown at the end under All)
  const library = useLibrary();
  const libResults = useMemo<LibraryEntry[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return library.filter((i) => (i.kind === 'liked' ? tr('lib.liked') : i.title).toLowerCase().includes(q)).slice(0, 6);
  }, [query, library, tr]);
  const openLib = (i: LibraryEntry) => {
    if (i.kind === 'liked') push({ type: 'collection', source: 'liked', kind: 'playlist', id: 'liked', title: tr('home.liked') });
    else if (i.kind === 'local') push({ type: 'collection', source: 'local', kind: 'playlist', id: i.id, title: i.title, thumb: i.thumb });
    else if (i.kind === 'artist') push({ type: 'artist', id: i.id, name: i.title, thumb: i.thumb });
    else push({ type: 'collection', source: 'yt', kind: i.kind, id: i.id, title: i.title, thumb: i.thumb });
  };
  const openCard = (c: Card) => {
    if (c.kind === 'artist') push({ type: 'artist', id: c.id, name: c.title, thumb: c.thumb });
    else if (c.kind === 'album' || c.kind === 'playlist') push({ type: 'collection', source: 'yt', kind: c.kind, id: c.id, title: c.title, thumb: c.thumb });
  };

  const searching = query.trim().length > 0;
  // Whether the shown suggestions match the typed text (old suggestions stay to avoid flashing until new ones arrive)
  const showResults = mode === 'results';
  const resultsReady = showResults && resultsFor === `${kind}:${query.trim()}` && !resultsBusy && !!results;

  const kindLabel: Record<SuggestItem['kind'], string> = {
    song: tr('kind.song'),
    video: tr('kind.video'),
    artist: tr('kind.artist'),
    album: tr('kind.album'),
    playlist: tr('kind.playlist'),
  };

  // Top result: big card
  // compact (sideways, 12/12): one line high — cover, text, a round Play on the right — so the short screen keeps room
  // for the artists under it
  const renderTop = (top: Card, playable: Track[], compact = false) => {
    const round = top.kind === 'artist';
    // 08/12 (Tyson): a song as top result plays alone, so Autoplay fills the queue with recommendations; before, the
    // other search results (mostly re-uploads / slowed versions of the same song) became the queue
    const list = top.song ? [toTrack(top.song)] : playable;
    const play = (shuffle: boolean) => {
      if (!list.length) return openCard(top);
      const l = shuffle ? [...list].sort(() => Math.random() - 0.5) : list;
      playTrack(l[0], l);
    };
    if (compact)
      return (
        <Tap kind="card" radius={22} onPress={() => (top.song ? playTrack(toTrack(top.song), [toTrack(top.song)]) : openCard(top))} onLongPress={top.song ? () => songMenu(toTrack(top.song!)) : undefined} accessibilityLabel={top.title} style={[styles.topCard, { padding: 10, borderRadius: 22, marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
          <FrostFill radius={22} />
          {top.thumb ? <Image source={{ uri: top.thumb }} style={{ width: 64, height: 64, borderRadius: round ? 32 : 14, borderCurve: 'continuous' }} /> : <View style={{ width: 64, height: 64, borderRadius: round ? 32 : 14, backgroundColor: theme.colors.skeleton }} />}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 11.5 }}>{tr('search.topResult')}{kindLabel[top.kind as SuggestItem['kind']] ? ` · ${kindLabel[top.kind as SuggestItem['kind']]}` : ''}</Text>
            <Text numberOfLines={1} style={{ color: top.song?.id === track.id ? accentText : text, fontSize: 17, fontWeight: '700', marginTop: 2 }}>{top.title}</Text>
            {!!top.subtitle && <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12.5, marginTop: 2 }}>{top.subtitle}</Text>}
          </View>
          <Tap kind="button" radius={21} haptic="light" onPress={() => play(false)} accessibilityLabel={tr('col.play')} style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: accent }}>
            <Ionicons name="play" size={17} color={theme.colors.onAccent} style={{ marginLeft: 2 }} />
          </Tap>
        </Tap>
      );
    return (
      <Tap
        kind="card"
        radius={28}
        onPress={() => (top.song ? playTrack(toTrack(top.song), [toTrack(top.song)]) : openCard(top))}
        onLongPress={top.song ? () => songMenu(toTrack(top.song!)) : undefined}
        accessibilityLabel={top.title}
        style={styles.topCard} // 11/12 (Tyson): frosted, no shadow
      >
        <FrostFill radius={28} />
        {/* 11/12 (Tyson: the cover lay over the title): cover on the left, text beside it, buttons under both */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          {top.thumb ? (
            <Image source={{ uri: top.thumb }} style={[styles.topArt, { borderRadius: round ? 46 : 18 }]} />
          ) : (
            <View style={[styles.topArt, { borderRadius: round ? 46 : 18, backgroundColor: theme.colors.skeleton }]} />
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12 }}>{tr('search.topResult')}{kindLabel[top.kind as SuggestItem['kind']] ? ` · ${kindLabel[top.kind as SuggestItem['kind']]}` : ''}</Text>
            <Text numberOfLines={2} style={{ color: top.song?.id === track.id ? accentText : text, fontSize: 19, lineHeight: 24, fontWeight: '700', marginTop: 3 }}>{top.title}</Text>
            {!!top.subtitle && <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 3 }}>{top.subtitle}</Text>}
          </View>
        </View>
        <View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
            <Tap kind="button" radius={19} haptic="light" onPress={() => play(false)} accessibilityLabel={tr('col.play')} style={[styles.topBtn, { backgroundColor: accent }]}>
              <Ionicons name="play" size={16} color={theme.colors.onAccent} />
              <Text style={{ color: theme.colors.onAccent, fontSize: 13.5, fontWeight: '700' }}>{tr('col.play')}</Text>
            </Tap>
            {list.length > 1 && (
              <Tap kind="button" radius={19} haptic="light" onPress={() => play(true)} accessibilityLabel={tr('artist.shuffle')} style={styles.topBtn}>
                <FrostFill radius={19} />
                <Ionicons name="shuffle" size={16} color={text} />
                <Text style={{ color: text, fontSize: 13.5, fontWeight: '700' }}>{tr('search.shuffle')}</Text>
              </Tap>
            )}
          </View>
        </View>
      </Tap>
    );
  };

  const searchBox = (
    <>
        {/* Search field: frosted glass, theme accent border, theme text color (fits any background: starry sky, petals, images...) */}
        <View style={styles.searchBox}>
          {/* glass panel + theme accent border */}
          <FrostFill radius={16} sunk />
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 16, borderCurve: 'continuous', borderWidth: 1.4, borderColor: focused ? accent : accent.slice(0, 7) + '88' }]} />
          <Ionicons name="search" size={20} color={text} />
          <TextInput
            ref={inputRef}
            value={query}
            onChangeText={onChangeText}
            onSubmitEditing={() => runSearch(query)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
            placeholder={tr('search.placeholder')}
            placeholderTextColor={textSecondary}
            selectionColor={accent}
            style={[styles.input, { color: text }]}
          />
          {(suggestBusy || resultsBusy) && searching && <ActivityIndicator size="small" color={text} />}
          {searching && (
            <Tap kind="button" radius={12} onPress={clear} hitSlop={8}>
              <Ionicons name="close" size={20} color={text} />
            </Tap>
          )}
        </View>

    </>
  );
  const browse = (
    <>
          <>
            {/* YouTube Music genres & moods: tap to open the genre page (that genre's playlists) */}
            {genreList.groups ? (
              genreList.groups.map((grp, gi) => (
                <View key={`${gi}:${grp.title}`}>
                  <Text style={{ color: text, fontSize: 18, fontWeight: '700', marginTop: 28, marginBottom: 14 }}>
                    {grp.title || tr('search.browseAll')}
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
                    {grp.items.map((g) => (
                      <GenreTile
                        key={g.params}
                        title={g.title}
                        color={g.color}
                        width={tileW}
                        height={tileH}
                        onPress={() => push({ type: 'genre', title: g.title, params: g.params, color: g.color })}
                      />
                    ))}
                  </View>
                </View>
              ))
            ) : genreList.failed ? (
              // Couldn't load (offline...): fixed tiles, tapping searches by name
              <>
                <Text style={{ color: text, fontSize: 18, fontWeight: '700', marginTop: 28, marginBottom: 14 }}>{tr('search.browseAll')}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
                  {genres.map((g) => (
                    <GenreTile key={g.id} title={g.title} color={g.color} width={tileW} height={tileH} onPress={() => runSearch(g.title)} />
                  ))}
                </View>
              </>
            ) : (
              <>
                <Text style={{ color: text, fontSize: 18, fontWeight: '700', marginTop: 28, marginBottom: 14 }}>{tr('search.browseAll')}</Text>
                <ActivityIndicator color={textSecondary} style={{ marginTop: 12 }} />
              </>
            )}
          </>
    </>
  );
  void browse; // the genre tiles are kept in the file, unused, since the discover view replaced them (08/12)
  const suggestions = (
          // ---------- Typing: suggestions ----------
          <View style={{ marginTop: 12 }}>
            {!musicSupported && <Text style={{ color: textSecondary }}>{tr('search.phoneOnly')}</Text>}
            {(suggest?.queries ?? []).slice(0, 6).map((q) => (
              <Tap kind="row" radius={12} key={`q-${q}`} onPress={() => runSearch(q)} style={styles.queryRow}>
                <Ionicons name="search" size={18} color={textSecondary} />
                <Text numberOfLines={1} style={{ flex: 1, color: text, fontSize: 15 }}>
                  {q}
                </Text>
                {/* Copy the query into the search field to keep typing */}
                <Tap kind="button" radius={12} onPress={() => onChangeText(q + ' ')} hitSlop={10}>
                  <Ionicons name="arrow-up" size={18} color={textSecondary} style={{ transform: [{ rotate: '-45deg' }] }} />
                </Tap>
              </Tap>
            ))}
            {(suggest?.items ?? []).map((it) => (
              <Tap
                kind="row"
                radius={12}
                key={`s-${it.kind}-${it.id}`}
                onPress={() => onSuggestItem(it)}
                onLongPress={it.song ? () => songMenu(toTrack(it.song!)) : undefined}
                style={styles.row}
              >
                {it.thumb ? (
                  skinMode.id === 'material' && it.kind === 'artist' ? <CookieAvatar size={COVER} uri={it.thumb} color={theme.colors.surface} /> : <Image source={{ uri: it.thumb }} style={[styles.cover, { borderRadius: it.kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.surface }]} />
                ) : (
                  <View style={[styles.cover, { borderRadius: it.kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.surface }]}>
                    <Ionicons name={it.kind === 'artist' ? 'person' : 'musical-notes'} size={22} color={textSecondary} />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={{ color: it.id === track.id ? accentText : text, fontSize: 16, fontWeight: '600' }}>
                    {it.title}
                  </Text>
                  <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
                    {kindLabel[it.kind]}
                    {it.subtitle ? ` • ${it.subtitle}` : ''}
                  </Text>
                </View>
                {it.song && (
                  <Tap kind="button" radius={12} onPress={() => songMenu(toTrack(it.song!))} hitSlop={12} style={{ paddingLeft: 6 }}>
                    <Ionicons name="ellipsis-horizontal" size={20} color={textSecondary} />
                  </Tap>
                )}
              </Tap>
            ))}
          </View>
  );
  const chipRow = (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 10 }}>
              {KINDS.map((k) => {
                const on = k === kind;
                return (
                  <Tap
                    kind="button"
                    radius={20}
                    haptic="select"
                    shadow="self"
                    key={k}
                    onPress={() => {
                      if (on) return;
                      runSearch(query, k);
                    }}
                    style={[styles.chip, { backgroundColor: on ? accent : theme.colors.surface }, popEdge(true), matChip(on)]}
                  >
                    {isMat() && on && <Ionicons name="checkmark" size={14} color={text} />}
                    <Text style={{ color: on ? (isMat() ? text : theme.colors.onAccent) : text, fontWeight: '700', fontSize: 13 }}>{tr(`search.filter.${k}`)}</Text>
                  </Tap>
                );
              })}
            </ScrollView>
  );
  // Field focused and still empty (11/12): recent searches in a recessed tray, trending and the user's artists beside it
  const historyList = <SearchFocus history={history} onPick={(q) => runSearch(q)} onRemove={removeHistory} onClear={() => kvSet(HISTORY, [])} />;
  const showHistory = focused && !searching;
  // Tapping the search field (or the dock's Search button): "Browse all" slides down and disappears, history slides down from the field.
  // Tapping empty space: history slides back up into the field, "Browse all" slides back up.
  // The effect only turns on after the first tap on the search field (doesn't run when the page first builds)
  if (focused) searchAnim.current = true;
  const blurSearch = () => {
    if (focused) inputRef.current?.blur();
  };

  const musicBody = (
    <>
          {/* ---------- Tapped Search: full results, filtered by kind ---------- */}
          <View style={{ marginTop: 14, gap: 4 }}>
            {error && <Text style={{ color: textSecondary }}>{tr('search.error', { msg: error })}</Text>}
            {!resultsReady && !error && (
              // Placeholder: holds the exact shape of the results so the screen isn't empty; gentle light-dark pulse
              <Pulse>
              {Array.from({ length: 6 }).map((_, i) => (
                <View key={`sk-${i}`} style={[styles.row, matRow()]}>
                  <View style={[styles.cover, { borderRadius: kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.skeleton }]} />
                  <View style={{ flex: 1, gap: 8 }}>
                    <View style={{ height: 12, width: '70%', borderRadius: 6, backgroundColor: theme.colors.skeleton }} />
                    <View style={{ height: 10, width: '45%', borderRadius: 5, backgroundColor: theme.colors.skeleton }} />
                  </View>
                </View>
              ))}
              </Pulse>
            )}
            {resultsReady && results && kind === 'youtube' && (() => {
              // YouTube tab: regular videos (mixes, remix compilations...). Playback takes only audio + image, no video
              const vids = results.videos.map(toTrack);
              if (!vids.length) return <Text style={{ color: textSecondary }}>{tr('search.nothing', { q: query.trim() })}</Text>;
              return vids.map((t, i) => (
                <Stagger key={`ytv-${t.id}`} i={i}>
                  <Tap kind="row" radius={12} onPress={() => playTrack(t, [t])} onLongPress={() => songMenu(t)} style={[styles.row, matRow()]}>
                    <Image source={{ uri: t.thumb }} style={[styles.ytThumb, { backgroundColor: theme.colors.surface }]} />
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={2} style={{ color: t.id === track.id ? accentText : text, fontSize: 15, fontWeight: '600' }}>{t.title}</Text>
                      <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
                        {t.duration ? `${fmtLong(t.duration)} • ` : ''}
                        {t.artist}
                      </Text>
                    </View>
                    <Tap kind="button" radius={12} onPress={() => songMenu(t)} hitSlop={12} style={{ paddingLeft: 6 }}>
                      <Ionicons name="ellipsis-horizontal" size={20} color={textSecondary} />
                    </Tap>
                  </Tap>
                </Stagger>
              ));
            })()}
            {resultsReady && results && kind !== 'youtube' && (() => {
              const all = kind === 'all';
              // All: a few artists, a few songs, a few albums. Filtered by kind: only that kind, everything shown
              const withSongs = kind === 'all' || kind === 'song' || kind === 'soundcloud' || kind === 'free';
              const artists = landscape && all ? [] : kind === 'all' || kind === 'artist' ? results.artists.slice(0, all ? 3 : 40) : [];
              // Songs in the typing suggestions missing from the results (YouTube classifies them differently in the two places) are still added, so no song "goes missing"
              const seen = new Set([...results.songs, ...results.videos].map((x) => x.id));
              if (results.top?.song) seen.add(results.top.song.id);
              const fromSuggest = (kind === 'all' || kind === 'song') && suggest ? suggest.items.filter((x) => x.song && !seen.has(x.id)).map((x) => x.song!) : [];
              const songs = (withSongs ? [...fromSuggest, ...results.songs] : []).slice(0, all ? 6 : 80).map(toTrack);
              const videos = (withSongs ? results.videos : []).slice(0, all ? 4 : 40).map(toTrack);
              const albums = kind === 'all' || kind === 'album' ? results.albums.slice(0, all ? 6 : 40) : [];
              const libs = all ? libResults : [];
              const top = all ? results.top : undefined;
              const ex = all && extra?.key === `all:${query.trim()}` ? extra : null;
              const once = (l: Track[]) => l.filter((x, i) => l.findIndex((y) => y.id === x.id) === i); // no repeated row keys
              const scSongs = once(ex?.sc ?? []).slice(0, 5);
              const freeSongs = once(ex?.free ?? []).slice(0, 4);
              const playable = [...songs, ...videos, ...scSongs, ...freeSongs];
              if (!top && !artists.length && !songs.length && !videos.length && !albums.length && !libs.length && !scSongs.length && !freeSongs.length) {
                return <Text style={{ color: textSecondary }}>{tr('search.nothing', { q: query.trim() })}</Text>;
              }
              // Group titles: under All every group has one; under Songs only the "Video" title is needed to separate them from songs
              const head = (label: string, force = false) => (all || force) && <Text style={[styles.sectionHead, { color: text }]}>{label}</Text>;
              const songRow = (t: Track, label: string) => (
                <Tap kind="row" radius={12} key={`yt-${t.id}`} onPress={() => playTrack(t, [t])} onLongPress={() => songMenu(t)} style={[styles.row, matRow()]}>
                  <Image source={{ uri: t.thumb }} style={[styles.cover, { backgroundColor: theme.colors.surface, borderRadius: 12 }]} />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ color: t.id === track.id ? accentText : text, fontSize: 16, fontWeight: '600' }}>
                      {t.title}
                    </Text>
                    <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
                      {label} • {t.artist}
                    </Text>
                  </View>
                  {/* ... button: open the song's action sheet */}
                  <Tap kind="button" radius={12} onPress={() => songMenu(t)} hitSlop={12} style={{ paddingLeft: 6 }}>
                    <Ionicons name="ellipsis-horizontal" size={20} color={textSecondary} />
                  </Tap>
                </Tap>
              );
              const cardRow = (c: Card) => (
                <Tap kind="row" radius={12} key={`${c.kind}-${c.id}`} onPress={() => openCard(c)} style={[styles.row, matRow()]}>
                  {c.thumb ? (
                    skinMode.id === 'material' && c.kind === 'artist' ? <CookieAvatar size={COVER} uri={c.thumb} color={theme.colors.surface} /> : <Image source={{ uri: c.thumb }} style={[styles.cover, { borderRadius: c.kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.surface }]} />
                  ) : (
                    <View style={[styles.cover, { borderRadius: c.kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.surface }]}>
                      <Ionicons name={c.kind === 'artist' ? 'person' : 'disc'} size={22} color={textSecondary} />
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ color: text, fontSize: 16, fontWeight: '600' }}>{c.title}</Text>
                    <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
                      {kindLabel[c.kind as SuggestItem['kind']] ?? ''}
                      {c.subtitle ? ` • ${c.subtitle}` : ''}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={textSecondary} />
                </Tap>
              );
              return (
                <>
                  {!landscape && top && renderTop(top, playable)}
                  {/* the rest sits straight on the page, like the YouTube tab (08/12: the curved glass panel drew hard
                      edges over the background) */}
                  <View>
                  {artists.length > 0 && head(tr('search.filter.artist'))}
                  {artists.map(cardRow)}
                  {songs.length > 0 && head(tr('search.filter.song'))}
                  {songs.map((t, i) => (
                    <Stagger key={`st-${t.id}`} i={i}>
                      {songRow(t, tr('kind.song'))}
                    </Stagger>
                  ))}
                  {videos.length > 0 && head(tr('search.fromYoutube'), true)}
                  {videos.map((t) => songRow(t, 'YouTube'))}
                  {scSongs.length > 0 && head(tr('search.fromSoundcloud'), true)}
                  {scSongs.map((t) => songRow(t, 'SoundCloud'))}
                  {freeSongs.length > 0 && head(tr('search.fromFree'), true)}
                  {freeSongs.map((t) => songRow(t, tr('search.filter.free')))}
                  {albums.length > 0 && head(tr('search.filter.album'))}
                  {albums.map(cardRow)}
                  {libs.length > 0 && head(tr('search.inLibrary'))}
                  {libs.map((r) => (
                    <Tap kind="row" radius={12} key={`lib-${r.key}`} onPress={() => openLib(r)} style={[styles.row, matRow()]}>
                      {r.thumb ? (
                        <Image source={{ uri: r.thumb }} style={[styles.cover, { borderRadius: r.kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.surface }]} />
                      ) : (
                        <View style={[styles.cover, { borderRadius: r.kind === 'artist' ? 28 : 4, backgroundColor: r.kind === 'liked' ? '#5B3CC4' : theme.colors.surface }]}>
                          <Ionicons name={r.kind === 'liked' ? 'heart' : r.kind === 'album' ? 'disc' : r.kind === 'artist' ? 'person' : 'musical-notes'} size={22} color={r.kind === 'liked' ? 'rgba(255,255,255,0.85)' : textSecondary} />
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <Text numberOfLines={1} style={{ color: text, fontSize: 16, fontWeight: '600' }}>{r.kind === 'liked' ? tr('lib.liked') : r.title}</Text>
                        <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
                          {r.kind === 'artist' ? tr('kind.artist') : r.kind === 'album' ? tr('kind.album') : tr('kind.playlist')}
                        </Text>
                      </View>
                    </Tap>
                  ))}
                  </View>
                </>
              );
            })()}
          </View>
    </>
  );

  const resultsBody = musicBody;

  // Landscape: left = title + search field (+ the All / Songs... filters and the top result once searched),
  // right = the rest (genres, suggestions while typing, result list). Each side scrolls on its own
  if (landscape) {
    const topCard = showResults && resultsReady && results && kind === 'all' && results.top
      ? renderTop(results.top, [...results.songs, ...results.videos].map(toTrack), true)
      : null;
    // 12/12: the matching artists sit under the top result (round pictures), not in the list on the right
    const sideArtists = showResults && resultsReady && results && kind === 'all' ? results.artists.slice(0, 4) : [];
    const discover = !showHistory && !searching;
    // 11/12: when the top result is all there is, it goes to the wide column instead of leaving that column empty
    const lone = !!topCard && !!results && !(results.songs.length || results.videos.length || results.albums.length || results.artists.length);
    return (
      <SplitPane
        ratio={0.36}
        topExtra={16}
        left={
          <>
            {/* with results on screen the title goes, to give its height to the results */}
            {!showResults && <Text style={[{ color: text, fontSize: 26, fontWeight: '700', marginTop: 0 }, df]}>{tr('search.title')}</Text>}
            {searchBox}
            {showResults && (
              // the chips fade out at the right edge instead of being cut mid-word
              <MaskedView style={{ marginTop: 14 }} maskElement={<LinearGradient colors={['#000000', '#000000', 'transparent']} locations={[0, 0.84, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flex: 1 }} />}>
                {chipRow}
              </MaskedView>
            )}
            {topCard && !lone && <View style={{ marginTop: 4 }}>{topCard}</View>}
            {sideArtists.length > 0 && (
              <View>
                <Text style={{ color: text, fontSize: 14.5, fontWeight: '700', marginBottom: 8 }}>{tr('search.filter.artist')}</Text>
                <View style={{ flexDirection: 'row', gap: 12 }}>
                  {sideArtists.map((a) => (
                    <Tap key={a.id} kind="button" radius={14} onPress={() => openCard(a)} accessibilityLabel={a.title} style={{ flex: 1, maxWidth: 72, alignItems: 'center' }}>
                      {a.thumb ? <Image source={{ uri: a.thumb }} style={{ width: 52, height: 52, borderRadius: 26 }} /> : <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: theme.colors.skeleton }} />}
                      <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 11.5, marginTop: 5 }}>{a.title}</Text>
                    </Tap>
                  ))}
                </View>
              </View>
            )}
            {discover && <DiscoverSide d={disc} />}
          </>
        }
        right={
          showHistory ? <View>{historyList}</View> : !searching ? <View onLayout={(e) => setRightW(e.nativeEvent.layout.width)}>{rightW > 0 && <DiscoverGrid d={disc} availW={rightW} />}</View> : !showResults ? <View style={{ marginTop: -12 }}>{suggestions}</View> : lone ? <View>{topCard}</View> : <View style={{ gap: 4 }}>{resultsBody}</View>
        }
      />
    );
  }

  return (
    <RAnimated.ScrollView
      onScroll={dockScroll}
      onScrollBeginDrag={scrollCrumb}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingBottom: pad.bottom + pad.endPadding }}
    >
      {/* just rotated back to portrait: slide up into place (rotateEnter.ts) */}
      <RAnimated.View entering={rotEnter(0, 'up')} style={{ width: '100%', paddingHorizontal: H_PAD }}>
        {/* 08/12 header: Alex left, the title centred (it scrolls with the page here, the search box sits right under it) */}
        <View style={{ marginTop: pad.top + HEADER_GAP, height: HEADER_H, marginHorizontal: -H_PAD }}>
          <TabHeader top={0} title={tr('search.title')} right={<View />} />
        </View>

        {searchBox}

        {/* tapping the empty space below the search field → stop searching (hide the keyboard, collapse history) */}
        <Pressable onPress={blurSearch} accessible={false} style={{ minHeight: 400 }}>
        {showHistory ? (
          <RAnimated.View
            key="history"
            entering={searchAnim.current ? FadeInDown.duration(240).delay(60).easing(EASE_OUT) : undefined}
            exiting={FadeOutUp.duration(190).easing(EASE_IN_OUT)}
          >
            {historyList}
          </RAnimated.View>
        ) : !searching ? (
          <RAnimated.View
            key="browse"
            entering={searchAnim.current ? FadeInUp.duration(300).delay(110).easing(EASE_OUT) : undefined}
            exiting={FadeOutDown.duration(200).easing(EASE_IN_OUT)}
          >
            {/* Seas (22/12): your last searches as one row of chips, on the page itself (before, only when the box had focus) */}
            {history.length > 0 && (
              <View style={{ marginTop: 14 }}>
                <Text style={{ color: text, fontSize: 15, fontWeight: '700', marginBottom: 8 }}>{tr('search.recent')}</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -H_PAD }}>
                  <View style={{ width: H_PAD - 8 }} />
                  {history.slice(0, 10).map((q) => (
                    <Tap key={q} kind="button" radius={20} haptic="select" shadow="self" onPress={() => runSearch(q)} onLongPress={() => removeHistory(q)} accessibilityLabel={q} style={[styles.chip, { backgroundColor: theme.colors.surface, flexDirection: 'row', alignItems: 'center', gap: 6 }, popEdge(true), matChip(false)]}>
                      <Ionicons name="time-outline" size={14} color={textSecondary} />
                      <Text numberOfLines={1} style={{ color: text, fontWeight: '600', fontSize: 13, maxWidth: 160 }}>{q}</Text>
                    </Tap>
                  ))}
                  <View style={{ width: H_PAD - 8 }} />
                </ScrollView>
              </View>
            )}
            {/* 08/12: the side-rail discover view (For you / Hot / Recent) replaces the genre tiles */}
            <SearchDiscover />
          </RAnimated.View>
        ) : !showResults ? suggestions : (
          // 08/12: the filters are the vertical rail on the left; results fill the column beside it
          <View style={{ flexDirection: 'row', marginTop: 14 }}>
            <SearchRail
              items={[
                { id: 'all', label: tr('search.rail.all') },
                { id: 'song', label: tr('search.filter.song') },
                { id: 'album', label: tr('search.filter.album') },
                { id: 'artist', label: tr('search.filter.artist') },
                { id: 'youtube', label: tr('search.filter.youtube') },
                { id: 'soundcloud', label: tr('search.filter.soundcloud') },
                { id: 'free', label: tr('search.filter.free') },
              ]}
              value={kind}
              onChange={(k) => {
                runSearch(query, k as SearchKind);
              }}
            />
            <View style={{ flex: 1, minWidth: 0, marginLeft: 12 }}>{resultsBody}</View>
          </View>
        )}
        </Pressable>
      </RAnimated.View>
    </RAnimated.ScrollView>
  );
}

// Skeleton pulse: the placeholder rows fade between 100% and 55% while results load (off with Reduce Motion)
function Pulse({ children }: { children: React.ReactNode }) {
  const reduced = useReducedMotion();
  const v = useRShared(1);
  useEffect(() => {
    if (!reduced) v.set(withRepeat(withTiming(0.55, { duration: 700, easing: REasing.inOut(REasing.quad) }), -1, true));
  }, [reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  const st = useAnimatedStyle(() => ({ opacity: v.get() }));
  return <RAnimated.View style={st}>{children}</RAnimated.View>;
}

// Icon for a genre tile by name (English / Vietnamese); no match uses a music note
const GENRE_ICONS: [RegExp, React.ComponentProps<typeof Ionicons>['name']][] = [
  [/sleep|ngủ/i, 'bed'],
  [/chill|relax|thư giãn/i, 'moon'],
  [/commute|đi lại|đường/i, 'bus'],
  [/energ|năng lượng/i, 'flash'],
  [/feel good|vui|happy/i, 'happy'],
  [/focus|tập trung|study|học/i, 'locate'],
  [/gaming|game|chơi/i, 'game-controller'],
  [/party|tiệc/i, 'sparkles'],
  [/romance|love|lãng mạn|tình/i, 'heart'],
  [/sad|buồn/i, 'rainy'],
  [/workout|fitness|tập luyện|thể dục/i, 'barbell'],
  [/rock|metal/i, 'flame'],
  [/jazz|blues|soul/i, 'musical-note'],
  [/classical|cổ điển/i, 'library'],
  [/hip.?hop|rap/i, 'mic'],
  [/dance|electronic|edm/i, 'pulse'],
  [/country|folk|dân ca/i, 'leaf'],
  [/kids|family|trẻ em/i, 'balloon'],
  [/k-?pop|j-?pop|pop/i, 'star'],
];
const iconFor = (title: string) => GENRE_ICONS.find(([re]) => re.test(title))?.[1] ?? 'musical-notes';
const rgbOf = (hex: string) => {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
};

// "Stained glass" genre tile: glass tinted with the genre color (transparency follows the "Glass blur" slider, keeping enough color to recognize),
// bright rim in the same color, glowing icon in the corner
function GenreTile({ title, color, width, height, onPress }: { title: string; color: string; width: number; height: number; onPress: () => void }) {
  const { theme } = useTheme();
  const glass = useGlass();
  const rgb = rgbOf(color);
  const dark = theme.colors.glassTint === 'dark';
  return (
    <Tap kind="card" radius={TILE_R} shadow="fill" onPress={onPress} style={[styles.tile, { width, height }, glassShadow(1, !dark)]}>
      {(p) => (
      <>
      {/* glass panel like the dock (floating with a drop shadow), the genre color bleeds softly from the top-left instead of a solid fill
          → still looks like glass, the genre is recognized by hue + rim + icon */}
      <GlassFill radius={TILE_R} solid={0.5} slab press={p} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: TILE_R, borderCurve: 'continuous', overflow: 'hidden' }]}>
        <LinearGradient
          colors={[`rgba(${rgb},${glass.alpha(dark ? 0.42 : 0.5, dark ? 0.58 : 0.66).toFixed(2)})`, `rgba(${rgb},${dark ? 0.1 : 0.14})`, `rgba(${rgb},0)`]}
          locations={[0, 0.55, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      </View>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: TILE_R, borderCurve: 'continuous', borderWidth: 1, borderColor: `rgba(${rgb},0.55)` }]} />
      <Text numberOfLines={2} style={[styles.tileTitle, { color: dark ? '#FFFFFF' : theme.colors.text }]}>{title}</Text>
      <Ionicons
        name={iconFor(title)}
        size={34}
        color={dark ? `rgb(${rgb})` : '#FFFFFF'}
        style={{ position: 'absolute', right: 12, bottom: 10, textShadowColor: `rgba(${rgb},0.9)`, textShadowRadius: 12 }}
      />
      </>
      )}
    </Tap>
  );
}

const TILE_R = 18;
const COVER = 56; // side of a result's picture (styles.cover)
// Material: a result row is its own block (the list reads as separate blocks, 3 pt apart)
const matRow = () => (skinMode.id === 'material' ? { backgroundColor: skinMode.look.up, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 8, marginVertical: 1.5 } : null);

const styles = StyleSheet.create({
  ytThumb: { width: 96, height: 54, borderRadius: 6 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 48,
    borderRadius: 16,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    marginTop: 16,
  },
  input: { flex: 1, fontSize: 15, fontWeight: '500', paddingVertical: 0 },
  tile: { height: 96, borderRadius: TILE_R, borderCurve: 'continuous', padding: 12 },
  tileTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  tileDeco: {
    position: 'absolute',
    right: -14,
    bottom: -6,
    width: 56,
    height: 56,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.22)',
    transform: [{ rotate: '25deg' }],
  },
  queryRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 },
  sectionHead: { fontSize: 17, fontWeight: '700', marginTop: 14, marginBottom: 4 },
  topCard: { padding: 14, borderRadius: 28, borderCurve: 'continuous', overflow: 'hidden', marginBottom: 14 },
  topArt: { width: 92, height: 92, borderCurve: 'continuous' },
  topBtn: { height: 38, paddingHorizontal: 14, borderRadius: 19, flexDirection: 'row', alignItems: 'center', gap: 6, overflow: 'hidden' },
  topPlay: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  cover: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
});
