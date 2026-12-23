// Search while the field is focused and still empty (11/12, Tyson picked the two-column layout): recent searches in a
// recessed tray on the left; two raised tiles on the right — what is trending (the top songs of the week, tap to play)
// and the artists the user plays most (tap to search them). Everything fits above the keyboard. Each style draws the
// surfaces its own way through FrostFill (recessed tray, raised tiles).
import { useEffect, useMemo, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../T';
import { Tap } from '../Tap';
import { FrostFill } from '../kit/FrostFill';
import { useTheme } from '../../theme/ThemeProvider';
import { popMode } from '../../theme/pop';
import { useT } from '../../i18n';
import { getTopArtists } from '../../data/db';
import { loadTrending } from '../../data/homeData';
import { usePlayerPick } from '../../player/PlayerProvider';
import type { Track } from '../../data/mock';

const R = 22;

export function SearchFocus({ history, onPick, onRemove, onClear }: { history: string[]; onPick: (q: string) => void; onRemove: (q: string) => void; onClear: () => void }) {
  const { theme } = useTheme();
  const t = useT();
  const { playTrack } = usePlayerPick('playTrack');
  const { text, textSecondary, accentText } = theme.colors;
  const pop = popMode.on;
  const edge = pop ? { borderWidth: Math.min(popMode.line, 2.5), borderColor: popMode.ink } : null;
  const [hot, setHot] = useState<Track[]>([]);
  useEffect(() => {
    let alive = true;
    loadTrending('week', theme.home.trendingRegion)
      .then((r) => alive && setHot((r?.songs ?? []).slice(0, 3)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [theme.home.trendingRegion]);
  const artists = useMemo(() => getTopArtists(30, 4), []);
  // sideways the keyboard leaves about 190 pt: three recent searches beside the trending tile, no artists tile
  const win = useWindowDimensions();
  const side = win.width > win.height;
  const shown = history.slice(0, side ? 3 : 5);

  return (
    <View style={{ flexDirection: 'row', gap: 10, marginTop: side ? 0 : 16, alignItems: 'flex-start' }}>
      {/* recent searches: a recessed tray */}
      <View style={[styles.box, { flex: 1.05 }, edge]}>
        <FrostFill radius={R} sunk />
        <View style={styles.head}>
          <Text numberOfLines={1} style={[styles.title, { color: text }]}>{t('search.focus.recent')}</Text>
          {shown.length > 0 && (
            <Tap kind="button" radius={10} onPress={onClear} hitSlop={8}>
              <Text style={{ color: textSecondary, fontSize: 13.5, fontWeight: '600' }}>{t('search.focus.clear')}</Text>
            </Tap>
          )}
        </View>
        {shown.length === 0 ? (
          <Text style={{ color: textSecondary, fontSize: 13.5, paddingVertical: 10 }}>{t('search.focus.empty')}</Text>
        ) : (
          shown.map((h) => (
            <Tap key={h} kind="row" radius={10} onPress={() => onPick(h)} onLongPress={() => onRemove(h)} accessibilityLabel={h} style={[styles.line, side && { height: 32 }]}>
              <Ionicons name="time-outline" size={16} color={textSecondary} />
              <Text numberOfLines={1} style={{ flex: 1, color: text, fontSize: 15 }}>{h}</Text>
            </Tap>
          ))
        )}
      </View>

      <View style={{ flex: 1, gap: 10 }}>
        {/* trending: the week's top songs */}
        {hot.length > 0 && (
          <View style={[styles.box, edge]}>
            <FrostFill radius={R} flat />
            <Text numberOfLines={1} style={[styles.title, { color: text, marginBottom: 4 }]}>{t('search.focus.trending')}</Text>
            {hot.map((s, i) => (
              <Tap key={s.id} kind="row" radius={10} onPress={() => playTrack(s, hot)} accessibilityLabel={s.title} style={styles.hot}>
                <Text style={{ color: accentText, fontSize: 13, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{`0${i + 1}`}</Text>
                <Text numberOfLines={1} style={{ flex: 1, color: text, fontSize: 15 }}>{s.title}</Text>
              </Tap>
            ))}
          </View>
        )}
        {/* the artists played most in the last 30 days */}
        {artists.length > 0 && !side && (
          <View style={[styles.box, edge]}>
            <FrostFill radius={R} flat />
            <Text numberOfLines={1} style={[styles.title, { color: text }]}>{t('search.focus.artists')}</Text>
            <View style={{ flexDirection: 'row', marginTop: 9 }}>
              {artists.map((a, i) => (
                <Tap key={a.artist} kind="button" radius={20} onPress={() => onPick(a.artist)} accessibilityLabel={a.artist} style={[styles.face, { marginLeft: i ? -8 : 0, borderColor: theme.colors.surface, backgroundColor: a.seed.color || theme.colors.skeleton }]}>
                  {a.seed.thumb ? <Image source={{ uri: a.seed.thumb }} style={StyleSheet.absoluteFill} /> : <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '700' }}>{a.artist.trim().charAt(0).toUpperCase()}</Text>}
                </Tap>
              ))}
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: R, borderCurve: 'continuous', paddingHorizontal: 13, paddingVertical: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 },
  title: { fontSize: 16, fontWeight: '700' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 38 },
  hot: { flexDirection: 'row', alignItems: 'center', gap: 9, height: 30 },
  face: { width: 40, height: 40, borderRadius: 20, borderWidth: 2.5, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
