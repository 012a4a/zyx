// Your stats (Seas, "Wrapped" style), under the Museum calendar: minutes, plays, songs, artists, top songs and top
// artists for this month, this year or all time. Everything comes from the play history on this phone.
import React, { useMemo, useState } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Text } from './T';
import { Tap } from './Tap';
import { SmartImage } from './Cover';
import { Seg } from './SettingsUI';
import { useT } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import { popMode } from '../theme/pop';
import { getListeningSummary, useDbVersion } from '../data/db';
import { usePlayerPick } from '../player/PlayerProvider';

type Period = 'month' | 'year' | 'all';

const since = (p: Period) => {
  const n = new Date();
  return p === 'month' ? new Date(n.getFullYear(), n.getMonth(), 1).getTime() : p === 'year' ? new Date(n.getFullYear(), 0, 1).getTime() : 0;
};
const fmtNum = (n: number) => n.toLocaleString('en-US');
const fmtHour = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;

export function YourStats() {
  const t = useT();
  const { theme } = useTheme();
  const { text, textSecondary, accent, onAccent, surface } = theme.colors;
  const { playTrack } = usePlayerPick('playTrack');
  const dbv = useDbVersion();
  const [period, setPeriod] = useState<Period>('month');
  const s = useMemo(() => getListeningSummary(since(period)), [period, dbv]);
  const isPop = popMode.on;
  const ink = popMode.ink;
  const hero = s.topTracks[0]?.track.thumb;

  const stat = (value: string, label: string) => (
    <View style={styles.stat} key={label}>
      <Text style={{ color: text, fontSize: 22, fontWeight: '800' }}>{value}</Text>
      <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12, marginTop: 1 }}>{label}</Text>
    </View>
  );

  return (
    <View style={[styles.board, { backgroundColor: surface }, isPop && { borderWidth: 2.5, borderColor: ink }]}>
      <View style={styles.head}>
        <Text style={{ color: text, fontSize: 17, fontWeight: '600', opacity: 0.8 }}>{t('stats.title')}</Text>
        <Seg options={['month', 'year', 'all'] as const} value={period} onSelect={setPeriod} labels={{ month: t('stats.month'), year: t('stats.year'), all: t('stats.all') }} />
      </View>

      {!s.plays ? (
        <Text style={{ color: textSecondary, fontSize: 14, marginTop: 12 }}>{t('stats.empty')}</Text>
      ) : (
        <>
          {/* the big number, over the cover of your top song */}
          <View style={styles.hero}>
            {hero ? <SmartImage url={hero} size={Math.round(400 * PixelRatio.get())} style={StyleSheet.absoluteFill} /> : <View style={[StyleSheet.absoluteFill, { backgroundColor: accent }]} />}
            <LinearGradient colors={['rgba(0,0,0,0.15)', 'rgba(0,0,0,0.78)']} style={StyleSheet.absoluteFill} pointerEvents="none" />
            <View style={styles.heroText}>
              <Text style={{ color: '#FFFFFF', fontSize: 44, fontWeight: '900', letterSpacing: -1 }}>{fmtNum(s.minutes)}</Text>
              <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '600', opacity: 0.85 }}>{t('stats.minutes')}</Text>
              {s.hour != null && <Text style={{ color: '#FFFFFF', fontSize: 12, opacity: 0.7, marginTop: 4 }}>{t('stats.hour', { h: fmtHour(s.hour) })}</Text>}
            </View>
          </View>

          <View style={styles.stats}>
            {stat(fmtNum(s.plays), t('stats.plays'))}
            {stat(fmtNum(s.songs), t('stats.songs'))}
            {stat(fmtNum(s.artists), t('stats.artists'))}
            {stat(fmtNum(s.days), t('stats.days'))}
          </View>

          {s.topArtists.length > 0 && <Text style={[styles.sub, { color: text }]}>{t('stats.topArtists')}</Text>}
          {s.topArtists.map((a, i) => (
            <Tap key={`a-${a.artist}`} kind="row" radius={12} onPress={() => playTrack(a.seed, [a.seed])} style={styles.row}>
              <Text style={[styles.rank, { color: i === 0 ? accent : textSecondary }]}>{i + 1}</Text>
              <SmartImage url={a.seed.thumb ?? ''} size={Math.round(44 * PixelRatio.get())} style={[styles.cover, { borderRadius: 22, backgroundColor: theme.colors.bg }]} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: text, fontSize: 15, fontWeight: '600' }}>{a.artist}</Text>
                <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12 }}>{t('stats.playsMin', { n: fmtNum(a.plays), m: fmtNum(a.minutes) })}</Text>
              </View>
            </Tap>
          ))}

          {s.topTracks.length > 0 && <Text style={[styles.sub, { color: text }]}>{t('stats.topSongs')}</Text>}
          {s.topTracks.map(({ track, plays }, i) => (
            <Tap key={`t-${track.id}`} kind="row" radius={12} onPress={() => playTrack(track, s.topTracks.map((x) => x.track))} style={styles.row}>
              <Text style={[styles.rank, { color: i === 0 ? accent : textSecondary }]}>{i + 1}</Text>
              <SmartImage url={track.thumb ?? ''} size={Math.round(44 * PixelRatio.get())} style={[styles.cover, { borderRadius: 8, backgroundColor: theme.colors.bg }]} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: text, fontSize: 15, fontWeight: '600' }}>{track.title}</Text>
                <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12 }}>{`${track.artist} · ${t('stats.timesN', { n: fmtNum(plays) })}`}</Text>
              </View>
              <View style={[styles.play, { backgroundColor: i === 0 ? accent : 'transparent' }]}>
                <Ionicons name="play" size={13} color={i === 0 ? onAccent : textSecondary} style={{ marginLeft: 2 }} />
              </View>
            </Tap>
          ))}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  board: { marginTop: 16, borderRadius: 28, padding: 16, marginHorizontal: 8, borderCurve: 'continuous' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
  hero: { marginTop: 14, height: 150, borderRadius: 22, overflow: 'hidden', borderCurve: 'continuous' },
  heroText: { position: 'absolute', left: 16, bottom: 14, right: 16 },
  stats: { flexDirection: 'row', marginTop: 14 },
  stat: { flex: 1, alignItems: 'center' },
  sub: { fontSize: 15, fontWeight: '700', marginTop: 18, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  rank: { width: 18, fontSize: 15, fontWeight: '800', textAlign: 'center' },
  cover: { width: 44, height: 44 },
  play: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
});
