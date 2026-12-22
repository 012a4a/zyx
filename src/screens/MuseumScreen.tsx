// Your Museum (redesign 07/12; replaces the listening stats page): a month calendar of what you played.
//  - each day with plays shows that day's cover (the playlist played most, else the song played most) filling the
//    cell, and a small chip at the bottom right: the minutes above the day number
//  - tap a day: that day as a card deck (the playlist played most first, then the songs); tap the front card to play
//    it. The card you pick is remembered for that day and becomes the cell's picture. "Use my photo" puts your own
//    photo there instead (kept on this phone only), "Caption" adds a line under the date
//  - Today's board: the playlist (or song) played most today, how long you listened, the streak of days
//  - the QR button opens my QR code (scan from there to add a friend)
// Everything comes from the play history on this phone (works offline).
import { FrostFill } from '../components/kit/FrostFill';
import React, { useMemo, useState } from 'react';
import { useScreenSize } from '../components/ScreenSize';
import { PixelRatio, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '../components/T';
import { Ionicons } from '@expo/vector-icons';
import { useT } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import { popMode } from '../theme/pop';
import { useDisplayFont } from '../theme/fonts';
import { useNav } from '../nav/Nav';
import { useAnimatedBack } from '../nav/SwipeBack';
import { useContentInsets } from '../components/FloatingDock';
import { useActionSheet } from '../components/ActionSheet';
import { SmartImage } from '../components/Cover';
import { Tap } from '../components/Tap';
import { GlassFill } from '../components/Glass';
import { CardDeck, DeckItem } from '../components/kit/CardDeck';
import { coverEdge } from '../components/kit/pill';
import { LinearGradient } from 'expo-linear-gradient';
import { openMyQr } from '../components/QrSheet';
import { pickSquareImage } from '../data/images';
import { getListeningStreak, getMuseumDay, getMuseumMonth, kvGet, kvSet, useDbVersion } from '../data/db';
import { usePlayerPick } from '../player/PlayerProvider';
import { useOpenContext } from './openContext';

const PAD = 16;
const pickKey = (day: string) => `museum:pick:${day}`;
const capKey = (day: string) => `museum:cap:${day}`;
type Pick = { key: string; thumb?: string; photo?: boolean };
const dayKey = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

export function MuseumScreen() {
  const t = useT();
  const { theme } = useTheme();
  const insets = useContentInsets();
  const { pop } = useNav();
  const goBack = useAnimatedBack() ?? pop;
  const df = useDisplayFont();
  const sheet = useActionSheet();
  const dbv = useDbVersion();
  // the page's own size: sideways it is narrower than the window (notch strip + dock column)
  const { width, height } = useScreenSize();
  const landscape = width > height;
  const leftW = Math.round(Math.min(290, Math.max(250, width * 0.34)));
  const { playTrack } = usePlayerPick('playTrack');
  const { open } = useOpenContext();
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [ver, setVer] = useState(0); // picks / captions changed
  const month = useMemo(() => getMuseumMonth(ym.y, ym.m), [ym, dbv]);
  const byDay = useMemo(() => new Map(month.map((d) => [d.day, d])), [month]);
  const total = month.reduce((s, d) => s + d.minutes, 0);
  const streak = useMemo(() => getListeningStreak(), [dbv]);
  const todayKey = dayKey(now.getFullYear(), now.getMonth(), now.getDate());
  const today = useMemo(() => getMuseumDay(todayKey), [todayKey, dbv]);
  const day = useMemo(() => (openDay ? getMuseumDay(openDay) : null), [openDay, dbv]);
  const isPop = popMode.on;
  const ink = popMode.ink;
  const { text, textSecondary, accent, onAccent, surface } = theme.colors;
  const locale = 'en-US';
  const monthLabel = new Date(ym.y, ym.m, 1).toLocaleDateString(locale, { month: 'long' });
  const atNow = ym.y === now.getFullYear() && ym.m === now.getMonth();
  const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}` : `${m}′`);

  // Monday-first grid
  const first = new Date(ym.y, ym.m, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(ym.y, ym.m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const cellW = Math.floor(((landscape ? width - leftW : Math.min(width, 520)) - PAD * 2 - 6 * 6) / 7);
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(locale, { weekday: 'short' }).toUpperCase());

  // the open day's deck: its playlist first, then its songs
  const deckItems: (DeckItem & { run: () => void })[] = day
    ? [
        ...(day.top
          ? [{
              key: `ctx:${day.top.kind}:${day.top.id}`,
              title: day.top.title,
              sub: t('museum.timesThatDay', { n: day.top.plays }),
              thumb: day.top.thumb,
              run: () => open({ kind: day.top!.kind, id: day.top!.id, title: day.top!.title, thumb: day.top!.thumb, playedAt: 0 }),
            }]
          : []),
        ...day.tracks.map((x) => ({
          key: `song:${x.track.id}`,
          title: x.track.title,
          sub: `${x.track.artist} · ${t('museum.times', { n: x.plays })}`,
          thumb: x.track.thumb,
          run: () => playTrack(x.track, day.tracks.map((y) => y.track)),
        })),
      ]
    : [];
  const [playing, setPlaying] = useState<string | undefined>();
  const caption = openDay ? kvGet<string>(capKey(openDay)) : null;
  void ver;

  const pickFor = (k: string) => kvGet<Pick>(pickKey(k));
  const cell = (d: number | null, i: number) => {
    if (d === null) return <View key={`e${i}`} style={{ width: cellW, height: 58 }} />;
    const k = dayKey(ym.y, ym.m, d);
    const info = byDay.get(k);
    const future = atNow && d > now.getDate();
    const pick = info ? pickFor(k) : null;
    const thumb = pick?.thumb ?? info?.thumb;
    const chipSkin = thumb ? { backgroundColor: 'rgba(0,0,0,0.42)' } : isPop ? { backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: ink } : { backgroundColor: 'transparent' };
    const chipText = thumb ? '#FFFFFF' : text;
    return (
      <Tap
        key={k}
        kind="card"
        radius={8}
        disabled={!info}
        onPress={() => {
          setPlaying(undefined);
          setOpenDay(k);
        }}
        accessibilityLabel={k}
        style={[styles.cell, { width: cellW, backgroundColor: info ? surface : 'transparent', opacity: future ? 0.35 : 1 }, isPop && info && { borderWidth: 2, borderColor: ink }, k === todayKey && !thumb && { borderWidth: 2, borderColor: accent }]}
      >
        {thumb ? <SmartImage url={thumb} size={Math.round(cellW * PixelRatio.get())} style={[StyleSheet.absoluteFill, { borderRadius: isPop ? 7 : 9 }]} /> : null}
        <View style={[styles.chip, chipSkin]}>
          {!!info && <Text style={{ color: chipText, fontSize: 7.5, fontWeight: '700', opacity: 0.85 }}>{fmtMin(info.minutes)}</Text>}
          <Text style={{ color: chipText, fontSize: 10.5, fontWeight: '800', opacity: info ? 1 : 0.45 }}>{d}</Text>
        </View>
      </Tap>
    );
  };

  const glassBtn = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void) => (
    <Tap kind="button" radius={21} shadow="fill" onPress={onPress} accessibilityLabel={label} style={styles.round}>
      {(p) => (
        <>
          <FrostFill radius={21} />
          <Ionicons name={icon} size={19} color={text} />
        </>
      )}
    </Tap>
  );

  const todayCover = today.top?.thumb ?? today.tracks[0]?.track.thumb;
  const todayTitle = today.top?.title ?? today.tracks[0]?.track.title;
  const todayTimes = today.top?.plays ?? today.tracks[0]?.plays ?? 0;
  const edge = coverEdge(24);
  const deckTitle = openDay ? new Date(`${openDay}T12:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' }) : '';

  // Pieces shared by the upright page and the sideways one (10/12)
  const headEl = (
          <View style={styles.head}>
            {glassBtn('chevron-back', t('common.back'), goBack)}
            <View style={{ flex: 1 }}>
              <Text style={[{ color: text, fontSize: 22, fontWeight: '800', letterSpacing: 0.2 }, df]}>{t('museum.title')}</Text>
              <Text style={{ color: textSecondary, fontSize: 13 }}>{`${monthLabel} ${ym.y}`}</Text>
            </View>
            {glassBtn('qr-code-outline', t('profile.myQr'), openMyQr)}
          </View>
  );
  const monthNavEl = (
          <View style={styles.monthNav}>
            <Tap kind="button" radius={16} onPress={() => setYm(({ y, m }) => (m === 0 ? { y: y - 1, m: 11 } : { y, m: m - 1 }))} hitSlop={10} accessibilityLabel={t('museum.prev')}>
              <Ionicons name="chevron-back" size={20} color={text} />
            </Tap>
            <Text style={{ color: text, fontSize: 19, fontWeight: '600', minWidth: 130, textAlign: 'center' }}>{monthLabel}</Text>
            <Tap kind="button" radius={16} disabled={atNow} onPress={() => setYm(({ y, m }) => (m === 11 ? { y: y + 1, m: 0 } : { y, m: m + 1 }))} hitSlop={10} accessibilityLabel={t('museum.next')} style={{ opacity: atNow ? 0.3 : 1 }}>
              <Ionicons name="chevron-forward" size={20} color={text} />
            </Tap>
          </View>
  );
  const calendarEl = (
    <>
          <View style={[styles.grid, { marginTop: 14 }]}>
            {weekdays.map((w) => (
              <View key={w} style={[styles.wd, { width: cellW, backgroundColor: surface }, isPop && { borderWidth: 1.5, borderColor: ink }]}>
                <Text style={{ color: textSecondary, fontSize: 10, fontWeight: '700' }}>{w.slice(0, 3)}</Text>
              </View>
            ))}
          </View>
          <View style={[styles.grid, { marginTop: 8 }]}>{cells.map(cell)}</View>

          <View style={styles.foot}>
            <Text style={{ color: textSecondary, fontSize: 13, flex: 1 }}>{t('museum.tapDay')}</Text>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={{ color: textSecondary, fontSize: 10, fontWeight: '600' }}>{t('museum.thisMonth')}</Text>
              <Text style={{ color: text, fontSize: 13, fontWeight: '700' }}>{t('museum.hours', { n: Math.round((total / 60) * 10) / 10 })}</Text>
            </View>
          </View>
    </>
  );
  const boardEl = (
    <>
        {/* Today's board */}
        <View style={[styles.board, { backgroundColor: surface }, isPop && { borderWidth: 2.5, borderColor: ink }]}>
          <View style={styles.boardHead}>
            <Text style={{ color: text, fontSize: 17, fontWeight: '600', opacity: 0.8 }}>{t('museum.today')}</Text>
            {streak > 1 && (
              <View style={[styles.streak, { backgroundColor: accent }, isPop && { borderWidth: 2, borderColor: ink }]}>
                <Text style={{ color: onAccent, fontSize: 12, fontWeight: '700' }}>{t('museum.streak', { n: streak })}</Text>
              </View>
            )}
          </View>
          {todayTitle ? (
            <Tap
              kind="card"
              radius={24}
              onPress={() => (today.top ? open({ kind: today.top.kind, id: today.top.id, title: today.top.title, thumb: today.top.thumb, playedAt: 0 }) : today.tracks[0] && playTrack(today.tracks[0].track, today.tracks.map((x) => x.track)))}
              style={[styles.todayCard, edge]}
            >
              <View style={[StyleSheet.absoluteFill, { borderRadius: 24 - edge.borderWidth, overflow: 'hidden', backgroundColor: theme.colors.bg }]}>
                {todayCover ? <SmartImage url={todayCover} size={Math.round(400 * PixelRatio.get())} style={StyleSheet.absoluteFill} /> : null}
                <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.72)']} locations={[0.3, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
                <View style={styles.todayBar}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: 'row', gap: 12 }}>
                      <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '600', opacity: 0.85, flexShrink: 1 }}>{t('museum.mostToday', { n: todayTimes })}</Text>
                      <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 11, opacity: 0.7 }}>{t('museum.minToday', { n: today.minutes })}</Text>
                    </View>
                    <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 17, fontWeight: '700', marginTop: 2 }}>{todayTitle}</Text>
                    <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 12, opacity: 0.75, marginTop: 1 }}>{today.top ? t('kind.playlist') : today.tracks[0]?.track.artist}</Text>
                  </View>
                  <View style={[styles.todayPlay, { backgroundColor: accent }, isPop && { borderWidth: 2, borderColor: ink }]}>
                    <Ionicons name="play" size={14} color={onAccent} style={{ marginLeft: 2 }} />
                  </View>
                </View>
              </View>
            </Tap>
          ) : (
            <Text style={{ color: textSecondary, fontSize: 14, marginTop: 12 }}>{t('museum.nothingToday')}</Text>
          )}
        </View>
    </>
  );

  return (
    <View style={StyleSheet.absoluteFill}>
      {landscape ? (
        // Sideways (approved mock, 10/12): left = title + Today's board, right = the month calendar; each scrolls alone
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <ScrollView style={{ width: leftW, flexGrow: 0 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + insets.endPadding + 20, paddingHorizontal: PAD - 8 }}>
            <View style={{ paddingHorizontal: 8 }}>{headEl}</View>
            {boardEl}
          </ScrollView>
          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: insets.top + 4, paddingBottom: insets.bottom + insets.endPadding + 20, paddingHorizontal: PAD }}>
            {monthNavEl}
            {calendarEl}
          </ScrollView>
        </View>
      ) : (
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + insets.endPadding + 20 }}>
        <View style={{ paddingHorizontal: PAD }}>
          {headEl}

          {monthNavEl}

          {calendarEl}
        </View>

        {boardEl}
      </ScrollView>
      )}

      <CardDeck
        open={!!openDay}
        onClose={() => setOpenDay(null)}
        title={deckTitle}
        meta={[caption, day ? t('museum.minToday', { n: day.minutes }) : ''].filter(Boolean).join(' · ')}
        hint={t('deck.hintPlay')}
        closeLabel={t('common.close')}
        playingKey={playing}
        playingLabel={t('queue.nowPlaying')}
        items={deckItems}
        onPick={(i) => {
          const it = deckItems[i];
          if (!it || !openDay) return;
          kvSet(pickKey(openDay), { key: it.key, thumb: it.thumb } as Pick);
          setVer((v) => v + 1);
          setPlaying(it.key);
          it.run();
        }}
        footer={
          <View style={styles.dayBtns}>
            <Tap
              kind="button"
              radius={20}
              onPress={async () => {
                if (!openDay) return;
                const r = await pickSquareImage('museum');
                if (r === 'canceled') return;
                if (r === 'denied' || r === 'failed') return sheet.toast(t('common.loadFailed'));
                kvSet(pickKey(openDay), { key: 'photo', thumb: r, photo: true } as Pick);
                setVer((v) => v + 1);
              }}
              style={[styles.dayBtn, isPop ? { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: ink } : { backgroundColor: 'rgba(255,255,255,0.14)' }]}
            >
              <Ionicons name="image-outline" size={16} color={isPop ? ink : '#FFFFFF'} />
              <Text style={{ color: isPop ? ink : '#FFFFFF', fontSize: 13, fontWeight: '700' }}>{t('museum.usePhoto')}</Text>
            </Tap>
            <Tap
              kind="button"
              radius={20}
              onPress={() => {
                const d = openDay;
                if (!d) return;
                setOpenDay(null);
                setTimeout(
                  () =>
                    sheet.openInput({
                      title: t('museum.caption'),
                      placeholder: t('museum.captionHint'),
                      initial: kvGet<string>(capKey(d)) ?? '',
                      onSubmit: (v) => {
                        kvSet(capKey(d), v.trim().slice(0, 80));
                        setVer((x) => x + 1);
                        setOpenDay(d);
                      },
                    }),
                  350
                );
              }}
              style={[styles.dayBtn, isPop ? { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: ink } : { backgroundColor: 'rgba(255,255,255,0.14)' }]}
            >
              <Ionicons name="text-outline" size={16} color={isPop ? ink : '#FFFFFF'} />
              <Text style={{ color: isPop ? ink : '#FFFFFF', fontSize: 13, fontWeight: '700' }}>{t('museum.caption')}</Text>
            </Tap>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  round: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  monthNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 28, marginTop: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  wd: { height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  cell: { height: 58, borderRadius: 8, overflow: 'hidden', borderCurve: 'continuous' },
  chip: { position: 'absolute', right: 3, bottom: 3, borderRadius: 6, paddingHorizontal: 4, paddingTop: 2, paddingBottom: 1, alignItems: 'flex-end' },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 14 },
  board: { marginTop: 16, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderBottomLeftRadius: 28, borderBottomRightRadius: 28, padding: 16, marginHorizontal: 8 },
  boardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  streak: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  todayCard: { marginTop: 12, height: 168, borderCurve: 'continuous' },
  todayBar: { position: 'absolute', left: 14, right: 12, bottom: 12, flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  todayPlay: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  dayBtns: { flexDirection: 'row', gap: 10, marginTop: 18 },
  dayBtn: { height: 40, paddingHorizontal: 16, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 8 },
});
