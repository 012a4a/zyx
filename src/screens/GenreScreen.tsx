import { useEffect, useState } from 'react';
import { ActivityIndicator, PixelRatio, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/T';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../theme/ThemeProvider';
import { usePlayerPick } from '../player/PlayerProvider';
import { useContentInsets } from '../components/FloatingDock';
import { SmartImage } from '../components/Cover';
import { useActionSheet } from '../components/ActionSheet';
import { GenrePage, useNav } from '../nav/Nav';
import { useAnimatedBack, useEntered } from '../nav/SwipeBack';
import { useT } from '../i18n';
import { musicSupported, toTrack, ytmusic } from '../music/lazy';
import type { Card, Shelf } from '../music/ytmusic';
import { cachedGenre, GENRE_CARD, loadGenre } from '../music/genreCache';
import Animated from 'react-native-reanimated';
import { StretchyBg, useStretchScroll } from '../components/Stretchy';
import { squareRadius } from '../components/Glass';
import { Tap } from '../components/Tap';

const PAD = 16;
const CARD = GENRE_CARD;
const HERO_H = 230;

// A genre / mood page (Pop, Lo-fi, Chill, Workout...):
//  - header: the genre tile's color fades into the background, big genre name, Play button (shuffles from the featured playlist)
//  - below: that genre's playlist shelves from YouTube Music (featured, community...)
export function GenreScreen({ page }: { page: GenrePage }) {
  const BACK_R = squareRadius(40); // computed while rendering so Theme Studio → Button shape applies
  const PLAY_R = squareRadius(56);
  const { theme } = useTheme();
  const t = useT();
  const pad = useContentInsets();
  const { push, pop } = useNav();
  const goBack = useAnimatedBack() ?? pop;
  // Build the shelves (many images) only after the slide-in so opening doesn't stutter; before that only the first shelf
  const entered = useEntered();
  const { playTrack, shuffle, toggleShuffle } = usePlayerPick('playTrack', 'shuffle', 'toggleShuffle');
  const sheet = useActionSheet();
  const { text, textSecondary, accent, accentText, surface } = theme.colors;
  const { scrollY, onScroll } = useStretchScroll();

  // Already on the device (opened or prefetched): show instantly, refresh in the background if too old
  const [shelves, setShelves] = useState<Shelf[] | null>(() => cachedGenre(page.params)?.shelves ?? null);
  const [status, setStatus] = useState<'loading' | 'done' | 'error'>(shelves ? 'done' : 'loading');
  const [retry, setRetry] = useState(0);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!musicSupported) return setStatus('error');
    const c = cachedGenre(page.params);
    if (c?.fresh && retry === 0) return;
    let dead = false;
    if (!c) setStatus('loading');
    loadGenre(page.params)
      .then((s) => {
        if (dead) return;
        setShelves(s);
        setStatus('done');
      })
      .catch((e) => {
        console.warn('[genre]', e);
        if (!dead && !c) setStatus('error');
      });
    return () => {
      dead = true;
    };
  }, [page.params, retry]);

  const openCard = (c: Card) => {
    if (c.kind === 'album' || c.kind === 'playlist') push({ type: 'collection', source: 'yt', kind: c.kind, id: c.id, title: c.title, thumb: c.thumb });
    else if (c.kind === 'artist') push({ type: 'artist', id: c.id, name: c.title, thumb: c.thumb });
    else if (c.song) playTrack(toTrack(c.song), [toTrack(c.song)]);
  };

  // Play button: take songs from the page's first playlist and shuffle
  const playGenre = async () => {
    const first = shelves?.flatMap((s) => s.cards).find((c) => c.kind === 'playlist' || c.kind === 'album');
    if (!first || starting) return;
    setStarting(true);
    try {
      const col = await ytmusic().getCollection(first.kind as 'playlist' | 'album', first.id);
      const songs = col.songs.map(toTrack);
      if (!songs.length) throw new Error('empty');
      if (!shuffle) toggleShuffle();
      playTrack(songs[Math.floor(Math.random() * songs.length)], songs, { kind: 'playlist', id: first.id, title: col.title || first.title, thumb: col.thumb ?? first.thumb });
    } catch {
      sheet.toast(t('common.loadFailed'));
    } finally {
      setStarting(false);
    }
  };


  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.ScrollView showsVerticalScrollIndicator={false} onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingBottom: pad.bottom + pad.endPadding }}>
        {/* Genre tile color fades into the background, genre name on top */}
        <View style={{ height: HERO_H + pad.top }}>
          <StretchyBg scrollY={scrollY} height={HERO_H + pad.top}>
            <LinearGradient colors={[page.color, page.color + 'AA', page.color.slice(0, 7) + '00']} locations={[0, 0.5, 1]} style={StyleSheet.absoluteFill} />
          </StretchyBg>
          <Tap kind="button" radius={BACK_R} onPress={goBack} hitSlop={10} style={[styles.back, { borderRadius: BACK_R, top: pad.top + 6, left: PAD }]}>
            <Ionicons name="chevron-back" size={24} color="#FFFFFF" />
          </Tap>
          <View style={styles.heroBottom}>
            <Text numberOfLines={2} style={[styles.title, { color: text }]}>{page.title}</Text>
            <Tap
              kind="button"
              radius={PLAY_R}
              haptic="light"
              onPress={playGenre}
              disabled={!shelves || starting}
              style={[styles.play, { borderRadius: PLAY_R, backgroundColor: accent, opacity: shelves ? 1 : 0.4 }]}
            >
              {starting ? (
                <ActivityIndicator color={theme.colors.onAccent} />
              ) : (
                <Ionicons name="shuffle" size={26} color={theme.colors.onAccent} />
              )}
            </Tap>
          </View>
        </View>

        {status === 'loading' && <ActivityIndicator color={accentText} style={{ marginTop: 24 }} />}
        {status === 'error' && (
          <Tap kind="button" radius={12} onPress={() => setRetry((r) => r + 1)} style={{ marginTop: 24, alignItems: 'center' }}>
            <Text style={{ color: textSecondary }}>{t('common.loadFailed')}</Text>
          </Tap>
        )}

        {(shelves ?? []).slice(0, entered ? undefined : 1).map((shelf, si) => (
          <View key={`${si}:${shelf.title}`}>
            {!!shelf.title && <Text style={[styles.section, { color: text }]}>{shelf.title}</Text>}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingHorizontal: PAD }}>
              {shelf.cards.map((c) => {
                const round = c.kind === 'artist';
                return (
                  <Tap kind="card" radius={8} key={`${c.kind}:${c.id}`} onPress={() => openCard(c)} style={{ width: CARD }}>
                    {c.thumb ? (
                      <SmartImage url={c.thumb} size={Math.round(CARD * PixelRatio.get())} style={{ width: CARD, height: CARD, borderRadius: round ? CARD / 2 : 8, backgroundColor: surface }} />
                    ) : (
                      <View style={{ width: CARD, height: CARD, borderRadius: round ? CARD / 2 : 8, backgroundColor: surface }} />
                    )}
                    <Text numberOfLines={2} style={{ color: text, fontSize: 14, fontWeight: '700', marginTop: 8 }}>{c.title}</Text>
                    {!!c.subtitle && (
                      <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12, marginTop: 2 }}>{c.subtitle}</Text>
                    )}
                  </Tap>
                );
              })}
            </ScrollView>
          </View>
        ))}
      </Animated.ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  back: {
    position: 'absolute', zIndex: 2, width: 40, height: 40,
    backgroundColor: 'rgba(0,0,0,0.3)', alignItems: 'center', justifyContent: 'center',
  },
  heroBottom: { position: 'absolute', left: PAD, right: PAD, bottom: 8, flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  title: { flex: 1, fontSize: 40, fontWeight: '900' },
  play: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  section: { fontSize: 20, fontWeight: '800', marginTop: 22, marginBottom: 10, paddingHorizontal: PAD },
});
